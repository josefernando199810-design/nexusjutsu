// Pantalla «Automatización» de Motion Graphics. REAL: servidor HTTP en 127.0.0.1:0 y almacén JSON en disco temporal. Sin ffmpeg (no se renderiza).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";

type Sesion = { cookie: string; csrf: string };
async function entorno() {
  const dir = await mkdtemp(join(tmpdir(), "nx-flujos-"));
  const s: Servicios = await crearServicios({ datos: dir, ejecutores: () => ({}) });
  await s.arrancar();
  const server: Server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return { dir, s, base, async cerrar() { server.close(); await s.trabajos.detener(); await rm(dir, { recursive: true, force: true }); } };
}
async function entrar(s: Servicios, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${token}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
const pedir = (base: string, u: Sesion | null, ruta: string, cuerpo?: Record<string, string>) =>
  fetch(base + ruta, { method: cuerpo ? "POST" : "GET", redirect: "manual", headers: { ...(u ? { cookie: u.cookie } : {}), ...(cuerpo ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
    body: cuerpo ? new URLSearchParams({ ...(u ? { _csrf: u.csrf } : {}), ...cuerpo }) : undefined });
const B = "/motion-graphics/automatizacion";
const FORM = { descripcion: "Un cuento de noche sobre un zorro, vertical para TikTok, con voz narrada y música.", herramienta: "historias", nombre: "Mi zorro" };

test("pantalla: índice enlaza la sección, formulario y propuesta con nodos y estados honestos (sin persistir)", async () => {
  const e = await entorno();
  try {
    const u = await entrar(e.s, "ana", "admin");
    assert.match(await (await pedir(e.base, u, "/motion-graphics")).text(), /Automatización/);
    const g = await (await pedir(e.base, u, B)).text();
    assert.match(g, /Modo sencillo/);
    assert.match(g, /name="_csrf"/);
    assert.match(g, /no ejecuta nada ni publica/);
    const r = await pedir(e.base, u, `${B}/proponer`, FORM);
    assert.equal(r.status, 200);
    const t = await r.text();
    assert.match(t, /Flujo propuesto: Mi zorro/);
    assert.match(t, /data-nodo="guion"/);
    assert.match(t, /Bloqueado/);
    assert.match(t, /no hay TTS|motor local no disponible/);
    assert.match(t, /Guardar este flujo/);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0, "no encola nada");
    assert.equal((await pedir(e.base, u, `${B}/proponer`, { ...FORM, herramienta: "mala" })).status, 400);
    assert.equal((await pedir(e.base, u, `${B}/proponer`, { ...FORM, descripcion: "a" })).status, 400);
    assert.equal((await pedir(e.base, null, B)).status, 303, "sin sesión no entra");
  } finally { await e.cerrar(); }
});

test("pantalla: guardar, ver, duplicar, borrar y aislamiento entre usuarios", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const b = await entrar(e.s, "beto", "guest");
    const g = await pedir(e.base, a, `${B}/guardar`, FORM);
    assert.equal(g.status, 303);
    const url = g.headers.get("location")!;
    assert.match(url, /\/flujo\/f-/);
    const id = url.split("/").pop()!;
    assert.match(await (await pedir(e.base, a, url)).text(), /Mi zorro/);
    const d = await pedir(e.base, a, `${url}/duplicar`, {});
    assert.equal(d.status, 303);
    const lista = await (await pedir(e.base, a, B)).text();
    assert.match(lista, /Mi zorro/);
    assert.match(lista, /Mi zorro \(copia\)/);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
    // el otro usuario no ve ni toca lo ajeno
    assert.equal((await pedir(e.base, b, url)).status, 404);
    // los POST fallidos vuelven a la página con un aviso (303); lo importante es que NO hacen nada
    assert.equal((await pedir(e.base, b, `${url}/duplicar`, {})).status, 303);
    assert.equal((await pedir(e.base, b, `${url}/borrar`, {})).status, 303);
    const filas = await e.s.almacenes.trabajos.list(); // (la tabla de flujos se comprueba por la pantalla de ana)
    assert.equal(filas.length, 0);
    assert.equal((await (await pedir(e.base, a, B)).text()).match(/\/flujo\/f-/g)!.length >= 2, true);
    assert.doesNotMatch(await (await pedir(e.base, b, B)).text(), /Mi zorro/);
    // sin CSRF se rechaza
    const sinCsrf = await fetch(e.base + `${url}/borrar`, { method: "POST", redirect: "manual", headers: { cookie: a.cookie, "content-type": "application/x-www-form-urlencoded" }, body: "" });
    assert.notEqual(sinCsrf.status, 200);
    assert.equal((await pedir(e.base, a, url)).status, 200, "sin CSRF no se borró nada");
    assert.equal((await pedir(e.base, a, `${url}/borrar`, {})).status, 303);
    assert.equal((await pedir(e.base, a, url)).status, 404);
    assert.ok(id);
  } finally { await e.cerrar(); }
});

test("pantalla: un flujo guardado dañado en disco se muestra como error, sin romper", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const id = (await pedir(e.base, a, `${B}/guardar`, FORM)).headers.get("location")!.split("/").pop()!;
    const { crearAlmacenArchivo } = await import("../../lib/lab/app/nucleo/almacen.ts");
    const t = crearAlmacenArchivo<{ id: string }>(join(e.dir, "tablas"), "flujos-motion");
    await t.update(id, { json: '{"formato":"nexusjutsu-flujo","version":1,"__proto__":{},"flujo":{}}' });
    const r = await pedir(e.base, a, `${B}/flujo/${id}`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /no es válido/);
  } finally { await e.cerrar(); }
});
