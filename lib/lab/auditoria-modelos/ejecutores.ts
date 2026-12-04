// Contrato ENCHUFABLE de los ejecutores de caso del motor de auditoría, y tipos de solicitud/resultado. Los ejecutores reales
// (ejecutor-comfy.ts, ejecutor-ollama.ts) solo hablan HTTP con servicios locales; las pruebas usan servidores FALSOS.
import type { DefCaso, DefFase, Fase, Funcion } from "./casos.ts";
import type { ClaseModelo } from "./tipos.ts";

export type ModeloAuditable = {
  id: string;
  nombre: string;
  ruta: string | null;
  /** Identidad del contenido: SHA-256 del archivo (o digest de Ollama). Entra en la huella del caso. */
  identidad: string | null;
  motor: "comfyui" | "ollama";
  clase?: ClaseModelo;
  familia?: string | null;
  funciones: Funcion[];
  /** Nombre con el que el motor conoce el modelo (ComfyUI: nombre en su lista; Ollama: etiqueta). */
  nombreMotor: string;
  /** Para LoRA: nombre de una base compatible en el motor. */
  baseNombreMotor?: string | null;
};

export type TipoErrorCaso = "oom" | "incompatible" | "no-disponible" | "conexion" | "timeout" | "cancelado" | "otro";
export type ErrorCaso = { tipo: TipoErrorCaso; mensaje: string };

export type SolicitudCaso = {
  modelo: ModeloAuditable;
  caso: DefCaso;
  fase: Fase;
  def: DefFase;
  /** Plantilla de workflow ya resuelta (puede venir de un archivo del usuario); null para Ollama. */
  workflow: Record<string, unknown> | null;
  repeticion: number;
  referencias: Record<string, string>;
  carpetaEvidencia: string;
  signal?: AbortSignal;
};

export type ResultadoEjecucion = {
  ok: boolean;
  error: ErrorCaso | null;
  tiemposMs: { total: number; generacion: number | null; cargaMotor: number | null };
  salida: { texto?: string | null; dimEmbedding?: number | null; tokens?: number | null; tokensPorSegundo?: number | null; nodosSalida?: number };
  /** Rutas de archivos de evidencia guardados (carpeta del caso). */
  evidencias: string[];
  /** Optimizaciones que el propio ejecutor aplicó (p. ej. {"offload"}); se listan en el informe. */
  optimizaciones: string[];
};

export interface EjecutorCaso {
  readonly motor: "comfyui" | "ollama";
  disponible(): Promise<{ ok: boolean; motivo: string | null }>;
  ejecutar(s: SolicitudCaso): Promise<ResultadoEjecucion>;
  /** Descarga el modelo del motor. Devuelve el tiempo que tardó y, si el motor lo informa, la VRAM libre después. */
  liberar(m: ModeloAuditable): Promise<{ ok: boolean; ms: number | null; vramLibreMB: number | null; detalle: string | null }>;
}

export const resultadoFallido = (error: ErrorCaso, total = 0): ResultadoEjecucion => ({ ok: false, error, tiemposMs: { total, generacion: null, cargaMotor: null }, salida: {}, evidencias: [], optimizaciones: [] });

export function clasificarError(texto: string): ErrorCaso["tipo"] {
  if (/out of memory|\boom\b|cuda error|cannot allocate|insufficient memory|not enough memory|memory allocation/i.test(texto)) return "oom";
  if (/not found|no such model|pull model|value_not_in_list|file not found|does not exist/i.test(texto)) return "no-disponible";
  if (/not support|unsupported|incompatible|mismatch|size mismatch|unknown architecture|missing key|shape/i.test(texto)) return "incompatible";
  return "otro";
}
