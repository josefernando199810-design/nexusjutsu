/**
 * Historial de resultados por motor + modelo + operación.
 *
 * Qué hace: registro puro e inmutable (éxitos, fallos, OOM, duración, picos de
 * VRAM/RAM medidos) con serialización JSON segura. Alimenta al selector
 * (estabilidad y requisitos medidos frente a los estimados).
 *
 * Al integrarse: persistirlo con el almacén JSON atómico existente
 * (lib/store/index.ts); aquí solo se produce/consume texto, sin tocar disco.
 *
 * Sin verificar: los picos reales dependen de que el motor los mida de verdad;
 * aquí solo se almacenan.
 */

const VENTANA_RECIENTE = 10;

export type ResultadoEjecucion = {
  motorId: string;
  modelo: string;
  operacion: string;
  ok: boolean;
  /** Fallo por falta de memoria (implica ok=false). */
  oom?: boolean;
  duracionMs: number;
  picoVramMB?: number;
  picoRamMB?: number;
};

type Reciente = { ok: boolean; oom: boolean };

export type EntradaHistorial = {
  motorId: string;
  modelo: string;
  operacion: string;
  ejecuciones: number;
  exitos: number;
  fallos: number;
  oom: number;
  duracionTotalMs: number;
  picoVramMB: number;
  picoRamMB: number;
  recientes: Reciente[];
};

export type Historial = { version: 1; entradas: EntradaHistorial[] };

export type ResumenHistorial = {
  ejecuciones: number;
  exitos: number;
  fallos: number;
  oom: number;
  oomRecientes: number;
  picoVramMB: number | null;
  picoRamMB: number | null;
  duracionMediaMs: number | null;
};

/** Lectura que consume el selector. */
export type LectorHistorial = (motorId: string, modelo: string, operacion: string) => ResumenHistorial;

export function historialVacio(): Historial {
  return { version: 1, entradas: [] };
}

const clave = (m: string, mo: string, o: string) => `${m}\u0000${mo}\u0000${o}`;

export function registrarResultado(h: Historial, r: ResultadoEjecucion): Historial {
  if (!r.motorId || !r.operacion) throw new Error("El resultado necesita motor y operación.");
  if (!Number.isFinite(r.duracionMs) || r.duracionMs < 0) throw new Error("La duración debe ser un número ≥ 0.");
  const oom = r.oom === true;
  const ok = r.ok && !oom;
  const k = clave(r.motorId, r.modelo, r.operacion);
  const previo = h.entradas.find((e) => clave(e.motorId, e.modelo, e.operacion) === k);
  const base: EntradaHistorial = previo ?? {
    motorId: r.motorId,
    modelo: r.modelo,
    operacion: r.operacion,
    ejecuciones: 0,
    exitos: 0,
    fallos: 0,
    oom: 0,
    duracionTotalMs: 0,
    picoVramMB: 0,
    picoRamMB: 0,
    recientes: [],
  };
  const nueva: EntradaHistorial = {
    ...base,
    ejecuciones: base.ejecuciones + 1,
    exitos: base.exitos + (ok ? 1 : 0),
    fallos: base.fallos + (ok ? 0 : 1),
    oom: base.oom + (oom ? 1 : 0),
    duracionTotalMs: base.duracionTotalMs + r.duracionMs,
    // Se conserva el máximo medido (el pico más alto observado).
    picoVramMB: Math.max(base.picoVramMB, r.picoVramMB ?? 0),
    picoRamMB: Math.max(base.picoRamMB, r.picoRamMB ?? 0),
    recientes: [...base.recientes, { ok, oom }].slice(-VENTANA_RECIENTE),
  };
  const resto = h.entradas.filter((e) => clave(e.motorId, e.modelo, e.operacion) !== k);
  const entradas = [...resto, nueva].sort((a, b) => (clave(a.motorId, a.modelo, a.operacion) < clave(b.motorId, b.modelo, b.operacion) ? -1 : 1));
  return { version: 1, entradas };
}

export function resumir(h: Historial, motorId: string, modelo: string, operacion: string): ResumenHistorial {
  const e = h.entradas.find((x) => x.motorId === motorId && x.modelo === modelo && x.operacion === operacion);
  if (!e) {
    return { ejecuciones: 0, exitos: 0, fallos: 0, oom: 0, oomRecientes: 0, picoVramMB: null, picoRamMB: null, duracionMediaMs: null };
  }
  return {
    ejecuciones: e.ejecuciones,
    exitos: e.exitos,
    fallos: e.fallos,
    oom: e.oom,
    oomRecientes: e.recientes.filter((r) => r.oom).length,
    picoVramMB: e.picoVramMB > 0 ? e.picoVramMB : null,
    picoRamMB: e.picoRamMB > 0 ? e.picoRamMB : null,
    duracionMediaMs: e.ejecuciones > 0 ? Math.round(e.duracionTotalMs / e.ejecuciones) : null,
  };
}

export function lectorDesde(h: Historial): LectorHistorial {
  return (m, mo, o) => resumir(h, m, mo, o);
}

/**
 * Puntuación de estabilidad 0..1. Sin historial = 0.5 (neutral, desconocido).
 * Suavizado de Laplace por nº de ejecuciones y penalización por OOM recientes.
 */
export function puntuarEstabilidad(r: ResumenHistorial): number {
  if (r.ejecuciones === 0) return 0.5;
  const tasa = (r.exitos + 1) / (r.ejecuciones + 2);
  const p = Math.max(0, tasa - 0.15 * Math.min(r.oomRecientes, 4));
  return Math.round(p * 1000) / 1000;
}

export function serializarHistorial(h: Historial): string {
  return JSON.stringify(h);
}

const esNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && x >= 0;

/** Solo JSON; nunca ejecuta nada. Devuelve error en español si el contenido no es válido. */
export function deserializarHistorial(texto: string): { ok: true; historial: Historial } | { ok: false; error: string } {
  let datos: unknown;
  try {
    datos = JSON.parse(texto);
  } catch {
    return { ok: false, error: "El historial no es un JSON válido." };
  }
  if (typeof datos !== "object" || datos === null || (datos as Historial).version !== 1 || !Array.isArray((datos as Historial).entradas)) {
    return { ok: false, error: "El historial tiene un formato o versión desconocidos." };
  }
  const entradas: EntradaHistorial[] = [];
  for (const e of (datos as Historial).entradas) {
    if (
      !e ||
      typeof e.motorId !== "string" ||
      typeof e.modelo !== "string" ||
      typeof e.operacion !== "string" ||
      !esNum(e.ejecuciones) ||
      !esNum(e.exitos) ||
      !esNum(e.fallos) ||
      !esNum(e.oom) ||
      !esNum(e.duracionTotalMs) ||
      !esNum(e.picoVramMB) ||
      !esNum(e.picoRamMB) ||
      !Array.isArray(e.recientes) ||
      e.exitos + e.fallos !== e.ejecuciones
    ) {
      return { ok: false, error: "Una entrada del historial es inválida o incoherente; no se cargó." };
    }
    entradas.push({
      motorId: e.motorId,
      modelo: e.modelo,
      operacion: e.operacion,
      ejecuciones: e.ejecuciones,
      exitos: e.exitos,
      fallos: e.fallos,
      oom: e.oom,
      duracionTotalMs: e.duracionTotalMs,
      picoVramMB: e.picoVramMB,
      picoRamMB: e.picoRamMB,
      recientes: e.recientes.slice(-VENTANA_RECIENTE).map((r) => ({ ok: r?.ok === true, oom: r?.oom === true })),
    });
  }
  return { ok: true, historial: { version: 1, entradas } };
}
