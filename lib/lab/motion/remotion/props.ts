/*
 * Props de las composiciones Remotion: contrato, validación estricta y construcción desde los proyectos de Motion.
 * El contrato espeja `remotion/src/tipos.ts` (una prueba compara los nombres de los campos).
 * Las props viajan por un archivo JSON (nunca por la línea de comandos) y solo se aceptan los campos de la lista cerrada.
 * Sin verificar: textos con escrituras complejas (árabe, devanagari) en la fuente del sistema de otro equipo.
 */
import { obtenerPaleta } from "../herramientas/paletas.ts";
import { dividirFrase, PRESETS_CREATIVA, type EntradaCreativa } from "../herramientas/creativa.ts";
import { formatearPrecio, PLANTILLAS_PUBLICIDAD, type EntradaPublicidad } from "../herramientas/publicidad.ts";
import { validarHistoriaDoodle, type HistoriaDoodle } from "../herramientas/doodle-dibujo.ts";
import type { ProyectoCapas } from "../herramientas/capas.ts";
import { duracionProyecto } from "../herramientas/capas.ts";

export type Composicion = "TituloTipografico" | "TarjetaPublicitaria" | "HistoriaDoodle" | "SecuenciaFotos";
export const COMPOSICIONES: Composicion[] = ["TituloTipografico", "TarjetaPublicitaria", "HistoriaDoodle", "SecuenciaFotos"];

export interface PropsBase { ancho: number; alto: number; fps: number; duracionSec: number; fondoDesde: string; fondoHasta: string; colorTexto: string; colorAcento: string }
export interface PropsTitulo extends PropsBase { palabras: string[]; bpm: number; palabrasPorPulso: number }
export interface PropsTarjeta extends PropsBase { marca: string; producto: string; eslogan: string; oferta: string; precio: string; precioAnterior: string; cta: string }
export interface PropsDoodle extends PropsBase { historia: HistoriaDoodle }
/** «Secuencia de fotos» (Secuencia cinematográfica): escenas con la imagen ya recortada a la salida como data-URI. */
export interface EscenaSecuencia { src: string; inicioFotograma: number; fotogramas: number; subtitulo: string }
export interface PropsSecuencia extends PropsBase {
  escenas: EscenaSecuencia[];
  transicion: "corte" | "fundido" | "fundido-negro";
  transicionFotogramas: number;
  movimiento: "ninguno" | "zoom" | "paneo-h" | "paneo-v" | "parallax";
  intensidad: number;
}
export type PropsDe<C extends Composicion> = C extends "TituloTipografico" ? PropsTitulo : C extends "HistoriaDoodle" ? PropsDoodle : C extends "SecuenciaFotos" ? PropsSecuencia : PropsTarjeta;

const BASE = ["ancho", "alto", "fps", "duracionSec", "fondoDesde", "fondoHasta", "colorTexto", "colorAcento"];
export const CLAVES: Record<Composicion, string[]> = {
  TituloTipografico: [...BASE, "palabras", "bpm", "palabrasPorPulso"],
  TarjetaPublicitaria: [...BASE, "marca", "producto", "eslogan", "oferta", "precio", "precioAnterior", "cta"],
  HistoriaDoodle: [...BASE, "historia"],
  SecuenciaFotos: [...BASE, "escenas", "transicion", "transicionFotogramas", "movimiento", "intensidad"],
};

export const LIMITES_REMOTION = { lado: [64, 4096] as const, fps: [1, 60] as const, duracionSec: [0.5, 300] as const, palabras: 64, textoCorto: 200, bpm: [30, 240] as const, ppp: [1, 8] as const };

const COLOR = /^#[0-9a-fA-F]{6}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

/** Valida las props de una composición. Devuelve los problemas (vacío = válidas) y las props normalizadas. */
export function validarProps(composicion: string, crudo: unknown): { problemas: string[]; props?: PropsTitulo | PropsTarjeta | PropsDoodle | PropsSecuencia } {
  const p: string[] = [];
  if (!(COMPOSICIONES as string[]).includes(composicion)) return { problemas: [`La composición «${composicion}» no existe.`] };
  const c = composicion as Composicion;
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) return { problemas: ["Las props deben ser un objeto."] };
  const o = crudo as Record<string, unknown>;
  for (const k of Object.keys(o)) if (!CLAVES[c].includes(k)) p.push(`Campo no permitido: «${k}».`);
  for (const k of CLAVES[c]) if (!(k in o)) p.push(`Falta el campo «${k}».`);
  if (p.length) return { problemas: p };
  const entero = (k: string, [min, max]: readonly [number, number]) => { const v = o[k]; if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) p.push(`«${k}» debe ser un entero entre ${min} y ${max}.`); };
  const real = (k: string, [min, max]: readonly [number, number]) => { const v = o[k]; if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) p.push(`«${k}» debe ser un número entre ${min} y ${max}.`); };
  entero("ancho", LIMITES_REMOTION.lado); entero("alto", LIMITES_REMOTION.lado); entero("fps", LIMITES_REMOTION.fps);
  real("duracionSec", LIMITES_REMOTION.duracionSec);
  for (const k of ["ancho", "alto"]) if (typeof o[k] === "number" && (o[k] as number) % 2 !== 0) p.push(`«${k}» debe ser par (H.264 yuv420p).`);
  for (const k of ["fondoDesde", "fondoHasta", "colorTexto", "colorAcento"]) if (typeof o[k] !== "string" || !COLOR.test(o[k] as string)) p.push(`«${k}» debe ser un color #RRGGBB.`);
  const texto = (k: string, obligatorio: boolean) => {
    const v = o[k];
    if (typeof v !== "string") { p.push(`«${k}» debe ser texto.`); return; }
    if (CONTROL.test(v)) p.push(`«${k}» contiene caracteres de control.`);
    if (v.length > LIMITES_REMOTION.textoCorto) p.push(`«${k}» supera ${LIMITES_REMOTION.textoCorto} caracteres.`);
    if (obligatorio && !v.trim()) p.push(`«${k}» no puede estar vacío.`);
  };
  if (c === "SecuenciaFotos") {
    p.push(...validarEscenasSecuencia(o));
  } else if (c === "HistoriaDoodle") {
    p.push(...validarHistoriaDoodle(o.historia));
  } else if (c === "TituloTipografico") {
    const w = o.palabras;
    if (!Array.isArray(w) || w.length < 1 || w.length > LIMITES_REMOTION.palabras) p.push(`«palabras» debe tener entre 1 y ${LIMITES_REMOTION.palabras} elementos.`);
    else w.forEach((x, i) => { if (typeof x !== "string" || !x.trim() || x.length > 60 || CONTROL.test(x)) p.push(`La palabra ${i + 1} no es válida (texto de 1 a 60 caracteres).`); });
    real("bpm", LIMITES_REMOTION.bpm); entero("palabrasPorPulso", LIMITES_REMOTION.ppp);
  } else {
    texto("marca", true); texto("producto", true); texto("cta", true);
    for (const k of ["eslogan", "oferta", "precio", "precioAnterior"]) texto(k, false);
  }
  return p.length ? { problemas: p } : { problemas: [], props: o as unknown as PropsTitulo | PropsTarjeta | PropsDoodle | PropsSecuencia };
}

/** Límites de «SecuenciaFotos»: hasta 60 escenas; cada src es una data-URI de imagen (JPEG/PNG) de como mucho 12 MB. */
export const LIMITES_SECUENCIA = { escenas: 60, bytesSrc: 12 * 1024 * 1024, subtitulo: 200 };
const DATA_URI = /^data:image\/(jpeg|png);base64,[A-Za-z0-9+/]+=*$/;

function validarEscenasSecuencia(o: Record<string, unknown>): string[] {
  const p: string[] = [];
  const e = o.escenas;
  if (!Array.isArray(e) || e.length < 1 || e.length > LIMITES_SECUENCIA.escenas) p.push(`«escenas» debe tener entre 1 y ${LIMITES_SECUENCIA.escenas} elementos.`);
  else {
    let siguiente = 0;
    e.forEach((x, i) => {
      if (!x || typeof x !== "object" || Array.isArray(x)) { p.push(`La escena ${i + 1} debe ser un objeto.`); return; }
      const q = x as Record<string, unknown>;
      for (const k of Object.keys(q)) if (!["src", "inicioFotograma", "fotogramas", "subtitulo"].includes(k)) p.push(`Campo no permitido en la escena ${i + 1}: «${k}».`);
      if (typeof q.src !== "string" || q.src.length > LIMITES_SECUENCIA.bytesSrc * 1.4 || !DATA_URI.test(q.src)) p.push(`La imagen de la escena ${i + 1} debe ser una data-URI JPEG/PNG de hasta 12 MB.`);
      if (typeof q.inicioFotograma !== "number" || !Number.isInteger(q.inicioFotograma) || q.inicioFotograma !== siguiente) p.push(`La escena ${i + 1} debe empezar en el fotograma ${siguiente} (escenas contiguas).`);
      if (typeof q.fotogramas !== "number" || !Number.isInteger(q.fotogramas) || q.fotogramas < 1 || q.fotogramas > 60 * 600) p.push(`«fotogramas» de la escena ${i + 1} no es válido.`);
      else if (typeof q.inicioFotograma === "number") siguiente = q.inicioFotograma + q.fotogramas;
      if (typeof q.subtitulo !== "string" || q.subtitulo.length > LIMITES_SECUENCIA.subtitulo || CONTROL.test(q.subtitulo)) p.push(`El subtítulo de la escena ${i + 1} no es válido.`);
    });
    if (typeof o.fps === "number" && typeof o.duracionSec === "number" && siguiente > 0 && Math.abs(siguiente - o.duracionSec * o.fps) > 1) p.push("La suma de fotogramas de las escenas no coincide con duracionSec × fps.");
  }
  if (!["corte", "fundido", "fundido-negro"].includes(o.transicion as string)) p.push("«transicion» no es válida.");
  if (!["ninguno", "zoom", "paneo-h", "paneo-v", "parallax"].includes(o.movimiento as string)) p.push("«movimiento» no es válido.");
  if (typeof o.transicionFotogramas !== "number" || !Number.isInteger(o.transicionFotogramas) || o.transicionFotogramas < 0 || o.transicionFotogramas > 600) p.push("«transicionFotogramas» debe ser un entero entre 0 y 600.");
  if (typeof o.intensidad !== "number" || !Number.isFinite(o.intensidad) || o.intensidad < 0 || o.intensidad > 1) p.push("«intensidad» debe ser un número entre 0 y 1.");
  return p;
}

function comunes(proyecto: ProyectoCapas, paleta: ReturnType<typeof obtenerPaleta>): PropsBase {
  return {
    ancho: proyecto.size.width, alto: proyecto.size.height, fps: proyecto.fps, duracionSec: Math.round(duracionProyecto(proyecto) * 1000) / 1000,
    fondoDesde: paleta.fondoDesde, fondoHasta: paleta.fondoHasta, colorTexto: paleta.texto, colorAcento: paleta.acento,
  };
}

/** Props de «TituloTipografico» para Animación creativa (mismo formato, fps, duración, paleta, BPM y palabras que el plan ffmpeg). */
export function propsTituloDesdeCreativa(e: EntradaCreativa, proyecto: ProyectoCapas): PropsTitulo {
  const pr = e.preset ? PRESETS_CREATIVA[e.preset] : undefined;
  const palabras = (e.palabras ?? (e.frase ? dividirFrase(e.frase) : [])).map((x) => x.trim()).filter(Boolean);
  if (palabras.length === 0) throw new Error("La versión con Remotion necesita al menos una palabra o una frase (el estilo «formas» sin texto solo existe con ffmpeg).");
  return { ...comunes(proyecto, obtenerPaleta(e.paleta ?? pr?.paleta ?? "neon")), palabras, bpm: e.bpm ?? pr?.bpm ?? 40, palabrasPorPulso: e.palabrasPorPulso ?? pr?.palabrasPorPulso ?? 1 };
}

/** Props de «TarjetaPublicitaria» para Publicidad animada (la tarjeta final y el logotipo no se dibujan con Remotion todavía). */
export function propsTarjetaDesdePublicidad(e: EntradaPublicidad, proyecto: ProyectoCapas): PropsTarjeta {
  const pal = obtenerPaleta(PLANTILLAS_PUBLICIDAD[e.plantilla ?? "impacto"].paleta);
  return {
    ...comunes(proyecto, pal), marca: e.marca, producto: e.producto, eslogan: e.eslogan ?? "", oferta: e.oferta ?? "",
    precio: formatearPrecio(e.precio, e.moneda), precioAnterior: e.precioAnterior !== undefined ? formatearPrecio(e.precioAnterior, e.moneda) : "", cta: e.cta,
  };
}


/** Props de «HistoriaDoodle» (Historias animadas, estilo Doodle 2D): la historia compilada + formato, fps y duración del plan. */
export function propsDoodle(historia: HistoriaDoodle, ancho: number, alto: number, fps: number, duracionSec: number): PropsDoodle {
  const pal = obtenerPaleta("cuento");
  return { ancho, alto, fps, duracionSec: Math.round(duracionSec * 1000) / 1000, fondoDesde: pal.fondoDesde, fondoHasta: pal.fondoHasta, colorTexto: pal.texto, colorAcento: pal.acento, historia };
}

/** Props de «SecuenciaFotos»: fondo negro; el resto lo fija el plan resuelto del montaje (la composición no usa la paleta). */
export function propsSecuencia(a: { ancho: number; alto: number; fps: number; totalFotogramas: number; escenas: EscenaSecuencia[]; transicion: PropsSecuencia["transicion"]; transicionFotogramas: number; movimiento: PropsSecuencia["movimiento"]; intensidad: number }): PropsSecuencia {
  return {
    ancho: a.ancho, alto: a.alto, fps: a.fps, duracionSec: Math.round((a.totalFotogramas / a.fps) * 1000) / 1000,
    fondoDesde: "#000000", fondoHasta: "#000000", colorTexto: "#FFFFFF", colorAcento: "#FFFFFF",
    escenas: a.escenas, transicion: a.transicion, transicionFotogramas: a.transicionFotogramas, movimiento: a.movimiento, intensidad: a.intensidad,
  };
}
