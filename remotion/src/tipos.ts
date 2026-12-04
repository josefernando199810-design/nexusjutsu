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

/** «Secuencia de fotos» (Secuencia cinematográfica · Unir imágenes y crear video). Las imágenes viajan como data-URI ya a la resolución de salida. */
export type EscenaSecuencia = {
  /** data:image/jpeg;base64,… (ya recortada «cover» al tamaño de salida y con el color uniforme aplicado). */
  src: string;
  inicioFotograma: number;
  fotogramas: number;
  subtitulo: string;
};
export type PropsSecuencia = PropsBase & {
  escenas: EscenaSecuencia[];
  transicion: "corte" | "fundido" | "fundido-negro";
  transicionFotogramas: number;
  movimiento: "ninguno" | "zoom" | "paneo-h" | "paneo-v" | "parallax";
  intensidad: number;
};
export const PROPS_SECUENCIA_CLAVES = [...PROPS_BASE_CLAVES, "escenas", "transicion", "transicionFotogramas", "movimiento", "intensidad"] as const;
