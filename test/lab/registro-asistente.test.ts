// Bloque E · motores del asistente en el GESTOR de recursos. REAL: GestorRecursos (lib/lab/recursos/motores.ts), registrarMotoresAsistente,
// crearPesadoConGestor, conMotor y el proveedor de embeddings. FALSO: Ollama (fetch que responde /api/tags, /api/show y /api/generate), el motor
// pesado de ComfyUI y los procesos whisper. Sin GPU, Ollama ni whisper-cli reales: «pendiente de GPU/Windows».
import test from "node:test";
import assert from "node:assert/strict";
import { GestorRecursos, type DefinicionMotor } from "../../lib/lab/recursos/motores.ts";
import { ESTIMACIONES_ASISTENTE, motoresAsistenteDe, registrarMotoresAsistente } from "../../lib/lab/motores/registro-asistente.ts";
import { crearPesadoConGestor } from "../../lib/lab/asistente/analisis/arbitro.ts";
import { POSPUESTO } from "../../lib/lab/asistente/analisis/tipos.ts";
import { conMotor } from "../../lib/lab/asistente/uso-motores.ts";
import { crearProveedorEmbeddings } from "../../lib/lab/asistente/conocimiento/embeddings.ts";
import type { EjecutarCmd } from "../../lib/lab/asistente/analisis/herramientas.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

type Llamada = { ruta: string; cuerpo: any };
function ollamaFalso(modelos: Record<string, string[]>) {
  const llamadas: Llamada[] = [];
  const fetch = async (url: string, init: { method: string; body?: string }) => {
    const ruta = new URL(url).pathname;
    const cuerpo = init.body ? JSON.parse(init.body) : undefined;
    llamadas.push({ ruta, cuerpo });
    if (ruta === "/api/tags") return new Response(JSON.stringify({ models: Object.keys(modelos).map((name) => ({ name })) }));
    if (ruta === "/api/show") return new Response(JSON.stringify({ capabilities: modelos[cuerpo.model] ?? [] }));
    if (ruta === "/api/generate") return new Response(JSON.stringify({ model: cuerpo.model, done: true, done_reason: "unload" }));
    if (ruta === "/api/embed") return new Response(JSON.stringify({ embeddings: cuerpo.input.map(() => new Array(8).fill(0.5)) }));
    return new Response("no", { status: 404 });
  };
  return { fetch, llamadas, descargas: () => llamadas.filter((l) => l.ruta === "/api/generate" && l.cuerpo.keep_alive === 0).map((l) => l.cuerpo.model) };
}
const AJUSTES = async () => ({ llmUrl: "http://127.0.0.1:11434/v1", llmModelo: "qwen3.5:9b" });
const MODELOS = { "qwen3.5:9b": ["completion"], "qwen2.5vl:7b": ["completion", "vision"], "bge-m3:latest": ["embedding"] };

function entorno(opts: { sinGpu?: boolean; remotion?: { cerrar?: () => Promise<void> } } = {}) {
  const eventos: string[] = [];
  const g = new GestorRecursos({ ahora: () => Date.now(), medir: async () => ({ ramAvailableMB: 28000, vramFreeMB: 15000 }) });
  const o = ollamaFalso(MODELOS);
  const reg = registrarMotoresAsistente(g, { ajustes: AJUSTES, fetch: o.fetch as never, whisper: { sinGpu: opts.sinGpu ?? false }, ...(opts.remotion ? { remotion: opts.remotion } : {}) });
  const comfy = (): DefinicionMotor => ({ id: "comfyui", clase: "pesado-gpu", vramMB: 12000, ramMB: 8000, cargar: async () => { eventos.push("cargar:comfyui"); }, liberar: async () => { eventos.push("liberar:comfyui"); } });
  g.registrar(comfy());
  return { g, o, reg, eventos };
}

test("registro: cuatro motores con sus clases; whisper en CPU si se ejecuta con -ng; memoria declarada como ESTIMACIÓN; idempotente", () => {
  const a = entorno();
  const clases = Object.fromEntries(a.g.estado().motores.map((m) => [m.id, m.clase]));
  assert.equal(clases.vision, "pesado-gpu"); assert.equal(clases.embeddings, "ligero-gpu"); assert.equal(clases.whisper, "ligero-gpu"); assert.equal(clases.remotion, "cpu");
  assert.deepEqual(a.reg.ids.sort(), ["embeddings", "remotion", "vision", "whisper"]);
  assert.equal(a.reg.whisperSinGpu(), false);
  assert.equal(ESTIMACIONES_ASISTENTE.estimado, true); assert.match(ESTIMACIONES_ASISTENTE.nota, /ESTIMACIONES sin medir/);
  assert.equal(registrarMotoresAsistente(a.g, { ajustes: AJUSTES }), a.reg, "segundo registro sobre el mismo gestor: el mismo resultado, sin duplicar");
  assert.equal(motoresAsistenteDe(a.g), a.reg); assert.equal(a.g.motoresRegistrados().filter((x) => x === "vision").length, 1);
  const b = entorno({ sinGpu: true });
  assert.equal(b.g.estado().motores.find((m) => m.id === "whisper")!.clase, "cpu"); assert.equal(b.reg.whisperSinGpu(), true);
  assert.equal(b.g.estado().motores.find((m) => m.id === "whisper")!.vramMB ?? 0, 0);
  assert.equal(motoresAsistenteDe(null), null);
});

test("la visión se DESCARGA de Ollama (keep_alive 0) antes de que arranque un pesado como ComfyUI, y no se interrumpe nada", async () => {
  const { g, o, eventos } = entorno();
  const v = await g.usar("vision", { tipo: "vision" });
  v.liberar();
  assert.ok(!o.descargas().includes("qwen2.5vl:7b"), "usar la visión no la descarga (solo libera lo preventivo: los embeddings, que son ligeros)");
  assert.deepEqual(o.descargas(), ["bge-m3:latest"], "al ser pesado, antes de su turno se descargó el modelo de embeddings");
  const c = await g.usar("comfyui", { trabajoId: "t1", tipo: "crear-video" });
  assert.ok(o.descargas().includes("qwen2.5vl:7b"), "se descargó el modelo de visión (no el de chat qwen3.5:9b) antes de ComfyUI");
  assert.ok(!o.descargas().includes("qwen3.5:9b"));
  const gen = o.llamadas.filter((l) => l.ruta === "/api/generate").find((l) => l.cuerpo.model === "qwen2.5vl:7b")!.cuerpo;
  assert.deepEqual([gen.prompt, gen.keep_alive], ["", 0], "forma verificada en ollama/ollama (GenerateHandler: keep_alive 0 descarga)");
  assert.deepEqual(eventos, ["cargar:comfyui"]);
  assert.ok(o.llamadas.every((l) => l.ruta !== "/api/pull"), "nunca descarga modelos");
  c.liberar();
});

test("liberar de Ollama: si el chat local no es Ollama no hay nada que descargar; si Ollama está apagado no es un error", async () => {
  const g = new GestorRecursos({ ahora: () => Date.now() });
  const o = ollamaFalso(MODELOS);
  registrarMotoresAsistente(g, { ajustes: async () => ({ llmUrl: "http://127.0.0.1:8080/v1" }), fetch: o.fetch as never });
  const c = await g.usar("vision"); c.liberar(); await g.liberar("vision");
  assert.equal(o.llamadas.length, 0, "puerto distinto del de Ollama: no se toca nada");
  const g2 = new GestorRecursos({ ahora: () => Date.now() });
  registrarMotoresAsistente(g2, { ajustes: AJUSTES, fetch: (async () => { throw new Error("ECONNREFUSED"); }) as never });
  const c2 = await g2.usar("embeddings"); c2.liberar();
  await g2.liberar("embeddings"); // no lanza
});

test("whisper: un proceso vivo hace que el motor figure ocupado (no se libera); si la vigilancia lo bloquea se abortan SOLO los procesos whisper propios", async () => {
  let t = 1_000_000;
  const g = new GestorRecursos({ ahora: () => t, medir: async () => ({ ramAvailableMB: 28000, vramFreeMB: 15000 }) });
  const reg = registrarMotoresAsistente(g, { ajustes: AJUSTES, fetch: ollamaFalso(MODELOS).fetch as never, whisper: { sinGpu: true } });
  const abortados: string[] = [];
  const base = async (cmd: string, _a: string[], op: { signal?: AbortSignal } = {}) => {
    await new Promise<void>((r) => op.signal?.addEventListener("abort", () => { abortados.push(cmd); r(); }, { once: true }));
    return { code: null, stdout: Buffer.alloc(0), stderr: "", agotado: false };
  };
  const ejec = reg.ejecutarGestionado(base as unknown as EjecutarCmd);
  const w = ejec("whisper-cli", ["-ng", "-f", "a.wav"]);
  const ajeno = ejec("ffmpeg", ["-i", "x"]); // no es whisper: pasa tal cual y no cuenta
  await esperarCondicion("proceso whisper registrado", async () => reg.procesosWhisperActivos() === 1);
  const c = await g.usar("whisper", { tipo: "transcripcion" });
  const rechazo = await g.liberar("whisper");
  assert.equal(rechazo.liberado, false); assert.match(rechazo.motivo, /operaci[oó]n activa|ocupado/i);
  assert.equal(abortados.length, 0, "liberar con un proceso vivo no lo mata");
  // la operación supera el tiempo máximo (estimado 35 min): la vigilancia la bloquea y pide la parada amable del motor PROPIO
  t += ESTIMACIONES_ASISTENTE.whisperCpu.operacionMaxMs + 1000;
  await g.mantenimiento();
  await esperarCondicion("whisper abortado por la parada amable", async () => abortados.includes("whisper-cli"));
  await w; assert.equal(reg.procesosWhisperActivos(), 0);
  assert.equal(c.bloqueada, true);
  assert.ok(!abortados.includes("ffmpeg"), "un comando ajeno no se aborta");
  assert.equal(abortados.length, 1);
  ajeno.catch(() => undefined);
});

test("crearPesadoConGestor: con un pesado activo ESPERA (sin interrumpirlo) y avisa; agotada la espera POSPONE; libre, procesa con el turno del motor", async () => {
  const { g } = entorno();
  const progreso: string[] = [];
  const ctx = { progreso: (_p: number | null, m: string) => { progreso.push(m); } };
  const pesado = crearPesadoConGestor({ gestor: () => g, respaldo: (async (_e: string, fn: () => Promise<unknown>) => fn()) as never, esperaMaxMs: 150, sondeoMs: 10 });
  const comfy = await g.usar("comfyui", { trabajoId: "gen", tipo: "crear-video" });
  let ejecutado = false;
  const r = await pesado("vision", async () => { ejecutado = true; return "x"; }, ctx as never);
  assert.equal(r, POSPUESTO); assert.equal(ejecutado, false, "no se ejecuta mientras hay una generación");
  assert.ok(progreso.some((m) => /En espera \(modelo de visión\).*No se interrumpe ninguna generación/.test(m)), progreso.join("|"));
  // espera que termina: libera el pesado a mitad de la espera
  const largo = crearPesadoConGestor({ gestor: () => g, respaldo: (async () => { throw new Error("no usar"); }) as never, esperaMaxMs: 5000, sondeoMs: 10 });
  const p = largo("vision", async () => "listo", ctx as never);
  setTimeout(() => comfy.liberar(), 40);
  assert.equal(await p, "listo");
  assert.equal(g.estado().motores.find((m) => m.id === "vision")!.trabajosActivos, 0, "el turno se libera siempre");
  // whisper en CPU no espera a un pesado de GPU
  const comfy2 = await g.usar("comfyui", { trabajoId: "gen2" });
  const cpu = crearPesadoConGestor({ gestor: () => g, respaldo: (async () => { throw new Error("no usar"); }) as never, esperaMaxMs: 500, sondeoMs: 10, whisperSinGpu: () => true });
  assert.equal(await cpu("transcripcion", async () => "texto", ctx as never), "texto", "la CPU se usa aunque la GPU esté ocupada");
  comfy2.liberar();
});

test("tolerancia: sin gestor, con otro objeto o con el motor sin registrar se ejecuta igual (respaldo); embeddings pasa por el gestor cuando existe", async () => {
  const ctx = { progreso: () => undefined };
  let usos = 0;
  const respaldo = (async (_e: string, fn: () => Promise<unknown>) => { usos++; return fn(); }) as never;
  assert.equal(await crearPesadoConGestor({ gestor: () => null, respaldo })("vision", async () => 1, ctx as never), 1);
  assert.equal(await crearPesadoConGestor({ gestor: () => ({}), respaldo })("vision", async () => 2, ctx as never), 2);
  assert.equal(await crearPesadoConGestor({ gestor: () => new GestorRecursos({ ahora: Date.now }), respaldo })("vision", async () => 3, ctx as never), 3);
  assert.equal(usos, 3);
  assert.equal(await conMotor(null, "embeddings", {}, async () => "ok"), "ok");
  assert.equal(await conMotor({ usar: 1 }, "embeddings", {}, async () => "ok"), "ok");

  const { g, o } = entorno();
  const emb = crearProveedorEmbeddings({ baseUrl: "http://127.0.0.1:11434", fetch: o.fetch as never, gestor: () => g });
  const [v] = await emb.embeber("bge-m3:latest", ["hola"]);
  assert.equal(v.length, 8);
  const m = g.estado().motores.find((x) => x.id === "embeddings")!;
  assert.equal(m.estado, "cargado", "pasó por el gestor (cargó el motor) y soltó el turno"); assert.equal(m.trabajosActivos, 0);
  // y un error dentro de fn también libera
  await assert.rejects(conMotor(g, "embeddings", {}, async () => { throw new Error("x"); }), /x/);
  assert.equal(g.estado().motores.find((x) => x.id === "embeddings")!.trabajosActivos, 0);
});

test("remotion (cpu): liberar llama al cierre PROPIO si existe; sin él no hay nada que cerrar", async () => {
  let cerrado = 0;
  const { g } = entorno({ remotion: { cerrar: async () => { cerrado++; } } });
  const c = await g.usar("remotion"); c.liberar();
  await g.liberar("remotion");
  assert.equal(cerrado, 1);
  const sin = entorno(); const c2 = await sin.g.usar("remotion"); c2.liberar(); await sin.g.liberar("remotion");
});
