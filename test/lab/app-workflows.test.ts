// Pruebas de /workflows. REAL: servicios y servidor sobre disco temporal, HTTP real, reinicio. SIMULADO: el /object_info de
// ComfyUI es un servidor local falso (no hay ComfyUI, GPU ni modelos).
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";

const grafo = (texto = "un gato") => ({
  "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "a.safetensors" } },
  "3": { class_type: "CLIPTextEncode", inputs: { text: texto, clip: ["1", 1] } },
  "7": { class_type: "SaveImage", inputs: { images: ["1", 0], filename_prefix: "salida" } },
});
const ESQUEMA = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [["a.safetensors"]] } }, output: ["MODEL", "CLIP", "VAE"] },
  CLIPTextEncode: { input: { required: { text: ["STRING", {}], clip: ["CLIP"] } }, output: ["CONDITIONING"] },
  SaveImage: { input: { required: { images: ["IMAGE"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
};

async function arrancar(datos: string) {
  const s = await crearServicios({ datos, motor: { cacheMs: 0 } });
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  return { s, base: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, cerrar: () => new Promise<void>((r) => srv.close(() => r())) };
}
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest") {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
type U = { cookie: string; csrf: string };
const get = (b: string, u: U, r: string) => fetch(b + r, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (b: string, u: U, r: string, d: Record<string, string> = {}, csrf: string | null = u.csrf) => {
  const f = new URLSearchParams(); if (csrf !== null) f.set("_csrf", csrf);
  for (const [k, v] of Object.entries(d)) f.set(k, v);
  return fetch(b + r, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded", referer: b + "/workflows" }, body: f, redirect: "manual" });
};
const importar = (b: string, u: U, nombre: string, contenido: unknown, extra: Record<string, string> = {}) =>
  post(b, u, "/workflows/importar", { nombre, contenido: typeof contenido === "string" ? contenido : JSON.stringify(contenido), tipo: "imagen", ...extra });
const idDe = (r: Response) => /\/workflows\/([\w-]+)/.exec(r.headers.get("location") ?? "")?.[1] ?? "";

test("REAL: importar, versionar, restaurar, clasificar, activar, descargar y eliminar por HTTP", async () => {
  const a = await arrancar(await mkdtemp(join(tmpdir(), "nx-wf-")));
  try {
    const u = await sesion(a.s, "ana", "guest");
    const r = await importar(a.base, u, "Mi gato", grafo(), { etiquetas: "Gato, retrato", herramienta: "crear-imagen" });
    assert.equal(r.status, 303);
    const id = idDe(r); assert.ok(id);
    assert.match(await (await get(a.base, u, "/workflows")).text(), /Mi gato/);
    // Duplicado: mismo contenido → el mismo workflow.
    assert.equal(idDe(await importar(a.base, u, "Otra copia", grafo())), id);
    // Nueva versión + sin cambios.
    assert.equal((await post(a.base, u, `/workflows/${id}/version`, { contenido: JSON.stringify(grafo("un perro")), nota: "perro" })).status, 303);
    assert.equal((await a.s.workflows.obtener({ id: "ana", role: "user" }, id)).versionActual, 2);
    await post(a.base, u, `/workflows/${id}/version`, { contenido: JSON.stringify(grafo("un perro")) });
    assert.equal((await a.s.workflows.versiones({ id: "ana", role: "user" }, id)).length, 2);
    // Restaurar v1 crea v3.
    await post(a.base, u, `/workflows/${id}/restaurar`, { numero: "1" });
    assert.equal((await a.s.workflows.obtener({ id: "ana", role: "user" }, id)).versionActual, 3);
    // Descarga de la versión 2 con el contenido exacto.
    const d = await get(a.base, u, `/workflows/${id}/descargar?v=2`);
    assert.equal(d.status, 200); assert.match(d.headers.get("content-disposition") ?? "", /attachment/);
    assert.equal(((await d.json()) as any)["3"].inputs.text, "un perro");
    assert.equal((await get(a.base, u, `/workflows/${id}/descargar?v=99`)).status, 404);
    // Clasificar y activar.
    await post(a.base, u, `/workflows/${id}/clasificar`, { nombre: "Gato HQ", tipo: "video", etiquetas: "x,y", herramienta: "", descripcion: "d" });
    await post(a.base, u, `/workflows/${id}/activar`, { activo: "1" });
    const w = await a.s.workflows.obtener({ id: "ana", role: "user" }, id);
    assert.deepEqual([w.nombre, w.tipo, w.activo, w.etiquetas], ["Gato HQ", "video", true, ["x", "y"]]);
    assert.match(await (await get(a.base, u, "/workflows?tipo=video&q=hq")).text(), /Gato HQ/);
    assert.doesNotMatch(await (await get(a.base, u, "/workflows?tipo=imagen")).text(), /Gato HQ/);
    // Visibilidad: solo admin (el invitado no puede; 303 con error, sin cambios).
    await post(a.base, u, `/workflows/${id}/visibilidad`, { visibilidad: "compartido" });
    assert.equal((await a.s.workflows.obtener({ id: "ana", role: "user" }, id)).visibilidad, "privado");
    // Eliminar.
    await post(a.base, u, `/workflows/${id}/eliminar`);
    assert.equal((await get(a.base, u, `/workflows/${id}`)).status, 404);
  } finally { await a.cerrar(); }
});

test("REAL: aislamiento entre usuarios, compartido por admin, informe de integridad solo admin", async () => {
  const a = await arrancar(await mkdtemp(join(tmpdir(), "nx-wf-")));
  try {
    const ana = await sesion(a.s, "ana", "guest"); const bea = await sesion(a.s, "bea", "guest"); const adm = await sesion(a.s, "admin", "admin");
    const id = idDe(await importar(a.base, ana, "Privado de Ana", grafo("ana")));
    assert.equal((await get(a.base, bea, `/workflows/${id}`)).status, 404);
    assert.equal((await get(a.base, bea, `/workflows/${id}/descargar`)).status, 404);
    for (const ruta of ["eliminar", "activar", "restaurar", "clasificar", "visibilidad", "version"]) assert.equal((await post(a.base, bea, `/workflows/${id}/${ruta}`, { numero: "1", contenido: "{}" })).status, 404, ruta);
    assert.doesNotMatch(await (await get(a.base, bea, "/workflows")).text(), /Privado de Ana/);
    assert.ok((await a.s.workflows.obtener({ id: "ana", role: "user" }, id)));
    // Invitado no puede crear compartido (el campo se ignora → privado).
    const idB = idDe(await importar(a.base, bea, "De Bea", grafo("bea"), { compartido: "1" }));
    assert.equal((await a.s.workflows.obtener({ id: "bea", role: "user" }, idB)).visibilidad, "privado");
    // Admin comparte el de Ana: Bea lo ve pero no lo gestiona.
    await post(a.base, adm, `/workflows/${id}/visibilidad`, { visibilidad: "compartido" });
    assert.equal((await get(a.base, bea, `/workflows/${id}`)).status, 200);
    await post(a.base, bea, `/workflows/${id}/eliminar`);
    assert.equal((await get(a.base, bea, `/workflows/${id}`)).status, 200);
    // Integridad: invitado 404; admin ve el informe.
    assert.equal((await post(a.base, bea, "/workflows/recuperar")).status, 404);
    assert.doesNotMatch(await (await get(a.base, bea, "/workflows")).text(), /Integridad/);
    await post(a.base, adm, "/workflows/recuperar");
    assert.match(await (await get(a.base, adm, "/workflows")).text(), /versionesHuerfanas/);
  } finally { await a.cerrar(); }
});

test("REAL: JSON hostil y CSRF; XSS escapado", async () => {
  const a = await arrancar(await mkdtemp(join(tmpdir(), "nx-wf-")));
  try {
    const u = await sesion(a.s, "ana", "guest");
    for (const malo of ["no es json", "{\"__proto__\":{\"x\":1}}", "[1,2]", "{}", JSON.stringify({ "1": { class_type: "X", inputs: {} }, "constructor": 1 }), "x".repeat(6 * 1024 * 1024)]) {
      const rr = await importar(a.base, u, "malo", malo); assert.equal(rr.headers.get("location"), "/workflows", malo.slice(0, 30) + " " + rr.status);
    }
    assert.equal((await a.s.workflows.listar({ id: "ana", role: "user" })).length, 0);
    assert.equal((await importar(a.base, u, "", grafo())).headers.get("location"), "/workflows");
    assert.equal((await importar(a.base, u, "ext", grafo(), { origen: "externo" })).headers.get("location"), "/workflows");
    assert.equal((await post(a.base, u, "/workflows/importar", { nombre: "x", contenido: JSON.stringify(grafo()) }, null)).headers.get("location"), "/workflows");
    assert.equal((await a.s.workflows.listar({ id: "ana", role: "user" })).length, 0);
    const id = idDe(await importar(a.base, u, `<img src=x onerror=alert(1)>`, grafo(), { etiquetas: "<script>", descripcion: "<svg onload=1>" }));
    const h = await (await get(a.base, u, `/workflows/${id}`)).text() + await (await get(a.base, u, "/workflows")).text();
    assert.doesNotMatch(h, /<img src=x|<svg onload|<script>/);
    // Solo validar: no guarda.
    const v = await post(a.base, u, "/workflows/validar", { contenido: JSON.stringify(grafo("otro")) });
    assert.equal(v.status, 200); assert.match(await v.text(), /PARCIAL/);
    assert.equal((await a.s.workflows.listar({ id: "ana", role: "user" })).length, 1);
  } finally { await a.cerrar(); }
});

test("REAL + SIMULADO(object_info): validación parcial sin ComfyUI; completa con el servidor falso", async () => {
  const falso = createServer((q, r) => {
    r.setHeader("content-type", "application/json");
    r.end(q.url === "/object_info" ? JSON.stringify(ESQUEMA) : JSON.stringify({ system: { comfyui_version: "falso" }, devices: [] }));
  });
  await new Promise<void>((ok) => falso.listen(0, "127.0.0.1", ok));
  const a = await arrancar(await mkdtemp(join(tmpdir(), "nx-wf-")));
  try {
    const u = await sesion(a.s, "ana", "guest");
    const id = idDe(await importar(a.base, u, "Con nodo raro", { ...grafo(), "9": { class_type: "NodoQueNoExiste", inputs: {} } }));
    assert.match(await (await get(a.base, u, `/workflows/${id}`)).text(), /PARCIAL/);
    await a.s.guardarAjustes({ comfyUrl: `http://127.0.0.1:${(falso.address() as { port: number }).port}` });
    const t = await (await get(a.base, u, `/workflows/${id}`)).text();
    assert.doesNotMatch(t, /PARCIAL/); assert.match(t, /NodoQueNoExiste/);
  } finally { await a.cerrar(); falso.close(); }
});

test("REAL disco: los workflows y sus versiones sobreviven al reinicio; formato visual no se puede activar", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-wf-"));
  let a = await arrancar(datos);
  const u = await sesion(a.s, "ana", "guest");
  const id = idDe(await importar(a.base, u, "Persistente", grafo()));
  await post(a.base, u, `/workflows/${id}/version`, { contenido: JSON.stringify(grafo("v2")) });
  const visual = { nodes: [{ id: 1, type: "SaveImage", pos: [0, 0], inputs: [], outputs: [] }], links: [] };
  const idV = idDe(await importar(a.base, u, "Visual", visual));
  await post(a.base, u, `/workflows/${idV}/activar`, { activo: "1" });
  assert.equal((await a.s.workflows.obtener({ id: "ana", role: "user" }, idV)).activo, false);
  assert.match(await (await get(a.base, u, `/workflows/${idV}`)).text(), /requiere conversión/i);
  await a.cerrar();
  a = await arrancar(datos);
  try {
    await a.s.arrancar();
    const u2 = await sesion(a.s, "otra", "admin");
    const act = { id: "ana", role: "user" as const };
    assert.equal((await a.s.workflows.obtener(act, id)).versionActual, 2);
    assert.equal((await a.s.workflows.versiones(act, id)).length, 2);
    assert.match(await (await get(a.base, u2, "/workflows")).text(), /Persistente/);
  } finally { await a.cerrar(); }
});
