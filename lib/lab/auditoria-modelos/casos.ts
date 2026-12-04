// Definiciones de CASOS comparables por función (JSON en ./casos/*.json) y su carga/validación. Un caso fija prompts, referencias
// sintéticas (generadas con ffmpeg, ver referencias.ts), semilla y parámetros IGUALES para todos los modelos de la misma función,
// para que sus métricas sean comparables. Sin plantilla de workflow (el JSON trae `workflow: null`) el caso se marca «no aplicable»
// hasta que el usuario aporte un workflow API comparable en <carpetaWorkflows>/<id>.api.json: no se inventa un grafo.
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ClaseModelo } from "./tipos.ts";

export const FUNCIONES = [
  "texto-imagen", "imagen-imagen", "edicion", "lora", "texto-video", "imagen-video", "intercambio-movimiento", "segmentacion", "seguimiento",
  "restauracion", "escalado", "interpolacion", "asistente", "vision", "embeddings", "reranker", "voz",
] as const;
export type Funcion = (typeof FUNCIONES)[number];
export type Fase = "rapida" | "calidad";

export type DefFase = {
  /** Grafo en formato API de ComfyUI con marcadores {{modelo}}, {{prompt}}, {{semilla}}, {{ancho}}, {{alto}}, {{pasos}}, {{ref:<id>}}. */
  workflow?: Record<string, unknown> | null;
  /** Petición a Ollama: endpoint y cuerpo con {{modelo}}, {{prompt}}, {{ref64:<id>}}. */
  ollama?: { endpoint: "generate" | "chat" | "embed"; cuerpo: Record<string, unknown> } | null;
  repeticiones: number;
  timeoutMs: number;
  parametros: Record<string, unknown>;
};
export type DefCaso = {
  id: string;
  funcion: Funcion;
  titulo: string;
  motor: "comfyui" | "ollama";
  aplicaA: { clases?: ClaseModelo[]; familias?: string[] };
  referencias: string[];
  /** Si no hay otro modelo con que comparar, la fase de calidad solo se ejecuta si esto es true. */
  calidadSiempre?: boolean;
  rapida: DefFase;
  calidad?: DefFase;
  notas?: string;
};

const RE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export function validarCaso(c: unknown): { ok: true; caso: DefCaso } | { ok: false; motivo: string } {
  const o = c as Partial<DefCaso> | null;
  if (!o || typeof o !== "object") return { ok: false, motivo: "no es un objeto" };
  if (typeof o.id !== "string" || !RE_ID.test(o.id)) return { ok: false, motivo: "id inválido" };
  if (!FUNCIONES.includes(o.funcion as Funcion)) return { ok: false, motivo: `función desconocida «${String(o.funcion)}»` };
  if (o.motor !== "comfyui" && o.motor !== "ollama") return { ok: false, motivo: "motor inválido" };
  if (!o.rapida || typeof o.rapida !== "object") return { ok: false, motivo: "falta la fase rápida" };
  for (const f of [o.rapida, o.calidad]) if (f && (!(f.repeticiones >= 1 && f.repeticiones <= 20) || !(f.timeoutMs >= 1000))) return { ok: false, motivo: "repeticiones (1–20) o timeoutMs (≥1000) inválidos" };
  return { ok: true, caso: { referencias: [], aplicaA: {}, ...o } as DefCaso };
}

export const carpetaCasosPorDefecto = (): string => join(dirname(fileURLToPath(import.meta.url)), "casos");

export async function cargarCasos(carpeta: string = carpetaCasosPorDefecto()): Promise<{ casos: DefCaso[]; errores: string[] }> {
  const casos: DefCaso[] = []; const errores: string[] = [];
  let nombres: string[] = [];
  try { nombres = (await readdir(carpeta)).filter((n) => n.endsWith(".json")).sort(); } catch { errores.push(`No se pudo leer la carpeta de casos ${carpeta}.`); }
  for (const n of nombres) {
    try {
      const v = validarCaso(JSON.parse(await readFile(join(carpeta, n), "utf8")));
      if (v.ok) casos.push(v.caso); else errores.push(`${n}: ${v.motivo}`);
    } catch (e) { errores.push(`${n}: ${(e as Error).message}`); }
  }
  return { casos, errores };
}

/** ¿El caso se puede aplicar a este modelo? (clase/familia del modelo frente a `aplicaA`; el LoRA exige base: lo resuelve el motor). */
export function casoAplica(c: DefCaso, m: { clase?: ClaseModelo; familia?: string | null }): boolean {
  const a = c.aplicaA;
  if (a.clases?.length && (!m.clase || !a.clases.includes(m.clase))) return false;
  if (a.familias?.length && (!m.familia || !a.familias.some((f) => f === m.familia || (f.endsWith("*") && m.familia!.startsWith(f.slice(0, -1)))))) return false;
  return true;
}

/** Sustituye marcadores {{x}} en todas las cadenas de un valor JSON (copia profunda). */
export function sustituir<T>(v: T, vars: Record<string, string | number>): T {
  if (typeof v === "string") {
    const solo = /^\{\{([a-zA-Z0-9:_-]+)\}\}$/.exec(v);
    if (solo && typeof vars[solo[1]] === "number") return vars[solo[1]] as unknown as T; // número puro: conserva el tipo
    return v.replace(/\{\{([a-zA-Z0-9:_-]+)\}\}/g, (_m, k: string) => (k in vars ? String(vars[k]) : `{{${k}}}`)) as unknown as T;
  }
  if (Array.isArray(v)) return v.map((x) => sustituir(x, vars)) as unknown as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sustituir(x, vars)])) as T;
  return v;
}
