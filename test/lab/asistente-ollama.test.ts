// Pruebas del cliente Ollama y su gancho de liberación. SIMULADAS: el «Ollama» es un servidor node:http falso en 127.0.0.1;
// no hay ningún modelo real ni Ollama real.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { adaptarComoModeloLocal, crearClienteOllama, crearLiberadorOllama, MODELO_OLLAMA_POR_DEFECTO } from "../../lib/lab/asistente/ollama.ts";
import { LocalModelError } from "../../lib/lab/prompts/adaptador.ts";
import { crearAsistente } from "../../lib/lab/prompts/asistente.ts";
import { createConversations, type ChatRecord, type ChatStore } from "../../lib/lab/prompts/conversaciones.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";

type Peticion = { url: string; metodo: string; cuerpo: Record<string, unknown> };
async function ollamaFalso(manejar: (p: Peticion, res: ServerResponse, req: IncomingMessage) => void) {
  const vistas: Peticion[] = [];
  const server = createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d));
    req.on("end", () => { const p = { url: req.url ?? "", metodo: req.method ?? "", cuerpo: b ? JSON.parse(b) : {} }; vistas.push(p); manejar(p, res, req); });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, vistas, cerrar: () => { server.closeAllConnections(); return new Promise<void>((r) => server.close(() => r())); } };
}
const ndjson = (res: ServerResponse, trozos: string[], fin = true) => {
  res.writeHead(200, { "content-type": "application/x-ndjson" });
  for (const t of trozos) res.write(JSON.stringify({ message: { role: "assistant", content: t }, done: false }) + "\n");
  if (fin) res.end(JSON.stringify({ message: { role: "assistant", content: "" }, done: true }) + "\n");
};
const msg = [{ role: "user" as const, content: "hola" }];

test("[SIMULADO] solo loopback: rechaza hosts externos, credenciales y esquemas raros", () => {
  for (const u of ["http://example.com:11434", "http://192.168.1.5:11434", "http://127.0.0.1.evil.com", "http://u:p@127.0.0.1:11434", "ftp://127.0.0.1", "nada"]) {
    assert.throws(() => crearClienteOllama({ baseUrl: u }), (e) => e instanceof LocalModelError && e.code === "host-no-permitido", u);
  }
  assert.equal(crearClienteOllama({ baseUrl: "http://localhost:11434/v1" }).info().baseUrl, "http://localhost:11434");
  assert.equal(crearClienteOllama().info().modelo, MODELO_OLLAMA_POR_DEFECTO);
  assert.equal(MODELO_OLLAMA_POR_DEFECTO, "qwen3.5:9b");
  assert.equal(crearClienteOllama({ modelo: "otro:1b" }).info().modelo, "otro:1b");
});

test("[SIMULADO] redirecciones: se piden con redirect:error y una respuesta redirigida o de otro host se rechaza", async () => {
  const f = await ollamaFalso((_p, res) => { res.writeHead(302, { location: "http://example.com/x" }); res.end(); });
  try {
    await assert.rejects(crearClienteOllama({ baseUrl: f.url }).completar(msg), (e) => e instanceof LocalModelError && /no disponible/i.test(e.message));
  } finally { await f.cerrar(); }
  const inicios: unknown[] = [];
  const c = crearClienteOllama({ fetch: async (_u, init) => { inicios.push(init.redirect); return { ok: true, status: 200, redirected: true, url: "http://127.0.0.1:11434/api/chat", text: async () => "", body: null } as unknown as Response; } });
  await assert.rejects(c.completar(msg), (e) => e instanceof LocalModelError && e.code === "host-no-permitido");
  const c2 = crearClienteOllama({ fetch: async () => ({ ok: true, status: 200, redirected: false, url: "http://evil.example.com/api/chat", text: async () => "", body: null }) as unknown as Response });
  await assert.rejects(c2.completar(msg), (e) => e instanceof LocalModelError && e.code === "host-no-permitido");
  assert.deepEqual(inicios, ["error"]);
});

test("[SIMULADO] streaming en español: trozos en orden, cuerpo con modelo, stream, keep_alive y prompt de sistema", async () => {
  const f = await ollamaFalso((_p, res) => ndjson(res, ["Hola, ", "¿qué ", "tal?"]));
  try {
    const c = crearClienteOllama({ baseUrl: f.url });
    const trozos: string[] = [];
    for await (const t of c.generar([{ role: "system", content: "s" }, ...msg])) trozos.push(t);
    assert.deepEqual(trozos, ["Hola, ", "¿qué ", "tal?"]);
    assert.equal(await c.completar(msg), "Hola, ¿qué tal?");
    const cuerpo = f.vistas.at(-1)!.cuerpo as { model: string; stream: boolean; keep_alive: string; messages: { role: string; content: string }[] };
    assert.equal(cuerpo.model, "qwen3.5:9b"); assert.equal(cuerpo.stream, true); assert.equal(cuerpo.keep_alive, "5m");
    assert.equal(cuerpo.messages[0].role, "system"); assert.match(cuerpo.messages[0].content, /español/);
  } finally { await f.cerrar(); }
});

test("[SIMULADO] cancelación a mitad del stream: lanza «cancelado» y no sigue leyendo", async () => {
  const f = await ollamaFalso((_p, res) => ndjson(res, ["uno "], false)); // nunca termina
  try {
    const ctl = new AbortController();
    const c = crearClienteOllama({ baseUrl: f.url });
    const vistos: string[] = [];
    await assert.rejects((async () => { for await (const t of c.generar(msg, { signal: ctl.signal })) { vistos.push(t); ctl.abort(); } })(), (e) => e instanceof LocalModelError && e.code === "cancelado");
    assert.deepEqual(vistos, ["uno "]);
    const ya = new AbortController(); ya.abort();
    await assert.rejects(c.completar(msg, { signal: ya.signal }), (e) => e instanceof LocalModelError && e.code === "cancelado");
  } finally { await f.cerrar(); }
});

test("[SIMULADO] tiempo agotado: se aborta con mensaje claro", async () => {
  const f = await ollamaFalso(() => { /* no responde */ });
  try {
    const c = crearClienteOllama({ baseUrl: f.url, tiempoMaxMs: 80 });
    await assert.rejects(c.completar(msg), (e) => e instanceof LocalModelError && e.code === "tiempo-agotado" && /^Asistente no disponible: .*tiempo agotado/.test(e.message));
  } finally { await f.cerrar(); }
});

test("[SIMULADO] sin Ollama o sin modelo: «Asistente no disponible: …» y nunca respuesta inventada", async () => {
  const f = await ollamaFalso(() => {}); const url = f.url; await f.cerrar(); // puerto cerrado
  const c = crearClienteOllama({ baseUrl: url });
  await assert.rejects(c.completar(msg), (e) => e instanceof LocalModelError && e.code === "servidor-apagado" && /^Asistente no disponible: no se pudo conectar con Ollama/.test(e.message));
  const d = await c.disponibilidad();
  assert.equal(d.disponible, false);
  assert.match((d as { mensaje: string }).mensaje, /^Asistente no disponible/);
  const g = await ollamaFalso((p, res) => {
    if (p.url === "/api/tags") { res.writeHead(200); res.end(JSON.stringify({ models: [{ name: "otro:1b", model: "otro:1b" }] })); }
    else { res.writeHead(404); res.end(JSON.stringify({ error: "model not found" })); }
  });
  try {
    const c2 = crearClienteOllama({ baseUrl: g.url });
    const d2 = await c2.disponibilidad();
    assert.match((d2 as { mensaje: string }).mensaje, /qwen3\.5:9b.*no está instalado/);
    await assert.rejects(c2.completar(msg), (e) => e instanceof LocalModelError && e.code === "sin-modelo");
  } finally { await g.cerrar(); }
  const h = await ollamaFalso((p, res) => { res.writeHead(200); res.end(JSON.stringify({ models: [{ name: "qwen3.5:9b" }] })); });
  try { assert.deepEqual(await crearClienteOllama({ baseUrl: h.url }).disponibilidad(), { disponible: true, modelo: "qwen3.5:9b" }); } finally { await h.cerrar(); }
});

test("[SIMULADO] fragmentos corruptos o stream cortado se informan sin simular", async () => {
  const f = await ollamaFalso((_p, res) => { res.writeHead(200); res.end("no es json\n"); });
  const g = await ollamaFalso((_p, res) => { ndjson(res, ["a"], false); res.end(); });
  try {
    await assert.rejects(crearClienteOllama({ baseUrl: f.url }).completar(msg), (e) => e instanceof LocalModelError && e.code === "respuesta-invalida");
    await assert.rejects(crearClienteOllama({ baseUrl: g.url }).completar(msg), (e) => e instanceof LocalModelError && e.code === "respuesta-invalida");
  } finally { await f.cerrar(); await g.cerrar(); }
});

test("[SIMULADO] descargarModelo envía keep_alive 0 con messages vacío y no lanza si falla", async () => {
  const f = await ollamaFalso((_p, res) => { res.writeHead(200); res.end(JSON.stringify({ done: true, done_reason: "unload" })); });
  try {
    const r = await crearClienteOllama({ baseUrl: f.url, modelo: "m:1" }).descargarModelo();
    assert.equal(r.descargado, true);
    assert.deepEqual(f.vistas[0].cuerpo, { model: "m:1", messages: [], keep_alive: 0 });
    assert.equal(f.vistas[0].url, "/api/chat");
    const lib = crearLiberadorOllama({ baseUrl: f.url, soloPuertoOllama: false });
    assert.equal((await lib()).descargado, true);
    assert.equal((await crearLiberadorOllama({ baseUrl: f.url })()).descargado, false, "puerto distinto de 11434: no actúa");
  } finally { await f.cerrar(); }
  assert.equal((await crearClienteOllama({ baseUrl: f.url }).descargarModelo()).descargado, false);
});

test("[SIMULADO] servicios: antes de un pesado se llama al gancho del asistente; si falla, el árbitro concede igualmente y el de ComfyUI sigue", async () => {
  const datos = await mkdtemp(join(tmpdir(), "servicios-asistente-"));
  const orden: string[] = [];
  const s = await crearServicios({ datos, recursos: false, liberarAsistente: async () => { orden.push("asistente"); throw new Error("Ollama caído"); }, liberarMotor: async () => { orden.push("comfy"); } });
  (await s.arbitro!.adquirir({ clase: "pesado", motor: "comfyui" })).liberar();
  (await s.arbitro!.adquirir({ clase: "pesado", motor: "lightx2v" })).liberar();
  assert.deepEqual(orden, ["asistente", "asistente", "comfy"]);
  const l = await s.arbitro!.adquirir({ clase: "ligero", motor: "ffmpeg" }); l.liberar();
  assert.deepEqual(orden, ["asistente", "asistente", "comfy"], "un ligero no descarga el asistente");
  await s.trabajos.detener();
});

test("[SIMULADO] servicios con Ollama falso: llega keep_alive 0 al servidor antes de conceder el pesado", async () => {
  const f = await ollamaFalso((_p, res) => { res.writeHead(200); res.end("{}"); });
  const datos = await mkdtemp(join(tmpdir(), "servicios-asistente2-"));
  try {
    const s = await crearServicios({ datos, recursos: false, liberarAsistente: crearLiberadorOllama({ baseUrl: f.url, modelo: "m:1", soloPuertoOllama: false }) });
    (await s.arbitro!.adquirir({ clase: "pesado", motor: "comfyui" })).liberar();
    assert.equal(f.vistas.length, 1);
    assert.equal(f.vistas[0].cuerpo.keep_alive, 0);
    await s.trabajos.detener();
  } finally { await f.cerrar(); }
});

function almacenConversaciones() {
  const rows = new Map<string, ChatRecord>();
  const store: ChatStore = {
    list: async () => [...rows.values()].map((r) => structuredClone(r)),
    get: async (id) => (rows.has(id) ? structuredClone(rows.get(id)!) : null),
    insert: async (i) => (rows.set(i.id, structuredClone(i)), i),
    update: async (id, p) => (rows.has(id) ? (rows.set(id, { ...rows.get(id)!, ...structuredClone(p) }), rows.get(id)!) : null),
    remove: async (id) => rows.delete(id),
  };
  return createConversations({ store, files: { write: async () => {}, removeDir: async () => {} } });
}

test("[SIMULADO] conversaciones privadas por usuario con Ollama nativo, y sin Ollama el turno queda incompleto con mensaje claro", async () => {
  const f = await ollamaFalso((_p, res) => ndjson(res, ["Claro, ", "te ayudo."]));
  const ana = { id: "ana", role: "guest" as const }, luis = { id: "luis", role: "guest" as const };
  const c = almacenConversaciones();
  const proveedores = { consultarCatalogo: async () => [], recursosActivos: async () => [], workflowsProbados: async () => [], capacidadesHardware: async () => ({}), herramientasDisponibles: async () => [] };
  try {
    const a = crearAsistente({ conversaciones: c, modelo: adaptarComoModeloLocal(crearClienteOllama({ baseUrl: f.url })), proveedores: proveedores as never, herramientasDisponibles: () => [] });
    const chat = await c.create(ana);
    const ev = []; for await (const e of a.turno(ana, chat.id, "ayúdame con un prompt")) ev.push(e);
    assert.equal(ev.filter((e) => e.tipo === "texto").map((e) => (e as { delta: string }).delta).join(""), "Claro, te ayudo.");
    assert.equal((await c.get(ana, chat.id)).messages.at(-1)!.status, "completo");
    await assert.rejects((async () => { for await (const _ of a.turno(luis, chat.id, "espío")) { /* */ } })(), /no encontrad/i);
    assert.equal((await c.get(ana, chat.id)).messages.length, 2, "el intruso no escribió nada");
    assert.equal((await c.list(luis)).length, 0);
  } finally { await f.cerrar(); }
  const caido = ollamaFalso(() => {}); const url = (await caido).url; await (await caido).cerrar();
  const a2 = crearAsistente({ conversaciones: c, modelo: adaptarComoModeloLocal(crearClienteOllama({ baseUrl: url })), proveedores: proveedores as never, herramientasDisponibles: () => [] });
  const chat2 = await c.create(ana);
  const ev2 = []; for await (const e of a2.turno(ana, chat2.id, "hola")) ev2.push(e);
  const err = ev2.find((e) => e.tipo === "error") as { mensaje: string } | undefined;
  assert.match(err?.mensaje ?? "", /^Asistente no disponible/);
  assert.equal((await c.get(ana, chat2.id)).messages.at(-1)!.content, "", "sin respuesta inventada");
  assert.equal((await c.get(ana, chat2.id)).messages.at(-1)!.status, "incompleto");
});
