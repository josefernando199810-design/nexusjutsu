// Secuencia cinematográfica (bloque S1) — modelo de datos, constantes y validación estricta. Módulo PURO (sin E/S).
// Contrato: docs/lab/secuencia/CONTRATO_SECUENCIA.md. Datos por usuario en <datos>/secuencias/<ownerId>/<secuenciaId>/ (almacen.ts).
// Reutiliza (no copia) los perfiles de calidad Normal/Medio/Ultra de lib/lab/edicion/imagen.ts (`Quality`).
// Decisión: los bloqueos admitidos son los 10 del contrato más «direccion» y «continuidad» (los pidió el usuario); el contrato
//   dice «subconjunto de …»: aquí se amplía en el espíritu del encargo y queda anotado en docs/lab/secuencia/ARQUITECTURA_SECUENCIA.md.
import type { Quality } from "../edicion/imagen.ts";

export type Calidad = Quality;
export const CALIDADES: readonly Calidad[] = ["Normal", "Medio", "Ultra"];
export const RANGO_CALIDAD: Record<Calidad, number> = { Normal: 0, Medio: 1, Ultra: 2 };
export const ESTILOS = ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"] as const;
export const ASPECTOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9"] as const;

export const BLOQUEOS = ["identidad", "rostro", "proporciones", "vestimenta", "accesorios", "estilo", "paleta", "iluminacion", "sombras", "texturas", "direccion", "continuidad"] as const;
export type Bloqueo = (typeof BLOQUEOS)[number];
export const ETIQUETA_BLOQUEO: Record<Bloqueo, string> = {
  identidad: "Identidad", rostro: "Rostro", proporciones: "Proporciones", vestimenta: "Vestimenta", accesorios: "Accesorios", estilo: "Estilo",
  paleta: "Paleta", iluminacion: "Iluminación", sombras: "Sombras", texturas: "Texturas", direccion: "Dirección", continuidad: "Continuidad",
};

export const ROLES_REFERENCIA = ["personaje", "estilo", "ambiente"] as const;
export type RolReferencia = (typeof ROLES_REFERENCIA)[number];

export const MAX_ESCENAS = 24;
export const MAX_REFERENCIAS_GUIA = 8;
export const MAX_REFERENCIAS_ESCENA = 4;
export const MAX_LORAS = 5;
export const MAX_PALETA = 8;
export const SEMILLA_MAX = 2 ** 48 - 1;

export const ID_SIMPLE = /^[\w-]{1,64}$/;
export const COLOR_HEX = /^#[0-9a-fA-F]{6}$/;

export type EstadoEscena = "pendiente" | "generando" | "lista" | "aprobada" | "bloqueada" | "error";
export const ESTADOS_ESCENA: readonly EstadoEscena[] = ["pendiente", "generando", "lista", "aprobada", "bloqueada", "error"];
export type OrigenVersion = "generada" | "mejorada" | "subida" | "transformada";

export type Version = {
  n: number; archivo: string; calidad: Calidad; origen: OrigenVersion; semilla: number; modelo: string | null; loras: string[];
  sha256: string; creada: string; ancho: number | null; alto: number | null;
  /** Lo que NO se aplicó o se aplicó de otra forma (referencias sin nodo, escalado sin modelo…): nunca en silencio. */
  notas: string[]; trabajoId: string | null;
};
/** Referencia propia de una escena: una subida del usuario o la versión actual de otra escena de la misma secuencia. */
export type RefEscena = { tipo: "subida" | "escena"; id: string; rol: RolReferencia };
export type Escena = {
  id: string; orden: number; prompt: string; promptEditado?: string; referencias: RefEscena[];
  /** Imagen existente que se transforma al estilo común (img2img); `denoise` 0.2–0.95. */
  base?: { subidaId: string; denoise: number };
  estado: EstadoEscena; motivo?: string; versiones: Version[]; versionActual: number | null; duracionS?: number;
  /** Último trabajo que la generó: permite reanudar sin repetir lo hecho en ese mismo trabajo. */
  trabajoId?: string | null;
  /** Nº de intentos de (re)generación: deriva la semilla de cada intento. */
  intentos: number;
};
export type RefGuia = { subidaId: string; rol: RolReferencia; nombre?: string };
export type PersonajeGuia = { id: string; nombre: string; descripcion: string; rasgos: string[]; subidas: string[] };
export type LoraGuia = { id: string; peso: number };
export type Guia = {
  personajes: string[]; personajesInfo: PersonajeGuia[]; estilo: string; paleta: string[]; iluminacion: string; direccion: string;
  referencias: RefGuia[]; bloqueos: Bloqueo[]; loras: LoraGuia[]; modeloId?: string | null; semillaBase: number;
  /** true = todas las escenas con la misma semilla (por defecto false: semillas DERIVADAS por escena). */
  semillaIdentica?: boolean;
  /** Fuerza de la transformación de imágenes existentes (img2img) por defecto. */
  denoiseTransformar?: number;
  estiloGeneral?: string; negativo?: string;
};
export type Secuencia = {
  id: string; ownerId: string; titulo: string; promptGeneral: string; aspecto: string; estiloVisual: string;
  guia: Guia; escenas: Escena[]; creada: string; actualizada: string; version: number;
  /** Cómo se obtuvieron los prompts por escena: «reglas», «asistente» o «manual». */
  fuentePrompts?: "reglas" | "asistente" | "manual"; avisoPlan?: string;
  continuaDe?: string | null;
};

// ---------------------------------------------------------------- utilidades de validación
const objeto = (v: unknown, que: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${que} no es válido.`);
  return v as Record<string, unknown>;
};
export function texto(v: unknown, nombre: string, max: number, obligatorio = false): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (obligatorio && !s) throw new Error(`Falta «${nombre}».`);
  if (s.length > max) throw new Error(`«${nombre}» es demasiado largo (máximo ${max} caracteres).`);
  return s;
}
export function entero(v: unknown, nombre: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new Error(`«${nombre}» debe ser un número entero entre ${min} y ${max}.`);
  return v;
}
export function real(v: unknown, nombre: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error(`«${nombre}» debe ser un número entre ${min} y ${max}.`);
  return v;
}
export const idSimple = (v: unknown, nombre: string): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!ID_SIMPLE.test(s)) throw new Error(`«${nombre}» no es válido.`);
  return s;
};
export const esCalidad = (x: unknown): x is Calidad => typeof x === "string" && (CALIDADES as readonly string[]).includes(x);

/** Valida y normaliza una guía recibida del cliente. Rechaza claves de bloqueo desconocidas, colores mal formados y LoRA fuera de rango. */
export function validarGuia(x: unknown): Guia {
  const o = objeto(x, "La guía visual");
  const lista = (v: unknown, nombre: string, max: number): unknown[] => {
    if (v === undefined || v === null) return [];
    if (!Array.isArray(v)) throw new Error(`«${nombre}» debe ser una lista.`);
    if (v.length > max) throw new Error(`«${nombre}»: máximo ${max} elementos.`);
    return v;
  };
  const bloqueos = [...new Set(lista(o.bloqueos, "bloqueos", BLOQUEOS.length).map((b) => {
    if (typeof b !== "string" || !(BLOQUEOS as readonly string[]).includes(b)) throw new Error(`Bloqueo desconocido: «${String(b).slice(0, 30)}».`);
    return b as Bloqueo;
  }))];
  const paleta = lista(o.paleta, "paleta", MAX_PALETA).map((c) => {
    if (typeof c !== "string" || !COLOR_HEX.test(c)) throw new Error("Cada color de la paleta debe tener la forma #RRGGBB.");
    return c.toLowerCase();
  });
  const referencias = lista(o.referencias, "referencias", MAX_REFERENCIAS_GUIA).map((r) => {
    const e = objeto(r, "Una referencia");
    if (typeof e.rol !== "string" || !(ROLES_REFERENCIA as readonly string[]).includes(e.rol)) throw new Error("El papel de una referencia debe ser personaje, estilo o ambiente.");
    return { subidaId: idSimple(e.subidaId, "referencia"), rol: e.rol as RolReferencia, ...(typeof e.nombre === "string" ? { nombre: e.nombre.slice(0, 100) } : {}) };
  });
  const loras = lista(o.loras, "LoRA", MAX_LORAS).map((l) => { const e = objeto(l, "El LoRA"); return { id: texto(e.id, "LoRA", 128, true), peso: real(e.peso, "peso del LoRA", 0, 2) }; });
  const personajes = [...new Set(lista(o.personajes, "personajes", 8).map((p) => idSimple(p, "personaje")))];
  const info = lista(o.personajesInfo, "personajesInfo", 8).map((p) => {
    const e = objeto(p, "Un personaje");
    return {
      id: idSimple(e.id, "personaje"), nombre: texto(e.nombre, "nombre del personaje", 120), descripcion: texto(e.descripcion, "descripción del personaje", 1000),
      rasgos: lista(e.rasgos, "rasgos", 30).map((r) => texto(r, "rasgo", 80)).filter(Boolean), subidas: lista(e.subidas, "imágenes del personaje", 8).map((s) => idSimple(s, "imagen")),
    };
  });
  const semillaBase = o.semillaBase === undefined ? 0 : entero(o.semillaBase, "semilla base", 0, SEMILLA_MAX);
  return {
    personajes, personajesInfo: info, estilo: texto(o.estilo, "estilo", 400), paleta, iluminacion: texto(o.iluminacion, "iluminación", 300), direccion: texto(o.direccion, "dirección", 300),
    referencias, bloqueos, loras, modeloId: o.modeloId === undefined || o.modeloId === null || o.modeloId === "" ? null : texto(o.modeloId, "modelo", 128, true),
    semillaBase, semillaIdentica: o.semillaIdentica === true, denoiseTransformar: o.denoiseTransformar === undefined ? 0.6 : real(o.denoiseTransformar, "fuerza de transformación", 0.2, 0.95),
    ...(typeof o.estiloGeneral === "string" ? { estiloGeneral: texto(o.estiloGeneral, "estilo general", 300) } : {}), ...(typeof o.negativo === "string" ? { negativo: texto(o.negativo, "negativo", 2000) } : {}),
  };
}
export const guiaVacia = (semillaBase = 0): Guia => ({
  personajes: [], personajesInfo: [], estilo: "", paleta: [], iluminacion: "", direccion: "", referencias: [],
  bloqueos: ["identidad", "rostro", "proporciones", "vestimenta", "estilo", "paleta", "iluminacion"], loras: [], modeloId: null, semillaBase, semillaIdentica: false, denoiseTransformar: 0.6,
});

// ---------------------------------------------------------------- parámetros de los trabajos de la cola
export type ParamsImagenes = { secuenciaId: string; escenas?: string[]; calidad: Calidad };
export function validarParamsImagenes(x: unknown): ParamsImagenes {
  const o = objeto(x, "Los parámetros");
  const escenas = o.escenas === undefined || o.escenas === null ? undefined : (() => {
    if (!Array.isArray(o.escenas) || o.escenas.length > 200) throw new Error("«escenas» debe ser una lista de ids.");
    return [...new Set(o.escenas.map((e) => idSimple(e, "escena")))];
  })();
  if (!esCalidad(o.calidad)) throw new Error("Calidad no válida (Normal, Medio o Ultra).");
  return { secuenciaId: idSimple(o.secuenciaId, "secuencia"), ...(escenas ? { escenas } : {}), calidad: o.calidad };
}
export type ParamsMejora = { secuenciaId: string; escenas: string[] | "todas"; calidad: "Medio" | "Ultra"; incluirAprobadas: boolean };
export function validarParamsMejora(x: unknown): ParamsMejora {
  const o = objeto(x, "Los parámetros");
  if (o.calidad !== "Medio" && o.calidad !== "Ultra") throw new Error("Mejorar admite «Medio» o «Ultra».");
  let escenas: ParamsMejora["escenas"];
  if (o.escenas === "todas") escenas = "todas";
  else if (Array.isArray(o.escenas) && o.escenas.length <= 200) escenas = [...new Set(o.escenas.map((e) => idSimple(e, "escena")))];
  else throw new Error("«escenas» debe ser «todas» o una lista de ids.");
  if (Array.isArray(escenas) && !escenas.length) throw new Error("Elige al menos una escena que mejorar.");
  return { secuenciaId: idSimple(o.secuenciaId, "secuencia"), escenas, calidad: o.calidad, incluirAprobadas: o.incluirAprobadas === true };
}
