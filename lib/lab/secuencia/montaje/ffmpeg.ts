/*
 * Render REAL del montaje con ffmpeg: imágenes → clips con zoompan (Ken Burns, paneo, «parallax» como zoom diferencial),
 * xfade (fundido / fundido a negro) o concat (corte), color uniforme medido con signalstats, audio con atrim/afade/volume
 * (+ narración subida), subtítulos con libass (`subtitles` sobre un .ass generado) y salida H.264 yuv420p + AAC con +faststart.
 *
 * Reglas: argumentos siempre en array (sin shell); rutas con `file:`; progreso REAL leído de `-progress pipe:1`; cancelable con
 * AbortSignal (mata ffmpeg y borra el parcial); tiempos medidos por etapa; si falta un filtro necesario se FALLA con el motivo
 * (nunca se degrada en silencio). Los fondos de «cover» recortan al aspecto pedido (documentado en MONTAJE.md).
 * Sin verificar: Windows (fuentes de libass vía fontconfig), 4K en equipos lentos.
 */
import { execFile, spawn } from "node:child_process";
import { mkdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { localPath, probeVideo, type Exec, type ProbeInfo } from "../../video/ffmpeg.ts";
import type { PlanMontaje } from "./tipos.ts";
import type { PlanResuelto } from "./plan.ts";
import { describirMovimiento } from "./movimiento.ts";

/* ---------- ejecución ---------- */

/** Exec que obedece la señal de cancelación (mata el proceso). */
export function execCancelable(senal?: AbortSignal): Exec {
  return (cmd, args) => new Promise((resolve) => {
    if (senal?.aborted) return resolve({ stdout: "", stderr: "Cancelado.", code: 1 });
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, signal: senal, timeout: 30 * 60 * 1000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      resolve({ stdout: String(stdout), stderr: String(stderr), code });
    });
  });
}

export interface ResultadoProcesoFfmpeg { code: number | null; stderr: string; cancelado: boolean }
export type LanzarFfmpeg = (cmd: string, args: string[], o: { cwd?: string; senal?: AbortSignal; alProgresoS?: (segundos: number) => void }) => Promise<ResultadoProcesoFfmpeg>;

/** Lanzador real con progreso: lee `out_time_us=` (microsegundos de salida) de `-progress pipe:1`. */
export const lanzarFfmpegReal: LanzarFfmpeg = (cmd, args, o) => new Promise((resolver) => {
  if (o.senal?.aborted) return resolver({ code: null, stderr: "", cancelado: true });
  const hijo = spawn(cmd, args, { cwd: o.cwd, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  let stderr = "";
  let cancelado = false;
  let resto = "";
  const alCancelar = () => { cancelado = true; try { hijo.kill("SIGTERM"); } catch { /* ya terminó */ } setTimeout(() => { try { hijo.kill("SIGKILL"); } catch { /* ya terminó */ } }, 3000).unref(); };
  o.senal?.addEventListener("abort", alCancelar, { once: true });
  hijo.stdout?.on("data", (b: Buffer) => {
    resto += b.toString("utf8");
    const lineas = resto.split(/\r?\n/);
    resto = lineas.pop() ?? "";
    for (const l of lineas) {
      const m = /^out_time_us=(-?\d+)/.exec(l) ?? /^out_time_ms=(-?\d+)/.exec(l); // out_time_ms también está en microsegundos (error histórico de ffmpeg)
      if (m && Number(m[1]) >= 0) o.alProgresoS?.(Number(m[1]) / 1e6);
    }
  });
  hijo.stderr?.on("data", (b: Buffer) => { stderr = (stderr + b.toString("utf8")).slice(-8000); });
  const fin = (code: number | null) => { o.senal?.removeEventListener("abort", alCancelar); resolver({ code, stderr, cancelado }); };
  hijo.on("error", (e) => { stderr += `\n${e.message}`; fin(null); });
  hijo.on("close", (code) => fin(code));
});

/* ---------- capacidades ---------- */

export interface CapacidadesFfmpeg { filtros: Set<string>; version: string | null }

export async function detectarCapacidadesFfmpeg(exec: Exec, ffmpeg = "ffmpeg"): Promise<CapacidadesFfmpeg> {
  const r = await exec(ffmpeg, ["-hide_banner", "-filters"]);
  if (r.code !== 0) throw new Error(`No se pudo ejecutar ffmpeg: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  const filtros = new Set<string>();
  for (const l of r.stdout.split("\n")) { const m = /^\s*[T.][S.][C.]\s+(\S+)\s+\S+->\S+/.exec(l); if (m) filtros.add(m[1]); }
  const v = await exec(ffmpeg, ["-hide_banner", "-version"]);
  return { filtros, version: /ffmpeg version (\S+)/.exec(v.stdout)?.[1] ?? null };
}

/** Filtros imprescindibles según el plan; devuelve los que faltan (vacío = todo disponible). */
export function filtrosNecesarios(plan: PlanMontaje, resuelto: PlanResuelto): string[] {
  const f = ["zoompan", "scale", "crop", "format", "fps", "setsar", "aformat", "atrim", "asetpts", "apad", "volume", "anullsrc"];
  if (resuelto.transicion === "corte") f.push("concat"); else f.push("xfade");
  if (plan.color === "uniforme") f.push("eq", "signalstats");
  if (plan.audio && (plan.audio.fundidoEntradaS > 0 || plan.audio.fundidoSalidaS > 0)) f.push("afade");
  if (plan.audio && plan.narracion) f.push("amix", "alimiter");
  if (plan.subtitulos?.length) f.push("subtitles");
  return f;
}

export function exigirFiltros(cap: CapacidadesFfmpeg, necesarios: string[]) {
  const faltan = [...new Set(necesarios)].filter((f) => !cap.filtros.has(f));
  if (!faltan.length) return;
  const sub = faltan.includes("subtitles") ? " Para los subtítulos hace falta un ffmpeg compilado con libass (en Windows, la compilación «full»)." : "";
  throw new Error(`Este ffmpeg no tiene los filtros necesarios: ${faltan.join(", ")}.${sub}`);
}

/* ---------- color uniforme ---------- */

export interface EstadisticasImagen { yAvg: number; satAvg: number }
export interface Correccion { gamma: number; saturacion: number }

/** Mide luminancia media (YAVG) y saturación media (SATAVG) de una imagen con `signalstats`, opcionalmente tras aplicar una corrección. */
export async function medirImagen(exec: Exec, ffmpeg: string, archivo: string, corr?: Correccion): Promise<EstadisticasImagen> {
  const eq = corr ? `,eq=gamma=${corr.gamma.toFixed(4)}:saturation=${corr.saturacion.toFixed(4)}` : "";
  const r = await exec(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", localPath(archivo), "-vf", `scale=320:-2:out_color_matrix=bt709,format=yuv420p${eq},format=yuv420p,signalstats,metadata=mode=print:file=-`, "-frames:v", "1", "-f", "null", "-"]);
  if (r.code !== 0) throw new Error(`No se pudo medir el color de ${archivo}: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  const g = (k: string) => { const m = new RegExp(`lavfi\\.signalstats\\.${k}=([\\d.]+)`).exec(r.stdout); return m ? Number(m[1]) : NaN; };
  const y = g("YAVG"); const s = g("SATAVG");
  if (!Number.isFinite(y) || !Number.isFinite(s)) throw new Error(`signalstats no devolvió estadísticas para ${archivo}.`);
  return { yAvg: y, satAvg: s };
}

const acota = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Gamma que lleva una luminancia media `y` a `objetivo` (modelo out = in^(1/gamma) sobre 0–255). */
export const gammaPara = (y: number, objetivo: number) => acota(Math.log(Math.max(1, y) / 255) / Math.log(Math.max(1, objetivo) / 255), 0.5, 2);

/**
 * Corrección uniforme: lleva la luminancia media de cada escena a la media de todas (dos pasadas: se re-mide tras aplicar la
 * primera para absorber el error del modelo de gamma) y su saturación a la saturación media (acotada a ×0,7–×1,4).
 */
export async function calcularCorrecciones(exec: Exec, ffmpeg: string, archivos: string[], senal?: AbortSignal): Promise<{ correcciones: Correccion[]; antes: EstadisticasImagen[]; despues: EstadisticasImagen[] }> {
  const antes: EstadisticasImagen[] = [];
  for (const a of archivos) { if (senal?.aborted) throw new Error("cancelado"); antes.push(await medirImagen(exec, ffmpeg, a)); }
  const yObj = antes.reduce((s, e) => s + e.yAvg, 0) / antes.length;
  const sObj = antes.reduce((s, e) => s + e.satAvg, 0) / antes.length;
  const correcciones: Correccion[] = antes.map((e) => ({ gamma: gammaPara(e.yAvg, yObj), saturacion: acota(e.satAvg > 1 ? sObj / e.satAvg : 1, 0.7, 1.4) }));
  const despues: EstadisticasImagen[] = [];
  for (let i = 0; i < archivos.length; i++) {
    if (senal?.aborted) throw new Error("cancelado");
    const m = await medirImagen(exec, ffmpeg, archivos[i], correcciones[i]);
    // segunda pasada: gamma acumulado
    correcciones[i] = { gamma: acota(correcciones[i].gamma * gammaPara(m.yAvg, yObj), 0.5, 2), saturacion: correcciones[i].saturacion };
    despues.push(await medirImagen(exec, ffmpeg, archivos[i], correcciones[i]));
  }
  return { correcciones, antes, despues };
}

/* ---------- movimiento (zoompan) ---------- */

export interface Movimiento { z: string; x: string; y: string }
const f5 = (n: number) => Number(n.toFixed(5)).toString();

/**
 * Expresiones de zoompan para una escena de `n` fotogramas, derivadas de `describirMovimiento` (la misma descripción que usa
 * Remotion). P = progreso 0→1 = `on/(n-1)`. Posición x = (iw−iw/zoom)·fx, y = (ih−ih/zoom)·fy.
 */
export function expresionesMovimiento(mov: PlanMontaje["movimiento"], intensidad: number, n: number, indice: number): Movimiento {
  const d = describirMovimiento(mov, intensidad, indice);
  const P = n > 1 ? `(on/${n - 1})` : "0";
  const lin = (a: number, b: number) => (a === b ? f5(a) : `${f5(a)}+${f5(b - a)}*${P}`);
  return { z: lin(d.z0, d.z1), x: `(iw-iw/zoom)*(${lin(d.fx0, d.fx1)})`, y: `(ih-ih/zoom)*(${lin(d.fy0, d.fy1)})` };
}

/* ---------- subtítulos ASS ---------- */

export interface LineaSubtitulo { inicioS: number; finS: number; texto: string }
const tAss = (s: number) => { const cs = Math.round(s * 100); const h = Math.floor(cs / 360000); const m = Math.floor((cs % 360000) / 6000); const seg = Math.floor((cs % 6000) / 100); return `${h}:${String(m).padStart(2, "0")}:${String(seg).padStart(2, "0")}.${String(cs % 100).padStart(2, "0")}`; };
const escAss = (t: string) => t.replace(/\\/g, "／").replace(/[{}]/g, (c) => (c === "{" ? "(" : ")")).replace(/\r?\n/g, "\\N");

/** Archivo .ass (libass) con la resolución de salida: el tamaño de letra y los márgenes escalan con el vídeo. */
export function generarAss(lineas: LineaSubtitulo[], ancho: number, alto: number): string {
  const fuente = Math.max(14, Math.round(Math.min(ancho, alto) * 0.05));
  const margen = Math.round(alto * 0.06);
  const lado = Math.round(ancho * 0.06);
  return [
    "[Script Info]", "ScriptType: v4.00+", `PlayResX: ${ancho}`, `PlayResY: ${alto}`, "WrapStyle: 0", "ScaledBorderAndShadow: yes", "",
    "[V4+ Styles]", "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,Arial,${fuente},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,-1,0,0,0,100,100,0,0,1,${Math.max(1, Math.round(fuente / 14))},0,2,${lado},${lado},${margen},1`, "",
    "[Events]", "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...lineas.map((l) => `Dialogue: 0,${tAss(l.inicioS)},${tAss(l.finS)},Default,,0,0,0,,${escAss(l.texto)}`), "",
  ].join("\n");
}

/** Subtítulos del plan → líneas con tiempos de la escena resuelta (visible durante toda su duración). */
export function lineasDeSubtitulos(plan: PlanMontaje, resuelto: PlanResuelto): LineaSubtitulo[] {
  const out: LineaSubtitulo[] = [];
  for (const s of plan.subtitulos ?? []) {
    const e = resuelto.escenas.find((x) => x.escenaId === s.escenaId);
    if (e) out.push({ inicioS: e.inicioS, finS: e.inicioS + e.duracionS, texto: s.texto });
  }
  return out;
}

/* ---------- grafo ---------- */

export interface AudioResuelto { archivo: string; inicioS: number; finS: number | null; volumen: number; fundidoEntradaS: number; fundidoSalidaS: number }
export interface EntradaMontaje {
  plan: PlanMontaje;
  resuelto: PlanResuelto;
  /** Una imagen por escena resuelta (mismo orden). */
  imagenes: string[];
  correcciones?: Correccion[] | null;
  audio?: AudioResuelto | null;
  narracion?: { archivo: string; volumen: number } | null;
}

const n3 = (n: number) => Number(n.toFixed(3));

/** Filtros de audio (música recortada con fundidos + narración). `idxMusica`/`idxNarracion`: índices de entrada de ffmpeg. */
export function filtrosAudio(total: number, musica: (AudioResuelto & { idx: number }) | null, narracion: { idx: number; volumen: number } | null): { filtros: string[]; etiqueta: string | null } {
  const filtros: string[] = [];
  const base = "aformat=sample_rates=48000:channel_layouts=stereo";
  if (musica) {
    const fin = musica.finS === null ? Infinity : musica.finS;
    const largo = Math.min(total, fin - musica.inicioS);
    let c = `[${musica.idx}:a]atrim=start=${n3(musica.inicioS)}${Number.isFinite(fin) ? `:end=${n3(Math.min(fin, musica.inicioS + total))}` : `:end=${n3(musica.inicioS + total)}`},asetpts=PTS-STARTPTS,${base},volume=${n3(musica.volumen)}`;
    if (musica.fundidoEntradaS > 0) c += `,afade=t=in:st=0:d=${n3(musica.fundidoEntradaS)}`;
    if (musica.fundidoSalidaS > 0) c += `,afade=t=out:st=${n3(Math.max(0, largo - musica.fundidoSalidaS))}:d=${n3(musica.fundidoSalidaS)}`;
    filtros.push(`${c},apad=whole_dur=${n3(total)}[m]`);
  }
  if (narracion) filtros.push(`[${narracion.idx}:a]atrim=end=${n3(total)},asetpts=PTS-STARTPTS,${base},volume=${n3(narracion.volumen)},apad=whole_dur=${n3(total)}[n]`);
  if (musica && narracion) { filtros.push("[m][n]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[a]"); return { filtros, etiqueta: "[a]" }; }
  if (musica) return { filtros, etiqueta: "[m]" };
  if (narracion) return { filtros, etiqueta: "[n]" };
  return { filtros, etiqueta: null };
}

/** Por encima de esta longitud el grafo se pasa por `-filter_complex_script` (la línea de órdenes de Windows admite ~32 000 caracteres). */
export const UMBRAL_GRAFO_EN_ARCHIVO = 12000;

export interface ArgumentosMontaje { args: string[]; filtro: string; archivos: Record<string, string>; filtroEnArchivo: boolean }

/** Construye los argumentos de ffmpeg (puro: se prueba sin ejecutar). `salida` y `progreso` son rutas/valores finales. */
export function construirArgumentosMontaje(e: EntradaMontaje, salida: string): ArgumentosMontaje {
  const { plan, resuelto: r } = e;
  const n = r.escenas.length;
  if (e.imagenes.length !== n) throw new RangeError("Debe haber una imagen por escena.");
  const args: string[] = ["-hide_banner", "-loglevel", "error", "-y", "-nostdin", "-progress", "pipe:1", "-nostats"];
  for (const img of e.imagenes) args.push("-i", localPath(img));
  const filtros: string[] = [];
  const factor = plan.movimiento === "ninguno" ? 1 : r.ancho > 2000 ? 1.5 : 2;
  const W2 = Math.ceil((r.ancho * factor) / 2) * 2; const H2 = Math.ceil((r.alto * factor) / 2) * 2;
  const cola = r.transicion === "corte" ? 0 : r.transicionFotogramas;
  for (let i = 0; i < n; i++) {
    const N = r.escenas[i].fotogramas + (i < n - 1 ? cola : 0);
    const m = expresionesMovimiento(plan.movimiento, plan.intensidadMovimiento, N, i);
    const c = e.correcciones?.[i];
    const eq = c ? `,eq=gamma=${c.gamma.toFixed(4)}:saturation=${c.saturacion.toFixed(4)}` : "";
    filtros.push(`[${i}:v]scale=${W2}:${H2}:force_original_aspect_ratio=increase:flags=lanczos:out_color_matrix=bt709:out_range=tv,crop=${W2}:${H2},format=yuv420p${eq},zoompan=z='${m.z}':x='${m.x}':y='${m.y}':d=${N}:s=${r.ancho}x${r.alto}:fps=${r.fps},setsar=1,format=yuv420p[v${i}]`);
  }
  let ult = "v0";
  if (n === 1) { /* un solo clip */ }
  else if (r.transicion === "corte") {
    filtros.push(`${r.escenas.map((_, i) => `[v${i}]`).join("")}concat=n=${n}:v=1:a=0[vc]`);
    ult = "vc";
  } else {
    const tipo = r.transicion === "fundido" ? "fade" : "fadeblack";
    let acum = 0;
    for (let i = 1; i < n; i++) {
      acum += r.escenas[i - 1].fotogramas;
      const sal = i === n - 1 ? "vx" : `x${i}`;
      filtros.push(`[${ult}][v${i}]xfade=transition=${tipo}:duration=${n3(r.transicionFotogramas / r.fps)}:offset=${n3(acum / r.fps)}[${sal}]`);
      ult = sal;
    }
  }
  const archivos: Record<string, string> = {};
  const lineas = lineasDeSubtitulos(plan, r);
  if (lineas.length) {
    archivos["subtitulos.ass"] = generarAss(lineas, r.ancho, r.alto);
    filtros.push(`[${ult}]subtitles=filename=subtitulos.ass[vs]`);
    ult = "vs";
  }
  filtros.push(`[${ult}]format=yuv420p[vf]`);
  // audio
  let idx = n;
  let musica: (AudioResuelto & { idx: number }) | null = null;
  let nar: { idx: number; volumen: number } | null = null;
  if (e.audio) { args.push("-i", localPath(e.audio.archivo)); musica = { ...e.audio, idx: idx++ }; }
  if (e.narracion) { args.push("-i", localPath(e.narracion.archivo)); nar = { idx: idx++, volumen: e.narracion.volumen }; }
  const total = r.totalS;
  const fa = filtrosAudio(total, musica, nar);
  filtros.push(...fa.filtros);
  let etiquetaAudio = fa.etiqueta;
  if (!etiquetaAudio) { args.push("-f", "lavfi", "-t", String(n3(total)), "-i", "anullsrc=r=48000:cl=stereo"); etiquetaAudio = `${idx}:a`; }
  const filtro = filtros.join(";\n");
  // En Windows la línea de órdenes admite ~32 000 caracteres: si el grafo es largo se pasa por archivo.
  const enArchivo = filtro.length > UMBRAL_GRAFO_EN_ARCHIVO;
  if (enArchivo) { archivos["grafo.txt"] = filtro; args.push("-filter_complex_script", "grafo.txt"); } else args.push("-filter_complex", filtro);
  const borrador = plan.vistaPrevia;
  args.push("-map", "[vf]", "-map", etiquetaAudio, "-t", String(n3(total)), "-r", String(r.fps),
    "-c:v", "libx264", "-preset", borrador ? "ultrafast" : r.ancho > 2000 ? "fast" : "medium", "-crf", borrador ? "30" : "18", "-pix_fmt", "yuv420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-c:a", "aac", "-b:a", borrador ? "96k" : "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", localPath(salida));
  return { args, filtro, archivos, filtroEnArchivo: enArchivo };
}

/* ---------- render ---------- */

export interface EntradaRenderFfmpeg extends EntradaMontaje {
  workDir: string;
  /** Ruta final del MP4. */
  salida: string;
  ffmpeg?: string;
  ffprobe?: string;
  exec?: Exec;
  lanzar?: LanzarFfmpeg;
  senal?: AbortSignal;
  /** Fracción 0–1 real (segundos de salida escritos / duración total). */
  alProgreso?: (fraccion: number) => void;
}

export interface ResultadoRenderFfmpeg { salida: string; info: ProbeInfo; problemas: string[]; tiempoMs: number; argumentos: string[] }

/** Comprueba que el MP4 cumple el plan (dimensiones, fps, duración ±0,1 s o 2 fotogramas, audio). */
export function verificarSalidaMontaje(r: PlanResuelto, info: ProbeInfo): string[] {
  const p: string[] = [];
  if (info.width !== r.ancho || info.height !== r.alto) p.push(`Dimensiones ${info.width}x${info.height}; se esperaban ${r.ancho}x${r.alto}.`);
  if (Math.abs(info.fps - r.fps) > 0.01) p.push(`FPS ${info.fps}; se esperaban ${r.fps}.`);
  if (Math.abs(info.durationSec - r.totalS) > Math.max(0.1, 2 / r.fps)) p.push(`Duración ${info.durationSec.toFixed(2)} s; se esperaban ${r.totalS.toFixed(2)} s.`);
  if (!info.hasAudio) p.push("El vídeo no tiene pista de audio.");
  return p;
}

export async function renderizarMontajeFfmpeg(e: EntradaRenderFfmpeg): Promise<ResultadoRenderFfmpeg> {
  const ffmpeg = e.ffmpeg ?? "ffmpeg";
  const exec = e.exec ?? execCancelable(e.senal);
  if (e.senal?.aborted) throw new Error("cancelado");
  const cap = await detectarCapacidadesFfmpeg(exec, ffmpeg);
  exigirFiltros(cap, filtrosNecesarios(e.plan, e.resuelto));
  await mkdir(e.workDir, { recursive: true });
  const parcial = join(e.workDir, "montaje-parcial.mp4");
  const a = construirArgumentosMontaje(e, parcial);
  for (const [nombre, contenido] of Object.entries(a.archivos)) await writeFile(join(e.workDir, nombre), contenido, "utf8");
  const t0 = Date.now();
  const total = e.resuelto.totalS;
  const r = await (e.lanzar ?? lanzarFfmpegReal)(ffmpeg, a.args, { cwd: e.workDir, senal: e.senal, alProgresoS: (s) => e.alProgreso?.(Math.min(0.999, s / total)) });
  if (r.cancelado || e.senal?.aborted) { await rm(parcial, { force: true }); throw new Error("cancelado"); }
  if (r.code !== 0) { await rm(parcial, { force: true }); throw new Error(`ffmpeg falló al montar el vídeo (código ${r.code ?? "desconocido"}): ${r.stderr.trim().split("\n").filter(Boolean).slice(-2).join(" ").slice(0, 400) || "sin detalle"}`); }
  const tiempoMs = Date.now() - t0;
  await rename(parcial, e.salida).catch(async () => { await rm(e.salida, { force: true }); await rename(parcial, e.salida); });
  const info = await probeVideo(exec, e.salida, e.ffprobe ?? "ffprobe");
  e.alProgreso?.(1);
  await stat(e.salida);
  return { salida: e.salida, info, problemas: verificarSalidaMontaje(e.resuelto, info), tiempoMs, argumentos: a.args };
}

/**
 * Remotion produce el vídeo con audio silencioso: aquí se le mezcla la música/narración del plan sin recodificar el vídeo
 * (`-c:v copy`). Misma cadena de audio que el render ffmpeg.
 */
export async function mezclarAudioEnVideo(o: { video: string; salida: string; total: number; audio?: AudioResuelto | null; narracion?: { archivo: string; volumen: number } | null; ffmpeg?: string; exec: Exec; senal?: AbortSignal }): Promise<void> {
  const args = ["-hide_banner", "-loglevel", "error", "-y", "-nostdin", "-i", localPath(o.video)];
  let idx = 1;
  let musica: (AudioResuelto & { idx: number }) | null = null;
  let nar: { idx: number; volumen: number } | null = null;
  if (o.audio) { args.push("-i", localPath(o.audio.archivo)); musica = { ...o.audio, idx: idx++ }; }
  if (o.narracion) { args.push("-i", localPath(o.narracion.archivo)); nar = { idx: idx++, volumen: o.narracion.volumen }; }
  const fa = filtrosAudio(o.total, musica, nar);
  if (!fa.etiqueta) throw new RangeError("No hay audio que mezclar.");
  args.push("-filter_complex", fa.filtros.join(";"), "-map", "0:v:0", "-map", fa.etiqueta, "-c:v", "copy", "-t", String(n3(o.total)), "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2", "-movflags", "+faststart", localPath(o.salida));
  const r = await o.exec(o.ffmpeg ?? "ffmpeg", args);
  if (o.senal?.aborted) throw new Error("cancelado");
  if (r.code !== 0) throw new Error(`ffmpeg falló al mezclar el audio: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
}

/* ---------- apoyo al ejecutor ---------- */

/** Duración y presencia de audio de un archivo (ffprobe). Lanza Error si no es un audio legible. */
export async function sondearAudio(exec: Exec, archivo: string, ffprobe = "ffprobe"): Promise<{ duracionS: number; tieneAudio: boolean }> {
  const r = await exec(ffprobe, ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", localPath(archivo)]);
  if (r.code !== 0) throw new Error(`No se pudo leer el archivo de audio: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  let j: { format?: { duration?: string }; streams?: { codec_type?: string }[] };
  try { j = JSON.parse(r.stdout); } catch { throw new Error("ffprobe devolvió una respuesta ilegible para el audio."); }
  const d = Number(j.format?.duration);
  return { duracionS: Number.isFinite(d) ? d : 0, tieneAudio: (j.streams ?? []).some((s) => s.codec_type === "audio") };
}

/**
 * Para Remotion: cada imagen se recorta «cover» a la salida, con el color uniforme aplicado, y se devuelve como data-URI JPEG
 * (calidad alta, q:v 2). Así las props no dependen de rutas del disco ni de `staticFile`.
 */
export async function prepararImagenesRemotion(o: { exec: Exec; ffmpeg?: string; imagenes: string[]; correcciones?: Correccion[] | null; ancho: number; alto: number; dir: string; senal?: AbortSignal }): Promise<string[]> {
  const { readFile } = await import("node:fs/promises");
  await mkdir(o.dir, { recursive: true });
  const out: string[] = [];
  for (let i = 0; i < o.imagenes.length; i++) {
    if (o.senal?.aborted) throw new Error("cancelado");
    const c = o.correcciones?.[i];
    const eq = c ? `,eq=gamma=${c.gamma.toFixed(4)}:saturation=${c.saturacion.toFixed(4)}` : "";
    const destino = join(o.dir, `escena-${i}.jpg`);
    const r = await o.exec(o.ffmpeg ?? "ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", localPath(o.imagenes[i]), "-vf", `scale=${o.ancho}:${o.alto}:force_original_aspect_ratio=increase:flags=lanczos,crop=${o.ancho}:${o.alto}${eq}`, "-frames:v", "1", "-q:v", "2", "-pix_fmt", "yuvj444p", localPath(destino)]);
    if (r.code !== 0) throw new Error(`ffmpeg no pudo preparar la imagen ${i + 1} para Remotion: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    out.push(`data:image/jpeg;base64,${(await readFile(destino)).toString("base64")}`);
    await rm(destino, { force: true });
  }
  return out;
}
