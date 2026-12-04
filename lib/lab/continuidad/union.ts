/*
 * Unión de fragmentos con solapamiento: fundido cruzado o corte seco (continuidad, prioridad 8).
 *
 * Qué hace: construye los argumentos de ffmpeg (siempre array, nunca shell) que unen fragmentos con recorte
 * EXACTO de fotogramas. Cada unión es:
 *  - "fundido": el fragmento siguiente se solapa `overlapFrames` fotogramas con la cola del anterior y se
 *    mezclan con xfade (los fotogramas del solapamiento cubren el mismo instante, así que no se pierde ni
 *    duplica tiempo): total = suma(útiles) - suma(solapamientos).
 *  - "corte": se descartan los `overlapFrames` iniciales del siguiente y se concatena (cambio de escena).
 * `transicionPorFragmento` decide: continuesScene con solapamiento >= 1 => fundido; si no => corte.
 * Cada parte admite un filtro de color previo (ver color.ts) y un recorte `usefulFrames` (regla 4k+1 de
 * fragmentos.ts: el último fragmento puede traer fotogramas de más).
 *
 * Integración: sustituye/extiende joinSegmentsArgs de lib/lab/video/ffmpeg.ts (que solo hace corte seco).
 * Tercera transición, «fundido-negro» (baja a negro y sube, sin solapar: la duración total no cambia).
 * El audio y el resto de la etapa 13 (fps, resolución, silencio, informe) están en union-completa.ts.
 * Falta verificar: Windows, vídeo de modelos reales.
 */
import { localPath } from "../video/ffmpeg.ts";

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const VIDEO_ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p"];

/** «fundido-negro»: la imagen baja a negro (mitad de la duración) y sube desde negro; NO solapa, así que no acorta el vídeo. */
export type Transicion = "fundido" | "corte" | "fundido-negro";

export interface PartePlan {
  path: string;
  /** Fotogramas del archivo del fragmento (los generados por el modelo). */
  frames: number;
  /** Fotogramas útiles desde el inicio del fragmento (incluye solapamiento); por defecto `frames`. */
  usefulFrames?: number;
  /** Fotogramas iniciales que repiten el final del anterior (ignorado en la primera parte). */
  overlapFrames: number;
  /** Cómo se une con la anterior (ignorado en la primera). */
  transicion: Transicion;
  /** Filtro de ffmpeg opcional aplicado a esta parte antes de unir (p. ej. igualación de color). */
  colorFilter?: string | null;
  /** Solo «fundido-negro»: fotogramas de bajada a negro del vídeo anterior y de subida de este (por defecto 6 cada uno). */
  negroFrames?: number;
}

export interface FragmentoParaTransicion { overlapFrames: number; continuesScene?: boolean }

/** Fundido si el fragmento continúa la escena y hay solapamiento; corte seco en caso contrario. */
export function transicionPorFragmento(f: FragmentoParaTransicion): Transicion {
  return f.continuesScene === true && f.overlapFrames >= 1 ? "fundido" : "corte";
}

function assertInt(n: number, name: string, min = 0): void {
  if (!Number.isInteger(n) || n < min) throw new RangeError(`${name} debe ser un entero >= ${min}.`);
}

export interface PlanUnion { args: string[]; totalFrames: number; filter: string }

/** Nº de fotogramas del resultado: suma de útiles menos los solapamientos de las partes 2..n. */
export function framesResultantes(partes: PartePlan[]): number {
  return partes.reduce((s, p, i) => s + (p.usefulFrames ?? p.frames) - (i > 0 ? p.overlapFrames : 0), 0);
}

export function buildUnionArgs(partes: PartePlan[], output: string, fps: number): PlanUnion {
  if (partes.length === 0) throw new RangeError("No hay fragmentos que unir.");
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError("Los fotogramas por segundo deben ser un número mayor que 0.");
  const args = [...BASE];
  const chains: string[] = [];
  const tail: string[] = [];
  let acc = "";
  let accN = 0;
  partes.forEach((p, i) => {
    assertInt(p.frames, "Los fotogramas del fragmento", 1);
    assertInt(p.overlapFrames, "El solapamiento");
    const n = p.usefulFrames ?? p.frames;
    assertInt(n, "Los fotogramas útiles", 1);
    if (n > p.frames) throw new RangeError(`Los fotogramas útiles (${n}) no pueden superar los del fragmento (${p.frames}).`);
    const ov = i === 0 ? 0 : p.overlapFrames;
    if (i > 0 && ov >= n) throw new RangeError("Los fotogramas útiles deben superar al solapamiento.");
    args.push("-i", localPath(p.path));
    const steps = [`trim=start_frame=0:end_frame=${n}`, "setpts=PTS-STARTPTS", `fps=${fps}`, "format=yuv420p"];
    if (i > 0 && p.transicion !== "fundido" && ov > 0) steps.push(`trim=start_frame=${ov}`, "setpts=PTS-STARTPTS");
    if (p.colorFilter) steps.push(p.colorFilter);
    const negro = p.negroFrames ?? 6;
    if (i > 0 && p.transicion === "fundido-negro") {
      assertInt(negro, "Los fotogramas del fundido a negro", 1);
      if (negro > n - ov) throw new RangeError("El fundido a negro es más largo que el fragmento.");
      steps.push(`fade=t=in:st=0:d=${(negro / fps).toFixed(6)}`);
    }
    steps.push("setpts=PTS-STARTPTS", "settb=AVTB"); // misma base de tiempo en todas las ramas: xfade tras un concat la exige
    chains.push(`[${i}:v]${steps.join(",")}[p${i}]`);
    if (i === 0) { acc = "[p0]"; accN = n; return; }
    const out = `[a${i}]`;
    if (p.transicion === "fundido") {
      if (ov < 1) throw new RangeError("El fundido necesita al menos 1 fotograma de solapamiento.");
      if (ov > accN) throw new RangeError("El solapamiento supera la longitud acumulada del vídeo anterior.");
      tail.push(`${acc}[p${i}]xfade=transition=fade:duration=${(ov / fps).toFixed(6)}:offset=${((accN - ov) / fps).toFixed(6)}${out}`);
      accN += n - ov;
    } else if (p.transicion === "fundido-negro") {
      if (negro > accN) throw new RangeError("El fundido a negro es más largo que el vídeo anterior.");
      tail.push(`${acc}fade=t=out:st=${((accN - negro) / fps).toFixed(6)}:d=${(negro / fps).toFixed(6)}[o${i}];[o${i}][p${i}]concat=n=2:v=1:a=0,settb=AVTB${out}`);
      accN += n - ov;
    } else {
      tail.push(`${acc}[p${i}]concat=n=2:v=1:a=0,settb=AVTB${out}`);
      accN += n - ov;
    }
    acc = out;
  });
  const filter = [...chains, ...tail].join(";");
  const total = framesResultantes(partes);
  return {
    args: [...args, "-filter_complex", filter, "-map", acc, "-frames:v", String(total), ...VIDEO_ENC, localPath(output)],
    totalFrames: total,
    filter,
  };
}
