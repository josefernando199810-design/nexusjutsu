/*
 * Edición inteligente de vídeo: validaciones compartidas (rutas dentro de raíz permitida, tiempos, tramos).
 *
 * Qué hace: resuelve rutas SOLO dentro de una o varias raíces permitidas (recibidas por parámetro; se
 * comprueba también con realpath para que un enlace simbólico no escape), valida tiempos finitos/ordenados
 * dentro de la duración y lee la sonda (ffprobe) de un archivo de vídeo o de audio.
 *
 * Integración: lo usan silencios.ts, cortes.ts, reencuadre.ts, clips.ts, subtitulos-auto.ts y musica.ts. La app
 * (lib/lab/app/ejecutores/video.ts) pasa como raíces la carpeta de la subida y la carpeta del trabajo.
 * Sin verificar: rutas de Windows (letras de unidad, mayúsculas/minúsculas, UNC) — solo se probó en Linux.
 */
import { mkdir, realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { probeArgs, probeVideo } from "../video/ffmpeg.ts";
import type { Exec, ProbeInfo } from "../video/ffmpeg.ts";

export interface Tramo { inicio: number; fin: number }
/** Raíz permitida (o varias). Las rutas de entrada y salida deben quedar dentro de alguna. */
export type Raices = string | string[];

const TOL = 0.05; // tolerancia (s) al comparar con la duración

function listaRaices(raices: Raices): string[] {
  const l = (Array.isArray(raices) ? raices : [raices]).filter((r) => typeof r === "string" && r !== "");
  if (!l.length) throw new RangeError("Falta la carpeta raíz permitida.");
  return l.map((r) => resolve(r));
}

function dentro(raiz: string, ruta: string): boolean {
  const rel = relative(raiz, ruta);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.split(sep).includes(".."));
}

async function realReal(p: string): Promise<string> {
  // realpath del ancestro existente más cercano + el resto (para rutas de salida aún inexistentes)
  let actual = resolve(p);
  const resto: string[] = [];
  for (;;) {
    try { return resolve(await realpath(actual), ...resto.reverse()); } catch {
      const padre = dirname(actual);
      if (padre === actual) return resolve(p);
      resto.push(actual.slice(padre.length).replace(/^[\\/]+/, ""));
      actual = padre;
    }
  }
}

/** Devuelve la ruta absoluta si está dentro de una raíz permitida; si no, lanza un error en español. */
export async function resolverRuta(raices: Raices, ruta: unknown, nombre = "La ruta"): Promise<string> {
  if (typeof ruta !== "string" || ruta.trim() === "" || ruta.includes("\0")) throw new RangeError(`${nombre} no es válida.`);
  const rs = listaRaices(raices);
  const abs = resolve(ruta);
  if (!rs.some((r) => dentro(r, abs))) throw new RangeError(`${nombre} está fuera de las carpetas permitidas.`);
  const real = await realReal(abs);
  const realesRaices = await Promise.all(rs.map((r) => realReal(r)));
  if (!realesRaices.some((r) => dentro(r, real))) throw new RangeError(`${nombre} apunta fuera de las carpetas permitidas (enlace simbólico).`);
  return abs;
}

/** Ruta de salida: debe estar dentro de la raíz, no coincidir con ninguna entrada y su carpeta se crea si falta. */
export async function resolverSalida(raices: Raices, salida: unknown, entradas: string[], extensiones: string[], nombre = "El archivo de salida"): Promise<string> {
  const abs = await resolverRuta(raices, salida, nombre);
  if (entradas.some((e) => resolve(e) === abs)) throw new RangeError(`${nombre} no puede ser el mismo archivo que la entrada.`);
  if (extensiones.length && !extensiones.some((x) => abs.toLowerCase().endsWith(x))) throw new RangeError(`${nombre} debe terminar en ${extensiones.join(" o ")}.`);
  await mkdir(dirname(abs), { recursive: true });
  await resolverRuta(raices, abs, nombre);
  return abs;
}

export function tiempo(v: unknown, nombre: string, min = 0, max = Number.POSITIVE_INFINITY): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError(`${nombre} debe ser un número finito.`);
  if (v < min || v > max) throw new RangeError(`${nombre} debe estar entre ${min} y ${max}.`);
  return v;
}

/**
 * Valida una lista de tramos: finitos, inicio < fin, ordenados, sin solaparse y dentro de [0, duración].
 * Devuelve copias (el fin se ajusta a la duración si la excede por menos de la tolerancia).
 */
export function validarTramos(tramos: unknown, duracion: number, nombre = "Los tramos", max = 500): Tramo[] {
  if (!Array.isArray(tramos) || tramos.length === 0) throw new RangeError(`${nombre}: indica al menos un tramo.`);
  if (tramos.length > max) throw new RangeError(`${nombre}: demasiados tramos (máximo ${max}).`);
  const out: Tramo[] = [];
  tramos.forEach((t, i) => {
    if (typeof t !== "object" || t === null) throw new RangeError(`${nombre}: el tramo ${i + 1} no es válido.`);
    const ini = tiempo((t as Tramo).inicio, `${nombre}: el inicio del tramo ${i + 1}`, 0);
    let fin = tiempo((t as Tramo).fin, `${nombre}: el final del tramo ${i + 1}`, 0);
    if (fin <= ini) throw new RangeError(`${nombre}: el tramo ${i + 1} termina antes de empezar (${ini} → ${fin}).`);
    if (fin > duracion + TOL || ini >= duracion) throw new RangeError(`${nombre}: el tramo ${i + 1} (${ini}–${fin} s) queda fuera del vídeo (dura ${duracion.toFixed(2)} s).`);
    fin = Math.min(fin, duracion);
    const prev = out[i - 1];
    if (prev && ini < prev.fin - 1e-6) throw new RangeError(`${nombre}: el tramo ${i + 1} está desordenado o se solapa con el anterior.`);
    out.push({ inicio: ini, fin });
  });
  return out;
}

/** Sonda de un archivo con vídeo (reutiliza probeVideo). Errores en español. */
export async function sondaVideo(exec: Exec, ruta: string, ffprobe = "ffprobe"): Promise<ProbeInfo> {
  try { return await probeVideo(exec, ruta, ffprobe); } catch (e) {
    throw new Error(`No se pudo leer el vídeo (¿está dañado o no es un vídeo?): ${(e as Error).message}`);
  }
}

/** Sonda de audio: duración y si hay pista de audio (sirve para archivos solo de audio). */
export async function sondaAudio(exec: Exec, ruta: string, ffprobe = "ffprobe"): Promise<{ durationSec: number; hasAudio: boolean }> {
  const r = await exec(ffprobe, probeArgs(ruta));
  if (r.code !== 0) throw new Error(`No se pudo leer el archivo de audio: ${r.stderr.trim() || "sin detalle"}`);
  let d: { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> };
  try { d = JSON.parse(r.stdout); } catch { throw new Error("La salida de ffprobe no es JSON válido."); }
  const hasAudio = (d.streams ?? []).some((s) => s.codec_type === "audio");
  const dur = Number(d.format?.duration);
  if (!hasAudio) throw new Error("El archivo no contiene pista de audio.");
  if (!Number.isFinite(dur) || dur <= 0) throw new Error("No se pudo leer la duración del audio.");
  return { durationSec: dur, hasAudio };
}

export const BASE_FF = ["-hide_banner", "-loglevel", "error", "-y"];
export const CODEC_VIDEO = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"];
export const CODEC_AUDIO = ["-c:a", "aac", "-b:a", "160k"];

/** Ejecuta ffmpeg y convierte un código ≠ 0 en un error en español. */
export async function correr(exec: Exec, ffmpeg: string, args: string[], accion: string): Promise<void> {
  const r = await exec(ffmpeg, args);
  if (r.code !== 0) throw new Error(`ffmpeg falló al ${accion}: ${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 400) || "sin detalle"}`);
}

export const redondea = (n: number, d = 3): number => Math.round(n * 10 ** d) / 10 ** d;
