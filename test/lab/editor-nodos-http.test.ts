// Editor visual de nodos — API HTTP REAL (servidor en 127.0.0.1:0, almacén JSON en disco temporal; sin ffmpeg: no se ejecuta nada).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { tablaFlujos } from "../../lib/lab/app/ejecutores/motion-flujo.ts";
import { LIMITES_FLUJO } from "../../lib/lab/motion/flujos/index.ts";

type Sesion = { cookie: string; csrf: string };
async function entorno() {
  const dir = await mkdtemp(join(tmpdir(), "nx-editor-nodos-"));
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
const B = "/motion-graphics/automatizacion";
const form = (base: string, u: Sesion, ruta: string, cuerpo: Record<string, string>) =>
  fetch(base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ _csrf: u.csrf, ...cuerpo }) });
const api = (base: string, u: Sesion | null, ruta: string, cuerpo?: unknown, o: { csrf?: string | null; crudo?: string } = {}) =>
  fetch(base + ruta, { method: cuerpo !== undefined || o.crudo !== undefined ? "POST" : "GET", redirect: "manual",
    headers: { ...(u ? { cookie: u.cookie } : {}), ...(u && o.csrf !== null ? { "x-csrf": o.csrf ?? u.csrf } : {}), ...(cuerpo !== undefined || o.crudo !== undefined ? { "content-type": "application/json" } : {}) },
    body: o.crudo ?? (cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined) });
async function crearVacio(base: string, u: Sesion, nombre = "Editor") {
  const r = await form(base, u, `${B}/vacio`, { nombre, herramienta: "historias" });
  assert.equal(r.status, 303);
  return r.headers.get("location")!.split("/").pop()!;
}
const nodo = (id: string, tipo: string, parametros: Record<string, string | number | boolean> = {}) => ({ id, tipo, x: 10, y: 20, parametros });
const GRAFO_OK = { nombre: "Editor", nodos: [nodo("guion", "guion", { texto: "Hola" }), nodo("metadatos", "metadatos")], conexiones: [{ desde: "guion", puertoSalida: "guion", hasta: "metadatos", puertoEntrada: "guion" }] };

test("API del editor: crear vacío, guardar válido (versión sube), recargar el grafo en la página", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const id = await crearVacio(e.base, a);
    const pag = await (await fetch(`${e.base}${B}/flujo/${id}`, { headers: { cookie: a.cookie } })).text();
    assert.match(pag, /id="nd-editor"/);
    assert.match(pag, /\/estatico\/nodos\.js/);
    assert.match(pag, /Editor visual de nodos/);
    assert.match(pag, /Ejecutar flujo|Ningún nodo está listo/, "la lista y el botón de siempre siguen ahí (sin JavaScript)");
    const datos0 = JSON.parse(/<script type="application\/json" id="nd-datos">(.*?)<\/script>/s.exec(pag)![1]);
    assert.equal(datos0.version, 1);
    assert.equal(datos0.nodos.length, 0);
    assert.equal(datos0.catalogo.length, 38, "23 de Motion Graphics + 15 de Secuencia");

    const r = await api(e.base, a, `/api/motion/flujos/${id}/grafo`, { version: 1, ...GRAFO_OK });
    assert.equal(r.status, 200);
    const j = await r.json() as any;
    assert.equal(j.ok, true);
    assert.equal(j.version, 2);
    assert.equal(j.listo, true);
    assert.equal(j.estado.nodos.guion.estado, "listo");
    assert.equal((await tablaFlujos(e.dir).get(id))!.version, 2);

    const datos = JSON.parse(/<script type="application\/json" id="nd-datos">(.*?)<\/script>/s.exec(await (await fetch(`${e.base}${B}/flujo/${id}`, { headers: { cookie: a.cookie } })).text())![1]);
    assert.equal(datos.version, 2);
    assert.deepEqual(datos.nodos.map((n: any) => n.id), ["guion", "metadatos"]);
    assert.equal(datos.conexiones.length, 1);
    const est = await (await api(e.base, a, `/api/motion/flujos/${id}/estado`)).json() as any;
    assert.equal(est.version, 2);
    assert.equal(est.trabajo, null);
  } finally { await e.cerrar(); }
});

test("API del editor: grafo inválido = 422 y NO se guarda; incompleto = borrador (200, listo=false)", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const id = await crearVacio(e.base, a);
    const url = `/api/motion/flujos/${id}/grafo`;
    const malo = { version: 1, nodos: [nodo("guion", "guion", { texto: "x" }), nodo("metadatos", "metadatos")], conexiones: [{ desde: "guion", puertoSalida: "guion", hasta: "metadatos", puertoEntrada: "proyecto" }] };
    const r = await api(e.base, a, url, malo);
    assert.equal(r.status, 422);
    const j = await r.json() as any;
    assert.equal(j.ok, false);
    assert.equal(j.version, 1);
    assert.ok(j.problemas.some((p: any) => p.gravedad === "error" && p.nodo === "metadatos" && p.conexion === 0 && /No se puede conectar/.test(p.mensaje)));
    assert.equal((await tablaFlujos(e.dir).get(id))!.version, 1, "no se tocó la versión");
    assert.equal(JSON.parse((await tablaFlujos(e.dir).get(id))!.json).flujo.nodos.length, 0, "no se guardó nada");
    for (const cuerpo of [
      { version: 1, nodos: [nodo("x", "inventado")], conexiones: [] },
      { version: 1, nodos: [nodo("a", "tema", { tema: "a" }), nodo("b", "idea", { idea: "b" })], conexiones: [{ desde: "a", puertoSalida: "texto", hasta: "b", puertoEntrada: "contexto" }, { desde: "b", puertoSalida: "texto", hasta: "a", puertoEntrada: "contexto" }] },
      { version: 1, nodos: [nodo("p", "proyecto", { nombre: "a", idioma: "xx" })], conexiones: [] },
    ]) assert.equal((await api(e.base, a, url, cuerpo)).status, 422);
    assert.equal((await api(e.base, a, url, undefined, { crudo: "{no json" })).status, 422);
    assert.equal((await api(e.base, a, url, { nodos: [], conexiones: [] })).status, 400, "sin versión no se guarda");

    const borrador = await api(e.base, a, url, { version: 1, nodos: [nodo("escenas", "escenas")], conexiones: [] });
    assert.equal(borrador.status, 200);
    const jb = await borrador.json() as any;
    assert.equal(jb.listo, false);
    assert.ok(jb.problemas.some((p: any) => p.gravedad === "incompleto" && p.nodo === "escenas"));
    assert.equal(jb.estado.nodos.escenas.estado, "bloqueado");
  } finally { await e.cerrar(); }
});

test("API del editor: conflicto de versión (409) y guardados simultáneos: solo gana uno", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const id = await crearVacio(e.base, a);
    const url = `/api/motion/flujos/${id}/grafo`;
    assert.equal((await api(e.base, a, url, { version: 1, ...GRAFO_OK })).status, 200);
    const viejo = await api(e.base, a, url, { version: 1, nodos: [], conexiones: [] });
    assert.equal(viejo.status, 409);
    assert.equal(((await viejo.json()) as any).version, 2);
    assert.equal(JSON.parse((await tablaFlujos(e.dir).get(id))!.json).flujo.nodos.length, 2, "la edición vieja no pisó la nueva");
    const resultados = await Promise.all([1, 2, 3, 4, 5].map((i) => api(e.base, a, url, { version: 2, nombre: `Carrera ${i}`, nodos: [], conexiones: [] }).then((r) => r.status)));
    assert.deepEqual(resultados.filter((x) => x === 200).length, 1);
    assert.deepEqual(resultados.filter((x) => x === 409).length, 4);
    assert.equal((await tablaFlujos(e.dir).get(id))!.version, 3);
  } finally { await e.cerrar(); }
});

test("API del editor: CSRF obligatorio, sin sesión 401, otro usuario 404 (incluida la administración), tamaño acotado", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const b = await entrar(e.s, "beto", "guest");
    const id = await crearVacio(e.base, b, "De Beto");
    const url = `/api/motion/flujos/${id}`;
    assert.equal((await api(e.base, b, `${url}/grafo`, { version: 1, ...GRAFO_OK }, { csrf: null })).status, 403, "sin x-csrf");
    assert.equal((await api(e.base, b, `${url}/grafo`, { version: 1, ...GRAFO_OK }, { csrf: "falso" })).status, 403, "x-csrf falso");
    assert.equal((await api(e.base, b, `${url}/ejecutar`, {}, { csrf: null })).status, 403);
    assert.equal((await api(e.base, null, `${url}/estado`)).status, 401);
    assert.equal((await api(e.base, null, `${url}/grafo`, { version: 1, ...GRAFO_OK })).status, 401);
    for (const [ruta, cuerpo] of [["estado", undefined], ["grafo", { version: 1, ...GRAFO_OK }], ["ejecutar", {}]] as const) {
      const r = await api(e.base, a, `${url}/${ruta}`, cuerpo);
      assert.equal(r.status, 404, `${ruta} ajeno`);
      assert.doesNotMatch(await r.text(), /De Beto/);
    }
    assert.equal(JSON.parse((await tablaFlujos(e.dir).get(id))!.json).flujo.nodos.length, 0, "lo ajeno no se tocó");
    assert.equal((await api(e.base, b, `/api/motion/flujos/no-existe/estado`)).status, 404);
    const enorme = await api(e.base, b, `${url}/grafo`, { version: 1, nodos: [nodo("guion", "guion", { texto: "x".repeat(LIMITES_FLUJO.bytes + 10_000) })], conexiones: [] });
    assert.equal(enorme.status, 413);
    const grande = Array.from({ length: 24 }, (_, i) => nodo(`g${i}`, "guion", { texto: "x".repeat(20000) })); // ~480 KB: cerca del tope pero dentro
    assert.equal((await api(e.base, b, `${url}/grafo`, { version: 1, nodos: grande, conexiones: [] })).status, 200, "justo por debajo del tope sí cabe")
  } finally { await e.cerrar(); }
});

test("API del editor: ejecutar exige algo listo y la versión que ve el usuario; la página escapa el contenido de los parámetros", async () => {
  const e = await entorno();
  try {
    const a = await entrar(e.s, "ana", "admin");
    const id = await crearVacio(e.base, a);
    const vacio = await api(e.base, a, `/api/motion/flujos/${id}/ejecutar`, { version: 1 });
    assert.equal(vacio.status, 409);
    assert.match(((await vacio.json()) as any).error, /Ningún nodo del flujo está listo/);
    assert.equal((await e.s.almacenes.trabajos.list()).length, 0);
    const trampa = '</script><img src=x onerror=alert(1)>';
    assert.equal((await api(e.base, a, `/api/motion/flujos/${id}/grafo`, { version: 1, nodos: [nodo("guion", "guion", { texto: trampa })], conexiones: [] })).status, 200);
    const stale = await api(e.base, a, `/api/motion/flujos/${id}/ejecutar`, { version: 1 });
    assert.equal(stale.status, 409);
    assert.match(((await stale.json()) as any).error, /ya no coincide/);
    const pag = await (await fetch(`${e.base}${B}/flujo/${id}`, { headers: { cookie: a.cookie } })).text();
    assert.ok(!pag.includes("</script><img"), "el JSON incrustado no puede cerrar la etiqueta <script>");
    const datos = JSON.parse(/<script type="application\/json" id="nd-datos">(.*?)<\/script>/s.exec(pag)![1]);
    assert.equal(datos.nodos[0].parametros.texto, trampa, "pero el dato llega íntegro al cliente");
  } finally { await e.cerrar(); }
});
