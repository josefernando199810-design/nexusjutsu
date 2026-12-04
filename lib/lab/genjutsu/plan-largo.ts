/*
 * Genjutsu Control: plan para vídeos largos (hasta 5 minutos).
 *
 * Qué hace: construye sobre lib/lab/largos/escenas.ts (planLongVideo: fragmentación adaptativa a cortes de
 * escena, regla 4k+1 y solapamiento solo dentro de una misma escena, que a su vez usa planSegments de
 * video/fragmentos.ts) y lib/lab/continuidad/plan.ts (planContinuidad: fotogramas de referencia del fragmento
 * anterior). Añade lo propio de Genjutsu: semillas estables por fragmento (derivadas de la semilla base, la escena
 * y la posición dentro de la escena, no del orden global), referencias persistentes por personaje (las mismas
 * imágenes del destino en todos los fragmentos), primer y último fotograma de referencia por fragmento, qué
 * personajes están presentes/ocluidos en cada fragmento y reintento solo de los fragmentos afectados. El progreso
 * se persiste con el estado de largos/reanudar.ts más un sello del plan, para no reanudar con otro plan distinto.
 *
 * Al integrarse: ejecutar cada fragmento con la etapa "fragmentos" de etapas.ts y persistir con el almacén JSON
 * atómico de Nexusjutsu. Reutiliza (sin modificar) largos/escenas.ts, largos/reanudar.ts, continuidad/plan.ts y
 * etapas/manifiesto.ts.
 * Sin verificar: generación real de 5 minutos con GPU; el uso de primer/último fotograma como condición depende
 * de que el modelo lo admita (sin verificar). Aquí solo hay aritmética y estado simulados.
 */
import { canonicalJson, sha256Hex } from "../etapas/manifiesto.ts";
import { planContinuidad } from "../continuidad/plan.ts";
import type { ContratoContinuidad, OpcionesContinuidad } from "../continuidad/plan.ts";
import { planLongVideo } from "../largos/escenas.ts";
import type { LongVideoPlan, MemoryProfile, ModelLimits } from "../largos/escenas.ts";
import { createLongState, parseState, planHash, retryFragments, serializeState } from "../largos/reanudar.ts";
import type { LongVideoState } from "../largos/reanudar.ts";
import { presenteEn, validarAsignaciones } from "./personajes.ts";
import type { Asignacion, PersonajeDestino, PersonajeOrigen } from "./personajes.ts";

export const DURACION_MAXIMA_SEG = 300;

export interface EntradaPlanLargo {
  jobId: string;
  duracionSeg: number;
  fps: number;
  /** Cortes de escena (segundos), de la etapa 1. */
  cortesEscena: number[];
  modelo: ModelLimits;
  perfilMemoria: MemoryProfile;
  semillaBase: number;
  origenes: PersonajeOrigen[];
  destinos: PersonajeDestino[];
  asignaciones: Asignacion[];
  tieneAudio: boolean;
  prompt?: string;
  continuidad?: OpcionesContinuidad;
}

export interface PersonajeEnFragmento {
  origenId: string;
  destinoId: string;
  pistaId: string;
  /** "visible" si se ve en algún fotograma del fragmento; "ocluido" si solo está tapado (la identidad debe mantenerse). */
  estado: "visible" | "ocluido";
  referencias: string[];
}

export interface FotogramaAncla { indiceGlobal: number; uso: "inicio_de_escena" | "continuacion" | "ancla_final" }

export interface FragmentoGenjutsu {
  id: string;
  indice: number;
  sceneIndex: number;
  semilla: number;
  personajes: PersonajeEnFragmento[];
  primerFotograma: FotogramaAncla;
  ultimoFotograma: FotogramaAncla;
}

export interface PlanLargoGenjutsu {
  jobId: string;
  plan: LongVideoPlan;
  contratos: ContratoContinuidad[];
  fragmentos: FragmentoGenjutsu[];
  /** Referencias persistentes: destino -> imágenes, idénticas en todos los fragmentos. */
  referenciasPorDestino: Record<string, string[]>;
  avisos: string[];
}

/** Semilla estable (32 bits) de un fragmento: no cambia si se añaden o quitan fragmentos en OTRAS escenas. */
export function semillaEstable(semillaBase: number, sceneIndex: number, indiceEnEscena: number): number {
  return parseInt(sha256Hex(`${semillaBase}|${sceneIndex}|${indiceEnEscena}`).slice(0, 8), 16);
}

export function planificarLargo(e: EntradaPlanLargo): PlanLargoGenjutsu {
  if (!e.jobId.trim()) throw new Error("Falta el identificador del trabajo.");
  if (!Number.isFinite(e.duracionSeg) || e.duracionSeg <= 0) throw new RangeError("La duración debe ser un número mayor que 0 s.");
  if (e.duracionSeg > DURACION_MAXIMA_SEG) throw new RangeError(`La duración máxima es de ${DURACION_MAXIMA_SEG / 60} minutos (${DURACION_MAXIMA_SEG} s); el vídeo dura ${e.duracionSeg} s.`);
  if (!Number.isInteger(e.semillaBase)) throw new RangeError("La semilla base debe ser un entero.");
  const val = validarAsignaciones(e.origenes, e.destinos, e.asignaciones);
  if (!val.ok) throw new Error(`Asignación de personajes no válida: ${val.errores.join(" ")}`);

  const destinoDe = new Map(e.asignaciones.map((a) => [a.origenId, a.destinoId]));
  const destinos = new Map(e.destinos.map((d) => [d.id, d]));
  const referenciasPorDestino: Record<string, string[]> = {};
  for (const a of e.asignaciones) referenciasPorDestino[a.destinoId] = [...(destinos.get(a.destinoId) as PersonajeDestino).referencias];
  const todasLasReferencias = [...new Set(Object.keys(referenciasPorDestino).sort().flatMap((d) => referenciasPorDestino[d]))];

  const base = planLongVideo({ duration: e.duracionSeg, fps: e.fps, cuts: e.cortesEscena, modelLimits: e.modelo, memoryProfile: e.perfilMemoria, baseSeed: e.semillaBase, references: todasLasReferencias, hasAudio: e.tieneAudio });
  // Semillas estables por (escena, posición en la escena), sustituyen a baseSeed + índice global.
  const primeroDeEscena = new Map<number, number>();
  for (const f of base.fragments) if (!primeroDeEscena.has(f.sceneIndex)) primeroDeEscena.set(f.sceneIndex, f.index);
  const fragments = base.fragments.map((f) => ({ ...f, checkpoint: { ...f.checkpoint, seed: semillaEstable(e.semillaBase, f.sceneIndex, f.index - (primeroDeEscena.get(f.sceneIndex) as number)) } }));
  const plan: LongVideoPlan = { ...base, fragments };

  const contratos = planContinuidad(fragments, { prompt: e.prompt, ...e.continuidad });
  const avisos: string[] = [];
  const frag: FragmentoGenjutsu[] = fragments.map((f) => {
    const personajes: PersonajeEnFragmento[] = [];
    for (const o of e.origenes) {
      if (!presenteEn(o, f.startFrame, f.endFrame)) continue;
      const destinoId = destinoDe.get(o.id) as string;
      const visible = o.intervalosVisibles.some((i) => i.desde < f.endFrame && i.hasta > f.startFrame);
      personajes.push({ origenId: o.id, destinoId, pistaId: o.pistaId, estado: visible ? "visible" : "ocluido", referencias: [...referenciasPorDestino[destinoId]] });
    }
    if (personajes.length === 0) avisos.push(`El fragmento ${f.id} no contiene ningún personaje asignado.`);
    return {
      id: f.id, indice: f.index, sceneIndex: f.sceneIndex, semilla: f.checkpoint.seed as number, personajes,
      primerFotograma: { indiceGlobal: f.startFrame, uso: f.continuesScene ? "continuacion" : "inicio_de_escena" },
      ultimoFotograma: { indiceGlobal: f.endFrame - 1, uso: "ancla_final" },
    };
  });
  return { jobId: e.jobId, plan, contratos, fragmentos: frag, referenciasPorDestino, avisos };
}

/** Fragmentos donde interviene un destino (cambiar su referencia solo regenera estos). */
export function fragmentosAfectadosPorDestino(p: PlanLargoGenjutsu, destinoId: string): string[] {
  return p.fragmentos.filter((f) => f.personajes.some((x) => x.destinoId === destinoId)).map((f) => f.id);
}

/** Fragmentos que tocan el intervalo de fotogramas [desde, hasta) (p. ej. una instrucción que solo afecta a un tramo). */
export function fragmentosAfectadosPorTramo(p: PlanLargoGenjutsu, desde: number, hasta: number): string[] {
  if (!Number.isInteger(desde) || !Number.isInteger(hasta) || hasta <= desde) throw new RangeError("El tramo de fotogramas no es válido.");
  return p.plan.fragments.filter((f) => f.startFrame < hasta && f.endFrame > desde).map((f) => f.id);
}

/** Estado de progreso inicial del trabajo (largos/reanudar.ts). */
export function crearProgreso(p: PlanLargoGenjutsu): LongVideoState {
  return createLongState(p.jobId, p.plan);
}

/** Reintento selectivo: solo los fragmentos indicados vuelven a pendiente; los vecinos que los usaron de referencia pasan a "a_revisar". */
export function reintentarAfectados(estado: LongVideoState, ids: string[]) {
  return retryFragments(estado, ids);
}

export interface ResumenProgreso { total: number; completados: number; pendientes: number; fallidos: number; aRevisar: number; enCurso: number; porcentaje: number }

export function resumenProgreso(estado: LongVideoState): ResumenProgreso {
  const n = (s: string) => estado.fragments.filter((f) => f.checkpoint.state === s).length;
  const total = estado.fragments.length;
  const completados = n("completado");
  return { total, completados, pendientes: n("pendiente"), fallidos: n("fallido"), aRevisar: n("a_revisar"), enCurso: n("en_curso"), porcentaje: total === 0 ? 0 : Math.round((completados / total) * 100) };
}

/** Sello del plan de Genjutsu (fragmentos + asignaciones + referencias): un progreso guardado solo vale con el mismo sello. */
export function selloPlan(p: PlanLargoGenjutsu): string {
  return sha256Hex(canonicalJson({ plan: planHash(p.plan), referencias: p.referenciasPorDestino, personajes: p.fragmentos.map((f) => [f.id, f.personajes.map((x) => [x.origenId, x.destinoId, x.estado])]) }));
}

export function serializarProgreso(estado: LongVideoState, p: PlanLargoGenjutsu): string {
  return JSON.stringify({ version: 1, sello: selloPlan(p), estado: serializeState(estado) });
}

export function parsearProgreso(json: string, p: PlanLargoGenjutsu): LongVideoState {
  let d: { version?: number; sello?: string; estado?: string };
  try { d = JSON.parse(json); } catch { throw new Error("El progreso guardado de Genjutsu no es JSON válido."); }
  if (!d || d.version !== 1 || typeof d.sello !== "string" || typeof d.estado !== "string") throw new Error("El progreso guardado de Genjutsu tiene un formato no reconocido.");
  if (d.sello !== selloPlan(p)) throw new Error("El progreso guardado pertenece a otro plan (cambió el vídeo, las asignaciones o las referencias): no se reanuda para no mezclar resultados.");
  return parseState(d.estado);
}
