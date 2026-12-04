// Aplicación de laboratorio — plan de etapas de GENJUTSU (etapas.json).
// Qué hace: a partir de la petición de un trabajo «genjutsu» (identidades, referencias y anatomía del sustituto por
// identidad) construye el plan de las 16 etapas con lib/lab/genjutsu/etapas.ts (construirPlanDetallado + clavesDePlan) y
// lo escribe como `etapas.json` en la carpeta del trabajo.
// IMPORTANTE: etapas.json es un PLAN (`estado: "planificado"`), NO la ejecución de las 16 etapas. Ninguna etapa se ha
// ejecutado (no hay GPU ni modelos aquí); los modelos sugeridos van siempre «sin verificar». La transferencia de pose
// entre anatomías distintas (p. ej. humano -> gato) sale como «adaptada», nunca «exacta», y no se fuerza el esqueleto humano.
// Si el plan no es válido (anatomía sin mapa, entrada malformada…) se escribe `{ error }` en español y NO se lanza: el
// trabajo de vídeo no se rompe por un plan informativo.
// Depende de: ../../genjutsu/etapas.ts, ../../genjutsu/personajes.ts (ANATOMIAS), ../nucleo/almacen.ts (escribirAtomico),
// ../nucleo/trabajos.ts (tipos). Lo llama ejecutores/video.ts tras completar el render de una herramienta «genjutsu-*».
// `ejecutarEtapasGenjutsu` (Prioridad 4) SÍ recorre las etapas: las de ffmpeg (1 análisis, 6 audio, 16 exportación) se ejecutan de verdad;
// las que necesitan GPU/modelos quedan «bloqueada: motivo» (salvo que se inyecte su manejador) y la canalización se detiene ahí.
// Escribe `estado-etapas.json` y `manifiesto.json` (sha256 por intermedio; reanuda sin repetir lo íntegro). Lo llama ejecutores/video.ts
// (con continuarIndependientes) tras el render de la plantilla; `vistaEstadoEtapas` resume estado-etapas.json para la tarjeta de la cola.
// Bloque G (2026-12-04): las 16 etapas tienen manejador. `deps.comfy` conecta las de GPU (2, 3, 4, 12, 14, 15; la 10 por `motorFragmentos`) con el ComfyUI de la
// aplicación (etapas/manejadores-comfy.ts, validación contra /object_info); la 7 (texto, CPU) y 5, 8, 9 (ffmpeg) funcionan sin ComfyUI. Sin `comfy`, las de GPU quedan
// «bloqueada: No hay motor disponible». Ver docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md.
// Sin verificar: motores con GPU (requiere el PC).
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { clavesDePlan, construirPlanDetallado, type AsignacionPlan, type Herramienta, type OpcionesGenjutsu } from "../../genjutsu/etapas.ts";
import { ANATOMIAS, type Anatomia } from "../../genjutsu/personajes.ts";
import { validarMapeoExplicito, type MapeoExplicito } from "../../genjutsu/anatomia/transferencia.ts";
import { escribirAtomico } from "../nucleo/almacen.ts";
import type { ArchivoSalida, TrabajoFila } from "../nucleo/trabajos.ts";
import { ejecutarEtapas, ESTADO_ETAPAS_FILE, type Manejador, type ResultadoEtapas } from "../../etapas/ejecutar.ts";
import { MANIFEST_FILE } from "../../etapas/manifiesto.ts";
import { abrirArchivoRegular } from "../../importador/rutas.ts";
import { manejadoresFfmpegGenjutsu, type OpcionesFfmpegEtapas } from "../../etapas/manejadores-ffmpeg.ts";
import { manejadoresFragmentosGenjutsu } from "../../etapas/manejadores-fragmentos.ts";
import type { MotorFragmentos } from "../../etapas/fragmentos-contrato.ts";
import { manejadoresComfyGenjutsu } from "../../etapas/manejadores-comfy.ts";
import { manejadorInstrucciones } from "../../etapas/manejadores-instrucciones.ts";
import { EtapaBloqueada } from "../../etapas/ejecutar.ts";
import type { DepsComfy } from "../../etapas/comfy-ejecucion.ts";
import type { TopologiaId } from "../../genjutsu/esqueletos.ts";

/** Máximo de identidades por plan (la petición viene del usuario: no se confía en su tamaño). */
export const MAX_IDENTIDADES_PLAN = 16;
const ID = /^[\w-]{1,64}$/;

const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function identificador(v: unknown, que: string): string {
  if (typeof v !== "string" || !ID.test(v)) throw new Error(`${que} no es un identificador válido.`);
  return v;
}

/** Valida la petición y construye las opciones del plan. Lanza Error en español si algo no es válido. */
export function opcionesDePeticion(t: TrabajoFila, herramienta: Herramienta, medios: { duracion: number; fps: number; audio: boolean }): OpcionesGenjutsu {
  const p = esObj(t.parametros) ? t.parametros : {};
  const q = esObj(p.peticion) ? p.peticion : null;
  if (!q) throw new Error("La petición del trabajo no es válida: falta el objeto «peticion».");
  const videoId = identificador(q.videoId ?? p.entrada, "El identificador del vídeo");
  if (!Number.isFinite(medios.duracion) || medios.duracion <= 0 || !Number.isFinite(medios.fps) || medios.fps <= 0) throw new Error("Los datos del vídeo (duración y fotogramas por segundo) no son válidos.");

  const pres = esObj(q.preserve) ? q.preserve : {};
  const flag = (k: string, defecto: boolean) => (typeof pres[k] === "boolean" ? (pres[k] as boolean) : defecto);
  const preservar = { movimiento: flag("ritmo", true) && flag("gestos", true), labios: flag("labios", false), audio: flag("audio", true), camara: flag("camara", true) };

  const asignaciones: AsignacionPlan[] = [];
  if (herramienta === "intercambio_movimiento") {
    if (!Array.isArray(q.assignments)) throw new Error("La petición no incluye asignaciones de identidad a referencia.");
    if (q.assignments.length > MAX_IDENTIDADES_PLAN) throw new Error(`Hay demasiadas identidades (${q.assignments.length}): el máximo es ${MAX_IDENTIDADES_PLAN}.`);
    const anat = q.anatomias === undefined ? {} : q.anatomias;
    if (!esObj(anat)) throw new Error("Las anatomías de la petición no son válidas.");
    const mapeos = q.mapeos === undefined ? {} : q.mapeos;
    if (!esObj(mapeos)) throw new Error("Los mapeos de la petición no son válidos.");
    for (const a of q.assignments) {
      if (!esObj(a)) throw new Error("Una asignación de la petición no es válida.");
      const identidad = identificador(a.identityId, "El identificador de una identidad");
      const referencia = identificador(a.referenceId, `La referencia de la identidad ${identidad}`);
      const valor = Object.hasOwn(anat, identidad) ? anat[identidad] : "humanoide";
      if (typeof valor !== "string" || !ANATOMIAS.includes(valor as Anatomia)) throw new Error(`Anatomía desconocida para la identidad ${identidad}. Opciones: ${ANATOMIAS.join(", ")}.`);
      let mapeo: MapeoExplicito | undefined;
      if (Object.hasOwn(mapeos, identidad)) {
        const m = mapeos[identidad];
        if (!esObj(m)) throw new Error(`El mapeo de la identidad ${identidad} no es válido: debe ser un objeto.`);
        if (valor !== "ave" && valor !== "serpentiforme") throw new Error(`La identidad ${identidad} trae un mapeo, pero su anatomía (${valor}) no admite mapeo explícito: solo ave o serpentiforme.`);
        const r = validarMapeoExplicito(m as unknown as MapeoExplicito);
        if (!r.ok) throw new Error(`Mapeo no válido para la identidad ${identidad}: ${r.errores.join(" ")}`);
        mapeo = m as unknown as MapeoExplicito;
      }
      asignaciones.push({ origenId: identidad, destinoId: `destino-${identidad}`, referencias: [referencia], anatomia: valor as Anatomia, ...(mapeo ? { mapeo } : {}) });
    }
  } else {
    // «Video con referencia» no tiene identidades: un único sujeto «video» -> «resultado» con las referencias del prompt.
    const refs = Array.isArray(q.referenceIds) ? q.referenceIds : [];
    if (refs.length > MAX_IDENTIDADES_PLAN) throw new Error(`Hay demasiadas referencias (${refs.length}): el máximo es ${MAX_IDENTIDADES_PLAN}.`);
    asignaciones.push({ origenId: "video", destinoId: "resultado", referencias: refs.map((r) => identificador(r, "Una referencia")), anatomia: "humanoide" });
  }
  // Topología de la pose del ORIGEN (por defecto la humana DWPose). Un origen animal usa AnimalPose (AP-10K), nunca DWPose.
  if (q.topologiaOrigen !== undefined && !(typeof q.topologiaOrigen === "string" && ["coco17", "dwpose133", "ap10k17"].includes(q.topologiaOrigen))) throw new Error("La topología de pose del origen no es válida (coco17, dwpose133 o ap10k17).");
  // Etapas opcionales 14 (interpolación) y 15 (restauración): solo si la petición las pide expresamente.
  for (const k of ["interpolar", "restaurar"]) if (q[k] !== undefined && typeof q[k] !== "boolean") throw new Error(`«${k}» debe ser verdadero o falso.`);
  if (q.fpsInterpolado !== undefined && !(typeof q.fpsInterpolado === "number" && Number.isFinite(q.fpsInterpolado) && q.fpsInterpolado >= 1 && q.fpsInterpolado <= 240)) throw new Error("«fpsInterpolado» debe ser un número entre 1 y 240.");
  return {
    videoId, duracionSeg: medios.duracion, fps: medios.fps,
    instruccion: typeof q.prompt === "string" ? q.prompt.slice(0, 2000) : "",
    asignaciones, tieneAudio: medios.audio, tieneLabios: preservar.labios, preservar,
    ...(typeof q.topologiaOrigen === "string" ? { topologiaOrigen: q.topologiaOrigen as TopologiaId } : {}),
    ...(q.interpolar === true ? { interpolar: true, ...(typeof q.fpsInterpolado === "number" ? { fpsInterpolado: q.fpsInterpolado } : {}) } : {}),
    ...(q.restaurar === true ? { restaurar: true } : {}),
  };
}

/** Contenido de etapas.json (separado de la escritura para poder probarlo). */
export function contenidoEtapas(t: TrabajoFila, herramienta: Herramienta, medios: { duracion: number; fps: number; audio: boolean }): Record<string, unknown> {
  try {
    const d = construirPlanDetallado(herramienta, opcionesDePeticion(t, herramienta, medios));
    return {
      estado: "planificado",
      aviso: "Es un plan: el estado real de cada etapa está en estado-etapas.json (solo las de ffmpeg se ejecutan sin GPU). La transferencia adaptada entre anatomías distintas no es exacta.",
      herramienta, plan: d.plan, omitidas: d.omitidas, transferencias: d.transferencias,
      // Destinos que se mueven con máscaras + flujo (sin esqueleto): qué no se controla y qué calidad esperar (anatomia/avisos.ts).
      ...(d.avisosAnatomia.length ? { avisosAnatomia: d.avisosAnatomia } : {}),
      claves: Object.fromEntries(clavesDePlan(d.plan, t.id)),
    };
  } catch (e) {
    return { estado: "no_planificado", error: e instanceof Error && e.message ? e.message : "No se pudo construir el plan de etapas." };
  }
}

/** Escribe `etapas.json` (atómico) en `dir` y devuelve su resumen de salida. Nunca lanza por un plan inválido. */
export async function planEtapasGenjutsu(dir: string, t: TrabajoFila, herramienta: Herramienta, medios: { duracion: number; fps: number; audio: boolean }): Promise<ArchivoSalida> {
  const ruta = join(dir, "etapas.json");
  const contenido = contenidoEtapas(t, herramienta, medios);
  await escribirAtomico(ruta, JSON.stringify(contenido, null, 1));
  await escribirAvisoAnatomia(dir, contenido);
  return { nombre: "etapas.json", mime: "application/json", bytes: (await stat(ruta)).size };
}

/** Etapa 11 (ffmpeg real) siempre; la 10 solo con motor (sin él el ejecutor la deja «bloqueada: no hay motor disponible», sin simular). */
function fragmentosYContinuidad(deps: { motorFragmentos?: MotorFragmentos; ffmpeg?: Omit<OpcionesFfmpegEtapas, "video"> }): Record<string, Manejador> {
  const m = manejadoresFragmentosGenjutsu({ motor: deps.motorFragmentos, ffmpeg: deps.ffmpeg?.ffmpeg, ffprobe: deps.ffmpeg?.ffprobe, exec: deps.ffmpeg?.exec });
  return deps.motorFragmentos ? m : { continuidad: m.continuidad };
}

/** Archivo del resultado con el aviso de anatomía (texto en español); solo existe si algún destino usa el modo flujo. */
export const AVISO_ANATOMIA_FILE = "aviso-anatomia.json";
async function escribirAvisoAnatomia(dir: string, contenido: Record<string, unknown>): Promise<void> {
  const avisos = Array.isArray(contenido.avisosAnatomia) ? contenido.avisosAnatomia : [];
  if (avisos.length === 0) { await rm(join(dir, AVISO_ANATOMIA_FILE), { force: true }); return; } // un aviso de un plan anterior ya no vale

  await escribirAtomico(join(dir, AVISO_ANATOMIA_FILE), JSON.stringify({
    estado: "modo flujo en uso",
    aviso: "Algún sustituto no tiene un mapeo anatómico compatible: se movió con máscaras y movimiento (flujo). Lee abajo qué no se controla y qué calidad esperar.",
    destinos: avisos,
  }, null, 1));
}

/** Conexión con ComfyUI para las etapas de GPU (ver etapas/manejadores-comfy.ts). Sin ella esas etapas quedan «bloqueada: no hay motor». */
export type ComfyEtapas = Pick<DepsComfy, "cliente" | "objectInfo" | "liberar" | "modelos" | "semillas" | "maxPixelesGeneracion" | "estrategia" | "informeEstrategia"> & {
  /** Rutas locales (subidas del usuario, ya validadas) de las referencias, por personaje de origen. */
  rutasReferencia?: Record<string, string[]>;
};

const SIN_COMFY_ETAPAS = "No hay motor disponible: ComfyUI no está configurado para las etapas de GENJUTSU; no se simula.";

export type ResultadoEjecucionGenjutsu =
  | { estado: "no_planificado"; error: string; salidas: ArchivoSalida[] }
  | { estado: ResultadoEtapas["estado"]; resultado: ResultadoEtapas; salidas: ArchivoSalida[] };

/**
 * Construye el plan de 16 etapas y las ejecuta de verdad (ver cabecera). `video` = ruta del vídeo de origen ya validada; `manejadores`
 * añade/sustituye manejadores (p. ej. de ComfyUI cuando haya motor). Un plan inválido no lanza: devuelve «no_planificado» con el motivo.
 */
export async function ejecutarEtapasGenjutsu(
  dir: string, t: TrabajoFila, herramienta: Herramienta, medios: { duracion: number; fps: number; audio: boolean },
  deps: { video: string; senal?: AbortSignal; manejadores?: Record<string, Manejador>;
    /** ComfyUI para las etapas de GPU (2, 3, 4, 12, 14, 15). Sin él quedan bloqueadas con su motivo. */
    comfy?: ComfyEtapas;
    /** Refinado opcional de las instrucciones (etapa 7) con el asistente local; sin él (o si falla) vale el texto determinista. */
    refinarInstrucciones?: (texto: string) => Promise<string | null>;
    /** Motor de vídeo por fragmento (etapa 10; adaptadores en motores/adaptadores/fragmentos.ts). Sin él la 10 queda bloqueada («no hay motor»); la 11 (ffmpeg) siempre está disponible. */
    motorFragmentos?: MotorFragmentos; ffmpeg?: Omit<OpcionesFfmpegEtapas, "video">; engineVersion?: string; continuarIndependientes?: boolean },
): Promise<ResultadoEjecucionGenjutsu> {
  let plan, opciones: OpcionesGenjutsu;
  try { opciones = opcionesDePeticion(t, herramienta, medios); plan = construirPlanDetallado(herramienta, opciones).plan; }
  catch (e) { return { estado: "no_planificado", error: e instanceof Error && e.message ? e.message : "No se pudo construir el plan de etapas.", salidas: [] }; }
  const comfy = deps.comfy;
  const asignaciones = opciones.asignaciones.map((a) => ({ origenId: a.origenId, destinoId: a.destinoId, anatomia: a.anatomia, ...(a.mapeo ? { mapeo: a.mapeo } : {}), referencias: a.referencias, rutasReferencia: comfy?.rutasReferencia?.[a.origenId] ?? [] }));
  const sinComfy = async (): Promise<never> => { throw new EtapaBloqueada(SIN_COMFY_ETAPAS); };
  const manejadoresComfy = manejadoresComfyGenjutsu({
    video: deps.video, herramienta, asignaciones, topologiaOrigen: opciones.topologiaOrigen, ffmpegEtapas: deps.ffmpeg, ffmpeg: deps.ffmpeg?.ffmpeg, ffprobe: deps.ffmpeg?.ffprobe, exec: deps.ffmpeg?.exec,
    cliente: comfy?.cliente ?? { ejecutar: sinComfy }, objectInfo: comfy?.objectInfo ?? sinComfy, liberar: comfy?.liberar, modelos: comfy?.modelos, semillas: comfy?.semillas,
    maxPixelesGeneracion: comfy?.maxPixelesGeneracion, estrategia: comfy?.estrategia, informeEstrategia: comfy?.informeEstrategia,
  });
  const instrucciones = manejadorInstrucciones({ asignaciones, herramienta, topologiaOrigen: opciones.topologiaOrigen, refinar: deps.refinarInstrucciones });
  const resultado = await ejecutarEtapas({
    plan, dir, jobId: t.id, ownerId: t.ownerId, senal: deps.senal, engineVersion: deps.engineVersion, continuarIndependientes: deps.continuarIndependientes,
    manejadores: { ...manejadoresFfmpegGenjutsu({ video: deps.video, ...(deps.ffmpeg ?? {}) }), ...fragmentosYContinuidad(deps), ...manejadoresComfy, ...instrucciones, ...(deps.manejadores ?? {}) },
  });
  const salidas: ArchivoSalida[] = [];
  for (const nombre of [ESTADO_ETAPAS_FILE, MANIFEST_FILE, AVISO_ANATOMIA_FILE]) {
    const s = await stat(join(dir, nombre)).catch(() => null);
    if (s) salidas.push({ nombre, mime: "application/json", bytes: s.size });
  }
  return { estado: resultado.estado, resultado, salidas };
}

// ---------- error al ejecutar las etapas (informativo: no tumba el trabajo) ----------
const quitarRutas = (t: string) => t.replace(/(^|[\s("'«])(?:[A-Za-z]:[\\/]|\/)[^\s"'»)]+/g, "$1…");
/** Mensaje de un error sin rutas absolutas y acotado (va a archivos que descarga el usuario). */
export function mensajeSinRutas(e: unknown): string {
  const m = e instanceof Error && e.message ? e.message : typeof e === "string" && e ? e : "error desconocido";
  return quitarRutas(m).slice(0, 300);
}
/** Lee un JSON pequeño (≤1 MB) de la carpeta del trabajo solo si es un archivo regular (una tubería no cuelga la lectura). */
async function leerJsonRegular(ruta: string): Promise<unknown> {
  const fh = await abrirArchivoRegular(ruta);
  try {
    if ((await fh.stat()).size > 1_000_000) return null;
    return JSON.parse(await fh.readFile("utf8"));
  } finally { await fh.close().catch(() => undefined); }
}
/**
 * Deja constancia de que las etapas no pudieron ejecutarse (p. ej. manifiesto dañado): `errorEtapas` en etapas.json y un
 * `estado-etapas.json` mínimo con `{ error }` (conserva las etapas ya anotadas si el archivo era válido). Nunca lanza ni cambia el
 * resultado del trabajo; devuelve los resúmenes actualizados de los archivos escritos.
 */
export async function registrarErrorEtapas(dir: string, t: Pick<TrabajoFila, "id">, e: unknown): Promise<ArchivoSalida[]> {
  const error = mensajeSinRutas(e);
  const salidas: ArchivoSalida[] = [];
  const escribir = async (nombre: string, contenido: Record<string, unknown>) => {
    const ruta = join(dir, nombre);
    await escribirAtomico(ruta, JSON.stringify(contenido, null, 1));
    salidas.push({ nombre, mime: "application/json", bytes: (await stat(ruta)).size });
  };
  try {
    const plan = await leerJsonRegular(join(dir, "etapas.json")).catch(() => null);
    if (esObj(plan)) await escribir("etapas.json", { ...plan, errorEtapas: error });
  } catch { /* informativo */ }
  try {
    const previo = await leerJsonRegular(join(dir, ESTADO_ETAPAS_FILE)).catch(() => null);
    const etapas = esObj(previo) && Array.isArray(previo.etapas) ? previo.etapas : [];
    await escribir(ESTADO_ETAPAS_FILE, { trabajo: t.id, actualizado: new Date().toISOString(), etapas, error });
  } catch { /* informativo */ }
  return salidas;
}

// ---------- vista para la cola (lectura defensiva de estado-etapas.json) ----------
export type VistaEtapas = { total: number; completadas: number; reutilizadas: number; bloqueadas: number; fallidas: number; sinEjecutar: number; motivoBloqueo: string | null;
  /** Si las etapas no pudieron ejecutarse: «Las etapas no se pudieron ejecutar: …» (sin rutas). */
  error?: string | null };
/** Resume el texto de estado-etapas.json (acotado; sin rutas internas); null si no es un estado válido. */
export function vistaEstadoEtapas(texto: string): VistaEtapas | null {
  let o: unknown;
  try { o = JSON.parse(texto); } catch { return null; }
  if (!esObj(o) || !Array.isArray(o.etapas)) return null;
  const etapas = o.etapas.slice(0, 64).filter(esObj);
  const cuenta = (e: string) => etapas.filter((x) => x.estado === e).length;
  const primera = etapas.find((x) => x.estado === "bloqueada" && typeof x.motivo === "string");
  const titulo = primera && typeof primera.titulo === "string" ? `${primera.titulo}: ` : "";
  const error = typeof o.error === "string" && o.error ? `Las etapas no se pudieron ejecutar: ${mensajeSinRutas(o.error)}` : null;
  return {
    total: etapas.length, completadas: cuenta("completada"), reutilizadas: etapas.filter((x) => x.estado === "completada" && x.reutilizada === true).length,
    bloqueadas: cuenta("bloqueada"), fallidas: cuenta("fallida"), sinEjecutar: etapas.length - cuenta("completada") - cuenta("bloqueada") - cuenta("fallida"),
    // Con error, el texto va también en motivoBloqueo: la tarjeta de la cola (paginas/cola.ts) hoy solo pinta ese campo.
    motivoBloqueo: error ?? (primera ? quitarRutas(`${titulo}${primera.motivo}`.slice(0, 300)) : null), error,
  };
}
/** Lee estado-etapas.json (≤1 MB) solo si es un archivo regular. null si falta o no es válido. */
export async function cargarVistaEtapas(ruta: string): Promise<VistaEtapas | null> {
  try { const j = await leerJsonRegular(ruta); return j === null ? null : vistaEstadoEtapas(JSON.stringify(j)); } catch { return null; }
}
