// Análisis local de imagen, vídeo y audio. Datos técnicos SIEMPRE reales (cabeceras propias / ffprobe); el contenido semántico solo
// con herramientas detectadas: modelo de visión de Ollama (describir imágenes y fotogramas clave) y transcriptor local (whisper.cpp
// o whisper). Si falta una herramienta, estado «no-disponible» con el motivo y los datos técnicos disponibles; NUNCA se inventa una
// descripción ni una transcripción. Antes de cargar visión o transcripción se pide turno al árbitro de recursos (`pesado`): con una
// generación activa se espera o se pospone, sin interrumpirla. Fotogramas: se extraen con ffmpeg a una carpeta temporal propia
// (nunca ZIP) y se borran siempre. Rutas a ffmpeg/ffprobe con `file:` (localPath).
import { leerInicio } from "./leer.ts";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localPath } from "../../video/ffmpeg.ts";
import type { Herramientas } from "./herramientas.ts";
import type { Vision } from "./vision.ts";
import { INSTRUCCION_IMAGEN } from "./vision.ts";
import { recortar, POSPUESTO, type EjecutarPesado, type EntradaAnalisis, type Progreso, type ResultadoAnalisis } from "./tipos.ts";

export type DepsMedios = { herramientas: Herramientas; vision: () => Promise<Vision | null>; pesado: EjecutarPesado; progreso: Progreso; signal?: AbortSignal; /** whisper-cli sin GPU (`-ng`): el motor del gestor es «cpu». */ whisperSinGpu?: boolean };

const MOTIVO_POSPUESTO = "Hay una generación en curso y el análisis se pospuso para no interrumpirla. Vuelve a adjuntar el archivo cuando termine.";

// ---- Imagen ---------------------------------------------------------------------------------------------------------
/** Dimensiones leídas de la cabecera (sin herramientas externas). null si no se pueden leer. */
export function dimensionesImagen(b: Uint8Array): { ancho: number; alto: number } | null {
  const be32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le16 = (i: number) => b[i] | (b[i + 1] << 8);
  const asc = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
  if (b.length > 24 && b[0] === 0x89 && asc(1, "PNG")) return { ancho: be32(16), alto: be32(20) };
  if (b.length > 10 && asc(0, "GIF")) return { ancho: le16(6), alto: le16(8) };
  if (b.length > 30 && asc(0, "RIFF") && asc(8, "WEBP")) {
    if (asc(12, "VP8X")) return { ancho: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), alto: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (asc(12, "VP8L")) return { ancho: 1 + (((b[22] & 0x3f) << 8) | b[21]), alto: 1 + (((b[24] & 0x0f) << 10) | (b[23] << 2) | ((b[22] & 0xc0) >> 6)) };
    if (asc(12, "VP8 ")) return { ancho: le16(26) & 0x3fff, alto: le16(28) & 0x3fff };
    return null;
  }
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const len = (b[i + 2] << 8) | b[i + 3];
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { alto: (b[i + 5] << 8) | b[i + 6], ancho: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + len;
    }
  }
  return null;
}
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** JPEG reducido (máx. 1024 px) para el modelo de visión; sin ffmpeg, la imagen original si es PNG/JPEG ≤ 8 MB. */
async function imagenParaVision(e: EntradaAnalisis, h: Herramientas, signal?: AbortSignal): Promise<string | null> {
  if ((await h.estado()).ffmpeg.disponible) {
    const r = await h.ejecutar("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", localPath(e.ruta), "-frames:v", "1", "-vf", "scale='min(1024,iw)':-2", "-f", "image2", "-c:v", "mjpeg", "-q:v", "4", "pipe:1"], { timeoutMs: 30_000, maxBuffer: 8 * 1024 * 1024, signal });
    if (r.code === 0 && r.stdout.length > 100) return r.stdout.toString("base64");
  }
  if ((e.formato.formato === "png" || e.formato.formato === "jpeg") && e.bytes <= 8 * 1048576) return (await readFile(e.ruta)).toString("base64");
  return null;
}

export async function analizarImagen(e: EntradaAnalisis, d: DepsMedios): Promise<ResultadoAnalisis> {
  d.progreso(0.1, "Leyendo metadatos");
  const datos = (await leerInicio(e.ruta, 512 * 1024)).datos; // las dimensiones están en la cabecera: no hace falta cargar la imagen entera
  const dim = dimensionesImagen(datos);
  const meta = `Imagen ${e.formato.formato.toUpperCase()}${dim ? ` de ${dim.ancho}×${dim.alto} px` : ""} (${kb(e.bytes)}).`;
  d.progreso(0.25, "Buscando un modelo de visión");
  const vision = await d.vision();
  if (!vision) return { estado: "no-disponible", resumen: meta, motivo: "No hay modelo de visión: se necesita Ollama con un modelo que admita imágenes (p. ej. «ollama pull qwen2.5vl»). Solo se conocen las dimensiones." };
  const det = await vision.detectar(d.signal);
  if (!det.disponible) return { estado: "no-disponible", resumen: meta, motivo: det.motivo };
  const b64 = await imagenParaVision(e, d.herramientas, d.signal);
  if (!b64) return { estado: "no-disponible", resumen: meta, motivo: "No se pudo preparar la imagen para el modelo de visión (instala FFmpeg para convertir este formato)." };
  d.progreso(0.4, "Esperando turno de memoria para el modelo de visión");
  const r = await d.pesado("vision", () => vision.describir(det.modelo, [b64], INSTRUCCION_IMAGEN, d.signal));
  if (r === POSPUESTO) return { estado: "no-disponible", resumen: meta, motivo: MOTIVO_POSPUESTO };
  return { estado: "listo", resumen: `${meta}\nDescripción generada por el modelo local «${det.modelo}» (puede equivocarse):\n${r}` };
}

// ---- ffprobe ---------------------------------------------------------------------------------------------------------
type Flujo = { codec_type?: string; codec_name?: string; width?: number; height?: number; avg_frame_rate?: string; r_frame_rate?: string; sample_rate?: string; channels?: number; bit_rate?: string };
export type Sonda = { duracion: number | null; flujos: Flujo[]; formato: string | null; bitrate: number | null };
async function sondear(ruta: string, h: Herramientas, signal?: AbortSignal): Promise<{ ok: true; sonda: Sonda } | { ok: false; motivo: string }> {
  const est = (await h.estado()).ffprobe;
  if (!est.disponible) return { ok: false, motivo: est.motivo ?? "ffprobe no disponible." };
  const r = await h.ejecutar("ffprobe", ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", localPath(ruta)], { timeoutMs: 30_000, maxBuffer: 4 * 1024 * 1024, signal });
  if (r.code !== 0) return { ok: false, motivo: "ffprobe no pudo leer el archivo (¿dañado?)." };
  try {
    const j = JSON.parse(r.stdout.toString("utf8")) as { streams?: Flujo[]; format?: { duration?: string; format_name?: string; bit_rate?: string } };
    const dur = Number(j.format?.duration);
    return { ok: true, sonda: { duracion: Number.isFinite(dur) ? dur : null, flujos: Array.isArray(j.streams) ? j.streams.slice(0, 20) : [], formato: j.format?.format_name ?? null, bitrate: Number(j.format?.bit_rate) || null } };
  } catch { return { ok: false, motivo: "La salida de ffprobe no es legible." }; }
}
const fps = (f?: string) => { const m = /^(\d+)\/(\d+)$/.exec(f ?? ""); return m && Number(m[2]) ? Math.round((Number(m[1]) / Number(m[2])) * 100) / 100 : null; };

function lineaTecnica(e: EntradaAnalisis, s: Sonda): string {
  const v = s.flujos.find((x) => x.codec_type === "video"), a = s.flujos.find((x) => x.codec_type === "audio");
  const p: string[] = [`${e.formato.tipo === "video" ? "Vídeo" : "Audio"} ${e.formato.formato.toUpperCase()} (${kb(e.bytes)})`];
  if (s.duracion !== null) p.push(`duración ${s.duracion.toFixed(2)} s`);
  if (v) { p.push(`${v.width ?? "?"}×${v.height ?? "?"} px`); const f = fps(v.avg_frame_rate) ?? fps(v.r_frame_rate); if (f) p.push(`${f} fps`); if (v.codec_name) p.push(`códec de vídeo ${v.codec_name}`); }
  if (a) p.push(`audio: ${[a.codec_name, a.sample_rate ? `${a.sample_rate} Hz` : "", a.channels ? `${a.channels} canal(es)` : ""].filter(Boolean).join(", ")}`);
  else if (e.formato.tipo === "video") p.push("sin pista de audio");
  if (e.formato.tipo === "audio" && s.bitrate) p.push(`${Math.round(s.bitrate / 1000)} kbps`);
  return `${p.join("; ")}.`;
}

// ---- Vídeo ------------------------------------------------------------------------------------------------------------
async function fotogramas(e: EntradaAnalisis, s: Sonda, h: Herramientas, signal?: AbortSignal): Promise<{ b64: string[]; tiempos: number[]; escenas: number[] }> {
  const dir = await mkdtemp(join(tmpdir(), "nx-asist-"));
  try {
    const base = ["-hide_banner", "-loglevel", "info", "-y"];
    const tiempos: number[] = [];
    const archivos: string[] = [];
    await h.ejecutar("ffmpeg", [...base, "-i", localPath(e.ruta), "-frames:v", "1", "-vf", "scale=512:-2", join(dir, "a00.jpg")], { timeoutMs: 40_000, signal });
    if ((await readdir(dir)).includes("a00.jpg")) { archivos.push("a00.jpg"); tiempos.push(0); }
    const r = await h.ejecutar("ffmpeg", [...base, "-i", localPath(e.ruta), "-vf", "select='gt(scene,0.3)',showinfo,scale=512:-2", "-fps_mode", "vfr", "-frames:v", "5", join(dir, "e%02d.jpg")], { timeoutMs: 60_000, signal });
    const escenas = [...r.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Math.round(Number(m[1]) * 100) / 100).filter((n) => Number.isFinite(n));
    const e0 = (await readdir(dir)).filter((n) => /^e\d+\.jpg$/.test(n)).sort();
    e0.forEach((n, i) => { archivos.push(n); tiempos.push(escenas[i] ?? 0); });
    if (e0.length === 0 && s.duracion && s.duracion > 1) {
      for (const k of [1, 2, 3]) {
        const t = Math.round(s.duracion * (k / 4) * 100) / 100;
        const n = `u0${k}.jpg`;
        await h.ejecutar("ffmpeg", [...base, "-ss", String(t), "-i", localPath(e.ruta), "-frames:v", "1", "-vf", "scale=512:-2", join(dir, n)], { timeoutMs: 40_000, signal });
        if ((await readdir(dir)).includes(n)) { archivos.push(n); tiempos.push(t); }
      }
    }
    const b64: string[] = [];
    for (const n of archivos.slice(0, 6)) b64.push((await readFile(join(dir, n))).toString("base64"));
    return { b64, tiempos: tiempos.slice(0, b64.length), escenas };
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function analizarVideo(e: EntradaAnalisis, d: DepsMedios): Promise<ResultadoAnalisis> {
  d.progreso(0.1, "Leyendo datos técnicos (ffprobe)");
  const sonda = await sondear(e.ruta, d.herramientas, d.signal);
  if (!sonda.ok) return { estado: "no-disponible", resumen: `Vídeo ${e.formato.formato.toUpperCase()} (${kb(e.bytes)}): no se pudieron leer sus datos técnicos.`, motivo: sonda.motivo };
  const tecnica = lineaTecnica(e, sonda.sonda);
  if (!(await d.herramientas.estado()).ffmpeg.disponible) return { estado: "no-disponible", resumen: tecnica, motivo: "ffmpeg no está disponible: no se pueden extraer fotogramas clave ni detectar escenas." };
  d.progreso(0.3, "Extrayendo fotogramas clave y detectando escenas (ffmpeg)");
  const f = await fotogramas(e, sonda.sonda, d.herramientas, d.signal);
  const escenas = f.escenas.length ? ` Cambios de escena detectados por ffmpeg a los ${f.escenas.join(", ")} s.` : " No se detectaron cambios de escena marcados.";
  const base = `${tecnica}${escenas} Fotogramas clave extraídos: ${f.b64.length}.`;
  if (!f.b64.length) return { estado: "no-disponible", resumen: base, motivo: "No se pudo extraer ningún fotograma del vídeo." };
  d.progreso(0.5, "Buscando un modelo de visión");
  const vision = await d.vision();
  if (!vision) return { estado: "no-disponible", resumen: base, motivo: "No hay modelo de visión (Ollama con un modelo que admita imágenes): solo se dispone de los datos técnicos y de las escenas." };
  const det = await vision.detectar(d.signal);
  if (!det.disponible) return { estado: "no-disponible", resumen: base, motivo: det.motivo };
  d.progreso(0.6, "Esperando turno de memoria para el modelo de visión");
  const instruccion = `Son ${f.b64.length} fotogramas clave de un vídeo, en orden temporal (segundos: ${f.tiempos.join(", ")}). Describe en español las escenas, los personajes, el movimiento aparente entre fotogramas y la composición. No inventes lo que no se ve.`;
  const r = await d.pesado("vision", () => vision.describir(det.modelo, f.b64, instruccion, d.signal));
  if (r === POSPUESTO) return { estado: "no-disponible", resumen: base, motivo: MOTIVO_POSPUESTO };
  return { estado: "listo", resumen: `${base}\nDescripción de escenas por el modelo local «${det.modelo}» (puede equivocarse):\n${r}` };
}

// ---- Audio --------------------------------------------------------------------------------------------------------------
/** whisper.cpp: `-ng`/`--no-gpu` desactiva la GPU (verificado en examples/cli/cli.cpp de ggml-org/whisper.cpp); el motor `whisper` del gestor es «cpu» en ese caso. */
export const BANDERA_SIN_GPU = "-ng";
async function transcribir(e: EntradaAnalisis, h: Herramientas, signal?: AbortSignal, sinGpu = false): Promise<string | null> {
  const t = (await h.estado()).transcriptor;
  if (!t.disponible) return null;
  const dir = await mkdtemp(join(tmpdir(), "nx-asist-"));
  try {
    const wav = join(dir, "a.wav");
    const c = await h.ejecutar("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", localPath(e.ruta), "-ar", "16000", "-ac", "1", "-t", "1800", wav], { timeoutMs: 120_000, signal });
    if (c.code !== 0) return null;
    if (t.tipo === "whisper-cli") {
      const r = await h.ejecutar("whisper-cli", ["-m", t.modelo!, "-f", wav, "-nt", "-np", "-l", "auto", ...(sinGpu ? [BANDERA_SIN_GPU] : [])], { timeoutMs: 900_000, signal });
      return r.code === 0 ? r.stdout.toString("utf8").trim() : null;
    }
    const r = await h.ejecutar("whisper", [wav, "--model", "base", "--output_format", "txt", "--output_dir", dir, "--fp16", "False"], { timeoutMs: 900_000, signal });
    return r.code === 0 ? (await readFile(join(dir, "a.txt"), "utf8").catch(() => "")).trim() : null;
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function analizarAudio(e: EntradaAnalisis, d: DepsMedios): Promise<ResultadoAnalisis> {
  d.progreso(0.1, "Leyendo datos técnicos (ffprobe)");
  const sonda = await sondear(e.ruta, d.herramientas, d.signal);
  if (!sonda.ok) return { estado: "no-disponible", resumen: `Audio ${e.formato.formato.toUpperCase()} (${kb(e.bytes)}): no se pudieron leer sus datos técnicos.`, motivo: sonda.motivo };
  const tecnica = lineaTecnica(e, sonda.sonda);
  const t = (await d.herramientas.estado()).transcriptor;
  if (!t.disponible) return { estado: "no-disponible", resumen: tecnica, motivo: t.motivo ?? "No hay transcriptor local." };
  if (!(await d.herramientas.estado()).ffmpeg.disponible) return { estado: "no-disponible", resumen: tecnica, motivo: "Falta FFmpeg para preparar el audio de la transcripción." };
  d.progreso(0.4, "Esperando turno de memoria para la transcripción");
  const r = await d.pesado("transcripcion", () => transcribir(e, d.herramientas, d.signal, d.whisperSinGpu === true));
  if (r === POSPUESTO) return { estado: "no-disponible", resumen: tecnica, motivo: MOTIVO_POSPUESTO };
  if (!r) return { estado: "error", resumen: tecnica, motivo: "El transcriptor local falló o no devolvió texto." };
  return { estado: "listo", resumen: `${tecnica}\nTranscripción local (${t.tipo}, puede contener errores):\n${recortar(r, 8000)}` };
}
