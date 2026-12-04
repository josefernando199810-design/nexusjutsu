/*
 * Plan de continuidad para el generador de vídeo (prioridad 8): contrato puro y serializable.
 *
 * Qué hace: dado el plan de fragmentos (LongFragment de lib/lab/largos/escenas.ts), decide para cada
 * fragmento QUÉ hay que pasarle al generador: fotogramas del fragmento anterior como imagen inicial /
 * condicionamiento (índices LOCALES del anterior y nombres de archivo previstos), semilla, prompt, referencias
 * estáticas (personajes/estilo), solapamiento, tipo de transición y si procede igualar color. En un cambio de
 * escena no se pasa imagen inicial (corte seco). Todo es JSON plano: se puede guardar en el checkpoint.
 * Incluye extractReferenceFrames, que extrae esos fotogramas con ffmpeg (extractFrameArgs).
 *
 * Integración: lo consume el worker de generación de vídeo (lib/queue/ + lib/engine/) justo antes de enviar
 * el fragmento i; las rutas reales las pone quien integra (aquí solo nombres relativos). Reutiliza
 * LongFragment (largos/escenas.ts) y extractFrameArgs (video/ffmpeg.ts).
 * Falta verificar: que cada modelo (Wan, LTX...) acepte imagen inicial / varios fotogramas de condicionamiento;
 * aquí solo se define el contrato. La semilla "reutilizar" mejora coherencia en teoría; NO medido con modelos reales.
 */
import { extractFrameArgs } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import type { LongFragment } from "../largos/escenas.ts";

export type PoliticaSemilla = "derivada" | "reutilizar";

export interface OpcionesContinuidad {
  /** "derivada" (por defecto): la del checkpoint del fragmento. "reutilizar": la del fragmento anterior en la misma escena. */
  politicaSemilla?: PoliticaSemilla;
  /** Prompt base común; `promptsPorFragmento[id]` lo sustituye. */
  prompt?: string;
  promptsPorFragmento?: Record<string, string>;
  /** Texto añadido al prompt de un fragmento que continúa la escena. */
  sufijoContinuidad?: string;
  /** Si hay solapamiento, igualar color con color.ts. Por defecto true. */
  igualarColor?: boolean;
  /** Máximo de fotogramas de condicionamiento que se pasan (los últimos del solapamiento). Por defecto 4. */
  maxFotogramasReferencia?: number;
}

export interface FotogramaReferencia {
  /** Fragmento del que se toma. */
  deFragmentoId: string;
  /** Índice base 0 dentro del archivo de salida de ese fragmento. */
  indiceLocal: number;
  /** Índice global en el vídeo final. */
  indiceGlobal: number;
  /** Nombre de archivo previsto (relativo) de la imagen extraída. */
  archivo: string;
}

export interface ContratoContinuidad {
  fragmentoId: string;
  indice: number;
  modo: "inicio" | "continuar" | "corte";
  transicion: "fundido" | "corte" | "ninguna";
  /** Fotogramas del anterior para condicionar; la imagen inicial es el primero (el más antiguo, coincide con el primer fotograma de este fragmento). */
  referencias: FotogramaReferencia[];
  imagenInicial: string | null;
  semilla: number | null;
  prompt: string;
  /** Referencias estáticas (personajes, estilo...) del fragmento. */
  referenciasEstaticas: string[];
  solapamiento: number;
  igualarColor: boolean;
  modelo: string;
  versionModelo: string;
  notas: string[];
}

export function nombreFotograma(fragmentoId: string, indiceLocal: number): string {
  return `ref_${fragmentoId}_f${String(indiceLocal).padStart(5, "0")}.png`;
}

export function planContinuidad(fragmentos: LongFragment[], opts: OpcionesContinuidad = {}): ContratoContinuidad[] {
  const maxRef = opts.maxFotogramasReferencia ?? 4;
  if (!Number.isInteger(maxRef) || maxRef < 1) throw new RangeError("El máximo de fotogramas de referencia debe ser un entero >= 1.");
  const out: ContratoContinuidad[] = [];
  const porId = new Map(fragmentos.map((f) => [f.id, f]));
  fragmentos.forEach((f, i) => {
    const notas: string[] = [];
    const base = opts.promptsPorFragmento?.[f.id] ?? opts.prompt ?? "";
    const prev = i > 0 ? fragmentos[i - 1] : undefined;
    const continua = Boolean(prev && f.continuesScene && f.reference);
    let referencias: FotogramaReferencia[] = [];
    if (continua && prev && f.reference) {
      const p = porId.get(f.reference.fromSegmentId) ?? prev;
      // La referencia global [start,end) cae al final de la salida del anterior: se pasa como índices locales de ese archivo.
      const todos: FotogramaReferencia[] = [];
      for (let g = f.reference.startFrame; g < f.reference.endFrame; g++) {
        const local = g - p.startFrame;
        if (local < 0 || local >= p.frames) throw new RangeError(`La referencia de ${f.id} cae fuera del fragmento ${p.id}.`);
        todos.push({ deFragmentoId: p.id, indiceLocal: local, indiceGlobal: g, archivo: nombreFotograma(p.id, local) });
      }
      referencias = todos.slice(-maxRef);
      if (todos.length > maxRef) notas.push(`Se pasan los ${maxRef} últimos de ${todos.length} fotogramas de solapamiento.`);
    }
    let semilla = f.checkpoint.seed;
    if (opts.politicaSemilla === "reutilizar" && continua && prev) {
      semilla = out[i - 1].semilla ?? prev.checkpoint.seed;
      notas.push("Semilla reutilizada del fragmento anterior de la misma escena.");
    }
    const sufijo = continua && opts.sufijoContinuidad ? ` ${opts.sufijoContinuidad}` : "";
    const modo = i === 0 ? "inicio" : continua ? "continuar" : "corte";
    if (modo === "corte") notas.push("Cambio de escena: sin imagen inicial; unión por corte seco.");
    out.push({
      fragmentoId: f.id,
      indice: f.index,
      modo,
      transicion: i === 0 ? "ninguna" : continua && f.overlapFrames >= 1 ? "fundido" : "corte",
      referencias,
      imagenInicial: referencias.length ? referencias[0].archivo : null,
      semilla,
      prompt: `${base}${sufijo}`.trim(),
      referenciasEstaticas: [...f.references],
      solapamiento: continua ? f.overlapFrames : 0,
      igualarColor: continua && f.overlapFrames >= 1 && (opts.igualarColor ?? true),
      modelo: f.model,
      versionModelo: f.modelVersion,
      notas,
    });
  });
  return out;
}

/** Contrato -> JSON y vuelta (plano, sin funciones ni referencias circulares). */
export function serializarContratos(c: ContratoContinuidad[]): string { return JSON.stringify(c); }
export function parsearContratos(json: string): ContratoContinuidad[] {
  let d: unknown;
  try { d = JSON.parse(json); } catch { throw new Error("El plan de continuidad guardado no es JSON válido."); }
  const malo = () => new Error("El plan de continuidad guardado tiene un formato no reconocido.");
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
  const indice = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (!Array.isArray(d)) throw malo();
  for (const x of d as unknown[]) {
    if (typeof x !== "object" || x === null) throw malo();
    const c = x as Record<string, unknown>;
    if (typeof c.fragmentoId !== "string" || !ID.test(c.fragmentoId) || !Array.isArray(c.referencias)) throw malo();
    if (c.indice !== undefined && !indice(c.indice)) throw malo();
    for (const r of c.referencias as unknown[]) {
      if (typeof r !== "object" || r === null) throw malo();
      const f = r as Record<string, unknown>;
      if (typeof f.deFragmentoId !== "string" || !ID.test(f.deFragmentoId) || !indice(f.indiceLocal) || !indice(f.indiceGlobal)) throw malo();
      if (f.archivo !== nombreFotograma(f.deFragmentoId, f.indiceLocal as number)) throw malo();
    }
    const refs = c.referencias as { archivo: string }[];
    if (c.imagenInicial !== null && c.imagenInicial !== undefined && c.imagenInicial !== refs[0]?.archivo) throw malo();
  }
  return d as ContratoContinuidad[];
}

/**
 * Extrae del archivo de salida del fragmento anterior los fotogramas de referencia del contrato.
 * `rutaSalida(fragmentoId)` y `rutaImagen(nombre)` las resuelve quien integra (validadas contra directorios permitidos).
 */
export async function extractReferenceFrames(
  exec: Exec,
  contrato: ContratoContinuidad,
  rutaSalida: (fragmentoId: string) => string,
  rutaImagen: (nombre: string) => string,
  ffmpeg = "ffmpeg",
): Promise<string[]> {
  const hechos: string[] = [];
  for (const r of contrato.referencias) {
    const dest = rutaImagen(r.archivo);
    const res = await exec(ffmpeg, extractFrameArgs(rutaSalida(r.deFragmentoId), dest, r.indiceLocal));
    if (res.code !== 0) throw new Error(`No se pudo extraer el fotograma ${r.indiceLocal} de ${r.deFragmentoId}: ${res.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    hechos.push(dest);
  }
  return hechos;
}
