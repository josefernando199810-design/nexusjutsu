// Configuración → «Servidor del asistente» (solo administración): selector Ollama / OpenAI compatible / personalizado que fija `llmUrl`
// (validada como local) y disponibilidad real del cliente Ollama. SIMULADO: el Ollama es un servidor HTTP FALSO en 127.0.0.1 (puerto
// libre, declarado como «puerto de Ollama» con AJUSTES_OLLAMA); la app es el servidor HTTP real con servicios reales en carpeta temporal.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { AJUSTES_OLLAMA } from "../../lib/lab/asistente/ollama.ts";

type Sesion = { cookie: string; csrf: string };
type Entorno = { dir: string; s: Servicios; server: Server; base: string; cerrar(): Promise<void> };
async function entorno(): Promise<Entorno> {
  const dir = await mkdtemp(join(tmpdir(), "nx-sisasist-"));
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}), motor: { fetch: (async () => { throw new Error("sin red"); }) as never, exec: (async () => { throw new Error("sin binarios"); }) as never } });
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { dir, s, server, base, async cerrar() { server.closeAllConnections(); server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); AJUSTES_OLLAMA.puerto = "11434"; } };
}
async function entrar(e: Entorno, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  await e.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await e.s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await e.s.sesiones.deToken(token))!.csrf };
}
const pedir = (e: Entorno, u: Sesion, ruta: string, cuerpo?: Record<string, string>) =>
  fetch(e.base + ruta, { method: cuerpo ? "POST" : "GET", redirect: "manual", headers: { cookie: u.cookie, ...(cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: cuerpo ? new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) : undefined });
const flash = (r: Response) => decodeURIComponent((r.headers.getSetCookie().find((c) => c.startsWith("nx_flash=")) ?? "").split(";")[0].slice(9));

async function ollamaFalso(modo: "ok" | "colgado", modelos: string[] = ["qwen3.5:9b"]) {
  const srv = createServer((req, res) => {
    // «colgado»: solo /api/tags no responde nunca. /v1/models sí contesta porque la comprobación general del motor
    // (nucleo/motor.ts → listLocalModels) no tiene tiempo máximo y bloquearía TODA la aplicación (hallazgo aparte).
    if (modo === "colgado") { if (req.url === "/v1/models") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "m" }] })); } return; }
    if (req.url === "/api/tags") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ models: modelos.map((name) => ({ name })) })); return; }
    res.statusCode = 404; res.end("no");
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { puerto: (srv.address() as AddressInfo).port, cerrar: () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); }) };
}

test("El selector del servidor del asistente solo existe para administración y fija llmUrl (validada como local)", async () => {
  const e = await entorno();
  try {
    const admin = await entrar(e, "root", "admin"), inv = await entrar(e, "ana", "guest");
    const pag = await (await pedir(e, admin, "/configuracion")).text();
    assert.match(pag, /<h2>Servidor del asistente<\/h2>/);
    assert.match(pag, /<option value="ollama">Ollama \(127\.0\.0\.1:11434\)<\/option>/);
    assert.match(pag, /<option value="openai" selected>OpenAI compatible \(127\.0\.0\.1:8080\)<\/option>/, "por defecto el chat es 8080");
    assert.match(pag, /<option value="personalizado">Personalizado<\/option>/);
    assert.match(pag, /El chat local no es Ollama/);
    assert.ok(!(await (await pedir(e, inv, "/configuracion")).text()).includes("Servidor del asistente"), "el invitado no ve el selector");

    const ante = (await e.s.ajustes()).llmUrl;
    const rg = await pedir(e, inv, "/configuracion/asistente", { servidor: "ollama" });
    assert.equal(rg.status, 303);
    assert.match(flash(rg), /Solo la administración/);
    assert.equal((await e.s.ajustes()).llmUrl, ante, "el invitado no cambió nada");

    const ro = await pedir(e, admin, "/configuracion/asistente", { servidor: "ollama" });
    assert.equal(ro.status, 303);
    assert.equal((await e.s.ajustes()).llmUrl, "http://127.0.0.1:11434");
    assert.match((await (await pedir(e, admin, "/configuracion")).text()), /<option value="ollama" selected>/);
    await pedir(e, admin, "/configuracion/asistente", { servidor: "openai" });
    assert.equal((await e.s.ajustes()).llmUrl, "http://127.0.0.1:8080");
    await pedir(e, admin, "/configuracion/asistente", { servidor: "personalizado", url: "http://127.0.0.1:1234" });
    assert.equal((await e.s.ajustes()).llmUrl, "http://127.0.0.1:1234");
    assert.match(await (await pedir(e, admin, "/configuracion")).text(), /<option value="personalizado" selected>/);

    // Rechazos: sin tocar lo guardado.
    for (const [campos, motivo] of [
      [{ servidor: "personalizado", url: "http://ejemplo.com:80" }, /debe ser local/],
      [{ servidor: "personalizado", url: "http://127.0.0.1:1234@ejemplo.com" }, /debe ser local/],
      [{ servidor: "personalizado", url: "https://127.0.0.1:1234" }, /debe ser local/],
      [{ servidor: "personalizado", url: "" }, /Escribe la dirección local/],
      [{ servidor: "otro" }, /Elige un servidor/],
    ] as [Record<string, string>, RegExp][]) {
      const r = await pedir(e, admin, "/configuracion/asistente", campos);
      assert.equal(r.status, 303);
      assert.match(flash(r), motivo, JSON.stringify(campos));
      assert.equal((await e.s.ajustes()).llmUrl, "http://127.0.0.1:1234");
    }
  } finally { await e.cerrar(); }
});

test("Disponibilidad de Ollama en Configuración: modelo instalado, modelo ausente y servidor apagado (SIMULADO)", async () => {
  const e = await entorno();
  const ok = await ollamaFalso("ok");
  const vacio = await ollamaFalso("ok", []);
  try {
    const admin = await entrar(e, "root", "admin");
    AJUSTES_OLLAMA.puerto = String(ok.puerto);
    await e.s.guardarAjustes({ llmUrl: `http://127.0.0.1:${ok.puerto}`, llmModelo: null });
    let pag = await (await pedir(e, admin, "/configuracion")).text();
    assert.match(pag, /Disponible<\/span> Ollama responde y el modelo «qwen3\.5:9b» está instalado/);

    await e.s.guardarAjustes({ llmModelo: "otro:7b" });
    pag = await (await pedir(e, admin, "/configuracion")).text();
    assert.match(pag, /Asistente no disponible: el modelo «otro:7b» no está instalado en Ollama \(ollama pull otro:7b\)/);

    AJUSTES_OLLAMA.puerto = String(vacio.puerto);
    await e.s.guardarAjustes({ llmUrl: `http://127.0.0.1:${vacio.puerto}`, llmModelo: null });
    pag = await (await pedir(e, admin, "/configuracion")).text();
    assert.match(pag, /No disponible<\/span> Asistente no disponible: el modelo «qwen3\.5:9b» no está instalado/);
    assert.match(pag, /Modelo esperado: «qwen3\.5:9b»/);

    await ok.cerrar();
    AJUSTES_OLLAMA.puerto = String(ok.puerto);
    await e.s.guardarAjustes({ llmUrl: `http://127.0.0.1:${ok.puerto}` });
    pag = await (await pedir(e, admin, "/configuracion")).text();
    assert.match(pag, /Asistente no disponible: no se pudo conectar con Ollama/);
  } finally { await vacio.cerrar(); await ok.cerrar(); await e.cerrar(); }
});

test("Si Ollama no responde, la página de Configuración NO se bloquea (tiempo corto) y el invitado no dispara ninguna comprobación", async () => {
  const e = await entorno();
  const colgado = await ollamaFalso("colgado");
  try {
    const admin = await entrar(e, "root", "admin"), inv = await entrar(e, "ana", "guest");
    AJUSTES_OLLAMA.puerto = String(colgado.puerto);
    await e.s.guardarAjustes({ llmUrl: `http://127.0.0.1:${colgado.puerto}`, llmModelo: null });
    const t0 = Date.now();
    const pag = await (await pedir(e, admin, "/configuracion")).text();
    const ms = Date.now() - t0;
    assert.ok(ms < 4000, `la página tardó ${ms} ms`);
    assert.match(pag, /Asistente no disponible: /);
    assert.match(pag, /tiempo agotado|no respondió a tiempo/);
    const t1 = Date.now();
    const g = await (await pedir(e, inv, "/configuracion")).text();
    assert.ok(Date.now() - t1 < 1500, "al invitado no se le comprueba el asistente");
    assert.ok(!g.includes("Asistente no disponible"));
  } finally { await colgado.cerrar(); await e.cerrar(); }
});
