/*
 * Fase 13: animación programada con ffmpeg (SIN difusión, sin GPU).
 *
 * Qué hace: por escena, fondo de color o degradado vertical (geq), título con `drawtext`
 * animado (aparición + desplazamiento con expresiones de `t`) y subtítulos ASS quemados con `ass`;
 * pista de audio (tono de prueba, silencio o archivo); concatenación de escenas y comprobación con
 * ffprobe (verifyMotion). Los constructores devuelven arrays de argumentos (nunca shell).
 *
 * DECISIÓN fuentes: findFont busca con `fc-list` (inyectable) y, si falla, en rutas típicas
 * (Linux/macOS/Windows). Si NO hay ninguna fuente, se omite drawtext (exige fontfile) y el título se
 * dibuja como evento ASS animado (\move + \fad), porque libass puede usar la fuente por defecto de
 * fontconfig. El texto del título se pasa con `textfile` (no `text=`) Y `expansion=none`: textfile solo evita
 * los escapes de filtro; sin expansion=none ffmpeg interpretaría `%`, `%{...}` y `\` del texto.
 *
 * Integración: reutiliza video/ffmpeg.ts (Exec, probeVideo, extractFrameArgs...). `workDir` y las rutas
 * deben validarse contra directorios raíz permitidos ANTES de llamar a renderProject.
 * Falta verificar: Windows (rutas con `C:` y fuentes), render en resolución final 1080p (solo se probó
 * 540x960 en CPU), mezcla real de música, idiomas con escritura compleja.
 */
import { mkdir, writeFile, access } from "node:fs/promises";
import { join } from "node:path";
import type { Exec, ProbeInfo } from "../video/ffmpeg.ts";
import { probeVideo } from "../video/ffmpeg.ts";
import { layoutDialogues, projectDuration, validateMotionProject, FORMAT_RESOLUTIONS } from "./escenas.ts";
import type { MotionProject, MotionScene, Resolution } from "./escenas.ts";
import { buildAss, formatAssTime } from "./subtitulos.ts";
import type { AssAnimation, Cue } from "./subtitulos.ts";

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];

export const FONT_CANDIDATES = [
  "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
  "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf",
  "/usr/share/fonts/TTF/DejaVuSans-Bold.ttf",
  "/Library/Fonts/Arial Bold.ttf",
  "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
  "C:/Windows/Fonts/arialbd.ttf",
];

/** Busca una fuente: primero fc-list, luego rutas típicas. Devuelve null si no hay ninguna. */
export async function findFont(exec: Exec, exists: (p: string) => Promise<boolean> = defaultExists): Promise<string | null> {
  try {
    const r = await exec("fc-list", ["-f", "%{file}\n", ":style=Bold"]);
    if (r.code === 0) {
      // Se evitan fuentes monoespaciadas/símbolos: el título queda mal con ellas.
      const f = r.stdout.split("\n").map((l) => l.trim()).find((l) => /\.(ttf|otf)$/i.test(l) && !/mono|code|symbol|math|emoji|icon/i.test(l));
      if (f && (await exists(f))) return f;
    }
  } catch { /* fc-list no disponible: se prueban rutas típicas */ }
  for (const c of FONT_CANDIDATES) if (await exists(c)) return c;
  return null;
}

async function defaultExists(p: string): Promise<boolean> {
  try { await access(p); return true; } catch { return false; }
}

/**
 * Valor de opción de filtro entre comillas (verificado con ffmpeg 6.1): `\` -> `\\`, `:` -> `\:` y
 * `'` -> `'\\\''` (cerrar comilla, comilla escapada, reabrir). En win32 los separadores `\` se
 * normalizan a `/` antes (rutas tipo C:\Users\...); en POSIX `\` es un carácter válido y no se altera.
 */
export function quoteFilterValue(v: string, platform: string = process.platform): string {
  const n = platform === "win32" ? v.replace(/\\/g, "/") : v;
  return `'${n.replace(/\\/g, "\\\\").replace(/'/g, "'\\\\\\''").replace(/:/g, "\\:")}'`;
}

export function wrapTitle(text: string, maxChars: number): string {
  const out: string[] = [];
  let line = "";
  for (const w of text.trim().split(/\s+/).filter(Boolean)) {
    if (line && line.length + 1 + w.length > maxChars) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out.join("\n");
}

export type AudioChoice = { kind: "tono"; frequency?: number; volume?: number } | { kind: "silencio" } | { kind: "archivo"; path: string; volume?: number };

export interface SceneRenderOptions {
  size: Resolution;
  fps: number;
  /** null => sin drawtext (título como evento ASS). */
  fontFile: string | null;
  /** Un archivo de texto por línea del título (drawtext no centra varias líneas); solo si hay fuente. */
  titleFiles?: string[];
  assFile: string;
  audio: AudioChoice;
  /** Frecuencia por defecto del tono de la escena (para distinguirlas). */
  sceneIndex: number;
  output: string;
}

const hex = (c: string) => `0x${c.slice(1).toUpperCase()}`;

export function buildSceneArgs(scene: MotionScene, o: SceneRenderOptions): string[] {
  const { width: W, height: H } = o.size;
  const d = scene.durationSec;
  // Degradado vertical determinista con geq (la fuente `gradients` de ffmpeg 6.1 rota con el tiempo y usa semilla aleatoria).
  const ch = (i: number) => {
    const a = parseInt(scene.background.from.slice(1 + 2 * i, 3 + 2 * i), 16);
    const b = parseInt((scene.background.to ?? scene.background.from).slice(1 + 2 * i, 3 + 2 * i), 16);
    return `${a}+(${b}-${a})*Y/${H - 1}`;
  };
  const bg = scene.background.to
    ? `nullsrc=s=${W}x${H}:r=${o.fps}:d=${d},format=gbrp,geq=r='${ch(0)}':g='${ch(1)}':b='${ch(2)}'`
    : `color=c=${hex(scene.background.from)}:s=${W}x${H}:r=${o.fps}:d=${d}`;
  const args = [...BASE, "-f", "lavfi", "-i", bg];
  let vol = 0.2;
  if (o.audio.kind === "tono") {
    vol = o.audio.volume ?? 0.2;
    args.push("-f", "lavfi", "-i", `sine=frequency=${o.audio.frequency ?? 330 + 110 * o.sceneIndex}:sample_rate=44100:duration=${d}`);
  } else if (o.audio.kind === "silencio") {
    args.push("-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo:d=${d}`);
  } else {
    vol = o.audio.volume ?? 1;
    args.push("-t", String(d), "-i", o.audio.path);
  }
  const vf: string[] = [];
  if (o.fontFile && o.titleFiles) {
    const size = Math.round(Math.min(W, H) / 11);
    const slide = Math.round(H / 12);
    // Aparición en 0,5 s y desplazamiento desde abajo hacia su posición en 0,6 s; una línea por drawtext.
    o.titleFiles.forEach((tf, i) => {
      vf.push(
        `drawtext=fontfile=${quoteFilterValue(o.fontFile!)}:textfile=${quoteFilterValue(tf)}:expansion=none:fontsize=${size}:fontcolor=white:borderw=3:bordercolor=black:` +
        `x=(w-text_w)/2:y='h*0.2+${Math.round(size * 1.25 * i)}+${slide}*(1-min(t/0.6,1))':alpha='min(t/0.5,1)'`,
      );
    });
  }
  vf.push(`ass=filename=${quoteFilterValue(o.assFile)}`, "format=yuv420p");
  const filter = `[0:v]${vf.join(",")}[v];[1:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${vol}[a]`;
  return [...args, "-filter_complex", filter, "-map", "[v]", "-map", "[a]", "-t", String(d),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(o.fps), "-c:a", "aac", "-ar", "44100", "-ac", "2", o.output];
}

export function concatScenesArgs(paths: string[], output: string): string[] {
  if (paths.length === 0) throw new RangeError("No hay escenas que unir.");
  const inputs = paths.flatMap((p) => ["-i", p]);
  const labels = paths.map((_, i) => `[${i}:v][${i}:a]`).join("");
  return [...BASE, ...inputs, "-filter_complex", `${labels}concat=n=${paths.length}:v=1:a=1[v][a]`, "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", output];
}

/** Subtítulos de la escena (tiempos relativos a ella) y, sin fuente, el título como evento ASS. */
export function sceneAss(scene: MotionScene, o: { size: Resolution; withTitleEvent: boolean; animation: AssAnimation }): string {
  const cues: Cue[] = layoutDialogues(scene).map((d) => ({ startSec: d.startSec, endSec: d.startSec + d.durationSec, text: d.text }));
  const extra: string[] = [];
  if (o.withTitleEvent && scene.onScreenText.trim()) {
    const x = Math.round(o.size.width / 2);
    const y1 = Math.round(o.size.height * 0.2);
    const y0 = y1 + Math.round(o.size.height / 12);
    const fs = Math.round(Math.min(o.size.width, o.size.height) / 11);
    const text = wrapTitle(scene.onScreenText, 18).replace(/[{}\\]/g, "").split("\n").join("\\N");
    extra.push(`Dialogue: 1,${formatAssTime(0)},${formatAssTime(scene.durationSec)},Default,,0,0,0,,{\\an8\\fs${fs}\\fad(500,0)\\move(${x},${y0},${x},${y1},0,600)}${text}`);
  }
  return buildAss(cues, { width: o.size.width, height: o.size.height, animation: o.animation, extraEvents: extra });
}

export interface RenderInput {
  project: MotionProject;
  /** Directorio de trabajo (ya validado por el llamador). */
  workDir: string;
  exec: Exec;
  fontFile: string | null;
  audio?: AudioChoice;
  /** Usa la resolución de vista previa (por defecto true). */
  preview?: boolean;
  animation?: AssAnimation;
  ffmpeg?: string;
  ffprobe?: string;
}

export interface RenderResult {
  output: string;
  scenePaths: string[];
  usedDrawtext: boolean;
  info: ProbeInfo;
  problems: string[];
}

export async function renderProject(inp: RenderInput): Promise<RenderResult> {
  const p = inp.project;
  const bad = validateMotionProject(p);
  if (bad.length) throw new Error(`El proyecto no es válido: ${bad.join(" ")}`);
  const res = FORMAT_RESOLUTIONS[p.format];
  const size = inp.preview === false ? res.final : res.preview;
  const ffmpeg = inp.ffmpeg ?? "ffmpeg";
  await mkdir(inp.workDir, { recursive: true });
  const scenePaths: string[] = [];
  for (let i = 0; i < p.scenes.length; i++) {
    const scene = p.scenes[i];
    const base = join(inp.workDir, `escena-${String(i + 1).padStart(2, "0")}`);
    const withFont = inp.fontFile !== null && scene.onScreenText.trim().length > 0;
    const assFile = `${base}.ass`;
    await writeFile(assFile, sceneAss(scene, { size, withTitleEvent: inp.fontFile === null, animation: inp.animation ?? "karaoke" }), "utf8");
    let titleFiles: string[] | undefined;
    if (withFont) {
      titleFiles = [];
      for (const [k, line] of wrapTitle(scene.onScreenText, 18).split("\n").entries()) {
        const tf = `${base}.titulo${k + 1}.txt`;
        await writeFile(tf, line, "utf8");
        titleFiles.push(tf);
      }
    }
    const out = `${base}.mp4`;
    const args = buildSceneArgs(scene, { size, fps: p.fps, fontFile: withFont ? inp.fontFile : null, titleFiles, assFile, audio: inp.audio ?? { kind: "tono" }, sceneIndex: i, output: out });
    const r = await inp.exec(ffmpeg, args);
    if (r.code !== 0) throw new Error(`ffmpeg falló al renderizar la escena ${i + 1}: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    scenePaths.push(out);
  }
  const output = join(inp.workDir, "motion.mp4");
  const r = await inp.exec(ffmpeg, concatScenesArgs(scenePaths, output));
  if (r.code !== 0) throw new Error(`ffmpeg falló al unir las escenas: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  const info = await probeVideo(inp.exec, output, inp.ffprobe ?? "ffprobe");
  return { output, scenePaths, usedDrawtext: inp.fontFile !== null, info, problems: verifyMotion(p, size, info) };
}

/** Comprueba dimensiones, fps, duración (tolerancia de 2 fotogramas por escena) y audio. */
export function verifyMotion(project: MotionProject, size: Resolution, info: ProbeInfo): string[] {
  const problems: string[] = [];
  if (info.width !== size.width || info.height !== size.height) problems.push(`Dimensiones ${info.width}x${info.height}; se esperaban ${size.width}x${size.height}.`);
  if (Math.abs(info.fps - project.fps) > 0.01) problems.push(`FPS ${info.fps}; se esperaban ${project.fps}.`);
  const expected = projectDuration(project);
  const tol = (2 * project.scenes.length) / project.fps + 0.1;
  if (Math.abs(info.durationSec - expected) > tol) problems.push(`Duración ${info.durationSec.toFixed(2)} s; se esperaban ${expected.toFixed(2)} s.`);
  if (!info.hasAudio) problems.push("El vídeo no tiene pista de audio.");
  return problems;
}
