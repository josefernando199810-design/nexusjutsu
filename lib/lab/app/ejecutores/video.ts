// Aplicación de laboratorio — ejecutores de vídeo de la cola: "editar-video" (ffmpeg REAL: cortar, unir con fundido, velocidad,
// color, igualar color, extraer/quitar audio, redimensionar y efectos por región SIN IA), y los de IA ("crear-video",
// "editar-video-ia", "genjutsu") que dependen de ComfyUI + un modelo de vídeo registrado en la tabla «recursos».
// Honestidad: los de IA devuelven un motivo en disponible() si falta ComfyUI o el modelo (la cola los deja «pendiente de
// validación»); nunca se simula un resultado. El grafo de «crear-video» NO está probado contra un ComfyUI real.
// "editar-video-ia" y "genjutsu" ejecutan un workflow ACTIVO de la Biblioteca como plantilla (plantillas.ts: marcadores
//   {{video}}, {{prompt}}, {{mascara}}, {{ref1}}…); sin plantilla fallan con un mensaje que explica cómo añadirla.
// Depende de: lib/lab/{video,continuidad,largos,edicion}. Todo con rutas generadas por el servidor (nunca del cliente).
import { execFile } from "node:child_process";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { ArchivoSalida, Ejecutor, TrabajoFila } from "../nucleo/trabajos.ts";
import type { MemoryStrategy } from "../../recursos/perfiles.ts";
import type { ContextoEjecutores } from "./index.ts";
import { clienteComfy, conEstrategia, escribirInformeEstrategia, liberarComfy, objectInfo, type InformeEstrategia, type OpcionesComfy } from "./comfy.ts";
import { informeCalidadVideo } from "./calidad.ts";
import { ejecutarEtapasGenjutsu, planEtapasGenjutsu, registrarErrorEtapas, type ComfyEtapas } from "./genjutsu-etapas.ts";
import { crearMotorFragmentosComfy } from "../../motores/adaptadores/fragmento-comfy.ts";
import type { MotorFragmentos } from "../../etapas/fragmentos-contrato.ts";
import { rellenarPlantilla, sinPlantilla, type HerramientaPlantilla, type Valores } from "./plantillas.ts";
import { masksAtTime } from "../../edicion/regiones.ts";
import { union } from "../../edicion/mascaras.ts";
import { buildUnionArgs, type PartePlan } from "../../continuidad/union.ts";
import { planColorChain } from "../../continuidad/color.ts";
import { ARCHIVO_FRAGMENTOS, GeneradorNoDisponible, crearManifiestoFragmentos, guardarManifiestoFragmentos, leerManifiestoFragmentos, regenerarFragmentos, unirDesdeManifiestoCon, type GeneradorFragmento } from "../../continuidad/regeneracion.ts";
import type { InformeUnion } from "../../continuidad/union-completa.ts";
import { sha256Archivo } from "../../modelos/hash.ts";
import { planContinuidad } from "../../continuidad/plan.ts";
import { QUALITY_LADDER, sizeForQuality } from "../../largos/calidades.ts";
import { planLongVideo } from "../../largos/escenas.ts";
import { extractFrameArgs, localPath, nodeExec, probeVideo, type ProbeInfo } from "../../video/ffmpeg.ts";
import { validateRegions, type RegionSpec } from "../../edicion/regiones.ts";
import { encodePNG, rasterShape, shapeAt } from "../../edicion/mascaras.ts";
import { aplicarCortes, detectarClipsCompleto, detectarSilencios, extraerClips, proponerCortes, reencuadreVertical, validarOpcionesSilencio, validarOpcionesClips, validarPuntos, validarTramos, type PuntoInteres, type Tramo } from "../../edicion-inteligente/index.ts";
import type { Exec } from "../../video/ffmpeg.ts";
import { normalizarEntradaCarpeta, resolverRutaEntrada, tipoMedioDe, type EntradaCarpeta } from "../../automatizacion/entradas.ts";
import { leer as leerSecuencia, rutaArchivo as rutaArchivoSecuencia } from "../../secuencia/almacen.ts";
import { grafoImagenAVideo, normalizarFrames, validarGrafoImagenAVideo } from "../../workflows/plantillas-video.ts";
import { createHash } from "node:crypto";

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const VIDEO_ENC = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "14", "-pix_fmt", "yuv420p"];
const ID = /^[\w-]{1,64}$/;
export const SIN_COMFY = "Necesita ComfyUI en marcha con un modelo de vídeo registrado en «Recursos» (pendiente de validación en el PC con GPU).";

export type Efecto = "ia" | "difuminar" | "pixelar" | "color";
export const EFECTOS: Efecto[] = ["ia", "difuminar", "pixelar", "color"];
/** Región del editor: RegionSpec + el efecto con el que se aplica (IA o ffmpeg local). */
export type RegionGuardada = RegionSpec & { efecto: Efecto; intensidad: number };

// ---------- utilidades ----------
const num = (v: unknown, nombre: string, min: number, max: number): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error(`${nombre} debe ser un número entre ${min} y ${max}.`);
  return v;
};
const id = (v: unknown, nombre = "El vídeo"): string => {
  if (typeof v !== "string" || !ID.test(v)) throw new Error(`${nombre} no es válido.`);
  return v;
};
const obj = (v: unknown): Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error("Los parámetros no son válidos.");
  return v as Record<string, unknown>;
};

/** Ejecuta ffmpeg (sin shell) con cancelación. */
export function correrFfmpeg(args: string[], senal?: AbortSignal): Promise<void> {
  return new Promise((ok, mal) => {
    execFile("ffmpeg", [...BASE, ...args], { maxBuffer: 64 * 1024 * 1024, signal: senal }, (e, _o, err) => {
      if (!e) return ok();
      if (senal?.aborted) return mal(new Error("cancelado"));
      mal(new Error(`ffmpeg falló: ${String(err).trim().split("\n").slice(-2).join(" ").slice(0, 400) || "sin detalle"}`));
    });
  });
}
export async function sonda(ruta: string): Promise<ProbeInfo> {
  try { return await probeVideo(nodeExec, ruta); } catch { throw new Error("No se pudo leer el vídeo (¿está dañado o no es un vídeo?)."); }
}
/** Fotograma JPEG del instante t (s) para el editor de regiones. */
export async function fotogramaJpeg(ruta: string, t: number, dirTmp: string): Promise<Uint8Array> {
  await mkdir(dirTmp, { recursive: true });
  const salida = join(dirTmp, `fot-${process.pid}-${Date.now()}-${Math.floor(Math.random() * 1e6)}.jpg`);
  await correrFfmpeg(["-ss", String(Math.max(0, t)), "-i", localPath(ruta), "-frames:v", "1", "-vf", "scale='min(960,iw)':-2", "-q:v", "3", localPath(salida)]);
  const datos = new Uint8Array(await readFile(salida));
  await import("node:fs/promises").then((f) => f.rm(salida, { force: true }));
  return datos;
}
async function resumenSalida(dir: string, nombre: string, mime: string): Promise<ArchivoSalida> {
  return { nombre, mime, bytes: (await stat(join(dir, nombre))).size };
}

// ---------- recursos (tabla «recursos» que escribe la pantalla de modelos) ----------
type FilaRecurso = { name?: string; kind?: string; inventory?: string; usage?: string; physicalPath?: string | null; architecture?: string | null; memory?: { estimatedMB?: number | null; measuredMB?: number | null } };
export async function leerRecursos(datos: string): Promise<FilaRecurso[]> {
  try { const a = JSON.parse(await readFile(join(datos, "tablas", "recursos.json"), "utf8")); return Array.isArray(a) ? a : []; } catch { return []; }
}
const usable = (r: FilaRecurso) => (r.inventory === "instalado" || r.inventory === "verificado") && r.usage !== "desactivado" && r.usage !== "incompatible";
const nombreArchivo = (r: FilaRecurso) => (r.physicalPath ? basename(String(r.physicalPath).replace(/\\/g, "/")) : String(r.name ?? ""));
export async function recursosDeVideo(datos: string) {
  const todos = (await leerRecursos(datos)).filter(usable);
  const de = (k: string) => todos.find((r) => r.kind === k);
  return { modelo: de("diffusion-video"), codificador: de("text-encoder"), vae: de("vae") };
}
/** null si hay ComfyUI y un modelo de vídeo instalado; si no, el motivo. */
export async function motivoSinIA(c: ContextoEjecutores): Promise<string | null> {
  const e = await c.motor().estado();
  if (!e.comfy.ok) return `${SIN_COMFY} (${e.comfy.motivo})`;
  const r = await recursosDeVideo(c.datos);
  if (!r.modelo) return `No hay ningún modelo de vídeo instalado en «Recursos». ${SIN_COMFY}`;
  if (!r.codificador || !r.vae) return "Faltan el codificador de texto o el VAE del modelo de vídeo en «Recursos» (pendiente de validación en el PC).";
  return null;
}
async function motivoSinFfmpeg(c: ContextoEjecutores): Promise<string | null> {
  const e = await c.motor().estado();
  return e.ffmpeg.ok ? null : e.ffmpeg.motivo;
}

// ---------- editar-video (ffmpeg real) ----------
export type OpEditar = "cortar" | "unir" | "igualar-color" | "velocidad" | "color" | "extraer-audio" | "quitar-audio" | "redimensionar" | "region-sin-ia"
  | "detectar-silencios" | "aplicar-cortes" | "reencuadre-vertical" | "proponer-clips" | "extraer-clips";
export const OPS_EDITAR: OpEditar[] = ["cortar", "unir", "igualar-color", "velocidad", "color", "extraer-audio", "quitar-audio", "redimensionar", "region-sin-ia",
  "detectar-silencios", "aplicar-cortes", "reencuadre-vertical", "proponer-clips", "extraer-clips"];
/** Ejecutor de ffmpeg cancelable (mismo contrato que `Exec` de lib/lab/video/ffmpeg.ts) para el módulo de edición inteligente. */
const execCancelable = (senal: AbortSignal): Exec => (cmd, args) => new Promise((ok) => {
  execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, signal: senal }, (e, o, er) => ok({ stdout: String(o), stderr: String(er), code: e ? (typeof (e as { code?: unknown }).code === "number" ? (e as unknown as { code: number }).code : 1) : 0 }));
});
export type ParamsEditar = { op: OpEditar; entradas: string[]; [k: string]: unknown };

export function validarRegionesGuardadas(v: unknown): RegionGuardada[] {
  if (!Array.isArray(v) || v.length > 8) throw new Error("Las regiones deben ser una lista de como máximo 8.");
  return v.map((x) => {
    const o = obj(x) as Record<string, unknown>;
    if (!EFECTOS.includes(o.efecto as Efecto)) throw new Error("Efecto de región no válido.");
    return { ...(o as unknown as RegionSpec), efecto: o.efecto as Efecto, intensidad: num(o.intensidad ?? 0.5, "La intensidad", 0, 1) };
  });
}

export function validarEditar(raw: unknown): ParamsEditar {
  const p = obj(raw);
  const op = p.op as OpEditar;
  if (!OPS_EDITAR.includes(op)) throw new Error("Operación de edición no válida.");
  // `entrada` (objeto) = archivo que entregó una carpeta vigilada (solo lo pone el vigilante); `entrada` (texto) = id de subida, como siempre.
  const deCarpeta: EntradaCarpeta | undefined = p.entrada !== null && typeof p.entrada === "object" && !Array.isArray(p.entrada) ? normalizarEntradaCarpeta(p.entrada) : undefined;
  if (deCarpeta && tipoMedioDe(deCarpeta) !== "video") throw new Error(`«editar-video» necesita un vídeo, pero la carpeta entregó «${deCarpeta.nombre}» (${tipoMedioDe(deCarpeta) ?? "tipo no multimedia"}).`);
  const lista = Array.isArray(p.entradas) ? p.entradas : p.entrada !== undefined && !deCarpeta ? [p.entrada] : [];
  const entradas = lista.map((x) => id(x));
  const varias = op === "unir" || op === "igualar-color";
  if (deCarpeta && !varias && entradas.length) throw new Error("La regla ya fija un vídeo en «entradas»: quítalo para que se use el archivo de la carpeta.");
  const total = entradas.length + (deCarpeta ? 1 : 0);
  if (varias ? total < 2 || total > 8 : total !== 1) throw new Error(varias ? (deCarpeta ? "Con esta operación el archivo de la carpeta se une a otros vídeos: indica en «entradas» entre 1 y 7 más." : "Elige entre 2 y 8 vídeos.") : "Elige un vídeo.");
  const r: ParamsEditar = { op, entradas, ...(deCarpeta ? { entrada: deCarpeta } : {}) };
  switch (op) {
    case "cortar": r.inicio = num(p.inicio, "El inicio", 0, 86400); r.fin = num(p.fin, "El final", 0, 86400); if ((r.fin as number) <= (r.inicio as number)) throw new Error("El final debe ser posterior al inicio."); break;
    case "unir": case "igualar-color": r.fundido = Math.round(num(p.fundido ?? 0, "El fundido", 0, 60)); break;
    case "velocidad": r.factor = num(p.factor, "El factor de velocidad", 0.25, 4); break;
    case "color": r.brillo = num(p.brillo ?? 0, "El brillo", -1, 1); r.contraste = num(p.contraste ?? 1, "El contraste", 0, 3); r.saturacion = num(p.saturacion ?? 1, "La saturación", 0, 3); r.gamma = num(p.gamma ?? 1, "El gamma", 0.1, 4); break;
    case "redimensionar": r.calidad = num(p.calidad, "La calidad", 360, 2160); if (!(QUALITY_LADDER as readonly number[]).includes(r.calidad as number)) throw new Error("Calidad no admitida."); break;
    case "region-sin-ia": {
      const regs = validarRegionesGuardadas(p.regiones);
      if (!regs.length) throw new Error("No hay regiones que aplicar.");
      if (regs.some((x) => x.efecto === "ia")) throw new Error("Esta operación solo aplica efectos sin IA.");
      r.regiones = regs; break;
    }
    case "detectar-silencios": {
      const o = validarOpcionesSilencio({ umbralDb: p.umbralDb as number | undefined, minSeg: p.minSeg as number | undefined });
      r.umbralDb = o.umbralDb; r.minSeg = o.minSeg; r.relleno = num(p.relleno ?? 0.15, "El acolchado", 0, 5); break;
    }
    case "aplicar-cortes": case "extraer-clips": {
      if (p.confirmado !== true) throw new Error("Marca la casilla de aprobación: los cortes solo se aplican si los has revisado.");
      r.confirmado = true; r.tramos = validarTramos(p.tramos, Number.MAX_SAFE_INTEGER, op === "aplicar-cortes" ? "Los cortes" : "Los clips", op === "aplicar-cortes" ? 500 : 50); break;
    }
    case "reencuadre-vertical": {
      r.ancho = num(p.ancho ?? 1080, "El ancho de salida", 2, 4320);
      r.puntos = validarPuntos(p.puntos ?? [], Number.MAX_SAFE_INTEGER);
      r.seguimientoAutomatico = p.seguimientoAutomatico === true; break;
    }
    case "proponer-clips": {
      const o = validarOpcionesClips({ cantidad: p.cantidad as number | undefined, minSeg: p.minSeg as number | undefined, maxSeg: p.maxSeg as number | undefined });
      Object.assign(r, o); break;
    }
    default: break;
  }
  return r;
}

const atempo = (f: number): string => {
  const c: string[] = [];
  while (f > 2) { c.push("atempo=2"); f /= 2; }
  while (f < 0.5) { c.push("atempo=0.5"); f /= 0.5; }
  c.push(`atempo=${f.toFixed(6)}`);
  return c.join(",");
};
const audio = (i: ProbeInfo) => (i.hasAudio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "160k"] : ["-an"]);

/** Filtro de efecto para una región (resolución W×H del vídeo). */
export function filtroEfecto(e: Efecto, intensidad: number, w: number, h: number): string {
  if (e === "difuminar") return `gblur=sigma=${(2 + intensidad * 38).toFixed(2)}`;
  if (e === "pixelar") { const n = 4 + Math.round(intensidad * 60); return `scale=${Math.max(2, Math.floor(w / n))}:${Math.max(2, Math.floor(h / n))}:flags=area,scale=${w}:${h}:flags=neighbor`; }
  if (e === "color") return `eq=saturation=${(1 - intensidad).toFixed(3)}:brightness=${(-0.3 * intensidad).toFixed(3)}`;
  throw new Error("Efecto no aplicable sin IA.");
}

async function regionesSinIa(entrada: string, salida: string, regiones: RegionGuardada[], info: ProbeInfo, dir: string, senal: AbortSignal) {
  const v = validateRegions(regiones, info.durationSec, { userId: "x", canUseReference: () => false });
  if (v.errors.length) throw new Error(v.errors.join(" "));
  const W = info.width, H = info.height;
  const ordenadas = [...regiones].sort((a, b) => a.priority - b.priority || a.id - b.id);
  const args: string[] = ["-i", localPath(entrada)];
  const cadena: string[] = ["[0:v]format=yuv420p[v0]"];
  let k = 0;
  for (const r of ordenadas) {
    if (r.keyframes.length > 1 && JSON.stringify(r.keyframes.map((x) => x.shape)) !== JSON.stringify(r.keyframes.map(() => r.keyframes[0].shape)))
      throw new Error(`Región ${r.id}: el efecto sin IA usa una forma fija; deja un solo fotograma clave.`);
    const mascara = join(dir, `mascara-${r.id}.png`);
    await writeFile(mascara, encodePNG(rasterShape(W, H, shapeAt(r.keyframes, r.start))));
    k++;
    args.push("-loop", "1", "-framerate", String(info.fps), "-t", info.durationSec.toFixed(3), "-i", localPath(mascara));
    const s = r.start.toFixed(3), e = r.end.toFixed(3);
    cadena.push(
      `[v${k - 1}]split[b${k}][o${k}]`,
      `[o${k}]${filtroEfecto(r.efecto, r.intensidad, W, H)},format=yuv420p[e${k}]`,
      `[${k}:v]format=gray[g${k}]`,
      `[e${k}][g${k}]alphamerge[a${k}]`,
      `[b${k}][a${k}]overlay=format=auto:enable='between(t,${s},${e})',format=yuv420p[v${k}]`,
    );
  }
  const fin = W % 2 || H % 2 ? `;[v${k}]scale=trunc(iw/2)*2:trunc(ih/2)*2[fin]` : "";
  args.push("-filter_complex", cadena.join(";") + fin, "-map", fin ? "[fin]" : `[v${k}]`, ...(info.hasAudio ? ["-map", "0:a:0", "-c:a", "aac", "-b:a", "160k"] : ["-an"]), "-t", info.durationSec.toFixed(3), ...VIDEO_ENC, localPath(salida));
  await correrFfmpeg(args, senal);
}

/** Une varios vídeos (normalizados a la resolución/fps del primero), con fundido y, si se pide, igualando el color. */
async function unirVideos(rutas: string[], dir: string, salida: string, fundido: number, igualar: boolean, senal: AbortSignal, progreso: (f: number | null, e?: string) => void) {
  const primero = await sonda(rutas[0]);
  const W = primero.width - (primero.width % 2), H = primero.height - (primero.height % 2);
  const fps = Math.round(primero.fps * 1000) / 1000;
  const norm: string[] = [];
  const frames: number[] = [];
  for (let i = 0; i < rutas.length; i++) {
    progreso(0.1 + (0.5 * i) / rutas.length, `Preparando vídeo ${i + 1} de ${rutas.length}`);
    const o = join(dir, `norm-${i}.mp4`);
    await correrFfmpeg(["-i", localPath(rutas[i]), "-vf", `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p`, "-an", ...VIDEO_ENC, localPath(o)], senal);
    norm.push(o);
    frames.push((await sonda(o)).frames);
  }
  if (fundido > 0 && frames.some((n) => n <= fundido)) throw new Error(`El fundido (${fundido} fotogramas) debe ser menor que cada vídeo (el más corto tiene ${Math.min(...frames)}).`);
  let registros: unknown = null;
  let filtros: (string | null)[] = norm.map(() => null);
  if (igualar) {
    progreso(0.65, "Midiendo el color de cada vídeo");
    const reg = await planColorChain(nodeExec, norm.map((f, i) => ({ id: `v${i + 1}`, file: f, frames: frames[i], overlapFrames: fundido, continuesScene: true })));
    registros = reg;
    filtros = reg.map((x) => x?.filtro ?? null);
  }
  const partes: PartePlan[] = norm.map((f, i) => ({ path: f, frames: frames[i], overlapFrames: i === 0 ? 0 : fundido, transicion: i > 0 && fundido > 0 ? "fundido" : "corte", colorFilter: filtros[i] }));
  progreso(0.75, "Uniendo");
  await correrFfmpeg(buildUnionArgs(partes, salida, fps).args.slice(BASE.length), senal);
  return registros;
}

/** Operaciones de «edición inteligente» (lib/lab/edicion-inteligente): ffmpeg REAL; las propuestas se guardan como JSON y NO se aplican solas. */
async function ejecutarInteligente(p: ParamsEditar, entrada: string, dir: string, senal: AbortSignal, progreso: (f: number | null, e?: string) => void): Promise<ArchivoSalida[]> {
  const exec = execCancelable(senal);
  const raices = [dirname(entrada), dir];
  const json = async (nombre: string, datos: unknown) => { await writeFile(join(dir, nombre), JSON.stringify(datos, null, 1)); return resumenSalida(dir, nombre, "application/json"); };
  try {
    switch (p.op) {
      case "detectar-silencios": {
        progreso(0.2, "Detectando silencios");
        const det = await detectarSilencios(exec, raices, entrada, { umbralDb: p.umbralDb as number, minSeg: p.minSeg as number });
        const propuesta = proponerCortes(det.silencios, det.duracionSeg, { relleno: p.relleno as number });
        return [await json("propuesta-cortes.json", { ...propuesta, silenciosDetectados: det.silencios, umbralDb: det.umbralDb, minSeg: det.minSeg })];
      }
      case "aplicar-cortes": {
        progreso(0.2, "Aplicando los cortes aprobados");
        await aplicarCortes(exec, raices, entrada, join(dir, "salida.mp4"), p.tramos as Tramo[], { confirmado: p.confirmado === true });
        return [await resumenSalida(dir, "salida.mp4", "video/mp4")];
      }
      case "reencuadre-vertical": {
        progreso(0.2, "Reencuadrando a 9:16");
        const r = await reencuadreVertical(exec, raices, entrada, join(dir, "salida.mp4"), { ancho: p.ancho as number, puntos: p.puntos as PuntoInteres[], seguimientoAutomatico: p.seguimientoAutomatico === true });
        return [await resumenSalida(dir, "salida.mp4", "video/mp4"), await json("reencuadre.json", r)];
      }
      case "proponer-clips": {
        progreso(0.2, "Buscando cortes de escena y pausas");
        return [await json("propuesta-clips.json", await detectarClipsCompleto(exec, raices, entrada, { cantidad: p.cantidad as number, minSeg: p.minSeg as number, maxSeg: p.maxSeg as number }))];
      }
      default: { // extraer-clips
        progreso(0.2, "Extrayendo los clips aprobados");
        const r = await extraerClips(exec, raices, entrada, dir, p.tramos as Tramo[], { confirmado: p.confirmado === true });
        return Promise.all(r.clips.map((c) => resumenSalida(dir, basename(c.archivo), "video/mp4")));
      }
    }
  } catch (e) {
    if (senal.aborted) throw new Error("cancelado");
    throw e;
  }
}

async function ejecutarEditar(t: TrabajoFila, dir: string, senal: AbortSignal, progreso: (f: number | null, e?: string) => void, c: ContextoEjecutores): Promise<ArchivoSalida[]> {
  const p = validarEditar(t.parametros);
  // Archivo de una carpeta vigilada: ruta real verificada (dueño, área de entradas, sha256); va PRIMERO si la operación une varios vídeos.
  const deCarpeta = p.entrada as EntradaCarpeta | undefined;
  const rutas = [...(deCarpeta ? [await resolverRutaEntrada(c.datos, t.ownerId, deCarpeta, c.rutaSubida)] : []), ...(await Promise.all(p.entradas.map((x) => c.rutaSubida(t.ownerId, x))))];
  const entrada = rutas[0];
  const mp4 = join(dir, "salida.mp4");
  const salidas: ArchivoSalida[] = [];
  progreso(0.05, "Leyendo el vídeo");
  if (p.op === "unir" || p.op === "igualar-color") {
    const reg = await unirVideos(rutas, dir, mp4, p.fundido as number, p.op === "igualar-color", senal, progreso);
    salidas.push(await resumenSalida(dir, "salida.mp4", "video/mp4"));
    if (reg) { await writeFile(join(dir, "informe-color.json"), JSON.stringify(reg, null, 1)); salidas.push(await resumenSalida(dir, "informe-color.json", "application/json")); }
    return salidas;
  }
  if (["detectar-silencios", "aplicar-cortes", "reencuadre-vertical", "proponer-clips", "extraer-clips"].includes(p.op)) return ejecutarInteligente(p, entrada, dir, senal, progreso);
  const info = await sonda(entrada);
  progreso(0.2, "Procesando con ffmpeg");
  const ent = ["-i", localPath(entrada)];
  switch (p.op) {
    case "cortar": {
      const ini = p.inicio as number, fin = p.fin as number;
      if (ini >= info.durationSec) throw new Error(`El inicio (${ini} s) está fuera del vídeo (${info.durationSec.toFixed(2)} s).`);
      await correrFfmpeg([...ent, "-ss", String(ini), "-t", String(Math.min(fin, info.durationSec) - ini), "-map", "0:v:0", ...audio(info), ...VIDEO_ENC, localPath(mp4)], senal); break;
    }
    case "velocidad": {
      const f = p.factor as number;
      await correrFfmpeg([...ent, "-map", "0:v:0", "-filter:v", `setpts=PTS/${f}`, ...(info.hasAudio ? ["-map", "0:a:0", "-filter:a", atempo(f), "-c:a", "aac"] : ["-an"]), ...VIDEO_ENC, localPath(mp4)], senal); break;
    }
    case "color":
      await correrFfmpeg([...ent, "-map", "0:v:0", "-vf", `eq=brightness=${p.brillo}:contrast=${p.contraste}:saturation=${p.saturacion}:gamma=${p.gamma}`, ...audio(info), ...VIDEO_ENC, localPath(mp4)], senal); break;
    case "redimensionar": {
      const s = sizeForQuality(info, p.calidad as number);
      await correrFfmpeg([...ent, "-map", "0:v:0", "-vf", `scale=${s.width}:${s.height}:flags=lanczos`, ...audio(info), ...VIDEO_ENC, localPath(mp4)], senal); break;
    }
    case "quitar-audio":
      await correrFfmpeg([...ent, "-map", "0:v:0", "-an", ...VIDEO_ENC, localPath(mp4)], senal); break;
    case "extraer-audio": {
      if (!info.hasAudio) throw new Error("Este vídeo no tiene pista de audio.");
      await correrFfmpeg([...ent, "-vn", "-map", "0:a:0", "-c:a", "aac", "-b:a", "192k", localPath(join(dir, "audio.m4a"))], senal);
      return [await resumenSalida(dir, "audio.m4a", "audio/mp4")];
    }
    case "region-sin-ia":
      await regionesSinIa(entrada, mp4, p.regiones as RegionGuardada[], info, dir, senal); break;
    default: throw new Error("Operación no válida.");
  }
  return [await resumenSalida(dir, "salida.mp4", "video/mp4")];
}

// ---------- estrategia de memoria (reintento tras falta de memoria) ----------
type ConEstrategia = { estrategia?: MemoryStrategy; intento?: number };
/**
 * Pasa `ctx.estrategia`/`ctx.intento` a cada llamada a ComfyUI (`conEstrategia`) y recoge lo aplicado / no aplicado. `salidas()` devuelve
 * `estrategia-memoria.json` SOLO si hubo estrategia (intento > 1 o estrategia no nativa: nivel > 0, VAE por teselas, otra precisión o
 * descarga entre etapas); en el primer intento sin estrategia no añade nada y el comportamiento y las salidas no cambian.
 */
export function recolectorEstrategia(x: ConEstrategia) {
  const informes: InformeEstrategia[] = [];
  const e = x.estrategia;
  const hubo = (x.intento ?? 1) > 1 || (!!e && (e.level > 0 || e.perJobLevers.vaeTiling || e.perJobLevers.unloadBetweenStages || e.perJobLevers.weightsPrecision !== "native"));
  return {
    opciones: (o: OpcionesComfy): OpcionesComfy => conEstrategia(x, o, (i) => { informes.push(i); }),
    async salidas(dir: string): Promise<ArchivoSalida[]> {
      if (!hubo || !informes.length) return [];
      const unico = (f: (i: InformeEstrategia) => string[]) => [...new Set(informes.flatMap(f))];
      const junto: InformeEstrategia = { nivel: informes[0].nivel, intento: informes[0].intento, aplicado: unico((i) => i.aplicado), noAplicado: unico((i) => i.noAplicado), requiereReinicio: unico((i) => i.requiereReinicio) };
      return [await escribirInformeEstrategia(dir, junto)];
    },
  };
}

// ---------- crear-video (IA) ----------
export const ESTILOS = ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"] as const;
export const CALIDADES_CREAR = [360, 480, 720, 1080] as const;
/**
 * Imagen inicial OPCIONAL de «crear-video» (imagen→vídeo, p. ej. «Animar escena»): una subida propia o la versión de una escena de una
 * secuencia propia. Se resuelve y valida SIEMPRE en el servidor con el dueño del trabajo (nunca una ruta del cliente).
 */
export type ImagenInicial = { tipo: "subida"; id: string } | { tipo: "secuencia"; secuenciaId: string; escenaId: string; version: number };
export type ParamsCrear = {
  prompt: string; negativo: string; estilo: (typeof ESTILOS)[number]; calidad: number; duracion: number; fps: number;
  escenas: string[]; referencias: string[]; memoria: "bajo" | "medio" | "alto"; semilla: number | null;
  imagenInicial?: ImagenInicial;
};
export function validarImagenInicial(v: unknown): ImagenInicial {
  const o = obj(v);
  if (o.tipo === "subida") return { tipo: "subida", id: id(o.id, "La imagen inicial") };
  if (o.tipo === "secuencia") {
    const version = o.version;
    if (typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > 99999) throw new Error("La versión de la escena no es válida.");
    return { tipo: "secuencia", secuenciaId: id(o.secuenciaId, "La secuencia"), escenaId: id(o.escenaId, "La escena"), version };
  }
  throw new Error("La imagen inicial debe ser una subida propia o una escena de una secuencia propia.");
}
/** Escenas admitidas por vídeo (decisión del usuario): 5 por defecto en el formulario, ampliable hasta 12. Sin escenas = una sola. */
export const MAX_ESCENAS = 12;
export function validarCrear(raw: unknown): ParamsCrear {
  const p = obj(raw);
  const texto = (v: unknown, n: string, max: number, oblig: boolean) => {
    const s = typeof v === "string" ? v.trim() : "";
    if (oblig && !s) throw new Error(`Escribe ${n}.`);
    if (s.length > max) throw new Error(`${n[0].toUpperCase() + n.slice(1)} es demasiado largo (máx. ${max} caracteres).`);
    return s;
  };
  const prompt = texto(p.prompt, "el prompt", 2000, true);
  const estilo = (p.estilo ?? "Auto") as ParamsCrear["estilo"];
  if (!ESTILOS.includes(estilo)) throw new Error("Estilo no válido.");
  const calidad = num(p.calidad ?? 720, "La calidad", 360, 1080);
  if (!(CALIDADES_CREAR as readonly number[]).includes(calidad)) throw new Error("Calidad no válida (360, 480, 720 o 1080).");
  const duracion = num(p.duracion ?? 5, "La duración", 1, 300);
  const fps = Math.round(num(p.fps ?? 24, "Los fotogramas por segundo", 8, 30));
  const escenas = (Array.isArray(p.escenas) ? p.escenas : []).map((e) => texto(e, "la escena", 500, false)).filter(Boolean);
  if (escenas.length > MAX_ESCENAS) throw new Error(`Máximo ${MAX_ESCENAS} escenas (has indicado ${escenas.length}).`);
  const referencias = (Array.isArray(p.referencias) ? p.referencias : []).map((x) => id(x, "Una referencia"));
  if (referencias.length > 4) throw new Error("Máximo 4 referencias.");
  const memoria = (p.memoria ?? "medio") as ParamsCrear["memoria"];
  if (!["bajo", "medio", "alto"].includes(memoria)) throw new Error("Perfil de memoria no válido.");
  const semilla = p.semilla === null || p.semilla === undefined || p.semilla === "" ? null : Math.round(num(p.semilla, "La semilla", 0, 2 ** 31));
  const imagenInicial = p.imagenInicial === undefined || p.imagenInicial === null ? undefined : validarImagenInicial(p.imagenInicial);
  return { prompt, negativo: texto(p.negativo, "el prompt negativo", 1000, false), estilo, calidad, duracion, fps, escenas, referencias, memoria, semilla, ...(imagenInicial ? { imagenInicial } : {}) };
}

/** Imagen inicial resuelta: ruta absoluta del archivo (dentro de las subidas o de la carpeta de la secuencia del dueño) y su aspecto. */
export type ImagenInicialResuelta = { ruta: string; ext: "png" | "jpg" | "webp"; aspecto: { width: number; height: number }; origen: string };
const EXT_IMAGEN = /\.(png|jpe?g|webp)$/i;
export async function resolverImagenInicial(c: ContextoEjecutores, ownerId: string, ini: ImagenInicial): Promise<ImagenInicialResuelta> {
  if (ini.tipo === "subida") {
    const ruta = await c.rutaSubida(ownerId, ini.id); // la propia comprobación de dueño de las subidas
    const m = EXT_IMAGEN.exec(ruta);
    if (!m) throw new Error("La imagen inicial no es una imagen (PNG, JPEG o WebP).");
    return { ruta, ext: m[1].toLowerCase().replace("jpeg", "jpg") as "jpg", aspecto: { width: 16, height: 9 }, origen: `subida ${ini.id}` };
  }
  const sec = await leerSecuencia(c.datos, ownerId, ini.secuenciaId); // lee solo de <datos>/secuencias/<dueño>/: lo ajeno no existe
  if (!sec) throw new Error("La secuencia de la imagen inicial no existe o no es tuya.");
  const esc = sec.escenas.find((e) => e.id === ini.escenaId);
  if (!esc) throw new Error("La escena de la imagen inicial no existe en esa secuencia.");
  const ver = esc.versiones.find((v) => v.n === ini.version);
  if (!ver) throw new Error(`La escena no tiene la versión v${ini.version}.`);
  const ruta = rutaArchivoSecuencia(c.datos, ownerId, sec.id, ver.archivo);
  const bytes = await readFile(ruta).catch(() => { throw new Error("No se pudo leer la imagen de la escena (¿se borró?)."); });
  if (createHash("sha256").update(bytes).digest("hex") !== ver.sha256) throw new Error("La imagen de la escena no coincide con su huella (sha256): el archivo cambió y no se usa.");
  const [w, h] = sec.aspecto.split(":").map(Number);
  return { ruta, ext: ver.archivo.split(".").pop() as "png", aspecto: w > 0 && h > 0 ? { width: w, height: h } : { width: 16, height: 9 }, origen: `escena ${esc.orden} (v${ver.n}) de «${sec.titulo}»` };
}
/** Plan por fragmentos + contrato de continuidad (puro). Las escenas dividen la duración a partes iguales. */
export function planCrear(p: ParamsCrear, modelo: { nombre: string; maxFrames?: number }) {
  const cuts = Array.from({ length: Math.max(0, p.escenas.length - 1) }, (_, i) => ((i + 1) * p.duracion) / p.escenas.length);
  const plan = planLongVideo({ duration: p.duracion, fps: p.fps, cuts, modelLimits: { model: modelo.nombre, version: "1", maxFrames: modelo.maxFrames ?? 81 }, memoryProfile: p.memoria, baseSeed: p.semilla ?? undefined, references: p.referencias });
  const porFragmento: Record<string, string> = {};
  if (p.escenas.length) for (const f of plan.fragments) porFragmento[f.id] = `${p.prompt}. ${p.escenas[Math.min(f.sceneIndex, p.escenas.length - 1)]}`;
  const contratos = planContinuidad(plan.fragments, { prompt: p.prompt, promptsPorFragmento: porFragmento, sufijoContinuidad: "Continúa la misma escena sin cambios bruscos de personajes, color ni iluminación." });
  return { plan, contratos };
}

const redondea16 = (n: number) => Math.max(16, Math.round(n / 16) * 16);
/** Grafo API de ComfyUI para un fragmento (Wan 2.x con nodos del núcleo). NO PROBADO contra ComfyUI real. */
export function grafoFragmento(o: { unet: string; clip: string; vae: string; prompt: string; negativo: string; ancho: number; alto: number; frames: number; fps: number; semilla: number; imagenInicial?: string }): Record<string, unknown> {
  const g: Record<string, unknown> = {
    "1": { class_type: "UNETLoader", inputs: { unet_name: o.unet, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: o.clip, type: "wan" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: o.vae } },
    "4": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["2", 0] } },
    "5": { class_type: "CLIPTextEncode", inputs: { text: o.negativo, clip: ["2", 0] } },
  };
  if (o.imagenInicial) {
    g["6"] = { class_type: "LoadImage", inputs: { image: o.imagenInicial } };
    g["7"] = { class_type: "WanImageToVideo", inputs: { positive: ["4", 0], negative: ["5", 0], vae: ["3", 0], width: o.ancho, height: o.alto, length: o.frames, batch_size: 1, start_image: ["6", 0] } };
  } else g["7"] = { class_type: "EmptyHunyuanLatentVideo", inputs: { width: o.ancho, height: o.alto, length: o.frames, batch_size: 1 } };
  const pos = o.imagenInicial ? ["7", 0] : ["4", 0], neg = o.imagenInicial ? ["7", 1] : ["5", 0], lat = o.imagenInicial ? ["7", 2] : ["7", 0];
  g["8"] = { class_type: "KSampler", inputs: { model: ["1", 0], positive: pos, negative: neg, latent_image: lat, seed: o.semilla, steps: 20, cfg: 5, sampler_name: "uni_pc", scheduler: "simple", denoise: 1 } };
  g["9"] = { class_type: "VAEDecode", inputs: { samples: ["8", 0], vae: ["3", 0] } };
  g["10"] = { class_type: "CreateVideo", inputs: { images: ["9", 0], fps: o.fps } };
  g["11"] = { class_type: "SaveVideo", inputs: { video: ["10", 0], filename_prefix: "nexus-lab/frag", format: "mp4", codec: "h264" } };
  return g;
}

/** Parámetros guardados por fragmento en `fragmentos-manifiesto.json` (lo que hace falta para REGENERARLO sin repetir el plan entero). */
type ParamsFragmento = { prompt: string; negativo: string; estilo: string; semilla: number; frames: number; fps: number; ancho: number; alto: number; modo: string; continuaDe: string | null; indiceReferencia: number | null; archivoReferencia: string | null;
  /** Solo si el fragmento arranca de una imagen inicial (imagen→vídeo): archivo copiado en la carpeta del trabajo, para poder REGENERARLO con la misma imagen. */
  imagenInicialArchivo?: string | null };

/** Genera UN fragmento con ComfyUI y lo escribe en `salida`. NO PROBADO contra ComfyUI real (sin GPU aquí). */
async function generarFragmentoComfy(o: {
  cli: ReturnType<typeof clienteComfy>; modelo: FilaRecurso; codificador: FilaRecurso; vae: FilaRecurso; trabajoId: string; dir: string; senal: AbortSignal;
  memoria: ReturnType<typeof recolectorEstrategia>; progreso: (fr: number | null, e?: string) => void; params: ParamsFragmento; previo: string | null; salida: string;
  /** Validación previa del grafo contra el /object_info (solo imagen→vídeo): lanza si no se puede enviar. */
  validarGrafo?: (grafo: Record<string, unknown>) => Promise<void>;
}): Promise<void> {
  const { params: q } = o;
  let entradas: { nombre: string; ruta: string }[] | undefined, imagenInicial: string | undefined;
  if (q.modo === "continuar" && o.previo && q.archivoReferencia && q.indiceReferencia !== null) {
    const png = join(o.dir, q.archivoReferencia);
    await correrFfmpeg(extractFrameArgs(o.previo, png, q.indiceReferencia).slice(BASE.length), o.senal);
    imagenInicial = `${o.trabajoId}_${q.archivoReferencia}`;
    entradas = [{ nombre: imagenInicial, ruta: png }];
  }
  const prompt = `${q.estilo !== "Auto" ? `${q.estilo}. ` : ""}${q.prompt}`;
  let grafo: Record<string, unknown>;
  if (q.imagenInicialArchivo) {
    // Imagen→vídeo (plantilla de workflows/plantillas-video.ts): la imagen inicial se sube a ComfyUI y el grafo se valida con el /object_info real.
    const nombre = `${o.trabajoId}_inicial.${q.imagenInicialArchivo.split(".").pop()}`;
    entradas = [{ nombre, ruta: join(o.dir, q.imagenInicialArchivo) }];
    grafo = grafoImagenAVideo({ unet: nombreArchivo(o.modelo), clip: nombreArchivo(o.codificador), vae: nombreArchivo(o.vae), prompt, negativo: q.negativo, imagen: nombre, ancho: q.ancho, alto: q.alto, frames: q.frames, fps: q.fps, semilla: q.semilla });
    await o.validarGrafo?.(grafo);
  } else grafo = grafoFragmento({ unet: nombreArchivo(o.modelo), clip: nombreArchivo(o.codificador), vae: nombreArchivo(o.vae), prompt, negativo: q.negativo, ancho: q.ancho, alto: q.alto, frames: q.frames, fps: q.fps, semilla: q.semilla, imagenInicial });
  const sal = await o.cli.ejecutar(grafo, o.memoria.opciones({ senal: o.senal, entradas, progreso: o.progreso }));
  const video = sal.find((s) => s.mime.startsWith("video/"));
  if (!video) throw new Error("ComfyUI no devolvió un vídeo para el fragmento.");
  await writeFile(o.salida, video.datos);
}

const cortesDeInforme = (u: InformeUnion) => u.costuras.map((x) => x.segundos);

async function ejecutarCrear(t: TrabajoFila, dir: string, senal: AbortSignal, progreso: (f: number | null, e?: string) => void, c: ContextoEjecutores, est: ConEstrategia = {}): Promise<ArchivoSalida[]> {
  const p = validarCrear(t.parametros);
  const memoria = recolectorEstrategia(est);
  const r = await recursosDeVideo(c.datos);
  if (!r.modelo || !r.codificador || !r.vae) throw new Error("Faltan recursos de vídeo en «Recursos».");
  const { plan, contratos } = planCrear(p, { nombre: String(r.modelo.name ?? "modelo") });
  const url = (await c.ajustes()).comfyUrl;
  const cli = clienteComfy(url);
  // Imagen inicial opcional (imagen→vídeo): se resuelve y valida aquí con el dueño del trabajo y se copia a la carpeta del trabajo.
  const inicial = p.imagenInicial ? await resolverImagenInicial(c, t.ownerId, p.imagenInicial) : null;
  let imagenInicialArchivo: string | null = null;
  if (inicial) {
    imagenInicialArchivo = `imagen-inicial.${inicial.ext}`;
    await writeFile(join(dir, imagenInicialArchivo), await readFile(inicial.ruta));
  }
  const tam = sizeForQuality(inicial?.aspecto ?? { width: 16, height: 9 }, p.calidad);
  const ancho = redondea16(tam.width), alto = redondea16(tam.height);
  const archivos: string[] = [];
  const guardados: ParamsFragmento[] = [];
  for (const [i, f] of plan.fragments.entries()) {
    const k = contratos[i];
    const base = i / plan.fragments.length, parte = 1 / plan.fragments.length;
    progreso(base, `Fragmento ${i + 1} de ${plan.fragments.length}`);
    const ref = k.modo === "continuar" ? k.referencias[0] : undefined;
    const idxPrevio = ref ? plan.fragments.findIndex((x) => x.id === ref.deFragmentoId) : -1;
    const q: ParamsFragmento = { prompt: k.prompt, negativo: p.negativo, estilo: p.estilo, semilla: k.semilla ?? Math.floor(Math.random() * 2 ** 31), frames: f.frames, fps: p.fps, ancho, alto, modo: k.modo,
      continuaDe: ref ? ref.deFragmentoId : null, indiceReferencia: ref ? ref.indiceLocal : null, archivoReferencia: ref ? ref.archivo : null };
    // Solo el PRIMER fragmento arranca de la imagen inicial; los siguientes continúan desde el último fotograma del anterior (como siempre).
    if (i === 0 && imagenInicialArchivo) { q.imagenInicialArchivo = imagenInicialArchivo; q.modo = "inicial"; }
    const ruta = join(dir, `${f.id}.mp4`);
    await generarFragmentoComfy({ cli, modelo: r.modelo, codificador: r.codificador, vae: r.vae, trabajoId: t.id, dir, senal, memoria, params: q, previo: idxPrevio >= 0 ? archivos[idxPrevio] : null, salida: ruta, validarGrafo: validadorGrafo(c),
      progreso: (fr, e) => progreso(fr === null ? null : base + parte * fr, e ?? `Fragmento ${i + 1}`) });
    archivos.push(ruta);
    guardados.push(q);
  }
  progreso(0.95, "Uniendo fragmentos");
  const infos = await Promise.all(archivos.map(sonda));
  // Manifiesto por fragmento (sha256, rango, parámetros, estado): permite aprobar/rechazar y regenerar SOLO algunos sin tocar el resto.
  const m = await crearManifiestoFragmentos(dir, { trabajoId: t.id, ownerId: t.ownerId, fps: p.fps, fragmentos: plan.fragments.map((f, i) => ({
    id: f.id, archivo: `${f.id}.mp4`, frames: infos[i].frames, usefulFrames: Math.min(f.usefulFrames, infos[i].frames), overlapFrames: f.overlapFrames, continuesScene: contratos[i].modo === "continuar",
    transicion: contratos[i].transicion === "fundido" ? "fundido" as const : "corte" as const, parametros: guardados[i] as unknown as Record<string, unknown> })) });
  const u = await unirDesdeManifiestoCon({ igualarColor: contratos.some((k) => k.igualarColor) })(dir, m);
  if (!u) throw new Error("No se pudo unir los fragmentos.");
  m.union = { archivo: "salida.mp4", sha256: await sha256Archivo(join(dir, "salida.mp4")), generadoEn: new Date().toISOString(), desactualizada: false };
  await guardarManifiestoFragmentos(dir, m);
  await writeFile(join(dir, "plan.json"), JSON.stringify({ plan, contratos }, null, 1));
  const extraAnimar: ArchivoSalida[] = [];
  if (inicial) {
    // Constancia honesta de qué se usó y qué no se pudo comprobar (el modelo debe ser de imagen→vídeo; no se puede saber desde aquí).
    const avisos = [`Imagen inicial: ${inicial.origen}; solo el primer fragmento arranca de ella (WanImageToVideo.start_image).`, ...(/i2v|image.?to.?video|flf2v|ti2v/i.test(nombreArchivo(r.modelo)) ? [] : [`El modelo «${nombreArchivo(r.modelo)}» no declara ser de imagen→vídeo en su nombre: si ComfyUI falla o ignora la imagen, instala un modelo Wan I2V.`]),
      ...(normalizarFrames(plan.fragments[0].frames) !== plan.fragments[0].frames ? [`El primer fragmento se ajustó a ${normalizarFrames(plan.fragments[0].frames)} fotogramas (el nodo trabaja con 4n+1).`] : [])];
    await writeFile(join(dir, "animar.json"), JSON.stringify({ version: 1, imagenInicial: p.imagenInicial, archivo: imagenInicialArchivo, ancho, alto, avisos }, null, 1));
    extraAnimar.push(await resumenSalida(dir, "animar.json", "application/json"));
  }
  progreso(0.98, "Comprobando la calidad");
  // Sin gancho `reintentar` a propósito: el reintento de un tramo lo decide la persona (aceptar la propuesta marca fragmentos y «Regenerar los
  // seleccionados» los rehace en un trabajo aparte, «regenerar-fragmentos»). Las uniones son cortes legítimos para el detector de escenas.
  const calidad = await informeCalidadVideo(dir, "salida.mp4", { cortesEsperados: cortesDeInforme(u.informe) });
  return [await resumenSalida(dir, "salida.mp4", "video/mp4"), await resumenSalida(dir, "plan.json", "application/json"), await resumenSalida(dir, "union.json", "application/json"), await resumenSalida(dir, ARCHIVO_FRAGMENTOS, "application/json"), calidad.salida, ...extraAnimar, ...(await memoria.salidas(dir))];
}

/** Validación previa de un grafo imagen→vídeo contra el /object_info del ComfyUI conectado (sin /object_info: solo estructura, ComfyUI revisa al encolar). */
function validadorGrafo(c: ContextoEjecutores) {
  return async (grafo: Record<string, unknown>): Promise<void> => {
    const motor = c.motor();
    if (typeof motor.esquema !== "function") return;
    const esquema = motor.esquema();
    if (!esquema) return;
    const v = validarGrafoImagenAVideo(grafo as never, esquema);
    if (!v.ok) throw new Error(`El grafo imagen→vídeo no es válido para tu ComfyUI y no se envía: ${v.errores.slice(0, 5).join(" ")}`);
  };
}

// ---------- regenerar-fragmentos (IA): rehace SOLO los fragmentos elegidos de un «Crear video» y vuelve a unir ----------
export type ParamsRegenerar = { origen: string; ids: string[]; cambios: Record<string, { prompt?: string; semilla?: number }> };
export function validarRegenerar(raw: unknown): ParamsRegenerar {
  const p = obj(raw);
  const origen = id(p.origen, "El trabajo de origen");
  const ids = Array.isArray(p.ids) ? p.ids.map((x) => id(x, "Un fragmento")) : [];
  if (ids.length < 1 || ids.length > 100) throw new Error("Elige entre 1 y 100 fragmentos para regenerar.");
  const cambios: ParamsRegenerar["cambios"] = {};
  for (const [k, v] of Object.entries(p.cambios === undefined ? {} : obj(p.cambios))) {
    id(k, "Un fragmento");
    const o = obj(v);
    cambios[k] = { ...(typeof o.prompt === "string" && o.prompt.trim() ? { prompt: o.prompt.trim().slice(0, 2000) } : {}), ...(o.semilla !== undefined && o.semilla !== null ? { semilla: Math.round(num(o.semilla, "La semilla", 0, 2 ** 31)) } : {}) };
  }
  return { origen, ids: [...new Set(ids)], cambios };
}
async function ejecutarRegenerar(t: TrabajoFila, dir: string, senal: AbortSignal, progreso: (f: number | null, e?: string) => void, c: ContextoEjecutores, est: ConEstrategia = {}): Promise<ArchivoSalida[]> {
  const p = validarRegenerar(t.parametros);
  // Carpeta del trabajo de origen: hermana de la de este (mismo dueño). Se comprueba que el manifiesto sea de ese trabajo y de ese dueño.
  const origen = join(dirname(dir), p.origen);
  const m = await leerManifiestoFragmentos(origen);
  if (!m || m.trabajoId !== p.origen || m.ownerId !== t.ownerId) throw new Error("El trabajo de origen no tiene fragmentos tuyos que regenerar.");
  const memoria = recolectorEstrategia(est);
  const r = await recursosDeVideo(c.datos);
  if (!r.modelo || !r.codificador || !r.vae) throw new GeneradorNoDisponible("Faltan recursos de vídeo en «Recursos».");
  const cli = clienteComfy((await c.ajustes()).comfyUrl);
  const generador: GeneradorFragmento = async (f, params, ctx) => {
    const q = params as unknown as ParamsFragmento;
    const previo = q.continuaDe ? ctx.rutaDe(q.continuaDe) : null;
    await generarFragmentoComfy({ cli, modelo: r.modelo!, codificador: r.codificador!, vae: r.vae!, trabajoId: t.id, dir: origen, senal, memoria, params: q, previo, salida: ctx.archivoSalida, validarGrafo: validadorGrafo(c), progreso: (fr) => progreso(fr === null ? null : 0.1 + 0.8 * fr, `Regenerando ${f.id}`) });
  };
  const informe = await regenerarFragmentos({ dir: origen, ids: p.ids, cambios: p.cambios, generador, trabajoId: t.id, senal, unir: unirDesdeManifiestoCon({}), progreso: (fr, e) => progreso(fr, e) });
  if (informe.union) {
    progreso(0.97, "Comprobando la calidad");
    await informeCalidadVideo(origen, "salida.mp4", { cortesEsperados: cortesDeInforme(informe.union) }).catch(() => undefined);
  }
  await writeFile(join(dir, "regeneracion.json"), JSON.stringify({ origen: p.origen, generadoEn: new Date().toISOString(), regenerados: informe.regenerados, conservados: informe.conservados, invalidacion: informe.invalidacion, bloqueados: informe.bloqueados, avisos: informe.avisos, union: informe.union }, null, 1));
  if (informe.regenerados.length === 0 && informe.avisos.length) throw new Error(informe.avisos[0]);
  return [await resumenSalida(dir, "regeneracion.json", "application/json"), ...(await memoria.salidas(dir))];
}

// ---------- plantillas de la Biblioteca (editar-video-ia, genjutsu) ----------
/** Semilla estable por flujo (GENJUTSU: el render completo repite la del clip de prueba aprobado) o por trabajo (reintentos). */
function semillaEstable(clave: string): number {
  let h = 2166136261;
  for (const ch of clave) { h ^= ch.codePointAt(0)!; h = Math.imul(h, 16777619) >>> 0; }
  return h & 0x7fffffff;
}
async function ejecutarPlantilla(t: TrabajoFila, x: { dir: string; senal: AbortSignal; progreso: (f: number | null, e?: string) => void } & ConEstrategia, c: ContextoEjecutores,
  herramienta: HerramientaPlantilla, preparar: (entrada: string, info: ProbeInfo) => Promise<{ valores: Valores; entradas: { nombre: string; ruta: string }[] }>): Promise<ArchivoSalida[]> {
  const pl = c.plantilla ? await c.plantilla(t.ownerId, herramienta) : null;
  if (!pl) throw new Error(sinPlantilla(herramienta));
  const p = obj(t.parametros);
  const origen = await c.rutaSubida(t.ownerId, id(p.entrada));
  const info = await sonda(origen);
  // Solo el tramo pedido (el clip de prueba de GENJUTSU o el vídeo entero), recodificado para que ComfyUI lo lea siempre.
  const ini = typeof p.inicio === "number" ? p.inicio : 0, fin = typeof p.fin === "number" && p.fin > ini ? Math.min(p.fin, info.durationSec) : info.durationSec;
  if (ini >= info.durationSec) throw new Error(`El inicio (${ini} s) está fuera del vídeo.`);
  x.progreso(0.05, "Preparando el tramo de vídeo");
  const tramo = join(x.dir, "entrada.mp4");
  await correrFfmpeg(["-i", localPath(origen), "-ss", String(ini), "-t", String(fin - ini), "-map", "0:v:0", ...audio(info), ...VIDEO_ENC, localPath(tramo)], x.senal);
  const { valores, entradas } = await preparar(tramo, info);
  const nombreVideo = `${t.id}_entrada.mp4`;
  const grafo = rellenarPlantilla(pl, herramienta, { video: nombreVideo, inicio: ini, fin, fps: info.fps, semilla: semillaEstable(String(p.flujo ?? t.id)), ...valores });
  x.progreso(0.1, `Ejecutando «${pl.nombre}» (v${pl.version})`);
  const memoria = recolectorEstrategia(x);
  const sal = await clienteComfy((await c.ajustes()).comfyUrl).ejecutar(grafo, memoria.opciones({ senal: x.senal, entradas: [{ nombre: nombreVideo, ruta: tramo }, ...entradas], progreso: (f, e) => x.progreso(f === null ? null : 0.1 + f * 0.85, e) }));
  const video = sal.find((s) => s.mime.startsWith("video/"));
  if (!video) throw new Error(`El workflow «${pl.nombre}» no devolvió ningún vídeo.`);
  await writeFile(join(x.dir, "salida.mp4"), video.datos);
  await writeFile(join(x.dir, "plantilla.json"), JSON.stringify({ workflow: pl.id, nombre: pl.nombre, version: pl.version, herramienta, tramo: { inicio: ini, fin } }, null, 1));
  x.progreso(0.98, "Comprobando la calidad");
  // Sin gancho `reintentar` a propósito (T9): el workflow de la plantilla renderiza el clip ENTERO de una vez; {{inicio}}/{{fin}} son solo
  // informativos y no hay entradas para pedirle un tramo suelto ni forma de sustituirlo en salida.mp4. Queda «reintento propuesto, pendiente de motor».
  const calidad = await informeCalidadVideo(x.dir, "salida.mp4");
  const extra: ArchivoSalida[] = [];
  if (herramienta.startsWith("genjutsu-")) {
    const tool = herramienta === "genjutsu-intercambio-movimiento" ? "intercambio_movimiento" : "video_con_referencia";
    const medios = { duracion: fin - ini, fps: info.fps, audio: info.hasAudio };
    extra.push(await planEtapasGenjutsu(x.dir, t, tool, medios));
    // Las etapas son información/artefactos ADICIONALES: las de ffmpeg (1, 6, 16) se ejecutan de verdad; las que necesitan GPU quedan
    // «bloqueada» (no se simulan) y eso NO hace fallar el trabajo, que ya ejecutó su plantilla de ComfyUI. Reanuda con manifiesto.json.
    x.progreso(0.99, "Ejecutando las etapas de GENJUTSU");
    try {
      const conexion = await comfyParaEtapas(t, c, x, tool, obj(t.parametros).peticion);
      const r = await ejecutarEtapasGenjutsu(x.dir, t, tool, medios, { video: tramo, senal: x.senal, continuarIndependientes: true, comfy: conexion.comfy, motorFragmentos: conexion.motorFragmentos });
      extra.push(...r.salidas);
    } catch (e) {
      if (x.senal.aborted) throw new Error("cancelado");
      // Informativo: un fallo aquí (p. ej. manifiesto dañado) no tumba el vídeo ya generado, pero se deja dicho en etapas.json
      // (`errorEtapas`) y en estado-etapas.json (`error`), sin rutas, para que la cola lo muestre.
      for (const sal of await registrarErrorEtapas(x.dir, t, e)) { const i = extra.findIndex((y) => y.nombre === sal.nombre); if (i >= 0) extra[i] = sal; else extra.push(sal); }
    }
  }
  x.progreso(1, "Terminado");
  return [await resumenSalida(x.dir, "salida.mp4", video.mime), await resumenSalida(x.dir, "plantilla.json", "application/json"), calidad.salida, ...extra, ...(await memoria.salidas(x.dir))];
}

/**
 * ComfyUI para las etapas de GENJUTSU (2, 3, 4, 10, 12, 14, 15): el MISMO cliente que el resto de la aplicación (`clienteComfy`), el /object_info
 * real para validar cada grafo, POST /free entre etapas pesadas y la estrategia de memoria vigente. Devuelve también el motor de la etapa 10
 * (Wan VACE vía ComfyUI). Sin ComfyUI en marcha las etapas quedan «bloqueada: No hay motor disponible» (se comprueba al ejecutar cada una).
 * Las rutas de referencia salen de la carpeta de subidas del usuario (por dueño) y los puntos iniciales de `peticion.puntos` (0..1 por identidad).
 */
async function comfyParaEtapas(t: TrabajoFila, c: ContextoEjecutores, x: { dir: string } & ConEstrategia, tool: "video_con_referencia" | "intercambio_movimiento", peticion: unknown): Promise<{ comfy: ComfyEtapas; motorFragmentos: MotorFragmentos }> {
  const url = (await c.ajustes()).comfyUrl;
  const cliente = clienteComfy(url);
  const info = (senal?: AbortSignal) => objectInfo(url, undefined, fetch, senal);
  const liberar = () => liberarComfy(url);
  const estrategia = () => (x.estrategia ? { estrategia: x.estrategia, ...(x.intento ? { intento: x.intento } : {}) } : undefined);
  const q = obj(peticion);
  const rutasReferencia: Record<string, string[]> = {};
  if (tool === "intercambio_movimiento") {
    for (const a of Array.isArray(q.assignments) ? q.assignments : []) { const o = obj(a); rutasReferencia[id(o.identityId, "La identidad")] = [await c.rutaSubida(t.ownerId, id(o.referenceId, "La referencia"))]; }
  } else {
    rutasReferencia.video = await Promise.all((Array.isArray(q.referenceIds) ? q.referenceIds : []).slice(0, 16).map((r) => c.rutaSubida(t.ownerId, id(r, "La referencia"))));
  }
  const semillas: Record<string, Array<{ x: number; y: number }>> = {};
  if (q.puntos !== undefined) {
    const pts = obj(q.puntos);
    for (const [k, v] of Object.entries(pts)) {
      if (!ID.test(k) || !Array.isArray(v) || v.length === 0 || v.length > 8) throw new Error("Los puntos iniciales de los personajes no son válidos (de 1 a 8 puntos por identidad).");
      semillas[k] = v.map((p) => { const o = obj(p); return { x: num(o.x, "La coordenada x del punto inicial", 0, 1), y: num(o.y, "La coordenada y del punto inicial", 0, 1) }; });
    }
  }
  const comfy: ComfyEtapas = { cliente, objectInfo: info, liberar, estrategia, rutasReferencia, semillas };
  return { comfy, motorFragmentos: crearMotorFragmentosComfy({ cliente, objectInfo: info, liberar, estrategia, dir: x.dir }) };
}

/** Referencias (imágenes subidas) de una petición GENJUTSU → {{ref1}}… */
async function referenciasGenjutsu(t: TrabajoFila, c: ContextoEjecutores, peticion: unknown): Promise<{ valores: Valores; entradas: { nombre: string; ruta: string }[] }> {
  const q = obj(peticion);
  const ids = Array.isArray(q.referenceIds) ? q.referenceIds.map(String) : Array.isArray(q.assignments) ? q.assignments.map((a) => String(obj(a).referenceId)) : [];
  const valores: Valores = {}, entradas: { nombre: string; ruta: string }[] = [];
  for (const [i, rid] of [...new Set(ids)].slice(0, 10).entries()) {
    const ruta = await c.rutaSubida(t.ownerId, id(rid, "La referencia"));
    const ext = /\.(png|jpg|webp)$/.exec(ruta)?.[1];
    if (!ext) throw new Error(`La referencia ${i + 1} no es una imagen.`);
    const nombre = `${t.id}_ref${i + 1}.${ext}`;
    valores[`ref${i + 1}`] = nombre; entradas.push({ nombre, ruta });
  }
  if (typeof q.prompt === "string") valores.prompt = q.prompt;
  return { valores, entradas };
}

// ---------- registro ----------
export function ejecutoresVideo(c: ContextoEjecutores): Record<string, Ejecutor> {
  return {
    "editar-video": {
      disponible: () => motivoSinFfmpeg(c),
      validar: validarEditar,
      ejecutar: (t, x) => ejecutarEditar(t, x.dir, x.senal, x.progreso, c),
    },
    "crear-video": {
      disponible: () => motivoSinIA(c),
      validar: validarCrear,
      ejecutar: (t, x) => ejecutarCrear(t, x.dir, x.senal, x.progreso, c, x),
    },
    "regenerar-fragmentos": {
      disponible: () => motivoSinIA(c),
      validar: validarRegenerar,
      ejecutar: (t, x) => ejecutarRegenerar(t, x.dir, x.senal, x.progreso, c, x),
    },
    "editar-video-ia": {
      disponible: () => motivoSinIA(c),
      validar: (raw) => {
        const p = obj(raw);
        const regs = validarRegionesGuardadas(p.regiones);
        if (!regs.length || regs.some((r) => r.efecto !== "ia")) throw new Error("Se necesitan regiones con efecto de IA.");
        return { entrada: id(p.entrada), regiones: regs };
      },
      ejecutar: (t, x) => ejecutarPlantilla(t, x, c, "editar-video-ia", async (_tramo, info) => {
        const regs = validarRegionesGuardadas(obj(t.parametros).regiones);
        // Máscara estática: unión de las regiones en su primer instante, al tamaño del vídeo (las animadas: pendiente en el PC).
        let m: ReturnType<typeof union> | null = null;
        for (const r of regs) for (const k of masksAtTime([r as never], r.start, info.width, info.height).values()) m = m ? union(m, k) : k;
        if (!m) throw new Error("Las regiones no tienen forma en su primer instante.");
        const mascara = join(x.dir, "mascara.png");
        await writeFile(mascara, encodePNG(m));
        const prompt = regs.map((r) => r.prompt).filter(Boolean).join(". ");
        const negativo = regs.map((r) => r.negativePrompt ?? "").filter(Boolean).join(", ");
        const fuerza = Math.max(...regs.map((r) => r.strength ?? r.intensidad));
        return { valores: { prompt, negativo, fuerza, mascara: `${t.id}_mascara.png` }, entradas: [{ nombre: `${t.id}_mascara.png`, ruta: mascara }] };
      }),
    },
    genjutsu: {
      disponible: () => motivoSinIA(c),
      validar: (raw) => {
        const p = obj(raw);
        if (!["video-referencia", "intercambio-movimiento"].includes(String(p.herramienta))) throw new Error("Herramienta Genjutsu no válida.");
        if (!["prueba", "completo"].includes(String(p.fase))) throw new Error("Fase no válida.");
        return { flujo: id(p.flujo, "El flujo"), herramienta: p.herramienta, fase: p.fase, entrada: id(p.entrada), inicio: num(p.inicio ?? 0, "El inicio", 0, 86400), fin: num(p.fin, "El final", 0, 86400), peticion: p.peticion ?? null };
      },
      ejecutar: (t, x) => ejecutarPlantilla(t, x, c, obj(t.parametros).herramienta === "intercambio-movimiento" ? "genjutsu-intercambio-movimiento" : "genjutsu-video-referencia", () => referenciasGenjutsu(t, c, obj(t.parametros).peticion)),
    },
  };
}
