// Adaptador REAL de ffmpeg para la canalización (lib/lab/motores/canalizacion.ts).
// Qué hace: por cada paso, una «acción» construye los argumentos de ffmpeg (siempre arrays, con los constructores de
// lib/lab/video/ffmpeg.ts: prefijo file:, sin shell) y las rutas de salida; el adaptador los ejecuta con el binario real,
// comprueba que cada salida esté dentro de la carpeta del trabajo y no esté vacía, y devuelve las rutas por artefacto.
// Cancelación: la señal mata el proceso de ffmpeg (execFile con signal). Sin binario ffmpeg -> ErrorBloqueado (no se simula).
// Depende de: ../canalizacion.ts, ../../video/ffmpeg.ts (extractAudio/muxAudio/joinSegments). Sin verificar: Windows, GPU
// (solo códecs de CPU como los de ffmpeg.ts).
import { execFile } from "node:child_process";
import { mkdir, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { ErrorBloqueado } from "../canalizacion.ts";
import type { EjecutorMotor, PasoPlanificado } from "../canalizacion.ts";
import { joinSegmentsArgs, localPath, muxAudioArgs, type ExecResult, type JoinPart } from "../../video/ffmpeg.ts";
import { dentroDe } from "./comun.ts";

export type ExecConSenal = (cmd: string, args: string[], senal?: AbortSignal) => Promise<ExecResult & { noEncontrado?: boolean; abortado?: boolean }>;

export const execFfmpegReal: ExecConSenal = (cmd, args, senal) =>
  new Promise((resolver) => {
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, ...(senal ? { signal: senal } : {}) }, (err, stdout, stderr) => {
      if (!err) return resolver({ stdout: String(stdout), stderr: String(stderr), code: 0 });
      const e = err as NodeJS.ErrnoException & { name: string };
      if (e.code === "ENOENT") return resolver({ stdout: "", stderr: e.message, code: 127, noEncontrado: true });
      if (e.name === "AbortError" || e.code === "ABORT_ERR") return resolver({ stdout: "", stderr: "abortado", code: -1, abortado: true });
      resolver({ stdout: String(stdout), stderr: String(stderr), code: typeof e.code === "number" ? e.code : 1 });
    });
  });

export type AccionFfmpeg = { args: string[]; /** artefacto lógico -> ruta de salida (dentro de `dir`). */ salidas: Record<string, string> };
export type ConstructorAccion = (paso: PasoPlanificado, artefactos: Readonly<Record<string, string>>) => AccionFfmpeg;

export type OpcionesFfmpeg = {
  /** Carpeta del trabajo: toda salida debe quedar dentro. */
  dir: string;
  /** Acción por id de paso. Un paso sin acción se bloquea (no se inventa qué hacer). */
  acciones: Record<string, ConstructorAccion>;
  exec?: ExecConSenal;
  binario?: string;
};

export function crearEjecutorFfmpeg(o: OpcionesFfmpeg): EjecutorMotor {
  const exec = o.exec ?? execFfmpegReal;
  const binario = o.binario ?? "ffmpeg";
  return {
    async cargar() { /* ffmpeg no es pesado: no se carga nada */ },
    async descargar() { /* nada que liberar */ },
    async ejecutar(paso, senal, artefactos) {
      const id = paso.paso.id;
      const construir = o.acciones[id];
      if (!construir) throw new ErrorBloqueado(`ffmpeg: no hay acción definida para el paso «${id}».`);
      if (senal?.aborted) throw new Error("Ejecución cancelada.");
      const accion = construir(paso, artefactos);
      const salidas: Record<string, string> = {};
      for (const [artefacto, ruta] of Object.entries(accion.salidas)) salidas[artefacto] = dentroDe(o.dir, ruta);
      for (const ruta of Object.values(salidas)) await mkdir(dirname(ruta), { recursive: true });
      const r = await exec(binario, accion.args, senal);
      if (r.noEncontrado) throw new ErrorBloqueado("falta el programa ffmpeg (no está en el PATH).");
      if (senal?.aborted || r.abortado) throw new Error("Ejecución cancelada.");
      if (r.code !== 0) throw new Error(`ffmpeg falló en el paso «${id}»: ${r.stderr.trim().split("\n").slice(-2).join(" ") || "sin detalle"}`);
      for (const [artefacto, ruta] of Object.entries(salidas)) {
        const st = await stat(ruta).catch(() => null);
        if (!st || !st.isFile() || st.size === 0) throw new Error(`ffmpeg terminó pero no produjo el artefacto «${artefacto}» (archivo ausente o vacío).`);
      }
      return salidas;
    },
  };
}

// ---- Constructores de acciones habituales (sobre lib/lab/video/ffmpeg.ts) ----
const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const entradaDe = (artefactos: Readonly<Record<string, string>>, id: string): string => {
  const v = artefactos[id];
  if (typeof v !== "string") throw new Error(`Falta el artefacto de entrada «${id}».`);
  return v;
};

/** Extrae el audio como WAV PCM 16 bit. */
export function extraerAudioWav(p: { entrada: string; salida: string; ruta: string }): ConstructorAccion {
  return (_paso, a) => ({ args: [...BASE, "-i", localPath(entradaDe(a, p.entrada)), "-vn", "-c:a", "pcm_s16le", localPath(p.ruta)], salidas: { [p.salida]: p.ruta } });
}
/** Pone un audio sobre un vídeo (copia de vídeo; el audio se pasa a AAC porque el contenedor es MP4). */
export function mezclarAudio(p: { video: string; audio: string; salida: string; ruta: string }): ConstructorAccion {
  return (_paso, a) => {
    const args = muxAudioArgs(entradaDe(a, p.video), entradaDe(a, p.audio), p.ruta);
    // muxAudioArgs copia el audio tal cual; un WAV no cabe en MP4 con -c copy, así que se recodifica solo el audio.
    const i = args.indexOf("copy");
    const conAac = [...args.slice(0, i - 1), "-c:v", "copy", "-c:a", "aac", ...args.slice(i + 1)]; // reemplaza «-c copy»
    return { args: conAac, salidas: { [p.salida]: p.ruta } };
  };
}
/** Une segmentos de vídeo (descarta solapamientos según `partes`). */
export function unirSegmentos(p: { entradas: { id: string; overlapFrames?: number; usefulFrames?: number }[]; salida: string; ruta: string }): ConstructorAccion {
  return (_paso, a) => {
    const partes: JoinPart[] = p.entradas.map((e) => ({ path: entradaDe(a, e.id), overlapFrames: e.overlapFrames ?? 0, ...(e.usefulFrames !== undefined ? { usefulFrames: e.usefulFrames } : {}) }));
    return { args: joinSegmentsArgs(partes, p.ruta), salidas: { [p.salida]: p.ruta } };
  };
}
