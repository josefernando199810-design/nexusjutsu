/*
 * Fase 13 (herramientas): estimación del ancho de texto y ajuste (salto de línea + tamaño) para que
 * ningún texto se salga de la zona segura.
 *
 * Qué hace: `anchoTexto` suma anchos por carácter (tabla en em de DejaVu Sans Bold, la fuente que usa el
 * motor por defecto; "normal" aplica un factor menor y "otra" un margen de seguridad mayor) y
 * `ajustarTexto` baja el tamaño y envuelve en líneas hasta que cabe.
 *
 * Decisión: es una ESTIMACIÓN conservadora (sobreestima unos pocos %), no medición de la fuente real; la
 * prueba compara con el ancho real dibujado por ffmpeg (cropdetect) en DejaVu Sans Bold.
 * Integración: módulo puro. Falta verificar: otras fuentes del usuario (Windows: Arial Bold, usa "otra"),
 * idiomas con escritura compleja, emoji.
 */
export type FamiliaFuente = "dejavu-negrita" | "dejavu" | "otra";

const FACTOR: Record<FamiliaFuente, number> = { "dejavu-negrita": 1.02, dejavu: 0.94, otra: 1.12 };

// Anchos en em de DejaVu Sans Bold (aproximados, redondeados hacia arriba).
const ESPECIALES: Record<string, number> = {
  " ": 0.35, i: 0.35, j: 0.35, l: 0.35, ".": 0.38, ",": 0.38, ":": 0.4, ";": 0.4, "!": 0.46, "|": 0.4, "'": 0.28, "\"": 0.55,
  "(": 0.46, ")": 0.46, "-": 0.42, f: 0.44, t: 0.48, r: 0.5, I: 0.4, J: 0.4, m: 1.04, w: 0.93, M: 1.1, W: 1.14, "%": 1.0, "€": 0.7,
  "@": 1.0, "&": 0.9, "#": 0.84, "/": 0.4, "¡": 0.46, "¿": 0.6,
};

export function anchoCaracter(c: string): number {
  const base = c.normalize("NFD")[0] ?? c;
  if (ESPECIALES[base] !== undefined) return ESPECIALES[base];
  if (/[0-9]/.test(base)) return 0.7;
  if (/[A-Z]/.test(base)) return 0.86;
  if (/[a-z]/.test(base)) return 0.68;
  return 0.9; // símbolos, CJK u otros: margen amplio
}

export function anchoTexto(texto: string, tamano: number, familia: FamiliaFuente = "dejavu-negrita", borde = 0): number {
  let em = 0;
  for (const c of Array.from(texto)) em += anchoCaracter(c);
  return em * tamano * FACTOR[familia] + 2 * borde;
}

export function envolverTexto(texto: string, anchoMax: number, tamano: number, familia: FamiliaFuente = "dejavu-negrita", borde = 0): string[] {
  const lineas: string[] = [];
  let actual = "";
  for (const palabra of texto.trim().split(/\s+/).filter(Boolean)) {
    const prueba = actual ? `${actual} ${palabra}` : palabra;
    if (actual && anchoTexto(prueba, tamano, familia, borde) > anchoMax) { lineas.push(actual); actual = palabra; } else actual = prueba;
  }
  if (actual) lineas.push(actual);
  return lineas;
}

export interface OpcionesAjuste {
  tamanoMax: number;
  tamanoMin?: number;
  maxLineas?: number;
  familia?: FamiliaFuente;
  borde?: number;
}

export interface TextoAjustado { lineas: string[]; tamano: number; ancho: number; desborda: boolean }

/** Tamaño más grande (en pasos de 2 px) con el que el texto cabe en `anchoMax` y en `maxLineas`. */
export function ajustarTexto(texto: string, anchoMax: number, o: OpcionesAjuste): TextoAjustado {
  const familia = o.familia ?? "dejavu-negrita";
  const minimo = Math.max(8, Math.round(o.tamanoMin ?? o.tamanoMax / 2));
  const maxLineas = o.maxLineas ?? 2;
  const borde = o.borde ?? 0;
  let ultimo: TextoAjustado | null = null;
  for (let t = Math.round(o.tamanoMax); t >= minimo; t -= 2) {
    const lineas = envolverTexto(texto, anchoMax, t, familia, borde);
    const ancho = Math.max(0, ...lineas.map((l) => anchoTexto(l, t, familia, borde)));
    ultimo = { lineas, tamano: t, ancho, desborda: ancho > anchoMax || lineas.length > maxLineas };
    if (!ultimo.desborda) return ultimo;
  }
  return ultimo ?? { lineas: [texto.trim()], tamano: minimo, ancho: anchoTexto(texto, minimo, familia, borde), desborda: true };
}
