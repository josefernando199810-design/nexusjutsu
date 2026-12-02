// Gestor de descargas de modelos (proceso del servidor, singleton en globalThis; ver context.ts).
// Una descarga activa a la vez (cola FIFO). Cada archivo se baja a <ruta>.part con reanudación por Range,
// SHA-256 incremental y rename atómico al final. El estado persiste en <dataDir>/db/downloads.json.
import { createHash, type Hash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { DownloadInfo, DownloadState, ModelEntry, ModelFile } from "../contracts.ts";
import { fileDest, formatGB, readJson, writeJsonAtomic, type ModelsEnv } from "./env.ts";
import type { HashStore } from "./hashes.ts";

export const DAMAGED_MESSAGE = "El archivo descargado está dañado (la suma de verificación no coincide). Vuelve a intentarlo.";
const MAX_REDIRECTS = 5;
const SPEED_WINDOW_MS = 5000;

/** Mensaje cuando Hugging Face rechaza un repo de acceso condicionado (sin licencia aceptada o sin token). */
export function gatedMessage(fileUrl: string): string {
  const [owner, repo] = new URL(fileUrl).pathname.split("/").filter(Boolean);
  return `Este modelo requiere aceptar su licencia en Hugging Face. Abre https://huggingface.co/${owner}/${repo}, acepta las condiciones con tu cuenta y guarda tu token en Configuración.`;
}

/** Error que no se arregla reintentando (hash, espacio, servidor que rechaza, host no permitido). */
class FatalError extends Error {}

type Job = {
  modelId: string;
  model: ModelEntry;
  state: DownloadState;
  totalBytes: number;
  error: string | null;
  fileBytes: Map<string, number>; // bytes ya presentes por archivo de destino
  samples: { t: number; b: number }[];
  sessionBytes: number;
  abort: AbortController | null;
  intent: "pause" | "cancel" | null;
};
type Persisted = { jobs: { modelId: string; state: DownloadState; downloadedBytes: number; totalBytes: number; error: string | null }[]; etags: Record<string, string> };

const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(); }, ms);
  const onAbort = () => { clearTimeout(timer); reject(signal.reason); };
  signal.addEventListener("abort", onAbort, { once: true });
});

export const uniqueFiles = (model: ModelEntry): ModelFile[] => {
  const seen = new Set<string>();
  return model.files.filter((f) => { const key = `${f.folder}/${f.filename}`; if (seen.has(key)) return false; seen.add(key); return true; });
};

export class DownloadManager {
  private env: ModelsEnv;
  private hashes: HashStore;
  private jobs = new Map<string, Job>();
  private queue: string[] = [];
  private etags: Record<string, string> = {};
  private loaded: Promise<void> | null = null;
  private runner: Promise<void> | null = null;
  private dbFile: string;

  constructor(env: ModelsEnv, hashes: HashStore) {
    this.env = env;
    this.hashes = hashes;
    this.dbFile = path.join(env.dataDir, "db", "downloads.json");
  }

  /** Carga el estado guardado: lo que estaba en curso queda en "paused". */
  ready(): Promise<void> {
    return (this.loaded ??= (async () => {
      const saved = await readJson<Persisted>(this.dbFile, { jobs: [], etags: {} });
      this.etags = saved.etags ?? {};
      const catalog = this.env.getCatalog();
      for (const s of saved.jobs ?? []) {
        const model = catalog.find((m) => m.id === s.modelId);
        if (!model || (s.state !== "paused" && s.state !== "failed" && s.state !== "queued" && s.state !== "downloading" && s.state !== "verifying")) continue;
        const job = this.newJob(model);
        job.state = s.state === "failed" ? "failed" : "paused";
        job.error = s.error;
        job.fileBytes.set("*", s.downloadedBytes);
        this.jobs.set(model.id, job);
      }
    })());
  }

  private newJob(model: ModelEntry): Job {
    const files = uniqueFiles(model);
    return { modelId: model.id, model, state: "queued", totalBytes: files.reduce((n, f) => n + f.sizeBytes, 0), error: null, fileBytes: new Map(), samples: [], sessionBytes: 0, abort: null, intent: null };
  }
  private downloaded(job: Job) { let n = 0; for (const v of job.fileBytes.values()) n += v; return Math.min(n, job.totalBytes); }
  private info(job: Job): DownloadInfo {
    const active = job.state === "downloading";
    let bytesPerSec: number | null = null;
    if (active && job.samples.length >= 2) {
      const first = job.samples[0], last = job.samples[job.samples.length - 1];
      if (last.t > first.t) bytesPerSec = Math.round(((last.b - first.b) * 1000) / (last.t - first.t));
    }
    return { modelId: job.modelId, state: job.state, downloadedBytes: job.state === "done" ? job.totalBytes : this.downloaded(job), totalBytes: job.totalBytes, bytesPerSec, error: job.error };
  }
  private async persist() {
    const jobs = [...this.jobs.values()].filter((j) => !["done", "canceled"].includes(j.state)).map((j) => ({ modelId: j.modelId, state: j.state, downloadedBytes: this.downloaded(j), totalBytes: j.totalBytes, error: j.error }));
    await writeJsonAtomic(this.dbFile, { jobs, etags: this.etags } satisfies Persisted).catch(() => {});
  }

  async list(): Promise<DownloadInfo[]> { await this.ready(); return [...this.jobs.values()].map((j) => this.info(j)); }
  async get(modelId: string): Promise<DownloadInfo | null> { await this.ready(); const j = this.jobs.get(modelId); return j ? this.info(j) : null; }
  /** Espera a que la cola termine (para pruebas y para cerrar la app). */
  async idle(): Promise<void> { await this.ready(); while (this.runner) await this.runner; }

  // ---------- control ----------
  async start(model: ModelEntry): Promise<DownloadInfo> {
    await this.ready();
    const current = this.jobs.get(model.id);
    if (current && (current.state === "queued" || current.state === "downloading" || current.state === "verifying")) return this.info(current);
    const job = this.newJob(model);
    this.jobs.set(model.id, job);
    this.queue.push(model.id);
    await this.persist();
    this.kick();
    return this.info(job);
  }
  async resume(modelId: string): Promise<DownloadInfo | null> {
    await this.ready();
    const job = this.jobs.get(modelId);
    if (!job) return null;
    if (job.state === "paused" || job.state === "failed") {
      const model = this.env.getCatalog().find((m) => m.id === modelId) ?? job.model;
      return this.start(model);
    }
    return this.info(job);
  }
  async pause(modelId: string): Promise<DownloadInfo | null> {
    await this.ready();
    const job = this.jobs.get(modelId);
    if (!job) return null;
    if (job.state === "queued") {
      this.queue = this.queue.filter((id) => id !== modelId);
      job.state = "paused";
      await this.persist();
    } else if (job.state === "downloading" || job.state === "verifying") {
      job.intent = "pause";
      job.abort?.abort(new Error("pause"));
    }
    return this.info(job);
  }
  async cancel(modelId: string): Promise<DownloadInfo | null> {
    await this.ready();
    const job = this.jobs.get(modelId);
    if (!job) return null;
    if (job.state === "downloading" || job.state === "verifying") {
      job.intent = "cancel";
      job.abort?.abort(new Error("cancel"));
      await this.idle();
    } else if (job.state === "queued" || job.state === "paused" || job.state === "failed") {
      this.queue = this.queue.filter((id) => id !== modelId);
      await this.removeParts(job);
      job.state = "canceled";
      job.error = null;
      await this.persist();
    }
    return this.info(job);
  }

  private async removeParts(job: Job) {
    try {
      const dir = await this.env.getModelsDir();
      for (const f of uniqueFiles(job.model)) {
        const dest = fileDest(dir, f);
        await rm(`${dest}.part`, { force: true });
        delete this.etags[dest];
      }
    } catch { /* nada que borrar */ }
  }

  /** Olvida un registro terminado (hecho o cancelado). */
  async forget(modelId: string): Promise<void> {
    await this.ready();
    const job = this.jobs.get(modelId);
    if (job && (job.state === "done" || job.state === "canceled")) this.jobs.delete(modelId);
  }

  // ---------- ejecución ----------
  private kick() {
    if (this.runner) return;
    this.runner = (async () => {
      while (this.queue.length) {
        const job = this.jobs.get(this.queue.shift()!);
        if (job && job.state === "queued") await this.runJob(job);
      }
    })().finally(() => { this.runner = null; if (this.queue.length) this.kick(); });
  }

  private async runJob(job: Job) {
    job.state = "downloading";
    job.error = null;
    job.intent = null;
    job.samples = [];
    job.abort = new AbortController();
    const signal = job.abort.signal;
    await this.persist();
    try {
      const modelsDir = await this.env.getModelsDir();
      const todo = await this.plan(job, modelsDir, signal);
      for (const { file, dest } of todo) await this.downloadFile(job, file, dest, signal);
      job.state = "done";
      job.fileBytes.clear();
    } catch (error) {
      if (signal.aborted && job.intent === "cancel") {
        await this.removeParts(job);
        job.state = "canceled";
        job.error = null;
      } else if (signal.aborted) {
        job.state = "paused";
      } else {
        job.state = "failed";
        job.error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      job.abort = null;
      job.intent = null;
      await this.persist();
    }
  }

  /** Decide qué archivos faltan (omitiendo los que ya están completos y verificados) y comprueba el espacio libre. */
  private async plan(job: Job, modelsDir: string, signal: AbortSignal) {
    const todo: { file: ModelFile; dest: string }[] = [];
    let missing = 0;
    job.fileBytes.clear();
    for (const file of uniqueFiles(job.model)) {
      const dest = fileDest(modelsDir, file);
      const final = await stat(dest).catch(() => null);
      if (final && final.size === file.sizeBytes) {
        job.state = "verifying";
        const sha = await this.hashes.compute(dest, undefined, signal);
        job.state = "downloading";
        if (sha === file.sha256.toLowerCase()) { job.fileBytes.set(dest, file.sizeBytes); continue; } // deduplicación
      }
      const part = await stat(`${dest}.part`).catch(() => null);
      const have = part && part.size < file.sizeBytes ? part.size : 0;
      job.fileBytes.set(dest, have);
      missing += file.sizeBytes - have;
      todo.push({ file, dest });
    }
    if (missing > 0) {
      await mkdir(modelsDir, { recursive: true });
      const free = await this.freeBytes(modelsDir);
      const needed = missing + this.env.spaceMarginBytes;
      if (free < needed) {
        throw new FatalError(`No hay espacio suficiente en el disco: se necesitan ${formatGB(needed)} libres (${formatGB(missing)} de descarga más ${formatGB(this.env.spaceMarginBytes)} de margen) y solo hay ${formatGB(free)} en ${modelsDir}. Libera espacio o elige otra carpeta de modelos en Ajustes.`);
      }
    }
    return todo;
  }
  private async freeBytes(dir: string) {
    const s = await this.env.statfs(dir);
    return Number(s.bavail) * Number(s.bsize);
  }

  private async downloadFile(job: Job, file: ModelFile, dest: string, signal: AbortSignal) {
    await mkdir(path.dirname(dest), { recursive: true });
    const delays = this.env.retryDelaysMs;
    for (let failures = 0; ; ) {
      const before = job.sessionBytes;
      try {
        return await this.attempt(job, file, dest, signal);
      } catch (error) {
        if (signal.aborted || error instanceof FatalError) throw error;
        if (job.sessionBytes > before) failures = 0; // hubo progreso: la cuenta de fallos seguidos empieza de nuevo
        if (failures >= delays.length) {
          throw new Error(`No se pudo descargar ${file.filename} tras ${delays.length + 1} intentos: ${error instanceof Error ? error.message : String(error)}. Comprueba tu conexión y pulsa Reanudar.`);
        }
        await sleep(delays[failures++], signal);
      }
    }
  }

  private async request(url: string, offset: number, etag: string | undefined, signal: AbortSignal, token: string | null): Promise<Response> {
    let target = new URL(url);
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!this.env.isUrlAllowed(target)) throw new FatalError(`Descarga bloqueada: ${target.protocol}//${target.hostname} no está en la lista de servidores permitidos (solo https y Hugging Face).`);
      const headers: Record<string, string> = { "Accept-Encoding": "identity", "User-Agent": "Nexusjutsu" };
      // El token viaja solo a huggingface.co; se comprueba el host en cada salto (los CDN y otros hosts nunca lo reciben).
      if (token && this.env.isTokenHost(target)) headers.Authorization = `Bearer ${token}`;
      if (offset > 0) { headers.Range = `bytes=${offset}-`; if (etag) headers["If-Range"] = etag; }
      const res = await fetch(target, { headers, redirect: "manual", signal });
      const location = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && location) {
        await res.body?.cancel().catch(() => {});
        target = new URL(location, target);
        continue;
      }
      return res;
    }
    throw new FatalError("La descarga se redirigió demasiadas veces.");
  }

  private async attempt(job: Job, file: ModelFile, dest: string, signal: AbortSignal) {
    const part = `${dest}.part`;
    let offset = (await stat(part).catch(() => null))?.size ?? 0;
    if (offset > file.sizeBytes) { await rm(part, { force: true }); offset = 0; }
    if (offset > 0 && offset === file.sizeBytes) { const h = createHash("sha256"); await this.rehash(part, offset, signal, h); await this.finalize(job, file, dest, part, h.digest("hex")); return; }

    const token = await this.env.getHfToken();
    let res = await this.request(file.url, offset, offset > 0 ? this.etags[dest] : undefined, signal, token);
    if (res.status === 416) { // el rango pedido no es válido: se reinicia
      await res.body?.cancel().catch(() => {});
      await rm(part, { force: true });
      offset = 0;
      res = await this.request(file.url, 0, undefined, signal, token);
    }
    if (res.status !== 200 && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      if ((res.status === 401 || res.status === 403) && job.model.gated) throw new FatalError(gatedMessage(file.url));
      const message = `El servidor rechazó la descarga de ${file.filename} (HTTP ${res.status}).`;
      if (res.status === 408 || res.status === 429 || res.status >= 500) throw new Error(message);
      throw new FatalError(message);
    }
    if (res.status === 206) {
      const start = Number(/^bytes (\d+)-/.exec(res.headers.get("content-range") ?? "")?.[1]);
      if (start !== offset) { await res.body?.cancel().catch(() => {}); await rm(part, { force: true }); throw new Error("El servidor devolvió un fragmento distinto al pedido."); }
    } else if (offset > 0) { // el servidor no admite Range (o el archivo cambió): se reinicia desde cero
      offset = 0;
    }
    const etag = res.headers.get("etag");
    if (etag && !etag.startsWith("W/")) this.etags[dest] = etag; else delete this.etags[dest];

    const hash = createHash("sha256");
    if (offset > 0) await this.rehash(part, offset, signal, hash);
    const fh = await open(part, offset > 0 ? "r+" : "w");
    let position = offset;
    let tooBig = false;
    try {
      if (!res.body) throw new Error("El servidor no envió datos.");
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (position + value.length > file.sizeBytes) { tooBig = true; break; }
        hash.update(value);
        await fh.write(value, 0, value.length, position);
        position += value.length;
        this.progress(job, dest, position, value.length);
      }
      if (!tooBig && position < file.sizeBytes) throw new Error("La conexión se cortó antes de terminar el archivo.");
      await fh.sync();
    } finally {
      await fh.close();
    }
    if (tooBig) {
      await rm(part, { force: true });
      throw new FatalError(`${file.filename} es más grande de lo esperado. Vuelve a intentarlo; si persiste, el catálogo está desactualizado.`);
    }
    await this.finalize(job, file, dest, part, hash.digest("hex"));
  }

  private progress(job: Job, dest: string, position: number, chunk: number) {
    job.fileBytes.set(dest, position);
    job.sessionBytes += chunk;
    const now = Date.now();
    job.samples.push({ t: now, b: job.sessionBytes });
    while (job.samples.length > 2 && now - job.samples[0].t > SPEED_WINDOW_MS) job.samples.shift();
  }

  /** Recalcula el hash de lo ya descargado en el .part (al reanudar). */
  private async rehash(part: string, bytes: number, signal: AbortSignal, hash: Hash): Promise<void> {
    for await (const chunk of createReadStream(part, { start: 0, end: bytes - 1, highWaterMark: 4 * 1024 * 1024 })) {
      hash.update(chunk as Buffer);
      signal.throwIfAborted();
    }
  }

  private async finalize(job: Job, file: ModelFile, dest: string, part: string, digest: string) {
    const size = (await stat(part)).size;
    job.state = "verifying";
    if (size !== file.sizeBytes || digest !== file.sha256.toLowerCase()) {
      await rm(part, { force: true });
      delete this.etags[dest];
      throw new FatalError(DAMAGED_MESSAGE);
    }
    await rename(part, dest); // atómico: nunca queda un archivo final a medias
    delete this.etags[dest];
    job.fileBytes.set(dest, file.sizeBytes);
    await this.hashes.remember(dest, digest);
    job.state = "downloading";
  }
}
