/*
 * Etapa 13 «unión» COMPLETA (ffmpeg real): une fragmentos con continuidad, audio, fps, resolución y transiciones y mide el resultado.
 *
 * Qué hace, por orden:
 *  1. Sonda cada fragmento (ffprobe) y calcula el objetivo: fps del proyecto (si no se da, el MAYOR de los fragmentos: nunca se
 *     baja en silencio), resolución (si no se da, la de mayor área; los demás se escalan con bandas, sin deformar) y yuv420p.
 *  2. Normaliza cada fragmento a un archivo temporal sin pérdida (fps constante, resolución, píxel y audio 48 kHz estéreo). Si un
 *     fragmento tiene MENOS fps que el objetivo NO se inventa calidad: se aplica el método declarado (por defecto «duplicar»
 *     fotogramas; «interpolar» con minterpolate solo si quien llama lo eligió) y se informa. Sin audio => silencio (anullsrc).
 *  3. Iguala el color con color.ts (solo fragmentos que continúan la escena) y une el vídeo con union.ts (corte, fundido cruzado
 *     xfade o fundido a negro; duración configurable).
 *  4. Audio: cada tramo se recorta/rellena a la duración EXACTA de sus fotogramas, así no hay desfase acumulado; se concatena o
 *     se funde (acrossfade/afade) igual que el vídeo, y se mezcla con el vídeo.
 *  5. Mide con ffprobe (fotogramas leídos, duración de vídeo y de audio) y las costuras con costura.ts. Devuelve el informe que
 *     la etapa guarda como union.json (sin rutas del servidor: solo ids de fragmento).
 * Duración esperada = suma de fotogramas útiles menos los solapes de los fundidos cruzados (los cortes y el fundido a negro no
 * acortan). Tolerancia de comprobación: 1 fotograma.
 * Falta verificar: Windows; vídeo de modelos reales (solo clips sintéticos en pruebas); interpolación (minterpolate) más allá de un caso corto.
 */
import { mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { sha256Archivo } from "../modelos/hash.ts";
import { localPath, nodeExec, probeVideo, type Exec, type ProbeInfo } from "../video/ffmpeg.ts";
import { planColorChain, type RegistroColor } from "./color.ts";
import { measureJoinedSeam } from "./costura.ts";
import { buildUnionArgs, transicionPorFragmento, type PartePlan, type Transicion } from "./union.ts";

export type MetodoFpsBajo = "duplicar" | "interpolar";
export interface FragmentoUnion {
  id: string;
  path: string;
  /** Fotogramas útiles del archivo ORIGINAL (por defecto todos). */
  usefulFrames?: number;
  /** Fotogramas iniciales del archivo original que repiten el final del anterior (por defecto 0). */
  overlapFrames?: number;
  continuesScene?: boolean;
  /** Transición con el fragmento anterior; por defecto la de `transicionPorFragmento`. */
  transicion?: Transicion;
  duracionTransicionSeg?: number;
}
export interface OpcionesUnion {
  fragmentos: FragmentoUnion[];
  salida: string;
  /** Carpeta de trabajo para los temporales (se borra al terminar). */
  tmpDir: string;
  fps?: number;
  ancho?: number;
  alto?: number;
  /** Duración por defecto de fundidos (s) cuando el fragmento no trae solape de modelo ni duración propia. */
  duracionTransicionSeg?: number;
  metodoFpsBajo?: MetodoFpsBajo;
  /** «auto»: con audio solo si algún fragmento lo tiene (el resto se rellena con silencio). */
  audio?: "auto" | "con" | "sin";
  igualarColor?: boolean;
  medirCosturas?: boolean;
  exec?: Exec;
  ffmpeg?: string;
  ffprobe?: string;
}

export interface InformeUnion {
  version: 1;
  generadoEn: string;
  objetivo: { fps: number; ancho: number; alto: number; pixFmt: "yuv420p"; audio: { muestreoHz: number; canales: number; codec: string } | null; fpsElegidoPor: "indicado" | "mayor-de-los-fragmentos" };
  metodoFpsBajo: MetodoFpsBajo;
  fragmentos: Array<{ id: string; sha256Origen: string; fpsOrigen: number; ancho: number; alto: number; fotogramasOrigen: number; tieneAudio: boolean; fotogramasNormalizados: number; fotogramasUtiles: number; acciones: string[] }>;
  transiciones: Array<{ entre: [string, string]; tipo: Transicion; fotogramas: number; segundos: number; fotogramasDescartados: number }>;
  color: Array<{ id: string; aplicado: boolean; motivo: string }>;
  duracion: { esperadaFotogramas: number; medidaFotogramas: number; esperadaSeg: number; medidaVideoSeg: number; medidaAudioSeg: number | null; desfaseAudioVideoSeg: number | null; toleranciaSeg: number; correcta: boolean };
  costuras: Array<{ entre: [string, string]; fotograma: number; segundos: number; ssim: number | null; saltoLuma: number | null; error?: string }>;
  advertencias: string[];
}
export interface ResultadoUnion { informe: InformeUnion; totalFotogramas: number; /** Instante (s) de cada unión en el vídeo final (para el detector de cortes de calidad). */ cortesSeg: number[] }

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const MUESTREO = 48000;
const fmt = (n: number) => n.toFixed(6);
const redond = (n: number) => Math.round(n * 1000) / 1000;
const mitadPar = (n: number) => (n % 2 === 0 ? n : n + 1);

async function ejecutar(exec: Exec, cmd: string, args: string[], que: string): Promise<string> {
  const r = await exec(cmd, args);
  if (r.code !== 0) throw new Error(`${que} falló: ${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300) || "sin detalle"}`);
  return r.stdout;
}

interface MedidaSalida { fotogramas: number; videoSeg: number; audioSeg: number | null; ancho: number; alto: number; fps: number }
/** Mide un archivo con ffprobe leyendo los fotogramas de verdad (no se fía de la cabecera). */
export async function medirSalida(exec: Exec, ruta: string, ffprobe = "ffprobe"): Promise<MedidaSalida> {
  const out = await ejecutar(exec, ffprobe, ["-v", "error", "-count_frames", "-print_format", "json", "-show_streams", "-show_format", localPath(ruta)], "ffprobe");
  const d = JSON.parse(out) as { streams?: Array<Record<string, unknown>>; format?: Record<string, unknown> };
  const v = (d.streams ?? []).find((s) => s.codec_type === "video");
  if (!v) throw new Error("El resultado no tiene pista de vídeo.");
  const a = (d.streams ?? []).find((s) => s.codec_type === "audio");
  const [n, m] = String(v.avg_frame_rate ?? v.r_frame_rate ?? "0/1").split("/").map(Number);
  const fps = m ? n / m : n;
  const fotogramas = Number(v.nb_read_frames);
  const dur = (s: Record<string, unknown> | undefined) => (s && Number.isFinite(Number(s.duration)) ? Number(s.duration) : null);
  return { fotogramas, videoSeg: dur(v) ?? fotogramas / fps, audioSeg: a ? dur(a) ?? Number(d.format?.duration) : null, ancho: Number(v.width), alto: Number(v.height), fps };
}

export async function unirFragmentos(o: OpcionesUnion): Promise<ResultadoUnion> {
  const exec = o.exec ?? nodeExec, ffmpeg = o.ffmpeg ?? "ffmpeg", ffprobe = o.ffprobe ?? "ffprobe";
  if (o.fragmentos.length === 0) throw new RangeError("No hay fragmentos que unir.");
  const metodo = o.metodoFpsBajo ?? "duplicar";
  if (!["duplicar", "interpolar"].includes(metodo)) throw new RangeError("Método de fps no válido (duplicar o interpolar).");
  if (o.fps !== undefined && (!Number.isFinite(o.fps) || o.fps <= 0)) throw new RangeError("Los fotogramas por segundo deben ser un número mayor que 0.");
  const advertencias: string[] = [];
  await rm(o.tmpDir, { recursive: true, force: true });
  await mkdir(o.tmpDir, { recursive: true });
  try {
    // 1. Sonda y objetivo.
    const sondas: Array<{ info: ProbeInfo; sha: string }> = [];
    for (const f of o.fragmentos) {
      try { sondas.push({ info: await probeVideo(exec, f.path, ffprobe), sha: await sha256Archivo(f.path) }); }
      catch (e) { throw new Error(`No se pudo leer el fragmento «${f.id}»: ${(e as Error).message}`); }
    }
    const T = o.fps ?? Math.max(...sondas.map((s) => s.info.fps));
    const fpsElegidoPor = o.fps !== undefined ? "indicado" : "mayor-de-los-fragmentos";
    const mayor = sondas.reduce((a, b) => (b.info.width * b.info.height > a.info.width * a.info.height ? b : a));
    const W = mitadPar(o.ancho ?? mayor.info.width), H = mitadPar(o.alto ?? mayor.info.height);
    const conAudio = o.audio === "con" || (o.audio !== "sin" && sondas.some((s) => s.info.hasAudio));

    // 2. Normalización por fragmento.
    const norm: Array<{ ruta: string; frames: number; ratio: number; acciones: string[] }> = [];
    for (const [i, f] of o.fragmentos.entries()) {
      const s = sondas[i].info;
      const acciones: string[] = [];
      const vf: string[] = [];
      if (Math.abs(s.fps - T) > 0.001) {
        if (s.fps < T) {
          // minterpolate pierde los últimos fotogramas: tpad repite el último y -frames:v corta a la duración exacta.
          if (metodo === "interpolar") { vf.push(`minterpolate=fps=${T}:mi_mode=mci:mc_mode=aobmc:vsbmc=1`, "tpad=stop_mode=clone:stop=240"); acciones.push(`Tiene ${redond(s.fps)} fps (menos que los ${T} del proyecto): se interpolaron fotogramas (método elegido). No se añade detalle real.`); }
          else { vf.push(`fps=${T}`); acciones.push(`Tiene ${redond(s.fps)} fps (menos que los ${T} del proyecto): se duplicaron fotogramas (método declarado «duplicar»). No se inventa calidad.`); }
          advertencias.push(`El fragmento «${f.id}» tiene menos fps (${redond(s.fps)}) que el proyecto (${T}).`);
        } else { vf.push(`fps=${T}`); acciones.push(`Tiene ${redond(s.fps)} fps (más que los ${T} del proyecto): se descartaron fotogramas para igualar el fps del proyecto.`); }
      }
      if (s.width !== W || s.height !== H) {
        vf.push(`scale=${W}:${H}:flags=lanczos:force_original_aspect_ratio=decrease`, `pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=black`);
        acciones.push(`Resolución ${s.width}x${s.height} ajustada a ${W}x${H} (sin deformar; bandas negras si cambia la proporción).${s.width * s.height < W * H ? " Se amplió: no gana detalle." : ""}`);
      }
      vf.push("setsar=1", "format=yuv420p");
      const dur = s.frames / s.fps;
      const ruta = join(o.tmpDir, `n${i}.mkv`);
      const args = [...BASE, "-i", localPath(f.path)];
      if (conAudio && !s.hasAudio) { args.push("-f", "lavfi", "-t", fmt(dur), "-i", `anullsrc=r=${MUESTREO}:cl=stereo`); acciones.push("No tiene audio: se rellenó con silencio de su misma duración."); }
      const fc = `[0:v]${vf.join(",")}[v]` + (conAudio && s.hasAudio ? `;[0:a]aresample=${MUESTREO},aformat=channel_layouts=stereo,apad,atrim=end=${fmt(dur)}[a]` : "");
      args.push("-filter_complex", fc, "-map", "[v]");
      if (conAudio) args.push("-map", s.hasAudio ? "[a]" : "1:a");
      args.push("-frames:v", String(Math.round(dur * T)), "-c:v", "libx264", "-qp", "0", "-preset", "ultrafast", "-pix_fmt", "yuv420p");
      if (conAudio) args.push("-c:a", "pcm_s16le"); else args.push("-an");
      args.push(localPath(ruta));
      await ejecutar(exec, ffmpeg, args, `La normalización del fragmento «${f.id}»`);
      const m = await medirSalida(exec, ruta, ffprobe);
      norm.push({ ruta, frames: m.fotogramas, ratio: m.fotogramas / s.frames, acciones });
    }

    // 3. Partes, transiciones y color.
    const durDefecto = o.duracionTransicionSeg ?? 0.5;
    const partes: PartePlan[] = [];
    const trans: InformeUnion["transiciones"] = [];
    const util: number[] = [];
    o.fragmentos.forEach((f, i) => {
      const r = norm[i].ratio, nf = norm[i].frames;
      const u = Math.max(1, Math.min(nf, Math.round((f.usefulFrames ?? sondas[i].info.frames) * r)));
      const ovModelo = Math.round((f.overlapFrames ?? 0) * r);
      const tipo: Transicion = i === 0 ? "corte" : f.transicion ?? transicionPorFragmento({ overlapFrames: ovModelo, continuesScene: f.continuesScene });
      const durS = f.duracionTransicionSeg ?? (ovModelo > 0 ? undefined : durDefecto);
      let ov = ovModelo, negro: number | undefined;
      if (i > 0 && tipo === "fundido") ov = durS !== undefined ? Math.max(1, Math.round(durS * T)) : Math.max(1, ovModelo);
      if (i > 0 && tipo === "fundido-negro") negro = Math.max(1, Math.round((durS ?? durDefecto) * T / 2));
      util.push(u);
      partes.push({ path: norm[i].ruta, frames: nf, usefulFrames: u, overlapFrames: i === 0 ? 0 : ov, transicion: tipo, ...(negro ? { negroFrames: negro } : {}) });
      if (i > 0) {
        const frames = tipo === "fundido" ? ov : tipo === "fundido-negro" ? (negro ?? 0) * 2 : 0;
        trans.push({ entre: [o.fragmentos[i - 1].id, f.id], tipo, fotogramas: frames, segundos: redond(frames / T), fotogramasDescartados: tipo === "fundido" ? 0 : ov });
      }
    });
    let color: InformeUnion["color"] = [];
    if (o.igualarColor !== false) {
      const reg: Array<RegistroColor | null> = await planColorChain(exec, o.fragmentos.map((f, i) => ({ id: f.id, file: norm[i].ruta, frames: norm[i].frames, overlapFrames: partes[i].overlapFrames, continuesScene: f.continuesScene === true })), {}, ffmpeg);
      reg.forEach((x, i) => { if (x) { partes[i].colorFilter = x.aplicado ? x.filtro : null; color.push({ id: o.fragmentos[i].id, aplicado: x.aplicado, motivo: x.motivo }); } });
    }

    // 4. Vídeo (union.ts) y audio.
    const plan = buildUnionArgs(partes, join(o.tmpDir, "video.mkv"), T);
    await ejecutar(exec, ffmpeg, plan.args, "La unión del vídeo");
    const total = plan.totalFrames;
    let ultimo = join(o.tmpDir, "video.mkv");
    if (conAudio) {
      const ins: string[] = [], cad: string[] = [];
      let acc = "", accN = 0;
      partes.forEach((p, i) => {
        ins.push("-i", localPath(p.path));
        const n = p.usefulFrames ?? p.frames;
        const ini = i > 0 && p.transicion !== "fundido" ? p.overlapFrames : 0;
        const dur = (n - ini) / T;
        cad.push(`[${i}:a]atrim=start=${fmt(ini / T)}:end=${fmt(n / T)},asetpts=PTS-STARTPTS,apad=whole_dur=${fmt(dur)},atrim=end=${fmt(dur)},asetpts=PTS-STARTPTS[a${i}]`);
        if (i === 0) { acc = "[a0]"; accN = n; return; }
        const out = `[c${i}]`;
        if (p.transicion === "fundido") cad.push(`${acc}[a${i}]acrossfade=d=${fmt(p.overlapFrames / T)}:c1=tri:c2=tri${out}`);
        else if (p.transicion === "fundido-negro") {
          const h = (p.negroFrames ?? 6) / T;
          cad.push(`${acc}afade=t=out:st=${fmt(accN / T - h)}:d=${fmt(h)}[o${i}];[a${i}]afade=t=in:st=0:d=${fmt(h)}[q${i}];[o${i}][q${i}]concat=n=2:v=0:a=1${out}`);
        } else cad.push(`${acc}[a${i}]concat=n=2:v=0:a=1${out}`);
        accN += n - p.overlapFrames;
        acc = out;
      });
      cad.push(`${acc}apad=whole_dur=${fmt(total / T)},atrim=end=${fmt(total / T)},asetpts=PTS-STARTPTS[audio]`);
      const audioTmp = join(o.tmpDir, "audio.flac");
      await ejecutar(exec, ffmpeg, [...BASE, ...ins, "-filter_complex", cad.join(";"), "-map", "[audio]", "-c:a", "flac", localPath(audioTmp)], "La unión del audio");
      const mez = join(o.tmpDir, "mezcla.mkv");
      await ejecutar(exec, ffmpeg, [...BASE, "-i", localPath(ultimo), "-i", localPath(audioTmp), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "flac", localPath(mez)], "La mezcla de audio y vídeo");
      ultimo = mez;
    }
    await ejecutar(exec, ffmpeg, [...BASE, "-i", localPath(ultimo), "-map", "0:v:0", ...(conAudio ? ["-map", "0:a:0"] : []), "-c:v", "libx264", "-preset", "veryfast", "-crf", "16", "-pix_fmt", "yuv420p", ...(conAudio ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"]), "-movflags", "+faststart", localPath(o.salida)], "La exportación de la unión");

    // 5. Mediciones.
    const med = await medirSalida(exec, o.salida, ffprobe);
    const tol = 1 / T;
    const esperadaSeg = total / T;
    const desfase = med.audioSeg === null ? null : med.audioSeg - med.videoSeg;
    const correcta = med.fotogramas === total && Math.abs(med.videoSeg - esperadaSeg) <= tol + 1e-6 && (desfase === null || Math.abs(desfase) <= tol + 1e-6) && med.ancho === W && med.alto === H;
    if (!correcta) advertencias.push("La duración, el tamaño o el audio del resultado no coinciden con lo esperado: revisa el informe.");
    const costuras: InformeUnion["costuras"] = [];
    const cortesSeg: number[] = [];
    for (let i = 1; i < partes.length; i++) {
      const p = partes[i];
      // Fotograma donde empieza el tramo i en el resultado = suma de útiles previos menos lo que descartan o solapan los tramos 2..i-1.
      let ini = 0;
      for (let k = 0; k < i; k++) ini += util[k] - (k > 0 ? partes[k].overlapFrames : 0);
      const solape = p.transicion === "fundido" ? p.overlapFrames : 0;
      const frame = Math.max(1, ini - solape + Math.floor(solape / 2));
      cortesSeg.push(frame / T);
      const par: [string, string] = [o.fragmentos[i - 1].id, o.fragmentos[i].id];
      if (o.medirCosturas === false || frame >= med.fotogramas) { costuras.push({ entre: par, fotograma: frame, segundos: redond(frame / T), ssim: null, saltoLuma: null }); continue; }
      try {
        const m = await measureJoinedSeam(exec, o.salida, frame, Math.min(3, frame - 1 || 1), ffmpeg);
        costuras.push({ entre: par, fotograma: frame, segundos: redond(frame / T), ssim: redond(m.seamSsim), saltoLuma: redond(m.seamLumaJump) });
      } catch (e) { costuras.push({ entre: par, fotograma: frame, segundos: redond(frame / T), ssim: null, saltoLuma: null, error: (e as Error).message.slice(0, 200) }); }
    }
    const informe: InformeUnion = {
      version: 1, generadoEn: new Date().toISOString(),
      objetivo: { fps: T, ancho: W, alto: H, pixFmt: "yuv420p", audio: conAudio ? { muestreoHz: MUESTREO, canales: 2, codec: "aac" } : null, fpsElegidoPor },
      metodoFpsBajo: metodo,
      fragmentos: o.fragmentos.map((f, i) => ({ id: f.id, sha256Origen: sondas[i].sha, fpsOrigen: redond(sondas[i].info.fps), ancho: sondas[i].info.width, alto: sondas[i].info.height, fotogramasOrigen: sondas[i].info.frames, tieneAudio: sondas[i].info.hasAudio, fotogramasNormalizados: norm[i].frames, fotogramasUtiles: util[i], acciones: norm[i].acciones })),
      transiciones: trans, color,
      duracion: { esperadaFotogramas: total, medidaFotogramas: med.fotogramas, esperadaSeg: redond(esperadaSeg), medidaVideoSeg: redond(med.videoSeg), medidaAudioSeg: med.audioSeg === null ? null : redond(med.audioSeg), desfaseAudioVideoSeg: desfase === null ? null : redond(desfase), toleranciaSeg: redond(tol), correcta },
      costuras, advertencias,
    };
    return { informe, totalFotogramas: total, cortesSeg };
  } finally {
    await rm(o.tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
