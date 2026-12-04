/*
 * Constructores de argumentos de ffmpeg/ffprobe (siempre arrays, nunca cadenas de shell)
 * y verificación de uniones. Ejecutor inyectable.
 *
 * Integración: reutilizar el ejecutor/binarios que ya resuelva Nexusjutsu (ruta de ffmpeg
 * en Electron); aquí `nodeExec` solo es un ejecutor por defecto con node:child_process.
 * Las rutas deben validarse contra directorios raíz permitidos ANTES de llamar a estas funciones.
 * Falta verificar: Windows (rutas con espacios, binarios empaquetados), códecs de audio distintos de AAC.
 */
import { execFile } from "node:child_process";

export interface ExecResult { stdout: string; stderr: string; code: number }
export type Exec = (cmd: string, args: string[]) => Promise<ExecResult>;

export const nodeExec: Exec = (cmd, args) =>
  new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? ((err as { code: number }).code) : 1) : 0;
      resolve({ stdout: String(stdout), stderr: String(stderr), code });
    });
  });

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const VIDEO_ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p"];

/**
 * Fuerza a ffmpeg/ffprobe a tratar la ruta como archivo local (prefijo `file:`), de modo que
 * una ruta como `concat:...`, `http:...` o `subfile,...` no active otro protocolo.
 */
export function localPath(p: string): string {
  if (typeof p !== "string" || p === "") throw new RangeError("Falta una ruta de archivo.");
  return `file:${p}`;
}

function assertInt(n: number, name: string, min = 0): void {
  if (!Number.isInteger(n) || n < min) throw new RangeError(`${name} debe ser un entero >= ${min}.`);
}

/** Extrae el audio original sin recodificar (el contenedor de salida debe admitir el códec, p. ej. .mka). */
export function extractAudioArgs(input: string, output: string): string[] {
  return [...BASE, "-i", localPath(input), "-vn", "-c:a", "copy", localPath(output)];
}

/** Corta un segmento exacto por fotogramas (recodifica vídeo; sin audio). */
export function cutSegmentArgs(input: string, output: string, startFrame: number, frameCount: number): string[] {
  assertInt(startFrame, "El fotograma inicial");
  assertInt(frameCount, "El nº de fotogramas", 1);
  const vf = `trim=start_frame=${startFrame}:end_frame=${startFrame + frameCount},setpts=PTS-STARTPTS`;
  return [...BASE, "-i", localPath(input), "-vf", vf, "-an", ...VIDEO_ENC, localPath(output)];
}

/** Extrae un fotograma concreto (índice base 0) como imagen, p. ej. el último de un segmento. */
export function extractFrameArgs(input: string, output: string, frameIndex: number): string[] {
  assertInt(frameIndex, "El índice de fotograma");
  return [...BASE, "-i", localPath(input), "-vf", `select=eq(n\\,${frameIndex})`, "-frames:v", "1", "-fps_mode", "passthrough", localPath(output)];
}

export interface JoinPart {
  path: string;
  overlapFrames: number;
  /**
   * Fotogramas útiles del fragmento contando desde su inicio (incluye el solapamiento), es decir
   * `usefulFrames` del plan. Si el modelo devolvió más (4k+1), la cola se recorta. Opcional: sin él no se recorta.
   */
  usefulFrames?: number;
}

/** Une segmentos descartando los `overlapFrames` iniciales y la cola sobrante de cada uno (filtros trim + concat). */
export function joinSegmentsArgs(parts: JoinPart[], output: string): string[] {
  if (parts.length === 0) throw new RangeError("No hay segmentos que unir.");
  const args = [...BASE];
  for (const p of parts) {
    assertInt(p.overlapFrames, "El solapamiento");
    if (p.usefulFrames !== undefined) {
      assertInt(p.usefulFrames, "Los fotogramas útiles", 1);
      if (p.usefulFrames <= p.overlapFrames) throw new RangeError("Los fotogramas útiles deben superar al solapamiento.");
    }
    args.push("-i", localPath(p.path));
  }
  const labels: string[] = [];
  const chains = parts.map((p, i) => {
    labels.push(`[v${i}]`);
    const trim = p.overlapFrames > 0 || p.usefulFrames !== undefined
      ? `trim=start_frame=${p.overlapFrames}${p.usefulFrames !== undefined ? `:end_frame=${p.usefulFrames}` : ""},`
      : "";
    return `[${i}:v]${trim}setpts=PTS-STARTPTS[v${i}]`;
  });
  const filter = `${chains.join(";")};${labels.join("")}concat=n=${parts.length}:v=1:a=0[out]`;
  return [...args, "-filter_complex", filter, "-map", "[out]", ...VIDEO_ENC, localPath(output)];
}

/** Vuelve a poner el audio original sobre el vídeo unido (vídeo copiado, audio copiado). */
export function muxAudioArgs(video: string, audio: string, output: string): string[] {
  return [...BASE, "-i", localPath(video), "-i", localPath(audio), "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", "-shortest", localPath(output)];
}

export function probeArgs(input: string): string[] {
  return ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", localPath(input)];
}

export interface ProbeInfo {
  durationSec: number;
  fps: number;
  frames: number;
  width: number;
  height: number;
  hasAudio: boolean;
}

function parseRate(r: unknown): number {
  if (typeof r !== "string") return 0;
  const [a, b] = r.split("/").map(Number);
  if (!Number.isFinite(a)) return 0;
  return b ? a / b : a;
}

export function parseProbe(json: string): ProbeInfo {
  let data: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> };
  try { data = JSON.parse(json); } catch { throw new Error("La salida de ffprobe no es JSON válido."); }
  const streams = data.streams ?? [];
  const v = streams.find((s) => s.codec_type === "video");
  if (!v) throw new Error("El archivo no contiene pista de vídeo.");
  const fps = parseRate(v.avg_frame_rate) || parseRate(v.r_frame_rate);
  const dur = Number(data.format?.duration ?? v.duration);
  if (!Number.isFinite(dur) || dur <= 0 || fps <= 0) throw new Error("No se pudo leer duración o fps del vídeo.");
  const nb = Number(v.nb_frames);
  return {
    durationSec: dur,
    fps,
    frames: Number.isFinite(nb) && nb > 0 ? nb : Math.round(dur * fps),
    width: Number(v.width),
    height: Number(v.height),
    hasAudio: streams.some((s) => s.codec_type === "audio"),
  };
}

export async function probeVideo(exec: Exec, input: string, ffprobe = "ffprobe"): Promise<ProbeInfo> {
  const r = await exec(ffprobe, probeArgs(input));
  if (r.code !== 0) throw new Error(`ffprobe falló: ${r.stderr.trim() || "sin detalle"}`);
  return parseProbe(r.stdout);
}

export interface JoinVerification { ok: boolean; problems: string[] }

/** Comprueba duración (tolerancia de 1 fotograma), fps y audio frente al original. */
export function verifyJoin(original: ProbeInfo, result: ProbeInfo): JoinVerification {
  const problems: string[] = [];
  const tol = 1 / original.fps;
  if (Math.abs(original.durationSec - result.durationSec) > tol + 1e-6) {
    problems.push(`Duración distinta: original ${original.durationSec.toFixed(3)} s, resultado ${result.durationSec.toFixed(3)} s (tolerancia 1 fotograma = ${tol.toFixed(3)} s).`);
  }
  if (Math.abs(original.fps - result.fps) > 0.01) problems.push(`Fotogramas por segundo distintos: ${original.fps} frente a ${result.fps}.`);
  if (original.hasAudio && !result.hasAudio) problems.push("Falta la pista de audio original.");
  if (!original.hasAudio && result.hasAudio) problems.push("El resultado tiene audio y el original no.");
  if (original.width !== result.width || original.height !== result.height) {
    problems.push(`Resolución distinta: ${original.width}x${original.height} frente a ${result.width}x${result.height}.`);
  }
  return { ok: problems.length === 0, problems };
}
