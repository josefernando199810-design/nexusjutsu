/*
 * Genjutsu Control · anatomía: reglas de transferencia entre estructuras corporales.
 *
 * Qué hace: decide si el movimiento de un esqueleto de origen puede pasar a una estructura de destino y cómo.
 *  - Misma topología: exacta. Serpentiforme de M a N puntos: re-muestreada por curva. DWPose-133 -> COCO-17 y
 *    humano -> cuadrúpedo: las que ya existían en esqueletos.ts (sin cambios).
 *  - Entre clases distintas (humano -> ave, humano -> serpentiforme, ...): SOLO con un mapeo EXPLÍCITO del usuario,
 *    validado aquí. Los puntos de destino sin pareja quedan «libres» (los decide el modelo) o «fijos» (reposo): nunca
 *    se inventa una pareja. Sin mapeo se devuelve un error claro, jamás un esqueleto humano aplicado a la fuerza.
 *  - Destino «otro» sin grafo: sin esqueleto, método de máscaras + flujo.
 * Puro y sin dependencias de modelos. Al integrarse: la pantalla GENJUTSU guarda el mapeo por identidad y lo valida con
 * `validarMapeoExplicito`; `genjutsu-etapas.ts` debería pasarlo (ver informe). Sin verificar: calidad visual real.
 */
import { TOPOLOGIAS, planearTransferencia, type CalidadPunto, type ParMapa } from "../esqueletos.ts";
import { ANATOMIA_AVE, cadenaSerpentiforme, comprobarDefinicion, definicionOtro, simetriasPorNombre, validarGrafoPartes, type DefinicionAnatomica, type GrafoPartes } from "./topologias.ts";

export type IdTopologiaAnatomica = "coco17" | "dwpose133" | "ap10k17" | "ave22" | "serpiente" | "otro";
export interface RefTopologia { id: IdTopologiaAnatomica; /** Solo «serpiente»: número de puntos. */ n?: number; /** Solo «otro»: grafo del usuario. */ grafo?: GrafoPartes }

export const ID_TOPOLOGIAS_ANATOMICAS: readonly IdTopologiaAnatomica[] = ["coco17", "dwpose133", "ap10k17", "ave22", "serpiente", "otro"];

export type ModoAnatomico = "exacta" | "adaptada" | "explicita" | "remuestreada" | "flujo";
export type PoliticaSinPareja = "libre" | "fijo";

export interface ParExplicito { origen: string; destino: string }
export interface MapeoExplicito {
  origen: RefTopologia;
  destino: RefTopologia;
  pares: ParExplicito[];
  /** Qué pasa con los puntos de destino sin pareja. Por defecto «libre». */
  sinPareja?: PoliticaSinPareja;
}

export interface PlanAnatomico {
  modo: ModoAnatomico;
  origen: string;
  destino: string;
  pares: ParMapa[];
  libres: string[];
  fijos: string[];
  descartados: string[];
  requiereReorientacion: boolean;
  avisos: string[];
}
export type ResultadoAnatomico = { ok: true; plan: PlanAnatomico } | { ok: false; errores: string[] };

const falla = (...e: string[]): { ok: false; errores: string[] } => ({ ok: false, errores: e });

/** Definición de cualquier topología conocida (humano y cuadrúpedo se derivan de esqueletos.ts, sin modificarlos). */
export function resolverTopologia(ref: RefTopologia): { ok: true; def: DefinicionAnatomica } | { ok: false; error: string } {
  if (!ref || typeof ref !== "object" || !ID_TOPOLOGIAS_ANATOMICAS.includes(ref.id)) return { ok: false, error: `Topología desconocida: ${String(ref?.id)}.` };
  try {
    if (ref.id === "ave22") return { ok: true, def: ANATOMIA_AVE };
    if (ref.id === "serpiente") return { ok: true, def: cadenaSerpentiforme(ref.n) };
    if (ref.id === "otro") return { ok: true, def: definicionOtro(ref.grafo) };
  } catch (e) { return { ok: false, error: (e as Error).message }; }
  const t = TOPOLOGIAS[ref.id];
  const clase = t.familia === "humano" ? "humanoide" : "cuadrupedo";
  return { ok: true, def: { id: t.id, nombre: t.nombre, clase, puntos: t.puntos, huesos: t.huesos, simetrias: simetriasPorNombre(t.puntos), eje: [], limites: [], controles: ["pose", "mascara", "profundidad", "flujo_optico"], metodo: "esqueleto", detector: { nombre: t.familia === "humano" ? "DWPose" : "estimador AP-10K/animal-pose", estado: "sin verificar", verificado: false, nota: "Sugerencia de investigación; no instalado ni ejecutado aquí." }, nota: t.nota } };
}

const CLASE_ES: Record<string, string> = { humanoide: "humano", cuadrupedo: "cuadrúpedo", ave: "ave", serpentiforme: "serpentiforme", otro: "otro" };

/**
 * Valida un mapeo explícito. Reglas: los dos extremos existen; cada punto de destino tiene como mucho una pareja y cada
 * punto de origen alimenta como mucho a un destino; el mapeo no puede estar vacío ni dejar al destino sin ningún hueso
 * completo; no se admite el destino «otro» sin grafo (no tiene puntos). Todos los errores se devuelven juntos.
 */
export function validarMapeoExplicito(m: MapeoExplicito): ResultadoAnatomico {
  if (!m || typeof m !== "object") return falla("El mapeo no es válido.");
  const o = resolverTopologia(m.origen), d = resolverTopologia(m.destino);
  const errores: string[] = [];
  if (!o.ok) errores.push(`Origen: ${o.error}`);
  if (!d.ok) errores.push(`Destino: ${d.error}`);
  if (!o.ok || !d.ok) return falla(...errores);
  const so = new Set(o.def.puntos), sd = new Set(d.def.puntos);
  if (sd.size === 0) return falla(`El destino «${d.def.nombre}» no tiene puntos: no admite un mapeo hueso a hueso. Usa el método de máscaras y flujo, o define un grafo de partes.`);
  if (!Array.isArray(m.pares)) return falla("Los pares del mapeo no son una lista.");
  if (m.sinPareja !== undefined && m.sinPareja !== "libre" && m.sinPareja !== "fijo") return falla("La política de huesos sin pareja debe ser «libre» o «fijo».");
  if (m.pares.length === 0) return falla("El mapeo está vacío: sin ninguna correspondencia no se transfiere nada. Añade al menos una pareja o usa máscaras y flujo.");
  const usadosD = new Set<string>(), usadosO = new Set<string>();
  const avisos: string[] = [];
  for (const p of m.pares) {
    if (!p || typeof p.origen !== "string" || typeof p.destino !== "string") { errores.push("Una pareja del mapeo no es válida."); continue; }
    if (!so.has(p.origen)) errores.push(`El punto de origen «${p.origen}» no existe en ${o.def.nombre}.`);
    if (!sd.has(p.destino)) errores.push(`El punto de destino «${p.destino}» no existe en ${d.def.nombre}.`);
    if (usadosD.has(p.destino)) errores.push(`El punto de destino «${p.destino}» tiene más de una pareja.`);
    if (usadosO.has(p.origen)) errores.push(`El punto de origen «${p.origen}» alimenta a más de un destino: cada punto de origen se usa una sola vez.`);
    usadosD.add(p.destino); usadosO.add(p.origen);
    if ((/_izq$/.test(p.origen) && /_der$/.test(p.destino)) || (/_der$/.test(p.origen) && /_izq$/.test(p.destino))) avisos.push(`La pareja ${p.origen} → ${p.destino} cruza izquierda y derecha: comprueba que es lo que quieres.`);
  }
  if (errores.length === 0) {
    const completos = d.def.huesos.filter(([a, b]) => usadosD.has(a) && usadosD.has(b)).length;
    if (completos === 0) errores.push("El mapeo no cubre ningún hueso completo del destino (ambos extremos): con puntos sueltos no hay movimiento de segmento que transferir.");
  }
  if (errores.length) return falla(...errores);
  const politica: PoliticaSinPareja = m.sinPareja ?? "libre";
  const sinPareja = d.def.puntos.filter((p) => !usadosD.has(p));
  const descartados = o.def.puntos.filter((p) => !usadosO.has(p));
  const cruza = o.def.clase !== d.def.clase;
  return { ok: true, plan: {
    modo: "explicita", origen: o.def.id, destino: d.def.id,
    pares: m.pares.map((p): ParMapa => ({ destino: p.destino, fuentes: [p.origen], calidad: "directo" as CalidadPunto, nota: "Correspondencia elegida y validada por el usuario." })),
    libres: politica === "libre" ? sinPareja : [], fijos: politica === "fijo" ? sinPareja : [], descartados,
    requiereReorientacion: cruza,
    avisos: [
      ...(cruza ? [`Transferencia entre clases (${CLASE_ES[o.def.clase]} → ${CLASE_ES[d.def.clase]}) con mapeo explícito: es adaptada, no exacta; se trasladan ritmo y fase, no posiciones absolutas.`] : []),
      ...(sinPareja.length ? [`${sinPareja.length} punto(s) de destino sin pareja quedan ${politica === "libre" ? "libres (los decide el modelo)" : "fijos (en reposo)"}; no se inventan: ${sinPareja.join(", ")}.`] : []),
      ...avisos,
      "El mapeo es una decisión del usuario; su calidad visual no está validada con modelos reales.",
    ],
  } };
}

const mismaTopologia = (a: RefTopologia, b: RefTopologia) => a.id === b.id && (a.id !== "serpiente" || (a.n ?? 12) === (b.n ?? 12)) && (a.id !== "otro" || JSON.stringify(a.grafo ?? null) === JSON.stringify(b.grafo ?? null));

/**
 * Plan completo origen -> destino para cualquier par de topologías. Sin `mapeo`, solo se admiten las transferencias que no
 * cruzan de clase (misma topología, serpiente M -> N, DWPose -> COCO, humano -> cuadrúpedo documentado) y el destino
 * «otro» sin grafo (flujo). Cruzar de clase sin mapeo explícito (humano -> ave, humano -> serpiente...) es un error.
 */
export function planearTransferenciaAnatomica(origen: RefTopologia, destino: RefTopologia, mapeo?: MapeoExplicito): ResultadoAnatomico {
  const o = resolverTopologia(origen), d = resolverTopologia(destino);
  if (!o.ok) return falla(`Origen: ${o.error}`);
  if (!d.ok) return falla(`Destino: ${d.error}`);
  if (mapeo) {
    if (!mismaTopologia(mapeo.origen, origen) || !mismaTopologia(mapeo.destino, destino)) return falla("El mapeo no corresponde a las topologías de origen y destino de esta transferencia.");
    return validarMapeoExplicito(mapeo);
  }
  const base = { libres: [] as string[], fijos: [] as string[], descartados: [] as string[] };
  if (d.def.clase === "otro" && d.def.puntos.length === 0) {
    return { ok: true, plan: { modo: "flujo", origen: o.def.id, destino: d.def.id, pares: [], ...base, descartados: [], requiereReorientacion: false, avisos: ["Destino sin esqueleto: el movimiento se toma de las máscaras por regiones y del flujo de movimiento; no se usa ningún esqueleto.", "Sin verificar: requiere GPU y modelos de segmentación y flujo."] } };
  }
  if (mismaTopologia(origen, destino)) {
    return { ok: true, plan: { modo: "exacta", origen: o.def.id, destino: d.def.id, pares: o.def.puntos.map((p): ParMapa => ({ destino: p, fuentes: [p], calidad: "directo", nota: "Copia directa (misma topología)." })), ...base, requiereReorientacion: false, avisos: [] } };
  }
  if (o.def.clase === "serpentiforme" && d.def.clase === "serpentiforme") {
    return { ok: true, plan: { modo: "remuestreada", origen: o.def.id, destino: d.def.id, pares: [], ...base, requiereReorientacion: false, avisos: [`La cadena de ${o.def.puntos.length} puntos se re-muestrea por una curva a ${d.def.puntos.length} puntos (remuestrearCadena); es una aproximación, no una copia exacta.`] } };
  }
  const humanoOCuad = (c: string) => c === "humanoide" || c === "cuadrupedo";
  if (humanoOCuad(o.def.clase) && humanoOCuad(d.def.clase)) {
    const top = (r: RefTopologia) => r.id as "coco17" | "dwpose133" | "ap10k17";
    const r = planearTransferencia(top(origen), d.def.clase as "humanoide" | "cuadrupedo", top(destino));
    if (!r.ok) return falla(r.error);
    return { ok: true, plan: { modo: r.plan.modo as ModoAnatomico, origen: r.plan.origen, destino: String(r.plan.destino), pares: r.plan.pares, ...base, descartados: r.plan.descartados, requiereReorientacion: r.plan.requiereReorientacion, avisos: r.plan.avisos } };
  }
  return falla(
    `No se puede pasar el movimiento de ${o.def.nombre} (${CLASE_ES[o.def.clase]}) a ${d.def.nombre} (${CLASE_ES[d.def.clase]}) de forma implícita: son estructuras distintas y un esqueleto no se aplica a otro por la fuerza.`,
    "Opciones: define un mapeo explícito hueso a hueso (por ejemplo, brazos → alas) o usa el método de máscaras y flujo.",
  );
}

export { comprobarDefinicion, validarGrafoPartes };
