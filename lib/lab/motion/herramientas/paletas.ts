/*
 * Fase 13 (herramientas): paletas de color compartidas por Historias animadas, Publicidad animada y
 * Animación creativa, con utilidades de contraste (WCAG) para elegir un color de texto legible.
 *
 * Integración: módulo puro; la interfaz solo necesita `PALETAS` (id + nombre) para el selector.
 * Falta verificar: apariencia en pantallas reales (solo se comprueba contraste numérico y fotogramas por CPU).
 */
export interface Paleta {
  id: string;
  nombre: string;
  fondoDesde: string;
  fondoHasta: string;
  texto: string;
  acento: string;
  acento2: string;
  suave: string;
}

export const PALETAS: Record<string, Paleta> = {
  neon: { id: "neon", nombre: "Neón nocturno", fondoDesde: "#0B0B2B", fondoHasta: "#3A0CA3", texto: "#FFFFFF", acento: "#00F5D4", acento2: "#F15BB5", suave: "#9B5DE5" },
  pastel: { id: "pastel", nombre: "Pastel suave", fondoDesde: "#FDE2E4", fondoHasta: "#CDE7F0", texto: "#2B2D42", acento: "#D90429", acento2: "#118AB2", suave: "#FFB5A7" },
  oceano: { id: "oceano", nombre: "Océano", fondoDesde: "#03045E", fondoHasta: "#0077B6", texto: "#FFFFFF", acento: "#FFD166", acento2: "#90E0EF", suave: "#48CAE4" },
  atardecer: { id: "atardecer", nombre: "Atardecer", fondoDesde: "#6A040F", fondoHasta: "#C1121F", texto: "#FFFFFF", acento: "#FFBA08", acento2: "#FAA307", suave: "#E85D04" },
  mono: { id: "mono", nombre: "Monocromo", fondoDesde: "#111111", fondoHasta: "#3A3A3A", texto: "#FFFFFF", acento: "#FFD60A", acento2: "#BBBBBB", suave: "#777777" },
  cuento: { id: "cuento", nombre: "Cuento cálido", fondoDesde: "#3D2C5E", fondoHasta: "#7B3F61", texto: "#FFFFFF", acento: "#FFC857", acento2: "#8FD694", suave: "#B88FD6" },
  bosque: { id: "bosque", nombre: "Bosque", fondoDesde: "#0B3D2E", fondoHasta: "#2D6A4F", texto: "#FFFFFF", acento: "#FFE066", acento2: "#B7E4C7", suave: "#74C69D" },
};

export function obtenerPaleta(id: string): Paleta {
  const p = PALETAS[id];
  if (!p) throw new Error(`Paleta desconocida: ${id}. Opciones: ${Object.keys(PALETAS).join(", ")}.`);
  return p;
}

function canal(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

/** Luminancia relativa WCAG de un color #RRGGBB. */
export function luminancia(c: string): number {
  const n = (i: number) => canal(parseInt(c.slice(1 + 2 * i, 3 + 2 * i), 16));
  return 0.2126 * n(0) + 0.7152 * n(1) + 0.0722 * n(2);
}

export function contraste(a: string, b: string): number {
  const la = luminancia(a);
  const lb = luminancia(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Negro o blanco, el que más contraste dé sobre `fondo`. */
export function colorLegible(fondo: string): string {
  return contraste("#FFFFFF", fondo) >= contraste("#000000", fondo) ? "#FFFFFF" : "#000000";
}
