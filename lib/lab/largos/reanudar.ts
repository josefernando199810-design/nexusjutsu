/*
 * Fase 12: estado persistible de un vídeo largo, reanudación, reintento selectivo, pausa y cancelación.
 *
 * Qué hace: guarda fragmentos con estado/hash; tras un reinicio, los "en_curso" vuelven a pendiente,
 * los completados cuyo archivo ya no coincide con su hash se marcan como defectuosos y solo se repiten
 * esos; completar dos veces el mismo fragmento no duplica trabajo. Pausa y cancelación se aplican solo
 * en puntos seguros (entre fragmentos): si hay uno en curso, quedan "solicitadas" hasta que termine.
 *
 * Integración: reutiliza planSelectiveRetry (video/fragmentos.ts), sha256Hex/canonicalJson
 * (etapas/manifiesto.ts) y combineFragmentEta (progreso/eta.ts). Persistir con el almacén JSON atómico
 * de Nexusjutsu (aquí solo serialize/parse). Todas las funciones son puras (devuelven estado nuevo).
 * Falta verificar: concurrencia real con la cola, escritura atómica en disco, 5 minutos NO verificados.
 */
import { planSelectiveRetry } from "../video/fragmentos.ts";
import { canonicalJson, sha256Hex } from "../etapas/manifiesto.ts";
import { combineFragmentEta } from "../progreso/eta.ts";
import type { Eta } from "../progreso/eta.ts";
import type { LongFragment, LongVideoPlan } from "./escenas.ts";

export const LONG_STATE_VERSION = 1;
export type LongStatus = "en_curso" | "pausa_solicitada" | "pausado" | "cancelacion_solicitada" | "cancelado" | "completado";

export interface LongVideoState {
  version: number;
  jobId: string;
  planHash: string;
  status: LongStatus;
  totalFrames: number;
  fps: number;
  fragments: LongFragment[];
}

export function planHash(plan: LongVideoPlan): string {
  return sha256Hex(canonicalJson({ t: plan.totalFrames, f: plan.fps, s: plan.fragments.map((f) => [f.id, f.startFrame, f.frames, f.overlapFrames, f.checkpoint.seed, f.model, f.modelVersion]) }));
}

export function createLongState(jobId: string, plan: LongVideoPlan): LongVideoState {
  if (!jobId.trim()) throw new Error("Falta el identificador del trabajo.");
  return { version: LONG_STATE_VERSION, jobId, planHash: planHash(plan), status: "en_curso", totalFrames: plan.totalFrames, fps: plan.fps, fragments: plan.fragments.map((f) => structuredClone(f)) };
}

export function serializeState(s: LongVideoState): string { return JSON.stringify(s); }

export function parseState(json: string): LongVideoState {
  let d: Partial<LongVideoState>;
  try { d = JSON.parse(json); } catch { throw new Error("El estado guardado del vídeo largo no es JSON válido."); }
  if (!d || d.version !== LONG_STATE_VERSION || typeof d.jobId !== "string" || !Array.isArray(d.fragments)) {
    throw new Error("El estado guardado del vídeo largo tiene un formato no reconocido.");
  }
  const STATUS: readonly string[] = ["en_curso", "pausa_solicitada", "pausado", "cancelacion_solicitada", "cancelado", "completado"];
  const FRAG_STATES: readonly string[] = ["pendiente", "en_curso", "completado", "fallido", "a_revisar"];
  if (typeof d.status !== "string" || !STATUS.includes(d.status)) throw new Error("El estado guardado del vídeo largo tiene un formato no reconocido (estado de trabajo desconocido).");
  const fragsOk = d.fragments.every((f) => f && typeof f.id === "string" && f.checkpoint && typeof f.checkpoint.state === "string" && FRAG_STATES.includes(f.checkpoint.state));
  if (!fragsOk || !Number.isFinite(d.totalFrames) || !Number.isFinite(d.fps) || typeof d.planHash !== "string") {
    throw new Error("El estado guardado del vídeo largo tiene un formato no reconocido.");
  }
  const st = d as LongVideoState;
  if (stateFragmentsHash(st) !== st.planHash) {
    throw new Error("El estado guardado del vídeo largo está dañado: el hash del plan no coincide con sus fragmentos.");
  }
  return st;
}

function stateFragmentsHash(s: LongVideoState): string {
  return planHash({ totalFrames: s.totalFrames, fps: s.fps, effectiveMaxFrames: 0, sceneBoundaries: [], fragments: s.fragments });
}

function mapFragment(s: LongVideoState, id: string, fn: (f: LongFragment) => LongFragment): LongVideoState {
  if (!s.fragments.some((f) => f.id === id)) throw new Error(`Fragmento desconocido: ${id}.`);
  return { ...s, fragments: s.fragments.map((f) => (f.id === id ? fn(f) : f)) };
}

const running = (s: LongVideoState) => s.fragments.some((f) => f.checkpoint.state === "en_curso");

/** Aplica pausa/cancelación solicitada si ya estamos en un punto seguro (ningún fragmento en curso). */
function settle(s: LongVideoState): LongVideoState {
  if (running(s)) return s;
  if (s.status === "pausa_solicitada") return { ...s, status: "pausado" };
  if (s.status === "cancelacion_solicitada") return { ...s, status: "cancelado" };
  if (s.status === "en_curso" && s.fragments.every((f) => f.checkpoint.state === "completado")) return { ...s, status: "completado" };
  return s;
}

export function requestPause(s: LongVideoState): LongVideoState {
  if (s.status !== "en_curso") return s;
  return settle({ ...s, status: "pausa_solicitada" });
}
export function requestCancel(s: LongVideoState): LongVideoState {
  if (s.status === "cancelado" || s.status === "completado") return s;
  return settle({ ...s, status: "cancelacion_solicitada" });
}
export function resumePaused(s: LongVideoState): LongVideoState {
  return s.status === "pausado" || s.status === "pausa_solicitada" ? { ...s, status: "en_curso" } : s;
}

/** Siguiente fragmento a ejecutar, o null (pausa/cancelación, ya hay uno en curso, o todo terminado). */
export function nextFragment(s: LongVideoState): LongFragment | null {
  if (s.status !== "en_curso" || running(s)) return null;
  for (const f of s.fragments) {
    const st = f.checkpoint.state;
    if (st !== "pendiente") continue;
    // La continuidad exige que el fragmento de referencia esté completado.
    const ref = f.reference && s.fragments.find((x) => x.id === f.reference!.fromSegmentId);
    if (ref && ref.checkpoint.state !== "completado" && ref.checkpoint.state !== "a_revisar") return null;
    return f;
  }
  return null;
}

/** Intento actual del fragmento (0 si nunca se inició). Quien ejecuta lo lee tras startFragment y lo presenta al terminar. */
export function attemptOf(s: LongVideoState, id: string): number {
  const f = s.fragments.find((x) => x.id === id);
  if (!f) throw new Error(`Fragmento desconocido: ${id}.`);
  return f.checkpoint.attempt ?? 0;
}

/** Inicia el fragmento (debe estar pendiente) e incrementa su nº de intento; léalo con attemptOf. */
export function startFragment(s: LongVideoState, id: string): LongVideoState {
  if (s.status !== "en_curso") throw new Error("El vídeo no está en curso: no se puede iniciar otro fragmento.");
  if (running(s)) throw new Error("Ya hay un fragmento en curso; espere a que termine (punto seguro).");
  const cur = s.fragments.find((f) => f.id === id);
  if (cur && cur.checkpoint.state !== "pendiente") throw new Error(`El fragmento ${id} no está pendiente (estado: ${cur.checkpoint.state}); no se puede iniciar.`);
  return mapFragment(s, id, (f) => ({ ...f, checkpoint: { ...f.checkpoint, state: "en_curso", attempt: (f.checkpoint.attempt ?? 0) + 1 } }));
}

/** Rechaza resultados tardíos: el trabajo no debe estar cancelado y el fragmento debe seguir en curso con el mismo intento. */
function assertLiveAttempt(s: LongVideoState, id: string, attempt: number, what: string): void {
  const cur = s.fragments.find((f) => f.id === id);
  if (!cur) throw new Error(`Fragmento desconocido: ${id}.`);
  if (s.status === "cancelado") throw new Error(`El trabajo está cancelado: se descarta ${what} del fragmento ${id}.`);
  if (cur.checkpoint.state !== "en_curso") throw new Error(`El fragmento ${id} no está en curso (estado: ${cur.checkpoint.state}): se descarta ${what} tardío.`);
  if (!Number.isInteger(attempt) || attempt !== (cur.checkpoint.attempt ?? 0)) {
    throw new Error(`El intento ${attempt} del fragmento ${id} no es el vigente (${cur.checkpoint.attempt ?? 0}): se descarta ${what} de una ejecución anterior.`);
  }
}

/**
 * Idempotente: completar de nuevo con el mismo hash e intento no cambia nada; con otro hash lo rechaza.
 * Exige fragmento "en_curso", el intento vigente (attemptOf tras startFragment) y trabajo no cancelado.
 */
export function completeFragment(s: LongVideoState, id: string, outputHash: string, attempt: number): LongVideoState {
  if (!outputHash) throw new Error("Falta el hash de salida del fragmento.");
  const cur = s.fragments.find((f) => f.id === id);
  if (cur?.checkpoint.state === "completado") {
    if (cur.checkpoint.outputHash === outputHash && (cur.checkpoint.attempt ?? 0) === attempt) return s;
    throw new Error(`El fragmento ${id} ya estaba completado con otro resultado; use un reintento selectivo.`);
  }
  assertLiveAttempt(s, id, attempt, "resultado");
  return settle(mapFragment(s, id, (f) => ({ ...f, checkpoint: { ...f.checkpoint, state: "completado", outputHash, note: undefined } })));
}

export function failFragment(s: LongVideoState, id: string, note: string, attempt: number): LongVideoState {
  assertLiveAttempt(s, id, attempt, "fallo");
  return settle(mapFragment(s, id, (f) => ({ ...f, checkpoint: { ...f.checkpoint, state: "fallido", outputHash: null, note } })));
}

/** Reintento selectivo: solo los ids indicados vuelven a pendiente (los dependientes pasan a "a_revisar"). */
export function retryFragments(s: LongVideoState, ids: string[]): { state: LongVideoState; retry: string[]; toReview: string[] } {
  const r = planSelectiveRetry(s.fragments, ids);
  const status: LongStatus = s.status === "completado" ? "en_curso" : s.status;
  return { state: { ...s, status, fragments: r.segments as LongFragment[] }, retry: r.retry, toReview: r.toReview };
}

export interface ResumeReport { state: LongVideoState; interrupted: string[]; defective: string[]; toRun: string[] }

/**
 * Reanudar tras un reinicio. `currentHashes` = hash real de cada salida en disco (id -> hash; ausente = falta el archivo).
 * - "en_curso" -> pendiente (se interrumpió).
 * - "completado" cuyo archivo falta o difiere del hash guardado -> defectuoso: solo se repite ese.
 * - El resto de completados no se toca (no se duplican).
 * Si el plan guardado no coincide con `expectedPlanHash`, se rechaza para no mezclar resultados de otro plan.
 */
export function resumeAfterRestart(s: LongVideoState, currentHashes: Record<string, string | undefined>, expectedPlanHash?: string): ResumeReport {
  if (stateFragmentsHash(s) !== s.planHash) throw new Error("El estado del vídeo largo está dañado: el hash del plan no coincide con sus fragmentos.");
  if (expectedPlanHash && expectedPlanHash !== s.planHash) throw new Error("El plan del vídeo cambió desde que se guardó el estado; no se puede reanudar sin duplicar o mezclar fragmentos.");
  const interrupted: string[] = [];
  const defective: string[] = [];
  let state: LongVideoState = s;
  for (const f of s.fragments) {
    if (f.checkpoint.state === "en_curso") interrupted.push(f.id);
    else if ((f.checkpoint.state === "completado" || f.checkpoint.state === "a_revisar") && currentHashes[f.id] !== f.checkpoint.outputHash) defective.push(f.id);
  }
  if (defective.length) state = retryFragments(state, defective).state;
  state = {
    ...state,
    fragments: state.fragments.map((f) => (f.checkpoint.state === "en_curso" ? { ...f, checkpoint: { ...f.checkpoint, state: "pendiente" as const, note: "Interrumpido por un reinicio" } } : f)),
  };
  // Un reinicio durante una pausa/cancelación solicitada: ya no hay nada en curso, se asienta.
  state = settle(state);
  const toRun = state.fragments.filter((f) => f.checkpoint.state === "pendiente").map((f) => f.id);
  return { state, interrupted, defective, toRun };
}

export interface LongProgress { done: number; total: number; pending: number; failed: number; eta: Eta }

export function longProgress(s: LongVideoState, currentFragmentEta: Eta, completedDurationsMs: number[], stepsPerFragment?: number): LongProgress {
  const total = s.fragments.length;
  const done = s.fragments.filter((f) => f.checkpoint.state === "completado").length;
  const failed = s.fragments.filter((f) => f.checkpoint.state === "fallido").length;
  const pending = s.fragments.filter((f) => f.checkpoint.state === "pendiente").length;
  return { done, total, pending, failed, eta: combineFragmentEta(currentFragmentEta, pending, completedDurationsMs, stepsPerFragment) };
}
