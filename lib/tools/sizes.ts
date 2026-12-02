// Tamaños y duraciones válidos para cada modelo. Funciones puras.

export const FORMATS = ["16:9", "9:16", "1:1", "4:5", "original"] as const;
export type Format = (typeof FORMATS)[number];
export const QUALITIES = ["draft", "standard", "high"] as const;
export type Quality = (typeof QUALITIES)[number];
export type Size = { width: number; height: number };

const RATIOS: Record<Exclude<Format, "original">, number> = { "16:9": 16 / 9, "9:16": 9 / 16, "1:1": 1, "4:5": 4 / 5 };

/** Proporción pedida (o la del archivo de entrada con «original»; sin archivo, 16:9). */
export function ratioOf(format: Format, original?: Size | null): number {
  if (format !== "original") return RATIOS[format];
  return original && original.width > 0 && original.height > 0 ? original.width / original.height : RATIOS["16:9"];
}

/** Ancho y alto múltiplos de `step` con unos `megapixels` aproximados y la proporción dada. */
export function sizeFor(ratio: number, megapixels: number, step: number): Size {
  const pixels = megapixels * 1_000_000;
  const round = (value: number) => Math.max(step, Math.round(value / step) * step);
  return { width: round(Math.sqrt(pixels * ratio)), height: round(Math.sqrt(pixels / ratio)) };
}

/** Fotogramas de Wan: rejilla 4n+1 (la VAE comprime 4 fotogramas en uno). */
export function wanFrames(seconds: number, fps: number): number {
  return 4 * Math.max(1, Math.round((seconds * fps) / 4)) + 1;
}

/** Tramos de SCAIL-2: el primero de 81 fotogramas y cada extensión añade 76 (81 con 5 de solape). */
export const SCAIL_CHUNK = 81;
export const SCAIL_OVERLAP = 5;
export function scailSegments(frames: number): number {
  if (frames <= SCAIL_CHUNK) return 1;
  return 1 + Math.ceil((frames - SCAIL_CHUNK) / (SCAIL_CHUNK - SCAIL_OVERLAP));
}
/** Primer fotograma (del vídeo recortado) de cada tramo de SCAIL-2. */
export const scailSegmentStart = (segment: number) => (segment - 1) * (SCAIL_CHUNK - SCAIL_OVERLAP);
