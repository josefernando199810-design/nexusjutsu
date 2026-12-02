// Ejecuta las generaciones de las herramientas nuevas contra ComfyUI y guarda el resultado en la biblioteca.
// Etapas y progreso salen de los mensajes reales de ComfyUI; nada se simula.
import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { Generation, GenerationFile, GenerationStage, ToolId } from "../contracts.ts";
import { enginePaths, isManaged } from "../engine/paths.ts";
import { comfyUrl } from "../engine/status.ts";
import { canSee } from "../auth/ownership.ts";
import { getUser } from "../auth/users.ts";
import { allGenerations, ENGINE_TAG, generationDir, getGeneration, holdsEngine, isFinished, updateGeneration } from "../library/generations.ts";
import { kindOf } from "../library/serve.ts";
import { kick, schedulerLoop } from "../queue/scheduler.ts";
import { loadCatalog } from "../models/env.ts";
import { buildDetection, detectionGraph, detectionName, translationFromHistory, translationGraph, type Detection } from "./aux-graphs.ts";
import { bindingFor, type BindInput, type ToolOptions } from "./bindings.ts";
import { ComfyClient, outputFiles, type ComfyEvent } from "./client.ts";
import type { ApiGraph } from "./graph.ts";
import { probeVideo } from "./media.ts";
import { imageSize } from "./image-size.ts";
import { scailSegmentStart, type Format, type Quality } from "./sizes.ts";

export { ENGINE_TAG };
export const DETECT_TOOL = "detect-people";

/** Parámetros que guarda cada generación de las herramientas nuevas (bastan para repetirla). */
export type ToolParams = {
  engine: typeof ENGINE_TAG;
  quality: Quality;
  format: Format;
  durationSeconds: number | null;
  seed: number;
  negativePrompt: string;
  variations: number;
  options: ToolOptions;
  /** Texto que se envía al modelo y, si se tradujo, el original. */
  translation: { original: string; translated: string | null; translator: string | null; note: string | null } | null;
  /** Sustitución de personas: a quién se cambia y por qué foto (hueco person_<índice>). */
  persons: { index: number; keep: boolean }[] | null;
  detectionId: string | null;
  /** Archivos de audio de entrada (no caben en GenerationFile, que solo admite imagen, vídeo o JSON). */
  audioInputs: string[];
  /** Ajustes de la detección de personas. */
  detection?: { size: { width: number; height: number }; seconds: number | null; samples: number[] };
  notes: string[];
};
export const isToolGeneration = (generation: Pick<Generation, "params">) => (generation.params as Partial<ToolParams>).engine === ENGINE_TAG;

// ---------- dependencias sustituibles en las pruebas ----------
type RunnerDeps = { client: () => ComfyClient; inputDir: () => string | null; free: (client: ComfyClient) => Promise<void> };
const defaults: RunnerDeps = {
  client: () => new ComfyClient(comfyUrl()),
  inputDir: () => process.env.COMFYUI_INPUT_DIR?.trim() || (isManaged() ? join(enginePaths().comfyDir, "input") : null),
  free: (client) => client.free(),
};
const state = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.tool-runs")] ??= { runs: new Map(), deps: { ...defaults } }) as {
  runs: Map<string, { controller: AbortController; done: Promise<void> }>;
  deps: RunnerDeps;
  /** Ids que se están cancelando mientras esperan en la cola: el planificador no debe arrancarlos. */
  blocked?: Set<string>;
  /** resumeRuns ya revisó los trabajos huérfanos en este proceso. */
  resumed?: boolean;
};
export function setRunnerDeps(deps: Partial<RunnerDeps>) { state.deps = { ...defaults, ...deps }; }
const blocked = () => (state.blocked ??= new Set());
export const activeRunIds = () => [...state.runs.keys()];
export const isBlocked = (id: string) => blocked().has(id);

/** Espera a que terminen los trabajos en curso y a que el planificador no tenga nada más que arrancar. */
export async function runsIdle() {
  for (;;) {
    const waits: Promise<unknown>[] = [...state.runs.values()].map((run) => run.done);
    const loop = schedulerLoop();
    if (loop) waits.push(loop);
    if (!waits.length) return;
    await Promise.all(waits);
  }
}

/** Solo pruebas: olvida que ya se reanudó, como si el proceso acabara de arrancar. */
export function simulateRestart() {
  if (state.runs.size) throw new Error("No se puede simular un reinicio con trabajos en curso.");
  state.resumed = false;
}

// ---------- etapas ----------
export function stageForClass(classType: string): GenerationStage | null {
  if (/^SAM3_|^SCAIL2ColoredMask$/.test(classType)) return "detecting-people";
  if (/Loader|^LoadBackgroundRemovalModel$/.test(classType)) return "preparing-model";
  if (/^(CLIPTextEncode|TextEncode\w*|TextGenerate\w*|CLIPVisionEncode|WanDancerEncodeAudio)$/.test(classType)) return "analyzing";
  if (/^(KSampler\w*|SamplerCustom\w*|FrameInterpolate|ImageUpscaleWithModel|RemoveBackground)$/.test(classType)) return "generating";
  if (/^(VAEDecode\w*|Save\w+|CreateVideo|ColorTransfer|JoinImageWithAlpha|SeedVR2PostProcessing)$/.test(classType)) return "processing";
  return null;
}

async function patch(id: string, values: Partial<Generation>) {
  const current = await getGeneration(id).catch(() => null);
  if (!current || isFinished(current)) return null;
  return updateGeneration(id, values);
}

// ---------- arranque, cancelación y reanudación ----------
/** Lo llama solo el planificador (lib/queue/scheduler.ts). La promesa nunca rechaza. */
export function startRun(id: string): Promise<void> {
  const existing = state.runs.get(id);
  if (existing) return existing.done;
  const controller = new AbortController();
  const done = execute(id, controller.signal)
    .catch(async (error) => {
      await finishRun(id, controller.signal.aborted ? "canceled" : "failed", controller.signal.aborted ? {} : { error: messageOf(error) });
    })
    .finally(() => { state.runs.delete(id); });
  state.runs.set(id, { controller, done });
  return done;
}

export async function cancelRun(id: string): Promise<Generation> {
  const run = state.runs.get(id);
  if (run) {
    run.controller.abort();
    await run.done;
  } else {
    // En espera (o huérfano): se marca sin tocar ComfyUI. Mientras, el planificador no puede arrancarlo.
    blocked().add(id);
    try {
      const current = await getGeneration(id);
      if (current.stage === "queued") await patch(id, { stage: "canceled", finishedAt: new Date().toISOString(), progress: null });
      else await finishRun(id, "canceled");
    } finally {
      blocked().delete(id);
    }
    // Si justo lo arrancó el planificador antes de bloquearlo, se interrumpe como uno en curso.
    const started = state.runs.get(id);
    if (started) { started.controller.abort(); await started.done; }
  }
  return getGeneration(id);
}

/**
 * Tras reiniciar el servidor (una vez por proceso):
 * - lo que esperaba en la cola (stage "queued") sigue en ella y el planificador lo retoma en su turno;
 * - un trabajo que se estaba ejecutando ya no tiene ejecutor y no se puede seguir: se marca como fallido para repetirlo.
 * Solo la primera llamada del proceso busca huérfanos: después, un "pending" sin ejecutor es uno que se está creando.
 */
export async function resumeRuns() {
  if (!state.resumed) {
    state.resumed = true;
    for (const generation of await allGenerations()) {
      if (!isFinished(generation) && isToolGeneration(generation) && generation.stage !== "queued" && !state.runs.has(generation.id)) {
        await finishRun(generation.id, "failed", { error: "Nexusjutsu se reinició mientras se generaba. Usa Repetir para volver a empezar." });
      }
    }
  }
  void kick();
}

async function finishRun(id: string, stage: "completed" | "failed" | "canceled", extra: Partial<Generation> = {}) {
  await patch(id, { stage, finishedAt: new Date().toISOString(), progress: null, ...extra });
  try {
    const pending = (await allGenerations()).some(holdsEngine);
    if (!pending) await state.deps.free(state.deps.client());
  } catch {
    // Liberar memoria es una mejora; no cambia el resultado.
  }
}

const messageOf = (error: unknown) => error instanceof Error ? error.message : "Error desconocido.";

// ---------- ejecución ----------
type Uploaded = { slot: string; name: string; local: string };

/**
 * Defensa en profundidad (revisión de seguridad): solo se ejecuta lo que encoló el servidor con enqueue() (queuedAt, que
 * ninguna entrada de usuario escribe) y es de las herramientas nuevas. Y la detección citada debe poder verla el dueño
 * del trabajo, otra vez, justo antes de leer sus máscaras o subir nada.
 */
async function assertRunnable(generation: Generation) {
  if (!generation.queuedAt || !isToolGeneration(generation)) throw new Error("Este trabajo no pasó por la cola de Nexusjutsu y no se puede ejecutar.");
  const detectionId = (generation.params as Partial<ToolParams>).detectionId;
  if (!detectionId) return;
  const detection = await getGeneration(detectionId).catch(() => null);
  if (!detection || detection.tool !== DETECT_TOOL || !(await ownerCanSee(generation.ownerId, detection))) {
    throw new Error("La detección de personas de este trabajo no está disponible para su dueño. Vuelve a detectar.");
  }
}

// Sin dueño: administración sin cuenta (lo ve todo). Con dueño: su rol actual; una cuenta que ya no existe, como invitado.
async function ownerCanSee(ownerId: string | undefined, record: Generation) {
  if (!ownerId) return true;
  const user = await getUser(ownerId);
  return canSee({ kind: "user", role: user?.role ?? "guest", userId: ownerId, username: ownerId }, record);
}

async function execute(id: string, signal: AbortSignal) {
  await assertRunnable(await getGeneration(id));
  // Empieza su turno: startedAt marca también al dueño como «atendido» para la rotación de la cola.
  const generation = await patch(id, { stage: "pending", startedAt: new Date().toISOString() });
  if (!generation) return; // se canceló justo antes de empezar
  const params = generation.params as unknown as ToolParams;
  const client = state.deps.client();
  const uploads: string[] = [];
  try {
    if (!(await client.alive())) throw new Error(`El motor de generación no responde en ${client.baseUrl}. Arráncalo desde Ajustes y vuelve a intentarlo.`);
    await patch(id, { stage: "preparing-model" });
    const folder = await generationDir(generation);
    const inputs = await localInputs(folder, generation, params);
    const upload = async (local: string, name: string) => {
      const uploaded = await client.upload(local, `${id}-${name}`);
      uploads.push(uploaded);
      return uploaded;
    };
    if (generation.tool === DETECT_TOOL) return await runDetection(id, params, client, inputs, upload, signal);
    const model = loadCatalog().find((item) => item.id === generation.modelId);
    const binding = model ? bindingFor(generation.tool as ToolId, model.id) : null;
    if (!model || !binding) throw new Error("La herramienta o el modelo de esta generación ya no están disponibles.");

    // 1. Traducción interna (si se pidió y aún no está hecha).
    let prompt = generation.prompt ?? "";
    if (params.translation && params.translation.translated === null && params.translation.translator && prompt.trim()) {
      await patch(id, { stage: "analyzing" });
      const translator = loadCatalog().find((item) => item.id === params.translation!.translator);
      const file = translator?.files.find((item) => item.folder === "text_encoders")?.filename;
      if (file) {
        const result = await client.run(translationGraph(prompt, file), () => {}, signal);
        if (result.status === "interrupted") throw abortError();
        const translated = result.status === "success" ? translationFromHistory(result.outputs) : null;
        params.translation = { ...params.translation!, translated, note: translated ? null : "No se pudo traducir la instrucción; se usó tal cual." };
        await patch(id, { params: { ...generation.params, translation: params.translation } });
      }
    }
    if (params.translation?.translated) prompt = params.translation.translated;

    // 2. Archivos al motor.
    const files: Record<string, string[]> = {};
    for (const item of inputs) (files[item.slot] ??= []).push(await upload(item.local, item.name));
    const video = inputs.find((item) => item.slot === "video");
    const media = video ? await probeVideo(video.local) : null;
    const firstImage = inputs.find((item) => kindOf(item.name) === "image");
    const imgSize = firstImage ? await imageSize(firstImage.local) : null;

    const base: BindInput = {
      generationId: id, tool: generation.tool as ToolId, prompt, negativePrompt: params.negativePrompt, files, format: params.format, quality: params.quality,
      durationSeconds: params.durationSeconds, seed: params.seed, batch: 1, modelFiles: model.files, options: { ...params.options }, media, imageSize: imgSize,
    };

    // 3. Pasadas: variantes, o una por persona sustituida (la salida de una es la entrada de la siguiente).
    const outputs: GenerationFile[] = [];
    const notes = [...params.notes];
    const persons = (params.persons ?? []).filter((person) => !person.keep);
    if (persons.length && params.detectionId) {
      const detection = await readDetection(params.detectionId);
      const detectionDir = await generationDir(await getGeneration(params.detectionId));
      let currentVideo = files.video;
      for (const [step, person] of persons.entries()) {
        const found = detection.people.find((item) => item.index === person.index);
        if (!found) throw new Error(`La persona ${person.index + 1} ya no está en la detección. Vuelve a detectar personas.`);
        const masks: (string | null)[] = [];
        for (const sample of found.frames) {
          masks.push(sample.area > 0 ? await upload(join(detectionDir, "outputs", sample.mask), `p${person.index}-${sample.mask}`) : null);
        }
        const photo = files[`person_${person.index}`];
        if (!photo?.length) throw new Error(`Falta la foto para la persona ${found.label}.`);
        const last = step === persons.length - 1;
        const input: BindInput = {
          ...base, files: { ...files, video: currentVideo, person: photo }, tag: last ? "resultado" : `persona-${found.label}`,
          options: { ...base.options, personMasks: masks, fixedSize: detection.size }, durationSeconds: detection.seconds ?? base.durationSeconds,
        };
        const saved = await runPass(id, client, binding.bind(await loadTemplate(binding.template(base.tool)), input), signal, { step: step + 1, total: persons.length }, folder);
        notes.push(...saved.notes);
        const result = saved.files.find((item) => item.kind === "video");
        if (!result) throw new Error("La pasada no devolvió ningún vídeo.");
        if (last) outputs.push(...saved.files);
        else {
          currentVideo = [await upload(join(folder, "outputs", result.name), `paso-${step + 1}-${result.name}`)];
          await rm(join(folder, "outputs", result.name), { force: true });
        }
      }
    } else {
      const runs = binding.batch ? 1 : Math.max(1, params.variations);
      for (let index = 0; index < runs; index++) {
        const input: BindInput = { ...base, seed: params.seed + index, batch: binding.batch ? Math.max(1, params.variations) : 1, tag: runs > 1 ? `resultado-${index + 1}` : "resultado" };
        const saved = await runPass(id, client, binding.bind(await loadTemplate(binding.template(base.tool)), input), signal, runs > 1 ? { step: index + 1, total: runs } : null, folder);
        notes.push(...saved.notes);
        outputs.push(...saved.files);
      }
    }
    if (!outputs.length) throw new Error("ComfyUI terminó, pero no guardó ningún archivo de resultado.");
    const latest = await getGeneration(id);
    await finishRun(id, "completed", { outputs, params: { ...latest.params, notes: [...new Set(notes)] } });
  } finally {
    await removeUploads(uploads);
  }
}

function abortError() {
  const error = new Error("Cancelada.");
  error.name = "AbortError";
  return error;
}

async function runPass(id: string, client: ComfyClient, bound: { graph: ApiGraph; saveIds: string[]; notes: string[] }, signal: AbortSignal, pass: { step: number; total: number } | null, folder: string) {
  let lastWrite = 0;
  const onEvent = (event: ComfyEvent) => {
    if (event.type === "executing" && event.node) {
      const stage = stageForClass(bound.graph[event.node]?.class_type ?? "");
      if (stage) void patch(id, { stage, progress: null });
    } else if (event.type === "progress" && event.max > 0) {
      const now = Date.now();
      if (now - lastWrite < 400 && event.value < event.max) return;
      lastWrite = now;
      const value = pass ? (pass.step - 1) * event.max + event.value : event.value;
      const max = pass ? pass.total * event.max : event.max;
      const stage = stageForClass(event.node ? bound.graph[event.node]?.class_type ?? "" : "") ?? "generating";
      void patch(id, { stage, progress: { value, max } });
    }
  };
  if (signal.aborted) throw abortError();
  const result = await client.run(bound.graph, onEvent, signal, (promptId) => { void patch(id, { jobId: promptId }); });
  if (result.status === "interrupted" || signal.aborted) throw abortError();
  if (result.status === "error") throw new Error(`ComfyUI no pudo completar la generación: ${result.error ?? "error desconocido"}.`);
  await patch(id, { stage: "processing" });
  const files = await copyOutputs(client, outputFiles(result.outputs, bound.saveIds), join(folder, "outputs"));
  return { files, notes: bound.notes };
}

async function copyOutputs(client: ComfyClient, files: { filename: string; subfolder: string; type: string }[], folder: string, rename?: (name: string) => string | null): Promise<GenerationFile[]> {
  await mkdir(folder, { recursive: true });
  const saved: GenerationFile[] = [];
  for (const file of files) {
    let name = rename ? rename(file.filename) : file.filename.replace(/_\d{5}_(\.[A-Za-z0-9]+)$/, "$1");
    if (!name || !/^[\w.-]+$/.test(name)) continue;
    if (saved.some((item) => item.name === name)) name = `${saved.length + 1}-${name}`;
    const kind = kindOf(name);
    if (!kind) continue;
    const response = await client.view(file);
    const path = join(folder, name);
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(path));
    saved.push({ name, kind, bytes: (await stat(path)).size });
  }
  return saved;
}

// ---------- detección de personas ----------
async function runDetection(id: string, params: ToolParams, client: ComfyClient, inputs: Uploaded[], upload: (local: string, name: string) => Promise<string>, signal: AbortSignal) {
  const video = inputs.find((item) => item.slot === "video");
  const sam = loadCatalog().find((item) => item.files.some((file) => /sam3\.1/.test(file.filename)))?.files.find((file) => /sam3\.1/.test(file.filename));
  if (!video || !sam || !params.detection) throw new Error("Faltan el vídeo o el modelo SAM 3.1 para detectar personas.");
  const name = await upload(video.local, video.name);
  const request = { generationId: id, video: name, samFile: sam.filename, ...params.detection };
  const graph = detectionGraph(request);
  const saveIds = Object.keys(graph).filter((key) => graph[key].class_type === "SaveImage");
  await patch(id, { stage: "detecting-people" });
  const result = await client.run(graph, () => {}, signal, (promptId) => { void patch(id, { jobId: promptId }); });
  if (result.status === "interrupted" || signal.aborted) throw abortError();
  if (result.status === "error") throw new Error(`SAM 3 no pudo detectar personas: ${result.error ?? "error desconocido"}.`);
  await patch(id, { stage: "processing" });
  const folder = join(await generationDir(await getGeneration(id)), "outputs");
  const files = await copyOutputs(client, outputFiles(result.outputs, saveIds), folder, detectionName);
  const buffers = new Map<string, Buffer>();
  for (const file of files) buffers.set(file.name, await readFile(join(folder, file.name)));
  const detection = buildDetection(params.detection, buffers);
  const json = JSON.stringify(detection, null, 2);
  await writeFile(join(folder, "detection.json"), json);
  const outputs: GenerationFile[] = [{ name: "detection.json", kind: "json", bytes: Buffer.byteLength(json) }, ...files];
  await finishRun(id, "completed", { outputs, title: detection.people.length ? `${detection.people.length} persona(s) detectada(s)` : "Ninguna persona detectada" });
}

export async function readDetection(detectionId: string): Promise<Detection> {
  const generation = await getGeneration(detectionId);
  if (generation.tool !== DETECT_TOOL || generation.stage !== "completed") throw new Error("La detección de personas no ha terminado.");
  return JSON.parse(await readFile(join(await generationDir(generation), "outputs", "detection.json"), "utf8")) as Detection;
}

/** Fotogramas de muestra de la detección: el inicio de cada tramo de SCAIL-2. */
export function detectionSamples(frames: number, segments: number): number[] {
  const samples: number[] = [];
  for (let segment = 1; segment <= segments; segment++) {
    const start = scailSegmentStart(segment);
    if (start < frames) samples.push(start);
  }
  return samples.length ? samples : [0];
}

// ---------- archivos ----------
const INPUT_FILE = /^([a-z0-9_]+)-(\d+)\.([A-Za-z0-9]{1,5})$/;

async function localInputs(folder: string, generation: Generation, params: ToolParams): Promise<Uploaded[]> {
  const names = [...generation.inputs.map((file) => file.name), ...(params.audioInputs ?? [])];
  const present = new Set(await readdir(join(folder, "inputs")).catch(() => [] as string[]));
  const list: Uploaded[] = [];
  for (const name of names) {
    const match = name.match(INPUT_FILE);
    if (!match) continue;
    if (!present.has(name)) throw new Error("Faltan los archivos de entrada de esta generación.");
    list.push({ slot: match[1], name, local: join(folder, "inputs", name) });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name, "es", { numeric: true }));
}

/** Privacidad: borra de input/nexusjutsu lo que subió este trabajo (solo si se conoce la carpeta de ComfyUI). */
async function removeUploads(uploads: string[]) {
  const dir = state.deps.inputDir();
  if (!dir) return;
  const root = resolve(dir, "nexusjutsu");
  for (const name of uploads) {
    const path = resolve(dir, name);
    if (path.startsWith(root + sep)) await rm(path, { force: true }).catch(() => {});
  }
}

const templates = new Map<string, ApiGraph>();
export async function loadTemplate(name: string): Promise<ApiGraph> {
  if (!/^[\w.-]+$/.test(name)) throw new Error("Plantilla no válida.");
  if (!templates.has(name)) templates.set(name, JSON.parse(await readFile(join(process.cwd(), "workflows", "tools", `${name}.api.json`), "utf8")));
  return templates.get(name)!;
}
