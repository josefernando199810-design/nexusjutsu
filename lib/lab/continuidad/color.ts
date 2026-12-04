/*
 * Igualación de color/brillo entre fragmentos consecutivos de la misma escena (continuidad, prioridad 8).
 *
 * Qué hace: mide con ffmpeg real (signalstats) media de Y, U y V y la dispersión de luminancia
 * (YHIGH-YLOW, percentiles 90-10 de ffmpeg) en el final del fragmento anterior y el comienzo del siguiente
 * (zona de solapamiento: mismo instante). SOLO si la diferencia supera un umbral, calcula una corrección
 * afín por canal (Y: ganancia+desplazamiento; U y V: desplazamiento) y la expresa como filtro `lutyuv`
 * (equivalente a eq/curves lineales pero exacto en el espacio YUV del vídeo). Registra qué se aplicó y por qué.
 * Es una cadena: el siguiente fragmento se iguala al anterior YA corregido (se propagan las estadísticas efectivas),
 * así la corrección no se acumula como deriva ni se mide dos veces.
 *
 * Integración: el filtro resultante va en PartePlan.colorFilter de union.ts. Persistir `RegistroColor[]`
 * junto al checkpoint de cada fragmento (lib/lab/largos/reanudar.ts) para auditoría.
 * Falta verificar: vídeo de modelos reales (degradados, destellos), rango completo (full range) y HDR; la
 * corrección lineal global no arregla cambios de color locales ni de iluminación no uniforme.
 */
import { measureFrameStats } from "./costura.ts";
import type { FrameStats } from "./costura.ts";
import type { Exec } from "../video/ffmpeg.ts";

export interface ColorStats { y: number; u: number; v: number; ySpread: number }

export interface CorrectionParams { gainY: number; offsetY: number; offsetU: number; offsetV: number }

export interface ColorOptions {
  /** Diferencia de media de luma (0-255) a partir de la cual se corrige. Por defecto 3. */
  umbralLuma?: number;
  /** Diferencia de media de croma (0-255) a partir de la cual se corrige. Por defecto 3. */
  umbralCroma?: number;
  /** Diferencia relativa de dispersión de luma a partir de la cual se corrige el contraste. Por defecto 0.12. */
  umbralContraste?: number;
  /** Límites de la ganancia de luma. Por defecto [0.8, 1.25]. */
  gananciaMin?: number;
  gananciaMax?: number;
}

export const COLOR_DEFAULTS = { umbralLuma: 3, umbralCroma: 3, umbralContraste: 0.12, gananciaMin: 0.8, gananciaMax: 1.25 };

export interface RegistroColor {
  desdeId: string;
  haciaId: string;
  /** Estadísticas efectivas del final del anterior (ya corregido si lo fue) y del comienzo del siguiente (sin corregir). */
  referencia: ColorStats;
  actual: ColorStats;
  diferencia: { y: number; u: number; v: number; contraste: number };
  aplicado: boolean;
  motivo: string;
  parametros: CorrectionParams | null;
  filtro: string | null;
}

export function averageStats(frames: FrameStats[]): ColorStats {
  const n = frames.length;
  if (n === 0) throw new RangeError("No hay fotogramas para promediar.");
  const m = (f: (s: FrameStats) => number) => frames.reduce((a, s) => a + f(s), 0) / n;
  return { y: m((s) => s.yavg), u: m((s) => s.uavg), v: m((s) => s.vavg), ySpread: m((s) => s.yhigh - s.ylow) };
}

const num = (x: number) => (Math.round(x * 10000) / 10000).toString();
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Filtro lutyuv de la corrección (límites de rango limitado: Y 16-235, UV 16-240). */
export function correctionFilter(p: CorrectionParams): string {
  return `lutyuv=y='clip(val*${num(p.gainY)}+(${num(p.offsetY)}),16,235)':u='clip(val+(${num(p.offsetU)}),16,240)':v='clip(val+(${num(p.offsetV)}),16,240)'`;
}

/** Estadísticas esperadas tras aplicar la corrección (modelo lineal; la dispersión escala con la ganancia). */
export function applyToStats(s: ColorStats, p: CorrectionParams): ColorStats {
  return { y: s.y * p.gainY + p.offsetY, u: s.u + p.offsetU, v: s.v + p.offsetV, ySpread: s.ySpread * p.gainY };
}

/**
 * Decide si hay que corregir `actual` para que iguale a `referencia` y calcula la corrección.
 * Devuelve el registro (aplicado=false si todas las diferencias están bajo umbral).
 */
export function decideCorrection(desdeId: string, haciaId: string, referencia: ColorStats, actual: ColorStats, opts: ColorOptions = {}): RegistroColor {
  const o = { ...COLOR_DEFAULTS, ...opts };
  const dy = referencia.y - actual.y;
  const du = referencia.u - actual.u;
  const dv = referencia.v - actual.v;
  const ratio = actual.ySpread > 1 ? referencia.ySpread / actual.ySpread : 1;
  const dContraste = ratio - 1;
  const diferencia = { y: dy, u: du, v: dv, contraste: dContraste };
  const motivos: string[] = [];
  if (Math.abs(dy) > o.umbralLuma) motivos.push(`luma ${dy.toFixed(1)} > ${o.umbralLuma}`);
  if (Math.abs(du) > o.umbralCroma) motivos.push(`U ${du.toFixed(1)} > ${o.umbralCroma}`);
  if (Math.abs(dv) > o.umbralCroma) motivos.push(`V ${dv.toFixed(1)} > ${o.umbralCroma}`);
  if (Math.abs(dContraste) > o.umbralContraste) motivos.push(`contraste ${(dContraste * 100).toFixed(0)} % > ${(o.umbralContraste * 100).toFixed(0)} %`);
  if (motivos.length === 0) {
    return { desdeId, haciaId, referencia, actual, diferencia, aplicado: false, motivo: "Diferencias bajo el umbral: no se corrige.", parametros: null, filtro: null };
  }
  const gainY = Math.abs(dContraste) > o.umbralContraste ? clamp(ratio, o.gananciaMin, o.gananciaMax) : 1;
  const parametros: CorrectionParams = {
    gainY,
    offsetY: referencia.y - gainY * actual.y,
    offsetU: referencia.u - actual.u,
    offsetV: referencia.v - actual.v,
  };
  return { desdeId, haciaId, referencia, actual, diferencia, aplicado: true, motivo: `Se corrige: ${motivos.join("; ")}.`, parametros, filtro: correctionFilter(parametros) };
}

export interface FragmentoColor {
  id: string;
  file: string;
  /** Fotogramas del archivo. */
  frames: number;
  overlapFrames: number;
  continuesScene: boolean;
}

/** Cuántos fotogramas del solapamiento se promedian (tope). */
export const MAX_FRAMES_MUESTRA = 8;

/**
 * Cadena de igualación: devuelve, por fragmento, el registro de la corrección respecto al anterior
 * (null en el primero y en los cambios de escena). Mide en ffmpeg real.
 */
export async function planColorChain(exec: Exec, fragmentos: FragmentoColor[], opts: ColorOptions = {}, ffmpeg = "ffmpeg"): Promise<Array<RegistroColor | null>> {
  const out: Array<RegistroColor | null> = [];
  let efectivoPrevio: ColorStats | null = null; // estadísticas del final del anterior tras su corrección
  for (let i = 0; i < fragmentos.length; i++) {
    const cur = fragmentos[i];
    const prev = fragmentos[i - 1];
    if (!prev || !cur.continuesScene) { out.push(null); efectivoPrevio = null; continue; }
    const ov = cur.overlapFrames;
    const n = Math.max(1, Math.min(ov, MAX_FRAMES_MUESTRA, prev.frames, cur.frames));
    const tailStart = prev.frames - n;
    const headStart = ov > 0 ? ov - n : 0;
    const statsPrev = efectivoPrevio ?? averageStats(await measureFrameStats(exec, prev.file, tailStart, n, ffmpeg));
    const statsCur = averageStats(await measureFrameStats(exec, cur.file, headStart, n, ffmpeg));
    const reg = decideCorrection(prev.id, cur.id, statsPrev, statsCur, opts);
    out.push(reg);
    // Estadísticas efectivas del final de ESTE fragmento: se miden en bruto y se transforman con su corrección.
    const rawTail = averageStats(await measureFrameStats(exec, cur.file, Math.max(0, cur.frames - n), n, ffmpeg));
    efectivoPrevio = reg.parametros ? applyToStats(rawTail, reg.parametros) : rawTail;
  }
  return out;
}
