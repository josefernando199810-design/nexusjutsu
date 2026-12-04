// Asignación de etapas a workers de Nexus Worker (Fase 17).
// Qué hace: assign() elige worker (función pura) y createScheduler() mantiene el estado por clave trabajo+etapa:
// idempotencia, límites por worker, cancelación, recuperación por latido vencido y descarte de resultados tardíos
// por número de intento (epoch).
// Regla de hardware: una etapa necesita UNA GPU concreta con VRAM suficiente. Nunca se suma VRAM entre GPUs
// ni entre máquinas (dos GPUs de 12 GB no sirven para una etapa de 20 GB).
// Persistencia: snapshot() / parseSchedulerSnapshot() serializan con versión de esquema (persistencia.ts los escribe de
// forma atómica). Tras un reinicio se crea el scheduler con `initial` y se llama a sweep(workers): las asignaciones cuyo
// worker no tiene latido vigente vuelven a "queued"; al reasignarse suben de intento (epoch), así que el resultado tardío
// de un intento anterior se descarta en complete(). `onChange` avisa tras cada mutación para guardar (escritura previa a enviar).
// Al integrarse: el estado "queued" devuelto por sweep() debe reinsertarse en la cola de lib/queue/ del principal;
// el guardado real puede delegarse en lib/store/index.ts (aquí hay un almacén atómico propio e inyectable).
// Sin verificar: comportamiento con latencias reales de red, relojes desincronizados entre equipos, GPUs reales.
import { stageKey, type ModelInfo, type WorkerCapabilities } from "./protocolo.ts";

export type WorkerView = {
  id: string;
  capabilities: WorkerCapabilities;
  lastHeartbeat: number;
  revoked?: boolean;
  /** Usuarios para los que este worker está autorizado; "*" = todos. */
  authorizedOwners: string[] | "*";
  history: { completed: number; failed: number };
};

export type StageRequest = {
  jobId: string;
  stageId: string;
  ownerId: string;
  /** VRAM que necesita la etapa en UNA sola GPU. */
  vramMb: number;
  models: ModelInfo[];
  /** sha256 de modelos que el usuario autoriza a enviar a un worker que no los tenga. */
  transferableSha256?: string[];
  engineVersion?: string;
};

export type AssignOk = { ok: true; workerId: string; transfer: ModelInfo[] };
export type AssignFail = { ok: false; reason: "sin_workers" | "sin_gpu_suficiente" | "sin_modelo" | "sin_capacidad" | "no_autorizado" | "motor_incompatible"; message: string };
export type AssignResult = AssignOk | AssignFail;

const DEFAULT_HEARTBEAT_TIMEOUT_MS = 30_000;

/** `isRevoked` es la fuente única de verdad (el registro de autenticacion.ts); `w.revoked` solo se suma, nunca la anula. */
export function isAlive(w: WorkerView, now: number, timeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS, isRevoked?: (id: string) => boolean): boolean {
  return !w.revoked && !isRevoked?.(w.id) && now - w.lastHeartbeat <= timeoutMs;
}

const authorizedFor = (w: WorkerView, ownerId: string) => w.authorizedOwners === "*" || w.authorizedOwners.includes(ownerId);

function successRate(w: WorkerView): number {
  const n = w.history.completed + w.history.failed;
  return n === 0 ? 0.5 : w.history.completed / n; // sin historial: neutro
}

export function assign(
  job: StageRequest,
  workers: readonly WorkerView[],
  opts: { now?: number; heartbeatTimeoutMs?: number; extraLoad?: (workerId: string) => number; isRevoked?: (workerId: string) => boolean } = {},
): AssignResult {
  const now = opts.now ?? Date.now();
  const alive = workers.filter((w) => isAlive(w, now, opts.heartbeatTimeoutMs, opts.isRevoked));
  if (alive.length === 0) return { ok: false, reason: "sin_workers", message: "No hay workers disponibles (sin latido reciente o revocados)." };
  const authorized = alive.filter((w) => authorizedFor(w, job.ownerId));
  if (authorized.length === 0) return { ok: false, reason: "no_autorizado", message: "Ningún worker está autorizado para este usuario." };
  const engineOk = authorized.filter((w) => !job.engineVersion || w.capabilities.engineVersion === job.engineVersion);
  if (engineOk.length === 0) return { ok: false, reason: "motor_incompatible", message: "Ningún worker tiene la versión de motor requerida." };
  // Una sola GPU: se compara con cada GPU por separado, jamás con la suma.
  const gpuOk = engineOk.filter((w) => job.vramMb <= 0 || w.capabilities.gpus.some((g) => g.vramMb >= job.vramMb));
  if (gpuOk.length === 0) return { ok: false, reason: "sin_gpu_suficiente", message: `Ninguna GPU individual tiene ${job.vramMb} MB de VRAM (no se suma VRAM de varias GPUs ni equipos).` };
  const transferable = new Set(job.transferableSha256 ?? []);
  const candidates: { w: WorkerView; transfer: ModelInfo[] }[] = [];
  for (const w of gpuOk) {
    const have = new Set(w.capabilities.models.map((m) => m.sha256));
    const missing = job.models.filter((m) => !have.has(m.sha256));
    if (missing.length === 0 || (w.capabilities.acceptsModelTransfer && missing.every((m) => transferable.has(m.sha256)))) {
      candidates.push({ w, transfer: missing });
    }
  }
  if (candidates.length === 0) return { ok: false, reason: "sin_modelo", message: "Ningún worker tiene los modelos requeridos (por hash) ni puede recibirlos con autorización." };
  const load = (w: WorkerView) => Math.max(w.capabilities.activeJobs, opts.extraLoad?.(w.id) ?? 0);
  const free = candidates.filter((c) => load(c.w) < c.w.capabilities.maxConcurrentJobs);
  if (free.length === 0) return { ok: false, reason: "sin_capacidad", message: "Todos los workers aptos están en su límite de trabajos simultáneos." };
  free.sort((a, b) => {
    const la = load(a.w) / a.w.capabilities.maxConcurrentJobs, lb = load(b.w) / b.w.capabilities.maxConcurrentJobs;
    return la - lb || successRate(b.w) - successRate(a.w) || a.transfer.length - b.transfer.length || (a.w.id < b.w.id ? -1 : 1);
  });
  return { ok: true, workerId: free[0].w.id, transfer: free[0].transfer };
}

export type StageStatus = "queued" | "assigned" | "done" | "failed" | "cancelled";
export type StageState = { key: string; job: StageRequest; status: StageStatus; attempt: number; workerId?: string };
export type SubmitResult =
  | { ok: true; key: string; attempt: number; workerId: string; transfer: ModelInfo[]; duplicate: boolean }
  | { ok: true; key: string; attempt: number; workerId: string; transfer: []; duplicate: true; finished: StageStatus }
  | AssignFail
  | { ok: false; reason: "cancelada" | "conflicto"; message: string };
export type ResultDisposition = "accepted" | "discarded_late" | "unknown";

export type Scheduler = {
  /** `retry: true` permite reintentar una etapa fallida con attempt+1 (explícito; nunca automático). */
  submit(job: StageRequest, workers: readonly WorkerView[], o?: { retry?: boolean }): SubmitResult;
  /** Latido vencido o revocado: las etapas vuelven a "queued". Devuelve las claves a reencolar. */
  sweep(workers: readonly WorkerView[]): string[];
  complete(key: string, attempt: number, workerId: string, ok?: boolean): ResultDisposition;
  cancel(key: string): { workerId: string; attempt: number } | undefined;
  get(key: string): StageState | undefined;
  loadOf(workerId: string): number;
  /** Copia serializable del estado completo (versión de esquema incluida). */
  snapshot(): SchedulerSnapshot;
};

export const SCHEDULER_SCHEMA_VERSION = 1;
export type SchedulerSnapshot = { schemaVersion: typeof SCHEDULER_SCHEMA_VERSION; /** Nº de arranques del principal: informativo. */ incarnation: number; savedAt: number; states: StageState[] };
const STATUSES: readonly string[] = ["queued", "assigned", "done", "failed", "cancelled"];
const MAX_STATES = 100_000;
const isRec = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const str = (x: unknown, max = 256): x is string => typeof x === "string" && x.length > 0 && x.length <= max;

/** Valida estrictamente un texto JSON guardado. Falla cerrado: ante cualquier duda devuelve error y no hay estado parcial. */
export function parseSchedulerSnapshot(text: string): { ok: true; snapshot: SchedulerSnapshot } | { ok: false; message: string } {
  let x: unknown;
  try { x = JSON.parse(text); } catch { return { ok: false, message: "El estado guardado del scheduler no es JSON válido." }; }
  if (!isRec(x)) return { ok: false, message: "El estado guardado del scheduler no tiene forma válida." };
  if (x.schemaVersion !== SCHEDULER_SCHEMA_VERSION) return { ok: false, message: `Versión de esquema del scheduler no soportada (${String(x.schemaVersion)}); se esperaba ${SCHEDULER_SCHEMA_VERSION}.` };
  if (!Number.isInteger(x.incarnation) || (x.incarnation as number) < 0 || !Number.isFinite(x.savedAt) || !Array.isArray(x.states) || x.states.length > MAX_STATES) return { ok: false, message: "Estado del scheduler inválido." };
  const states: StageState[] = [];
  const seen = new Set<string>();
  for (const s of x.states) {
    const bad = { ok: false as const, message: "Una etapa guardada del scheduler es inválida." };
    if (!isRec(s) || !isRec(s.job) || !str(s.key) || !STATUSES.includes(s.status as string) || !Number.isInteger(s.attempt) || (s.attempt as number) < 0 || (s.attempt as number) > 1_000_000) return bad;
    const j = s.job;
    if (!str(j.jobId) || !str(j.stageId) || !str(j.ownerId) || typeof j.vramMb !== "number" || !Number.isFinite(j.vramMb) || j.vramMb < 0 || !Array.isArray(j.models) || j.models.length > 1000) return bad;
    if (s.key !== stageKey(j.jobId, j.stageId) || seen.has(s.key)) return bad;
    for (const m of j.models) if (!isRec(m) || !str(m.name, 512) || typeof m.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(m.sha256)) return bad;
    if (j.transferableSha256 !== undefined && (!Array.isArray(j.transferableSha256) || j.transferableSha256.some((h) => typeof h !== "string" || !/^[0-9a-f]{64}$/.test(h)))) return bad;
    if (j.engineVersion !== undefined && !str(j.engineVersion, 64)) return bad;
    if (s.status === "assigned" && !str(s.workerId)) return bad;
    if (s.workerId !== undefined && !str(s.workerId)) return bad;
    seen.add(s.key);
    const job: StageRequest = {
      jobId: j.jobId, stageId: j.stageId, ownerId: j.ownerId, vramMb: j.vramMb,
      models: (j.models as Record<string, unknown>[]).map((m) => ({ name: m.name as string, sha256: m.sha256 as string, ...(typeof m.bytes === "number" ? { bytes: m.bytes } : {}) })),
      ...(j.transferableSha256 !== undefined ? { transferableSha256: [...(j.transferableSha256 as string[])] } : {}),
      ...(j.engineVersion !== undefined ? { engineVersion: j.engineVersion as string } : {}),
    };
    states.push({ key: s.key, job, status: s.status as StageStatus, attempt: s.attempt as number, ...(s.workerId !== undefined ? { workerId: s.workerId as string } : {}) });
  }
  return { ok: true, snapshot: { schemaVersion: SCHEDULER_SCHEMA_VERSION, incarnation: x.incarnation as number, savedAt: x.savedAt as number, states } };
}

export function createScheduler(opts: {
  now?: () => number; heartbeatTimeoutMs?: number; isRevoked?: (workerId: string) => boolean;
  /** Estado previo ya validado con parseSchedulerSnapshot (recuperación tras reinicio). */
  initial?: SchedulerSnapshot;
  /** Se llama tras cada cambio de estado (para guardar). No debe lanzar. */
  onChange?: () => void;
} = {}): Scheduler {
  const now = opts.now ?? Date.now;
  const states = new Map<string, StageState>();
  const incarnation = (opts.initial?.incarnation ?? -1) + 1;
  for (const s of opts.initial?.states ?? []) states.set(s.key, { ...s, job: { ...s.job } });
  const changed = () => { try { opts.onChange?.(); } catch { /* un fallo al guardar no debe romper la asignación */ } };
  const alive = (w: WorkerView) => isAlive(w, now(), opts.heartbeatTimeoutMs, opts.isRevoked);
  const loadOf = (id: string) => [...states.values()].filter((s) => s.status === "assigned" && s.workerId === id).length;
  return {
    submit(job, workers, o = {}) {
      const key = stageKey(job.jobId, job.stageId);
      const cur = states.get(key);
      // La clave jobId::stageId es idempotente SOLO para el mismo usuario: otro usuario no ve ni sustituye estado ajeno.
      if (cur && cur.job.ownerId !== job.ownerId) return { ok: false, reason: "conflicto", message: "Esa etapa ya existe y pertenece a otro usuario." };
      if (cur?.status === "cancelled") return { ok: false, reason: "cancelada", message: "La etapa fue cancelada." };
      if (cur?.status === "done" || (cur?.status === "failed" && !o.retry)) {
        return { ok: true, key, attempt: cur.attempt, workerId: cur.workerId ?? "", transfer: [], duplicate: true, finished: cur.status };
      }
      if (cur?.status === "assigned") {
        const w = workers.find((x) => x.id === cur.workerId);
        if (w && alive(w) && authorizedFor(w, cur.job.ownerId)) {
          return { ok: true, key, attempt: cur.attempt, workerId: cur.workerId!, transfer: [], duplicate: true, finished: "assigned" } as SubmitResult;
        }
        // El worker ya no está vivo (o ya no autorizado): se libera y se reasigna con un intento nuevo.
        cur.status = "queued";
      }
      // assign() vuelve a comprobar revocación, latido y authorizedOwners al (re)asignar.
      const r = assign(job, workers, { now: now(), heartbeatTimeoutMs: opts.heartbeatTimeoutMs, extraLoad: loadOf, isRevoked: opts.isRevoked });
      if (!r.ok) return r;
      const attempt = (cur?.attempt ?? 0) + 1;
      states.set(key, { key, job, status: "assigned", attempt, workerId: r.workerId });
      changed();
      return { ok: true, key, attempt, workerId: r.workerId, transfer: r.transfer, duplicate: false };
    },
    sweep(workers) {
      const requeued: string[] = [];
      for (const s of states.values()) {
        if (s.status !== "assigned") continue;
        const w = workers.find((x) => x.id === s.workerId);
        if (!w || !alive(w) || !authorizedFor(w, s.job.ownerId)) {
          s.status = "queued";
          requeued.push(s.key);
        }
      }
      if (requeued.length > 0) changed();
      return requeued;
    },
    complete(key, attempt, workerId, ok = true) {
      const s = states.get(key);
      if (!s) return "unknown";
      // Solo vale el intento vigente, del worker vigente y mientras siga asignado.
      if (s.status !== "assigned" || s.attempt !== attempt || s.workerId !== workerId || opts.isRevoked?.(workerId)) return "discarded_late";
      s.status = ok ? "done" : "failed";
      changed();
      return "accepted";
    },
    cancel(key) {
      const s = states.get(key);
      if (!s || s.status === "done" || s.status === "failed" || s.status === "cancelled") return undefined;
      const prev = { workerId: s.workerId ?? "", attempt: s.attempt };
      const wasAssigned = s.status === "assigned";
      s.status = "cancelled";
      changed();
      return wasAssigned ? prev : { workerId: "", attempt: s.attempt };
    },
    get: (key) => states.get(key),
    loadOf,
    snapshot: () => ({
      schemaVersion: SCHEDULER_SCHEMA_VERSION, incarnation, savedAt: now(),
      states: [...states.values()].map((s) => ({ ...s, job: { ...s.job } })),
    }),
  };
}
