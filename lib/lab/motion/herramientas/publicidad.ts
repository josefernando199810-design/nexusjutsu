/*
 * Fase 13 (herramientas): «Publicidad animada» (capacidad `publicidad-animada`).
 *
 * Qué hace: contrato de entrada validado (producto, oferta, precio, llamada a la acción, logotipo opcional,
 * tarjeta final), plantillas (impacto, elegante, fresca) y constructor que genera tres escenas (gancho,
 * oferta, tarjeta final) en CADA formato 9:16, 1:1 y 16:9 con maquetación adaptada: zonas seguras por
 * formato (en vertical se reserva más arriba/abajo por la interfaz de las redes) y tamaños de texto que se
 * ajustan comprobando el ancho ESTIMADO por fuente/tamaño (./texto.ts); un texto que no cabe ni al tamaño
 * mínimo lanza un error en español.
 *
 * Logotipo: `validarLogotipo` (asíncrona, con `stat` inyectable) comprueba extensión (png/jpg/jpeg/webp),
 * que exista, tamaño máximo y que quede DENTRO de las raíces permitidas (sin `..` ni rutas externas).
 * Integración: las raíces permitidas deben venir del almacén/ajustes de Nexusjutsu. Falta verificar: logotipos
 * con transparencia complejas, precios en otras monedas/locales, Windows (rutas con unidad).
 */
import { stat as fsStat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import { FORMAT_RESOLUTIONS } from "../escenas.ts";
import type { MotionFormat } from "../escenas.ts";
import { colorLegible, obtenerPaleta } from "./paletas.ts";
import { ajustarTexto } from "./texto.ts";
import { TRANSICIONES, alturaLinea, comprobarTextoDentro, validarProyectoCapas } from "./capas.ts";
import type { Capa, EscenaCapas, ProyectoCapas, TipoTransicion, ZonaSegura } from "./capas.ts";

export type IdPlantillaPublicidad = "impacto" | "elegante" | "fresca";
export interface TarjetaFinal { texto?: string; subtitulo?: string }
export interface EntradaPublicidad {
  marca: string;
  producto: string;
  eslogan?: string;
  /** Texto de la oferta, p. ej. «-30% solo hoy». */
  oferta?: string;
  precio: number;
  precioAnterior?: number;
  moneda?: string;
  cta: string;
  /** Ruta del logotipo ya validada con validarLogotipo. */
  logotipo?: string;
  tarjetaFinal?: TarjetaFinal;
  plantilla?: IdPlantillaPublicidad;
  fps?: number;
  /** Duraciones (s) de gancho, oferta y tarjeta final. */
  duracionesSec?: [number, number, number];
  transicion?: TipoTransicion;
}

export interface PlantillaPublicidad { id: IdPlantillaPublicidad; nombre: string; paleta: string; transicion: TipoTransicion; duracionesSec: [number, number, number]; animTitulo: "zoom" | "subir" | "rebote" }
export const PLANTILLAS_PUBLICIDAD: Record<IdPlantillaPublicidad, PlantillaPublicidad> = {
  impacto: { id: "impacto", nombre: "Impacto", paleta: "atardecer", transicion: "deslizar", duracionesSec: [2.5, 3, 3], animTitulo: "rebote" },
  elegante: { id: "elegante", nombre: "Elegante", paleta: "mono", transicion: "fundido", duracionesSec: [3, 3, 3], animTitulo: "subir" },
  fresca: { id: "fresca", nombre: "Fresca", paleta: "pastel", transicion: "circulo", duracionesSec: [2.5, 3, 3], animTitulo: "zoom" },
};

export const FORMATOS_PUBLICIDAD: MotionFormat[] = ["9:16", "1:1", "16:9"];

/** Fracciones de zona segura por formato (vertical reserva más por los elementos de interfaz de las redes). */
export const ZONAS_SEGURAS: Record<MotionFormat, { izq: number; der: number; arriba: number; abajo: number }> = {
  "9:16": { izq: 0.07, der: 0.07, arriba: 0.13, abajo: 0.2 },
  "1:1": { izq: 0.08, der: 0.08, arriba: 0.08, abajo: 0.08 },
  "16:9": { izq: 0.07, der: 0.07, arriba: 0.1, abajo: 0.1 },
};

/** `19.9` -> «19,90 €»; entero -> «20 €». */
export function formatearPrecio(valor: number, moneda = "€"): string {
  const t = Number.isInteger(valor) ? String(valor) : valor.toFixed(2).replace(".", ",");
  return `${t} ${moneda}`;
}

export function validarEntradaPublicidad(e: EntradaPublicidad): string[] {
  const p: string[] = [];
  if (!e.marca?.trim()) p.push("Falta la marca.");
  else if (e.marca.length > 40) p.push("La marca no puede superar 40 caracteres.");
  if (!e.producto?.trim()) p.push("Falta el nombre del producto.");
  else if (e.producto.length > 80) p.push("El producto no puede superar 80 caracteres.");
  if (!e.cta?.trim()) p.push("Falta la llamada a la acción.");
  else if (e.cta.length > 30) p.push("La llamada a la acción no puede superar 30 caracteres.");
  if (e.oferta !== undefined && e.oferta.length > 40) p.push("El texto de la oferta no puede superar 40 caracteres.");
  if (e.eslogan !== undefined && e.eslogan.length > 70) p.push("El eslogan no puede superar 70 caracteres.");
  if (!Number.isFinite(e.precio) || e.precio < 0) p.push("El precio debe ser un número igual o mayor que 0.");
  if (e.precioAnterior !== undefined && !(Number.isFinite(e.precioAnterior) && e.precioAnterior > e.precio)) p.push("El precio anterior debe ser mayor que el precio actual.");
  if (e.moneda !== undefined && (e.moneda.length === 0 || e.moneda.length > 4)) p.push("La moneda debe tener entre 1 y 4 caracteres.");
  if (e.plantilla !== undefined && !(e.plantilla in PLANTILLAS_PUBLICIDAD)) p.push(`Plantilla desconocida: ${e.plantilla}. Opciones: ${Object.keys(PLANTILLAS_PUBLICIDAD).join(", ")}.`);
  if (e.transicion !== undefined && !TRANSICIONES.includes(e.transicion)) p.push(`Transición desconocida: ${e.transicion}.`);
  if (e.fps !== undefined && !(e.fps >= 1 && e.fps <= 120)) p.push("Los fotogramas por segundo deben estar entre 1 y 120.");
  if (e.duracionesSec && (e.duracionesSec.length !== 3 || e.duracionesSec.some((d) => !(d >= 1)))) p.push("Las duraciones deben ser tres valores de al menos 1 s (gancho, oferta, tarjeta final).");
  return p;
}

export const EXTENSIONES_LOGOTIPO = [".png", ".jpg", ".jpeg", ".webp"];
export const TAMANO_MAX_LOGOTIPO = 10 * 1024 * 1024;

export interface DepsLogotipo {
  stat?: (ruta: string) => Promise<{ isFile(): boolean; size: number }>;
}

/** Valida la ruta del logotipo; devuelve la ruta absoluta normalizada o lanza un error en español. */
export async function validarLogotipo(ruta: string, raicesPermitidas: string[], deps: DepsLogotipo = {}): Promise<string> {
  if (!ruta?.trim()) throw new Error("Falta la ruta del logotipo.");
  if (ruta.includes("\0")) throw new Error("La ruta del logotipo contiene caracteres no válidos.");
  if (!isAbsolute(ruta)) throw new Error("La ruta del logotipo debe ser absoluta.");
  const abs = resolve(ruta);
  if (!EXTENSIONES_LOGOTIPO.includes(extname(abs).toLowerCase())) throw new Error(`El logotipo debe ser ${EXTENSIONES_LOGOTIPO.join(", ")}.`);
  if (raicesPermitidas.length === 0) throw new Error("No hay carpetas permitidas para el logotipo.");
  const dentro = raicesPermitidas.some((r) => { const rel = relative(resolve(r), abs); return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel); });
  if (!dentro) throw new Error("El logotipo está fuera de las carpetas permitidas.");
  let st: { isFile(): boolean; size: number };
  try { st = await (deps.stat ?? fsStat)(abs); } catch { throw new Error("No se encontró el archivo del logotipo."); }
  if (!st.isFile()) throw new Error("La ruta del logotipo no es un archivo.");
  if (st.size > TAMANO_MAX_LOGOTIPO) throw new Error("El logotipo supera el tamaño máximo (10 MB).");
  return abs;
}

export interface OpcionesPublicidad { preview?: boolean }

function zonaPx(formato: MotionFormat, W: number, H: number): ZonaSegura {
  const z = ZONAS_SEGURAS[formato];
  return { izq: Math.round(W * z.izq), der: Math.round(W * z.der), arriba: Math.round(H * z.arriba), abajo: Math.round(H * z.abajo) };
}

function ajustar(texto: string, ancho: number, tamanoMax: number, maxLineas: number, contexto: string) {
  const r = ajustarTexto(texto, ancho, { tamanoMax, tamanoMin: Math.max(12, tamanoMax * 0.4), maxLineas });
  if (r.desborda) throw new Error(`El texto de ${contexto} («${texto}») no cabe en este formato; acórtelo.`);
  return r;
}

/** Construye la variante de un formato concreto. */
export function construirPublicidad(e: EntradaPublicidad, formato: MotionFormat, opts: OpcionesPublicidad = {}): ProyectoCapas {
  const bad = validarEntradaPublicidad(e);
  if (bad.length) throw new Error(`La publicidad no es válida: ${bad.join(" ")}`);
  const pl = PLANTILLAS_PUBLICIDAD[e.plantilla ?? "impacto"];
  const pal = obtenerPaleta(pl.paleta);
  const res = FORMAT_RESOLUTIONS[formato];
  const size = opts.preview === false ? res.final : res.preview;
  const { width: W, height: H } = size;
  const min = Math.min(W, H);
  const z = zonaPx(formato, W, H);
  const cx = W / 2;
  const anchoUtil = W - z.izq - z.der;
  const altoUtil = H - z.arriba - z.abajo;
  const [d1, d2, d3] = e.duracionesSec ?? pl.duracionesSec;
  const moneda = e.moneda ?? "€";
  const centroY = z.arriba + altoUtil / 2;
  const horizontal = formato === "16:9";
  const logoAlto = Math.round(altoUtil * (horizontal ? 0.22 : 0.12));
  const logoAncho = Math.round(anchoUtil * (horizontal ? 0.22 : 0.4));
  const esc: EscenaCapas[] = [];

  // Escena 1: gancho (marca, producto, eslogan, logotipo).
  {
    const capas: Capa[] = [];
    capas.push({ tipo: "forma", forma: "circulo", ancho: min * 0.7, alto: min * 0.7, color: pal.suave, opacidad: 0.25, x: W * 0.78, y: H * 0.7, mov: "pulso", amp: 0.12, periodoSec: 3, inicio: 0, fin: d1 });
    const marca = ajustar(e.marca, anchoUtil, min * 0.05, 1, "la marca");
    const prod = ajustar(e.producto, anchoUtil, min * (horizontal ? 0.11 : 0.12), horizontal ? 2 : 4, "el producto");
    const sub = e.eslogan ? ajustar(e.eslogan, anchoUtil, min * 0.05, 2, "el eslogan") : null;
    const hProd = prod.lineas.length * alturaLinea(prod.tamano);
    const hSub = sub ? sub.lineas.length * alturaLinea(sub.tamano) + min * 0.03 : 0;
    const total = hProd + hSub + min * 0.04;
    const y0 = Math.max(z.arriba + marca.tamano * 1.6, centroY - total / 2);
    if (e.logotipo) capas.push({ tipo: "imagen", ruta: e.logotipo, ancho: logoAncho, alto: logoAlto, x: cx, y: z.arriba + logoAlto / 2, inicio: 0.1, fin: d1 });
    else capas.push({ tipo: "texto", lineas: marca.lineas, tamano: marca.tamano, color: pal.acento, x: cx, y: z.arriba, anim: "aparecer", inicio: 0.1, fin: d1 });
    capas.push({ tipo: "texto", lineas: prod.lineas, tamano: prod.tamano, color: pal.texto, x: cx, y: y0, anim: pl.animTitulo, inicio: 0.3, fin: d1, entradaSec: 0.7 });
    capas.push({ tipo: "forma", forma: "rect", ancho: Math.min(prod.ancho, anchoUtil) * 0.4, alto: Math.max(4, min * 0.01), color: pal.acento, opacidad: 1, x: cx, y: y0 + hProd + min * 0.015, mov: "fijo", inicio: 0.6, fin: d1 });
    if (sub) capas.push({ tipo: "texto", lineas: sub.lineas, tamano: sub.tamano, color: pal.texto, x: cx, y: y0 + hProd + min * 0.04, anim: "subir", inicio: 0.8, fin: d1 });
    esc.push({ id: "gancho", duracionSec: d1, fondo: { desde: pal.fondoDesde, hasta: pal.fondoHasta }, capas });
  }

  // Escena 2: oferta y precio.
  {
    const capas: Capa[] = [];
    const radio = Math.min(anchoUtil, altoUtil) * 0.78;
    capas.push({ tipo: "forma", forma: "circulo", ancho: radio, alto: radio, color: pal.acento, opacidad: 0.3, x: cx, y: centroY, mov: "pulso", amp: 0.1, periodoSec: 1.6, inicio: 0, fin: d2 });
    const precio = ajustar(formatearPrecio(e.precio, moneda), anchoUtil * 0.9, min * (horizontal ? 0.22 : 0.2), 1, "el precio");
    const oferta = e.oferta ? ajustar(e.oferta, anchoUtil, min * 0.07, 2, "la oferta") : null;
    const anterior = e.precioAnterior !== undefined ? ajustar(formatearPrecio(e.precioAnterior, moneda), anchoUtil * 0.6, min * 0.08, 1, "el precio anterior") : null;
    const hPrecio = alturaLinea(precio.tamano);
    const hOferta = oferta ? oferta.lineas.length * alturaLinea(oferta.tamano) : 0;
    const hAnt = anterior ? alturaLinea(anterior.tamano) : 0;
    const total = hOferta + hAnt + hPrecio;
    let y = Math.max(z.arriba, centroY - total / 2);
    if (oferta) { capas.push({ tipo: "texto", lineas: oferta.lineas, tamano: oferta.tamano, color: pal.acento, x: cx, y, anim: "bajar", inicio: 0.1, fin: d2 }); y += hOferta; }
    if (anterior) {
      capas.push({ tipo: "texto", lineas: anterior.lineas, tamano: anterior.tamano, color: pal.texto, x: cx, y, anim: "aparecer", inicio: 0.3, fin: d2 });
      // Tachado: línea sobre el precio anterior, con el ancho estimado del texto.
      capas.push({ tipo: "forma", forma: "rect", ancho: anterior.ancho, alto: Math.max(3, anterior.tamano * 0.07), color: pal.acento2, opacidad: 1, x: cx, y: y + anterior.tamano * 0.68, mov: "fijo", inicio: 0.7, fin: d2 });
      y += hAnt;
    }
    capas.push({ tipo: "texto", lineas: precio.lineas, tamano: precio.tamano, color: pal.texto, x: cx, y, anim: "zoom", inicio: 0.5, fin: d2, entradaSec: 0.6 });
    esc.push({ id: "oferta", duracionSec: d2, fondo: { desde: pal.fondoHasta, hasta: pal.fondoDesde }, capas });
  }

  // Escena 3: tarjeta final (marca, CTA en botón, logotipo, subtítulo).
  {
    const capas: Capa[] = [];
    const tf = e.tarjetaFinal ?? {};
    const marca = ajustar(tf.texto ?? e.marca, anchoUtil, min * 0.1, 2, "la tarjeta final");
    const padX = min * 0.05;
    const cta = ajustar(e.cta, anchoUtil - 2 * padX, min * 0.075, 1, "la llamada a la acción");
    const sub = tf.subtitulo ? ajustar(tf.subtitulo, anchoUtil, min * 0.045, 2, "el subtítulo de la tarjeta final") : null;
    const hMarca = marca.lineas.length * alturaLinea(marca.tamano);
    const botonAlto = Math.round(cta.tamano * 1.9);
    const botonAncho = Math.round(Math.min(anchoUtil, cta.ancho + 2 * padX));
    const hSub = sub ? sub.lineas.length * alturaLinea(sub.tamano) + min * 0.03 : 0;
    const hLogo = e.logotipo ? logoAlto + min * 0.04 : 0;
    const total = hLogo + hMarca + min * 0.05 + botonAlto + hSub;
    let y = Math.max(z.arriba, centroY - total / 2);
    if (e.logotipo) { capas.push({ tipo: "imagen", ruta: e.logotipo, ancho: logoAncho, alto: logoAlto, x: cx, y: y + logoAlto / 2, inicio: 0.1, fin: d3 }); y += hLogo; }
    capas.push({ tipo: "texto", lineas: marca.lineas, tamano: marca.tamano, color: pal.texto, x: cx, y, anim: "subir", inicio: 0.1, fin: d3 });
    y += hMarca + min * 0.05;
    capas.push({ tipo: "forma", forma: "rect", ancho: botonAncho, alto: botonAlto, color: pal.acento, opacidad: 1, x: cx, y: y + botonAlto / 2, mov: "pulso", amp: 0.06, periodoSec: 1.2, inicio: 0.4, fin: d3 });
    // El texto del botón lleva color legible sobre el acento; el borde se anula para que no ensucie.
    capas.push({ tipo: "texto", lineas: cta.lineas, tamano: cta.tamano, color: colorLegible(pal.acento), x: cx, y: y + (botonAlto - alturaLinea(cta.tamano)) / 2 + cta.tamano * 0.04, anim: "aparecer", inicio: 0.5, fin: d3, borde: 0, colorBorde: pal.acento });
    y += botonAlto + min * 0.03;
    if (sub) capas.push({ tipo: "texto", lineas: sub.lineas, tamano: sub.tamano, color: pal.texto, x: cx, y, anim: "aparecer", inicio: 0.8, fin: d3 });
    esc.push({ id: "tarjeta-final", duracionSec: d3, fondo: { desde: pal.fondoDesde, hasta: pal.fondoHasta }, capas });
  }

  const proyecto: ProyectoCapas = {
    area: "publicidad", titulo: `${e.marca.trim()} - ${e.producto.trim()}`, formato, fps: e.fps ?? 25, size, zonaSegura: z,
    escenas: esc, transicion: { tipo: e.transicion ?? pl.transicion, duracionSec: 0.4 },
  };
  const malo = [...validarProyectoCapas(proyecto), ...comprobarTextoDentro(proyecto)];
  if (malo.length) throw new Error(`No se pudo construir la variante ${formato}: ${malo.join(" ")}`);
  return proyecto;
}

/** Las tres variantes automáticas (9:16, 1:1 y 16:9). */
export function construirVariantesPublicidad(e: EntradaPublicidad, opts: OpcionesPublicidad = {}): Record<MotionFormat, ProyectoCapas> {
  return {
    "9:16": construirPublicidad(e, "9:16", opts),
    "1:1": construirPublicidad(e, "1:1", opts),
    "16:9": construirPublicidad(e, "16:9", opts),
  };
}

