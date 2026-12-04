/*
 * Fase 13 (herramientas): modelo de "capas" y renderizador ffmpeg propio para las tres herramientas de
 * motion graphics (Historias, Publicidad, Animación creativa), como capa SOBRE el motor de ../render.ts.
 *
 * Qué hace: una escena = fondo (color/degradado vertical con geq) + capas ordenadas: texto (drawtext con
 * entradas animadas: aparecer, subir, bajar, izquierda, derecha, zoom, rebote), formas (rectángulo o
 * círculo como sprite lavfi; movimientos fijo, órbita, oscilar, pulso) e imagen (logotipo) + subtítulos
 * ASS opcionales + audio (tono/silencio/archivo, tipo AudioChoice del motor). Las escenas se unen con
 * transiciones xfade/acrossfade (o concat plano). Los constructores devuelven arrays de argumentos
 * (nunca shell). Se reutilizan findFont, quoteFilterValue y AudioChoice de ../render.ts y probeVideo.
 *
 * Decisiones: el texto va con `textfile` + `expansion=none` (igual que el motor: `%` y `\` seguros); una
 * línea por drawtext (drawtext no centra multilínea). Sin fuente no hay drawtext: se lanza un error claro.
 * Integración: renderizarProyecto recibe `exec` inyectado; `workDir` y rutas de imagen deben validarse
 * contra raíces permitidas ANTES (ver publicidad.ts: validarLogotipo).
 * Falta verificar: Windows (fuentes/rutas), resolución final 1080p+, rendimiento con muchas capas.
 */
import { mkdir, writeFile, mkdtemp } from "node:fs/promises";
import { join } from "node:path";
import type { Exec, ProbeInfo } from "../../video/ffmpeg.ts";
import { extractFrameArgs, localPath, probeVideo } from "../../video/ffmpeg.ts";
import { concatScenesArgs, quoteFilterValue } from "../render.ts";
import type { AudioChoice } from "../render.ts";
import type { MotionFormat, Resolution } from "../escenas.ts";
import { anchoTexto } from "./texto.ts";

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];

export type AnimTexto = "ninguna" | "aparecer" | "subir" | "bajar" | "izquierda" | "derecha" | "zoom" | "rebote";
export const ANIMS_TEXTO: AnimTexto[] = ["aparecer", "subir", "bajar", "izquierda", "derecha", "zoom", "rebote"];

export interface CapaTexto {
  tipo: "texto";
  /** Una entrada por línea ya envuelta. */
  lineas: string[];
  tamano: number;
  color: string;
  /** Centro horizontal (px) o borde izquierdo si alinear = "izquierda". */
  x: number;
  /** Borde superior de la primera línea (px). */
  y: number;
  alinear?: "centro" | "izquierda";
  anim: AnimTexto;
  inicio: number;
  fin: number;
  entradaSec?: number;
  salidaSec?: number;
  borde?: number;
  colorBorde?: string;
}

export type MovForma = "fijo" | "orbita" | "oscilar" | "pulso";
export interface CapaForma {
  tipo: "forma";
  forma: "rect" | "circulo";
  ancho: number;
  alto: number;
  color: string;
  opacidad: number;
  /** Centro (px). */
  x: number;
  y: number;
  mov: MovForma;
  radio?: number;
  dx?: number;
  dy?: number;
  periodoSec?: number;
  fase?: number;
  amp?: number;
  inicio: number;
  fin: number;
}

export interface CapaImagen {
  tipo: "imagen";
  ruta: string;
  /** Caja máxima donde cabe la imagen (px); conserva proporción. */
  ancho: number;
  alto: number;
  x: number;
  y: number;
  inicio: number;
  fin: number;
}

export type Capa = CapaTexto | CapaForma | CapaImagen;

export interface EscenaCapas {
  id: string;
  duracionSec: number;
  fondo: { desde: string; hasta?: string };
  capas: Capa[];
  /** Contenido ASS completo (subtítulos); opcional. */
  ass?: string;
  audio?: AudioChoice;
}

export type TipoTransicion = "ninguna" | "fundido" | "deslizar" | "disolver" | "cortina" | "circulo";
const XFADE: Record<Exclude<TipoTransicion, "ninguna">, string> = { fundido: "fade", deslizar: "slideleft", disolver: "dissolve", cortina: "wipeleft", circulo: "circleopen" };
export const TRANSICIONES: TipoTransicion[] = ["ninguna", "fundido", "deslizar", "disolver", "cortina", "circulo"];

export interface ZonaSegura { izq: number; der: number; arriba: number; abajo: number }

export interface ProyectoCapas {
  area: "historias" | "publicidad" | "animacion";
  titulo: string;
  formato: MotionFormat;
  fps: number;
  size: Resolution;
  zonaSegura: ZonaSegura;
  escenas: EscenaCapas[];
  transicion: { tipo: TipoTransicion; duracionSec: number };
}

const num = (x: number) => String(Math.round(x * 1000) / 1000);
const hex = (c: string) => `0x${c.slice(1).toUpperCase()}`;
export const alturaLinea = (tamano: number) => Math.round(tamano * 1.25);

/* ---------- Validación de capas ---------- */

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function validarProyectoCapas(p: ProyectoCapas): string[] {
  const out: string[] = [];
  if (!p.titulo.trim()) out.push("El proyecto necesita un título.");
  if (p.escenas.length === 0) out.push("El proyecto no tiene escenas.");
  if (!Number.isFinite(p.fps) || p.fps < 1 || p.fps > 120) out.push("Los fotogramas por segundo deben estar entre 1 y 120.");
  const ids = new Set<string>();
  p.escenas.forEach((e, i) => {
    const n = i + 1;
    if (!/^[A-Za-z0-9_-]+$/.test(e.id)) out.push(`Escena ${n}: el identificador solo admite letras, números, guion y guion bajo.`);
    if (ids.has(e.id)) out.push(`Escena ${n}: identificador repetido (${e.id}).`);
    ids.add(e.id);
    if (!(e.duracionSec > 0)) out.push(`Escena ${n}: la duración debe ser mayor que 0 s.`);
    if (!COLOR_RE.test(e.fondo.desde) || (e.fondo.hasta !== undefined && !COLOR_RE.test(e.fondo.hasta))) out.push(`Escena ${n}: los colores de fondo deben ser #RRGGBB.`);
    e.capas.forEach((c, j) => {
      const m = `Escena ${n}, capa ${j + 1}`;
      if (!(c.inicio >= 0) || !(c.fin > c.inicio)) out.push(`${m}: tiempos inválidos (${c.inicio} - ${c.fin}).`);
      if (c.tipo === "texto") {
        if (c.lineas.length === 0 || c.lineas.some((l) => !l.trim())) out.push(`${m}: el texto no puede estar vacío.`);
        if (!COLOR_RE.test(c.color)) out.push(`${m}: el color del texto debe ser #RRGGBB.`);
        if (!(c.tamano >= 8)) out.push(`${m}: el tamaño de texto debe ser de al menos 8 px.`);
      } else if (c.tipo === "forma") {
        if (!COLOR_RE.test(c.color)) out.push(`${m}: el color de la forma debe ser #RRGGBB.`);
        if (!(c.ancho >= 1 && c.alto >= 1)) out.push(`${m}: la forma necesita ancho y alto positivos.`);
        if (!(c.opacidad >= 0 && c.opacidad <= 1)) out.push(`${m}: la opacidad debe estar entre 0 y 1.`);
      } else if (!c.ruta.trim()) out.push(`${m}: falta la ruta de la imagen.`);
    });
  });
  const t = p.transicion;
  if (t.tipo !== "ninguna") {
    if (!(t.duracionSec > 0)) out.push("La transición necesita una duración mayor que 0 s.");
    else if (p.escenas.some((e) => e.duracionSec < t.duracionSec * 2)) out.push("Cada escena debe durar al menos el doble que la transición.");
  }
  return out;
}

/** Comprueba (por estimación) que ningún texto se sale de la zona segura. */
export function comprobarTextoDentro(p: ProyectoCapas, familia: "dejavu-negrita" | "dejavu" | "otra" = "dejavu-negrita"): string[] {
  const out: string[] = [];
  const { width: W, height: H } = p.size;
  const z = p.zonaSegura;
  p.escenas.forEach((e, i) => e.capas.forEach((c, j) => {
    if (c.tipo !== "texto") return;
    const ancho = Math.max(...c.lineas.map((l) => anchoTexto(l, c.tamano, familia, c.borde ?? 0)));
    const izq = (c.alinear ?? "centro") === "centro" ? c.x - ancho / 2 : c.x;
    const der = izq + ancho;
    const alto = c.lineas.length * alturaLinea(c.tamano);
    const m = `Escena ${i + 1}, capa ${j + 1} («${c.lineas[0]}»)`;
    if (izq < z.izq - 0.5 || der > W - z.der + 0.5) out.push(`${m}: el texto estimado (${Math.round(ancho)} px) se sale de la zona segura horizontal.`);
    if (c.y < z.arriba - 0.5 || c.y + alto > H - z.abajo + 0.5) out.push(`${m}: el texto se sale de la zona segura vertical.`);
  }));
  return out;
}

/* ---------- Construcción de argumentos ---------- */

export interface ArchivoTexto { ruta: string; contenido: string }

/** Archivos de texto (uno por línea de cada capa de texto) que necesita la escena, con nombres deterministas. */
export function archivosDeTexto(e: EscenaCapas, base: string): ArchivoTexto[] {
  const out: ArchivoTexto[] = [];
  e.capas.forEach((c, i) => {
    if (c.tipo === "texto") c.lineas.forEach((l, k) => out.push({ ruta: `${base}.c${i}l${k}.txt`, contenido: l }));
  });
  return out;
}

function exprFondo(e: EscenaCapas, size: Resolution, fps: number, dur: number): string {
  const { width: W, height: H } = size;
  if (!e.fondo.hasta) return `color=c=${hex(e.fondo.desde)}:s=${W}x${H}:r=${fps}:d=${num(dur)}`;
  const ch = (i: number) => {
    const a = parseInt(e.fondo.desde.slice(1 + 2 * i, 3 + 2 * i), 16);
    const b = parseInt(e.fondo.hasta!.slice(1 + 2 * i, 3 + 2 * i), 16);
    return `${a}+(${b}-${a})*Y/${H - 1}`;
  };
  return `nullsrc=s=${W}x${H}:r=${fps}:d=${num(dur)},format=gbrp,geq=r='${ch(0)}':g='${ch(1)}':b='${ch(2)}'`;
}

function fuenteForma(c: CapaForma, fps: number, dur: number): string {
  const w = Math.max(1, Math.round(c.ancho));
  const h = Math.max(1, Math.round(c.alto));
  const origen = `color=c=${hex(c.color)}:s=${w}x${h}:r=${fps}:d=${num(dur)}`;
  if (c.forma === "rect") return `${origen},format=rgba,colorchannelmixer=aa=${num(c.opacidad)}`;
  return `${origen},format=gbrap,geq=r='r(X,Y)':g='g(X,Y)':b='b(X,Y)':a='if(lt(hypot((X-${num(w / 2)})/${num(w / 2)},(Y-${num(h / 2)})/${num(h / 2)}),1),${num(255 * c.opacidad)},0)'`;
}

function drawtextCapa(c: CapaTexto, k: number, ruta: string, fuente: string, durEscena: number): string {
  const D = c.entradaSec ?? 0.5;
  const S = num(c.inicio);
  const F = num(c.fin);
  const p = `clip((t-${S})/${num(D)},0,1)`;
  const e = `(1-pow(1-${p},2))`;
  const amp = c.tamano * 3;
  let dx = "0";
  let dy = "0";
  let fs = String(Math.round(c.tamano));
  switch (c.anim) {
    case "subir": dy = `${num(amp)}*(1-${e})`; break;
    case "bajar": dy = `(-${num(amp)})*(1-${e})`; break;
    case "izquierda": dx = `(-${num(amp * 2)})*(1-${e})`; break;
    case "derecha": dx = `${num(amp * 2)}*(1-${e})`; break;
    case "zoom": fs = `${Math.round(c.tamano)}*(0.35+0.65*${e})`; dy = `${num(c.tamano * 0.25)}*(1-${e})`; break;
    case "rebote": dy = `(-${num(amp)})*pow(1-${p},2)*abs(cos(${p}*7))`; break;
    default: break;
  }
  const lh = alturaLinea(c.tamano);
  const xBase = (c.alinear ?? "centro") === "centro" ? `${num(c.x)}-text_w/2` : `${num(c.x)}`;
  const entra = c.anim === "ninguna" ? "1" : `clip((t-${S})/0.25,0,1)`;
  const sale = c.fin >= durEscena - 0.01 ? "1" : `clip((${F}-t)/${num(c.salidaSec ?? 0.15)},0,1)`;
  const borde = c.borde ?? Math.max(2, Math.round(c.tamano / 16));
  return `drawtext=fontfile=${quoteFilterValue(fuente)}:textfile=${quoteFilterValue(ruta)}:expansion=none:fontsize='${fs}':fontcolor=${hex(c.color)}:` +
    `borderw=${borde}:bordercolor=${hex(c.colorBorde ?? "#000000")}:x='${xBase}+${dx}':y='${num(c.y + k * lh)}+${dy}':alpha='${entra}*${sale}':enable='between(t,${S},${F})'`;
}

export interface OpcionesEscena {
  size: Resolution;
  fps: number;
  fontFile: string | null;
  /** Prefijo de los archivos de la escena (textos y .ass). */
  base: string;
  /** Duración del clip (puede superar la de la escena para solapar la transición). */
  duracionClip?: number;
  output: string;
}

export function construirArgsEscena(e: EscenaCapas, o: OpcionesEscena): string[] {
  const dur = o.duracionClip ?? e.duracionSec;
  const args = [...BASE, "-f", "lavfi", "-i", exprFondo(e, o.size, o.fps, dur)];
  const filtros: string[] = [];
  let actual = "0:v";
  let entradas = 1;
  let n = 0;
  const siguiente = () => `l${++n}`;
  const archivos = archivosDeTexto(e, o.base);
  let ia = 0;
  e.capas.forEach((c) => {
    if (c.tipo === "texto") {
      if (!o.fontFile) throw new Error("No hay ninguna fuente disponible: no se puede dibujar texto.");
      c.lineas.forEach((_, k) => {
        const sal = siguiente();
        filtros.push(`[${actual}]${drawtextCapa(c, k, archivos[ia++].ruta, o.fontFile!, e.duracionSec)}[${sal}]`);
        actual = sal;
      });
    } else if (c.tipo === "forma") {
      args.push("-f", "lavfi", "-i", fuenteForma(c, o.fps, dur));
      const idx = entradas++;
      let spr = `${idx}:v`;
      let ox = `${num(c.x)}-overlay_w/2`;
      let oy = `${num(c.y)}-overlay_h/2`;
      const per = num(c.periodoSec ?? 2);
      const fase = num(c.fase ?? 0);
      if (c.mov === "pulso") {
        const a = num(c.amp ?? 0.2);
        const f = `(1+${a}*pow(sin(PI*t/${per}+${fase}),2))`;
        filtros.push(`[${idx}:v]scale=w='${num(c.ancho)}*${f}':h='${num(c.alto)}*${f}':eval=frame[s${idx}]`);
        spr = `s${idx}`;
      } else if (c.mov === "orbita") {
        const r = num(c.radio ?? Math.min(c.ancho, c.alto));
        ox = `${num(c.x)}+${r}*cos(2*PI*t/${per}+${fase})-overlay_w/2`;
        oy = `${num(c.y)}+${r}*sin(2*PI*t/${per}+${fase})-overlay_h/2`;
      } else if (c.mov === "oscilar") {
        ox = `${num(c.x)}+${num(c.dx ?? 0)}*sin(2*PI*t/${per}+${fase})-overlay_w/2`;
        oy = `${num(c.y)}+${num(c.dy ?? 0)}*sin(2*PI*t/${per}+${fase})-overlay_h/2`;
      }
      const sal = siguiente();
      filtros.push(`[${actual}][${spr}]overlay=x='${ox}':y='${oy}':eval=frame:enable='between(t,${num(c.inicio)},${num(c.fin)})'[${sal}]`);
      actual = sal;
    } else {
      args.push("-loop", "1", "-framerate", String(o.fps), "-t", num(dur), "-i", localPath(c.ruta));
      const idx = entradas++;
      const amp = Math.round(c.alto * 0.4);
      const p = `clip((t-${num(c.inicio)})/0.6,0,1)`;
      filtros.push(`[${idx}:v]scale=w=${Math.round(c.ancho)}:h=${Math.round(c.alto)}:force_original_aspect_ratio=decrease,format=rgba,fade=t=in:st=${num(c.inicio)}:d=0.5:alpha=1[s${idx}]`);
      const sal = siguiente();
      filtros.push(`[${actual}][s${idx}]overlay=x='${num(c.x)}-overlay_w/2':y='${num(c.y)}-overlay_h/2+${amp}*pow(1-${p},2)':eval=frame:enable='between(t,${num(c.inicio)},${num(c.fin)})'[${sal}]`);
      actual = sal;
    }
  });
  const ruta = (r: string) => quoteFilterValue(r);
  const asspath = `${o.base}.ass`;
  filtros.push(e.ass !== undefined ? `[${actual}]ass=filename=${ruta(asspath)},format=yuv420p[v]` : `[${actual}]format=yuv420p[v]`);
  // Audio
  const au = e.audio ?? { kind: "silencio" as const };
  let vol = 0.2;
  if (au.kind === "tono") {
    vol = au.volume ?? 0.2;
    args.push("-f", "lavfi", "-i", `sine=frequency=${au.frequency ?? 330}:sample_rate=44100:duration=${num(dur)}`);
  } else if (au.kind === "silencio") {
    args.push("-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo:d=${num(dur)}`);
  } else {
    vol = au.volume ?? 1;
    args.push("-t", num(dur), "-i", au.path);
  }
  filtros.push(`[${entradas}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${vol}[a]`);
  return [...args, "-filter_complex", filtros.join(";"), "-map", "[v]", "-map", "[a]", "-t", num(dur),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", String(o.fps), "-c:a", "aac", "-ar", "44100", "-ac", "2", o.output];
}

/** Une clips con xfade/acrossfade. `duraciones` son las nominales; cada clip salvo el último dura +T. */
export function construirArgsTransicion(rutas: string[], duraciones: number[], tipo: Exclude<TipoTransicion, "ninguna">, T: number, output: string): string[] {
  if (rutas.length === 0) throw new RangeError("No hay escenas que unir.");
  if (rutas.length !== duraciones.length) throw new RangeError("Faltan duraciones de escena.");
  const entradas = rutas.flatMap((r) => ["-i", r]);
  const f: string[] = [];
  let vPrev = "0:v";
  let aPrev = "0:a";
  let acum = 0;
  for (let i = 1; i < rutas.length; i++) {
    acum += duraciones[i - 1];
    const v = i === rutas.length - 1 ? "v" : `v${i}`;
    const a = i === rutas.length - 1 ? "a" : `a${i}`;
    f.push(`[${vPrev}][${i}:v]xfade=transition=${XFADE[tipo]}:duration=${num(T)}:offset=${num(acum)}[${v}]`);
    f.push(`[${aPrev}][${i}:a]acrossfade=d=${num(T)}[${a}]`);
    vPrev = v;
    aPrev = a;
  }
  if (rutas.length === 1) { f.push("[0:v]null[v]"); f.push("[0:a]anull[a]"); }
  return [...BASE, ...entradas, "-filter_complex", f.join(";"), "-map", "[v]", "-map", "[a]",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-c:a", "aac", output];
}

/* ---------- Render ---------- */

export interface EntradaRender {
  proyecto: ProyectoCapas;
  workDir: string;
  exec: Exec;
  fontFile: string | null;
  ffmpeg?: string;
  ffprobe?: string;
}

export interface ResultadoRender { output: string; clips: string[]; info: ProbeInfo; problemas: string[] }

export function duracionProyecto(p: ProyectoCapas): number {
  return p.escenas.reduce((a, e) => a + e.duracionSec, 0);
}

export function verificarRender(p: ProyectoCapas, info: ProbeInfo): string[] {
  const out: string[] = [];
  if (info.width !== p.size.width || info.height !== p.size.height) out.push(`Dimensiones ${info.width}x${info.height}; se esperaban ${p.size.width}x${p.size.height}.`);
  if (Math.abs(info.fps - p.fps) > 0.01) out.push(`FPS ${info.fps}; se esperaban ${p.fps}.`);
  const esperado = duracionProyecto(p);
  const tol = (2 * p.escenas.length) / p.fps + 0.15;
  if (Math.abs(info.durationSec - esperado) > tol) out.push(`Duración ${info.durationSec.toFixed(2)} s; se esperaban ${esperado.toFixed(2)} s.`);
  if (!info.hasAudio) out.push("El vídeo no tiene pista de audio.");
  return out;
}

export async function renderizarProyecto(inp: EntradaRender): Promise<ResultadoRender> {
  const p = inp.proyecto;
  const malo = validarProyectoCapas(p);
  if (malo.length) throw new Error(`El proyecto no es válido: ${malo.join(" ")}`);
  const ffmpeg = inp.ffmpeg ?? "ffmpeg";
  await mkdir(inp.workDir, { recursive: true });
  const T = p.transicion.tipo === "ninguna" ? 0 : p.transicion.duracionSec;
  const clips: string[] = [];
  for (let i = 0; i < p.escenas.length; i++) {
    const e = p.escenas[i];
    const base = join(inp.workDir, `escena-${String(i + 1).padStart(2, "0")}`);
    for (const a of archivosDeTexto(e, base)) await writeFile(a.ruta, a.contenido, "utf8");
    if (e.ass !== undefined) await writeFile(`${base}.ass`, e.ass, "utf8");
    const out = `${base}.mp4`;
    const extra = i < p.escenas.length - 1 ? T : 0;
    const r = await inp.exec(ffmpeg, construirArgsEscena(e, { size: p.size, fps: p.fps, fontFile: inp.fontFile, base, duracionClip: e.duracionSec + extra, output: out }));
    if (r.code !== 0) throw new Error(`ffmpeg falló al renderizar la escena ${i + 1}: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    clips.push(out);
  }
  const output = join(inp.workDir, "motion.mp4");
  const args = p.transicion.tipo === "ninguna" || clips.length === 1
    ? concatScenesArgs(clips, output)
    : construirArgsTransicion(clips, p.escenas.map((e) => e.duracionSec), p.transicion.tipo, T, output);
  const r = await inp.exec(ffmpeg, args);
  if (r.code !== 0) throw new Error(`ffmpeg falló al unir las escenas: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  const info = await probeVideo(inp.exec, output, inp.ffprobe ?? "ffprobe");
  return { output, clips, info, problemas: verificarRender(p, info) };
}

/* ---------- Comprobación de fotogramas ---------- */

export interface EstadisticasFotograma { yMin: number; yMax: number; yAvg: number; contraste: number }

/** Extrae un fotograma y mide su luminancia con signalstats. Un fotograma negro/uniforme tiene contraste ~0. */
export async function estadisticasFotograma(exec: Exec, video: string, indice: number, destinoPng: string, ffmpeg = "ffmpeg"): Promise<EstadisticasFotograma> {
  const r = await exec(ffmpeg, extractFrameArgs(video, destinoPng, indice));
  if (r.code !== 0) throw new Error(`No se pudo extraer el fotograma ${indice}: ${r.stderr.trim().split("\n").slice(-1)[0]}`);
  const s = await exec(ffmpeg, ["-hide_banner", "-loglevel", "error", "-i", destinoPng, "-vf", "signalstats,metadata=print:file=-", "-f", "null", "-"]);
  const txt = s.stdout + s.stderr;
  const v = (k: string) => {
    const m = new RegExp(`lavfi\\.signalstats\\.${k}=([0-9.]+)`).exec(txt);
    if (!m) throw new Error(`signalstats no devolvió ${k}.`);
    return Number(m[1]);
  };
  const yMin = v("YMIN");
  const yMax = v("YMAX");
  return { yMin, yMax, yAvg: v("YAVG"), contraste: yMax - yMin };
}

export async function directorioTemporal(prefijo = "nexus-motion-"): Promise<string> {
  const { tmpdir } = await import("node:os");
  return mkdtemp(join(tmpdir(), prefijo));
}
