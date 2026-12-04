// Secuencia cinematográfica — guía visual compartida → texto y semillas. Módulo PURO.
// La guía NO es solo un texto: aquí se calcula la parte de TEXTO (prompt fijo de guía, negativo) y la semilla derivada por escena; la
// parte de condicionamiento real (referencias IP-Adapter/Redux solo si los nodos existen, LoRA, escenas aprobadas como referencia) está
// en referencias.ts y se declara por escena cuando algo no pudo aplicarse.
import { createHash } from "node:crypto";
import { ETIQUETA_BLOQUEO, SEMILLA_MAX, type Bloqueo, type Escena, type Guia } from "./tipos.ts";

/** Nombre aproximado de un color #RRGGBB (para que el texto de la guía lo entienda un modelo de imagen). */
export function nombreColor(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
  if (!m) return hex;
  const [r, g, b] = [m[1], m[2], m[3]].map((x) => parseInt(x, 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.1) return "negro";
  if (l > 0.93) return "blanco";
  if (s < 0.12) return l < 0.4 ? "gris oscuro" : l > 0.7 ? "gris claro" : "gris";
  let h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  const tono = h < 15 || h >= 345 ? "rojo" : h < 40 ? "naranja" : h < 65 ? "amarillo" : h < 160 ? "verde" : h < 195 ? "turquesa" : h < 255 ? "azul" : h < 290 ? "violeta" : "rosa";
  return `${tono}${l < 0.3 ? " oscuro" : l > 0.7 ? " claro" : ""}`;
}

const FRASE_BLOQUEO: Partial<Record<Bloqueo, string>> = {
  identidad: "el mismo personaje en todas las imágenes", rostro: "mismo rostro", proporciones: "mismas proporciones corporales", vestimenta: "misma vestimenta",
  accesorios: "mismos accesorios", sombras: "sombras coherentes", texturas: "mismas texturas de materiales", continuidad: "continuidad visual con las escenas anteriores",
};

/** Texto fijo de la guía (el mismo para todas las escenas): estilo, paleta, luz, dirección, personajes y frases de los bloqueos activos. */
export function promptGuia(guia: Guia, estiloVisual = "Auto"): string {
  const partes: string[] = [];
  if (estiloVisual && estiloVisual !== "Auto") partes.push(`estilo ${estiloVisual}`);
  if (guia.estilo.trim()) partes.push(guia.estilo.trim());
  if (guia.paleta.length) partes.push(`paleta de colores: ${[...new Set(guia.paleta.map(nombreColor))].join(", ")}`);
  if (guia.iluminacion.trim()) partes.push(`iluminación: ${guia.iluminacion.trim()}`);
  if (guia.direccion.trim()) partes.push(`dirección: ${guia.direccion.trim()}`);
  for (const p of guia.personajesInfo) {
    const rasgos = p.rasgos.length ? `, ${p.rasgos.join(", ")}` : "";
    partes.push(`${p.nombre}${p.descripcion ? `: ${p.descripcion}` : ""}${rasgos}`);
  }
  const frases = guia.bloqueos.map((b) => FRASE_BLOQUEO[b]).filter((x): x is string => !!x);
  if (frases.length) partes.push(frases.join(", "));
  return partes.join(". ");
}
/** Prompt final de una escena: lo que describe la escena + el texto fijo de la guía. */
export function promptDeEscena(promptEscena: string, guia: Guia, estiloVisual = "Auto"): string {
  const g = promptGuia(guia, estiloVisual);
  const e = promptEscena.replace(/@\d{1,2}\b/g, "").replace(/\s{2,}/g, " ").trim();
  return g ? `${e}. ${g}` : e;
}
export const textoBloqueos = (b: readonly Bloqueo[]) => (b.length ? b.map((x) => ETIQUETA_BLOQUEO[x]).join(", ") : "ninguno");

/**
 * Semilla de una escena DERIVADA de la semilla base, de la escena (id estable: no cambia al reordenar) y del intento: la misma
 * escena con el mismo intento da siempre la misma semilla, y regenerar (intento+1) da una distinta. Con `semillaIdentica` todas usan la base.
 */
export function semillaEscena(guia: Pick<Guia, "semillaBase" | "semillaIdentica">, escena: Pick<Escena, "id" | "intentos">): number {
  if (guia.semillaIdentica) return guia.semillaBase;
  const h = createHash("sha256").update(`nexusjutsu-secuencia:${guia.semillaBase}:${escena.id}:${escena.intentos}`).digest();
  return h.readUIntBE(0, 6) % (SEMILLA_MAX + 1);
}
