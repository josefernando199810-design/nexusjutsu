/*
 * Esquema del laboratorio de benchmarking: tipos de una Ejecución (configuración comparada,
 * entorno y mediciones) y validación. Campo OBLIGATORIO `origen`: "medido" | "simulado".
 * Una comparación no puede mezclar ejecuciones simuladas con medidas.
 *
 * Integración: el entorno puede rellenarse desde lib/system/hardware.ts (huella de hardware) y la
 * calidad automática desde lib/lab/calidad/evaluar.ts (puntuacion). Nada de lo que hay aquí mide:
 * solo describe y valida datos que mide el ejecutor de pruebas en el PC con GPU.
 * Falta verificar: que los valores de enumeración cubran los motores reales de Codex.
 */

export type Origen = "medido" | "simulado";
export const ORIGENES: readonly Origen[] = ["medido", "simulado"];

export type FormatoPesos = "bf16" | "fp8" | "int8" | "nvfp4" | "gguf";
export const FORMATOS: readonly FormatoPesos[] = ["bf16", "fp8", "int8", "nvfp4", "gguf"];
export type Offload = "ninguno" | "cpu-parcial" | "cpu-total";
export const OFFLOADS: readonly Offload[] = ["ninguno", "cpu-parcial", "cpu-total"];
export type Atencion = "sdpa" | "sage" | "flash" | "xformers" | "eager";
export const ATENCIONES: readonly Atencion[] = ["sdpa", "sage", "flash", "xformers", "eager"];
export type CacheRapida = "ninguna" | "teacache" | "magcache";
export const CACHES: readonly CacheRapida[] = ["ninguna", "teacache", "magcache"];
export type Estabilidad = "exito" | "oom" | "error";
export const ESTABILIDADES: readonly Estabilidad[] = ["exito", "oom", "error"];
export type CompatibilidadLora = "compatible" | "incompatible" | "no-probado";
export const COMPAT_LORA: readonly CompatibilidadLora[] = ["compatible", "incompatible", "no-probado"];

export interface ConfigBench {
  motor: string;
  modelo: string;
  formato: FormatoPesos;
  offload: Offload;
  atencion: Atencion;
  cache: CacheRapida;
  destilado: boolean;
  pasos: number;
  resolucion: { ancho: number; alto: number };
  duracionFragmentoSeg: number;
  loras: string[];
}

export interface EntornoBench {
  /** Huella de hardware (GPU+VRAM+RAM+CPU) tal como la produzca el módulo de hardware. */
  huellaHardware: string;
  vramTotalGb: number;
  ramTotalGb: number;
  driver: string;
  versiones: Record<string, string>;
}

export interface TareaBench { id: string; descripcion: string }

export interface MedicionesBench {
  tiempoTotalSeg: number;
  tiempoPorPasoSeg: number;
  picoRamGb: number;
  picoVramGb: number;
  /** null = no se pudo leer la temperatura. */
  temperaturaMaxC: number | null;
  estabilidad: Estabilidad;
  detalleError?: string;
  calidad: {
    /** Puntuación 0-100 de lib/lab/calidad (métricas automáticas). null = no evaluada. */
    auto: number | null;
    /** Valoración humana 1-5, opcional. */
    humana: number | null;
  };
  compatibilidadLora: CompatibilidadLora;
  espacioTemporalGb: number;
}

export interface EjecucionBench {
  id: string;
  origen: Origen;
  fechaIso: string;
  tarea: TareaBench;
  config: ConfigBench;
  entorno: EntornoBench;
  mediciones: MedicionesBench;
}

export interface Validacion { ok: boolean; errores: string[] }

function esObj(x: unknown): x is Record<string, unknown> { return typeof x === "object" && x !== null && !Array.isArray(x); }
function esNum(x: unknown, min = 0): x is number { return typeof x === "number" && Number.isFinite(x) && x >= min; }
function esTxt(x: unknown): x is string { return typeof x === "string" && x.trim() !== ""; }
function enLista<T extends string>(x: unknown, l: readonly T[]): x is T { return typeof x === "string" && (l as readonly string[]).includes(x); }

export function validarEjecucion(x: unknown): Validacion {
  const e: string[] = [];
  if (!esObj(x)) return { ok: false, errores: ["La ejecución debe ser un objeto."] };
  if (!enLista(x.origen, ORIGENES)) e.push('Falta el origen de la medición ("medido" o "simulado"): no se aceptan mediciones sin origen.');
  if (!esTxt(x.id)) e.push("Falta el identificador de la ejecución.");
  if (!esTxt(x.fechaIso) || Number.isNaN(Date.parse(x.fechaIso))) e.push("La fecha debe ser ISO válida.");
  if (!esObj(x.tarea) || !esTxt(x.tarea.id)) e.push("Falta la tarea (id) de la ejecución.");

  const c = x.config;
  if (!esObj(c)) e.push("Falta la configuración.");
  else {
    if (!esTxt(c.motor)) e.push("Falta el motor.");
    if (!esTxt(c.modelo)) e.push("Falta el modelo.");
    if (!enLista(c.formato, FORMATOS)) e.push(`Formato no válido (${FORMATOS.join(", ")}).`);
    if (!enLista(c.offload, OFFLOADS)) e.push(`Offload no válido (${OFFLOADS.join(", ")}).`);
    if (!enLista(c.atencion, ATENCIONES)) e.push(`Atención no válida (${ATENCIONES.join(", ")}).`);
    if (!enLista(c.cache, CACHES)) e.push(`Caché no válida (${CACHES.join(", ")}).`);
    if (typeof c.destilado !== "boolean") e.push("`destilado` debe ser verdadero o falso.");
    if (!Number.isInteger(c.pasos) || (c.pasos as number) < 1) e.push("Los pasos deben ser un entero >= 1.");
    const r = c.resolucion;
    if (!esObj(r) || !esNum(r.ancho, 1) || !esNum(r.alto, 1)) e.push("Resolución no válida.");
    if (!esNum(c.duracionFragmentoSeg, 0.001)) e.push("La duración del fragmento debe ser positiva.");
    if (!Array.isArray(c.loras) || c.loras.some((l) => !esTxt(l))) e.push("La lista de LoRA no es válida.");
  }
  const n = x.entorno;
  if (!esObj(n)) e.push("Falta el entorno.");
  else {
    if (!esTxt(n.huellaHardware)) e.push("Falta la huella de hardware.");
    if (!esNum(n.vramTotalGb, 0.001) || !esNum(n.ramTotalGb, 0.001)) e.push("VRAM y RAM totales deben ser positivas.");
    if (!esTxt(n.driver)) e.push("Falta la versión del driver.");
    if (!esObj(n.versiones)) e.push("Faltan las versiones de software.");
  }
  const m = x.mediciones;
  if (!esObj(m)) e.push("Faltan las mediciones.");
  else {
    for (const k of ["tiempoTotalSeg", "tiempoPorPasoSeg", "picoRamGb", "picoVramGb", "espacioTemporalGb"] as const) {
      if (!esNum(m[k])) e.push(`La medición ${k} debe ser un número >= 0.`);
    }
    if (m.temperaturaMaxC !== null && !esNum(m.temperaturaMaxC)) e.push("La temperatura máxima debe ser un número o null.");
    if (!enLista(m.estabilidad, ESTABILIDADES)) e.push("Estabilidad no válida (exito, oom, error).");
    if (!enLista(m.compatibilidadLora, COMPAT_LORA)) e.push("Compatibilidad de LoRA no válida.");
    const q = m.calidad;
    if (!esObj(q)) e.push("Falta la calidad.");
    else {
      if (q.auto !== null && !(esNum(q.auto) && q.auto <= 100)) e.push("La calidad automática debe estar entre 0 y 100, o ser null.");
      if (q.humana !== null && !(Number.isInteger(q.humana) && (q.humana as number) >= 1 && (q.humana as number) <= 5)) e.push("La valoración humana debe ser un entero de 1 a 5, o null.");
    }
  }
  return { ok: e.length === 0, errores: e };
}

/** Una comparación es válida si todas las ejecuciones son válidas y comparten origen (sin mezclar simuladas y medidas). */
export function validarComparacion(ejs: unknown[]): Validacion {
  const errores: string[] = [];
  ejs.forEach((x, i) => { const v = validarEjecucion(x); if (!v.ok) errores.push(`Ejecución ${i + 1}: ${v.errores.join(" ")}`); });
  if (errores.length === 0) {
    const origenes = new Set((ejs as EjecucionBench[]).map((x) => x.origen));
    if (origenes.size > 1) errores.push("No se pueden mezclar ejecuciones simuladas con medidas en una misma comparación.");
  }
  return { ok: errores.length === 0, errores };
}

/** Clave estable de una configuración (para agrupar repeticiones de la misma configuración). */
export function claveConfig(c: ConfigBench): string {
  return JSON.stringify([c.motor, c.modelo, c.formato, c.offload, c.atencion, c.cache, c.destilado, c.pasos, c.resolucion.ancho, c.resolucion.alto, c.duracionFragmentoSeg, [...c.loras].sort()]);
}

export function claveEntorno(n: EntornoBench): string {
  return JSON.stringify([n.huellaHardware, n.driver, Object.entries(n.versiones).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))]);
}
