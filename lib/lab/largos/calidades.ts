/*
 * Fase 12: escalera de calidades, FPS y trabajo de ampliación posterior.
 *
 * Qué hace: define 360p..2160p (ancho par conservando aspecto), opciones de FPS (original/30/60,
 * marcando como interpolación lo que no existe en el original), la vista previa económica a 360p y
 * el trabajo separado "ampliar después desde la galería", que conserva siempre el original.
 *
 * Decisión: el nombre de la calidad se refiere al lado CORTO (en 9:16, 1080p = 1080x1920), así un
 * vídeo vertical no se "amplía" de forma engañosa. En horizontal coincide con la altura.
 * La ampliación aquí es reescalado clásico (lanczos); un reescalado con IA es otro trabajo (no cubierto).
 *
 * Integración: los argumentos usan arrays de ffmpeg (sin shell); rutas validadas por quien integre.
 * Falta verificar: calidad visual de la interpolación (minterpolate es lenta en CPU), tiempos reales.
 */
import { existsSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { localPath } from "../video/ffmpeg.ts";

export const QUALITY_LADDER = [360, 480, 720, 1080, 1440, 2160] as const;
export type QualityHeight = (typeof QUALITY_LADDER)[number];

export interface Size { width: number; height: number }

function even(n: number): number {
  const r = Math.round(n);
  return r % 2 === 0 ? r : r + 1;
}

/** Tamaño de salida para una calidad, conservando aspecto y con ancho/alto pares. */
export function sizeForQuality(source: Size, quality: number): Size {
  if (!(QUALITY_LADDER as readonly number[]).includes(quality)) throw new RangeError(`Calidad no admitida: ${quality}p.`);
  if (!(source.width > 0) || !(source.height > 0)) throw new RangeError("Las dimensiones de origen deben ser mayores que 0.");
  if (source.height >= source.width) return { width: even(quality), height: even((source.height * quality) / source.width) };
  return { width: even((source.width * quality) / source.height), height: even(quality) };
}

/** Calidades de la escalera disponibles hasta el máximo indicado (lado corto), de menor a mayor. */
export function qualitiesUpTo(maxQuality: number): QualityHeight[] {
  return QUALITY_LADDER.filter((q) => q <= maxQuality);
}

export type FpsChoice = "original" | 30 | 60;
export interface FpsPlan { fps: number; label: string; interpolated: boolean; decimated: boolean }

export function resolveFps(choice: FpsChoice, sourceFps: number): FpsPlan {
  if (!(sourceFps > 0)) throw new RangeError("Los fotogramas por segundo de origen deben ser mayores que 0.");
  if (choice === "original") return { fps: sourceFps, label: `${sourceFps} fps (original)`, interpolated: false, decimated: false };
  if (choice !== 30 && choice !== 60) throw new RangeError("FPS no admitido: use original, 30 o 60.");
  const interpolated = choice > sourceFps + 0.01;
  const decimated = choice < sourceFps - 0.01;
  const label = interpolated ? `${choice} fps (duplicación de fotogramas; la interpolación real requiere RIFE)` : decimated ? `${choice} fps (se descartan fotogramas)` : `${choice} fps`;
  return { fps: choice, label, interpolated, decimated };
}

export interface PreviewSettings { quality: 360; size: Size; fps: number; note: string }

/** Vista previa económica: 360p y como mucho 24 fps (o el original si es menor). */
export function previewSettings(source: Size, sourceFps: number): PreviewSettings {
  return {
    quality: 360,
    size: sizeForQuality(source, 360),
    fps: Math.min(24, sourceFps),
    note: "Vista previa económica a 360p; podrá ampliarse después desde la galería.",
  };
}

// -n: nunca sobrescribir (ni siquiera el original por un alias de ruta).
const BASE = ["-hide_banner", "-loglevel", "error", "-n"];

function canonical(p: string): string {
  const abs = resolve(p);
  try { return existsSync(abs) ? realpathSync(abs) : abs; } catch { return abs; }
}

export interface UpscaleJob {
  kind: "ampliar";
  sourcePath: string;
  outputPath: string;
  quality: QualityHeight;
  size: Size;
  fps: FpsPlan;
  /** El original nunca se modifica ni se sustituye. */
  keepsOriginal: true;
  args: string[];
}

export function planUpscaleJob(opts: { sourcePath: string; outputPath: string; source: Size; sourceFps: number; quality: number; fps?: FpsChoice }): UpscaleJob {
  if (canonical(opts.outputPath) === canonical(opts.sourcePath)) throw new Error("La ampliación debe guardarse en un archivo nuevo: el original se conserva.");
  const size = sizeForQuality(opts.source, opts.quality);
  if (size.width <= opts.source.width && size.height <= opts.source.height) {
    throw new Error(`${opts.quality}p no es mayor que el original (${opts.source.width}x${opts.source.height}); elija una calidad superior.`);
  }
  const fps = resolveFps(opts.fps ?? "original", opts.sourceFps);
  const filters = [`scale=${size.width}:${size.height}:flags=lanczos`];
  if (fps.interpolated || fps.decimated) filters.push(`fps=${fps.fps}`);
  // Nota: "fps" duplica fotogramas al subir; la interpolación real (minterpolate) es un paso aparte y lento.
  const args = [...BASE, "-i", localPath(opts.sourcePath), "-vf", filters.join(","), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-c:a", "copy", localPath(opts.outputPath)];
  return { kind: "ampliar", sourcePath: opts.sourcePath, outputPath: opts.outputPath, quality: opts.quality as QualityHeight, size, fps, keepsOriginal: true, args };
}
