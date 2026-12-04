/*
 * Edición inteligente: mezcla de música/efectos APORTADOS por el usuario con el audio original (ffmpeg REAL).
 *
 * Qué hace: mezcla una pista de audio local con el audio del vídeo. Modo «fijo» (volumen constante de la música) o
 * «ducking» (la música baja automáticamente mientras suena la voz, con `sidechaincompress`). El vídeo se copia sin
 * recodificar; el audio se recodifica a AAC. La música se repite en bucle si es más corta y se corta al acabar el vídeo.
 * Solo archivos locales dentro de la raíz permitida: no descarga ni genera música.
 *
 * Integración: validacion.ts. Requiere ffmpeg >= 4.4 (`amix=normalize`; probado con 6.1).
 * Sin verificar: licencias de la música (responsabilidad del usuario); percepción real del ducking con voz humana
 * (solo se midió con tonos sintéticos).
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { BASE_FF, CODEC_AUDIO, correr, resolverRuta, resolverSalida, sondaAudio, sondaVideo, tiempo } from "./validacion.ts";
import type { Raices } from "./validacion.ts";

export interface OpcionesMusica {
  modo?: "fijo" | "ducking";
  /** Volumen de la música (0–2). Por defecto 0,3. */
  volumenMusica?: number;
  /** Volumen del audio original (0–2). Por defecto 1. */
  volumenOriginal?: number;
}

export function mixArgs(entrada: string, musica: string, salida: string, duracion: number, hasAudio: boolean, o: Required<OpcionesMusica>): string[] {
  const base = [...BASE_FF, "-i", localPath(entrada), "-stream_loop", "-1", "-i", localPath(musica)];
  let filtro: string;
  if (!hasAudio) {
    filtro = `[1:a]volume=${o.volumenMusica}[a]`;
  } else if (o.modo === "ducking") {
    filtro = `[0:a]volume=${o.volumenOriginal},asplit=2[orig][sc];[1:a]volume=${o.volumenMusica}[m];[m][sc]sidechaincompress=threshold=0.03:ratio=10:attack=20:release=400[duck];[orig][duck]amix=inputs=2:duration=first:normalize=0[a]`;
  } else {
    filtro = `[0:a]volume=${o.volumenOriginal}[o];[1:a]volume=${o.volumenMusica}[m];[o][m]amix=inputs=2:duration=first:normalize=0[a]`;
  }
  return [...base, "-filter_complex", filtro, "-map", "0:v:0", "-map", "[a]", "-c:v", "copy", ...CODEC_AUDIO, "-t", duracion.toFixed(3), "-movflags", "+faststart", localPath(salida)];
}

export interface ResultadoMusica { salida: string; modo: "fijo" | "ducking"; audioOriginal: boolean }

export async function mezclarMusica(exec: Exec, raiz: Raices, entrada: string, musica: string, salida: string, o: OpcionesMusica = {}, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<ResultadoMusica> {
  const modo = o.modo ?? "fijo";
  if (modo !== "fijo" && modo !== "ducking") throw new RangeError("El modo de mezcla debe ser «fijo» o «ducking».");
  const opts: Required<OpcionesMusica> = {
    modo,
    volumenMusica: tiempo(o.volumenMusica ?? 0.3, "El volumen de la música", 0, 2),
    volumenOriginal: tiempo(o.volumenOriginal ?? 1, "El volumen del audio original", 0, 2),
  };
  const ruta = await resolverRuta(raiz, entrada, "El vídeo de entrada");
  const pista = await resolverRuta(raiz, musica, "El archivo de música");
  const out = await resolverSalida(raiz, salida, [ruta, pista], [".mp4"]);
  const info = await sondaVideo(exec, ruta, ffprobe);
  await sondaAudio(exec, pista, ffprobe);
  await correr(exec, ffmpeg, mixArgs(ruta, pista, out, info.durationSec, info.hasAudio, opts), "mezclar la música");
  return { salida: out, modo, audioOriginal: info.hasAudio };
}
