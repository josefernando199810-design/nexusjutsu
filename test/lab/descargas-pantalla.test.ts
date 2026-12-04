// Pruebas de la pantalla «Modelos y LoRA → Descargas» (/modelos/descargas) con servicios reales y un servidor HTTP local (127.0.0.1):
// solo administración (invitado = 404 también en POST), consentimiento visible, descarga real al destino «descargas», progreso por la API,
// pausa/reanudación desde la interfaz y texto obsoleto corregido. Nada sale a internet.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdir, mkdtemp, readFile, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { configurarDescargas, gestorDescargas } from "../../lib/lab/app/paginas/modelos.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const TAM = 400_000;
const datos = Buffer.alloc(TAM); for (let i = 0; i < TAM; i++) datos[i] = (i * 31 + 7) & 0xff;
const SHA = createHash("sha256").update(datos).digest("hex");

async function entorno() {
  let abierta = false; let soltar!: () => void; const puerta = new Promise<void>((r) => { soltar = r; });
  const srv = createServer(async (req, res) => {
    if (!req.url?.startsWith("/f/m.safetensors")) { res.writeHead(404).end(); return; }
    const m = /^bytes=(\d+)-/.exec(String(req.headers.range ?? ""));
    const ini = m ? Number(m[1]) : 0;
    const cab: Record<string, string | number> = { "Content-Length": TAM - ini, ETag: '"m"', "Accept-Ranges": "bytes" };
    if (ini > 0) { cab["Content-Range"] = `bytes ${ini}-${TAM - 1}/${TAM}`; res.writeHead(206, cab); } else res.writeHead(200, cab);
    if (req.method === "HEAD") { res.end(); return; }
    for (let i = ini; i < TAM; i += 20_000) {
      if (res.destroyed) return;
      if (ini === 0 && i >= 100_000 && !abierta) await Promise.race([puerta, new Promise((r) => setTimeout(r, 15_000))]);
      if (res.destroyed) return;
      res.write(datos.subarray(i, Math.min(TAM, i + 20_000)));
      await new Promise((r) => setTimeout(r, 2));
    }
    res.end();
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const puerto = (srv.address() as AddressInfo).port;
  const dir = await mkdtemp(join(tmpdir(), "nx-descp-"));
  const carpeta = await realpath(await mkdtemp(join(tmpdir(), "nx-descp-ubi-")));
  await mkdir(carpeta, { recursive: true });
  const s: Servicios = await crearServicios({ datos: dir, motor: { cacheMs: 0 } });
  const reg = await s.ubicaciones.registrar({ ruta: carpeta, tipo: "interna", etiqueta: "descargas", escribirMarcador: false });
  assert.ok(reg.ok, reg.ok ? "" : reg.motivo);
  await s.modelosMultidisco.vigilante.tick();
  configurarDescargas(s, { permitirLocalPrueba: true, retardoReintentoMs: 5, margenEspacioBytes: 1000 });
  const app = crearAplicacion(s, { registro: () => {} });
  const web = await app.escuchar(0);
  const base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  return {
    s, base, carpeta, url: `http://127.0.0.1:${puerto}/f/m.safetensors`, liberar: () => { abierta = true; soltar(); },
    cerrar: async () => { await gestorDescargas(s).detener(); srv.closeAllConnections(); await new Promise<void>((r) => srv.close(() => r())); await new Promise<void>((r) => web.close(() => r())); },
  };
}
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest") {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  const csrf = (await s.sesiones.deToken(token))!.csrf;
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf };
}
type U = { cookie: string; csrf: string };
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, d: Record<string, string> = {}) => {
  const f = new URLSearchParams({ _csrf: u.csrf, ...d });
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};
type Lista = { descargas: { id: string; estado: string; bytes: number; nombre: string }[] };
const lista = async (base: string, u: U) => ((await (await get(base, u, "/api/modelos/descargas")).json()) as Lista).descargas;

test("pantalla Descargas: consentimiento, descarga real, pausa/reanudación desde la interfaz y permisos", async (t) => {
  const e = await entorno();
  t.after(e.cerrar);
  const admin = await sesion(e.s, "admin", "admin");
  const inv = await sesion(e.s, "invitada", "guest");
  // Invitado: 404 también en POST y en la API.
  for (const ruta of ["/modelos/descargas", "/api/modelos/descargas"]) assert.equal((await get(e.base, inv, ruta)).status, 404);
  assert.equal((await post(e.base, inv, "/modelos/descargas/solicitar", { url: e.url, nombre: "m.safetensors", tipo: "modelo-base", origen: "Prueba" })).status, 404);
  assert.deepEqual(await lista(e.base, admin), []);
  // Pedir: no se descarga, pide consentimiento con los datos.
  const r = await post(e.base, admin, "/modelos/descargas/solicitar", { url: `${e.url}?clave=SECRETO`, nombre: "m.safetensors", tipo: "modelo-base", origen: "Servidor de pruebas", licencia: "MIT", sha256: SHA });
  assert.equal(r.status, 303);
  const html = await (await get(e.base, admin, "/modelos/descargas")).text();
  for (const frag of ["Esperando tu confirmación", "Confirmar y descargar", "Servidor de pruebas", "MIT", "descargas", "diffusion_models"]) assert.match(html, new RegExp(frag), frag);
  assert.doesNotMatch(html, /SECRETO/);
  const [d] = await lista(e.base, admin);
  assert.equal(d.estado, "esperando-consentimiento");
  // Confirmar → descarga; pausar a mitad, reanudar, completar.
  assert.equal((await post(e.base, admin, `/modelos/descargas/${d.id}/confirmar`)).status, 303);
  await esperarCondicion("100 KB", async () => (await lista(e.base, admin))[0].bytes >= 100_000, 15_000, 10);
  await post(e.base, admin, `/modelos/descargas/${d.id}/pausar`);
  assert.equal((await lista(e.base, admin))[0].estado, "pausada");
  assert.match(await (await get(e.base, admin, "/modelos/descargas")).text(), /Reanudar/);
  e.liberar();
  await post(e.base, admin, `/modelos/descargas/${d.id}/reanudar`);
  await esperarCondicion("completada", async () => (await lista(e.base, admin))[0].estado === "completada", 15_000, 10);
  assert.deepEqual(await readFile(join(e.carpeta, "diffusion_models", "m.safetensors")), datos);
  assert.match(await (await get(e.base, admin, "/modelos/descargas")).text(), /Completada y verificada/);
  // Texto obsoleto corregido.
  const ubic = await (await get(e.base, admin, "/modelos/ubicaciones")).text();
  assert.doesNotMatch(ubic, /no tiene gestor de descargas/);
  assert.match(ubic, /href="\/modelos\/descargas"/);
});

test("pantalla Descargas: host no permitido se rechaza con mensaje en español y no crea descarga", async (t) => {
  const e = await entorno();
  t.after(e.cerrar);
  configurarDescargas(e.s, { permitirLocalPrueba: false, retardoReintentoMs: 5 });
  const admin = await sesion(e.s, "admin", "admin");
  const r = await post(e.base, admin, "/modelos/descargas/solicitar", { url: "https://evil.example/m.safetensors", nombre: "m.safetensors", tipo: "modelo-base", origen: "Desconocido" });
  assert.equal(r.status, 303);
  const flash = decodeURIComponent(r.headers.get("set-cookie") ?? "");
  assert.match(flash, /lista de orígenes permitidos|HTTPS/);
  assert.deepEqual(await lista(e.base, admin), []);
});
