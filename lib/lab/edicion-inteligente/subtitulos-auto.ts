/*
 * Edición inteligente: subtítulos automáticos.
 *
 * Qué hace: la transcripción automática requiere Whisper local, que NO está disponible: sin segmentos de texto
 * devuelve el estado «bloqueado: requiere Whisper local» (no inventa texto). Si el usuario aporta segmentos ya
 * transcritos, reutiliza lib/lab/motion/subtitulos.ts (buildSrt/buildAss) para generar SRT/ASS y, opcionalmente,
 * los quema en el vídeo con ffmpeg (filtro `ass`, libass).
 *
 * Integración: motion/subtitulos.ts (formato), validacion.ts. Cuando exista un motor Whisper, bastará con que
 * produzca `segmentos` y llamar a esta misma función.
 * Sin verificar: aspecto del subtítulo en reproductores externos; rutas con caracteres especiales para el filtro
 * (se rechazan los que no sean letras, números, espacios y . _ - /).
 */
import { writeFile } from "node:fs/promises";
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { buildAss, buildSrt } from "../motion/subtitulos.ts";
import type { Cue } from "../motion/subtitulos.ts";
import { BASE_FF, CODEC_AUDIO, CODEC_VIDEO, correr, resolverRuta, resolverSalida, sondaVideo, tiempo } from "./validacion.ts";
import type { Raices } from "./validacion.ts";

export const ESTADO_WHISPER = "bloqueado: requiere Whisper local" as const;

export interface SegmentoTexto { inicio: number; fin: number; texto: string }
export type ResultadoSubtitulos =
  | { estado: typeof ESTADO_WHISPER; mensaje: string }
  | { estado: "generado"; srt: string; ass: string | null; archivoSrt: string | null; archivoAss: string | null; videoConSubtitulos: string | null };

export function validarSegmentos(segmentos: unknown, duracion?: number): Cue[] {
  if (!Array.isArray(segmentos) || segmentos.length === 0) throw new RangeError("Indica al menos un segmento de texto.");
  if (segmentos.length > 5000) throw new RangeError("Demasiados segmentos (máximo 5000).");
  let prev = 0;
  return segmentos.map((s, i) => {
    if (typeof s !== "object" || s === null) throw new RangeError(`El segmento ${i + 1} no es válido.`);
    const ini = tiempo((s as SegmentoTexto).inicio, `El inicio del segmento ${i + 1}`, 0);
    const fin = tiempo((s as SegmentoTexto).fin, `El final del segmento ${i + 1}`, 0);
    const texto = typeof (s as SegmentoTexto).texto === "string" ? (s as SegmentoTexto).texto.trim() : "";
    if (!texto) throw new RangeError(`El segmento ${i + 1} no tiene texto.`);
    if (texto.length > 500) throw new RangeError(`El segmento ${i + 1} es demasiado largo (máximo 500 caracteres).`);
    if (fin <= ini) throw new RangeError(`El segmento ${i + 1} termina antes de empezar.`);
    if (ini < prev - 1e-6) throw new RangeError(`El segmento ${i + 1} está desordenado.`);
    if (duracion !== undefined && ini >= duracion) throw new RangeError(`El segmento ${i + 1} queda fuera del vídeo (dura ${duracion.toFixed(2)} s).`);
    prev = ini;
    return { startSec: ini, endSec: duracion !== undefined ? Math.min(fin, duracion) : fin, text: texto };
  });
}

export interface OpcionesSubtitulos {
  /** Segmentos ya transcritos (por el usuario o por un Whisper futuro). Sin ellos: bloqueado. */
  segmentos?: SegmentoTexto[];
  /** Si se indica, se escriben `<base>.srt` y `<base>.ass` (base sin extensión, dentro de la raíz). */
  baseSalida?: string;
  /** Si se indica, se quema el ASS en este .mp4. Requiere `entrada` y `baseSalida`. */
  videoSalida?: string;
  entrada?: string;
  animacion?: "ninguna" | "fundido" | "karaoke";
}

export async function subtitulosAutomaticos(exec: Exec, raiz: Raices, o: OpcionesSubtitulos = {}, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<ResultadoSubtitulos> {
  if (!o.segmentos || o.segmentos.length === 0) {
    return { estado: ESTADO_WHISPER, mensaje: "La transcripción automática necesita Whisper en local y no está disponible. Aporta los segmentos de texto ya transcritos para generar SRT/ASS." };
  }
  let ancho = 1920, alto = 1080, duracion: number | undefined;
  let ruta: string | null = null;
  if (o.entrada !== undefined) {
    ruta = await resolverRuta(raiz, o.entrada, "El vídeo de entrada");
    const info = await sondaVideo(exec, ruta, ffprobe);
    ancho = info.width; alto = info.height; duracion = info.durationSec;
  }
  const cues = validarSegmentos(o.segmentos, duracion);
  const srt = buildSrt(cues);
  const ass = buildAss(cues, { width: ancho, height: alto, animation: o.animacion ?? "ninguna" });
  let archivoSrt: string | null = null, archivoAss: string | null = null, quemado: string | null = null;
  if (o.baseSalida !== undefined) {
    archivoSrt = await resolverSalida(raiz, `${o.baseSalida}.srt`, ruta ? [ruta] : [], [".srt"]);
    archivoAss = await resolverSalida(raiz, `${o.baseSalida}.ass`, ruta ? [ruta] : [], [".ass"]);
    await writeFile(archivoSrt, srt); await writeFile(archivoAss, ass);
  }
  if (o.videoSalida !== undefined) {
    if (!ruta || !archivoAss) throw new Error("Para quemar subtítulos indica el vídeo de entrada y una base de salida para el archivo ASS.");
    if (!/^[\p{L}\p{N} ._\-/]+$/u.test(archivoAss) || archivoAss.includes("..")) throw new Error("La ruta del archivo de subtítulos contiene caracteres que no se admiten para quemarlos; usa una carpeta con nombre sencillo.");
    quemado = await resolverSalida(raiz, o.videoSalida, [ruta], [".mp4"], "El vídeo de salida");
    const info = await sondaVideo(exec, ruta, ffprobe);
    await correr(exec, ffmpeg, [...BASE_FF, "-i", localPath(ruta), "-map", "0:v:0", ...(info.hasAudio ? ["-map", "0:a:0", ...CODEC_AUDIO] : ["-an"]), "-vf", `ass='${archivoAss}'`, ...CODEC_VIDEO, "-movflags", "+faststart", localPath(quemado)], "quemar los subtítulos");
  }
  return { estado: "generado", srt, ass, archivoSrt, archivoAss, videoConSubtitulos: quemado };
}
