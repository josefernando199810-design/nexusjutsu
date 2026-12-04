// Pruebas de «Mis generaciones/personajes/proyectos» y «Cola» sobre servicios REALES en disco y servidor HTTP REAL en 127.0.0.1.
// El ejecutor "prueba" es un doble (SIMULADO) que escribe un PNG REAL; no usa GPU ni ComfyUI.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Server } from "node:http";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => Promise<boolean>, ms = 5000) { const fin = Date.now() + ms; while (Date.now() < fin) { if (await cond()) return; await espera(20); } throw new Error("tiempo agotado"); }

const ejecutorPrueba: Ejecutor = {
  async disponible() { return null; },
  validar(p) { return p ?? {}; },
  async ejecutar(_t, c) { c.progreso(0.5, "A medias"); await writeFile(join(c.dir, "salida.png"), PNG); return [{ nombre: "salida.png", mime: "image/png", bytes: PNG.length }]; },
};
const ejecutorNoDisponible: Ejecutor = { ...ejecutorPrueba, async disponible() { return "Necesita ComfyUI con un modelo de vídeo."; } };

type Mundo = { dir: string; s: Servicios; server: Server; base: string; tokens: Record<string, string> };
async function arrancar(dir?: string): Promise<Mundo> {
  const d = dir ?? await mkdtemp(join(tmpdir(), "nx-bib-"));
  const s = await crearServicios({ datos: d, ejecutores: () => ({ prueba: ejecutorPrueba, video: ejecutorNoDisponible }) });
  if (!(await s.sesiones.hayUsuarios())) {
    await s.sesiones.crearPrimerAdmin("admin", "contrasena-larga");
    await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-ana1" });
    await s.sesiones.crearUsuario({ nombre: "beto", rol: "guest", contrasena: "contrasena-beto" });
  }
  await s.arrancar();
  const server = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const tokens: Record<string, string> = {};
  for (const [n, c] of [["admin", "contrasena-larga"], ["ana", "contrasena-ana1"], ["beto", "contrasena-beto"]]) tokens[n] = (await s.sesiones.entrar(n, c)).token;
  return { dir: d, s, server, base, tokens };
}
const cerrar = async (m: Mundo) => { await m.s.trabajos.detener(); await new Promise((r) => m.server.close(r)); (m.server as Server).closeAllConnections?.(); };

function cliente(m: Mundo, quien: string) {
  const token = m.tokens[quien];
  let csrf: string | null = null;
  const cab = () => ({ cookie: `nx_sesion=${encodeURIComponent(token)}` });
  const tokenCsrf = async () => csrf ??= (await m.s.sesiones.deToken(token))!.csrf;
  return {
    async get(ruta: string, extra: Record<string, string> = {}) { return fetch(m.base + ruta, { headers: { ...cab(), ...extra }, redirect: "manual" }); },
    async post(ruta: string, campos: Record<string, string | string[]> = {}, conCsrf = true) {
      const f = new URLSearchParams();
      if (conCsrf) f.set("_csrf", await tokenCsrf());
      for (const [k, v] of Object.entries(campos)) for (const x of Array.isArray(v) ? v : [v]) f.append(k, x);
      return fetch(m.base + ruta, { method: "POST", headers: { ...cab(), "content-type": "application/x-www-form-urlencoded" }, body: f.toString(), redirect: "manual" });
    },
    async flash(r: Response) { const sc = r.headers.get("set-cookie") ?? ""; const mm = /nx_flash=([^;]+)/.exec(sc); return mm ? JSON.parse(decodeURIComponent(mm[1])) as { tipo: string; texto: string } : null; },
  };
}
async function generar(m: Mundo, quien: string, titulo = "Mi imagen") {
  const t = await m.s.trabajos.encolar({ id: quien, rol: quien === "admin" ? "admin" : "guest" }, { tipo: "prueba", titulo, parametros: { prompt: "un <b>gato</b>" } });
  await hasta(async () => { const x = await m.s.trabajos.obtener({ id: quien, rol: "admin" }, t.id); return x.estado === "completado" && !!x.elementoId; });
  return m.s.trabajos.obtener({ id: quien, rol: "admin" }, t.id);
}

test("SIMULADO+REAL: encolar → completado → elemento → salida → compartir → conmigo → no borra → transferir → aceptar", async () => {
  const m = await arrancar();
  try {
    const ana = cliente(m, "ana"), beto = cliente(m, "beto");
    const t = await generar(m, "ana");
    // Salida real servida por la cola
    const sal = await ana.get(`/salidas/${t.id}/salida.png`);
    assert.equal(sal.status, 200);
    assert.equal(sal.headers.get("content-type"), "image/png");
    assert.deepEqual(Buffer.from(await sal.arrayBuffer()), PNG);
    const desc = await ana.get(`/salidas/${t.id}/salida.png?descargar=1`);
    assert.match(desc.headers.get("content-disposition")!, /^attachment/);
    const rango = await ana.get(`/salidas/${t.id}/salida.png`, { range: "bytes=0-3" });
    assert.equal(rango.status, 206);
    assert.equal((await rango.arrayBuffer()).byteLength, 4);
    // Aparece en Mis generaciones con la miniatura real y el texto escapado
    const lista = await (await ana.get("/biblioteca")).text();
    assert.ok(lista.includes(`/biblioteca/${t.elementoId}/archivo/salida.png`));
    const det = await ana.get(`/biblioteca/${t.elementoId}`);
    const html = await det.text();
    assert.equal(det.status, 200);
    assert.ok(html.includes("un &lt;b&gt;gato&lt;/b&gt;") && !html.includes("un <b>gato"));
    // Beto no ve nada (aislamiento)
    assert.equal((await beto.get(`/biblioteca/${t.elementoId}`)).status, 404);
    assert.equal((await beto.get(`/biblioteca/${t.elementoId}/archivo/salida.png`)).status, 404);
    assert.equal((await beto.get(`/salidas/${t.id}/salida.png`)).status, 404);
    assert.equal((await beto.get(`/api/trabajos/${t.id}`)).status, 404);
    assert.equal((await beto.post(`/cola/${t.id}/eliminar`)).status, 303);
    assert.ok(await m.s.trabajos.obtener({ id: "ana", rol: "guest" }, t.id), "el trabajo de ana sigue ahí");
    assert.equal((await beto.get("/api/trabajos").then((r) => r.json()) as unknown[]).length, 0);
    // CSRF ausente → rechazado
    const sinCsrf = await ana.post(`/elementos/${t.elementoId}/compartir`, { usuario: "beto" }, false);
    assert.equal((await ana.flash(sinCsrf))?.tipo, "error");
    assert.equal((await beto.get(`/biblioteca/${t.elementoId}`)).status, 404);
    // Compartir con beto
    await ana.post(`/elementos/${t.elementoId}/compartir`, { usuario: ["beto"] });
    assert.ok((await (await beto.get("/biblioteca?filtro=conmigo")).text()).includes(`/biblioteca/${t.elementoId}`));
    assert.ok(!(await (await beto.get("/biblioteca")).text()).includes(`/biblioteca/${t.elementoId}`), "no está en «solo los míos»");
    assert.equal((await beto.get(`/biblioteca/${t.elementoId}/archivo/salida.png`)).status, 200);
    // Beto no puede borrar ni compartir
    const borrar = await beto.post(`/elementos/${t.elementoId}/borrar`);
    assert.equal((await beto.flash(borrar))?.tipo, "error");
    assert.ok(await m.s.compartir.obtener({ id: "ana", role: "guest" }, t.elementoId!));
    const comp = await beto.post(`/elementos/${t.elementoId}/compartir`, { todos: "1" });
    assert.equal((await beto.flash(comp))?.tipo, "error");
    // Beto copia a su biblioteca
    const cp = await beto.post(`/elementos/${t.elementoId}/copiar`);
    assert.equal(cp.status, 303);
    assert.equal((await m.s.compartir.buscar({ id: "beto", role: "guest" }, { tipo: "generacion" })).length, 1);
    // Transferir → pendiente → aceptar
    await ana.post(`/elementos/${t.elementoId}/transferir`, { a: "beto" });
    assert.ok((await (await beto.get("/biblioteca")).text()).includes("quiere transferirte"));
    await beto.post(`/elementos/${t.elementoId}/aceptar`);
    assert.equal((await m.s.compartir.obtener({ id: "beto", role: "guest" }, t.elementoId!)).esMio, true);
    assert.equal((await ana.get(`/biblioteca/${t.elementoId}`)).status, 404);
    // El dueño nuevo sigue viendo la imagen (aunque el trabajo sea de ana)
    assert.equal((await beto.get(`/biblioteca/${t.elementoId}/archivo/salida.png`)).status, 200);
    // Auditoría visible para el dueño y no para otros
    assert.ok((await (await beto.get(`/biblioteca/${t.elementoId}`)).text()).includes("Aceptó la transferencia"));
  } finally { await cerrar(m); }
});

test("SIMULADO: favorito, colección, etiquetas, renombrar, búsqueda y borrar la propia generación", async () => {
  const m = await arrancar();
  try {
    const ana = cliente(m, "ana");
    const t = await generar(m, "ana", "Atardecer");
    const id = t.elementoId!;
    await ana.post(`/elementos/${id}/renombrar`, { nombre: "Atardecer rojo" });
    await ana.post(`/elementos/${id}/etiquetas`, { etiquetas: "paisaje, rojo" });
    await ana.post(`/elementos/${id}/favorito`, { valor: "1" });
    await ana.post(`/elementos/${id}/coleccion`, { nuevaColeccion: "Mis paisajes" });
    assert.ok((await (await ana.get("/biblioteca?q=rojo&etiqueta=paisaje")).text()).includes("Atardecer rojo"));
    assert.ok(!(await (await ana.get("/biblioteca?q=zzz")).text()).includes("Atardecer rojo"));
    const cols = await (await ana.get("/biblioteca/colecciones")).text();
    assert.ok(cols.includes("Mis paisajes") && cols.includes("Favoritos"));
    const [col] = (await m.s.compartir.listarColecciones({ id: "ana", role: "guest" })).filter((x) => !x.favoritos);
    assert.equal((await (await ana.get(`/biblioteca/colecciones/${col.id}`)).text()).includes("Atardecer rojo"), true);
    assert.equal((await cliente(m, "beto").get(`/biblioteca/colecciones/${col.id}`)).status, 404);
    await ana.post(`/elementos/${id}/borrar`);
    assert.equal((await ana.get(`/biblioteca/${id}`)).status, 404);
  } finally { await cerrar(m); }
});

test("SIMULADO: personaje con imagen de referencia, proyecto vinculado, compartir con todos y datos hostiles", async () => {
  const m = await arrancar();
  try {
    const ana = cliente(m, "ana"), beto = cliente(m, "beto");
    const sub = await m.s.subidas.guardar({ id: "ana" }, "ref.png", new Uint8Array(PNG), ["imagen"]);
    const ajena = await m.s.subidas.guardar({ id: "beto" }, "b.png", new Uint8Array(PNG), ["imagen"]);
    // Imagen ajena → rechazada
    const mal = await ana.post("/personajes/crear", { nombre: "X", imagen: [ajena.id] });
    assert.equal((await ana.flash(mal))?.tipo, "error");
    assert.equal((await m.s.compartir.buscar({ id: "ana", role: "guest" }, { tipo: "personaje" })).length, 0);
    const ok = await ana.post("/personajes/crear", { nombre: "<script>alert(1)</script>", descripcion: "Valiente", rasgos: "alto, serio", imagen: [sub.id] });
    const loc = ok.headers.get("location")!;
    assert.match(loc, /^\/personajes\//);
    const pagina = await (await ana.get(loc)).text();
    assert.ok(!pagina.includes("<script>alert(1)"));
    const pid = loc.split("/").pop()!;
    assert.equal((await ana.get(`/elementos/${pid}/imagen/${sub.id}`)).status, 200);
    assert.equal((await beto.get(`/elementos/${pid}/imagen/${sub.id}`)).status, 404);
    assert.equal((await ana.get(`/biblioteca/${pid}`)).status, 404, "un personaje no se abre como generación");
    // Proyecto vinculando el personaje; beto no lo ve hasta que se comparte
    const pr = await ana.post("/proyectos/crear", { nombre: "Cortometraje", descripcion: "d", vinculo: [pid] });
    const proy = pr.headers.get("location")!;
    assert.ok(!(await (await beto.get("/proyectos?filtro=todo")).text()).includes("Cortometraje"));
    await ana.post(`/elementos/${pid}/compartir`, { todos: "1" });
    assert.equal((await beto.get(`/elementos/${pid}/imagen/${sub.id}`)).status, 200, "visible para todos → imagen visible");
    assert.ok((await (await beto.get("/personajes?filtro=publicas")).text()).includes("&lt;script&gt;"));
    // Beto no edita
    const ed = await beto.post(`/elementos/${pid}/editar`, { nombre: "hack" });
    assert.equal((await beto.flash(ed))?.tipo, "error");
    // Ana edita y quita la imagen
    await ana.post(`/elementos/${pid}/editar`, { nombre: "Heroína", descripcion: "Nueva" });
    const el = await m.s.compartir.obtener({ id: "ana", role: "guest" }, pid);
    assert.equal(el.nombre, "Heroína");
    assert.deepEqual((el.contenido as { imagenes: string[] }).imagenes, []);
    // Dejar de compartir
    await ana.post(`/elementos/${pid}/dejar-de-compartir`, { todo: "1" });
    assert.equal((await beto.get(`/personajes/${pid}`)).status, 404);
    // Editar proyecto
    await ana.post(`/elementos/${proy.split("/").pop()}/editar`, { nombre: "Corto 2", descripcion: "x" });
    assert.ok((await (await ana.get(proy)).text()).includes("Corto 2"));
    await ana.post(`/elementos/${pid}/borrar`);
    assert.equal((await ana.get(proy)).status, 200, "el proyecto sigue abriéndose aunque el personaje vinculado ya no exista");
  } finally { await cerrar(m); }
});

test("SIMULADO: cola — lista, pendiente de validación con motivo, cancelar, reintentar, eliminar y aislamiento", async () => {
  const m = await arrancar();
  try {
    const ana = cliente(m, "ana"), beto = cliente(m, "beto"), admin = cliente(m, "admin");
    const tv = await m.s.trabajos.encolar({ id: "ana", rol: "guest" }, { tipo: "video", titulo: "Clip", parametros: {} });
    await hasta(async () => (await m.s.trabajos.obtener({ id: "ana", rol: "guest" }, tv.id)).estado === "pendiente-validacion");
    const pag = await (await ana.get("/cola")).text();
    assert.ok(pag.includes("Necesita ComfyUI con un modelo de vídeo.") && pag.includes(`data-trabajo="${tv.id}"`) && pag.includes("data-barra"));
    assert.ok(!(await (await beto.get("/cola")).text()).includes("Clip"));
    assert.equal((await beto.get("/api/trabajos")).status, 200);
    assert.equal((await beto.post(`/cola/${tv.id}/cancelar`)).status, 303);
    assert.equal((await m.s.trabajos.obtener({ id: "ana", rol: "guest" }, tv.id)).estado, "pendiente-validacion", "beto no pudo cancelar");
    assert.equal((await beto.get(`/api/trabajos/${tv.id}`)).status, 404);
    // El admin ve el de ana solo con el interruptor
    assert.ok(!(await (await admin.get("/cola")).text()).includes("Clip"));
    assert.ok((await (await admin.get("/cola?todos=1")).text()).includes("Clip"));
    assert.ok(!(await (await beto.get("/cola?todos=1")).text()).includes("Clip"));
    // API JSON con estadoTexto
    const j = await (await ana.get(`/api/trabajos/${tv.id}`)).json() as { estadoTexto: string };
    assert.equal(j.estadoTexto, "Pendiente de validación");
    await ana.post(`/cola/${tv.id}/cancelar`);
    assert.equal((await m.s.trabajos.obtener({ id: "ana", rol: "guest" }, tv.id)).estado, "cancelado");
    await ana.post(`/cola/${tv.id}/reintentar`);
    await hasta(async () => (await m.s.trabajos.obtener({ id: "ana", rol: "guest" }, tv.id)).estado === "pendiente-validacion");
    await ana.post(`/cola/${tv.id}/eliminar`);
    assert.equal((await ana.get(`/api/trabajos/${tv.id}`)).status, 404);
    // Sin sesión: API 401
    assert.equal((await fetch(m.base + "/api/trabajos", { redirect: "manual" })).status, 401);
    // Salida con nombre hostil
    const t = await generar(m, "ana");
    assert.equal((await ana.get(`/salidas/${t.id}/..%2F..%2Ftablas%2Fusuarios.json`)).status, 404);
    assert.equal((await ana.get(`/salidas/${t.id}/nada.png`)).status, 404);
  } finally { await cerrar(m); }
});

test("REAL: SSE entrega eventos del usuario (no los ajenos) con estadoTexto y se cierra al abortar", async () => {
  const m = await arrancar();
  try {
    const ana = m.tokens.ana, beto = m.tokens.beto;
    const ctl = new AbortController();
    const r = await fetch(m.base + "/api/trabajos/eventos", { headers: { cookie: `nx_sesion=${encodeURIComponent(ana)}` }, signal: ctl.signal });
    assert.equal(r.headers.get("content-type"), "text/event-stream; charset=utf-8");
    const lector = r.body!.getReader();
    let buf = "";
    const leer = (async () => { for (;;) { const { value, done } = await lector.read(); if (done) return; buf += Buffer.from(value).toString("utf8"); } })().catch(() => {});
    await m.s.trabajos.encolar({ id: "beto", rol: "guest" }, { tipo: "prueba", titulo: "De beto", parametros: {} });
    const t = await m.s.trabajos.encolar({ id: "ana", rol: "guest" }, { tipo: "prueba", titulo: "De ana", parametros: {} });
    await hasta(async () => buf.includes('"estado":"completado"') && buf.includes(t.id));
    const datos = buf.split("\n").filter((l) => l.startsWith("data: ")).map((l) => JSON.parse(l.slice(6)) as { id: string; estadoTexto: string; estado: string });
    assert.ok(datos.length >= 2 && datos.every((d) => d.id && d.estadoTexto));
    assert.ok(datos.some((d) => d.estadoTexto === "Completado"));
    assert.ok(datos.every((d) => d.id === t.id), "ningún evento de beto");
    void beto;
    ctl.abort();
    await leer;
  } finally { await cerrar(m); }
});

test("REAL: persistencia tras reinicio (mismos datos, servicios nuevos)", async () => {
  const m = await arrancar();
  const t = await generar(m, "ana", "Persistente");
  await cerrar(m);
  const m2 = await arrancar(m.dir);
  try {
    const ana = cliente(m2, "ana");
    assert.ok((await (await ana.get("/biblioteca")).text()).includes("Persistente"));
    assert.equal((await ana.get(`/salidas/${t.id}/salida.png`)).status, 200);
    assert.equal((await ana.get(`/biblioteca/${t.elementoId}/archivo/salida.png`)).status, 200);
    assert.ok((await (await ana.get("/cola")).text()).includes("Persistente"));
  } finally { await cerrar(m2); }
});
