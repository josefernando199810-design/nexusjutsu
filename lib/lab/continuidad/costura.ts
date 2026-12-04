/*
 * Métrica de costura entre fragmentos de vídeo (continuidad, prioridad 8).
 *
 * Qué hace: mide con ffmpeg real (filtros ssim, psnr y signalstats) cuánto "salta" la imagen en la unión
 * de dos fragmentos. Devuelve números: SSIM, PSNR y diferencia de luminancia media (YAVG, 0-255) por
 * pareja de fotogramas, y un resumen. Dos usos: (a) fragmento A frente a fragmento B (último/s de A contra
 * primeros de B, p. ej. la zona de solapamiento) y (b) pares de fotogramas ADYACENTES alrededor de la
 * costura de un vídeo ya unido (mide el salto visible que vería el espectador).
 *
 * Integración: usa Exec/localPath de lib/lab/video/ffmpeg.ts (ejecutor inyectable). Reutilizar el binario
 * de ffmpeg que resuelva Nexusjutsu en Electron. Las rutas deben validarse antes contra directorios permitidos.
 * Falta verificar: Windows; vídeo generado por modelos reales (aquí solo hay vídeos sintéticos en CPU).
 * Limitación: SSIM/PSNR miden parecido de píxeles, no calidad percibida; con movimiento rápido el SSIM
 * adyacente baja aunque no haya costura (por eso se devuelve también la mediana de la ventana como línea base).
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
/** PSNR de fotogramas idénticos es infinito; se limita a este valor para poder promediar. */
export const PSNR_MAX = 100;

function assertInt(n: number, name: string, min = 0): void {
  if (!Number.isInteger(n) || n < min) throw new RangeError(`${name} debe ser un entero >= ${min}.`);
}

export interface FrameStats { frame: number; yavg: number; uavg: number; vavg: number; ylow: number; yhigh: number }

/** Argumentos para obtener signalstats de `count` fotogramas desde `start` (salida por stdout). */
export function statsArgs(input: string, start: number, count: number): string[] {
  assertInt(start, "El fotograma inicial");
  assertInt(count, "El nº de fotogramas", 1);
  const vf = `trim=start_frame=${start}:end_frame=${start + count},setpts=PTS-STARTPTS,signalstats,metadata=mode=print:file=-`;
  return [...BASE, "-i", localPath(input), "-vf", vf, "-an", "-f", "null", "-"];
}

export function parseSignalstats(stdout: string): FrameStats[] {
  const out: FrameStats[] = [];
  let cur: Partial<FrameStats> | null = null;
  const flush = () => {
    if (cur && [cur.yavg, cur.uavg, cur.vavg, cur.ylow, cur.yhigh].every((v) => v !== undefined)) out.push(cur as FrameStats);
  };
  for (const line of stdout.split(/\r?\n/)) {
    const f = /^frame:(\d+)/.exec(line);
    if (f) { flush(); cur = { frame: Number(f[1]) }; continue; }
    const m = /^lavfi\.signalstats\.(YAVG|UAVG|VAVG|YLOW|YHIGH)=([0-9.]+)/.exec(line);
    if (m && cur) cur[m[1].toLowerCase() as "yavg" | "uavg" | "vavg" | "ylow" | "yhigh"] = Number(m[2]);
  }
  flush();
  return out;
}

export async function measureFrameStats(exec: Exec, input: string, start: number, count: number, ffmpeg = "ffmpeg"): Promise<FrameStats[]> {
  const r = await exec(ffmpeg, statsArgs(input, start, count));
  if (r.code !== 0) throw new Error(`ffmpeg falló al medir estadísticas de fotogramas: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  const s = parseSignalstats(r.stdout);
  if (s.length === 0) throw new Error("No se obtuvieron estadísticas: el rango de fotogramas está fuera del vídeo.");
  return s;
}

function pairGraph(aStart: number, bStart: number, count: number, filter: string): string {
  return `[0:v]trim=start_frame=${aStart}:end_frame=${aStart + count},setpts=PTS-STARTPTS[a];` +
    `[1:v]trim=start_frame=${bStart}:end_frame=${bStart + count},setpts=PTS-STARTPTS[b];[a][b]${filter}`;
}

/** Compara `count` fotogramas de A (desde aStart) con `count` de B (desde bStart), pareja a pareja. Puede ser el mismo archivo. */
export function pairArgs(kind: "ssim" | "psnr", a: string, aStart: number, b: string, bStart: number, count: number): string[] {
  assertInt(aStart, "El fotograma inicial de A");
  assertInt(bStart, "El fotograma inicial de B");
  assertInt(count, "El nº de parejas", 1);
  return [...BASE, "-i", localPath(a), "-i", localPath(b), "-lavfi", pairGraph(aStart, bStart, count, `${kind}=stats_file=-`), "-f", "null", "-"];
}

/** Valor "All" de cada línea `n:1 Y:.. All:0.91 (..)` de ssim. */
export function parseSsimStats(stdout: string): number[] {
  const out: number[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^n:\d+\b.*\bAll:([0-9.]+|nan)/.exec(line);
    if (m) out.push(Number(m[1]));
  }
  return out;
}

/** psnr_avg de cada línea de psnr; `inf` se limita a PSNR_MAX. */
export function parsePsnrStats(stdout: string): number[] {
  const out: number[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const m = /^n:\d+\b.*\bpsnr_avg:(inf|[0-9.]+)/.exec(line);
    if (m) out.push(m[1] === "inf" ? PSNR_MAX : Math.min(Number(m[1]), PSNR_MAX));
  }
  return out;
}

export interface PairSeries { ssim: number[]; psnr: number[]; lumaDiff: number[]; chromaDiff: number[] }

export async function measurePairs(exec: Exec, a: string, aStart: number, b: string, bStart: number, count: number, ffmpeg = "ffmpeg"): Promise<PairSeries> {
  const run = async (kind: "ssim" | "psnr") => {
    const r = await exec(ffmpeg, pairArgs(kind, a, aStart, b, bStart, count));
    if (r.code !== 0) throw new Error(`ffmpeg falló al medir ${kind}: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    return kind === "ssim" ? parseSsimStats(r.stdout) : parsePsnrStats(r.stdout);
  };
  const [ssim, psnr, sa, sb] = await Promise.all([run("ssim"), run("psnr"), measureFrameStats(exec, a, aStart, count, ffmpeg), measureFrameStats(exec, b, bStart, count, ffmpeg)]);
  const n = Math.min(ssim.length, psnr.length, sa.length, sb.length);
  if (n === 0) throw new Error("No se pudo medir la costura: los rangos de fotogramas están fuera de los vídeos.");
  const lumaDiff: number[] = [];
  const chromaDiff: number[] = [];
  for (let i = 0; i < n; i++) {
    lumaDiff.push(Math.abs(sa[i].yavg - sb[i].yavg));
    chromaDiff.push((Math.abs(sa[i].uavg - sb[i].uavg) + Math.abs(sa[i].vavg - sb[i].vavg)) / 2);
  }
  return { ssim: ssim.slice(0, n), psnr: psnr.slice(0, n), lumaDiff, chromaDiff };
}

const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / v.length;
export function median(v: number[]): number {
  const s = [...v].sort((x, y) => x - y);
  const h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}

export interface SeamSummary {
  pairs: number;
  ssimMean: number;
  ssimMin: number;
  psnrMean: number;
  psnrMin: number;
  /** Diferencia media de YAVG (0-255) entre las parejas. */
  lumaDiffMean: number;
  lumaDiffMax: number;
  chromaDiffMean: number;
}

export function summarizePairs(s: PairSeries): SeamSummary {
  return {
    pairs: s.ssim.length,
    ssimMean: mean(s.ssim), ssimMin: Math.min(...s.ssim),
    psnrMean: mean(s.psnr), psnrMin: Math.min(...s.psnr),
    lumaDiffMean: mean(s.lumaDiff), lumaDiffMax: Math.max(...s.lumaDiff),
    chromaDiffMean: mean(s.chromaDiff),
  };
}

/** (a) Fragmento A frente a fragmento B: los `count` últimos de A (desde `aStart`) contra los primeros de B (desde `bStart`). */
export async function measureFragmentSeam(
  exec: Exec,
  p: { fileA: string; aStart: number; fileB: string; bStart: number; count: number },
  ffmpeg = "ffmpeg",
): Promise<SeamSummary & { series: PairSeries }> {
  const series = await measurePairs(exec, p.fileA, p.aStart, p.fileB, p.bStart, p.count, ffmpeg);
  return { ...summarizePairs(series), series };
}

export interface JoinedSeamReport {
  /** Índice (base 0) del primer fotograma posterior a la costura en el vídeo unido. */
  seamFrame: number;
  windowPairs: number;
  /** Parejas adyacentes (i, i+1) de la ventana; `seamIndex` es la que cruza la costura. */
  series: PairSeries;
  seamIndex: number;
  seamSsim: number;
  seamLumaJump: number;
  /** Peor SSIM adyacente de la ventana y mayor salto de luminancia adyacente. */
  worstSsim: number;
  maxLumaJump: number;
  /** Mediana de la ventana: línea base del movimiento natural. */
  baselineSsim: number;
  baselineLumaJump: number;
}

/**
 * (b) Mide la costura en un vídeo ya unido: parejas adyacentes de fotogramas en [seamFrame-radius, seamFrame+radius].
 * Con fundido cruzado el salto se reparte en varios pares; con corte seco se concentra en uno: por eso se
 * informa del máximo de la ventana (maxLumaJump) y no solo del par exacto.
 */
export async function measureJoinedSeam(exec: Exec, file: string, seamFrame: number, radius = 6, ffmpeg = "ffmpeg"): Promise<JoinedSeamReport> {
  assertInt(seamFrame, "El fotograma de la costura", 1);
  assertInt(radius, "El radio de la ventana", 1);
  const first = Math.max(0, seamFrame - 1 - radius);
  const count = seamFrame - 1 - first + radius + 1;
  const series = await measurePairs(exec, file, first, file, first + 1, count, ffmpeg);
  const seamIndex = seamFrame - 1 - first;
  const seamOk = seamIndex < series.ssim.length;
  if (!seamOk) throw new Error("El fotograma de la costura está fuera del vídeo.");
  return {
    seamFrame,
    windowPairs: series.ssim.length,
    series,
    seamIndex,
    seamSsim: series.ssim[seamIndex],
    seamLumaJump: series.lumaDiff[seamIndex],
    worstSsim: Math.min(...series.ssim),
    maxLumaJump: Math.max(...series.lumaDiff),
    baselineSsim: median(series.ssim),
    baselineLumaJump: median(series.lumaDiff),
  };
}
