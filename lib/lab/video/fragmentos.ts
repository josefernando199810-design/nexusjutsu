/*
 * Fragmentación de vídeo (Fase 5.6, base de la fase 12).
 *
 * Qué hace: planifica segmentos de vídeo con solapamiento para modelos que exigen
 * nº de fotogramas 4k+1 (Wan: 81, 49...), define la referencia de continuidad de
 * cada segmento (los últimos fotogramas del anterior), ids estables y un checkpoint
 * por segmento (estado, hash de salida, semilla, parámetros). Incluye reintento selectivo.
 *
 * Integración: módulo puro, sin dependencias. Debe conectarse a la cola (lib/queue/)
 * persistiendo los checkpoints con el almacén JSON (lib/store/).
 * Falta verificar: uso real con un modelo de vídeo (GPU); aquí solo aritmética de fotogramas.
 *
 * Modelo de segmentos: cada segmento genera `frames` fotogramas (siempre válidos: 1 + k*frameMultiple).
 * El segmento i>0 empieza `overlapFrames` fotogramas antes del final del anterior. El último
 * puede generar más fotogramas de los útiles (redondeo al alza a 4k+1): `usefulFrames` indica
 * cuántos entran en el total; el resto se recorta al unir.
 */

export type SegmentState = "pendiente" | "en_curso" | "completado" | "fallido" | "a_revisar";

export interface PlanInput {
  durationSec: number;
  fps: number;
  maxFramesPerSegment: number;
  overlapFrames: number;
  /** Paso de la regla 1+k*m (4 => 4k+1). 1 desactiva la restricción. Por defecto 4. */
  frameMultiple?: number;
  /** Semilla base opcional; la semilla del segmento i es baseSeed + i. */
  baseSeed?: number;
  /** Parámetros comunes copiados al checkpoint de cada segmento. */
  params?: Record<string, unknown>;
}

export interface SegmentReference {
  fromSegmentId: string;
  /** Rango global de fotogramas de referencia [startFrame, endFrame). */
  startFrame: number;
  endFrame: number;
  count: number;
}

export interface SegmentCheckpoint {
  state: SegmentState;
  outputHash: string | null;
  seed: number | null;
  params: Record<string, unknown>;
  note?: string;
  /** Nº de intento de ejecución (lo incrementa quien inicia el fragmento; evita aceptar resultados de procesos viejos). */
  attempt?: number;
}

export interface VideoSegment {
  id: string;
  index: number;
  /** Primer fotograma global (inclusive). */
  startFrame: number;
  /** Fotogramas que genera el modelo (cumple 4k+1). */
  frames: number;
  /** Fotogramas que caben en el vídeo total (<= frames). */
  usefulFrames: number;
  /** Fin global exclusivo de los fotogramas útiles. */
  endFrame: number;
  /** Fotogramas iniciales que repiten el final del anterior (0 en el primero). */
  overlapFrames: number;
  reference: SegmentReference | null;
  checkpoint: SegmentCheckpoint;
}

export interface SegmentPlan {
  totalFrames: number;
  fps: number;
  frameMultiple: number;
  maxValidFrames: number;
  segments: VideoSegment[];
}

export function isValidFrameCount(n: number, frameMultiple: number): boolean {
  return Number.isInteger(n) && n >= 1 && (n - 1) % frameMultiple === 0;
}

function roundUpValid(n: number, m: number): number {
  return 1 + Math.ceil((n - 1) / m) * m;
}

export function planSegments(input: PlanInput): SegmentPlan {
  const { durationSec, fps, maxFramesPerSegment, overlapFrames } = input;
  const m = input.frameMultiple ?? 4;
  if (!Number.isFinite(durationSec) || durationSec <= 0) throw new RangeError("La duración debe ser un número mayor que 0 s.");
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError("Los fotogramas por segundo deben ser un número mayor que 0.");
  if (!Number.isInteger(m) || m < 1) throw new RangeError("El múltiplo de fotogramas debe ser un entero mayor o igual que 1.");
  if (!Number.isInteger(maxFramesPerSegment) || maxFramesPerSegment < 1) {
    throw new RangeError("El máximo de fotogramas por segmento debe ser un entero mayor o igual que 1.");
  }
  if (!Number.isInteger(overlapFrames) || overlapFrames < 0) {
    throw new RangeError("El solapamiento debe ser un entero mayor o igual que 0.");
  }
  const total = Math.round(durationSec * fps);
  if (total < 1) throw new RangeError("La duración es demasiado corta: no llega a un fotograma.");
  const maxValid = 1 + Math.floor((maxFramesPerSegment - 1) / m) * m;
  if (overlapFrames >= maxValid) {
    throw new RangeError(
      `El solapamiento (${overlapFrames}) debe ser menor que el tamaño de segmento válido (${maxValid} fotogramas); si no, el plan no avanza.`,
    );
  }

  const segments: VideoSegment[] = [];
  let start = 0;
  for (let index = 0; ; index++) {
    const need = total - start;
    const frames = need <= maxValid ? roundUpValid(need, m) : maxValid;
    const endFrame = Math.min(start + frames, total);
    const id = `seg-${String(index + 1).padStart(3, "0")}`;
    const prev = segments[index - 1];
    let reference: SegmentReference | null = null;
    if (prev) {
      // Con solapamiento, la referencia son los fotogramas solapados; sin él, el último fotograma anterior.
      const count = Math.max(overlapFrames, 1);
      reference = { fromSegmentId: prev.id, startFrame: start + overlapFrames - count, endFrame: start + overlapFrames, count };
    }
    segments.push({
      id,
      index,
      startFrame: start,
      frames,
      usefulFrames: endFrame - start,
      endFrame,
      overlapFrames: prev ? overlapFrames : 0,
      reference,
      checkpoint: {
        state: "pendiente",
        outputHash: null,
        seed: input.baseSeed === undefined ? null : input.baseSeed + index,
        params: { ...(input.params ?? {}) },
      },
    });
    if (start + frames >= total) break;
    start = start + frames - overlapFrames;
  }
  return { totalFrames: total, fps, frameMultiple: m, maxValidFrames: maxValid, segments };
}

export interface RetryResult {
  /** Segmentos que se vuelven a generar. */
  retry: string[];
  /** Segmentos completados cuya referencia de continuidad era un segmento reintentado. */
  toReview: string[];
  segments: VideoSegment[];
}

/**
 * Decisión: solo se repiten los ids defectuosos. Los vecinos NO se repiten, pero si un
 * segmento completado usó como referencia de continuidad el resultado de uno reintentado,
 * pasa a "a_revisar" (el usuario decide si lo regenera). No hay cascada: la revisión
 * solo afecta al dependiente directo, porque su salida no cambia hasta que se regenere.
 */
export function planSelectiveRetry(segments: VideoSegment[], failedIds: string[]): RetryResult {
  const known = new Set(segments.map((s) => s.id));
  const unknown = failedIds.filter((id) => !known.has(id));
  if (unknown.length) throw new Error(`Segmentos desconocidos: ${unknown.join(", ")}.`);
  const failed = new Set(failedIds);
  const retry: string[] = [];
  const toReview: string[] = [];
  const out = segments.map((s) => {
    if (failed.has(s.id)) {
      retry.push(s.id);
      return { ...s, checkpoint: { ...s.checkpoint, state: "pendiente" as SegmentState, outputHash: null, note: "Reintento selectivo" } };
    }
    if (s.reference && failed.has(s.reference.fromSegmentId) && s.checkpoint.state === "completado") {
      toReview.push(s.id);
      return {
        ...s,
        checkpoint: { ...s.checkpoint, state: "a_revisar" as SegmentState, note: `La referencia de continuidad (${s.reference.fromSegmentId}) se va a regenerar.` },
      };
    }
    return s;
  });
  return { retry, toReview, segments: out };
}
