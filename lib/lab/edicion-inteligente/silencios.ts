/*
 * Edición inteligente: detección de silencios con el filtro `silencedetect` de ffmpeg (REAL).
 *
 * Qué hace: construye los argumentos (array, sin shell), ejecuta ffmpeg con el ejecutor inyectado y parsea de
 * forma robusta el stderr (líneas `silence_start`, `silence_end | silence_duration`, con o sin prefijo
 * `[silencedetect @ 0x...]`, con \r, valores negativos mínimos y silencio abierto al final del archivo).
 *
 * Integración: usa lib/lab/video/ffmpeg.ts (Exec, localPath). Lo consume cortes.ts (propuesta de cortes) y
 * clips.ts (evitar cortar en mitad de una frase).
 * Sin verificar: voz real (se probó con tonos sintéticos); ruido de fondo constante puede impedir que se detecte
 * silencio con el umbral por defecto — ajustar `umbralDb`.
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { redondea, resolverRuta, sondaVideo, tiempo } from "./validacion.ts";
import type { Raices, Tramo } from "./validacion.ts";

export interface OpcionesSilencio {
  /** Umbral de ruido en dB (negativo). Por defecto -30. */
  umbralDb?: number;
  /** Duración mínima del silencio en segundos. Por defecto 0,5. */
  minSeg?: number;
}

export function validarOpcionesSilencio(o: OpcionesSilencio = {}): { umbralDb: number; minSeg: number } {
  const umbralDb = tiempo(o.umbralDb ?? -30, "El umbral de silencio (dB)", -90, 0);
  const minSeg = tiempo(o.minSeg ?? 0.5, "La duración mínima del silencio (s)", 0.05, 60);
  return { umbralDb, minSeg };
}

export function detectSilenceArgs(input: string, o: OpcionesSilencio = {}): string[] {
  const { umbralDb, minSeg } = validarOpcionesSilencio(o);
  return ["-hide_banner", "-nostats", "-i", localPath(input), "-vn", "-af", `silencedetect=noise=${umbralDb}dB:d=${minSeg}`, "-f", "null", "-"];
}

/**
 * Parsea el stderr de silencedetect. `duracion` (opcional) cierra un silencio que llega hasta el final del archivo
 * (ffmpeg no escribe `silence_end` si el audio acaba en silencio) y recorta los extremos al rango [0, duración].
 */
export function parseSilencios(stderr: string, duracion?: number): Tramo[] {
  const out: Tramo[] = [];
  let abierto: number | null = null;
  const re = /silence_(start|end):\s*(-?[0-9]+(?:\.[0-9]+)?(?:e[-+]?[0-9]+)?)/gi;
  for (const m of String(stderr).replace(/\r/g, "\n").matchAll(re)) {
    const v = Number(m[2]);
    if (!Number.isFinite(v)) continue;
    if (m[1].toLowerCase() === "start") {
      if (abierto !== null && duracion !== undefined) out.push({ inicio: Math.max(0, abierto), fin: duracion });
      abierto = Math.max(0, v);
    } else if (abierto !== null) {
      if (v > abierto) out.push({ inicio: abierto, fin: duracion !== undefined ? Math.min(v, duracion) : v });
      abierto = null;
    }
  }
  if (abierto !== null && duracion !== undefined && duracion > abierto) out.push({ inicio: abierto, fin: duracion });
  return out.filter((t) => t.fin > t.inicio).map((t) => ({ inicio: redondea(t.inicio), fin: redondea(t.fin) }));
}

export interface ResultadoSilencios { silencios: Tramo[]; duracionSeg: number; umbralDb: number; minSeg: number }

/** Detecta silencios en un vídeo/audio local dentro de la raíz permitida. */
export async function detectarSilencios(exec: Exec, raiz: Raices, entrada: string, o: OpcionesSilencio = {}, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<ResultadoSilencios> {
  const opts = validarOpcionesSilencio(o);
  const ruta = await resolverRuta(raiz, entrada, "El vídeo de entrada");
  const info = await sondaVideo(exec, ruta, ffprobe);
  if (!info.hasAudio) throw new Error("El vídeo no tiene pista de audio: no hay silencios que detectar.");
  const r = await exec(ffmpeg, detectSilenceArgs(ruta, opts));
  if (r.code !== 0) throw new Error(`ffmpeg falló al detectar silencios: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  return { silencios: parseSilencios(r.stderr, info.durationSec), duracionSeg: info.durationSec, ...opts };
}
