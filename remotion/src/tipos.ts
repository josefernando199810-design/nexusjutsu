// Props de las composiciones. El adaptador de Nexusjutsu (lib/lab/motion/remotion/props.ts) valida el MISMO contrato
// antes de escribir el JSON: si cambias un campo aquí, cámbialo allí (hay una prueba que compara los nombres).
export type PropsBase = {
  ancho: number;
  alto: number;
  fps: number;
  duracionSec: number;
  fondoDesde: string;
  fondoHasta: string;
  colorTexto: string;
  colorAcento: string;
};

export type PropsTitulo = PropsBase & {
  /** Palabras o líneas que aparecen una tras otra (tipografía cinética). */
  palabras: string[];
  bpm: number;
  palabrasPorPulso: number;
};

export type PropsTarjeta = PropsBase & {
  marca: string;
  producto: string;
  eslogan: string;
  oferta: string;
  /** Precio ya formateado (p. ej. «19,99 €»); vacío si no hay. */
  precio: string;
  precioAnterior: string;
  cta: string;
};

/** «Doodle 2D» de Historias animadas: la historia ya compilada (contrato en lib/lab/motion/herramientas/doodle-dibujo.ts). */
export type PropsDoodle = PropsBase & {
  historia: import("../../lib/lab/motion/herramientas/doodle-dibujo").HistoriaDoodle;
};

export const PROPS_BASE_CLAVES = ["ancho", "alto", "fps", "duracionSec", "fondoDesde", "fondoHasta", "colorTexto", "colorAcento"] as const;
export const PROPS_TITULO_CLAVES = [...PROPS_BASE_CLAVES, "palabras", "bpm", "palabrasPorPulso"] as const;
export const PROPS_TARJETA_CLAVES = [...PROPS_BASE_CLAVES, "marca", "producto", "eslogan", "oferta", "precio", "precioAnterior", "cta"] as const;
export const PROPS_DOODLE_CLAVES = [...PROPS_BASE_CLAVES, "historia"] as const;
