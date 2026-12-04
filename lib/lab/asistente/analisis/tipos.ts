// Tipos comunes del análisis local de adjuntos del asistente.
import type { FormatoAdjunto } from "../formatos.ts";

export type EstadoAnalisis = "listo" | "no-disponible" | "error";
/** `resumen` es texto NO CONFIABLE (datos del archivo o del modelo) acotado: entra al contexto del turno envuelto con `wrapUntrusted`. */
export type ResultadoAnalisis = { estado: EstadoAnalisis; resumen: string; motivo?: string };
export type EntradaAnalisis = { ruta: string; nombre: string; formato: FormatoAdjunto; bytes: number };
/** `p` = fracción 0–1 (null = no cambia); `mensaje` = lo que se está haciendo o por qué se espera. */
export type Progreso = (p: number | null, mensaje?: string) => void;
/** Símbolo devuelto por `pesado` cuando la espera por la GPU se agotó y el análisis se pospone (nunca se interrumpe una generación). */
export const POSPUESTO = Symbol("pospuesto");
export type EjecutarPesado = <T>(etiqueta: string, fn: () => Promise<T>) => Promise<T | typeof POSPUESTO>;
/** Versión inyectada por la aplicación: recibe además el progreso y la señal del análisis concreto. */
export type PesadoConContexto = <T>(etiqueta: string, fn: () => Promise<T>, ctx: { progreso: Progreso; signal?: AbortSignal }) => Promise<T | typeof POSPUESTO>;

export const MAX_RESUMEN = 12_000;
export const recortar = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max)}\n[… recortado: ${t.length - max} caracteres más]` : t);
