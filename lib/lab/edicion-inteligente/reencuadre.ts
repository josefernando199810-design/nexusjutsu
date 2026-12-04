/*
 * Edición inteligente: reencuadre vertical 9:16 (ffmpeg REAL).
 *
 * Qué hace: recorta el vídeo a 9:16 y lo escala (1080x1920 por defecto, o proporcional con `ancho`). El recorte es
 * centrado o sigue un punto de interés MANUAL por tramo (x normalizado 0..1 = posición horizontal del centro del
 * recorte dentro del margen disponible). El seguimiento AUTOMÁTICO de personajes necesita un detector que no está
 * disponible: se devuelve «pendiente de modelo de seguimiento» y solo se aceptan puntos dados por el usuario.
 *
 * Integración: validacion.ts; en la app lo invoca la operación «Reencuadre vertical» del ejecutor editar-video.
 * Sin verificar: calidad visual del recorte con contenido real; vídeos con rotación en metadatos.
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { BASE_FF, CODEC_AUDIO, CODEC_VIDEO, correr, resolverRuta, resolverSalida, sondaVideo, tiempo } from "./validacion.ts";
import type { Raices } from "./validacion.ts";

export const ESTADO_SEGUIMIENTO = "pendiente de modelo de seguimiento" as const;

export interface PuntoInteres { inicio: number; fin: number; /** Posición horizontal 0 (izquierda) – 1 (derecha). */ x: number }
export interface OpcionesReencuadre {
  /** Ancho de salida (par, 2–4320). Alto = ancho·16/9 redondeado a par. Por defecto 1080 → 1080x1920. */
  ancho?: number;
  /** Puntos de interés manuales por tramo. Fuera de ellos el recorte va centrado (x = 0,5). */
  puntos?: PuntoInteres[];
  /** Si es true se pide seguimiento automático: no disponible, se avisa y se usan los puntos manuales. */
  seguimientoAutomatico?: boolean;
}

export function dimensionesSalida(ancho = 1080): { ancho: number; alto: number } {
  const a = Math.round(tiempo(ancho, "El ancho de salida", 2, 4320) / 2) * 2;
  return { ancho: a, alto: Math.round((a * 16) / 9 / 2) * 2 };
}

/** Tamaño del recorte 9:16 dentro de un fotograma iw×ih (pares). */
export function tamanoRecorte(iw: number, ih: number): { w: number; h: number } {
  if (!(iw >= 2 && ih >= 2)) throw new RangeError("Las dimensiones del vídeo no son válidas.");
  if (iw / ih > 9 / 16) return { w: Math.max(2, Math.floor((ih * 9) / 16 / 2) * 2), h: Math.floor(ih / 2) * 2 };
  return { w: Math.floor(iw / 2) * 2, h: Math.max(2, Math.floor((iw * 16) / 9 / 2) * 2) };
}

export function validarPuntos(puntos: unknown, duracion: number): PuntoInteres[] {
  if (puntos === undefined) return [];
  if (!Array.isArray(puntos) || puntos.length > 200) throw new RangeError("Los puntos de interés deben ser una lista de como máximo 200.");
  const out: PuntoInteres[] = [];
  puntos.forEach((p, i) => {
    if (typeof p !== "object" || p === null) throw new RangeError(`El punto ${i + 1} no es válido.`);
    const ini = tiempo((p as PuntoInteres).inicio, `El inicio del punto ${i + 1}`, 0);
    const fin = tiempo((p as PuntoInteres).fin, `El final del punto ${i + 1}`, 0);
    const x = tiempo((p as PuntoInteres).x, `La posición x del punto ${i + 1}`, 0, 1);
    if (fin <= ini) throw new RangeError(`El punto ${i + 1} termina antes de empezar.`);
    if (ini >= duracion) throw new RangeError(`El punto ${i + 1} queda fuera del vídeo (dura ${duracion.toFixed(2)} s).`);
    if (out[i - 1] && ini < out[i - 1].fin - 1e-6) throw new RangeError(`El punto ${i + 1} está desordenado o se solapa con el anterior.`);
    out.push({ inicio: ini, fin: Math.min(fin, duracion), x });
  });
  return out;
}

export function reframeArgs(entrada: string, salida: string, iw: number, ih: number, hasAudio: boolean, ancho: number, alto: number, puntos: PuntoInteres[]): string[] {
  const { w, h } = tamanoRecorte(iw, ih);
  const margenX = iw - w, margenY = ih - h;
  let expr = String(Math.round(margenX / 2));
  for (const p of [...puntos].reverse()) expr = `if(between(t,${p.inicio.toFixed(3)},${p.fin.toFixed(3)}),${Math.round(p.x * margenX)},${expr})`;
  // recorta (x variable en el tiempo), escala al tamaño final y fija la proporción de píxel
  const vf = `crop=w=${w}:h=${h}:x='${expr}':y=${Math.round(margenY / 2)},scale=${ancho}:${alto}:flags=lanczos,setsar=1`;
  return [...BASE_FF, "-i", localPath(entrada), "-map", "0:v:0", ...(hasAudio ? ["-map", "0:a:0", ...CODEC_AUDIO] : ["-an"]), "-vf", vf, ...CODEC_VIDEO, "-movflags", "+faststart", localPath(salida)];
}

export interface ResultadoReencuadre {
  salida: string; ancho: number; alto: number;
  seguimiento: { estado: typeof ESTADO_SEGUIMIENTO | "manual" | "centrado"; mensaje: string };
}

export async function reencuadreVertical(exec: Exec, raiz: Raices, entrada: string, salida: string, o: OpcionesReencuadre = {}, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<ResultadoReencuadre> {
  const dim = dimensionesSalida(o.ancho ?? 1080);
  const ruta = await resolverRuta(raiz, entrada, "El vídeo de entrada");
  const out = await resolverSalida(raiz, salida, [ruta], [".mp4"]);
  const info = await sondaVideo(exec, ruta, ffprobe);
  const puntos = validarPuntos(o.puntos, info.durationSec);
  await correr(exec, ffmpeg, reframeArgs(ruta, out, info.width, info.height, info.hasAudio, dim.ancho, dim.alto, puntos), "reencuadrar el vídeo");
  const pend = o.seguimientoAutomatico === true;
  const mensaje = pend
    ? `Seguimiento automático: ${ESTADO_SEGUIMIENTO} (no hay detector disponible). Se usaron ${puntos.length ? "tus puntos manuales" : "el recorte centrado"}.`
    : puntos.length ? `Recorte con ${puntos.length} punto(s) de interés manual(es).` : "Recorte centrado.";
  return { salida: out, ancho: dim.ancho, alto: dim.alto, seguimiento: { estado: pend ? ESTADO_SEGUIMIENTO : puntos.length ? "manual" : "centrado", mensaje } };
}
