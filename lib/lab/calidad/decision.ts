/*
 * Decisión de calidad y plan de reintento selectivo. PURO y determinista (sin E/S, sin reloj, sin azar).
 *  - criteriosDeInforme: puntuación por criterio con su TIPO DE EVIDENCIA. Los medidos con ffmpeg llevan
 *    puntuación; los que requieren modelo salen «no-evaluado» con puntuación null (nunca inventada).
 *  - decisionDeCalidad: aceptar / reintentar solo el tramo / reintentar la etapa / requiere revisión del usuario,
 *    con el motivo en español. Envuelve decidirReintento (reintentos.ts) sin cambiar su política.
 *  - planDeReintento: qué tramo o etapa regenerar y con qué parámetros (semilla y estrategia nuevas; la calidad
 *    pedida NUNCA baja). La ejecución real depende del motor (gancho `reintentar` en app/ejecutores/calidad.ts).
 * Falta verificar: que el motor real (ComfyUI/Wan/LTX) sepa regenerar un tramo con estos parámetros (pendiente de GPU).
 */
import { ESTADO_NO_EVALUADO, TIPOS_REQUIEREN_MODELO } from "./evaluar.ts";
import type { InformeCalidad, TipoDefectoAuto, TipoDefectoModelo } from "./evaluar.ts";
import { CONFIG_REINTENTOS_INICIAL, decidirReintento, mejorIntento, puntuacionEfectiva } from "./reintentos.ts";
import type { ConfigReintentos, DecisionReintento, Intento, IntervaloCorreccion } from "./reintentos.ts";

export type EvidenciaCriterio = "medido-ffmpeg" | "no-evaluado";

export interface CriterioCalidad {
  criterio: string;
  etiqueta: string;
  evidencia: EvidenciaCriterio;
  /** 0-100 si se midió; null si no se evaluó (nunca un número inventado). */
  puntuacion: number | null;
  detalle: string;
}

const AUTO: Array<{ tipo: TipoDefectoAuto; etiqueta: string }> = [
  { tipo: "negro", etiqueta: "Fotogramas negros" },
  { tipo: "congelado", etiqueta: "Fotogramas congelados" },
  { tipo: "parpadeo", etiqueta: "Parpadeo de brillo" },
  { tipo: "salto", etiqueta: "Saltos de movimiento" },
  { tipo: "corte-escena-inesperado", etiqueta: "Cortes de escena inesperados" },
  { tipo: "danado", etiqueta: "Archivo dañado o inconsistente" },
  { tipo: "duracion-incorrecta", etiqueta: "Duración esperada" },
];

/** Qué modelo haría falta para evaluar cada criterio (descripción genérica; no se afirma ningún modelo concreto instalado). */
export const MODELO_NECESARIO: Record<TipoDefectoModelo, { etiqueta: string; modelo: string }> = {
  cara: { etiqueta: "Caras", modelo: "un detector y evaluador de caras" },
  extremidades: { etiqueta: "Manos y extremidades", modelo: "un estimador de pose y manos" },
  identidad: { etiqueta: "Identidad del personaje", modelo: "un modelo de identidad facial (embeddings de cara)" },
  "sincronia-labial": { etiqueta: "Sincronía labial", modelo: "un modelo de sincronía audio-labios" },
  "personaje-extra": { etiqueta: "Personajes de más", modelo: "un detector/segmentador de personas" },
  "personaje-ausente": { etiqueta: "Personajes ausentes", modelo: "un detector/segmentador de personas" },
};

export function criteriosDeInforme(informe: InformeCalidad | null): CriterioCalidad[] {
  const out: CriterioCalidad[] = [];
  for (const a of AUTO) {
    if (!informe) { out.push({ criterio: a.tipo, etiqueta: a.etiqueta, evidencia: "no-evaluado", puntuacion: null, detalle: "No se pudo medir el vídeo con ffmpeg." }); continue; }
    const ds = informe.defectos.filter((d) => d.tipo === a.tipo);
    const pen = ds.reduce((s, d) => s + informe.umbrales.penalizacion[d.severidad], 0);
    out.push({ criterio: a.tipo, etiqueta: a.etiqueta, evidencia: "medido-ffmpeg", puntuacion: Math.max(0, 100 - pen),
      detalle: ds.length === 0 ? "Sin defectos detectados." : ds.map((d) => d.detalle).join(" ") });
  }
  for (const t of TIPOS_REQUIEREN_MODELO) {
    const m = MODELO_NECESARIO[t];
    out.push({ criterio: t, etiqueta: m.etiqueta, evidencia: "no-evaluado", puntuacion: null, detalle: `${ESTADO_NO_EVALUADO}: haría falta ${m.modelo}. Un resultado automático limpio no lo garantiza.` });
  }
  return out;
}

export type AccionCalidad = "aceptar" | "reintentar-tramo" | "reintentar-etapa" | "revision-usuario";

export interface DecisionCalidad {
  accion: AccionCalidad;
  /** Motivo en español, listo para mostrar. */
  motivo: string;
  /** Intento a conservar (el mejor según mejorIntento). */
  conservar: number;
  plan: PlanReintento | null;
  detalle: DecisionReintento;
}

export interface TramoReintento { desde: number; hasta: number; tipos: string[] }

export interface PlanReintento {
  /** «tramo» = solo esos intervalos; «etapa-completa» = el defecto no es localizable y se regenera la etapa entera. */
  alcance: "tramo" | "etapa-completa";
  tramos: TramoReintento[];
  numero: number;
  semilla: number;
  estrategia: string;
  /** Siempre true: el reintento no baja pasos, resolución ni formato. */
  mantenerCalidadPedida: true;
  /** Intento del que se parte (el mejor hasta ahora). */
  baseIntento: number;
}

function tramosDe(iv: IntervaloCorreccion[]): TramoReintento[] {
  return iv.filter((i) => !i.completo && i.desde !== null && i.hasta !== null).map((i) => ({ desde: i.desde as number, hasta: i.hasta as number, tipos: [...i.tipos] }));
}

/** Plan de reintento a partir de una decisión «reintentar»; null en cualquier otro caso. */
export function planDeReintento(d: DecisionReintento): PlanReintento | null {
  if (d.accion !== "reintentar" || !d.siguiente) return null;
  const completo = d.intervalos.length === 0 || d.intervalos.some((i) => i.completo);
  return { alcance: completo ? "etapa-completa" : "tramo", tramos: completo ? [] : tramosDe(d.intervalos), numero: d.siguiente.numero, semilla: d.siguiente.semilla,
    estrategia: d.siguiente.estrategia, mantenerCalidadPedida: true, baseIntento: d.conservar };
}

const seg = (n: number) => `${n.toFixed(2).replace(".", ",")} s`;

export function decisionDeCalidad(historial: Intento[], config: ConfigReintentos = CONFIG_REINTENTOS_INICIAL): DecisionCalidad {
  const mejor = mejorIntento(historial);
  const inf = mejor.informe;
  const d = decidirReintento(historial, config);
  const sinLocalizar = inf.defectos.length === 0 && (mejor.defectosExternos ?? []).length === 0;
  const pts = `${puntuacionEfectiva(mejor)}/100`;
  const aviso = "Caras, manos, identidad y sincronía labial no se evaluaron (requieren modelo).";
  if (d.accion === "aceptar") {
    return { accion: "aceptar", conservar: d.conservar, plan: null, detalle: d,
      motivo: `Supera los umbrales automáticos (${pts}) en el intento ${mejor.numero}. ${aviso}` };
  }
  // Solo faltan medidas (sin defectos que localizar): reintentar a ciegas no ayuda.
  if (d.accion === "reintentar" && sinLocalizar) {
    return { accion: "revision-usuario", conservar: d.conservar, plan: null, detalle: d,
      motivo: `No se pudo completar la medición automática (${inf.medidasNoDisponibles.join("; ") || "medidas no disponibles"}) y no hay defecto localizado que regenerar: revísalo tú. ${aviso}` };
  }
  const plan = planDeReintento(d);
  if (plan) {
    if (plan.alcance === "tramo") {
      const lista = plan.tramos.map((t) => `${seg(t.desde)}–${seg(t.hasta)} (${t.tipos.join(", ")})`).join("; ");
      return { accion: "reintentar-tramo", conservar: d.conservar, plan, detalle: d,
        motivo: `Defecto localizado: se propone reintentar solo ${plan.tramos.length === 1 ? "el tramo" : "los tramos"} ${lista}, con semilla nueva y la misma calidad. El resto del vídeo no se regenera.` };
    }
    return { accion: "reintentar-etapa", conservar: d.conservar, plan, detalle: d,
      motivo: "El defecto no se puede localizar en el tiempo (archivo dañado o duración incorrecta): se propone reintentar la etapa de generación afectada, con semilla nueva y la misma calidad." };
  }
  return { accion: "revision-usuario", conservar: d.conservar, plan: null, detalle: d,
    motivo: `${d.explicacion.filter((x) => !x.startsWith("El último intento")).join(" ")} Se conserva el mejor resultado (intento ${d.conservar}, ${pts}).`.trim() };
}
