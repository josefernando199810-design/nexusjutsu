/*
 * Genjutsu Control · qué control de movimiento se usa por personaje (puro).
 *
 * Qué hace: dada la anatomía del DESTINO (y su mapeo explícito, si lo hay) y la topología de la pose del ORIGEN, decide cómo se
 * controla el movimiento: «esqueleto» (con los pares de transferencia y los huesos del esqueleto de DESTINO que hay que dibujar) o
 * «flujo» (máscaras + flujo óptico, sin esqueleto). Reglas (las mismas del plan, genjutsu/etapas.ts):
 *   humanoide  -> esqueleto humano (DWPose del origen; «exacta» si el origen es humano);
 *   cuadrupedo -> esqueleto AP-10K de DESTINO (adaptada desde un origen humano con el mapa documentado; exacta desde AnimalPose);
 *   ave / serpentiforme con mapeo explícito válido -> esqueleto propio con ese mapeo; sin mapeo y «otro» -> flujo.
 * Nunca se dibuja un esqueleto humano para un destino que no lo es. Sin verificar: calidad del control con VACE (GPU).
 */
import { planearTransferencia, TOPOLOGIAS, type ModoTransferencia, type ParMapa, type TopologiaId } from "./esqueletos.ts";
import type { Anatomia } from "./personajes.ts";
import { planearTransferenciaAnatomica, resolverTopologia, type MapeoExplicito, type ModoAnatomico } from "./anatomia/transferencia.ts";

export type ControlPersonaje =
  | { tipo: "flujo"; motivo: string; avisos: string[] }
  | { tipo: "esqueleto"; modo: ModoTransferencia | ModoAnatomico; topologiaDestino: string; pares: ParMapa[]; huesos: Array<[string, string]>; /** true = el origen es humano y el destino humanoide con la misma topología: sirve la imagen de DWPose tal cual. */ imagenDirecta: boolean; avisos: string[] };

const esHumana = (t: TopologiaId) => TOPOLOGIAS[t].familia === "humano";

export function resolverControl(a: { anatomia: Anatomia; mapeo?: MapeoExplicito }, topologiaOrigen: TopologiaId): ControlPersonaje {
  if (a.mapeo) {
    if (a.anatomia !== "ave" && a.anatomia !== "serpentiforme") throw new Error(`El mapeo explícito solo se admite para ave o serpentiforme, no para ${a.anatomia}.`);
    const r = planearTransferenciaAnatomica(a.mapeo.origen, a.mapeo.destino, a.mapeo);
    if (!r.ok) throw new Error(`Mapeo explícito no válido: ${r.errores.join(" ")}`);
    const d = resolverTopologia(a.mapeo.destino);
    if (!d.ok) throw new Error(d.error);
    return { tipo: "esqueleto", modo: r.plan.modo, topologiaDestino: d.def.id, pares: r.plan.pares, huesos: d.def.huesos, imagenDirecta: false, avisos: r.plan.avisos };
  }
  if (a.anatomia === "ave" || a.anatomia === "serpentiforme" || a.anatomia === "otro") {
    return { tipo: "flujo", motivo: `Destino «${a.anatomia}» sin mapeo explícito: se mueve con máscaras + flujo óptico; no se usa ningún esqueleto humano.`, avisos: ["Sin esqueleto: no se controlan articulaciones, alas ni pose fina (calidad de movimiento menor)."] };
  }
  const r = planearTransferencia(topologiaOrigen, a.anatomia);
  if (!r.ok) throw new Error(r.error);
  if (r.plan.modo === "flujo" || r.plan.destino === "sin_esqueleto") return { tipo: "flujo", motivo: "El plan de transferencia no tiene esqueleto de destino.", avisos: r.plan.avisos };
  const dest = TOPOLOGIAS[r.plan.destino];
  return { tipo: "esqueleto", modo: r.plan.modo, topologiaDestino: dest.id, pares: r.plan.pares, huesos: dest.huesos, imagenDirecta: r.plan.modo === "exacta" && esHumana(topologiaOrigen) && a.anatomia === "humanoide", avisos: r.plan.avisos };
}
