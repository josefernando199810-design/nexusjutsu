// Canalización con adaptadores reales. Etiquetas: REAL = ffmpeg/ffprobe de verdad sobre un clip sintético; SIMULADO = servidor HTTP FALSO
// en 127.0.0.1 (ComfyUI / LightX2V) o dobles. Nada de esto prueba GPU, modelos ni un ComfyUI/LightX2V real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { catalogoDeSerie } from "../../lib/lab/motores/catalogo.ts";
import { ejecutarCanalizacion, planificarCanalizacion, type EjecutorMotor, type PasoCanalizacion, type PoliticaReintento } from "../../lib/lab/motores/canalizacion.ts";
import type { ContextoSeleccion } from "../../lib/lab/motores/selector.ts";
import { crearEjecutoresReales, extraerAudioWav, mezclarAudio, nodosDesdeObjectInfo, ejecutorBloqueado } from "../../lib/lab/motores/adaptadores/index.ts";
import { crearEjecutorComfyui } from "../../lib/lab/motores/adaptadores/comfyui.ts";
import { crearEjecutorLightX2V } from "../../lib/lab/motores/adaptadores/lightx2v.ts";
import { clienteComfy, type ClienteComfy } from "../../lib/lab/app/ejecutores/comfy.ts";
import { crearClienteLightX2V, type FetchLike } from "../../lib/lab/motores/lightx2v-cliente.ts";
import { nodeExec, probeVideo } from "../../lib/lab/video/ffmpeg.ts";

const motores = catalogoDeSerie();
const ctx = (o: Partial<ContextoSeleccion> = {}): ContextoSeleccion => ({ vramLibreMB: 48000, ramLibreMB: 96000, sistema: "linux", arquitecturaCuda: 89, disponibles: Object.fromEntries(motores.map((m) => [m.id, true])), ...o });
const politica: PoliticaReintento = { maxIntentos: 1, reintentable: () => false };
const sh = (cmd: string, args: string[]) => new Promise<void>((ok, ko) => execFile(cmd, args, (e) => (e ? ko(e) : ok())));

async function clip(dir: string): Promise<string> {
  const ruta = join(dir, "entrada.mp4");
  await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=10", "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", ruta]);
  return ruta;
}
const pasosFfmpeg: PasoCanalizacion[] = [
  { id: "audio", operacion: "codificar", entradas: ["video"], salidas: ["audio"] },
  { id: "mux", operacion: "unir", entradas: ["video", "audio"], salidas: ["final"] },
];
const accionesFfmpeg = (dir: string) => ({
  audio: extraerAudioWav({ entrada: "video", salida: "audio", ruta: join(dir, "audio.wav") }),
  mux: mezclarAudio({ video: "video", audio: "audio", salida: "final", ruta: join(dir, "final.mp4") }),
});

// ---------------------------------------------------------------- ComfyUI falso
type Comfy = { url: string; llamadas: string[]; cerrar: () => Promise<void> };
async function comfyFalso(nodos: string[]): Promise<Comfy> {
  const llamadas: string[] = [];
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    llamadas.push(`${req.method} ${u.pathname}`);
    const j = (o: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    req.resume();
    if (u.pathname === "/object_info") return j(Object.fromEntries(nodos.map((n) => [n, {}])));
    if (u.pathname === "/prompt") return j({ prompt_id: "p1", node_errors: {} });
    if (u.pathname === "/history/p1") return j({ p1: { outputs: { "9": { images: [{ filename: "salida.mp4", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/system_stats") return j({});
    if (u.pathname === "/view") { res.writeHead(200, { "content-type": "video/mp4" }); return res.end(Buffer.from("mp4-falso")); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, llamadas, cerrar: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
const GRAFO = { "1": { class_type: "LoadImage", inputs: { image: "x.png" } }, "9": { class_type: "SaveImage", inputs: { images: ["1", 0] } } };

test("REAL: ffmpeg extrae audio y lo mezcla; los artefactos existen y el final tiene vídeo y audio", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  try {
    const entrada = await clip(dir);
    const plan = planificarCanalizacion(pasosFfmpeg, motores, ctx(), ["video"]);
    assert.equal(plan.ok, true, plan.errores.join("|"));
    const ejec = crearEjecutoresReales({ ffmpeg: { dir, acciones: accionesFfmpeg(dir) } });
    const r = await ejecutarCanalizacion(plan, ejec, motores, { politica, artefactosExistentes: { video: entrada } });
    assert.equal(r.estado, "completada", r.error ?? "");
    assert.deepEqual(r.pasosCompletados, ["audio", "mux"]);
    assert.ok((await stat(r.artefactos.audio)).size > 0);
    const info = await probeVideo(nodeExec, r.artefactos.final);
    assert.equal(info.hasAudio, true);
    assert.equal(info.width, 64);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL: un artefacto de entrada inexistente hace fallar el paso de ffmpeg con mensaje, sin lanzar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  try {
    const plan = planificarCanalizacion(pasosFfmpeg, motores, ctx(), ["video"]);
    const ejec = crearEjecutoresReales({ ffmpeg: { dir, acciones: accionesFfmpeg(dir) } });
    const r = await ejecutarCanalizacion(plan, ejec, motores, { politica, artefactosExistentes: { video: join(dir, "no-existe.mp4") } });
    assert.equal(r.estado, "fallida");
    assert.equal(r.pasoFallido, "audio");
    assert.match(r.error ?? "", /ffmpeg falló/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL + SIMULADO: etapa ffmpeg real, luego RIFE sin su nodo en ComfyUI -> «bloqueada: falta nodo RIFE VFI», no éxito", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  const comfy = await comfyFalso(["LoadImage", "SaveImage"]);
  try {
    const entrada = await clip(dir);
    const pasos: PasoCanalizacion[] = [pasosFfmpeg[0], { id: "interp", operacion: "interpolar", motorForzado: "rife", entradas: ["video"], salidas: ["clip-fps"] }];
    const plan = planificarCanalizacion(pasos, motores, ctx(), ["video"]);
    assert.equal(plan.ok, true, plan.errores.join("|"));
    const ejec = crearEjecutoresReales({
      ffmpeg: { dir, acciones: accionesFfmpeg(dir) },
      comfyui: { cliente: clienteComfy(comfy.url, fetch, { ws: false, sondeoMs: 5 }), dir, plantillas: { interp: () => ({ grafo: GRAFO }) }, nodosInstalados: nodosDesdeObjectInfo(comfy.url) },
    });
    const r = await ejecutarCanalizacion(plan, ejec, motores, { politica, artefactosExistentes: { video: entrada }, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "bloqueada");
    assert.equal(r.pasoBloqueado, "interp");
    assert.match(r.error ?? "", /falta nodo RIFE VFI/);
    assert.deepEqual(r.pasosCompletados, ["audio"]);
    assert.ok((await stat(join(dir, "audio.wav"))).size > 0);
    assert.ok(r.registro.some((e) => e.evento === "bloqueado"));
    assert.equal(r.artefactos["clip-fps"], undefined);
    assert.ok(!comfy.llamadas.includes("POST /prompt"), "no debe enviar nada a ComfyUI sin el nodo");
  } finally { await comfy.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("SIMULADO: con el nodo RIFE presente, el paso se ejecuta por el cliente de ComfyUI y la salida queda en la carpeta del trabajo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  const comfy = await comfyFalso(["LoadImage", "SaveImage", "RIFE VFI"]);
  try {
    const pasos: PasoCanalizacion[] = [{ id: "interp", operacion: "interpolar", motorForzado: "rife", entradas: ["video"], salidas: ["clip-fps"] }];
    const plan = planificarCanalizacion(pasos, motores, ctx(), ["video"]);
    const ejec = crearEjecutoresReales({ comfyui: { cliente: clienteComfy(comfy.url, fetch, { ws: false, sondeoMs: 5 }), dir, plantillas: { interp: () => ({ grafo: GRAFO }) }, nodosInstalados: nodosDesdeObjectInfo(comfy.url) } });
    const r = await ejecutarCanalizacion(plan, ejec, motores, { politica, artefactosExistentes: { video: "x" }, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "completada", r.error ?? "");
    assert.equal(await readFile(r.artefactos["clip-fps"], "utf8"), "mp4-falso");
    assert.ok(r.artefactos["clip-fps"].startsWith(dir));
    assert.ok(comfy.llamadas.includes("POST /prompt"));
  } finally { await comfy.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("sin configurar un motor, su paso queda bloqueado con el motivo (nunca simulado)", async () => {
  const pasos: PasoCanalizacion[] = [{ id: "g", operacion: "preparar", motorForzado: "comfyui", entradas: [], salidas: ["a"] }];
  const plan = planificarCanalizacion(pasos, motores, ctx());
  const r = await ejecutarCanalizacion(plan, crearEjecutoresReales({}), motores, { politica });
  assert.equal(r.estado, "bloqueada");
  assert.match(r.error ?? "", /ComfyUI no está configurado/);
  assert.equal(r.pasosCompletados.length, 0);
  // y el ejecutor «bloqueado» suelto tampoco devuelve nunca éxito
  await assert.rejects(() => ejecutorBloqueado("x", "motivo").ejecutar({} as never, undefined, {}), /x: motivo/);
});

test("ComfyUI no disponible al cargar -> bloqueada con el motivo", async () => {
  const pasos: PasoCanalizacion[] = [{ id: "g", operacion: "preparar", motorForzado: "comfyui", entradas: [], salidas: ["a"] }];
  const plan = planificarCanalizacion(pasos, motores, ctx());
  const cliente: ClienteComfy = { async ejecutar() { throw new Error("no debe llamarse"); } };
  const ejec = { comfyui: crearEjecutorComfyui({ cliente, dir: tmpdir(), plantillas: {}, disponible: async () => "ComfyUI no responde en 127.0.0.1:8188" }) };
  const r = await ejecutarCanalizacion(plan, ejec, motores, { politica });
  assert.equal(r.estado, "bloqueada");
  assert.match(r.error ?? "", /ComfyUI no responde/);
});

// ---------------------------------------------------------------- LightX2V falso
async function lightFalso(opts: { salud?: boolean; tardaEstados?: number; resultado?: string | null } = {}) {
  const llamadas: string[] = [];
  let estados = 0;
  const server: Server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    llamadas.push(`${req.method} ${u.pathname}`);
    const j = (o: unknown, st = 200) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    req.resume();
    if (u.pathname === "/health") return opts.salud === false ? j({ error: "x" }, 503) : j({ status: "ok" });
    if (req.method === "POST" && u.pathname === "/v1/tasks/video/") return j({ task_id: "t1", task_status: "pending", save_result_path: null });
    if (u.pathname === "/v1/tasks/t1/status") {
      const listo = estados++ >= (opts.tardaEstados ?? 1);
      return j({ task_id: "t1", status: listo ? "completed" : "processing", error: null, error_type: "", save_result_path: listo ? (opts.resultado ?? null) : null });
    }
    if (req.method === "DELETE" && u.pathname === "/v1/tasks/t1") return j({ stop_status: "success", reason: "" });
    res.writeHead(404); res.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, llamadas, cerrar: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }) };
}
const pasoVideo: PasoCanalizacion[] = [{ id: "v", operacion: "texto-a-video", modelo: "wan2.2-i2v-a14b", motorForzado: "lightx2v", entradas: [], salidas: ["clip"] }];
const tareaVideo = (dir: string) => ({ v: () => ({ tipo: "video" as const, cuerpo: { prompt: "un gato", save_result_path: join(dir, "res.mp4") } }) });

test("SIMULADO: LightX2V por su cliente endurecido: tarea, sondeo y resultado dentro de la carpeta del trabajo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  await writeFile(join(dir, "res.mp4"), "video-falso");
  const srv = await lightFalso({ resultado: join(dir, "res.mp4") });
  try {
    const cliente = crearClienteLightX2V({ baseUrl: srv.url, fetch: fetch as unknown as FetchLike, raicesPermitidas: [dir] });
    const plan = planificarCanalizacion(pasoVideo, motores, ctx());
    assert.equal(plan.ok, true, plan.errores.join("|"));
    const ejec = { lightx2v: crearEjecutorLightX2V({ cliente, dir, tareas: tareaVideo(dir), sondeoMs: 1 }) };
    const r = await ejecutarCanalizacion(plan, ejec, motores, { politica, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "completada", r.error ?? "");
    assert.equal(r.artefactos.clip, join(dir, "res.mp4"));
    assert.ok(srv.llamadas.includes("POST /v1/tasks/video/"));
  } finally { await srv.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("SIMULADO: LightX2V rechaza rutas fuera de las raíces (el cliente endurecido sigue mandando) y un resultado fuera de la carpeta", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  const srv = await lightFalso({ resultado: "/etc/passwd" });
  try {
    const cliente = crearClienteLightX2V({ baseUrl: srv.url, fetch: fetch as unknown as FetchLike, raicesPermitidas: [dir] });
    const plan = planificarCanalizacion(pasoVideo, motores, ctx());
    const fuera = { v: () => ({ tipo: "video" as const, cuerpo: { prompt: "x", save_result_path: "/etc/evil.mp4" } }) };
    let r = await ejecutarCanalizacion(plan, { lightx2v: crearEjecutorLightX2V({ cliente, dir, tareas: fuera, sondeoMs: 1 }) }, motores, { politica, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "fallida");
    assert.match(r.error ?? "", /fuera de las carpetas permitidas/);
    r = await ejecutarCanalizacion(plan, { lightx2v: crearEjecutorLightX2V({ cliente, dir, tareas: tareaVideo(dir), sondeoMs: 1 }) }, motores, { politica, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "fallida");
    assert.match(r.error ?? "", /fuera de la carpeta del trabajo/);
  } finally { await srv.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("SIMULADO: LightX2V sin servidor sano -> bloqueada; y el selector no lo usa si no está disponible (ComfyUI ejecuta)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  const srv = await lightFalso({ salud: false });
  try {
    const cliente = crearClienteLightX2V({ baseUrl: srv.url, fetch: fetch as unknown as FetchLike, raicesPermitidas: [dir] });
    const plan = planificarCanalizacion(pasoVideo, motores, ctx());
    const r = await ejecutarCanalizacion(plan, { lightx2v: crearEjecutorLightX2V({ cliente, dir, tareas: tareaVideo(dir) }) }, motores, { politica, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "bloqueada");
    assert.match(r.error ?? "", /LightX2V no disponible/);
    // Sin forzar el motor y con LightX2V no disponible, el plan asigna ComfyUI: LightX2V no lo sustituye.
    const libre: PasoCanalizacion[] = [{ id: "v", operacion: "texto-a-video", modelo: "wan2.2-i2v-a14b", entradas: [], salidas: ["clip"] }];
    const plan2 = planificarCanalizacion(libre, motores, ctx({ disponibles: { ...ctx().disponibles, lightx2v: false } }));
    assert.notEqual(plan2.pasos[0].motorId, "lightx2v");
  } finally { await srv.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("SIMULADO: cancelar a mitad una tarea de LightX2V envía DELETE al servidor y la canalización queda cancelada", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  const srv = await lightFalso({ tardaEstados: 1e9 });
  try {
    const cliente = crearClienteLightX2V({ baseUrl: srv.url, fetch: fetch as unknown as FetchLike, raicesPermitidas: [dir] });
    const plan = planificarCanalizacion(pasoVideo, motores, ctx());
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 60);
    const r = await ejecutarCanalizacion(plan, { lightx2v: crearEjecutorLightX2V({ cliente, dir, tareas: tareaVideo(dir), sondeoMs: 10 }) }, motores, { politica, senal: ctrl.signal, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "cancelada");
    assert.ok(srv.llamadas.includes("DELETE /v1/tasks/t1"), srv.llamadas.join(","));
  } finally { await srv.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------- errores y cancelación
test("error de adaptador (también uno que lanza un texto) no tumba la canalización ni las siguientes", async () => {
  const roto: EjecutorMotor = { async cargar() {}, async descargar() { throw "descarga rota"; }, async ejecutar() { throw "esto no es un Error"; } };
  const pasos: PasoCanalizacion[] = [{ id: "g", operacion: "preparar", motorForzado: "comfyui", entradas: [], salidas: ["a"] }];
  const plan = planificarCanalizacion(pasos, motores, ctx());
  const r1 = await ejecutarCanalizacion(plan, { comfyui: roto }, motores, { politica });
  assert.equal(r1.estado, "fallida");
  assert.match(r1.error ?? "", /esto no es un Error/);
  const sano: EjecutorMotor = { async cargar() {}, async descargar() {}, async ejecutar(pp) { return Object.fromEntries(pp.paso.salidas.map((s) => [s, `ref:${s}`])); } };
  const r2 = await ejecutarCanalizacion(plan, { comfyui: sano }, motores, { politica });
  assert.equal(r2.estado, "completada");
});

test("REAL + SIMULADO: cancelar a mitad (ComfyUI esperando) conserva lo ya hecho por ffmpeg y no marca éxito", async () => {
  const dir = await mkdtemp(join(tmpdir(), "canal-"));
  try {
    const entrada = await clip(dir);
    const ctrl = new AbortController();
    const cliente: ClienteComfy = { ejecutar: (_g, o) => new Promise((_ok, ko) => { setTimeout(() => ctrl.abort(), 30); o.senal.addEventListener("abort", () => ko(new Error("Ejecución cancelada.")), { once: true }); }) };
    const pasos: PasoCanalizacion[] = [pasosFfmpeg[0], { id: "interp", operacion: "interpolar", motorForzado: "rife", entradas: ["audio"], salidas: ["clip-fps"] }];
    const plan = planificarCanalizacion(pasos, motores, ctx(), ["video"]);
    const ejec = crearEjecutoresReales({
      ffmpeg: { dir, acciones: accionesFfmpeg(dir) },
      comfyui: { cliente, dir, plantillas: { interp: () => ({ grafo: GRAFO }) }, nodosInstalados: async () => new Set(["RIFE VFI"]) },
    });
    const r = await ejecutarCanalizacion(plan, ejec, motores, { politica, senal: ctrl.signal, artefactosExistentes: { video: entrada }, confirmados: plan.confirmacionesPendientes });
    assert.equal(r.estado, "cancelada");
    assert.deepEqual(r.pasosCompletados, ["audio"]);
    assert.equal(r.artefactos["clip-fps"], undefined);
    assert.ok((await stat(join(dir, "audio.wav"))).size > 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
