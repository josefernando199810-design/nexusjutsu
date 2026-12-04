/*
 * Edición inteligente: propuesta de cortes REVISABLES (eliminar pausas) y aplicación de cortes aprobados.
 *
 * Qué hace:
 *  - proponerCortes (puro): a partir de los silencios genera los tramos a CONSERVAR y los tramos a eliminar,
 *    dejando un acolchado (`relleno`) a cada lado de la pausa para no comerse sílabas. Es una PROPUESTA: nada se
 *    aplica sin confirmación. Las muletillas («eh», «este», «o sea») exigen transcripción: se devuelve
 *    «no evaluado — requiere transcripción local» en lugar de simularlo.
 *  - aplicarCortes (ffmpeg REAL): une los tramos aprobados con trim/atrim + concat (vídeo y audio sincronizados).
 *    Exige `confirmado: true`. Se recodifica (H.264 + AAC): copiar sin recodificar solo corta en fotogramas clave y
 *    rompería la precisión, así que no se usa; es una decisión consciente.
 *
 * Integración: silencios.ts (entrada de la propuesta), validacion.ts (rutas/tramos), lib/lab/video/ffmpeg.ts (Exec).
 * Sin verificar: vídeos largos (>1 h) con cientos de tramos; deriva A/V con fuentes de fps variable (VFR).
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { BASE_FF, CODEC_AUDIO, CODEC_VIDEO, correr, redondea, resolverRuta, resolverSalida, sondaVideo, tiempo, validarTramos } from "./validacion.ts";
import type { Raices, Tramo } from "./validacion.ts";

export const ESTADO_MULETILLAS = "no evaluado — requiere transcripción local" as const;

export interface OpcionesPropuesta {
  /** Acolchado (s) que se deja de silencio a cada lado de cada pausa eliminada. Por defecto 0,15. */
  relleno?: number;
  /** Una pausa solo se elimina si, tras el acolchado, quedan al menos estos segundos por quitar. Por defecto 0,1. */
  minEliminarSeg?: number;
}

export interface TramoEliminar extends Tramo { id: number; segundos: number; motivo: string }
export interface PropuestaCortes {
  estado: "propuesta";
  requiereConfirmacion: true;
  duracionOriginalSeg: number;
  duracionResultanteSeg: number;
  segundosEliminados: number;
  conservar: Tramo[];
  eliminar: TramoEliminar[];
  muletillas: { estado: typeof ESTADO_MULETILLAS };
  advertencias: string[];
}

export function proponerCortes(silencios: Tramo[], duracion: number, o: OpcionesPropuesta = {}): PropuestaCortes {
  tiempo(duracion, "La duración", 0.01);
  const relleno = tiempo(o.relleno ?? 0.15, "El acolchado (s)", 0, 5);
  const minEliminar = tiempo(o.minEliminarSeg ?? 0.1, "La pausa mínima a eliminar (s)", 0.01, 60);
  const lista = [...silencios].map((s, i) => {
    tiempo(s.inicio, `El inicio del silencio ${i + 1}`, 0); tiempo(s.fin, `El final del silencio ${i + 1}`, 0);
    return { inicio: Math.max(0, s.inicio), fin: Math.min(duracion, s.fin) };
  }).filter((s) => s.fin > s.inicio).sort((a, b) => a.inicio - b.inicio);

  const eliminar: TramoEliminar[] = [];
  for (const s of lista) {
    const ini = s.inicio === 0 ? 0 : s.inicio + relleno; // el silencio inicial no necesita acolchado por la izquierda
    const fin = s.fin >= duracion - 1e-6 ? duracion : s.fin - relleno; // ni el final por la derecha
    if (fin - ini < minEliminar - 1e-9) continue;
    const prev = eliminar[eliminar.length - 1];
    if (prev && ini <= prev.fin) { prev.fin = Math.max(prev.fin, fin); prev.segundos = redondea(prev.fin - prev.inicio); continue; }
    eliminar.push({ id: eliminar.length + 1, inicio: redondea(ini), fin: redondea(fin), segundos: redondea(fin - ini), motivo: `Pausa de ${redondea(s.fin - s.inicio, 2)} s` });
  }
  eliminar.forEach((e, i) => { e.id = i + 1; });

  const conservar: Tramo[] = [];
  let cursor = 0;
  for (const e of eliminar) {
    if (e.inicio > cursor + 1e-6) conservar.push({ inicio: redondea(cursor), fin: e.inicio });
    cursor = e.fin;
  }
  if (cursor < duracion - 1e-6) conservar.push({ inicio: redondea(cursor), fin: redondea(duracion) });

  const quitado = redondea(eliminar.reduce((a, e) => a + e.segundos, 0));
  const advertencias: string[] = [];
  if (!eliminar.length) advertencias.push("No hay pausas que eliminar con estos parámetros.");
  if (!conservar.length) advertencias.push("Todo el vídeo es silencio con estos parámetros: no queda nada que conservar. Sube el umbral de silencio (más negativo).");
  return {
    estado: "propuesta", requiereConfirmacion: true,
    duracionOriginalSeg: redondea(duracion), duracionResultanteSeg: redondea(duracion - quitado), segundosEliminados: quitado,
    conservar, eliminar, muletillas: { estado: ESTADO_MULETILLAS }, advertencias,
  };
}

/** Argumentos de ffmpeg que conservan los tramos y los concatenan (vídeo y, si lo hay, audio). */
export function cutArgs(entrada: string, salida: string, tramos: Tramo[], hasAudio: boolean): string[] {
  const cadenas: string[] = [];
  const etiquetas: string[] = [];
  tramos.forEach((t, i) => {
    const ini = t.inicio.toFixed(3), fin = t.fin.toFixed(3);
    cadenas.push(`[0:v]trim=start=${ini}:end=${fin},setpts=PTS-STARTPTS[v${i}]`);
    if (hasAudio) cadenas.push(`[0:a]atrim=start=${ini}:end=${fin},asetpts=PTS-STARTPTS[a${i}]`);
    etiquetas.push(hasAudio ? `[v${i}][a${i}]` : `[v${i}]`);
  });
  const filtro = `${cadenas.join(";")};${etiquetas.join("")}concat=n=${tramos.length}:v=1:a=${hasAudio ? 1 : 0}${hasAudio ? "[ov][oa]" : "[ov]"}`;
  return [...BASE_FF, "-i", localPath(entrada), "-filter_complex", filtro, "-map", "[ov]", ...(hasAudio ? ["-map", "[oa]", ...CODEC_AUDIO] : ["-an"]), ...CODEC_VIDEO, "-movflags", "+faststart", localPath(salida)];
}

export interface OpcionesAplicar { /** Debe ser exactamente `true`: el usuario revisó y aprobó los tramos. */ confirmado: boolean }
export interface ResultadoAplicar { salida: string; duracionEsperadaSeg: number; tramos: number }

export async function aplicarCortes(exec: Exec, raiz: Raices, entrada: string, salida: string, tramos: Tramo[], o: OpcionesAplicar, ffmpeg = "ffmpeg", ffprobe = "ffprobe"): Promise<ResultadoAplicar> {
  if (o?.confirmado !== true) throw new Error("Los cortes no están aprobados: revisa la propuesta y confírmala antes de aplicarla.");
  const ruta = await resolverRuta(raiz, entrada, "El vídeo de entrada");
  const out = await resolverSalida(raiz, salida, [ruta], [".mp4"]);
  const info = await sondaVideo(exec, ruta, ffprobe);
  const validos = validarTramos(tramos, info.durationSec, "Los cortes");
  await correr(exec, ffmpeg, cutArgs(ruta, out, validos, info.hasAudio), "aplicar los cortes");
  return { salida: out, duracionEsperadaSeg: redondea(validos.reduce((a, t) => a + (t.fin - t.inicio), 0)), tramos: validos.length };
}
