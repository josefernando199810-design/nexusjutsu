/*
 * «Doodle 2D» (dentro de Historias animadas): dibujo vectorial puro. SIN importaciones: lo usan tanto Node (render con
 * ffmpeg/librsvg, pruebas) como la composición Remotion (remotion/src/HistoriaDoodle.tsx), así que el fotograma es el mismo
 * dibujo SVG con cualquiera de los dos motores.
 *
 * Contiene: tipos de la historia ya compilada, vocabularios (expresiones, acciones, efectos, fondos, paleta plana),
 * validación estricta de la historia compilada (la usa también la validación de props de Remotion) y `svgFotograma`, que
 * devuelve el SVG de un instante `t` de la historia. Todo texto de usuario pasa por `escXml` (sin inyección) y los colores
 * solo se aceptan como #RRGGBB o nombre de la paleta. Personaje: cabeza, cuerpo de líneas, ojos, boca por expresión, pelo,
 * accesorio y ropa de color plano; contornos negros. Animaciones: entrar, saltar, caminar en sitio, saludar, temblar,
 * parpadeo, boca al hablar, y efectos corazón / sudor / exclamación / interrogación / ira.
 * Sin verificar: la calidad artística (estilo) no está validada por el usuario; la fuente depende del sistema.
 */

export type FormatoDoodle = "9:16" | "16:9" | "1:1";
export const FORMATOS_DOODLE: FormatoDoodle[] = ["9:16", "16:9", "1:1"];
/** Lienzo en unidades del viewBox (la salida real escala por width/height). */
export const LIENZO: Record<FormatoDoodle, { w: number; h: number }> = { "9:16": { w: 900, h: 1600 }, "16:9": { w: 1600, h: 900 }, "1:1": { w: 1200, h: 1200 } };

export const EXPRESIONES = ["neutral", "alegre", "triste", "sorpresa", "enfado", "enamorado", "miedo", "risa", "verguenza"] as const;
export type Expresion = (typeof EXPRESIONES)[number];
export const ACCIONES = ["quieto", "entrar", "saltar", "caminar", "saludar", "temblar"] as const;
export type Accion = (typeof ACCIONES)[number];
export const EFECTOS = ["auto", "ninguno", "corazon", "sudor", "exclamacion", "interrogacion", "ira"] as const;
export type Efecto = (typeof EFECTOS)[number];
export const FONDOS = ["liso", "interior", "calle", "parque", "cafe", "noche"] as const;
export type Fondo = (typeof FONDOS)[number];
export const POSICIONES = ["izquierda", "centro", "derecha"] as const;
export type Posicion = (typeof POSICIONES)[number];
export const PELOS = ["corto", "largo", "pinchos", "moño", "calvo"] as const;
export type Pelo = (typeof PELOS)[number];
export const ACCESORIOS = ["ninguno", "gafas", "gorro", "lazo"] as const;
export type Accesorio = (typeof ACCESORIOS)[number];
export const TIPOS_GLOBO = ["habla", "piensa", "grita"] as const;
export type TipoGlobo = (typeof TIPOS_GLOBO)[number];

/** Colores planos con nombre (sin acentos). */
export const PALETA_DOODLE: Record<string, string> = {
  rojo: "#E4572E", azul: "#3A86FF", amarillo: "#FFD23F", verde: "#3BB273", rosa: "#FF8FAB",
  morado: "#8E5BD9", naranja: "#FF9F1C", turquesa: "#2EC4B6", gris: "#B0B7C3", blanco: "#FFFFFF",
};
export const PIELES: Record<string, string> = { clara: "#FFE0BD", media: "#F1C27D", morena: "#C68642", oscura: "#8D5524" };
export const COLORES_PELO: Record<string, string> = { negro: "#2B2B2B", castano: "#6F4E37", rubio: "#F2D16B", pelirrojo: "#D9531E", canoso: "#C9CED6" };
const FONDO_COLOR: Record<Fondo, { cielo: string; suelo: string }> = {
  liso: { cielo: "#FFF8E7", suelo: "#F4E6C3" }, interior: { cielo: "#FDE4CF", suelo: "#E6B88A" }, calle: { cielo: "#BFE3F7", suelo: "#B8BEC8" },
  parque: { cielo: "#C9ECFF", suelo: "#9BDB8A" }, cafe: { cielo: "#F6D8B8", suelo: "#B98B64" }, noche: { cielo: "#2B2F6B", suelo: "#3D4285" },
};

export const LIMITES_DOODLE = {
  titulo: 80, nombre: 20, rotulo: 80, texto: 140, personajes: 6, escenas: 12, escenasPorDefecto: 5, actoresPorEscena: 3, lineasPorEscena: 3,
  duracionEscena: [1.5, 12] as const, duracionTotalSec: 120, fps: [6, 30] as const,
};

export interface PersonajeDoodle { id: string; nombre: string; ropa: string; piel: string; pelo: Pelo; colorPelo: string; accesorio: Accesorio }
export interface ActorDoodle { personaje: string; expresion: Expresion; accion: Accion; posicion: Posicion; efecto: Efecto }
export interface LineaDoodle { personaje: string; texto: string; tipo: TipoGlobo; inicioSec: number; duracionSec: number }
export interface EscenaDoodle { fondo: Fondo; rotulo: string; duracionSec: number; actores: ActorDoodle[]; lineas: LineaDoodle[] }
export interface HistoriaDoodle { titulo: string; formato: FormatoDoodle; personajes: PersonajeDoodle[]; escenas: EscenaDoodle[] }

const HEX = /^#[0-9a-fA-F]{6}$/;
const ID = /^[A-Za-z0-9_-]{1,32}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const enLista = (l: readonly string[], v: unknown): boolean => typeof v === "string" && l.includes(v);

/** Escapa texto para SVG/XML: entidades, caracteres inválidos fuera y NFC. */
export function escXml(s: string): string {
  return String(s).normalize("NFC")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f￾￿]/g, "")
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Resuelve un color: #RRGGBB o nombre de la paleta (sin acentos, minúsculas). Devuelve null si no es válido. */
export function resolverColor(c: string, tabla: Record<string, string> = PALETA_DOODLE): string | null {
  if (HEX.test(c)) return c.toUpperCase();
  const k = c.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return tabla[k] ?? null;
}

/** Valida una historia ya compilada (entrada no confiable: props de Remotion, trabajos). Devuelve los problemas. */
export function validarHistoriaDoodle(x: unknown): string[] {
  const p: string[] = [];
  if (!x || typeof x !== "object" || Array.isArray(x)) return ["La historia doodle debe ser un objeto."];
  const h = x as Record<string, unknown>;
  const texto = (v: unknown, max: number, donde: string, obligatorio = false) => {
    if (typeof v !== "string") { p.push(`${donde}: debe ser texto.`); return; }
    if (CONTROL.test(v)) p.push(`${donde}: contiene caracteres de control.`);
    if (v.length > max) p.push(`${donde}: supera ${max} caracteres.`);
    if (obligatorio && !v.trim()) p.push(`${donde}: no puede estar vacío.`);
  };
  texto(h.titulo, LIMITES_DOODLE.titulo, "Título", true);
  if (!enLista(FORMATOS_DOODLE, h.formato)) p.push("Formato no admitido (9:16, 16:9 o 1:1).");
  const ids = new Set<string>();
  if (!Array.isArray(h.personajes) || h.personajes.length < 1 || h.personajes.length > LIMITES_DOODLE.personajes) p.push(`Debe haber entre 1 y ${LIMITES_DOODLE.personajes} personajes.`);
  else h.personajes.forEach((q, i) => {
    const d = `Personaje ${i + 1}`;
    const c = (q ?? {}) as Record<string, unknown>;
    if (typeof c.id !== "string" || !ID.test(c.id)) p.push(`${d}: identificador no válido.`);
    else if (ids.has(c.id)) p.push(`${d}: identificador repetido.`); else ids.add(c.id);
    texto(c.nombre, LIMITES_DOODLE.nombre, `${d}: nombre`, true);
    for (const k of ["ropa", "piel", "colorPelo"]) if (typeof c[k] !== "string" || !HEX.test(c[k] as string)) p.push(`${d}: «${k}» debe ser #RRGGBB.`);
    if (!enLista(PELOS, c.pelo)) p.push(`${d}: pelo desconocido.`);
    if (!enLista(ACCESORIOS, c.accesorio)) p.push(`${d}: accesorio desconocido.`);
  });
  if (!Array.isArray(h.escenas) || h.escenas.length < 1 || h.escenas.length > LIMITES_DOODLE.escenas) { p.push(`Debe haber entre 1 y ${LIMITES_DOODLE.escenas} escenas.`); return p; }
  let total = 0;
  h.escenas.forEach((q, i) => {
    const d = `Escena ${i + 1}`;
    const s = (q ?? {}) as Record<string, unknown>;
    if (!enLista(FONDOS, s.fondo)) p.push(`${d}: fondo desconocido.`);
    texto(s.rotulo, LIMITES_DOODLE.rotulo, `${d}: rótulo`);
    const dur = s.duracionSec;
    if (typeof dur !== "number" || !Number.isFinite(dur) || dur < LIMITES_DOODLE.duracionEscena[0] || dur > LIMITES_DOODLE.duracionEscena[1]) p.push(`${d}: la duración debe estar entre ${LIMITES_DOODLE.duracionEscena[0]} y ${LIMITES_DOODLE.duracionEscena[1]} s.`);
    else total += dur;
    if (!Array.isArray(s.actores) || s.actores.length < 1 || s.actores.length > LIMITES_DOODLE.actoresPorEscena) p.push(`${d}: debe tener entre 1 y ${LIMITES_DOODLE.actoresPorEscena} personajes en pantalla.`);
    else {
      const vistos = new Set<unknown>();
      s.actores.forEach((a, j) => {
        const t = (a ?? {}) as Record<string, unknown>;
        const m = `${d}, personaje ${j + 1}`;
        if (typeof t.personaje !== "string" || !ids.has(t.personaje)) p.push(`${m}: no existe.`);
        else if (vistos.has(t.personaje)) p.push(`${m}: aparece dos veces en la escena.`); else vistos.add(t.personaje);
        if (!enLista(EXPRESIONES, t.expresion)) p.push(`${m}: expresión desconocida.`);
        if (!enLista(ACCIONES, t.accion)) p.push(`${m}: acción desconocida.`);
        if (!enLista(POSICIONES, t.posicion)) p.push(`${m}: posición desconocida.`);
        if (!enLista(EFECTOS, t.efecto)) p.push(`${m}: efecto desconocido.`);
      });
    }
    if (!Array.isArray(s.lineas) || s.lineas.length > LIMITES_DOODLE.lineasPorEscena) p.push(`${d}: demasiadas líneas de diálogo (máximo ${LIMITES_DOODLE.lineasPorEscena}).`);
    else s.lineas.forEach((l, j) => {
      const t = (l ?? {}) as Record<string, unknown>;
      const m = `${d}, diálogo ${j + 1}`;
      if (typeof t.personaje !== "string" || !Array.isArray(s.actores) || !s.actores.some((a) => (a as Record<string, unknown>)?.personaje === t.personaje)) p.push(`${m}: habla un personaje que no está en la escena.`);
      texto(t.texto, LIMITES_DOODLE.texto, `${m}: texto`, true);
      if (!enLista(TIPOS_GLOBO, t.tipo)) p.push(`${m}: tipo de globo desconocido.`);
      for (const k of ["inicioSec", "duracionSec"]) if (typeof t[k] !== "number" || !Number.isFinite(t[k] as number) || (t[k] as number) < 0 || (t[k] as number) > 60) p.push(`${m}: «${k}» no válido.`);
    });
  });
  if (total > LIMITES_DOODLE.duracionTotalSec) p.push(`La historia dura ${total.toFixed(1)} s; el máximo es ${LIMITES_DOODLE.duracionTotalSec} s.`);
  return p;
}

/** Duración total (s) de una historia compilada. */
export const duracionHistoriaDoodle = (h: HistoriaDoodle): number => Math.round(h.escenas.reduce((a, s) => a + s.duracionSec, 0) * 1000) / 1000;

/* ------------------------------------------------------------------------------------------------------------------ */
/* Dibujo                                                                                                             */
/* ------------------------------------------------------------------------------------------------------------------ */

const NEGRO = "#111111";
const FUENTE = "'DejaVu Sans','Liberation Sans',Arial,Helvetica,sans-serif";
const num = (v: number): string => (Number.isFinite(v) ? (Math.round(v * 100) / 100).toString() : "0");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const salida = (u: number) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const rad = (g: number) => (g * Math.PI) / 180;
const trazo = (extra = "", w = 6) => `stroke="${NEGRO}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" ${extra}`;

/** Efecto efectivo: «auto» deriva de la expresión. */
export function efectoDe(a: ActorDoodle): Exclude<Efecto, "auto"> {
  if (a.efecto !== "auto") return a.efecto;
  return ({ enamorado: "corazon", miedo: "sudor", verguenza: "sudor", sorpresa: "exclamacion", enfado: "ira" } as Record<string, Exclude<Efecto, "auto">>)[a.expresion] ?? "ninguno";
}

/** Divide un texto en líneas de como mucho `max` caracteres (por palabras; parte palabras larguísimas). */
export function envolver(texto: string, max: number): string[] {
  const out: string[] = [];
  let cur = "";
  for (let w of texto.trim().split(/\s+/)) {
    while (w.length > max) { if (cur) { out.push(cur); cur = ""; } out.push(w.slice(0, max)); w = w.slice(max); }
    if (!cur) cur = w; else if ((cur + " " + w).length <= max) cur += " " + w; else { out.push(cur); cur = w; }
  }
  if (cur) out.push(cur);
  return out;
}

/* ---- ojos, cejas y boca por expresión (coordenadas locales de la cabeza: centro en 0,0, radio 58) ---- */
function ojos(e: Expresion, parpadeo: boolean, mira: number): string {
  const xs = [-21, 21];
  const dot = (x: number) => (parpadeo ? `<path d="M${x - 9},-4 L${x + 9},-4" ${trazo("fill=\"none\"", 5)}/>` : `<circle cx="${num(x + mira)}" cy="-4" r="6.5" fill="${NEGRO}"/>`);
  const arco = (x: number, arriba: boolean) => `<path d="M${x - 11},${arriba ? 2 : -8} Q${x},${arriba ? -16 : 10} ${x + 11},${arriba ? 2 : -8}" ${trazo("fill=\"none\"", 5)}/>`;
  const abierto = (x: number, r = 12) => `<circle cx="${x}" cy="-4" r="${r}" fill="#FFFFFF" ${trazo("", 4)}/><circle cx="${num(x + mira)}" cy="-3" r="${r * 0.4}" fill="${NEGRO}"/>`;
  const corazon = (x: number) => `<path d="M${x},9 C${x - 20},-4 ${x - 13},-20 ${x},-9 C${x + 13},-20 ${x + 20},-4 ${x},9 Z" fill="#FF4D6D" ${trazo("", 3.5)}/>`;
  switch (e) {
    case "alegre": return xs.map((x) => (parpadeo ? dot(x) : arco(x, true))).join("");
    case "risa": return xs.map((x) => `<path d="M${x - 10},-10 L${x + 8},-4 L${x - 10},2" ${trazo("fill=\"none\"", 5)} transform="${x > 0 ? `translate(${2 * x},0) scale(-1,1)` : ""}"/>`).join("");
    case "triste": return `${xs.map(dot).join("")}<path d="M-34,-20 L-12,-27" ${trazo("fill=\"none\"", 5)}/><path d="M34,-20 L12,-27" ${trazo("fill=\"none\"", 5)}/>`;
    case "enfado": return `${xs.map(dot).join("")}<path d="M-34,-27 L-12,-17" ${trazo("fill=\"none\"", 6)}/><path d="M34,-27 L12,-17" ${trazo("fill=\"none\"", 6)}/>`;
    case "sorpresa": return `${xs.map((x) => (parpadeo ? dot(x) : abierto(x, 13))).join("")}<path d="M-34,-27 Q-21,-37 -9,-27" ${trazo("fill=\"none\"", 4)}/><path d="M34,-27 Q21,-37 9,-27" ${trazo("fill=\"none\"", 4)}/>`;
    case "miedo": return `${xs.map((x) => (parpadeo ? dot(x) : abierto(x, 11))).join("")}<path d="M-34,-24 L-10,-31" ${trazo("fill=\"none\"", 4)}/><path d="M34,-24 L10,-31" ${trazo("fill=\"none\"", 4)}/>`;
    case "enamorado": return xs.map((x) => (parpadeo ? dot(x) : corazon(x))).join("") + `<circle cx="-38" cy="14" r="9" fill="#FF8FAB" opacity="0.8"/><circle cx="38" cy="14" r="9" fill="#FF8FAB" opacity="0.8"/>`;
    case "verguenza": return `${xs.map((x) => `<circle cx="${x}" cy="0" r="6" fill="${NEGRO}"/>`).join("")}<circle cx="-36" cy="14" r="10" fill="#FF8FAB" opacity="0.9"/><circle cx="36" cy="14" r="10" fill="#FF8FAB" opacity="0.9"/>`;
    default: return xs.map(dot).join("");
  }
}

function boca(e: Expresion, abierta: number): string {
  // `abierta` > 0 = hablando: óvalo con apertura variable (0..1).
  if (abierta > 0.05) {
    const h = 6 + abierta * 16;
    return `<ellipse cx="0" cy="32" rx="${num(10 + abierta * 4)}" ry="${num(h)}" fill="#7A1F2B" ${trazo("", 4.5)}/>`;
  }
  switch (e) {
    case "alegre": return `<path d="M-18,24 Q0,46 18,24" fill="none" ${trazo("", 5.5)}/>`;
    case "risa": return `<path d="M-24,22 Q0,22 24,22 Q22,52 0,52 Q-22,52 -24,22 Z" fill="#7A1F2B" ${trazo("", 5)}/><path d="M-14,40 Q0,34 14,40" fill="#FF8FAB" stroke="none"/>`;
    case "triste": return `<path d="M-16,40 Q0,24 16,40" fill="none" ${trazo("", 5.5)}/>`;
    case "sorpresa": return `<ellipse cx="0" cy="34" rx="9" ry="13" fill="#7A1F2B" ${trazo("", 4.5)}/>`;
    case "enfado": return `<path d="M-16,36 L-6,30 L6,36 L16,30" fill="none" ${trazo("", 5.5)}/>`;
    case "miedo": return `<path d="M-20,34 L-12,28 L-4,36 L4,28 L12,36 L20,30" fill="none" ${trazo("", 5)}/>`;
    case "enamorado": return `<path d="M-12,26 Q0,40 12,26" fill="none" ${trazo("", 5)}/>`;
    case "verguenza": return `<path d="M-16,34 Q-8,28 0,34 T16,34" fill="none" ${trazo("", 5)}/>`;
    default: return `<path d="M-12,34 L12,34" fill="none" ${trazo("", 5.5)}/>`;
  }
}

function peloDe(p: PersonajeDoodle): { atras: string; delante: string } {
  const f = `fill="${p.colorPelo}"`;
  switch (p.pelo) {
    case "corto": return { atras: "", delante: `<path d="M-57,-8 Q-62,-62 0,-64 Q62,-62 57,-8 Q40,-38 0,-40 Q-40,-38 -57,-8 Z" ${f} ${trazo("", 5)}/>` };
    case "largo": return { atras: `<path d="M-60,-10 Q-70,-70 0,-68 Q70,-70 60,-10 L66,70 L-66,70 Z" ${f} ${trazo("", 5)}/>`, delante: `<path d="M-57,-8 Q-60,-60 0,-62 Q60,-60 57,-8 Q30,-40 0,-38 Q-30,-40 -57,-8 Z" ${f} ${trazo("", 5)}/>` };
    case "pinchos": return { atras: "", delante: `<path d="M-56,-10 L-62,-50 L-36,-40 L-30,-78 L-8,-50 L8,-84 L22,-50 L44,-76 L46,-40 L66,-46 L56,-10 Q40,-34 0,-36 Q-40,-34 -56,-10 Z" ${f} ${trazo("", 5)}/>` };
    case "moño": return { atras: "", delante: `<circle cx="0" cy="-76" r="20" ${f} ${trazo("", 5)}/><path d="M-57,-8 Q-62,-62 0,-64 Q62,-62 57,-8 Q40,-38 0,-40 Q-40,-38 -57,-8 Z" ${f} ${trazo("", 5)}/>` };
    default: return { atras: "", delante: "" };
  }
}

function accesorioDe(p: PersonajeDoodle): string {
  switch (p.accesorio) {
    case "gafas": return `<circle cx="-21" cy="-4" r="16" fill="#FFFFFF" fill-opacity="0.35" ${trazo("", 4)}/><circle cx="21" cy="-4" r="16" fill="#FFFFFF" fill-opacity="0.35" ${trazo("", 4)}/><path d="M-5,-4 L5,-4" fill="none" ${trazo("", 4)}/>`;
    case "gorro": return `<path d="M-58,-14 Q-60,-86 0,-88 Q60,-86 58,-14 Z" fill="${p.ropa}" ${trazo("", 5)}/><rect x="-62" y="-26" width="124" height="16" rx="8" fill="#FFFFFF" ${trazo("", 5)}/><circle cx="0" cy="-92" r="10" fill="#FFFFFF" ${trazo("", 4)}/>`;
    case "lazo": return `<path d="M30,-62 L58,-80 L58,-44 Z M30,-62 L2,-80 L2,-44 Z" fill="#FF4D6D" ${trazo("", 4.5)}/><circle cx="30" cy="-62" r="7" fill="#FF4D6D" ${trazo("", 4)}/>`;
    default: return "";
  }
}

/* ---- efectos sobre la cabeza (coordenadas locales del personaje: pies en 0,0) ---- */
function efectoSvg(ef: Exclude<Efecto, "auto">, t: number): string {
  const corazonPath = (x: number, y: number, s: number, op: number) => `<path transform="translate(${num(x)},${num(y)}) scale(${num(s)})" d="M0,10 C-30,-15 -20,-40 0,-22 C20,-40 30,-15 0,10 Z" fill="#FF4D6D" opacity="${num(op)}" ${trazo("", 4)}/>`;
  switch (ef) {
    case "corazon": return [0, 1, 2].map((i) => { const ph = ((t * 0.7 + i / 3) % 1); return corazonPath(-50 + i * 50 + Math.sin(t * 3 + i) * 8, -330 - ph * 110, 0.7 + 0.35 * Math.sin(Math.PI * ph), 1 - ph * ph); }).join("");
    case "sudor": return [0, 1].map((i) => { const ph = ((t * 1.1 + i * 0.5) % 1); const x = i ? 70 : -72; return `<path transform="translate(${x},${num(-300 + ph * 60)})" d="M0,-18 C14,2 14,16 0,16 C-14,16 -14,2 0,-18 Z" fill="#7FD8FF" opacity="${num(1 - ph * 0.7)}" ${trazo("", 4)}/>`; }).join("");
    case "exclamacion": { const u = clamp(t / 0.35, 0, 1); const s = u < 1 ? 0.2 + 1.1 * (1 - Math.pow(1 - u, 3)) - 0.1 * Math.sin(u * Math.PI) : 1 + 0.06 * Math.sin(t * 8); return `<g transform="translate(70,${num(-345 - Math.sin(t * 6) * 3)}) scale(${num(s)})"><path d="M-12,-58 L12,-58 L8,-8 L-8,-8 Z" fill="#E4572E" ${trazo("", 5)}/><circle cx="0" cy="12" r="9" fill="#E4572E" ${trazo("", 4.5)}/></g>`; }
    case "interrogacion": { const u = clamp(t / 0.35, 0, 1); const s = 0.3 + 0.7 * salida(u); return `<g transform="translate(70,${num(-340 - Math.sin(t * 5) * 3)}) scale(${num(s)})"><path d="M-22,-44 Q-22,-66 0,-66 Q22,-66 22,-46 Q22,-30 0,-24 L0,-8" fill="none" ${trazo("", 11)} stroke="${NEGRO}"/><path d="M-22,-44 Q-22,-66 0,-66 Q22,-66 22,-46 Q22,-30 0,-24 L0,-8" fill="none" stroke="#FFD23F" stroke-width="5" stroke-linecap="round"/><circle cx="0" cy="12" r="9" fill="#FFD23F" ${trazo("", 4.5)}/></g>`; }
    case "ira": { const s = 1 + 0.15 * Math.sin(t * 10); return `<g transform="translate(46,${num(-318)}) scale(${num(s)})" fill="none" stroke="#D62828" stroke-width="7" stroke-linecap="round"><path d="M-16,-6 Q-16,-16 -6,-16"/><path d="M16,-6 Q16,-16 6,-16"/><path d="M-16,6 Q-16,16 -6,16"/><path d="M16,6 Q16,16 6,16"/></g>`; }
    default: return "";
  }
}

interface Pose { dx: number; dy: number; brazoI: number; brazoD: number; pieI: number; pieD: number; rot: number; caminando: boolean }

function poseDe(a: ActorDoodle, idx: number, tl: number, W: number, expr: Expresion): Pose {
  const t = tl + idx * 0.17;
  const base: Pose = { dx: 0, dy: Math.sin(t * 5) * 2, brazoI: 12, brazoD: 12, pieI: 4, pieD: -4, rot: expr === "triste" ? 5 : expr === "enamorado" ? -4 : 0, caminando: false };
  if (expr === "alegre" || expr === "risa") { base.brazoI = 28; base.brazoD = 28; }
  if (expr === "sorpresa" || expr === "miedo") { base.brazoI = 130; base.brazoD = 130; }
  if (expr === "enfado") { base.brazoI = 40; base.brazoD = 40; }
  if (expr === "triste") { base.brazoI = 5; base.brazoD = 5; }
  const camina = (v: number) => { const s = Math.sin(t * 2 * Math.PI * v); base.pieI = s * 26; base.pieD = -s * 26; base.brazoI = -s * 30 + 10; base.brazoD = s * 30 + 10; base.dy = -Math.abs(s) * 5; base.caminando = true; };
  switch (a.accion) {
    case "entrar": {
      const u = clamp(tl / 0.9, 0, 1);
      const desde = a.posicion === "derecha" ? W * 0.62 : -W * 0.62;
      base.dx = (1 - salida(u)) * desde;
      if (u < 1) camina(2.2);
      break;
    }
    case "saltar": {
      const p = (tl * 1.25 + idx * 0.2) % 1;
      base.dy = -4 * p * (1 - p) * 110;
      base.brazoI = 150 - p * 20; base.brazoD = 150 - p * 20;
      base.pieI = 14; base.pieD = -14;
      break;
    }
    case "caminar": camina(1.8); break;
    case "saludar": base.brazoD = 150 + Math.sin(t * 2 * Math.PI * 2.5) * 22; break;
    case "temblar": base.dx = Math.sin(t * 70) * 5; base.rot += Math.sin(t * 55) * 2; break;
    default: break;
  }
  return base;
}

function personajeSvg(p: PersonajeDoodle, a: ActorDoodle, idx: number, tl: number, W: number, hablando: number, nombreFs: number): string {
  const pose = poseDe(a, idx, tl, W, a.expresion);
  const parpadeo = ((tl + idx * 0.9) % 2.6) < 0.14;
  const mira = a.expresion === "verguenza" || a.expresion === "triste" ? 0 : Math.sin(tl * 0.9 + idx) * 2.5;
  const cadera = { x: 0, y: -95 };
  const pierna = (lado: number, ang: number) => { const hx = lado * 15; return `<path d="M${hx},${cadera.y} L${num(hx + Math.sin(rad(ang)) * 95)},${num(cadera.y + Math.cos(rad(ang)) * 95)}" fill="none" ${trazo("", 8)}/>`; };
  // Brazo: ángulo medido desde «colgando»; positivo = hacia fuera/arriba.
  const brazo = (lado: number, ang: number) => { const sx = lado * 34, sy = -176; const ex = sx + lado * Math.sin(rad(ang)) * 86, ey = sy + Math.cos(rad(ang)) * 86; return `<path d="M${sx},${sy} L${num(ex)},${num(ey)}" fill="none" ${trazo("", 8)}/><circle cx="${num(ex)}" cy="${num(ey)}" r="6.5" fill="${p.piel}" ${trazo("", 3.5)}/>`; };
  const hair = peloDe(p);
  const cabeza = `<g transform="translate(0,-243) rotate(${num(pose.rot)})">${hair.atras}<circle r="58" fill="${p.piel}" ${trazo("", 6)}/>${ojos(a.expresion, parpadeo, mira)}${boca(a.expresion, hablando)}${hair.delante}${accesorioDe(p)}</g>`;
  const torso = `<path d="M-34,-186 Q0,-196 34,-186 L30,-95 L-30,-95 Z" fill="${p.ropa}" ${trazo("", 6)}/>`;
  const efecto = efectoSvg(efectoDe(a), tl);
  const nombre = `<text x="0" y="${num(nombreFs * 1.35)}" text-anchor="middle" font-family="${FUENTE}" font-weight="700" font-size="${num(nombreFs)}" fill="${NEGRO}">${escXml(p.nombre)}</text>`;
  return `<g transform="translate(${num(pose.dx)},${num(pose.dy)}) rotate(${num(pose.rot * 0.4)},0,0)">${pierna(-1, pose.pieI)}${pierna(1, pose.pieD)}${brazo(-1, pose.brazoI)}${torso}${brazo(1, pose.brazoD)}${cabeza}${efecto}</g>${nombre}`;
}

/* ---- fondos planos ---- */
function fondoSvg(f: Fondo, W: number, H: number): string {
  const c = FONDO_COLOR[f];
  const suelo = H * 0.8;
  let s = `<rect width="${W}" height="${H}" fill="${c.cielo}"/><rect y="${num(suelo)}" width="${W}" height="${num(H - suelo)}" fill="${c.suelo}"/><path d="M0,${num(suelo)} L${W},${num(suelo)}" fill="none" ${trazo("", 5)}/>`;
  const k = Math.min(W, H);
  switch (f) {
    case "interior": s += `<rect x="${num(W * 0.62)}" y="${num(H * 0.14)}" width="${num(k * 0.3)}" height="${num(k * 0.3)}" fill="#BFE3F7" ${trazo("", 6)}/><path d="M${num(W * 0.62 + k * 0.15)},${num(H * 0.14)} v${num(k * 0.3)} M${num(W * 0.62)},${num(H * 0.14 + k * 0.15)} h${num(k * 0.3)}" fill="none" ${trazo("", 5)}/>`; break;
    case "calle": s += [0.08, 0.38, 0.68].map((x, i) => `<rect x="${num(W * x)}" y="${num(suelo - k * (0.35 + i * 0.08))}" width="${num(W * 0.24)}" height="${num(k * (0.35 + i * 0.08))}" fill="${["#FFB4A2", "#E5989B", "#B5838D"][i]}" ${trazo("", 5)}/>`).join("") + `<path d="M0,${num(H * 0.9)} L${W},${num(H * 0.9)}" fill="none" stroke="#FFFFFF" stroke-width="8" stroke-dasharray="40 30"/>`; break;
    case "parque": s += `<circle cx="${num(W * 0.2)}" cy="${num(H * 0.16)}" r="${num(k * 0.07)}" fill="#FFD23F" ${trazo("", 5)}/><rect x="${num(W * 0.93)}" y="${num(suelo - k * 0.3)}" width="${num(k * 0.05)}" height="${num(k * 0.3)}" fill="#8D5524" ${trazo("", 5)}/><circle cx="${num(W * 0.93 + k * 0.025)}" cy="${num(suelo - k * 0.36)}" r="${num(k * 0.16)}" fill="#3BB273" ${trazo("", 6)}/>`; break;
    case "cafe": s += `<rect x="${num(W * 0.05)}" y="${num(H * 0.1)}" width="${num(W * 0.9)}" height="${num(k * 0.06)}" fill="#8D5524" ${trazo("", 5)}/><circle cx="${num(W * 0.8)}" cy="${num(H * 0.26)}" r="${num(k * 0.06)}" fill="#FFFFFF" ${trazo("", 5)}/><path d="M${num(W * 0.8 + k * 0.06)},${num(H * 0.25)} q${num(k * 0.04)},0 0,${num(k * 0.04)}" fill="none" ${trazo("", 5)}/>`; break;
    case "noche": s += `<circle cx="${num(W * 0.78)}" cy="${num(H * 0.16)}" r="${num(k * 0.08)}" fill="#FFF3B0" ${trazo("", 5)}/>` + [[0.1, 0.1], [0.3, 0.2], [0.5, 0.08], [0.2, 0.34], [0.62, 0.3], [0.9, 0.36]].map(([x, y]) => `<path transform="translate(${num(W * x)},${num(H * y)})" d="M0,-12 L3,-3 L12,0 L3,3 L0,12 L-3,3 L-12,0 L-3,-3 Z" fill="#FFF3B0"/>`).join(""); break;
    default: break;
  }
  return s;
}

/* ---- globos ---- */
function globoSvg(texto: string, tipo: TipoGlobo, cx: number, topCabeza: number, W: number, H: number, tLocal: number, anclaX: number, yMin: number): string {
  const fs = Math.min(W, H) * 0.044;
  const anchoMax = Math.min(W * 0.86, Math.max(W, H) * 0.5);
  const porLinea = Math.max(10, Math.floor((anchoMax - fs * 1.6) / (fs * 0.64)));
  const lineas = envolver(texto, porLinea).slice(0, 8);
  const largo = Math.max(...lineas.map((l) => l.length));
  const bw = Math.min(anchoMax, largo * fs * 0.64 + fs * 1.6) * (tipo === "grita" ? 1.25 : 1);
  const lh = fs * 1.3;
  const bh = lineas.length * lh + fs * 1.1 + (tipo === "grita" ? fs * 0.9 : 0);
  const pop = salida(clamp(tLocal / 0.25, 0, 1));
  const x = clamp(cx - bw / 2, W * 0.03, W - W * 0.03 - bw);
  const yb = Math.max(yMin, topCabeza - fs * 3.6 - bh);
  const y = clamp(yb, yMin, Math.max(yMin, H * 0.8 - bh - 10));
  const mx = x + bw / 2, my = y + bh / 2;
  const colas = tipo === "piensa" ? [[0.4, 0.26], [0.65, 0.17]].map(([f, r], i) => { const px = mx + (anclaX - mx) * (1 - f * 0.1) * (0.55 + i * 0.25), py = y + bh + (topCabeza - fs - (y + bh)) * (0.3 + i * 0.4); return `<circle cx="${num(px)}" cy="${num(py)}" r="${num(fs * r * (3 - i))}" fill="#FFFFFF" ${trazo("", 4)}/>`; }).join("") : "";
  let caja: string;
  if (tipo === "piensa") caja = `<rect x="${num(x)}" y="${num(y)}" width="${num(bw)}" height="${num(bh)}" rx="${num(Math.min(bh / 2, fs * 1.6))}" fill="#FFFFFF" ${trazo("", 5)}/>${colas}`;
  else if (tipo === "grita") {
    const pts: string[] = [];
    for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2; const r = i % 2 ? 0.86 : 1.0; pts.push(`${num(mx + Math.cos(a) * (bw / 2) * r)},${num(my + Math.sin(a) * (bh / 2) * r)}`); }
    caja = `<polygon points="${pts.join(" ")}" fill="#FFE066" ${trazo("", 5)}/>`;
  } else {
    const tx = clamp(anclaX, x + fs * 1.2, x + bw - fs * 1.2);
    caja = `<rect x="${num(x)}" y="${num(y)}" width="${num(bw)}" height="${num(bh)}" rx="${num(fs * 1.2)}" fill="#FFFFFF" ${trazo("", 5)}/><path d="M${num(tx - fs * 0.7)},${num(y + bh - 2)} L${num(clamp(anclaX, x + 10, x + bw - 10))},${num(Math.min(topCabeza - 6, y + bh + fs * 1.6))} L${num(tx + fs * 0.7)},${num(y + bh - 2)}" fill="#FFFFFF" ${trazo("", 5)}/><path d="M${num(tx - fs * 0.7 + 3)},${num(y + bh - 2.5)} L${num(tx + fs * 0.7 - 3)},${num(y + bh - 2.5)}" fill="none" stroke="#FFFFFF" stroke-width="8"/>`;
  }
  const visible = Math.ceil(texto.length * clamp((tLocal - 0.1) / Math.max(0.5, Math.min(1.6, texto.length / 28)), 0, 1));
  let restante = visible;
  const ts = lineas.map((l, i) => {
    const sub = Array.from(l).slice(0, Math.max(0, restante)).join("");
    restante -= l.length + 1;
    return `<text x="${num(mx)}" y="${num(my - ((lineas.length - 1) * lh) / 2 + i * lh + fs * 0.35)}" text-anchor="middle" font-family="${FUENTE}" font-weight="700" font-size="${num(fs)}" fill="${NEGRO}">${escXml(sub)}</text>`;
  }).join("");
  return `<g transform="translate(${num(mx)},${num(my)}) scale(${num(0.4 + 0.6 * pop)}) translate(${num(-mx)},${num(-my)})" opacity="${num(Math.min(1, pop * 1.5))}">${caja}${ts}</g>`;
}

function rotuloSvg(texto: string, W: number, H: number, tl: number): string {
  if (!texto.trim()) return "";
  const fs = Math.min(W, H) * 0.048;
  const lineas = envolver(texto, Math.max(12, Math.floor((W * 0.86 - fs) / (fs * 0.64)))).slice(0, 3);
  const bw = Math.min(W * 0.92, Math.max(...lineas.map((l) => l.length)) * fs * 0.64 + fs * 1.4);
  const bh = lineas.length * fs * 1.25 + fs * 0.8;
  const y = H * 0.035 + (1 - salida(clamp(tl / 0.35, 0, 1))) * -bh;
  return `<g><rect x="${num((W - bw) / 2)}" y="${num(y)}" width="${num(bw)}" height="${num(bh)}" rx="${num(fs * 0.5)}" fill="#FFF3B0" ${trazo("", 5)}/>${lineas.map((l, i) => `<text x="${num(W / 2)}" y="${num(y + fs * 1.25 * (i + 0.85) + fs * 0.1)}" text-anchor="middle" font-family="${FUENTE}" font-weight="700" font-size="${num(fs)}" fill="${NEGRO}">${escXml(l)}</text>`).join("")}</g>`;
}

const X_POS: Record<Posicion, number> = { izquierda: 0.22, centro: 0.5, derecha: 0.78 };

/** Escena y tiempo local para un instante global (se queda en el último instante de la última escena). */
export function escenaEn(h: HistoriaDoodle, t: number): { escena: EscenaDoodle; indice: number; local: number } {
  let acum = 0;
  for (let i = 0; i < h.escenas.length; i++) {
    const s = h.escenas[i];
    if (t < acum + s.duracionSec || i === h.escenas.length - 1) return { escena: s, indice: i, local: clamp(t - acum, 0, s.duracionSec) };
    acum += s.duracionSec;
  }
  throw new Error("La historia no tiene escenas.");
}

/**
 * SVG de un fotograma de la historia en el instante `t` (segundos). `ancho`/`alto` son los píxeles de salida (par, ≥ 2).
 * La historia debe haberse validado (`validarHistoriaDoodle`); aun así, todo texto se escapa y los colores salen validados.
 */
export function svgFotograma(h: HistoriaDoodle, t: number, ancho: number, alto: number): string {
  const { w: W, h: H } = LIENZO[h.formato];
  const { escena, local } = escenaEn(h, t);
  const porId = new Map(h.personajes.map((p) => [p.id, p]));
  const escalaPers = Math.min(H * 0.46, W * 0.4) / 300;
  const suelo = H * 0.86;
  const nombreFs = Math.min(W, H) * 0.03 / escalaPers;
  const hablando = escena.lineas.find((l) => local >= l.inicioSec && local < l.inicioSec + l.duracionSec);
  let personajes = "";
  const cabezas = new Map<string, { x: number }>();
  escena.actores.forEach((a, i) => {
    const p = porId.get(a.personaje);
    if (!p) return;
    const x = W * X_POS[a.posicion];
    cabezas.set(a.personaje, { x });
    const habla = hablando && hablando.personaje === a.personaje && hablando.tipo !== "piensa" ? 0.5 + 0.5 * Math.sin(local * 22 + i) : 0;
    personajes += `<g transform="translate(${num(x)},${num(suelo)}) scale(${num(escalaPers)})">${personajeSvg(p, a, i, local, W / escalaPers, habla, nombreFs)}</g>`;
  });
  let globo = "";
  if (hablando) {
    const c = cabezas.get(hablando.personaje);
    if (c) globo = globoSvg(hablando.texto, hablando.tipo, c.x, suelo - 330 * escalaPers, W, H, local - hablando.inicioSec, c.x, escena.rotulo.trim() ? H * 0.2 : H * 0.05);
  }
  const fade = local < 0.25 ? `<rect width="${W}" height="${H}" fill="#FFFFFF" opacity="${num(1 - local / 0.25)}"/>` : "";
  const ancho2 = Math.max(2, Math.round(ancho)), alto2 = Math.max(2, Math.round(alto));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${ancho2}" height="${alto2}" viewBox="0 0 ${W} ${H}">${fondoSvg(escena.fondo, W, H)}${rotuloSvg(escena.rotulo, W, H, local)}${personajes}${globo}${fade}</svg>`;
}
