import { test } from "node:test";
import assert from "node:assert/strict";
import { decidir, regionDePais, normalizarPais, type Autorizacion, type ConfigLicencias } from "../../lib/lab/acceso/licencias.ts";
import { estadoTailscale } from "../../lib/lab/acceso/tailscale.ts";

const us: ConfigLicencias = { paisEjecucion: "us", entorno: "local", modoRevision: "automatica" };
const aut: Autorizacion = { recursoId: "h3", titular: "Autor", beneficiario: "Dueño", alcance: "uso personal", paises: ["US"], referencia: "contrato-123", concedidaEl: "2026-11-01", registradaPor: "admin" };

test("país manual a región de licencia", () => {
  assert.equal(regionDePais("es"), "EU");
  assert.equal(regionDePais("GB"), "UK");
  assert.equal(regionDePais("MX"), "OTHER");
  assert.throws(() => normalizarPais("Estados Unidos"), /dos letras/);
});

test("licencia que excluye el país bloquea salvo autorización especial vigente", () => {
  assert.equal(decidir("h3", ["US", "EU", "UK", "KR"], us, []).permitido, false);
  assert.equal(decidir("h3", ["US", "EU", "UK", "KR"], us, [aut]).permitido, true);
  assert.equal(decidir("h3", ["US"], us, [{ ...aut, caducaEl: "2026-11-15" }], new Date("2026-12-03")).permitido, false);
  assert.equal(decidir("h3", ["US"], us, [{ ...aut, referencia: " " }]).permitido, false);
  assert.equal(decidir("h3", ["US"], { ...us, paisEjecucion: "MX" }, []).permitido, true);
});

test("la revisión manual no desbloquea licencias sin revisar", () => {
  const d = decidir("nuevo", null, { ...us, modoRevision: "manual" }, []);
  assert.equal(d.permitido, false);
  assert.match(d.motivo, /revisión manual/);
});

test("el país del servidor cuenta en el motivo", () => {
  assert.match(decidir("h3", ["US"], { ...us, entorno: "servidor" }, []).motivo, /servidor/);
});

const status = JSON.stringify({ BackendState: "Running", Self: { DNSName: "pc.tail123.ts.net.", Online: true } });

test("Tailscale Serve correcto: URL https privada", () => {
  const serve = JSON.stringify({ TCP: { "443": { HTTPS: true } }, Web: { "pc.tail123.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:47860" } } } } });
  const e = estadoTailscale(status, serve, 47860);
  assert.equal(e.sirveNexusjutsu, true);
  assert.equal(e.url, "https://pc.tail123.ts.net");
  assert.equal(e.funnelActivo, false);
  assert.deepEqual(e.avisos, []);
});

test("Funnel activo, puerto distinto o Tailscale ausente generan avisos", () => {
  const serve = JSON.stringify({ TCP: { "443": { HTTPS: true } }, Web: { "pc.tail123.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:3000" } } } }, AllowFunnel: { "pc.tail123.ts.net:443": true } });
  const e = estadoTailscale(status, serve, 47860);
  assert.equal(e.funnelActivo, true);
  assert.equal(e.sirveNexusjutsu, false);
  assert.ok(e.avisos.some((a) => a.includes("Funnel")));
  assert.equal(estadoTailscale(null, null, 47860).tailscale, "no-instalado");
  assert.equal(estadoTailscale(JSON.stringify({ BackendState: "Stopped" }), null, 47860).tailscale, "detenido");
});

test("Funnel en primer plano (Foreground) o claves desconocidas no dan falso seguro", () => {
  const web = { "pc.tail123.ts.net:443": { Handlers: { "/": { Proxy: "http://127.0.0.1:47860" } } } };
  const fg = JSON.stringify({ Foreground: { sesion1: { TCP: { "443": { HTTPS: true } }, Web: web, AllowFunnel: { "pc.tail123.ts.net:443": true } } } });
  const e = estadoTailscale(status, fg, 47860);
  assert.equal(e.funnelActivo, true);
  assert.equal(e.sirveNexusjutsu, true);
  assert.ok(e.avisos.some((a) => a.includes("Funnel está activo")));
  const fgSinFunnel = estadoTailscale(status, JSON.stringify({ Foreground: { s: { TCP: { "443": { HTTPS: true } }, Web: web } } }), 47860);
  assert.equal(fgSinFunnel.funnelActivo, false);
  assert.ok(fgSinFunnel.avisos.some((a) => a.includes("primer plano")));
  const raro = estadoTailscale(status, JSON.stringify({ Foreground: { s: { Publico: { x: 1 } } } }), 47860);
  assert.ok(raro.avisos.some((a) => a.includes("no se reconocen")));
  const raroRaiz = estadoTailscale(status, JSON.stringify({ NuevoFunnel: {} }), 47860);
  assert.ok(raroRaiz.avisos.some((a) => a.includes("no se puede asegurar")));
});

test("autorización con país mal escrito se ignora y la concedida en el futuro no vale", () => {
  const ahora = new Date("2026-12-03");
  assert.doesNotThrow(() => decidir("h3", ["US"], us, [{ ...aut, paises: ["Estados Unidos"] }], ahora));
  assert.equal(decidir("h3", ["US"], us, [{ ...aut, paises: ["Estados Unidos"] }], ahora).permitido, false);
  assert.equal(decidir("h3", ["US"], us, [{ ...aut, paises: ["xx!", "US"] }], ahora).permitido, true);
  assert.equal(decidir("h3", ["US"], us, [{ ...aut, concedidaEl: "2027-01-01" }], ahora).permitido, false);
});
