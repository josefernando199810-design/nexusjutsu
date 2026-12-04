// Pruebas de la pantalla «Creación de prompts». HTTP REAL (servidor del laboratorio en 127.0.0.1 con servicios sobre
// carpeta temporal y disco real); el modelo de lenguaje y ComfyUI son SIMULADOS por un servidor falso OpenAI-compatible.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1]);
const BORRADOR = '```nexus-borrador\n{"destino":"crear-imagen","prompt":"Un faro al amanecer","referencias":[],"estilo":"Auto","calidad":"Normal"}\n```';

// ---- Servidor falso: LLM (SSE de OpenAI) + ComfyUI mínimo --------------------------------------------------------------
function falso(): Promise<{ server: Server; url: string; cerrado: () => number; apagar: () => void; encendido: { v: boolean } }> {
  let cerrados = 0;
  const encendido = { v: true };
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    if (url === "/system_stats") { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ system: { comfyui_version: "falso" }, devices: [] })); return; }
    if (url === "/object_info") { res.setHeader("content-type", "application/json"); res.end("{}"); return; }
    if (url === "/v1/models") { if (!encendido.v) { res.statusCode = 503; res.end("{}"); return; } res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ data: [{ id: "falso" }] })); return; }
    if (url === "/v1/chat/completions" && req.method === "POST") {
      let cuerpo = "";
      req.on("data", (d) => (cuerpo += d));
      req.on("end", () => {
        const msgs = (JSON.parse(cuerpo) as { messages: { role: string; content: string }[] }).messages;
        const ultimo = [...msgs].reverse().find((m) => m.role === "user")?.content ?? "";
        res.setHeader("content-type", "text/event-stream");
        const delta = (t: string) => res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: t } }] })}\n\n`);
        res.on("close", () => { if (!res.writableEnded) cerrados++; });
        if (ultimo.includes("lento")) { delta("Pensando"); return; } // nunca termina: el cliente debe cancelar
        if (ultimo.includes("borrador")) { delta("Te propongo esto. "); delta(BORRADOR.slice(0, 30)); delta(BORRADOR.slice(30)); }
        else delta("Hola, ") , delta("¿qué imagen quieres?");
        res.write("data: [DONE]\n\n");
        res.end();
      });
      return;
    }
    res.statusCode = 404; res.end();
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => ok({ server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, cerrado: () => cerrados, apagar: () => { encendido.v = false; }, encendido })));
}

type Mundo = { dir: string; s: Servicios; base: string; cerrar: () => Promise<void>; llm: Awaited<ReturnType<typeof falso>> };
const exec = async () => ({ stdout: "", stderr: "", code: 1 });
const ejecutores = () => ({ "crear-imagen": { disponible: async () => "SIMULADO: sin GPU.", validar: (p: unknown) => p, ejecutar: async () => [] } });

async function mundo(dir?: string, llm?: Awaited<ReturnType<typeof falso>>): Promise<Mundo> {
  const d = dir ?? (await mkdtemp(join(tmpdir(), "nx-prompts-")));
  const l = llm ?? (await falso());
  const s = await crearServicios({ datos: d, ejecutores, motor: { exec, cacheMs: 0 } });
  await s.guardarAjustes({ comfyUrl: l.url, llmUrl: l.url });
  await s.arrancar();
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  return {
    dir: d, s, llm: l, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    cerrar: async () => { await s.trabajos.detener(); srv.closeAllConnections(); await new Promise((r) => srv.close(r)); },
  };
}

type Sesion = { cookie: string; csrf: string; id: string };
async function entrar(m: Mundo, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  if (!(await m.s.sesiones.listar()).some((u) => u.nombre === nombre)) await m.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await m.s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: (await m.s.sesiones.deToken(token))!.csrf, id: nombre };
}
const get = (m: Mundo, u: Sesion, ruta: string) => fetch(m.base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const postForm = (m: Mundo, u: Sesion, ruta: string, campos: Record<string, string>, csrf = true) =>
  fetch(m.base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...(csrf ? { _csrf: u.csrf } : {}), ...campos }) });
async function nuevoChat(m: Mundo, u: Sesion): Promise<string> {
  const r = await postForm(m, u, "/creacion-prompts/nueva", {});
  assert.equal(r.status, 303);
  return r.headers.get("location")!.split("/").pop()!;
}
async function turno(m: Mundo, u: Sesion, chat: string, texto: string, senal?: AbortSignal) {
  return fetch(`${m.base}/api/prompts/${chat}/turno`, { method: "POST", signal: senal, headers: { cookie: u.cookie, "content-type": "application/json", "x-csrf": u.csrf }, body: JSON.stringify({ texto }) });
}
const parsear = (t: string) => t.split("\n\n").filter((b) => b.startsWith("data: ")).map((b) => JSON.parse(b.slice(6)) as { tipo: string; [k: string]: unknown });
const esperar = async (cond: () => Promise<boolean> | boolean, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await cond()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail("condición no cumplida a tiempo"); };

test("SIMULADO modelo / REAL HTTP+disco: turno por SSE persiste mensajes y la página los muestra", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    const chat = await nuevoChat(m, u);
    const r = await turno(m, u, chat, "Hola <b>asistente</b>");
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type")!, /text\/event-stream/);
    const ev = parsear(await r.text());
    assert.deepEqual(ev.map((e) => e.tipo), ["inicio", "texto", "texto", "fin"]);
    assert.equal(ev.at(-1)!.estado, "completo");
    const guardado = await m.s.conversaciones.get({ id: "ana", role: "admin" }, chat);
    assert.deepEqual(guardado.messages.map((x) => [x.role, x.status]), [["user", "completo"], ["assistant", "completo"]]);
    assert.equal(guardado.messages[1].content, "Hola, ¿qué imagen quieres?");
    const html = await (await get(m, u, `/creacion-prompts/${chat}`)).text();
    assert.ok(html.includes("¿qué imagen quieres?"));
    assert.ok(!html.includes("<b>asistente</b>"), "el texto del usuario debe ir escapado");
    assert.ok(html.includes("&lt;b&gt;asistente&lt;/b&gt;"));
    assert.ok(html.includes("/estatico/prompts.js"));
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("SIMULADO modelo: cancelar (acción explícita POST /cancelar) corta al modelo y deja el mensaje «incompleto»", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    const chat = await nuevoChat(m, u);
    const c = new AbortController();
    const r = await turno(m, u, chat, "responde lento", c.signal);
    const lector = r.body!.getReader();
    let visto = "";
    while (!visto.includes("Pensando")) { const { value, done } = await lector.read(); if (done) break; visto += new TextDecoder().decode(value); }
    // Desde el cambio «el turno sigue aunque el cliente se desconecte», cerrar la conexión ya no cancela: se cancela con la ruta explícita.
    const rc = await fetch(`${m.base}/api/prompts/${chat}/cancelar`, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/json", "x-csrf": u.csrf }, body: "{}" });
    assert.equal(rc.status, 200);
    c.abort();
    await lector.cancel().catch(() => {});
    const a = { id: "ana", role: "admin" as const };
    await esperar(async () => (await m.s.conversaciones.get(a, chat)).messages.at(-1)?.status === "incompleto");
    assert.equal((await m.s.conversaciones.get(a, chat)).messages.at(-1)!.content, "Pensando");
    await esperar(() => m.llm.cerrado() >= 1); // el modelo vio cerrarse la conexión: se canceló de verdad
    const html = await (await get(m, u, `/creacion-prompts/${chat}`)).text();
    assert.ok(html.includes("Respuesta interrumpida"));
    // el chat queda libre para otro turno
    const r2 = await turno(m, u, chat, "otra cosa");
    assert.equal(r2.status, 200);
    await r2.text();
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("REAL disco: tras reinicio, un mensaje «generando» pasa a «incompleto» (recoverInterrupted al arrancar)", async () => {
  const llm = await falso();
  const m1 = await mundo(undefined, llm);
  const u1 = await entrar(m1, "ana", "admin");
  const chat = await nuevoChat(m1, u1);
  const a = { id: "ana", role: "admin" as const };
  await m1.s.conversaciones.addMessage(a, chat, { role: "user", content: "hola" });
  await m1.s.conversaciones.addMessage(a, chat, { role: "assistant", content: "parcial", status: "generando" });
  await m1.cerrar(); // «caída»: nadie lo marcó
  const m2 = await mundo(m1.dir, llm);
  try {
    const u2 = await entrar(m2, "ana", "admin");
    const ms = (await m2.s.conversaciones.get(a, chat)).messages;
    assert.equal(ms[1].status, "incompleto");
    assert.equal(ms[1].content, "parcial");
    const html = await (await get(m2, u2, `/creacion-prompts/${chat}`)).text();
    assert.ok(html.includes("parcial") && html.includes("Respuesta interrumpida"));
  } finally { await m2.cerrar(); await rm(m1.dir, { recursive: true, force: true }); llm.server.close(); }
});

test("REAL HTTP: aislamiento entre usuarios y CSRF", async () => {
  const m = await mundo();
  try {
    const ana = await entrar(m, "ana", "admin");
    const beto = await entrar(m, "beto", "guest");
    const chat = await nuevoChat(m, beto);
    // ajeno = no encontrado (también para la administración)
    assert.equal((await get(m, ana, `/creacion-prompts/${chat}`)).status, 404);
    assert.equal((await turno(m, ana, chat, "hola")).status, 404);
    assert.equal((await postForm(m, ana, `/creacion-prompts/${chat}/borrar`, {})).status, 303);
    assert.ok(await m.s.conversaciones.get({ id: "beto", role: "guest" }, chat), "el admin no pudo borrar el chat ajeno");
    assert.equal((await postForm(m, ana, `/creacion-prompts/${chat}/renombrar`, { titulo: "x" })).headers.get("location"), "/creacion-prompts");
    assert.equal((await m.s.conversaciones.get({ id: "beto", role: "guest" }, chat)).title, "Conversación nueva");
    const lista = await (await get(m, ana, "/creacion-prompts")).text();
    assert.ok(!lista.includes(chat));
    // CSRF ausente o inválido → rechazado y sin efectos
    const sinCsrf = await postForm(m, beto, "/creacion-prompts/nueva", {}, false);
    assert.equal(sinCsrf.status, 303);
    assert.ok(sinCsrf.headers.get("location"));
    assert.equal((await m.s.conversaciones.list({ id: "beto", role: "guest" })).length, 1);
    const api = await fetch(`${m.base}/api/prompts/${chat}/turno`, { method: "POST", headers: { cookie: beto.cookie, "content-type": "application/json" }, body: JSON.stringify({ texto: "hola" }) });
    assert.equal(api.status, 403);
    assert.equal((await m.s.conversaciones.get({ id: "beto", role: "guest" }, chat)).messages.length, 0);
    // sin sesión
    assert.equal((await fetch(`${m.base}/creacion-prompts`, { redirect: "manual" })).status, 303);
    // texto vacío / demasiado largo
    assert.equal((await turno(m, beto, chat, "   ")).status, 400);
    assert.equal((await turno(m, beto, chat, "x".repeat(9000))).status, 400);
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("SIMULADO modelo / REAL cola: borrador → revisar → confirmar encola (pendiente de validación) y el token es de un solo uso", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    const chat = await nuevoChat(m, u);
    const ev = parsear(await (await turno(m, u, chat, "hazme un borrador")).text());
    const b = ev.find((e) => e.tipo === "borrador-vista")!;
    assert.ok(b, "debe emitirse un borrador");
    assert.ok(!JSON.stringify(ev).includes("confirmationToken"), "el token no sale al navegador");
    const bid = b.id as string;
    const pagina = await (await get(m, u, `/creacion-prompts/${chat}`)).text();
    assert.ok(pagina.includes("Un faro al amanecer") && pagina.includes("Revisar y enviar"));
    // otro usuario no puede tocarlo
    const beto = await entrar(m, "beto", "guest");
    await postForm(m, beto, `/creacion-prompts/${chat}/borrador/${bid}/confirmar`, {});
    assert.equal((await m.s.trabajos.listar({ id: "beto", rol: "guest" })).length, 0);
    assert.equal((await m.s.trabajos.listar({ id: "ana", rol: "admin" })).length, 0);
    // confirmar sin revisar ni token válido no encola... (el token de la preparación del asistente sí existe: se exige pasar por «Revisar»)
    const rev = await postForm(m, u, `/creacion-prompts/${chat}/borrador/${bid}/revisar`, {});
    assert.match(rev.headers.get("location")!, /\?revisar=/);
    const panel = await (await get(m, u, rev.headers.get("location")!)).text();
    assert.ok(panel.includes("Confirmar y encolar") && panel.includes("Coste relativo estimado"));
    const ok = await postForm(m, u, `/creacion-prompts/${chat}/borrador/${bid}/confirmar`, {});
    assert.equal(ok.status, 303);
    const trabajos = await m.s.trabajos.listar({ id: "ana", rol: "admin" });
    assert.equal(trabajos.length, 1);
    assert.equal(trabajos[0].tipo, "crear-imagen");
    assert.deepEqual((trabajos[0].parametros as { prompt: string }).prompt, "Un faro al amanecer");
    await esperar(async () => (await m.s.trabajos.listar({ id: "ana", rol: "admin" }))[0].estado === "pendiente-validacion");
    // segunda confirmación: ya no está pendiente
    await postForm(m, u, `/creacion-prompts/${chat}/borrador/${bid}/confirmar`, {});
    assert.equal((await m.s.trabajos.listar({ id: "ana", rol: "admin" })).length, 1);
    // descartar
    const ev2 = parsear(await (await turno(m, u, chat, "otro borrador")).text());
    const bid2 = ev2.find((e) => e.tipo === "borrador-vista")!.id as string;
    await postForm(m, u, `/creacion-prompts/${chat}/borrador/${bid2}/descartar`, {});
    assert.ok(!(await (await get(m, u, `/creacion-prompts/${chat}`)).text()).includes(`borrador-${bid2}`));
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("SIMULADO modelo / REAL: tipo de trabajo inexistente muestra el error y referencias ajenas se rechazan", async () => {
  const llm = await falso();
  const dir = await mkdtemp(join(tmpdir(), "nx-prompts-"));
  const s = await crearServicios({ datos: dir, ejecutores: () => ({}), motor: { exec, cacheMs: 0 } }); // sin ejecutores
  await s.guardarAjustes({ comfyUrl: llm.url, llmUrl: llm.url });
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  const m: Mundo = { dir, s, llm, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, cerrar: async () => { srv.closeAllConnections(); srv.close(); } };
  try {
    const u = await entrar(m, "ana", "admin");
    const chat = await nuevoChat(m, u);
    const bid = parsear(await (await turno(m, u, chat, "hazme un borrador")).text()).find((e) => e.tipo === "borrador-vista")!.id as string;
    await postForm(m, u, `/creacion-prompts/${chat}/borrador/${bid}/revisar`, {});
    const r = await postForm(m, u, `/creacion-prompts/${chat}/borrador/${bid}/confirmar`, {});
    assert.equal(r.status, 303);
    const flash = decodeURIComponent(r.headers.getSetCookie().find((c) => c.startsWith("nx_flash="))!.split(";")[0].slice(9));
    assert.match(flash, /Tipo de trabajo desconocido/);
    assert.equal((await s.trabajos.listar({ id: "ana", rol: "admin" })).length, 0);
    // tras el fallo se puede reintentar sin regenerar (nuevo token): sigue pendiente
    assert.ok((await (await get(m, u, `/creacion-prompts/${chat}`)).text()).includes("Revisar y enviar"));
  } finally { await m.cerrar(); await rm(dir, { recursive: true, force: true }); llm.server.close(); }
});

test("REAL HTTP+disco: adjuntar imagen subida, mostrarla solo a su dueño y rechazar no imágenes", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    const beto = await entrar(m, "beto", "guest");
    const chat = await nuevoChat(m, u);
    await (await turno(m, u, chat, "hola")).text();
    const subir = async (datos: Uint8Array, tipo = "imagen") => (await fetch(`${m.base}/api/subidas?tipo=${tipo}`, { method: "POST", headers: { cookie: u.cookie, "x-csrf": u.csrf, "x-nombre": "foto.png", "content-type": "application/octet-stream" }, body: datos as unknown as BodyInit })).json() as Promise<{ id: string }>;
    const sub = await subir(PNG);
    const r = await postForm(m, u, `/creacion-prompts/${chat}/adjuntar`, { subida: sub.id });
    assert.equal(r.status, 303);
    const msg = (await m.s.conversaciones.get({ id: "ana", role: "admin" }, chat)).messages.find((x) => x.role === "user")!;
    assert.equal(msg.attachments?.length, 1);
    const attId = msg.attachments![0].id;
    const img = await get(m, u, `/creacion-prompts/${chat}/adjunto/${attId}`);
    assert.equal(img.status, 200);
    assert.equal(img.headers.get("content-type"), "image/png");
    assert.equal((await get(m, beto, `/creacion-prompts/${chat}/adjunto/${attId}`)).status, 404);
    assert.ok((await (await get(m, u, `/creacion-prompts/${chat}`)).text()).includes(`/adjunto/${attId}`));
    // subida ajena o inexistente
    const betoSub = await (await fetch(`${m.base}/api/subidas`, { method: "POST", headers: { cookie: beto.cookie, "x-csrf": beto.csrf, "x-nombre": "b.png" }, body: PNG as unknown as BodyInit })).json() as { id: string };
    await postForm(m, u, `/creacion-prompts/${chat}/adjuntar`, { subida: betoSub.id });
    assert.equal((await m.s.conversaciones.get({ id: "ana", role: "admin" }, chat)).messages.find((x) => x.role === "user")!.attachments?.length, 1);
    // sin selección
    const vacio = await postForm(m, u, `/creacion-prompts/${chat}/adjuntar`, { subida: "" });
    assert.equal(vacio.status, 303);
    // borrar la conversación elimina el adjunto en disco
    await postForm(m, u, `/creacion-prompts/${chat}/borrar`, {});
    assert.equal((await get(m, u, `/creacion-prompts/${chat}`)).status, 404);
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("REAL HTTP: sin modelo local se muestra pendiente, se bloquea el envío y el historial sigue gestionable", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    const chat = await nuevoChat(m, u);
    await (await turno(m, u, chat, "hola")).text();
    m.llm.apagar();
    const html = await (await get(m, u, `/creacion-prompts/${chat}`)).text();
    assert.ok(html.includes("Pendiente de validación"));
    assert.match(html, /<button id="pr-enviar"[^>]*disabled/);
    assert.ok(html.includes("¿qué imagen quieres?"), "el historial sigue visible");
    const r = await turno(m, u, chat, "hola otra vez");
    assert.equal(r.status, 409);
    const f = await postForm(m, u, `/creacion-prompts/${chat}/enviar`, { texto: "sin JS" });
    assert.equal(f.status, 303);
    assert.equal((await m.s.conversaciones.get({ id: "ana", role: "admin" }, chat)).messages.length, 2);
    // gestionar: renombrar y borrar
    await postForm(m, u, `/creacion-prompts/${chat}/renombrar`, { titulo: "Mi <chat>" });
    const lista = await (await get(m, u, "/creacion-prompts")).text();
    assert.ok(lista.includes("Mi &lt;chat&gt;"));
    await postForm(m, u, `/creacion-prompts/${chat}/borrar`, {});
    assert.equal((await m.s.conversaciones.list({ id: "ana", role: "admin" })).length, 0);
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("SIMULADO modelo / REAL HTTP: sin JS el formulario ejecuta el turno completo y redirige", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    const chat = await nuevoChat(m, u);
    const r = await postForm(m, u, `/creacion-prompts/${chat}/enviar`, { texto: "hazme un borrador" });
    assert.equal(r.status, 303);
    assert.equal(r.headers.get("location"), `/creacion-prompts/${chat}`);
    const msgs = (await m.s.conversaciones.get({ id: "ana", role: "admin" }, chat)).messages;
    assert.equal(msgs.length, 2);
    assert.ok(msgs[1].content.startsWith("Te propongo esto."));
    assert.ok(!msgs[1].content.includes("nexus-borrador"), "el bloque no se guarda en el historial visible");
    assert.ok((await (await get(m, u, `/creacion-prompts/${chat}`)).text()).includes("Un faro al amanecer"));
    // título automático desde el primer mensaje
    assert.equal((await m.s.conversaciones.get({ id: "ana", role: "admin" }, chat)).title, "hazme un borrador");
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});

test("REAL HTTP: los archivos estáticos de la pantalla se sirven", async () => {
  const m = await mundo();
  try {
    const u = await entrar(m, "ana", "admin");
    assert.equal((await get(m, u, "/estatico/prompts.js")).status, 200);
    assert.equal((await get(m, u, "/estatico/prompts.css")).status, 200);
  } finally { await m.cerrar(); await rm(m.dir, { recursive: true, force: true }); m.llm.server.close(); }
});
