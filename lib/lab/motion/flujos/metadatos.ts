/*
 * Flujos de nodos de Motion Graphics — metadatos para redes (títulos, descripción, hashtags) sin LLM.
 * Qué hace: a partir del guion/tema y de plantillas fijas genera, de forma DETERMINISTA (misma entrada → misma salida),
 * 3 títulos, una descripción y hashtags, respetando los límites de cada red. Extrae palabras clave por frecuencia
 * (sin palabras vacías en español). Solo produce TEXTO para que el usuario lo copie: nada se publica ni se envía fuera
 * (constante PUBLICA_EN_REDES = false en tipos.ts; no existe ningún nodo «publicar»).
 * Integración con el asistente local (pendiente): `MejoraConAsistente` es el punto de enganche. El asistente de
 * lib/lab/prompts/ (adaptador.ts: plan JSON validado contra esquema) recibiría el borrador de `generarMetadatos` y devolvería
 * una variante; el resultado se pasaría por `normalizarMetadatos` (mismos límites) y, si el asistente no está o falla, se
 * usa el borrador determinista. Nada de eso está conectado todavía.
 * Sin verificar: calidad editorial real de los textos (plantillas simples) y los límites actuales de cada red.
 */
export type RedDestino = "youtube" | "tiktok" | "instagram";
export interface EntradaMetadatos { guion: string; titulo?: string; canal?: string; red?: RedDestino }
export interface Metadatos { red: RedDestino; titulos: string[]; descripcion: string; hashtags: string[]; palabrasClave: string[] }
/** Enganche futuro con el asistente local; recibe el borrador y devuelve texto mejorado (o lanza si no está disponible). */
export type MejoraConAsistente = (borrador: Metadatos) => Promise<Metadatos>;

export const LIMITES_RED: Record<RedDestino, { titulo: number; descripcion: number; hashtags: number }> = {
  youtube: { titulo: 100, descripcion: 5000, hashtags: 15 },
  tiktok: { titulo: 90, descripcion: 2200, hashtags: 5 },
  instagram: { titulo: 125, descripcion: 2200, hashtags: 15 },
};

const VACIAS = new Set(("de la que el en y a los del se las por un para con no una su al lo como más pero sus le ya o este sí porque esta entre cuando muy sin sobre también me hasta hay donde quien desde todo nos durante todos uno les ni contra otros ese eso ante ellos e esto mí antes algunos qué unos yo otro otras otra él tanto esa estos mucho quienes nada muchos cual poco ella estar estas algunas algo nosotros mi mis tú te ti tu tus ellas nosotras vosotros vosotras os mío mía míos mías tuyo tuya suyo suya nuestro nuestra es son era fue ser está están eres soy hoy aquí ahí allí luego esa ese esos esas narrador").split(" "));

const quitarAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
const sinMarcas = (s: string) => s.split("\n").filter((l) => !/^\s*(#|---)/.test(l)).map((l) => l.replace(/^[^:\n]{1,30}:\s*/, "")).join(" ");

export function palabrasClave(texto: string, max = 6): string[] {
  const cuenta = new Map<string, { n: number; primera: number }>();
  const palabras = sinMarcas(texto).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  palabras.forEach((p, i) => {
    if (p.length < 4 || VACIAS.has(p) || /^\d+$/.test(p)) return;
    const c = cuenta.get(p);
    if (c) c.n++; else cuenta.set(p, { n: 1, primera: i });
  });
  return [...cuenta.entries()].sort((a, b) => b[1].n - a[1].n || a[1].primera - b[1].primera || (a[0] < b[0] ? -1 : 1)).slice(0, max).map(([p]) => p);
}

const recortar = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);
const mayus = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const hashtag = (p: string) => `#${quitarAcentos(p).replace(/[^a-zA-Z0-9]/g, "")}`;

export function generarMetadatos(e: EntradaMetadatos): Metadatos {
  const red: RedDestino = e.red ?? "youtube";
  const lim = LIMITES_RED[red];
  const claves = palabrasClave(`${e.titulo ?? ""} ${e.guion}`);
  const tema = (e.titulo ?? "").trim() || (claves.length ? mayus(claves.slice(0, 2).join(" y ")) : "Tu historia");
  const titulos = [`${tema}: lo que tienes que ver`, `${tema} en menos de un minuto`, `La historia de ${tema}`].map((t) => recortar(t, lim.titulo));
  const frases = sinMarcas(e.guion).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  const resumen = frases.slice(0, 2).join(" ");
  const base = `${resumen ? `${recortar(resumen, 300)}\n\n` : ""}${tema}${e.canal ? ` · ${e.canal}` : ""}`;
  const hashtags = [...new Set([...claves.map(hashtag), ...(e.canal ? [hashtag(e.canal)] : []), "#motiongraphics"])].filter((h) => h.length > 2).slice(0, lim.hashtags);
  const descripcion = recortar(`${base}\n\n${hashtags.join(" ")}`, lim.descripcion);
  return { red, titulos, descripcion, hashtags, palabrasClave: claves };
}

/** Aplica los límites de la red a unos metadatos de origen no confiable (p. ej. la respuesta de un asistente). */
export function normalizarMetadatos(m: Metadatos): Metadatos {
  const lim = LIMITES_RED[m.red];
  const hashtags = [...new Set(m.hashtags.map((h) => (h.startsWith("#") ? h : `#${h}`)).map((h) => h.replace(/[^#\p{L}\p{N}]/gu, "")).filter((h) => h.length > 1))].slice(0, lim.hashtags);
  return { ...m, titulos: m.titulos.slice(0, 5).map((t) => recortar(t.trim(), lim.titulo)).filter(Boolean), descripcion: recortar(m.descripcion, lim.descripcion), hashtags };
}
