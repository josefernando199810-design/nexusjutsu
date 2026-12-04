/*
 * Progreso real (Fase 5.7): estimador de ETA por etapa y fragmento basado en mediciones.
 *
 * Qué hace: registra muestras (pasos completados / tiempo activo), mantiene un historial de
 * duraciones por (herramienta, modelo, resolución, hardware) y calcula la ETA mezclando la
 * velocidad reciente con el historial. Nunca inventa: sin evidencia suficiente devuelve
 * {kind:"calculando"}. Pausa, cancelación y fallo no dan ETA. formatProgress da el texto en español.
 *
 * Integración: módulo puro con tiempos inyectados (ms); conectar a los eventos de progreso de
 * lib/engine/ (ComfyUI) y persistir el historial con lib/store/. Posición en cola y consumo
 * (VRAM/RAM) se pasan desde lib/queue/ y lib/system/hardware.ts.
 * Falta verificar: calibración de los umbrales con ejecuciones reales de ComfyUI.
 *
 * Reglas: evidencia medida = >= 2 muestras, >= 5 s de tiempo activo medido y avance > 0.
 * Mezcla: peso medido = 0.3 + 0.7 * fracción completada (al inicio manda el historial, al final lo medido).
 * Velocidad actual: ventana de las últimas 5 muestras (si está estancada, todas).
 */

export const MIN_SAMPLES = 2;
export const MIN_MEASURE_MS = 5000;
const WINDOW = 5;

export type RunStatus = "en_curso" | "pausado" | "cancelado" | "completado" | "fallido";

export interface ProgressSample { tMs: number; done: number }

export type Eta =
  | { kind: "calculando" }
  | { kind: "estimado"; remainingMs: number; msPerStep: number; source: "medido" | "historial" | "mezcla" }
  | { kind: "terminado" }
  | { kind: "pausado" }
  | { kind: "cancelado" }
  | { kind: "fallido" };

export interface EtaInput {
  status: RunStatus;
  totalSteps: number;
  samples: ProgressSample[];
  /** ms por paso del historial (ver historyRate) o null. */
  historyMsPerStep?: number | null;
}

function rateOf(samples: ProgressSample[]): number | null {
  if (samples.length < 2) return null;
  const a = samples[0], b = samples[samples.length - 1];
  const dt = b.tMs - a.tMs, dd = b.done - a.done;
  return dt > 0 && dd > 0 ? dt / dd : null;
}

export function estimateEta(input: EtaInput): Eta {
  const { status, totalSteps, samples } = input;
  if (status === "cancelado") return { kind: "cancelado" };
  if (status === "fallido") return { kind: "fallido" };
  if (status === "completado") return { kind: "terminado" };
  if (status === "pausado") return { kind: "pausado" };
  const done = samples.length ? samples[samples.length - 1].done : 0;
  if (done >= totalSteps) return { kind: "terminado" };

  let measured: number | null = null;
  if (samples.length >= MIN_SAMPLES && samples[samples.length - 1].tMs - samples[0].tMs >= MIN_MEASURE_MS) {
    measured = rateOf(samples.slice(-WINDOW)) ?? rateOf(samples);
  }
  const hist = input.historyMsPerStep != null && input.historyMsPerStep > 0 ? input.historyMsPerStep : null;
  if (measured === null && hist === null) return { kind: "calculando" };

  let msPerStep: number;
  let source: "medido" | "historial" | "mezcla";
  if (measured !== null && hist !== null) {
    const w = 0.3 + 0.7 * (done / totalSteps);
    msPerStep = w * measured + (1 - w) * hist;
    source = "mezcla";
  } else if (measured !== null) {
    msPerStep = measured;
    source = "medido";
  } else {
    msPerStep = hist as number;
    source = "historial";
  }
  return { kind: "estimado", remainingMs: Math.round((totalSteps - done) * msPerStep), msPerStep, source };
}

/* ---------- Historial ---------- */

export interface HistoryKey { tool: string; model: string; resolution: string; hardware: string }
export interface HistoryEntry extends HistoryKey { steps: number; durationMs: number }

const sameKey = (a: HistoryKey, b: HistoryKey) =>
  a.tool === b.tool && a.model === b.model && a.resolution === b.resolution && a.hardware === b.hardware;

export function recordHistory(history: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  if (!(entry.steps > 0) || !(entry.durationMs > 0)) throw new RangeError("La entrada de historial necesita pasos y duración mayores que 0.");
  return [...history, entry];
}

/** Mediana de ms/paso de las últimas 10 ejecuciones con la misma clave; null si no hay. */
export function historyRate(history: HistoryEntry[], key: HistoryKey): number | null {
  const rates = history.filter((h) => sameKey(h, key)).slice(-10).map((h) => h.durationMs / h.steps).sort((a, b) => a - b);
  if (!rates.length) return null;
  const mid = Math.floor(rates.length / 2);
  return rates.length % 2 ? rates[mid] : (rates[mid - 1] + rates[mid]) / 2;
}

/* ---------- Seguimiento (tiempo activo, pausa, cancelación) ---------- */

export interface ProgressTracker {
  record(nowMs: number, done: number): void;
  pause(nowMs: number): void;
  resume(nowMs: number): void;
  cancel(nowMs: number): void;
  complete(nowMs: number): void;
  fail(nowMs: number): void;
  status(): RunStatus;
  /** Tiempo activo (sin pausas) transcurrido. */
  elapsedMs(nowMs: number): number;
  estimate(historyMsPerStep?: number | null): Eta;
}

export function createTracker(startMs: number, totalSteps: number): ProgressTracker {
  if (!Number.isInteger(totalSteps) || totalSteps < 1) throw new RangeError("El total de pasos debe ser un entero mayor o igual que 1.");
  let status: RunStatus = "en_curso";
  let pausedTotal = 0;
  let pausedAt = 0;
  let endActive: number | null = null;
  const samples: ProgressSample[] = [];
  const active = (now: number) => Math.max(0, now - startMs - pausedTotal - (status === "pausado" ? now - pausedAt : 0));
  const live = (op: string) => {
    if (status !== "en_curso") throw new Error(`No se puede ${op} en estado «${status}».`);
  };
  const finish = (next: RunStatus, now: number) => {
    if (status === "cancelado" || status === "completado" || status === "fallido") return;
    endActive = active(now);
    status = next;
  };
  return {
    record(now, done) {
      live("registrar progreso");
      const last = samples[samples.length - 1];
      if (!Number.isFinite(done) || done < 0 || done > totalSteps) throw new RangeError("Los pasos completados deben estar entre 0 y el total.");
      if (last && done < last.done) throw new RangeError("Los pasos completados no pueden retroceder.");
      const t = active(now);
      if (last && t < last.tMs) throw new RangeError("El tiempo no puede retroceder.");
      samples.push({ tMs: t, done });
    },
    pause(now) { live("pausar"); pausedAt = now; status = "pausado"; },
    resume(now) {
      if (status !== "pausado") throw new Error(`No se puede reanudar en estado «${status}».`);
      pausedTotal += now - pausedAt;
      status = "en_curso";
    },
    cancel: (now) => finish("cancelado", now),
    complete: (now) => finish("completado", now),
    fail: (now) => finish("fallido", now),
    status: () => status,
    elapsedMs: (now) => (endActive ?? active(now)),
    estimate: (h) => estimateEta({ status, totalSteps, samples, historyMsPerStep: h }),
  };
}

/* ---------- Fragmentos ---------- */

/**
 * ETA total con fragmentos: restante del actual + fragmentos pendientes x duración media de los
 * completados (o, sin completados, la velocidad del actual x pasos por fragmento). Si el actual
 * está calculando o no hay base para los pendientes, devuelve calculando.
 */
export function combineFragmentEta(
  current: Eta,
  pendingFragments: number,
  completedDurationsMs: number[],
  stepsPerFragment?: number,
): Eta {
  if (current.kind !== "estimado") return current;
  if (pendingFragments <= 0) return current;
  let perFragment: number | null = null;
  if (completedDurationsMs.length) perFragment = completedDurationsMs.reduce((a, b) => a + b, 0) / completedDurationsMs.length;
  else if (stepsPerFragment && stepsPerFragment > 0) perFragment = current.msPerStep * stepsPerFragment;
  if (perFragment === null) return { kind: "calculando" };
  return { ...current, remainingMs: Math.round(current.remainingMs + pendingFragments * perFragment) };
}

/* ---------- Texto ---------- */

export interface ProgressState {
  status: RunStatus;
  stage?: { index: number; total: number; label?: string };
  model?: string;
  fragment?: { index: number; total: number };
  elapsedMs: number;
  eta: Eta;
  queuePosition?: number;
  usage?: { vramMb?: number; ramMb?: number };
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

function formatRemaining(ms: number): string {
  const s = Math.ceil(ms / 1000);
  if (s < 60) return `~${Math.max(1, s)} s`;
  const m = Math.ceil(s / 60);
  if (m < 60) return `~${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `~${h} h ${m % 60} min` : `~${h} h`;
}

const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

export function formatProgress(state: ProgressState): string {
  const parts: string[] = [];
  if (state.queuePosition !== undefined) parts.push(`En cola: posición ${state.queuePosition}`);
  if (state.stage) parts.push(`Etapa ${state.stage.index} de ${state.stage.total}${state.stage.label ? ` (${state.stage.label})` : ""}`);
  if (state.model) parts.push(`Modelo ${state.model}`);
  if (state.fragment) parts.push(`Fragmento ${state.fragment.index} de ${state.fragment.total}`);
  parts.push(`${formatDuration(state.elapsedMs)} transcurridos`);
  const e = state.eta;
  if (e.kind === "estimado") parts.push(`quedan ${formatRemaining(e.remainingMs)}`);
  else if (e.kind === "calculando") parts.push("Calculando…");
  else if (e.kind === "pausado") parts.push("En pausa");
  else if (e.kind === "cancelado") parts.push("Cancelado");
  else if (e.kind === "fallido") parts.push("Con error");
  else parts.push("Completado");
  if (state.usage) {
    const u: string[] = [];
    if (state.usage.vramMb !== undefined) u.push(`VRAM ${gb(state.usage.vramMb)}`);
    if (state.usage.ramMb !== undefined) u.push(`RAM ${gb(state.usage.ramMb)}`);
    if (u.length) parts.push(u.join(" · "));
  }
  return parts.join(" · ");
}
