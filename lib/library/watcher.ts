import { createWriteStream } from "node:fs";
import { mkdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NotFound } from "@comfyorg/sdk";
import type { Job } from "@comfyorg/sdk";
import type { Generation, GenerationFile, GenerationStage } from "../contracts.ts";
import { getJob, getOutput, JOB_KINDS, loadGraph, publicJob, rawJobEvents, TERMINAL, type JobKind } from "../comfy.ts";
import { HttpError, uploadName } from "../http.ts";
import { nodeDescriber } from "../progress.ts";
import { allGenerations, generationDir, getGeneration, isFinished, updateGeneration } from "./generations.ts";
import { stageForNode } from "./stages.ts";
import { freeMemory } from "../engine/free.ts";

// Un vigilante por generación en curso, en el servidor (no depende de que la página esté abierta).
const watchers = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.watchers")] ??= new Map()) as Map<string, Promise<void>>;

const MAX_FAILURES = 30;
const pollMs = () => Number(process.env.NEXUSJUTSU_WATCH_MS) || 2000;
const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref(); });

export function watchGeneration(id: string) {
  if (watchers.has(id)) return;
  const run = watch(id).catch((error) => console.error(`El vigilante de la generación ${id} falló.`, error)).finally(() => watchers.delete(id));
  watchers.set(id, run);
}

// Tras reiniciar el servidor, retoma las generaciones que seguían en curso.
export async function resumeWatchers() {
  for (const generation of await allGenerations()) {
    // Las herramientas nuevas (lib/tools) hablan directamente con ComfyUI y tienen su propio ejecutor.
    if ((generation.params as { engine?: unknown }).engine === "nexusjutsu-tools") continue;
    if (!isFinished(generation) && generation.jobId) watchGeneration(generation.id);
  }
}

/** Hay algún trabajo del flujo heredado (modo clásico) vigilado ahora: la cola por turnos espera a que termine. */
export const legacyActive = () => watchers.size > 0;

// Para las pruebas: espera a que terminen los vigilantes activos.
export const idle = () => Promise.all([...watchers.values()]);

async function finishWith(id: string, stage: "failed" | "canceled" | "completed", extra: Partial<Generation> = {}) {
  const current = await getGeneration(id).catch(() => null);
  if (!current || isFinished(current)) return;
  await updateGeneration(id, { stage, finishedAt: new Date().toISOString(), ...extra });
  await releaseWhenIdle();
}

// Libera VRAM y RAM de ComfyUI cuando ya no queda ningún trabajo pendiente (con cola, los modelos se reutilizan).
async function releaseWhenIdle() {
  try {
    const pending = (await allGenerations()).some((generation) => !isFinished(generation));
    if (!pending) await freeMemory();
  } catch {
    // Liberar memoria es una mejora: un fallo aquí no cambia el resultado del trabajo.
  }
}

async function setStage(id: string, stage: GenerationStage, extra: Partial<Generation> = {}) {
  const current = await getGeneration(id).catch(() => null);
  if (!current || isFinished(current) || (current.stage === stage && Object.keys(extra).length === 0)) return;
  await updateGeneration(id, { stage, ...extra });
}

async function watch(id: string) {
  let failures = 0;
  for (;;) {
    const generation = await getGeneration(id).catch(() => null);
    if (!generation || isFinished(generation) || !generation.jobId) return;
    try {
      const job = await getJob(generation.jobId);
      failures = 0;
      if (TERMINAL.has(job.status)) return await conclude(generation, job);
      if (job.status === "running") {
        if (!generation.startedAt) await setStage(id, "generating", { startedAt: new Date().toISOString() });
        await followEvents(generation, job);
      }
    } catch (error) {
      // El proxy olvida los trabajos cuando se reinicia.
      if (error instanceof NotFound) return await finishWith(id, "failed", { error: "ComfyUI ya no recuerda este trabajo (se reinició o caducó). Repite la generación." });
      if (++failures >= MAX_FAILURES) return await finishWith(id, "failed", { error: "Se perdió la conexión con ComfyUI antes de terminar el trabajo." });
    }
    await sleep(pollMs());
  }
}

// Cambia de etapa según el nodo en ejecución. Es información extra: si el flujo de eventos falla, el sondeo sigue.
async function followEvents(generation: Generation, job: Job) {
  try {
    const kind = JOB_KINDS.includes(generation.tool as JobKind) ? (generation.tool as JobKind) : "simple";
    const describe = nodeDescriber(await loadGraph(kind));
    for await (const { event, data } of rawJobEvents(job, new AbortController().signal)) {
      const frame = data as Record<string, unknown>;
      if (event === "progress") {
        await setStage(generation.id, stageForNode(describe(typeof frame.current_node === "string" ? frame.current_node : null)));
      } else if (event === "status" && TERMINAL.has(String(frame.status))) {
        break;
      }
    }
  } catch {
    // Sin eventos, la etapa se queda como estaba.
  }
}

const EXTENSIONS: Record<string, string> = { "video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov", "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif", "application/json": ".json" };

async function conclude(generation: Generation, job: Job) {
  const id = generation.id;
  if (job.status === "canceled") return finishWith(id, "canceled");
  if (job.status !== "succeeded") return finishWith(id, "failed", { error: job.status === "expired" ? "El trabajo caducó en ComfyUI antes de copiar el resultado." : publicJob(job).error ?? "ComfyUI no pudo ejecutar este trabajo." });
  await setStage(id, "processing");
  try {
    await finishWith(id, "completed", { outputs: await copyOutputs(generation, job) });
  } catch (error) {
    await finishWith(id, "failed", { error: `El trabajo terminó, pero no se pudo guardar el resultado en la biblioteca: ${error instanceof Error ? error.message : "error desconocido"}.` });
  }
}

// Copia la salida (vídeo, imagen o JSON) a la carpeta de la generación (outputs/); el trabajo en ComfyUI caduca, la biblioteca no.
async function copyOutputs(generation: Generation, job: Job): Promise<GenerationFile[]> {
  const folder = join(await generationDir(generation), "outputs");
  await mkdir(folder, { recursive: true });
  const saved: GenerationFile[] = [];
  for (const output of job.outputs) {
    const type = output.contentType.split(";")[0].trim().toLowerCase();
    const kind = type.startsWith("video/") ? "video" : type.startsWith("image/") ? "image" : type === "application/json" ? "json" : null;
    if (!kind) continue;
    const { name, response } = await getOutput(job.id, output.id, null);
    if (!response.ok || !response.body) throw new HttpError(502, "ComfyUI no entregó el archivo de salida.");
    let file = uploadName(name);
    if (!/\.[A-Za-z0-9]{2,5}$/.test(file) && EXTENSIONS[type]) file += EXTENSIONS[type];
    if (saved.some((item) => item.name === file)) file = `${saved.length + 1}-${file}`;
    const path = join(folder, file);
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(path));
    saved.push({ name: file, kind, bytes: (await stat(path)).size });
  }
  return saved;
}

export async function cancelGeneration(id: string): Promise<Generation> {
  const generation = await getGeneration(id);
  if (isFinished(generation)) throw new HttpError(409, "Esta generación ya terminó; no se puede cancelar.");
  if (generation.jobId) {
    try {
      await (await getJob(generation.jobId)).cancel();
    } catch (error) {
      if (!(error instanceof NotFound)) throw new HttpError(502, "ComfyUI no pudo cancelar el trabajo. Comprueba que sigue en marcha e inténtalo de nuevo.");
    }
  }
  await finishWith(id, "canceled");
  return getGeneration(id);
}
