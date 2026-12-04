/*
 * Fase 13: subtítulos SRT y ASS sincronizados con los tiempos de diálogo.
 *
 * Qué hace: formatea tiempos (SRT HH:MM:SS,mmm; ASS H:MM:SS.cc), escapa el texto y genera archivos
 * SRT y ASS. El ASS admite dos estilos animados simples: "fundido" (\fad) y "karaoke" (aparición
 * palabra a palabra con \k: la palabra pasa de transparente a visible en su momento).
 *
 * Integración: módulo puro; render.ts quema el ASS con el filtro `ass` de ffmpeg (libass).
 * Escape: SRT admite etiquetas tipo HTML, por eso < > & se escriben como entidades; una línea en blanco
 * terminaría el subtítulo, así que se eliminan. ASS: { } se escapan con \ (libass los trata como
 * literales), la barra invertida se separa del siguiente carácter con un espacio de anchura cero y los
 * saltos de línea pasan a \N.
 * Falta verificar: visualización en reproductores externos (solo se comprobó la quema con libass de ffmpeg 6.1).
 */
export interface Cue { startSec: number; endSec: number; text: string }

function assertCue(c: Cue): void {
  if (!Number.isFinite(c.startSec) || !Number.isFinite(c.endSec) || c.startSec < 0 || c.endSec <= c.startSec) {
    throw new RangeError(`Subtítulo con tiempos inválidos (${c.startSec} - ${c.endSec}).`);
  }
}

const pad = (n: number, w: number) => String(n).padStart(w, "0");

export function formatSrtTime(sec: number): string {
  const ms = Math.round(sec * 1000);
  return `${pad(Math.floor(ms / 3600000), 2)}:${pad(Math.floor(ms / 60000) % 60, 2)}:${pad(Math.floor(ms / 1000) % 60, 2)},${pad(ms % 1000, 3)}`;
}

export function formatAssTime(sec: number): string {
  const cs = Math.round(sec * 100);
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60, 2)}:${pad(Math.floor(cs / 100) % 60, 2)}.${pad(cs % 100, 2)}`;
}

export function escapeSrt(text: string): string {
  return text
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l.length > 0).join("\n");
}

export function escapeAss(text: string): string {
  return text
    .replace(/\\/g, "\\\u200b")
    .replace(/\{/g, "\\{").replace(/\}/g, "\\}")
    .split(/\r\n|\r|\n/).map((l) => l.trim()).filter((l) => l.length > 0).join("\\N");
}

export function buildSrt(cues: Cue[]): string {
  return cues.map((c, i) => {
    assertCue(c);
    return `${i + 1}\n${formatSrtTime(c.startSec)} --> ${formatSrtTime(c.endSec)}\n${escapeSrt(c.text)}\n`;
  }).join("\n");
}

export type AssAnimation = "ninguna" | "fundido" | "karaoke";

export interface AssOptions {
  width: number;
  height: number;
  animation?: AssAnimation;
  fontName?: string;
  fontSize?: number;
  /** Eventos extra (p. ej. título animado cuando no hay fuente para drawtext). */
  extraEvents?: string[];
}

/** Centisegundos por palabra repartidos por longitud; la suma es exactamente la duración (en cs). */
export function karaokeDurations(words: string[], durationSec: number): number[] {
  const total = Math.max(words.length, Math.round(durationSec * 100));
  const weights = words.map((w) => Math.max(1, w.length));
  const wsum = weights.reduce((a, b) => a + b, 0);
  const out = weights.map((w) => Math.max(1, Math.floor((w / wsum) * total)));
  out[out.length - 1] += total - out.reduce((a, b) => a + b, 0);
  if (out[out.length - 1] < 1) out[out.length - 1] = 1;
  return out;
}

export function assHeader(o: AssOptions): string {
  const size = o.fontSize ?? Math.round(Math.min(o.width, o.height) / 14);
  const font = o.fontName ?? "Arial";
  // Colores ASS: &HAABBGGRR. Secundario transparente => la palabra "aparece" cuando llega su \k.
  return [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${o.width}`,
    `PlayResY: ${o.height}`,
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${font},${size},&H00FFFFFF,&HFF000000,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(2, Math.round(size / 14))},1,2,${Math.round(o.width * 0.06)},${Math.round(o.width * 0.06)},${Math.round(o.height * 0.08)},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ].join("\n");
}

export function buildAss(cues: Cue[], o: AssOptions): string {
  const anim = o.animation ?? "fundido";
  const lines = cues.map((c) => {
    assertCue(c);
    let text: string;
    if (anim === "karaoke") {
      const words = c.text.split(/\s+/).filter(Boolean);
      const cs = karaokeDurations(words, c.endSec - c.startSec);
      text = words.map((w, i) => `{\\k${cs[i]}}${escapeAss(w)}`).join(" ");
    } else if (anim === "fundido") {
      text = `{\\fad(200,200)}${escapeAss(c.text)}`;
    } else {
      text = escapeAss(c.text);
    }
    return `Dialogue: 0,${formatAssTime(c.startSec)},${formatAssTime(c.endSec)},Default,,0,0,0,,${text}`;
  });
  return [assHeader(o), ...(o.extraEvents ?? []), ...lines].join("\n") + "\n";
}
