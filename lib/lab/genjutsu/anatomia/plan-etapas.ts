/*
 * Genjutsu Control · anatomía: qué cambia en el plan de 16 etapas según la anatomía del sustituto.
 *
 * Qué hace: para cada anatomía devuelve el método (esqueleto o máscaras + flujo), los controles del vídeo de referencia
 * que admite, el detector DECLARADO (ave/serpentiforme: «pendiente de modelo», sin nombre inventado; humanoide y
 * cuadrúpedo: sugerencias ya presentes en etapas.ts, «sin verificar»), las etapas afectadas y la transferencia
 * resultante. Ya no es un error elegir ave, serpentiforme u otro: el plan se construye y dice con claridad qué falta.
 * Puro. Al integrarse: `genjutsu-etapas.ts`/`etapas.ts` deberían volcar `detector` y `etapasAfectadas` en los parámetros de
 * «extraccion_pose»/«mascaras»/«movimiento» (ver informe). Sin verificar: ningún detector se ha instalado ni ejecutado.
 */
import type { Anatomia } from "../personajes.ts";
import type { ControlReferencia, DetectorDeclarado } from "./topologias.ts";
import { ANATOMIA_AVE, N_POR_DEFECTO_SERPIENTE, cadenaSerpentiforme, definicionOtro } from "./topologias.ts";
import { planearTransferenciaAnatomica, type MapeoExplicito, type ModoAnatomico, type RefTopologia } from "./transferencia.ts";

export interface EtapaAfectada { stageId: string; cambio: string }

export interface PlanPorAnatomia {
  anatomia: Anatomia;
  metodo: "esqueleto" | "mascaras_flujo";
  topologiaDestino: string | null;
  controles: ControlReferencia[];
  detector: DetectorDeclarado;
  transferencia: { modo: ModoAnatomico; explicita: boolean };
  etapasAfectadas: EtapaAfectada[];
  avisos: string[];
  /** Estado real: siempre sin validación con modelos. */
  estado: "plan sin validación real";
}
export type ResultadoPlanAnatomia = { ok: true; plan: PlanPorAnatomia } | { ok: false; errores: string[] };

const DETECTOR_HUMANO: DetectorDeclarado = { nombre: "DWPose", estado: "sin verificar", verificado: false, nota: "Sugerencia de investigación (etapas.ts); no instalado ni ejecutado aquí." };
const DETECTOR_CUADRUPEDO: DetectorDeclarado = { nombre: "Estimador AP-10K/animal-pose", estado: "sin verificar", verificado: false, nota: "Sugerencia de investigación (etapas.ts); no instalado ni ejecutado aquí." };

export interface OpcionesPlanAnatomia {
  /** Puntos de la cadena serpentiforme (por defecto 12). */
  n?: number;
  /** Mapeo explícito humano -> ave/serpentiforme del usuario (se valida). */
  mapeo?: MapeoExplicito;
  /** Topología de pose del origen (por defecto DWPose-133, igual que etapas.ts). */
  origen?: "coco17" | "dwpose133";
}

/** Plan de etapas por anatomía. Devuelve errores solo si el mapeo explícito dado no es válido o los parámetros no valen. */
export function planDeEtapasPorAnatomia(anatomia: Anatomia, opciones: OpcionesPlanAnatomia = {}): ResultadoPlanAnatomia {
  const origen: RefTopologia = opciones.mapeo?.origen ?? { id: opciones.origen ?? "dwpose133" };
  const comun = { anatomia, estado: "plan sin validación real" as const };
  if (anatomia === "humanoide" || anatomia === "cuadrupedo") {
    const destino: RefTopologia = { id: anatomia === "humanoide" ? origen.id : "ap10k17" };
    const r = planearTransferenciaAnatomica(origen, destino);
    if (!r.ok) return r;
    return { ok: true, plan: { ...comun, metodo: "esqueleto", topologiaDestino: r.plan.destino, controles: ["pose", "mascara", "profundidad", "flujo_optico"], detector: anatomia === "humanoide" ? DETECTOR_HUMANO : DETECTOR_CUADRUPEDO, transferencia: { modo: r.plan.modo, explicita: false }, etapasAfectadas: [{ stageId: "extraccion_pose", cambio: anatomia === "humanoide" ? "Pose humana del origen." : "Pose humana del origen, adaptada a cuadrúpedo (mapa documentado)." }], avisos: r.plan.avisos } };
  }
  let def, destino: RefTopologia;
  try {
    if (anatomia === "ave") { def = ANATOMIA_AVE; destino = { id: "ave22" }; }
    else if (anatomia === "serpentiforme") { const n = opciones.n ?? N_POR_DEFECTO_SERPIENTE; def = cadenaSerpentiforme(n); destino = { id: "serpiente", n }; }
    else if (anatomia === "otro") { def = definicionOtro(); destino = { id: "otro" }; }
    else return { ok: false, errores: [`Anatomía desconocida: ${String(anatomia)}.`] };
  } catch (e) { return { ok: false, errores: [(e as Error).message] }; }
  // Sin mapeo, ave/serpentiforme usan el método sin esqueleto (máscaras + flujo): el esqueleto humano nunca se aplica solo.
  const r = opciones.mapeo || anatomia === "otro" ? planearTransferenciaAnatomica(origen, destino, opciones.mapeo) : { ok: true as const, plan: { modo: "flujo" as ModoAnatomico, avisos: [`Destino "${anatomia}" sin mapeo explícito: no se aplica el esqueleto humano; el movimiento sale de máscaras y flujo.`, "Para llevar brazos -> alas (u otro) define un mapeo explícito validado."] } };
  if (!r.ok) return r;
  const explicita = r.plan.modo === "explicita";
  const flujo = r.plan.modo === "flujo";
  const afectadas: EtapaAfectada[] = [
    { stageId: "extraccion_pose", cambio: flujo ? "El esqueleto del destino no se usa: la pose del origen solo sirve de guía de ritmo." : `Detector del destino declarado: ${def.detector.nombre} (${def.detector.estado}).` },
    { stageId: "mascaras", cambio: flujo || def.metodo === "mascaras_flujo" ? "Máscaras por regiones del destino: son la base del movimiento." : "Máscaras del destino para recomponer." },
    { stageId: "movimiento", cambio: explicita ? "Se aplica el mapeo explícito validado; los huesos sin pareja quedan libres o fijos." : flujo ? "Movimiento por flujo dentro de las máscaras; sin esqueleto." : "Transferencia por la topología propia del destino." },
  ];
  const avisos = [...r.plan.avisos];
  avisos.push(`Detector: ${def.detector.nombre} — ${def.detector.estado}. Hasta que exista y se pruebe en el PC, el plan es solo un plan.`);
  return { ok: true, plan: { ...comun, metodo: flujo ? "mascaras_flujo" : def.metodo, topologiaDestino: flujo ? null : def.id, controles: def.controles, detector: def.detector, transferencia: { modo: r.plan.modo, explicita }, etapasAfectadas: afectadas, avisos } };
}
