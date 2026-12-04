/*
 * Genjutsu Control: topologías de esqueleto y transferencia de movimiento (exacta vs adaptada).
 *
 * Qué hace: describe tres topologías (humano COCO-17, humano DWPose-133 de cuerpo completo y cuadrúpedo genérico
 * de 17 puntos tipo AP-10K/animal-pose) y planifica la transferencia del origen al destino:
 *  - "exacta": misma topología (o subconjunto de cuerpo de DWPose-133 -> COCO-17): se copia punto a punto.
 *  - "adaptada": humano -> cuadrúpedo mediante un mapa de articulaciones documentado (hombros/codos/muñecas ->
 *    patas delanteras, caderas/rodillas/tobillos -> patas traseras, nariz/ojos directos, cuello derivado de los
 *    hombros, raíz de la cola INFERIDA de las caderas). Los puntos sin equivalente se marcan "inferido".
 *  - Prohibido forzar el esqueleto humano sobre un cuadrúpedo: si el destino no es humanoide y no hay mapa adaptado
 *    (cuadrúpedo -> humano), se devuelve un error explicado, nunca un mapa inventado.
 *  - Ave, serpentiforme y otro (lib/lab/genjutsu/anatomia/): sin mapa implícito. `planearTransferencia` devuelve el plan
 *    «flujo» (máscaras + flujo de movimiento, sin esqueleto); sus topologías propias y el mapeo EXPLÍCITO humano -> ave /
 *    serpiente están en anatomia/transferencia.ts.
 * Puro: sin modelos ni dependencias; la pose real la daría DWPose (ver seguimiento.ts y etapas.ts).
 *
 * Al integrarse: la pose de origen sale de la etapa "pose" (DWPose vía ComfyUI); la pose de destino alimenta la
 * etapa "movimiento". El mapa humano->cuadrúpedo es una HEURÍSTICA de diseño, no un resultado validado.
 * Sin verificar: calidad visual real de la transferencia adaptada (requiere GPU y modelos); los nombres de puntos
 * AP-10K siguen la convención publicada pero no se han contrastado contra el modelo concreto que se use.
 */
import type { Anatomia } from "./personajes.ts";
import { ANATOMIAS_SIN_ESQUELETO_HUMANO } from "./anatomia/topologias.ts";

export type TopologiaId = "coco17" | "dwpose133" | "ap10k17";
export type FamiliaEsqueleto = "humano" | "cuadrupedo";

export interface Topologia {
  id: TopologiaId;
  nombre: string;
  familia: FamiliaEsqueleto;
  puntos: string[];
  huesos: Array<[string, string]>;
  nota: string;
}

export const PUNTOS_COCO17: string[] = [
  "nariz", "ojo_izq", "ojo_der", "oreja_izq", "oreja_der", "hombro_izq", "hombro_der", "codo_izq", "codo_der",
  "muneca_izq", "muneca_der", "cadera_izq", "cadera_der", "rodilla_izq", "rodilla_der", "tobillo_izq", "tobillo_der",
];

const HUESOS_COCO17: Array<[string, string]> = [
  ["nariz", "ojo_izq"], ["nariz", "ojo_der"], ["ojo_izq", "oreja_izq"], ["ojo_der", "oreja_der"],
  ["hombro_izq", "hombro_der"], ["hombro_izq", "codo_izq"], ["codo_izq", "muneca_izq"], ["hombro_der", "codo_der"], ["codo_der", "muneca_der"],
  ["hombro_izq", "cadera_izq"], ["hombro_der", "cadera_der"], ["cadera_izq", "cadera_der"],
  ["cadera_izq", "rodilla_izq"], ["rodilla_izq", "tobillo_izq"], ["cadera_der", "rodilla_der"], ["rodilla_der", "tobillo_der"],
];

/** DWPose-133 (COCO-WholeBody): 17 de cuerpo + 6 de pies + 68 de cara + 21 por mano. Los 17 primeros son COCO-17. */
export const PUNTOS_DWPOSE133: string[] = [
  ...PUNTOS_COCO17,
  "pie_izq_dedo_gordo", "pie_izq_dedo_pequeno", "pie_izq_talon", "pie_der_dedo_gordo", "pie_der_dedo_pequeno", "pie_der_talon",
  ...Array.from({ length: 68 }, (_, i) => `cara_${i}`),
  ...Array.from({ length: 21 }, (_, i) => `mano_izq_${i}`),
  ...Array.from({ length: 21 }, (_, i) => `mano_der_${i}`),
];

/** Cuadrúpedo genérico de 17 puntos (orden AP-10K). "hombro/codo/pata_del" = escápula/codo/pata delantera; "cadera/rodilla/pata_tras" = cadera/corva/pata trasera. */
export const PUNTOS_AP10K17: string[] = [
  "ojo_izq", "ojo_der", "nariz", "cuello", "raiz_cola", "hombro_izq", "codo_izq", "pata_del_izq", "hombro_der", "codo_der",
  "pata_del_der", "cadera_izq", "rodilla_izq", "pata_tras_izq", "cadera_der", "rodilla_der", "pata_tras_der",
];

const HUESOS_AP10K17: Array<[string, string]> = [
  ["ojo_izq", "nariz"], ["ojo_der", "nariz"], ["nariz", "cuello"], ["cuello", "raiz_cola"],
  ["cuello", "hombro_izq"], ["hombro_izq", "codo_izq"], ["codo_izq", "pata_del_izq"],
  ["cuello", "hombro_der"], ["hombro_der", "codo_der"], ["codo_der", "pata_del_der"],
  ["raiz_cola", "cadera_izq"], ["cadera_izq", "rodilla_izq"], ["rodilla_izq", "pata_tras_izq"],
  ["raiz_cola", "cadera_der"], ["cadera_der", "rodilla_der"], ["rodilla_der", "pata_tras_der"],
];

export const TOPOLOGIAS: Record<TopologiaId, Topologia> = {
  coco17: { id: "coco17", nombre: "Humano COCO-17", familia: "humano", puntos: PUNTOS_COCO17, huesos: HUESOS_COCO17, nota: "17 puntos de cuerpo; es el cuerpo de DWPose/OpenPose-COCO." },
  dwpose133: { id: "dwpose133", nombre: "Humano DWPose-133", familia: "humano", puntos: PUNTOS_DWPOSE133, huesos: HUESOS_COCO17, nota: "Cuerpo (17) + pies (6) + cara (68) + manos (42). Aquí solo se dibujan los huesos del cuerpo." },
  ap10k17: { id: "ap10k17", nombre: "Cuadrúpedo genérico AP-10K (17 puntos)", familia: "cuadrupedo", puntos: PUNTOS_AP10K17, huesos: HUESOS_AP10K17, nota: "Convención AP-10K/animal-pose: sin muñecas ni tobillos humanos; las patas terminan en 'pata_*'." },
};

export interface Punto { x: number; y: number; c: number }
export type Pose = Record<string, Punto | null | undefined>;

export type CalidadPunto = "directo" | "derivado" | "inferido";

export interface ParMapa {
  destino: string;
  fuentes: string[];
  calidad: CalidadPunto;
  nota: string;
}

/** "flujo": sin esqueleto (máscaras + flujo de movimiento) para ave/serpentiforme/otro cuando no hay mapeo explícito. */
export type ModoTransferencia = "exacta" | "adaptada" | "flujo";

export interface PlanTransferencia {
  modo: ModoTransferencia;
  origen: TopologiaId;
  /** "sin_esqueleto" solo en el modo "flujo". */
  destino: TopologiaId | "sin_esqueleto";
  pares: ParMapa[];
  /** Puntos de destino sin equivalente real en el origen (calidad "inferido"). */
  inferidos: string[];
  /** Puntos del origen que no se usan (p. ej. orejas, manos, cara). */
  descartados: string[];
  /** true si los ejes del cuerpo difieren (humano vertical, cuadrúpedo horizontal): se transfiere ritmo y fase, no posiciones absolutas. */
  requiereReorientacion: boolean;
  avisos: string[];
}

export type ResultadoPlan = { ok: true; plan: PlanTransferencia } | { ok: false; error: string };

/**
 * Mapa documentado humano (COCO-17) -> cuadrúpedo (AP-10K 17). Heurística de diseño:
 * los brazos humanos pasan a patas delanteras y las piernas a patas traseras.
 */
export const MAPA_HUMANO_A_CUADRUPEDO: ParMapa[] = [
  { destino: "ojo_izq", fuentes: ["ojo_izq"], calidad: "directo", nota: "Cabeza: equivalente directo." },
  { destino: "ojo_der", fuentes: ["ojo_der"], calidad: "directo", nota: "Cabeza: equivalente directo." },
  { destino: "nariz", fuentes: ["nariz"], calidad: "directo", nota: "Cabeza: la nariz guía la orientación de la cabeza." },
  { destino: "cuello", fuentes: ["hombro_izq", "hombro_der"], calidad: "derivado", nota: "Punto medio de los hombros." },
  { destino: "raiz_cola", fuentes: ["cadera_izq", "cadera_der"], calidad: "inferido", nota: "El humano no tiene cola: se infiere del punto medio de las caderas; no mide movimiento real de cola." },
  { destino: "hombro_izq", fuentes: ["hombro_izq"], calidad: "directo", nota: "Hombro -> escápula de la pata delantera." },
  { destino: "codo_izq", fuentes: ["codo_izq"], calidad: "directo", nota: "Codo -> codo de la pata delantera." },
  { destino: "pata_del_izq", fuentes: ["muneca_izq"], calidad: "directo", nota: "Muñeca -> pata delantera (el baile de brazos pasa a las patas delanteras)." },
  { destino: "hombro_der", fuentes: ["hombro_der"], calidad: "directo", nota: "Hombro -> escápula de la pata delantera." },
  { destino: "codo_der", fuentes: ["codo_der"], calidad: "directo", nota: "Codo -> codo de la pata delantera." },
  { destino: "pata_del_der", fuentes: ["muneca_der"], calidad: "directo", nota: "Muñeca -> pata delantera." },
  { destino: "cadera_izq", fuentes: ["cadera_izq"], calidad: "directo", nota: "Cadera -> cadera de la pata trasera." },
  { destino: "rodilla_izq", fuentes: ["rodilla_izq"], calidad: "directo", nota: "Rodilla -> corva de la pata trasera." },
  { destino: "pata_tras_izq", fuentes: ["tobillo_izq"], calidad: "directo", nota: "Tobillo -> pata trasera." },
  { destino: "cadera_der", fuentes: ["cadera_der"], calidad: "directo", nota: "Cadera -> cadera de la pata trasera." },
  { destino: "rodilla_der", fuentes: ["rodilla_der"], calidad: "directo", nota: "Rodilla -> corva de la pata trasera." },
  { destino: "pata_tras_der", fuentes: ["tobillo_der"], calidad: "directo", nota: "Tobillo -> pata trasera." },
];

const DESCARTADOS_HUMANO_A_CUADRUPEDO = ["oreja_izq", "oreja_der"];

/** Topología por defecto de un destino según su anatomía; undefined si no hay esqueleto soportado. */
export function topologiaDeAnatomia(anatomia: Anatomia, origen: TopologiaId = "coco17"): TopologiaId | undefined {
  if (anatomia === "humanoide") return TOPOLOGIAS[origen].familia === "humano" ? origen : "coco17";
  if (anatomia === "cuadrupedo") return "ap10k17";
  return undefined;
}

/**
 * Planifica la transferencia origen -> anatomía de destino. `destino` fuerza una topología concreta; si es de la
 * familia humana y la anatomía no es humanoide se rechaza (prohibido forzar el esqueleto humano).
 */
export function planearTransferencia(origen: TopologiaId, anatomiaDestino: Anatomia, destino?: TopologiaId): ResultadoPlan {
  const top = TOPOLOGIAS[origen];
  if (!top) return { ok: false, error: `Topología de origen desconocida: ${String(origen)}.` };
  if (destino !== undefined && !TOPOLOGIAS[destino]) return { ok: false, error: `Topología de destino desconocida: ${String(destino)}.` };
  if (destino !== undefined && anatomiaDestino !== "humanoide" && TOPOLOGIAS[destino].familia === "humano") {
    return { ok: false, error: `No se puede forzar el esqueleto humano (${TOPOLOGIAS[destino].nombre}) sobre un destino ${anatomiaDestino}: deformaría al personaje. Usa la topología propia de su anatomía y un mapa adaptado.` };
  }
  if (ANATOMIAS_SIN_ESQUELETO_HUMANO.includes(anatomiaDestino)) {
    return { ok: true, plan: {
      modo: "flujo", origen, destino: "sin_esqueleto", pares: [], inferidos: [], descartados: [], requiereReorientacion: false,
      avisos: [
        `Destino "${anatomiaDestino}": no se aplica el esqueleto humano. El movimiento se toma de máscaras y flujo de movimiento del vídeo de referencia.`,
        "Para llevar un hueso concreto (p. ej. brazos -> alas) hace falta un mapeo explícito validado (anatomia/transferencia.ts).",
        "Sin verificar: requiere GPU y modelos; el detector de puntos de esta anatomía está pendiente de modelo.",
      ],
    } };
  }
  const topDestino = destino ?? topologiaDeAnatomia(anatomiaDestino, origen);
  if (!topDestino) {
    return { ok: false, error: `No hay esqueleto ni mapa de transferencia para un destino "${anatomiaDestino}". No se fuerza un esqueleto humano: usa solo máscara y profundidad, o elige un destino humanoide o cuadrúpedo.` };
  }
  const dest = TOPOLOGIAS[topDestino];
  if (anatomiaDestino === "humanoide" && dest.familia !== "humano") return { ok: false, error: "Un destino humanoide necesita una topología humana." };
  if (anatomiaDestino === "cuadrupedo" && dest.familia !== "cuadrupedo") return { ok: false, error: "Un destino cuadrúpedo necesita una topología de cuadrúpedo." };

  if (origen === topDestino) {
    return { ok: true, plan: { modo: "exacta", origen, destino: topDestino, pares: top.puntos.map((p) => ({ destino: p, fuentes: [p], calidad: "directo", nota: "Copia directa (misma topología)." })), inferidos: [], descartados: [], requiereReorientacion: false, avisos: [] } };
  }
  if (origen === "dwpose133" && topDestino === "coco17") {
    return { ok: true, plan: { modo: "exacta", origen, destino: topDestino, pares: PUNTOS_COCO17.map((p) => ({ destino: p, fuentes: [p], calidad: "directo", nota: "Los 17 primeros puntos de DWPose-133 son COCO-17." })), inferidos: [], descartados: PUNTOS_DWPOSE133.slice(17), requiereReorientacion: false, avisos: ["Se descartan pies, cara y manos de DWPose-133."] } };
  }
  if (top.familia === "humano" && dest.familia === "cuadrupedo") {
    const inferidos = MAPA_HUMANO_A_CUADRUPEDO.filter((p) => p.calidad === "inferido").map((p) => p.destino);
    const descartados = [...DESCARTADOS_HUMANO_A_CUADRUPEDO, ...(origen === "dwpose133" ? PUNTOS_DWPOSE133.slice(17) : [])];
    return { ok: true, plan: {
      modo: "adaptada", origen, destino: topDestino,
      pares: MAPA_HUMANO_A_CUADRUPEDO.map((p) => ({ ...p, fuentes: [...p.fuentes] })),
      inferidos, descartados, requiereReorientacion: true,
      avisos: [
        "Transferencia adaptada: no es exacta; se trasladan ritmo, fase y balanceo, no posiciones absolutas.",
        "El torso humano es vertical y el del cuadrúpedo horizontal: hay que reorientar los ejes antes de aplicar la pose.",
        `Puntos inferidos (sin equivalente humano): ${inferidos.join(", ")}.`,
        "El mapa es una heurística sin validar con modelos reales.",
      ],
    } };
  }
  return { ok: false, error: `No hay mapa de transferencia de ${top.nombre} a ${dest.nombre}. No se inventa uno ni se fuerza el esqueleto de origen.` };
}

export interface PuntoTransferido extends Punto { calidad: CalidadPunto }
export type PoseTransferida = Record<string, PuntoTransferido | null>;

/**
 * Aplica un plan a una pose concreta. Un punto cuya fuente falte o tenga confianza < `umbral` queda null. Los
 * derivados promedian las fuentes (confianza = mínima); los inferidos además reducen la confianza a la mitad.
 * NO reorienta ejes: eso depende de la cámara y del modelo de movimiento.
 */
export function aplicarTransferencia(plan: Pick<PlanTransferencia, "pares">, pose: Pose, umbral = 0.2): PoseTransferida {
  const out: PoseTransferida = {};
  for (const par of plan.pares) {
    const fuentes = par.fuentes.map((f) => pose[f]).filter((p): p is Punto => !!p && p.c >= umbral);
    if (fuentes.length === 0 || (par.calidad === "directo" && fuentes.length < par.fuentes.length)) { out[par.destino] = null; continue; }
    const x = fuentes.reduce((s, p) => s + p.x, 0) / fuentes.length;
    const y = fuentes.reduce((s, p) => s + p.y, 0) / fuentes.length;
    let c = Math.min(...fuentes.map((p) => p.c));
    if (par.calidad === "inferido") c *= 0.5;
    out[par.destino] = { x, y, c, calidad: par.calidad };
  }
  return out;
}
