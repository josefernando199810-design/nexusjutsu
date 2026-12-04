/*
 * Edición inteligente: clips cortos desde un vídeo largo (propuesta revisable + extracción con ffmpeg REAL).
 *
 * Qué hace:
 *  - proponerClips (puro): propone hasta N candidatos de duración entre `minSeg` y `maxSeg` (objetivo `objetivoSeg`),
 *    con inicio y final alineados a cortes de escena y, si se dan silencios, a pausas del habla para no empezar ni
 *    terminar en mitad de una frase. Cada candidato lleva puntuación y advertencias. Los candidatos no se solapan.
 *  - extraerClips (ffmpeg): extrae SOLO los clips aprobados (`confirmado: true`), recodificando para precisión de fotograma.
 *
 * Integración: los cortes de escena vienen de lib/lab/largos/escenas.ts (detectSceneCuts; NO se duplica su detección,
 * ver `detectarClipsCompleto`) y los silencios de silencios.ts. La puntuación es una heurística, no mide interés real.
 * Sin verificar: calidad editorial de los candidatos con contenido real (la puntuación no «entiende» el contenido).
 */
import { join } from "node:path";
import { detectSceneCuts } from "../largos/escenas.ts";
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { detectarSilencios } from "./silencios.ts";
import { BASE_FF, CODEC_AUDIO, CODEC_VIDEO, correr, redondea, resolverRuta, resolverSalida, sondaVideo, tiempo, validarTramos } from "./validacion.ts";
import type { Raices, Tramo } from "./validacion.ts";

export interface OpcionesClips { cantidad?: number; minSeg?: number; maxSeg?: number; objetivoSeg?: number }
export interface ClipCandidato {
  id: number; inicio: number; fin: number; duracionSeg: number; puntuacion: number;
  alineadoEscena: { inicio: boolean; fin: boolean };
  /** null si no se evaluaron silencios. */
  enPausa: { inicio: boolean; fin: boolean } | null;
  advertencias: string[];
}
export interface PropuestaClips { estado: "propuesta"; requiereConfirmacion: true; candidatos: ClipCandidato[]; advertencias: string[] }

interface Punto { t: number; escena: boolean; pausa: boolean; borde: boolean; puntos: number }

export function validarOpcionesClips(o: OpcionesClips = {}) {
  const cantidad = Math.round(tiempo(o.cantidad ?? 3, "El número de clips", 1, 20));
  const minSeg = tiempo(o.minSeg ?? 15, "La duración mínima del clip (s)", 1, 3600);
  const maxSeg = tiempo(o.maxSeg ?? 60, "La duración máxima del clip (s)", 1, 3600);
  if (maxSeg < minSeg) throw new RangeError("La duración máxima del clip no puede ser menor que la mínima.");
  const objetivoSeg = tiempo(o.objetivoSeg ?? (minSeg + maxSeg) / 2, "La duración objetivo del clip (s)", minSeg, maxSeg);
  return { cantidad, minSeg, maxSeg, objetivoSeg };
}

export function proponerClips(duracion: number, cortesEscena: number[], silencios: Tramo[] | null, o: OpcionesClips = {}): PropuestaClips {
  tiempo(duracion, "La duración del vídeo", 0.01);
  const { cantidad, minSeg, maxSeg, objetivoSeg } = validarOpcionesClips(o);
  const cortes = cortesEscena.map((c, i) => tiempo(c, `El corte de escena ${i + 1}`, 0)).filter((c) => c > 0 && c < duracion);
  const sil = silencios === null ? null : silencios.filter((s) => Number.isFinite(s.inicio) && Number.isFinite(s.fin) && s.fin > s.inicio);
  const enPausa = (t: number) => (sil ? sil.some((s) => t >= s.inicio - 1e-6 && t <= s.fin + 1e-6) : false);
  const mapa = new Map<number, Punto>();
  const poner = (t: number, esc: boolean, pau: boolean, borde: boolean) => {
    const k = redondea(t, 2);
    const p = mapa.get(k) ?? { t: redondea(t), escena: false, pausa: false, borde: false, puntos: 0 };
    p.escena ||= esc; p.pausa ||= pau; p.borde ||= borde; mapa.set(k, p);
  };
  poner(0, false, true, true); poner(duracion, false, true, true);
  for (const c of cortes) poner(c, true, enPausa(c), false);
  for (const s of sil ?? []) poner((s.inicio + s.fin) / 2, false, true, false);
  const puntos = [...mapa.values()].sort((a, b) => a.t - b.t);
  for (const p of puntos) {
    p.puntos = p.borde ? 0.9 : p.escena && p.pausa ? 1 : p.escena ? (sil ? 0.5 : 0.8) : p.pausa ? 0.7 : 0;
  }
  const advertencias: string[] = [];
  if (duracion < minSeg) return { estado: "propuesta", requiereConfirmacion: true, candidatos: [], advertencias: [`El vídeo (${duracion.toFixed(1)} s) es más corto que la duración mínima del clip (${minSeg} s).`] };
  if (!cortes.length) advertencias.push("No se dieron cortes de escena: los clips se alinean solo con pausas del habla y el vídeo.");
  if (sil === null) advertencias.push("No se evaluaron silencios: no se puede garantizar que los clips no empiecen o terminen en mitad de una frase.");

  type Cand = { ini: Punto; fin: Punto | null; finT: number; score: number };
  const cands: Cand[] = [];
  for (const ini of puntos) {
    if (ini.t + minSeg > duracion + 1e-6) break;
    let mejor: Cand | null = null;
    for (const fin of puntos) {
      const len = fin.t - ini.t;
      if (len < minSeg - 1e-6) continue;
      if (len > maxSeg + 1e-6) break;
      const dScore = Math.max(0, 1 - Math.abs(len - objetivoSeg) / Math.max(1, maxSeg - minSeg));
      const score = 0.35 * ini.puntos + 0.35 * fin.puntos + 0.3 * dScore;
      if (!mejor || score > mejor.score) mejor = { ini, fin, finT: fin.t, score };
    }
    if (!mejor) { // sin punto alineado en la ventana: corte duro a la duración objetivo
      const finT = Math.min(duracion, ini.t + objetivoSeg);
      mejor = { ini, fin: null, finT, score: 0.35 * ini.puntos + 0.1 };
    }
    cands.push(mejor);
  }
  cands.sort((a, b) => b.score - a.score || a.ini.t - b.ini.t);
  const elegidos: Cand[] = [];
  for (const c of cands) {
    if (elegidos.length >= cantidad) break;
    if (elegidos.every((e) => c.finT <= e.ini.t + 1e-6 || c.ini.t >= e.finT - 1e-6)) elegidos.push(c);
  }
  elegidos.sort((a, b) => a.ini.t - b.ini.t);
  const candidatos: ClipCandidato[] = elegidos.map((c, i) => {
    const iniPausa = sil ? c.ini.pausa : null, finPausa = sil ? (c.fin ? c.fin.pausa : enPausa(c.finT)) : null;
    const adv: string[] = [];
    if (iniPausa === false) adv.push("Empieza posiblemente en mitad de una frase.");
    if (finPausa === false) adv.push("Termina posiblemente en mitad de una frase.");
    if (!c.fin) adv.push("No hay corte de escena ni pausa en la ventana: el final es un corte duro.");
    return {
      id: i + 1, inicio: c.ini.t, fin: redondea(c.finT), duracionSeg: redondea(c.finT - c.ini.t), puntuacion: redondea(c.score, 2),
      alineadoEscena: { inicio: c.ini.escena || c.ini.borde, fin: c.fin ? c.fin.escena || c.fin.borde : false },
      enPausa: sil ? { inicio: !!iniPausa, fin: !!finPausa } : null, advertencias: adv,
    };
  });
  if (candidatos.length < cantidad) advertencias.push(`Solo se encontraron ${candidatos.length} candidato(s) sin solaparse de los ${cantidad} pedidos.`);
  return { estado: "propuesta", requiereConfirmacion: true, candidatos, advertencias };
}

/** Flujo completo con ffmpeg REAL: detecta escenas (largos/escenas.ts) y silencios (si `conSilencios`) y propone clips. */
export async function detectarClipsCompleto(exec: Exec, raiz: Raices, entrada: string, o: OpcionesClips & { umbralEscena?: number; conSilencios?: boolean; umbralDb?: number; minSilencioSeg?: number } = {}, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<PropuestaClips & { duracionSeg: number; cortesEscena: number[] }> {
  validarOpcionesClips(o);
  const ruta = await resolverRuta(raiz, entrada, "El vídeo de entrada");
  const info = await sondaVideo(exec, ruta, ffprobe);
  const cortes = await detectSceneCuts(exec, ruta, o.umbralEscena, ffmpeg);
  let sil: Tramo[] | null = null;
  if (o.conSilencios !== false && info.hasAudio) sil = (await detectarSilencios(exec, raiz, ruta, { umbralDb: o.umbralDb, minSeg: o.minSilencioSeg ?? 0.4 }, ffmpeg, ffprobe)).silencios;
  const p = proponerClips(info.durationSec, cortes, sil, o);
  if (o.conSilencios !== false && !info.hasAudio) p.advertencias.push("El vídeo no tiene audio: no se evaluaron pausas del habla.");
  return { ...p, duracionSeg: info.durationSec, cortesEscena: cortes };
}

export interface ResultadoClips { clips: { archivo: string; inicio: number; fin: number }[] }

/** Extrae los clips aprobados a `dirSalida` (clip-01.mp4…). Exige `confirmado: true`. */
export async function extraerClips(exec: Exec, raiz: Raices, entrada: string, dirSalida: string, clips: Tramo[], o: { confirmado: boolean }, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<ResultadoClips> {
  if (o?.confirmado !== true) throw new Error("Los clips no están aprobados: revisa los candidatos y confírmalos antes de extraerlos.");
  const ruta = await resolverRuta(raiz, entrada, "El vídeo de entrada");
  const dir = await resolverRuta(raiz, dirSalida, "La carpeta de salida");
  const info = await sondaVideo(exec, ruta, ffprobe);
  const validos = validarTramos(clips, info.durationSec, "Los clips", 50);
  const out: ResultadoClips["clips"] = [];
  let i = 0;
  for (const c of validos) {
    i++;
    const archivo = await resolverSalida(raiz, join(dir, `clip-${String(i).padStart(2, "0")}.mp4`), [ruta], [".mp4"], "El clip de salida");
    await correr(exec, ffmpeg, [...BASE_FF, "-ss", c.inicio.toFixed(3), "-i", localPath(ruta), "-t", (c.fin - c.inicio).toFixed(3), "-map", "0:v:0", ...(info.hasAudio ? ["-map", "0:a:0", ...CODEC_AUDIO] : ["-an"]), ...CODEC_VIDEO, "-movflags", "+faststart", localPath(archivo)], `extraer el clip ${i}`);
    out.push({ archivo, inicio: c.inicio, fin: c.fin });
  }
  return { clips: out };
}
