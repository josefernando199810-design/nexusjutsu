// Ayudas de las pruebas de memoria, conocimiento, experiencias y herramientas del asistente (no es una prueba).
// Ollama FALSO con: /api/tags (modelos configurables, con o sin embeddings), /api/embed (vectores deterministas por «bolsa de palabras
// con hash»: textos que comparten palabras quedan cerca, como un modelo semántico muy simple), /api/chat nativo (modelo ligero; guarda las
// opciones recibidas) y /v1/chat/completions (el asistente) guionizado: una función recibe los mensajes y devuelve el texto del modelo.
// Cuenta las llamadas y NUNCA acepta /api/pull (las pruebas comprueban que no se descarga nada).
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export type Guion = (mensajes: { role: string; content: string }[], n: number) => string;
export type OllamaMem = {
  server: Server; url: string; puerto: string;
  llamadas: { tags: number; embed: number; chatNativo: number; chatOpenAi: number; pull: number };
  textosEmbebidos: number; // total de textos enviados a /api/embed
  cuerposEmbed: { model: string; input: string[] }[];
  chatNativo: { model: string; options?: { num_gpu?: number } }[];
  mensajes: { role: string; content: string }[][];
  modelos: { name: string }[];
  cerrar: () => Promise<void>;
};
export const DIM = 64;
export function vectorBolsa(t: string): number[] {
  const v = new Array(DIM).fill(0);
  for (const w of t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((x) => x.length > 2)) {
    let h = 2166136261; for (const ch of w) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619) >>> 0; }
    v[h % DIM] += 1;
  }
  return v;
}
export function ollamaMem(op: { modelos?: string[]; guion?: Guion; respuestaLigera?: string } = {}): Promise<OllamaMem> {
  const modelos = (op.modelos ?? ["qwen3.5:9b"]).map((name) => ({ name }));
  const o = { llamadas: { tags: 0, embed: 0, chatNativo: 0, chatOpenAi: 0, pull: 0 }, textosEmbebidos: 0, cuerposEmbed: [] as OllamaMem["cuerposEmbed"], chatNativo: [] as OllamaMem["chatNativo"], mensajes: [] as OllamaMem["mensajes"] };
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    const json = (d: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(d)); };
    let cuerpo = ""; req.on("data", (d) => (cuerpo += d));
    req.on("end", () => {
      if (url === "/api/tags") { o.llamadas.tags++; return json({ models: modelos.map((m) => ({ name: m.name, model: m.name })) }); }
      if (url === "/api/show") return json({ capabilities: ["completion"] });
      if (url === "/api/pull") { o.llamadas.pull++; res.statusCode = 403; return res.end("{}"); }
      if (url === "/api/embed" && req.method === "POST") {
        o.llamadas.embed++; const b = JSON.parse(cuerpo) as { model: string; input: string[] | string };
        const input = Array.isArray(b.input) ? b.input : [b.input]; o.textosEmbebidos += input.length; o.cuerposEmbed.push({ model: b.model, input });
        return json({ model: b.model, embeddings: input.map(vectorBolsa) });
      }
      if (url === "/api/chat" && req.method === "POST") {
        o.llamadas.chatNativo++; const b = JSON.parse(cuerpo) as { model: string; options?: { num_gpu?: number } }; o.chatNativo.push(b);
        res.setHeader("content-type", "application/x-ndjson");
        res.write(`${JSON.stringify({ message: { role: "assistant", content: op.respuestaLigera ?? "Respuesta del modelo ligero." }, done: false })}\n`);
        res.end(`${JSON.stringify({ message: { role: "assistant", content: "" }, done: true })}\n`); return;
      }
      if (url === "/v1/models") return json({ data: [{ id: "falso" }] });
      if (url === "/v1/chat/completions" && req.method === "POST") {
        const msgs = (JSON.parse(cuerpo) as { messages: { role: string; content: string }[] }).messages;
        const n = o.llamadas.chatOpenAi++; o.mensajes.push(msgs);
        const texto = (op.guion ?? (() => "Entendido."))(msgs, n);
        res.setHeader("content-type", "text/event-stream");
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: texto } }] })}\n\n`); res.write("data: [DONE]\n\n"); res.end(); return;
      }
      if (url === "/system_stats") return json({ system: { comfyui_version: "falso" }, devices: [] });
      if (url === "/object_info") return json({});
      res.statusCode = 404; res.end();
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => {
    const puerto = String((server.address() as AddressInfo).port);
    const salida = { server, url: `http://127.0.0.1:${puerto}`, puerto, modelos, ...o, get textosEmbebidos() { return o.textosEmbebidos; }, cerrar: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
    ok(salida);
  }));
}
export const bloqueHerramienta = (name: string, args: Record<string, unknown> = {}) => `\`\`\`nexus-herramienta\n${JSON.stringify({ name, arguments: args })}\n\`\`\``;
export const bloqueBorrador = (b: Record<string, unknown>) => `\`\`\`nexus-borrador\n${JSON.stringify(b)}\n\`\`\``;
/** ¿El último mensaje del usuario del historial ya trae resultados de herramientas? (el guion pasa entonces a responder con texto) */
export const hayResultados = (m: { role: string; content: string }[]) => m.some((x) => x.role === "user" && x.content.startsWith("Resultados de tus consultas internas"));

// ---- Mundo de pruebas: servicios REALES sobre carpeta temporal + HTTP real + Ollama falso ---------------------------------------------
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { AJUSTES_OLLAMA } from "../../lib/lab/asistente/ollama.ts";
import { AJUSTES_ASISTENTE, AJUSTES_ANALISIS } from "../../lib/lab/app/paginas/asistente-comun.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";

export type Mundo = { dir: string; s: Servicios; base: string; f: OllamaMem; cerrar: () => Promise<void> };
export type Sesion = { cookie: string; csrf: string; id: string };
const exec = async () => ({ stdout: "", stderr: "", code: 1 });
const ejecutoresPorDefecto = (): Record<string, Ejecutor> => ({ "crear-imagen": { disponible: async () => null, validar: (p: unknown) => p, ejecutar: async () => [] } });

export async function mundo(op: { ollama?: Parameters<typeof ollamaMem>[0]; ejecutores?: () => Record<string, Ejecutor>; raiz?: string } = {}): Promise<Mundo> {
  const f = await ollamaMem(op.ollama);
  AJUSTES_OLLAMA.puerto = f.puerto;
  for (const k of Object.keys(AJUSTES_ASISTENTE)) delete (AJUSTES_ASISTENTE as Record<string, unknown>)[k];
  AJUSTES_ASISTENTE.fetchEmbeddings = undefined;
  if (op.raiz) AJUSTES_ASISTENTE.raiz = op.raiz;
  const dir = await mkdtemp(join(tmpdir(), "nx-asist-mem-"));
  const s = await crearServicios({ datos: dir, ejecutores: op.ejecutores ?? ejecutoresPorDefecto, motor: { exec, cacheMs: 0 } });
  await s.guardarAjustes({ comfyUrl: f.url, llmUrl: f.url });
  await s.arrancar();
  const srv = await crearAplicacion(s, { registro: () => {} }).escuchar(0);
  return { dir, s, f, base: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, cerrar: async () => {
    await s.trabajos.detener(); srv.closeAllConnections(); await new Promise((r) => srv.close(r)); await f.cerrar(); await rm(dir, { recursive: true, force: true });
    AJUSTES_OLLAMA.puerto = "11434"; for (const k of Object.keys(AJUSTES_ASISTENTE)) delete (AJUSTES_ASISTENTE as Record<string, unknown>)[k]; delete AJUSTES_ANALISIS.esperaMaxMs;
  } };
}
export async function entrar(m: Mundo, nombre: string, rol: "admin" | "guest"): Promise<Sesion> {
  if (!(await m.s.sesiones.listar()).some((u) => u.nombre === nombre)) await m.s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token, usuario } = await m.s.sesiones.entrar(nombre, "contrasena-larga-1") as { token: string; usuario?: { id: string } };
  const u = (await m.s.sesiones.listar()).find((x) => x.nombre === nombre)!;
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: (await m.s.sesiones.deToken(token))!.csrf, id: usuario?.id ?? u.id };
}
export const get = (m: Mundo, u: Sesion, ruta: string) => fetch(m.base + ruta, { headers: { cookie: u.cookie } });
export const postJson = (m: Mundo, u: Sesion, ruta: string, cuerpo: unknown = {}, csrf = true) => fetch(m.base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/json", ...(csrf ? { "x-csrf": u.csrf } : {}) }, body: JSON.stringify(cuerpo) });
export const postForm = (m: Mundo, u: Sesion, ruta: string, campos: Record<string, string> = {}) => fetch(m.base + ruta, { method: "POST", redirect: "manual", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...campos, _csrf: u.csrf }).toString() });
export const nuevoChat = async (m: Mundo, u: Sesion) => ((await (await postJson(m, u, "/api/asistente/conversaciones", {})).json()) as { id: string }).id;
export type EventoSse = { tipo: string; [k: string]: unknown };
export const parsear = (t: string) => t.split("\n\n").filter((b) => b.startsWith("data: ")).map((b) => JSON.parse(b.slice(6)) as EventoSse);
export async function turno(m: Mundo, u: Sesion, chat: string, texto: string, extra: Record<string, unknown> = {}): Promise<EventoSse[]> {
  const r = await postJson(m, u, `/api/prompts/${chat}/turno`, { texto, ...extra });
  assert.equal(r.status, 200, `turno: ${r.status}`);
  return parsear(await r.text());
}
export const textoDe = (ev: EventoSse[]) => ev.filter((e) => e.tipo === "texto").map((e) => String(e.delta)).join("");
