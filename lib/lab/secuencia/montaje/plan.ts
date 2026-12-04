/*
 * Resolución del plan de montaje (común a ffmpeg y Remotion): dimensiones, duraciones en FOTOGRAMAS enteros (reparto
 * proporcional al total pedido), duración efectiva de la transición y cortes alineados al ritmo.
 * Convención de tiempos: la escena i se muestra desde `inicioS` durante `duracionS`; el fundido hacia la escena siguiente
 * EMPIEZA en la frontera y dura `transicionS` (el clip de la escena i lleva esos segundos extra de «cola»). Así el total del vídeo
 * es la suma de las duraciones y los cortes caen exactamente en las fronteras (los del ritmo, en los pulsos).
 */
import { dimensionesMontaje, type PlanMontaje } from "./tipos.ts";
import { ajustarCortesAlRitmo, type AjusteCortes, type ResultadoRitmo } from "./ritmo.ts";

export interface EscenaResuelta {
  escenaId: string;
  indice: number;
  inicioFotograma: number;
  fotogramas: number;
  inicioS: number;
  duracionS: number;
}

export interface PlanResuelto {
  ancho: number;
  alto: number;
  fps: number;
  escenas: EscenaResuelta[];
  totalFotogramas: number;
  totalS: number;
  /** Fundido efectivo (0 = corte directo). */
  transicion: PlanMontaje["transicion"];
  transicionS: number;
  transicionFotogramas: number;
  ajusteRitmo: AjusteCortes | null;
  avisos: string[];
}

/** Mínimo de fotogramas por escena (≥ ~0,5 s o 12 fotogramas). */
export const minFotogramasEscena = (fps: number) => Math.max(2, Math.round(fps * 0.5));

/** Reparte `total` fotogramas entre pesos con el método del resto mayor (suma exacta, cada escena ≥ min). */
export function repartirFotogramas(pesos: number[], total: number, min: number): number[] {
  const suma = pesos.reduce((a, b) => a + b, 0);
  const brutos = pesos.map((p) => (p / suma) * total);
  const base = brutos.map((b) => Math.max(min, Math.floor(b)));
  let resto = total - base.reduce((a, b) => a + b, 0);
  const orden = brutos.map((b, i) => ({ i, r: b - Math.floor(b) })).sort((a, b) => b.r - a.r);
  for (let k = 0; resto > 0; k = (k + 1) % orden.length) { base[orden[k].i]++; resto--; }
  while (resto < 0) { let k = -1; base.forEach((b, i) => { if (b > min && (k < 0 || b > base[k])) k = i; }); if (k < 0) break; base[k]--; resto++; }
  return base;
}

/**
 * Resuelve el plan. `ritmo` (si el audio pide cortes al ritmo) alinea las fronteras; sin ritmo fiable se declara en `avisos`.
 * Lanza Error si las duraciones no caben (p. ej. total pedido demasiado corto para tantas escenas).
 */
export function resolverPlan(plan: PlanMontaje, ritmo: ResultadoRitmo | null = null): PlanResuelto {
  const { ancho, alto } = dimensionesMontaje(plan.resolucion, plan.aspecto, plan.vistaPrevia);
  const fps = plan.fps;
  const min = minFotogramasEscena(fps);
  const avisos: string[] = [];
  const secs = plan.escenas.map((e) => e.duracionS ?? plan.duracionGeneralS);
  let fot: number[];
  if (plan.duracionTotalS !== undefined) {
    const total = Math.round(plan.duracionTotalS * fps);
    if (total < min * secs.length) throw new Error(`La duración total pedida (${plan.duracionTotalS} s) es demasiado corta para ${secs.length} escenas (mínimo ${((min * secs.length) / fps).toFixed(1)} s).`);
    fot = repartirFotogramas(secs, total, min);
    const suma = secs.reduce((a, b) => a + b, 0);
    if (Math.abs(suma - plan.duracionTotalS) > 0.05) avisos.push(`Duraciones repartidas proporcionalmente: ${suma.toFixed(2)} s → ${plan.duracionTotalS} s.`);
  } else fot = secs.map((s) => Math.max(min, Math.round(s * fps)));

  let ajusteRitmo: AjusteCortes | null = null;
  if (plan.audio?.cortesAlRitmo) {
    if (!ritmo) avisos.push("Se pidió alinear cortes al ritmo, pero no se analizó el audio.");
    else {
      ajusteRitmo = ajustarCortesAlRitmo(fot, fps, ritmo, min);
      fot = ajusteRitmo.fotogramas;
      avisos.push(...ajusteRitmo.avisos);
    }
  }

  const escenas: EscenaResuelta[] = [];
  let acum = 0;
  fot.forEach((f, i) => { escenas.push({ escenaId: plan.escenas[i].escenaId, indice: i, inicioFotograma: acum, fotogramas: f, inicioS: acum / fps, duracionS: f / fps }); acum += f; });

  // fundido efectivo: ≤ la mitad de la escena más corta (y ≥ 2 fotogramas, si no se hace corte directo)
  let transicion = plan.transicion;
  let tf = 0;
  if (transicion !== "corte" && escenas.length > 1) {
    const corta = Math.min(...fot);
    tf = Math.min(Math.round(plan.transicionS * fps), Math.floor(corta / 2));
    if (tf < 2) { avisos.push("Las escenas son demasiado cortas para un fundido visible: se hace corte directo."); transicion = "corte"; tf = 0; }
    else if (tf < Math.round(plan.transicionS * fps)) avisos.push(`Fundido acortado a ${(tf / fps).toFixed(2)} s para no superar la mitad de la escena más corta.`);
  } else if (escenas.length <= 1) transicion = "corte";
  return { ancho, alto, fps, escenas, totalFotogramas: acum, totalS: acum / fps, transicion, transicionS: tf / fps, transicionFotogramas: tf, ajusteRitmo, avisos };
}
