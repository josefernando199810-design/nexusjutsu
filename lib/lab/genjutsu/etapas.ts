/*
 * Genjutsu Control: grafo de 16 etapas de producción, claves de idempotencia e invalidación selectiva.
 *
 * Qué hace: define las 16 etapas (1 análisis de escena ... 16 exportación) para las dos herramientas
 * ("video_con_referencia" e "intercambio_movimiento"), con dependencias, parámetros canónicos, intermedios
 * verificables, motor sugerido y modelo de investigación sugerido (SIEMPRE "sin verificar"). `construirPlan`
 * devuelve PlanStage[] compatible con planResume (etapas/reanudar.ts); `invalidacion` compara dos planes con
 * las MISMAS claves (hashParams + idempotencyKey: clave = trabajo + etapa + hash de parámetros + claves de
 * dependencias) y devuelve solo las etapas afectadas y sus dependientes.
 *
 * Decisiones: la referencia del destino y la instrucción entran en la etapa 7 (instrucciones), por lo que
 * cambiarlas repite 7..16 pero NO análisis, seguimiento, pose, profundidad, máscaras ni audio. El audio (6) no
 * depende del vídeo: solo condiciona a 12 (si existe) y 16. 12 solo existe si hay labios y audio; 14 y 15 solo
 * si se piden. No se promete ningún resultado exacto.
 *
 * Al integrarse: reutiliza lib/lab/etapas/manifiesto.ts (hashParams, idempotencyKey) y reanudar.ts (planResume).
 * Los motores/modelos nombrados son sugerencias de investigación; ninguno se ha instalado ni ejecutado aquí.
 * Sin verificar: todo lo que dependa de GPU, ComfyUI, LightX2V, RIFE, DWPose, SAM 2 o Depth Anything V2.
 */
import { assertFileName, hashParams, idempotencyKey } from "../etapas/manifiesto.ts";
import type { PlanStage } from "../etapas/reanudar.ts";
import { planearTransferencia } from "./esqueletos.ts";
import type { ModoTransferencia, TopologiaId } from "./esqueletos.ts";
import type { Anatomia } from "./personajes.ts";
import { planDeEtapasPorAnatomia } from "./anatomia/plan-etapas.ts";
import { ANATOMIAS_SIN_ESQUELETO_HUMANO } from "./anatomia/topologias.ts";
import type { MapeoExplicito } from "./anatomia/transferencia.ts";
import { avisosDeAsignaciones, type AvisoDePlan } from "./anatomia/avisos.ts";

export type Herramienta = "video_con_referencia" | "intercambio_movimiento";
export const HERRAMIENTAS: readonly Herramienta[] = ["video_con_referencia", "intercambio_movimiento"];
export const ETIQUETA_HERRAMIENTA: Record<Herramienta, string> = { video_con_referencia: "Vídeo con referencia", intercambio_movimiento: "Intercambio de movimiento" };

export type TipoIntermedio = "json" | "imagenes" | "mascaras" | "profundidad" | "pose" | "video" | "audio";
export interface Intermedio { nombre: string; tipo: TipoIntermedio }
export interface ModeloSugerido { nombre: string; verificado: false; nota: string }

export interface DefEtapa {
  numero: number;
  id: string;
  titulo: string;
  intermedios: Intermedio[];
  motor: string;
  modelos: ModeloSugerido[];
}

const sv = (nombre: string, nota: string): ModeloSugerido => ({ nombre, verificado: false, nota: `${nota} (sugerencia de investigación, sin verificar)` });

/** Las 16 etapas, en orden. Las dependencias reales dependen de qué etapas opcionales entren en el plan (ver `dependenciasDe`). */
export const ETAPAS: readonly DefEtapa[] = [
  { numero: 1, id: "analisis_escena", titulo: "Análisis de escena", intermedios: [{ nombre: "escenas.json", tipo: "json" }, { nombre: "metadatos.json", tipo: "json" }], motor: "ffmpeg (detección de cortes, lib/lab/largos/escenas.ts)", modelos: [] },
  { numero: 2, id: "seguimiento_personajes", titulo: "Seguimiento de personajes", intermedios: [{ nombre: "pistas.json", tipo: "json" }, { nombre: "cajas.json", tipo: "json" }], motor: "ComfyUI (nodos de detección/seguimiento)", modelos: [sv("SAM 2", "seguimiento por vídeo con memoria"), sv("Detector de personas/animales (familia YOLO)", "cajas iniciales")] },
  { numero: 3, id: "extraccion_pose", titulo: "Extracción de pose", intermedios: [{ nombre: "poses.json", tipo: "pose" }, { nombre: "poses.mp4", tipo: "video" }], motor: "ComfyUI (preprocesadores de pose)", modelos: [sv("DWPose", "cuerpo/manos/cara, 133 puntos"), sv("Estimador AP-10K/animal-pose", "solo si el origen es animal")] },
  { numero: 4, id: "profundidad_camara", titulo: "Profundidad y cámara", intermedios: [{ nombre: "profundidad.mp4", tipo: "profundidad" }, { nombre: "camara.json", tipo: "json" }], motor: "ComfyUI", modelos: [sv("Depth Anything V2", "profundidad por fotograma"), sv("Estimación de cámara (p. ej. DepthCrafter/MegaSaM)", "trayectoria de cámara")] },
  { numero: 5, id: "mascaras", titulo: "Máscaras", intermedios: [{ nombre: "mascaras.mp4", tipo: "mascaras" }, { nombre: "mascaras.json", tipo: "json" }], motor: "ComfyUI", modelos: [sv("SAM 2", "máscara por personaje y fotograma, también tras oclusiones")] },
  { numero: 6, id: "audio", titulo: "Audio", intermedios: [{ nombre: "audio.wav", tipo: "audio" }, { nombre: "audio.json", tipo: "json" }], motor: "ffmpeg", modelos: [sv("Separación de voz (p. ej. Demucs)", "opcional, para sincronía labial")] },
  { numero: 7, id: "instrucciones", titulo: "Instrucciones", intermedios: [{ nombre: "instrucciones.json", tipo: "json" }, { nombre: "asignaciones.json", tipo: "json" }], motor: "Texto/CPU (asistente de prompts de Nexusjutsu)", modelos: [] },
  { numero: 8, id: "preparacion", titulo: "Preparación", intermedios: [{ nombre: "condiciones.json", tipo: "json" }, { nombre: "referencias.png", tipo: "imagenes" }], motor: "ffmpeg + ComfyUI", modelos: [] },
  { numero: 9, id: "movimiento", titulo: "Movimiento", intermedios: [{ nombre: "movimiento.json", tipo: "pose" }, { nombre: "movimiento.mp4", tipo: "video" }], motor: "ComfyUI", modelos: [sv("Wan 2.x con control de pose/referencia (p. ej. VACE o variantes Animate)", "transferencia de movimiento")] },
  { numero: 10, id: "fragmentos", titulo: "Fragmentos", intermedios: [{ nombre: "fragmentos.json", tipo: "json" }, { nombre: "fragmentos.mp4", tipo: "video" }], motor: "LightX2V / ComfyUI", modelos: [sv("Wan 2.x vía LightX2V", "generación por fragmentos 4k+1")] },
  { numero: 11, id: "continuidad", titulo: "Continuidad", intermedios: [{ nombre: "continuidad.json", tipo: "json" }, { nombre: "referencias_cont.png", tipo: "imagenes" }], motor: "ffmpeg (lib/lab/continuidad)", modelos: [] },
  { numero: 12, id: "sincronia_labial", titulo: "Sincronía labial", intermedios: [{ nombre: "labios.mp4", tipo: "video" }], motor: "ComfyUI", modelos: [sv("LatentSync / InfiniteTalk", "ajuste de labios al audio")] },
  { numero: 13, id: "union", titulo: "Unión", intermedios: [{ nombre: "union.mp4", tipo: "video" }], motor: "ffmpeg (lib/lab/continuidad/union.ts)", modelos: [] },
  { numero: 14, id: "interpolacion", titulo: "Interpolación", intermedios: [{ nombre: "interpolado.mp4", tipo: "video" }], motor: "RIFE (ffmpeg/ComfyUI)", modelos: [sv("RIFE", "más fotogramas por segundo")] },
  { numero: 15, id: "restauracion", titulo: "Restauración", intermedios: [{ nombre: "restaurado.mp4", tipo: "video" }], motor: "ComfyUI", modelos: [sv("Escalador/restaurador de vídeo (p. ej. Real-ESRGAN o SeedVR2)", "nitidez y artefactos")] },
  { numero: 16, id: "exportacion", titulo: "Exportación", intermedios: [{ nombre: "final.mp4", tipo: "video" }, { nombre: "informe.json", tipo: "json" }], motor: "ffmpeg", modelos: [] },
];

for (const e of ETAPAS) for (const i of e.intermedios) assertFileName(i.nombre);

export interface AsignacionPlan {
  origenId: string;
  destinoId: string;
  /** Referencias del destino (ids o hashes de imagen): su cambio repite desde "instrucciones". */
  referencias: string[];
  anatomia: Anatomia;
  estilo?: string;
  antropomorfo?: boolean;
  /** Mapeo explícito humano -> ave/serpentiforme (se valida en el plan). Sin él, esas anatomías usan máscaras + flujo. */
  mapeo?: MapeoExplicito;
}

export interface OpcionesGenjutsu {
  /** Identificador/hash del vídeo de origen. */
  videoId: string;
  duracionSeg: number;
  fps: number;
  instruccion: string;
  asignaciones: AsignacionPlan[];
  tieneAudio: boolean;
  /** Identificador/hash del audio (independiente del vídeo). */
  audioId?: string;
  tieneLabios: boolean;
  /** Por defecto true si hay labios y audio. */
  sincroniaLabial?: boolean;
  interpolar?: boolean;
  fpsInterpolado?: number;
  restaurar?: boolean;
  /** Topología de la pose de origen. Por defecto "dwpose133". */
  topologiaOrigen?: TopologiaId;
  /** Si se exige un modo y alguna asignación no lo admite, se rechaza el plan. */
  transferencia?: ModoTransferencia;
  preservar?: { movimiento: boolean; labios: boolean; audio: boolean; camara: boolean };
  modelo?: { nombre: string; version: string };
  semilla?: number;
  maxOclusion?: number;
  maxFramesFragmento?: number;
  solapamiento?: number;
  formato?: string;
}

export interface PlanStageGenjutsu extends PlanStage {
  numero: number;
  titulo: string;
  opcional: boolean;
  intermedios: Intermedio[];
  motor: string;
  modelosSugeridos: ModeloSugerido[];
  /** Avisos para la persona (texto en español) cuando la etapa se ve afectada por el modo flujo de una anatomía sin esqueleto. Informativo: no entra en el hash de parámetros. */
  avisos?: string[];
}

export interface EtapaOmitida { stageId: string; numero: number; motivo: string }
export interface PlanDetallado { plan: PlanStageGenjutsu[]; omitidas: EtapaOmitida[]; transferencias: Array<{ origenId: string; destinoId: string; modo: ModoTransferencia }>;
  /** Un aviso por destino que se mueve con máscaras + flujo (sin esqueleto): qué no se controla y qué calidad esperar. */
  avisosAnatomia: AvisoDePlan[] }

const OPCIONALES = new Set(["sincronia_labial", "interpolacion", "restauracion"]);

/** Valida las opciones y devuelve el plan junto a las etapas omitidas y los modos de transferencia por personaje. */
export function construirPlanDetallado(herramienta: Herramienta, o: OpcionesGenjutsu): PlanDetallado {
  if (!HERRAMIENTAS.includes(herramienta)) throw new Error(`Herramienta de Genjutsu Control desconocida: ${String(herramienta)}.`);
  if (typeof o.videoId !== "string" || !o.videoId.trim()) throw new Error("Falta el identificador del vídeo de origen.");
  if (!Number.isFinite(o.duracionSeg) || o.duracionSeg <= 0) throw new RangeError("La duración debe ser un número mayor que 0 s.");
  if (!Number.isFinite(o.fps) || o.fps <= 0) throw new RangeError("Los fotogramas por segundo deben ser un número mayor que 0.");
  if (typeof o.instruccion !== "string") throw new Error("La instrucción debe ser un texto (puede estar vacía).");
  if (!Array.isArray(o.asignaciones) || o.asignaciones.length === 0) throw new Error("Hace falta al menos una asignación origen -> destino.");
  const orig = o.asignaciones.map((a) => a.origenId), dest = o.asignaciones.map((a) => a.destinoId);
  if (new Set(orig).size !== orig.length) throw new Error("Un personaje de origen tiene más de un destino: la asignación debe ser 1:1.");
  if (new Set(dest).size !== dest.length) throw new Error("Un destino está asignado a más de un origen: la asignación debe ser 1:1.");
  const topo = o.topologiaOrigen ?? "dwpose133";
  const transferencias: PlanDetallado["transferencias"] = [];
  const detectores: Array<Record<string, unknown>> = [];
  for (const a of o.asignaciones) {
    if (!a.referencias?.length) throw new Error(`El destino ${a.destinoId} necesita al menos una imagen de referencia.`);
    if (a.antropomorfo && a.anatomia !== "humanoide") throw new Error(`El destino ${a.destinoId} pide un ${a.anatomia} con cuerpo humanoide: no se permiten animales humanoides.`);
    let modo: ModoTransferencia;
    if (a.mapeo !== undefined) {
      // Mapeo explícito: solo ave/serpentiforme; se valida y, si no vale, el plan falla (nunca cae al esqueleto humano).
      if (a.anatomia !== "ave" && a.anatomia !== "serpentiforme") throw new Error(`Destino ${a.destinoId}: el mapeo explícito solo se admite para ave o serpentiforme, no para ${a.anatomia}.`);
      const idDestino = a.anatomia === "ave" ? "ave22" : "serpiente";
      if (!a.mapeo || typeof a.mapeo !== "object" || a.mapeo.destino?.id !== idDestino) throw new Error(`Destino ${a.destinoId}: el mapeo no corresponde a la anatomía ${a.anatomia}.`);
      const pa = planDeEtapasPorAnatomia(a.anatomia, { mapeo: a.mapeo, n: a.mapeo.destino.n, origen: topo === "coco17" || topo === "dwpose133" ? topo : undefined });
      if (!pa.ok) throw new Error(`Destino ${a.destinoId}: mapeo explícito no válido: ${pa.errores.join(" ")}`);
      modo = pa.plan.transferencia.modo as ModoTransferencia;
    } else {
      const r = planearTransferencia(topo, a.anatomia);
      if (!r.ok) throw new Error(`Destino ${a.destinoId}: ${r.error}`);
      modo = r.plan.modo;
    }
    if (ANATOMIAS_SIN_ESQUELETO_HUMANO.includes(a.anatomia)) {
      const pa = planDeEtapasPorAnatomia(a.anatomia, { mapeo: a.mapeo, n: a.mapeo?.destino.n, origen: topo === "coco17" || topo === "dwpose133" ? topo : undefined });
      if (pa.ok) detectores.push({ origenId: a.origenId, destinoId: a.destinoId, anatomia: a.anatomia, metodo: pa.plan.metodo, topologiaDestino: pa.plan.topologiaDestino, detector: pa.plan.detector, modo: pa.plan.transferencia.modo, mapeo: a.mapeo ?? null });
    }
    if (o.transferencia && modo !== o.transferencia) throw new Error(`Se pidió transferencia ${o.transferencia}, pero el destino ${a.destinoId} (${a.anatomia}) solo admite la ${modo}.`);
    transferencias.push({ origenId: a.origenId, destinoId: a.destinoId, modo });
  }
  transferencias.sort((x, y) => (x.origenId < y.origenId ? -1 : 1));
  const asignaciones = [...o.asignaciones].sort((x, y) => (x.origenId < y.origenId ? -1 : 1)).map((a) => ({ origenId: a.origenId, destinoId: a.destinoId, referencias: [...a.referencias], anatomia: a.anatomia, estilo: a.estilo ?? "", antropomorfo: a.antropomorfo === true }));
  const modelo = o.modelo ?? { nombre: "sin-definir", version: "0" };
  const preservar = o.preservar ?? { movimiento: true, labios: true, audio: true, camara: true };
  const cuadrupedos = asignaciones.filter((a) => a.anatomia === "cuadrupedo").map((a) => ({ origenId: a.origenId, destinoId: a.destinoId }));
  const quiereLabios = o.tieneLabios && o.tieneAudio && o.sincroniaLabial !== false;

  const params: Record<string, unknown> = {
    analisis_escena: { videoId: o.videoId, duracionSeg: o.duracionSeg, fps: o.fps, umbralEscena: 0.3 },
    seguimiento_personajes: { maxOclusion: o.maxOclusion ?? 30, personajes: asignaciones.length },
    // Anatomías sin esqueleto humano (ave, serpentiforme, otro): detector declarado por destino (sin verificar).
    // Un destino cuadrúpedo cambia el esqueleto que se dibuja (AP-10K de destino): entra en los parámetros SOLO si existe, para que cambiar
    // la anatomía repita la pose sin alterar la clave de los planes sin cuadrúpedos.
    extraccion_pose: { topologia: topo, ...(detectores.length ? { detectores: detectores.sort((x, y) => (String(x.origenId) < String(y.origenId) ? -1 : 1)) } : {}),
      ...(cuadrupedos.length ? { cuadrupedos } : {}) },
    profundidad_camara: { profundidad: true, camara: preservar.camara },
    mascaras: { personajes: asignaciones.length },
    audio: { videoId: o.videoId, audioId: o.audioId ?? "", tieneAudio: o.tieneAudio },
    instrucciones: { herramienta, instruccion: o.instruccion, preservar, asignaciones },
    preparacion: { fps: o.fps, regla: "4k+1" },
    movimiento: { herramienta, transferencias },
    fragmentos: { modelo, semilla: o.semilla ?? 0, maxFrames: o.maxFramesFragmento ?? 81, solapamiento: o.solapamiento ?? 8, fps: o.fps },
    continuidad: { politicaSemilla: "derivada", igualarColor: true, maxFotogramasReferencia: 4 },
    sincronia_labial: { activa: true },
    union: { transicion: "fundido" },
    interpolacion: { fpsObjetivo: o.fpsInterpolado ?? 60 },
    restauracion: { nivel: "estandar" },
    exportacion: { formato: o.formato ?? "mp4", fps: o.interpolar ? (o.fpsInterpolado ?? 60) : o.fps, audio: o.tieneAudio },
  };

  const incluida: Record<string, boolean> = {
    sincronia_labial: quiereLabios, interpolacion: o.interpolar === true, restauracion: o.restaurar === true,
  };
  const omitidas: EtapaOmitida[] = [];
  const plan: PlanStageGenjutsu[] = [];
  const avisosAnatomia = avisosDeAsignaciones(o.asignaciones, transferencias);
  const textoAviso = avisosAnatomia.length
    ? [`Modo flujo (sin esqueleto) en: ${avisosAnatomia.map((a) => `${a.destinoId} (${a.anatomia})`).join(", ")}. No se controlan articulaciones, alas ni pose fina; calidad de movimiento menor que con esqueleto. Detalle en avisosAnatomia.`]
    : undefined;
  let ultimoVideo = "";
  for (const def of ETAPAS) {
    if (def.id in incluida && !incluida[def.id]) {
      const motivo = def.id === "sincronia_labial"
        ? (!o.tieneLabios ? "No hay labios visibles." : !o.tieneAudio ? "No hay audio." : "Desactivada por el usuario.")
        : "Opcional: no se fuerza; actívala si la quieres.";
      omitidas.push({ stageId: def.id, numero: def.numero, motivo });
      continue;
    }
    const dependsOn = dependenciasDe(def.id, ultimoVideo);
    if (["continuidad", "sincronia_labial", "union", "interpolacion", "restauracion"].includes(def.id)) ultimoVideo = def.id;
    plan.push({
      stageId: def.id, dependsOn, params: params[def.id],
      noFiles: def.id === "audio" && !o.tieneAudio ? true : undefined,
      ...(textoAviso && ["extraccion_pose", "mascaras", "movimiento"].includes(def.id) ? { avisos: [...textoAviso] } : {}),
      numero: def.numero, titulo: def.titulo, opcional: OPCIONALES.has(def.id),
      intermedios: def.id === "audio" && !o.tieneAudio ? [] : def.intermedios.map((i) => ({ ...i })),
      motor: def.motor, modelosSugeridos: def.modelos.map((m) => ({ ...m })),
    });
  }
  return { plan, omitidas, transferencias, avisosAnatomia };
}

/** Dependencias de una etapa dado el último paso de vídeo ya incluido (12 -> 11, 13 -> 12|11, 14 -> 13, 15 -> 14|13, 16 -> último + audio). */
function dependenciasDe(id: string, ultimoVideo: string): string[] {
  switch (id) {
    case "analisis_escena": return [];
    case "seguimiento_personajes": return ["analisis_escena"];
    case "extraccion_pose": return ["seguimiento_personajes"];
    case "profundidad_camara": return ["analisis_escena"];
    case "mascaras": return ["seguimiento_personajes"];
    case "audio": return [];
    case "instrucciones": return ["seguimiento_personajes"];
    case "preparacion": return ["extraccion_pose", "profundidad_camara", "mascaras", "instrucciones"];
    case "movimiento": return ["preparacion"];
    case "fragmentos": return ["analisis_escena", "movimiento"];
    case "continuidad": return ["fragmentos"];
    case "sincronia_labial": return ["continuidad", "audio"];
    case "union": return [ultimoVideo];
    case "interpolacion": return [ultimoVideo];
    case "restauracion": return [ultimoVideo];
    case "exportacion": return [ultimoVideo, "audio"];
    default: throw new Error(`Etapa desconocida: ${id}.`);
  }
}

/** Plan de producción compatible con planResume (los campos extra de cada etapa son informativos). */
export function construirPlan(herramienta: Herramienta, opciones: OpcionesGenjutsu): PlanStageGenjutsu[] {
  return construirPlanDetallado(herramienta, opciones).plan;
}

export interface ClaveEtapa { stageId: string; paramsHash: string; key: string }

/** Claves de idempotencia de cada etapa, calculadas exactamente igual que planResume. */
export function clavesDePlan(plan: PlanStage[], jobId: string): Map<string, ClaveEtapa> {
  const claves = new Map<string, ClaveEtapa>();
  for (const s of plan) {
    const paramsHash = hashParams(s.params);
    const deps = s.dependsOn.map((d) => {
      const k = claves.get(d);
      if (!k) throw new Error(`La etapa ${s.stageId} depende de ${d}, que no precede en el plan.`);
      return k.key;
    });
    claves.set(s.stageId, { stageId: s.stageId, paramsHash, key: idempotencyKey(jobId, s.stageId, paramsHash, deps) });
  }
  return claves;
}

export interface ResultadoInvalidacion {
  /** Etapas del plan nuevo que hay que repetir (en orden del plan). */
  repetir: string[];
  /** Etapas del plan nuevo cuyo resultado anterior sigue valendo. */
  reutilizar: string[];
  /** Etapas del plan anterior que ya no existen. */
  eliminadas: string[];
  motivos: Record<string, string>;
}

/**
 * Compara dos planes del mismo trabajo. Una etapa se repite si es nueva, si cambian sus parámetros o si cambia la
 * clave de alguna dependencia (la propagación a los dependientes sale de las claves encadenadas).
 */
export function invalidacion(planAnterior: PlanStage[], planNuevo: PlanStage[], jobId = "genjutsu"): ResultadoInvalidacion {
  const antes = clavesDePlan(planAnterior, jobId);
  const ahora = clavesDePlan(planNuevo, jobId);
  const repetir: string[] = [], reutilizar: string[] = [];
  const motivos: Record<string, string> = {};
  for (const s of planNuevo) {
    const nueva = ahora.get(s.stageId) as ClaveEtapa;
    const vieja = antes.get(s.stageId);
    if (!vieja) { repetir.push(s.stageId); motivos[s.stageId] = "Etapa nueva en el plan."; continue; }
    if (vieja.paramsHash !== nueva.paramsHash) { repetir.push(s.stageId); motivos[s.stageId] = "Sus parámetros han cambiado."; continue; }
    if (vieja.key !== nueva.key) {
      const dep = s.dependsOn.find((d) => antes.get(d)?.key !== ahora.get(d)?.key);
      repetir.push(s.stageId);
      motivos[s.stageId] = dep ? `Depende de ${dep}, que cambia o se rehace.` : "Sus dependencias han cambiado.";
      continue;
    }
    reutilizar.push(s.stageId);
  }
  const nuevos = new Set(planNuevo.map((s) => s.stageId));
  const eliminadas = planAnterior.filter((s) => !nuevos.has(s.stageId)).map((s) => s.stageId);
  return { repetir, reutilizar, eliminadas, motivos };
}
