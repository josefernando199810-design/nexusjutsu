// Administrador de descargas del catálogo de modelos: FACHADA sobre el núcleo único de descargas (lib/descargas/nucleo.ts).
// Conserva la API pública y el comportamiento observable del DownloadManager original (catálogo cerrado, un trabajo por modelo con
// varios archivos, estados queued/downloading/verifying/paused/failed/done/canceled, hashes, espacio libre, mensajes en español),
// pero NO transfiere nada por sí mismo: cada archivo del modelo es una transferencia del núcleo compartido con el laboratorio, de modo
// que hay UNA cola, UN límite de concurrencia, UN almacén de estado y reservas por destino/URL/hash (el mismo archivo pedido por las
// dos vías se descarga una sola vez). El token de Hugging Face lo aplica el núcleo solo a hosts que `env.isTokenHost` acepta.
// Nunca se sustituye un archivo final existente: si ya hay uno que no coincide con el catálogo, el trabajo falla con un aviso
// (para volver a bajarlo, `repair` lo quita antes, salvo los LoRA, que se conservan siempre).
// El estado persiste en la sección «modelos» del almacén del núcleo (<dataDir>/db/descargas.json); si no existe, se migra el antiguo
// <dataDir>/db/downloads.json.
import path from "node:path";
import { mkdir, rm, stat } from "node:fs/promises";
import type { DownloadInfo, DownloadState, ModelEntry, ModelFile } from "../contracts.ts";
import { crearNucleo, type Nucleo, type Transferencia } from "../descargas/nucleo.ts";
import { fileDest, formatGB, readJson, type ModelsEnv } from "./env.ts";
import type { HashStore } from "./hashes.ts";

export const DAMAGED_MESSAGE = "El archivo descargado está dañado (la suma de verificación no coincide). Vuelve a intentarlo.";
const SPEED_WINDOW_MS = 5000;

/** Mensaje cuando Hugging Face rechaza un repo de acceso condicionado (sin licencia aceptada o sin token). */
export function gatedMessage(fileUrl: string): string {
  const [owner, repo] = new URL(fileUrl).pathname.split("/").filter(Boolean);
  return `Este modelo requiere aceptar su licencia en Hugging Face. Abre https://huggingface.co/${owner}/${repo}, acepta las condiciones con tu cuenta y guarda tu token en Configuración.`;
}

/** Error que no se arregla reintentando (hash, espacio, servidor que rechaza, host no permitido). */
class FatalError extends Error {}
/** El trabajo se detuvo por una pausa o una cancelación (propia o de la transferencia compartida). */
class Detenido extends Error {}

type Pend = { file: ModelFile; dest: string; t: Transferencia; off: () => void; suelto: boolean };
type Job = {
  modelId: string;
  model: ModelEntry;
  state: DownloadState;
  totalBytes: number;
  error: string | null;
  fileBytes: Map<string, number>; // bytes ya presentes por archivo de destino
  prev: Map<string, number>;
  samples: { t: number; b: number }[];
  sessionBytes: number;
  abort: AbortController | null;
  intent: "pause" | "cancel" | null;
  pendientes: Pend[];
  orden: number;
  corredor: Promise<void> | null;
};
type Persisted = { jobs: { modelId: string; state: DownloadState; downloadedBytes: number; totalBytes: number; error: string | null }[]; etags?: Record<string, string> };

export const uniqueFiles = (model: ModelEntry): ModelFile[] => {
  const seen = new Set<string>();
  return model.files.filter((f) => { const key = `${f.folder}/${f.filename}`; if (seen.has(key)) return false; seen.add(key); return true; });
};

export class DownloadManager {
  private env: ModelsEnv;
  private hashes: HashStore;
  readonly nucleo: Nucleo;
  private jobs = new Map<string, Job>();
  private loaded: Promise<void> | null = null;
  private legacyFile: string;

  constructor(env: ModelsEnv, hashes: HashStore, nucleo?: Nucleo) {
    this.env = env;
    this.hashes = hashes;
    this.legacyFile = path.join(env.dataDir, "db", "downloads.json");
    this.nucleo = nucleo ?? crearNucleo({ maxConcurrentes: env.maxConcurrentDownloads ?? 1, archivoEstado: path.join(env.dataDir, "db", "descargas.json") });
  }
  private get seccion() { return this.nucleo.seccion<Persisted>("modelos"); }

  /** Carga el estado guardado: lo que estaba en curso queda en "paused". */
  ready(): Promise<void> {
    return (this.loaded ??= (async () => {
      const saved = (await this.seccion.leer(() => readJson<Persisted | undefined>(this.legacyFile, undefined))) ?? { jobs: [] };
      for (const [dest, etag] of Object.entries(saved.etags ?? {})) this.nucleo.fijarEtag(dest, etag);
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
    return { modelId: model.id, model, state: "queued", totalBytes: files.reduce((n, f) => n + f.sizeBytes, 0), error: null, fileBytes: new Map(), prev: new Map(), samples: [], sessionBytes: 0, abort: null, intent: null, pendientes: [], orden: 0, corredor: null };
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
    await this.seccion.guardar({ jobs }).catch(() => {});
  }

  async list(): Promise<DownloadInfo[]> { await this.ready(); return [...this.jobs.values()].map((j) => this.info(j)); }
  async get(modelId: string): Promise<DownloadInfo | null> { await this.ready(); const j = this.jobs.get(modelId); return j ? this.info(j) : null; }
  /** Espera a que no quede ningún trabajo en marcha (para pruebas y para cerrar la app). */
  async idle(): Promise<void> {
    await this.ready();
    for (;;) {
      const c = [...this.jobs.values()].map((j) => j.corredor).filter((x): x is Promise<void> => !!x);
      if (!c.length) return;
      await Promise.all(c);
    }
  }

  // ---------- control ----------
  async start(model: ModelEntry): Promise<DownloadInfo> {
    await this.ready();
    const current = this.jobs.get(model.id);
    if (current && (current.state === "queued" || current.state === "downloading" || current.state === "verifying")) return this.info(current);
    const job = this.newJob(model);
    job.orden = this.nucleo.siguienteOrden();
    this.jobs.set(model.id, job);
    await this.persist();
    this.lanzar(job);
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
    if (job.corredor) {
      job.intent = "pause";
      for (const p of [...job.pendientes]) await this.soltar(p);
      job.abort?.abort(new Error("pause"));
      await job.corredor;
    }
    return this.info(job);
  }
  async cancel(modelId: string): Promise<DownloadInfo | null> {
    await this.ready();
    const job = this.jobs.get(modelId);
    if (!job) return null;
    if (job.corredor) {
      job.intent = "cancel";
      for (const p of [...job.pendientes]) { p.suelto = true; await this.nucleo.cancelar(p.t, { suave: true }); }
      job.abort?.abort(new Error("cancel"));
      await job.corredor;
    } else if (job.state === "paused" || job.state === "failed") {
      await this.removeParts(job);
      job.state = "canceled";
      job.error = null;
      await this.persist();
    }
    return this.info(job);
  }

  /** Quita los `.part` del modelo, salvo los de archivos que otra descarga (de cualquier vía) sigue transfiriendo. */
  private async removeParts(job: Job) {
    try {
      const dir = await this.env.getModelsDir();
      for (const f of uniqueFiles(job.model)) {
        const dest = fileDest(dir, f);
        if (this.nucleo.buscar({ destino: dest })) continue;
        await rm(`${dest}.part`, { force: true });
        this.nucleo.fijarEtag(dest, null);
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
  private lanzar(job: Job) {
    job.abort = new AbortController();
    job.corredor = this.runJob(job).finally(() => { job.corredor = null; job.abort = null; job.pendientes = []; });
  }

  private async runJob(job: Job) {
    const signal = job.abort!.signal;
    job.error = null;
    job.intent = null;
    job.samples = [];
    try {
      const modelsDir = await this.env.getModelsDir();
      const todo = await this.plan(job, modelsDir, signal);
      if (job.intent || signal.aborted) throw new Detenido();
      if (todo.length) await this.esperarTodo(job, this.solicitar(job, todo), signal);
      job.state = "done";
      job.fileBytes.clear();
    } catch (error) {
      if (job.intent === "cancel") {
        await this.removeParts(job);
        job.state = "canceled";
        job.error = null;
      } else if (job.intent === "pause" || error instanceof Detenido) {
        job.state = "paused";
      } else {
        job.state = "failed";
        job.error = error instanceof Error ? error.message : String(error);
      }
    } finally {
      job.intent = null;
      await this.persist();
    }
  }

  /** ¿Ya está el archivo final completo y verificado? (deduplicación). Si existe pero no coincide, no se sustituye: error. */
  private async yaCompleto(file: ModelFile, dest: string, signal: AbortSignal, job: Job): Promise<boolean> {
    const final = await stat(dest).catch(() => null);
    if (!final) return false;
    if (final.size === file.sizeBytes) {
      const antes = job.state;
      job.state = "verifying";
      const sha = await this.hashes.compute(dest, undefined, signal);
      job.state = antes;
      if (sha === file.sha256.toLowerCase()) { job.fileBytes.set(dest, file.sizeBytes); return true; }
    }
    throw new FatalError(`Ya existe un archivo «${file.filename}» en la carpeta de modelos que no coincide con el catálogo (tamaño o suma de verificación distintos). No se sobrescribe: usa «Reparar» o quítalo tú si quieres volver a descargarlo.`);
  }

  /** Decide qué archivos faltan (omitiendo los que ya están completos y verificados) y comprueba el espacio libre. */
  private async plan(job: Job, modelsDir: string, signal: AbortSignal) {
    const todo: { file: ModelFile; dest: string }[] = [];
    let missing = 0;
    job.fileBytes.clear();
    job.prev.clear();
    for (const file of uniqueFiles(job.model)) {
      const dest = fileDest(modelsDir, file);
      if (await this.yaCompleto(file, dest, signal, job)) continue;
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

  /**
   * Cada archivo del modelo es una transferencia del núcleo compartido (o la que ya exista para ese destino). Se piden TODAS de golpe, con
   * el orden del trabajo: así la cola global respeta el orden entre modelos (FIFO) y el límite de concurrencia es el del núcleo.
   */
  private solicitar(job: Job, todo: { file: ModelFile; dest: string }[]): Pend[] {
    const pend: Pend[] = [];
    for (const { file, dest } of todo) {
      const r = this.nucleo.pedir({
        url: file.url, destino: dest, nombre: file.filename, propietario: "modelos", tamano: file.sizeBytes, tamanoExacto: true, sha256: file.sha256,
        politica: (u) => (this.env.isUrlAllowed(u) ? null : `Descarga bloqueada: ${u.protocol}//${u.hostname} no está en la lista de servidores permitidos (solo https y Hugging Face).`),
        token: { obtener: () => this.env.getHfToken(), esHost: (u) => this.env.isTokenHost(u) },
        retardosMs: this.env.retryDelaysMs, hashDistinto: "descartar", orden: job.orden,
        mensajes: {
          rechazoHttp: (n, s) => `El servidor rechazó la descarga de ${n} (HTTP ${s}).`,
          autenticacion: () => (job.model.gated ? gatedMessage(file.url) : null),
          agotado: (n, k, causa) => `No se pudo descargar ${n} tras ${k} intentos: ${causa}. Comprueba tu conexión y pulsa Reanudar.`,
          masGrande: (n) => `${n} es más grande de lo esperado. Vuelve a intentarlo; si persiste, el catálogo está desactualizado.`,
          danado: () => DAMAGED_MESSAGE,
        },
      }, { unirse: true });
      if (!r.ok) { for (const p of pend) void this.soltar(p); throw new FatalError(r.motivo); }
      const p: Pend = { file, dest, t: r.t, off: () => {}, suelto: false };
      job.prev.set(dest, r.t.bytes);
      p.off = this.nucleo.observar(r.t, (x) => this.seguir(job, dest, x));
      pend.push(p);
    }
    job.pendientes = pend;
    return pend;
  }
  /** El trabajo deja de esperar esa transferencia sin borrar lo descargado (si otros la esperan, sigue para ellos). */
  private async soltar(p: Pend) { if (p.suelto) return; p.suelto = true; await this.nucleo.abandonar(p.t); }

  private async esperarTodo(job: Job, pend: Pend[], signal: AbortSignal) {
    const abortado = new Promise<never>((_, rej) => { signal.addEventListener("abort", () => rej(new Detenido()), { once: true }); });
    abortado.catch(() => {});
    const una = async (p: Pend) => {
      if (p.t.estado === "pausada") this.nucleo.iniciar(p.t);
      this.seguir(job, p.dest, p.t);
      await this.nucleo.esperar(p.t);
      await this.resultado(job, p, signal);
    };
    try { await Promise.race([Promise.all(pend.map(una)), abortado]); }
    catch (e) { await Promise.all(pend.map((p) => this.soltar(p))); throw e; }
    finally { for (const p of pend) p.off(); job.pendientes = []; }
  }

  private async resultado(job: Job, p: Pend, signal: AbortSignal) {
    const { t, file, dest } = p;
    if (t.estado === "completada") {
      job.fileBytes.set(dest, file.sizeBytes);
      if (t.sha256Calculado) await this.hashes.remember(dest, t.sha256Calculado);
      return;
    }
    if (t.estado === "pausada") throw new Detenido();
    if (t.estado === "cancelada") { if (job.intent || p.suelto) throw new Detenido(); throw new FatalError(`La descarga de ${file.filename} se canceló desde otra pantalla de descargas.`); }
    if (await this.yaCompleto(file, dest, signal, job).catch(() => false)) return; // otro trabajo lo terminó justo antes
    throw new FatalError(t.error ?? `No se pudo descargar ${file.filename}.`);
  }

  /** Refleja el estado y los bytes de la transferencia en el trabajo (progreso y velocidad medidos). */
  private seguir(job: Job, dest: string, t: Transferencia) {
    const before = job.prev.get(dest) ?? 0;
    if (t.bytes > before) {
      job.sessionBytes += t.bytes - before;
      const now = Date.now();
      job.samples.push({ t: now, b: job.sessionBytes });
      while (job.samples.length > 2 && now - job.samples[0].t > SPEED_WINDOW_MS) job.samples.shift();
    }
    job.prev.set(dest, t.bytes);
    if (t.bytes > 0) job.fileBytes.set(dest, t.bytes);
    if (job.state === "queued" || job.state === "downloading" || job.state === "verifying") {
      const act = job.pendientes.filter((x) => !x.suelto).map((x) => x.t.estado);
      job.state = act.includes("descargando") ? "downloading" : act.includes("verificando") ? "verifying" : "queued";
    }
  }
}
