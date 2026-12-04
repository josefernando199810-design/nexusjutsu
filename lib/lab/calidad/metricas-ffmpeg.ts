/*
 * Métricas de calidad de vídeo con ffmpeg/ffprobe: constructores de argumentos (siempre arrays)
 * y parsers PUROS de la salida de los filtros (blackdetect, freezedetect, select scene + showinfo,
 * signalstats, idet, ssim/psnr), errores de decodificación y recuento real de fotogramas.
 *
 * Integración: reutiliza `Exec` y `localPath` de lib/lab/video/ffmpeg.ts (el ejecutor real lo
 * aporta Nexusjutsu). Las rutas deben validarse contra directorios raíz ANTES de llamar aquí.
 * Falta verificar: formato exacto de log de otras versiones de ffmpeg (las pruebas con texto de
 * ejemplo son SIMULADAS; la prueba con ffmpeg real solo cubre negro/congelado), Windows, vídeos largos.
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";

export interface Intervalo { desde: number; hasta: number | null }
export interface IntervaloCerrado { desde: number; hasta: number }
export interface MuestraBrillo { fotograma: number; t: number; yavg: number; ydif: number }
export interface EscenaDetectada { t: number; fotograma: number }
export interface IdetResumen { progresivo: number; tff: number; bff: number; indeterminado: number }
export interface SimilitudResumen { ssimAll: number | null; psnrAvg: number | null }

const ENTRADA_BASE = ["-hide_banner", "-nostats", "-v", "info"];
const SALIDA_NULA = ["-an", "-f", "null", "-"];

function num(n: number, nombre: string, min: number, max = Infinity): number {
  if (!Number.isFinite(n) || n < min || n > max) throw new RangeError(`${nombre} fuera de rango.`);
  return n;
}

/* ---------- constructores de argumentos ---------- */

export function blackdetectArgs(input: string, minDur = 0.1, pixTh = 0.1, picTh = 0.98): string[] {
  num(minDur, "La duración mínima", 0); num(pixTh, "pix_th", 0, 1); num(picTh, "pic_th", 0, 1);
  return [...ENTRADA_BASE, "-i", localPath(input), "-vf", `blackdetect=d=${minDur}:pix_th=${pixTh}:pic_th=${picTh}`, ...SALIDA_NULA];
}

export function freezedetectArgs(input: string, ruidoDb = -60, minDur = 0.3): string[] {
  num(ruidoDb, "El ruido (dB)", -120, 0); num(minDur, "La duración mínima", 0);
  return [...ENTRADA_BASE, "-i", localPath(input), "-vf", `freezedetect=n=${ruidoDb}dB:d=${minDur}`, ...SALIDA_NULA];
}

export function sceneArgs(input: string, umbral = 0.4): string[] {
  num(umbral, "El umbral de escena", 0, 1);
  return [...ENTRADA_BASE, "-i", localPath(input), "-vf", `select='gt(scene,${umbral})',showinfo`, ...SALIDA_NULA];
}

/** Escribe las estadísticas por fotograma en stdout (metadata=print:file=-). */
export function signalstatsArgs(input: string): string[] {
  return ["-hide_banner", "-nostats", "-v", "error", "-i", localPath(input), "-vf", "signalstats,metadata=print:file=-", ...SALIDA_NULA];
}

export function idetArgs(input: string): string[] {
  return [...ENTRADA_BASE, "-i", localPath(input), "-vf", "idet", ...SALIDA_NULA];
}

/** Decodifica todo el vídeo mostrando solo errores. Cualquier línea en stderr es un fallo de decodificación. */
export function decodeErrorsArgs(input: string): string[] {
  return ["-hide_banner", "-nostats", "-v", "error", "-i", localPath(input), "-map", "0:v:0", "-f", "null", "-"];
}

/** Recuento REAL de fotogramas decodificados (lento pero fiable) vía ffprobe. */
export function frameCountArgs(input: string): string[] {
  return ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=nb_read_frames,nb_frames,avg_frame_rate", "-of", "json", localPath(input)];
}

const PAR_CONSECUTIVO = "[0:v]split[a][b];[b]trim=start_frame=1,setpts=PTS-STARTPTS[b2];[a][b2]";

/** SSIM entre fotogramas consecutivos (n frente a n+1). Resumen global en stderr. */
export function ssimArgs(input: string): string[] {
  return [...ENTRADA_BASE, "-i", localPath(input), "-filter_complex", `${PAR_CONSECUTIVO}ssim`, ...SALIDA_NULA];
}

export function psnrArgs(input: string): string[] {
  return [...ENTRADA_BASE, "-i", localPath(input), "-filter_complex", `${PAR_CONSECUTIVO}psnr`, ...SALIDA_NULA];
}

/* ---------- parsers puros ---------- */

function f(s: string | undefined): number | null {
  if (s === undefined) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function parseBlackdetect(stderr: string): IntervaloCerrado[] {
  const out: IntervaloCerrado[] = [];
  const re = /black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g;
  for (const m of stderr.matchAll(re)) {
    const a = f(m[1]); const b = f(m[2]);
    if (a !== null && b !== null) out.push({ desde: a, hasta: b });
  }
  return out;
}

/** Un congelado sin `freeze_end` llega hasta el final del vídeo: `hasta` = null. */
export function parseFreezedetect(stderr: string): Intervalo[] {
  const out: Intervalo[] = [];
  let abierto: number | null = null;
  for (const linea of stderr.split(/\r?\n/)) {
    const s = /lavfi\.freezedetect\.freeze_start:\s*([\d.]+)/.exec(linea);
    if (s) { if (abierto !== null) out.push({ desde: abierto, hasta: null }); abierto = f(s[1]); continue; }
    const e = /lavfi\.freezedetect\.freeze_end:\s*([\d.]+)/.exec(linea);
    if (e && abierto !== null) { out.push({ desde: abierto, hasta: f(e[1]) }); abierto = null; }
  }
  if (abierto !== null) out.push({ desde: abierto, hasta: null });
  return out;
}

export function parseScenes(stderr: string): EscenaDetectada[] {
  const out: EscenaDetectada[] = [];
  for (const linea of stderr.split(/\r?\n/)) {
    if (!linea.includes("showinfo")) continue;
    const n = /\bn:\s*(\d+)/.exec(linea);
    const t = /pts_time:\s*([\d.]+)/.exec(linea);
    if (n && t) out.push({ fotograma: Number(n[1]), t: Number(t[1]) });
  }
  return out;
}

/** Formato de `metadata=print`: línea `frame:N pts:P pts_time:T` seguida de `lavfi.signalstats.CLAVE=valor`. */
export function parseSignalstats(stdout: string): MuestraBrillo[] {
  const out: MuestraBrillo[] = [];
  let actual: MuestraBrillo | null = null;
  for (const linea of stdout.split(/\r?\n/)) {
    const h = /^frame:\s*(\d+)\s+pts:\s*-?\d+\s+pts_time:\s*(-?[\d.]+)/.exec(linea);
    if (h) { actual = { fotograma: Number(h[1]), t: Number(h[2]), yavg: NaN, ydif: 0 }; out.push(actual); continue; }
    const kv = /^lavfi\.signalstats\.(YAVG|YDIF)=([-\d.]+)/.exec(linea);
    if (kv && actual) { const v = Number(kv[2]); if (kv[1] === "YAVG") actual.yavg = v; else actual.ydif = v; }
  }
  return out.filter((m) => Number.isFinite(m.yavg));
}

export function parseIdet(stderr: string): IdetResumen | null {
  const m = /Multi frame detection:\s*TFF:\s*(\d+)\s+BFF:\s*(\d+)\s+Progressive:\s*(\d+)\s+Undetermined:\s*(\d+)/.exec(stderr);
  if (!m) return null;
  return { tff: Number(m[1]), bff: Number(m[2]), progresivo: Number(m[3]), indeterminado: Number(m[4]) };
}

export function parseSimilitud(stderr: string): SimilitudResumen {
  const ssim = /SSIM[^\n]*All:\s*([\d.]+)/.exec(stderr);
  const psnr = /PSNR[^\n]*average:\s*([\d.]+|inf)/.exec(stderr);
  return { ssimAll: ssim ? f(ssim[1]) : null, psnrAvg: psnr && psnr[1] !== "inf" ? f(psnr[1]) : null };
}

/** Cada línea no vacía de stderr (con -v error) cuenta como un error de decodificación. */
export function parseErroresDecodificacion(stderr: string): string[] {
  return stderr.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "");
}

export interface RecuentoFotogramas { leidos: number | null; declarados: number | null }

export function parseFrameCount(json: string): RecuentoFotogramas {
  let d: { streams?: Array<Record<string, unknown>> };
  try { d = JSON.parse(json); } catch { throw new Error("La salida de ffprobe no es JSON válido."); }
  const s = d.streams?.[0];
  if (!s) throw new Error("El archivo no contiene pista de vídeo.");
  const n = (v: unknown): number | null => {
    if (v === undefined || v === "N/A") return null;
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : null;
  };
  return { leidos: n(s.nb_read_frames), declarados: n(s.nb_frames) };
}

/* ---------- análisis puros sobre muestras ---------- */

export interface ParpadeoDetectado { t: number; fotograma: number; amplitud: number }
export interface SaltoDetectado { t: number; fotograma: number; ydif: number }

/**
 * Parpadeo = el brillo medio sube y baja (o al revés) en fotogramas contiguos, cada salto
 * mayor que `umbral` (niveles de luma 0-255). Umbral inicial SIN calibrar.
 */
export function detectarParpadeo(m: MuestraBrillo[], umbral: number): ParpadeoDetectado[] {
  const out: ParpadeoDetectado[] = [];
  for (let i = 1; i + 1 < m.length; i++) {
    const d1 = m[i].yavg - m[i - 1].yavg;
    const d2 = m[i + 1].yavg - m[i].yavg;
    if (Math.abs(d1) > umbral && Math.abs(d2) > umbral && Math.sign(d1) !== Math.sign(d2)) {
      out.push({ t: m[i].t, fotograma: m[i].fotograma, amplitud: Math.min(Math.abs(d1), Math.abs(d2)) });
    }
  }
  return out;
}

/** Saltos de movimiento: YDIF (diferencia media de luma con el anterior) muy por encima de la mediana. */
export function detectarSaltos(m: MuestraBrillo[], factor: number, minimo: number): SaltoDetectado[] {
  const resto = m.slice(1);
  if (resto.length === 0) return [];
  const v = resto.map((x) => x.ydif).sort((a, b) => a - b);
  const mediana = v[Math.floor(v.length / 2)];
  const corte = Math.max(minimo, mediana * factor);
  return resto.filter((x) => x.ydif > corte).map((x) => ({ t: x.t, fotograma: x.fotograma, ydif: x.ydif }));
}

/* ---------- ejecución ---------- */

export interface MetricasCrudas {
  negro: IntervaloCerrado[];
  congelado: Intervalo[];
  escenas: EscenaDetectada[];
  brillo: MuestraBrillo[];
  idet: IdetResumen | null;
  erroresDecodificacion: string[];
  fotogramas: RecuentoFotogramas | null;
  similitud: SimilitudResumen | null;
  /** Medidas que no se pudieron obtener (ffmpeg falló): nunca se rellenan con valores inventados. */
  noDisponibles: string[];
}

export interface OpcionesMedicion {
  umbralEscena?: number; minNegro?: number; minCongelado?: number; ruidoCongeladoDb?: number;
  idet?: boolean; similitud?: boolean; ffmpeg?: string; ffprobe?: string;
}

export async function medirVideo(exec: Exec, input: string, o: OpcionesMedicion = {}): Promise<MetricasCrudas> {
  const ff = o.ffmpeg ?? "ffmpeg"; const fp = o.ffprobe ?? "ffprobe";
  const r: MetricasCrudas = { negro: [], congelado: [], escenas: [], brillo: [], idet: null, erroresDecodificacion: [], fotogramas: null, similitud: null, noDisponibles: [] };
  const paso = async (nombre: string, cmd: string, args: string[], fn: (out: { stdout: string; stderr: string }) => void) => {
    try {
      const res = await exec(cmd, args);
      // La decodificación con errores puede devolver código != 0 y aun así es información válida.
      if (res.code !== 0 && nombre !== "decodificacion") { r.noDisponibles.push(`${nombre} (código de salida ${res.code})`); return; }
      fn(res);
    } catch (e) { r.noDisponibles.push(`${nombre} (${e instanceof Error ? e.message : "error"})`); }
  };
  await paso("negro", ff, blackdetectArgs(input, o.minNegro), (x) => { r.negro = parseBlackdetect(x.stderr); });
  await paso("congelado", ff, freezedetectArgs(input, o.ruidoCongeladoDb, o.minCongelado), (x) => { r.congelado = parseFreezedetect(x.stderr); });
  await paso("escenas", ff, sceneArgs(input, o.umbralEscena), (x) => { r.escenas = parseScenes(x.stderr); });
  await paso("brillo", ff, signalstatsArgs(input), (x) => { r.brillo = parseSignalstats(x.stdout); });
  await paso("decodificacion", ff, decodeErrorsArgs(input), (x) => { r.erroresDecodificacion = parseErroresDecodificacion(x.stderr); });
  await paso("fotogramas", fp, frameCountArgs(input), (x) => { r.fotogramas = parseFrameCount(x.stdout); });
  if (o.idet) await paso("idet", ff, idetArgs(input), (x) => { r.idet = parseIdet(x.stderr); });
  if (o.similitud) await paso("similitud", ff, ssimArgs(input), (x) => { r.similitud = parseSimilitud(x.stderr); });
  return r;
}
