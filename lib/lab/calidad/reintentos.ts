/*
 * Política de reintentos de calidad. PURA y determinista (sin E/S, sin azar, sin reloj):
 *  - corrige SOLO los intervalos afectados del mejor intento (no regenera todo el fragmento salvo
 *    que el defecto no sea localizable);
 *  - reintentos limitados (por defecto 2) y en cada intento cambia semilla y estrategia, SIN bajar
 *    la calidad pedida (pasos, resolución, formato, etc. se mantienen);
 *  - conserva SIEMPRE el mejor resultado (puntuación comparable) aunque los reintentos sean peores;
 *  - marca "revisión humana" si se agotan los intentos o si el defecto es de un tipo que no se
 *    puede evaluar automáticamente (requiere modelo).
 *
 * Integración: el orquestador de vídeo largo/cola ejecuta la decisión (regenerar el intervalo con
 * la semilla/estrategia indicadas) y vuelve a llamar con el historial ampliado.
 * Falta verificar: que las estrategias nombradas existan en el motor real (son etiquetas lógicas).
 */
import { requiereModelo } from "./evaluar.ts";
import type { InformeCalidad, TipoDefecto } from "./evaluar.ts";

/** Defecto aportado por una revisión externa (humana o de un modelo futuro). */
export interface DefectoExterno { tipo: TipoDefecto; desde: number | null; hasta: number | null; detalle: string }

export interface Intento {
  numero: number;
  semilla: number;
  estrategia: string;
  informe: InformeCalidad;
  defectosExternos?: DefectoExterno[];
}

export interface ConfigReintentos {
  /** Reintentos permitidos tras el intento inicial. Por defecto 2. */
  maxReintentos: number;
  semillaBase: number;
  /** Margen (s) añadido a cada intervalo a regenerar para que la unión no deje costura. */
  margenSeg: number;
}

export const CONFIG_REINTENTOS_INICIAL: ConfigReintentos = { maxReintentos: 2, semillaBase: 1, margenSeg: 0.25 };

/** Etiquetas lógicas de estrategia, en orden. Ninguna reduce pasos, resolución ni formato. */
export const ESTRATEGIAS: readonly string[] = ["semilla-nueva", "semilla-nueva-mas-solape", "semilla-nueva-contexto-ampliado"];

export interface IntervaloCorreccion {
  /** true = el defecto no es localizable: se regenera el fragmento entero. */
  completo: boolean;
  desde: number | null;
  hasta: number | null;
  tipos: string[];
}

export type AccionReintento = "aceptar" | "reintentar" | "revision-humana";

export interface DecisionReintento {
  accion: AccionReintento;
  /** Número del intento a conservar como resultado vigente (el mejor, nunca el último por defecto). */
  conservar: number;
  intervalos: IntervaloCorreccion[];
  siguiente: { numero: number; semilla: number; estrategia: string; mantenerCalidadPedida: true } | null;
  revisionHumana: boolean;
  explicacion: string[];
}

export function semillaDeIntento(base: number, numero: number): number {
  // Determinista, distinta por intento y dentro de uint32.
  return (Math.imul(base | 0, 2654435761) + Math.imul(numero, 40503) + numero) >>> 0;
}

export function estrategiaDeIntento(numero: number): string {
  return ESTRATEGIAS[(Math.max(1, numero) - 1) % ESTRATEGIAS.length];
}

/** Puntuación comparable de un intento: la automática menos la penalización de defectos externos. */
export function puntuacionEfectiva(i: Intento): number {
  const pen = i.informe.umbrales.penalizacion;
  const ext = (i.defectosExternos ?? []).length * pen.media;
  return Math.max(0, i.informe.puntuacion - ext);
}

export function mejorIntento(historial: Intento[]): Intento {
  if (historial.length === 0) throw new RangeError("El historial de intentos está vacío.");
  let mejor = historial[0];
  for (const i of historial) if (puntuacionEfectiva(i) > puntuacionEfectiva(mejor)) mejor = i; // empate: gana el más antiguo
  return mejor;
}

function intervalosAfectados(i: Intento, margen: number): IntervaloCorreccion[] {
  const items: Array<{ tipo: string; desde: number | null; hasta: number | null }> = [
    ...i.informe.defectos.map((d) => ({ tipo: d.tipo as string, desde: d.desde, hasta: d.hasta })),
    ...(i.defectosExternos ?? []).map((d) => ({ tipo: d.tipo as string, desde: d.desde, hasta: d.hasta })),
  ];
  if (items.some((d) => d.desde === null || d.hasta === null)) {
    return [{ completo: true, desde: null, hasta: null, tipos: [...new Set(items.map((d) => d.tipo))] }];
  }
  const ord = items.map((d) => ({ tipo: d.tipo, desde: Math.max(0, (d.desde as number) - margen), hasta: (d.hasta as number) + margen })).sort((a, b) => a.desde - b.desde);
  const out: IntervaloCorreccion[] = [];
  for (const d of ord) {
    const u = out[out.length - 1];
    if (u && d.desde <= (u.hasta as number)) { u.hasta = Math.max(u.hasta as number, d.hasta); if (!u.tipos.includes(d.tipo)) u.tipos.push(d.tipo); }
    else out.push({ completo: false, desde: d.desde, hasta: d.hasta, tipos: [d.tipo] });
  }
  return out;
}

export function decidirReintento(historial: Intento[], config: ConfigReintentos = CONFIG_REINTENTOS_INICIAL): DecisionReintento {
  if (!Number.isInteger(config.maxReintentos) || config.maxReintentos < 0) throw new RangeError("maxReintentos debe ser un entero >= 0.");
  const mejor = mejorIntento(historial);
  const usados = historial.length - 1;
  const explicacion: string[] = [];
  const ultimo = historial[historial.length - 1];
  if (ultimo !== mejor) {
    explicacion.push(`El último intento (nº ${ultimo.numero}, ${puntuacionEfectiva(ultimo)} puntos) no mejora al mejor (nº ${mejor.numero}, ${puntuacionEfectiva(mejor)} puntos): se conserva el mejor.`);
  }
  const externos = mejor.defectosExternos ?? [];
  const noEvaluables = externos.filter((d) => requiereModelo(d.tipo));
  const sinDefectos = mejor.informe.aprobadoAutomatico && externos.length === 0;
  const base = { conservar: mejor.numero, intervalos: [] as IntervaloCorreccion[], siguiente: null };

  if (sinDefectos) {
    explicacion.push(`El intento nº ${mejor.numero} supera los umbrales automáticos (${mejor.informe.puntuacion}/100).`);
    explicacion.push("Aviso: caras, extremidades, identidad y sincronía labial siguen sin evaluar (requieren modelo).");
    return { ...base, accion: "aceptar", revisionHumana: false, explicacion };
  }
  if (noEvaluables.length > 0) {
    explicacion.push(`Hay defectos de tipo no evaluable automáticamente (${[...new Set(noEvaluables.map((d) => d.tipo))].join(", ")}): un reintento automático no puede comprobar si se corrigen. Revisión humana.`);
    return { ...base, accion: "revision-humana", revisionHumana: true, explicacion };
  }
  if (usados >= config.maxReintentos) {
    explicacion.push(`Se agotaron los reintentos (${usados} de ${config.maxReintentos}). Se conserva el mejor resultado (intento nº ${mejor.numero}) y pasa a revisión humana.`);
    return { ...base, accion: "revision-humana", revisionHumana: true, intervalos: intervalosAfectados(mejor, config.margenSeg), explicacion };
  }
  const numero = Math.max(...historial.map((i) => i.numero)) + 1;
  const intervalos = intervalosAfectados(mejor, config.margenSeg);
  const siguiente = { numero, semilla: semillaDeIntento(config.semillaBase, numero), estrategia: estrategiaDeIntento(numero), mantenerCalidadPedida: true as const };
  explicacion.push(intervalos.some((i) => i.completo)
    ? "El defecto no se puede localizar en el tiempo: se regenera el fragmento completo."
    : `Se corrigen solo ${intervalos.length} intervalo(s) afectado(s) del intento nº ${mejor.numero}, con un margen de ${config.margenSeg} s.`);
  explicacion.push(`Reintento ${usados + 1} de ${config.maxReintentos}: semilla ${siguiente.semilla}, estrategia "${siguiente.estrategia}"; la calidad pedida no se reduce.`);
  return { accion: "reintentar", conservar: mejor.numero, intervalos, siguiente, revisionHumana: false, explicacion };
}
