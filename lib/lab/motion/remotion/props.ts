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

export type Composicion = "TituloTipografico" | "TarjetaPublicitaria" | "HistoriaDoodle";
export const COMPOSICIONES: Composicion[] = ["TituloTipografico", "TarjetaPublicitaria", "HistoriaDoodle"];

export interface PropsBase { ancho: number; alto: number; fps: number; duracionSec: number; fondoDesde: string; fondoHasta: string; colorTexto: string; colorAcento: string }
export interface PropsTitulo extends PropsBase { palabras: string[]; bpm: number; palabrasPorPulso: number }
export interface PropsTarjeta extends PropsBase { marca: string; producto: string; eslogan: string; oferta: string; precio: string; precioAnterior: string; cta: string }
export interface PropsDoodle extends PropsBase { historia: HistoriaDoodle }
export type PropsDe<C extends Composicion> = C extends "TituloTipografico" ? PropsTitulo : C extends "HistoriaDoodle" ? PropsDoodle : PropsTarjeta;

const BASE = ["ancho", "alto", "fps", "duracionSec", "fondoDesde", "fondoHasta", "colorTexto", "colorAcento"];
export const CLAVES: Record<Composicion, string[]> = {
  TituloTipografico: [...BASE, "palabras", "bpm", "palabrasPorPulso"],
  TarjetaPublicitaria: [...BASE, "marca", "producto", "eslogan", "oferta", "precio", "precioAnterior", "cta"],
  HistoriaDoodle: [...BASE, "historia"],
};

export const LIMITES_REMOTION = { lado: [64, 4096] as const, fps: [1, 60] as const, duracionSec: [0.5, 300] as const, palabras: 64, textoCorto: 200, bpm: [30, 240] as const, ppp: [1, 8] as const };

const COLOR = /^#[0-9a-fA-F]{6}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/;

/** Valida las props de una composición. Devuelve los problemas (vacío = válidas) y las props normalizadas. */
export function validarProps(composicion: string, crudo: unknown): { problemas: string[]; props?: PropsTitulo | PropsTarjeta | PropsDoodle } {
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
  if (c === "HistoriaDoodle") {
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
  return p.length ? { problemas: p } : { problemas: [], props: o as unknown as PropsTitulo | PropsTarjeta | PropsDoodle };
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
