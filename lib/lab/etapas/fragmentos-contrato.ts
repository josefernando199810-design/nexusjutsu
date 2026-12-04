// Contratos tipados y validados de las etapas 10 «fragmentos» y 11 «continuidad» de GENJUTSU.
// Qué hace: define (1) lo que recibe un motor de vídeo por fragmento (`SolicitudFragmento`) y cómo se le llama (`MotorFragmentos`),
// (2) el formato de `fragmentos/fragmentos.json` que escribe la etapa 10 y que lee la 13 «unión» (manejadores-ffmpeg.ts `union`:
// fps y, por fragmento, id, archivo, útiles, solape, escena continua y transición; los campos extra son informativos), y (3)
// `progreso.json`, el estado por fragmento que permite reanudar sin repetir los fragmentos válidos (sha256 + hash de parámetros).
// Todo se valida al leer (son datos de disco: no confiables). Sin dependencias del motor: lo implementan los adaptadores
// (lib/lab/motores/adaptadores/fragmentos.ts para ComfyUI/LightX2V) o un motor falso en las pruebas.
// Al integrarse: manejadores-fragmentos.ts (los manejadores) y lib/lab/app/ejecutores/genjutsu-etapas.ts (`motorFragmentos`).
// Sin verificar: ningún motor real (necesita GPU, PENDIENTE en el PC con Codex).
import { assertFileName, assertId } from "./manifiesto.ts";

export const TRANSICIONES_FRAGMENTO = ["corte", "fundido", "fundido-negro"] as const;
export type TransicionFragmento = (typeof TRANSICIONES_FRAGMENTO)[number];
const SHA = /^[0-9a-f]{64}$/;
export const MAX_FRAGMENTOS = 200;

/** Lo que se le pide al motor para generar UN fragmento. Todas las rutas son absolutas y están dentro de la carpeta del trabajo. */
export type SolicitudFragmento = {
  id: string;
  indice: number;
  /** Fotogramas que debe producir (regla 4k+1). El motor devuelve EXACTAMENTE esos. */
  frames: number;
  fps: number;
  ancho: number;
  alto: number;
  semilla: number | null;
  prompt: string;
  modelo: { nombre: string; version: string };
  /** true si continúa la escena del fragmento anterior (lleva imagen inicial y solapamiento). */
  continuaEscena: boolean;
  solapamiento: number;
  /** Vídeo de movimiento (etapa 9) y el tramo que corresponde a este fragmento. */
  movimiento: { ruta: string; inicioFotograma: number; fotogramas: number };
  /** Imagen inicial (primer fotograma del solapamiento del anterior); null en el primero y en los cambios de escena. */
  imagenInicial: string | null;
  /** Fotogramas del anterior para condicionar (del más antiguo al último). */
  referenciasContinuidad: string[];
  /** Último fotograma del fragmento anterior (null sin continuidad). */
  ultimoFotogramaAnterior: string | null;
  /** Referencias estáticas del destino (etapa 8: referencias.png). */
  referenciasEstaticas: string[];
  /** Dónde debe quedar el vídeo (.mp4). Nunca existe antes de la llamada. */
  salida: string;
};

/**
 * Motor de vídeo por fragmento: escribe el vídeo en `solicitud.salida` o lanza. Si falta el motor, un nodo o un modelo debe lanzar
 * un error «bloqueado» (ErrorBloqueado de motores/canalizacion.ts, EtapaBloqueada o GeneradorNoDisponible): la etapa queda
 * «bloqueada» con su motivo y NUNCA se simula un resultado. `liberar` (opcional) descarga el motor al terminar la etapa.
 */
export type MotorFragmentos = ((solicitud: SolicitudFragmento, senal: AbortSignal) => Promise<void>) & { liberar?: () => Promise<void> };

export type FragmentoListado = {
  id: string;
  indice: number;
  archivo: string;
  frames: number;
  usefulFrames: number;
  overlapFrames: number;
  continuesScene: boolean;
  transicion?: TransicionFragmento;
  semilla: number | null;
  sha256: string;
  /** Primer fotograma global (en el vídeo de entrada) que cubre. */
  inicioFotograma: number;
  escena: number;
};
export type ListaFragmentosArchivo = {
  version: 1;
  fps: number;
  ancho: number;
  alto: number;
  modelo: { nombre: string; version: string };
  continuidad: { politicaSemilla: string; maxFotogramasReferencia: number };
  fragmentos: FragmentoListado[];
};

const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const entero = (v: unknown, min: number, que: string): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min) throw new Error(`${que} debe ser un entero >= ${min}.`);
  return v;
};
const positivo = (v: unknown, que: string): number => {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) throw new Error(`${que} debe ser un número mayor que 0.`);
  return v;
};
const modelo = (v: unknown): { nombre: string; version: string } => {
  if (!esObj(v) || typeof v.nombre !== "string" || typeof v.version !== "string") throw new Error("El modelo debe traer nombre y versión.");
  return { nombre: v.nombre, version: v.version };
};

/** Valida el texto de `fragmentos.json` (1 a 200 fragmentos, nombres simples, sha256 válido, útiles <= frames). */
export function leerFragmentosJson(texto: string): ListaFragmentosArchivo {
  let d: unknown;
  try { d = JSON.parse(texto); } catch { throw new Error("fragmentos.json no es un JSON válido."); }
  if (!esObj(d) || d.version !== 1) throw new Error("fragmentos.json tiene una versión no reconocida.");
  if (!Array.isArray(d.fragmentos) || d.fragmentos.length === 0 || d.fragmentos.length > MAX_FRAGMENTOS) throw new Error(`fragmentos.json no trae una lista de fragmentos válida (1 a ${MAX_FRAGMENTOS}).`);
  const c = esObj(d.continuidad) ? d.continuidad : {};
  const ids = new Set<string>();
  const fragmentos = d.fragmentos.map((f: unknown, i: number): FragmentoListado => {
    if (!esObj(f)) throw new Error(`El fragmento ${i + 1} de fragmentos.json no es válido.`);
    const id = assertId(f.id as string, "fragmento");
    if (ids.has(id)) throw new Error(`El fragmento «${id}» está repetido en fragmentos.json.`);
    ids.add(id);
    const archivo = assertFileName(f.archivo as string);
    const frames = entero(f.frames, 1, `Los fotogramas de «${id}»`);
    const usefulFrames = entero(f.usefulFrames, 1, `Los fotogramas útiles de «${id}»`);
    const overlapFrames = entero(f.overlapFrames, 0, `El solape de «${id}»`);
    if (usefulFrames > frames) throw new Error(`Los fotogramas útiles de «${id}» (${usefulFrames}) superan los generados (${frames}).`);
    if (overlapFrames >= frames) throw new Error(`El solape de «${id}» (${overlapFrames}) no cabe en el fragmento (${frames}).`);
    if (typeof f.sha256 !== "string" || !SHA.test(f.sha256)) throw new Error(`El sha256 de «${id}» no es válido.`);
    if (f.transicion !== undefined && !(TRANSICIONES_FRAGMENTO as readonly string[]).includes(f.transicion as string)) throw new Error(`Transición no válida en «${id}» (corte, fundido o fundido-negro).`);
    if (f.semilla !== null && f.semilla !== undefined && typeof f.semilla !== "number") throw new Error(`La semilla de «${id}» no es válida.`);
    return {
      id, indice: entero(f.indice, 0, `El índice de «${id}»`), archivo, frames, usefulFrames, overlapFrames, continuesScene: f.continuesScene === true,
      ...(f.transicion !== undefined ? { transicion: f.transicion as TransicionFragmento } : {}),
      semilla: typeof f.semilla === "number" ? f.semilla : null, sha256: f.sha256,
      inicioFotograma: entero(f.inicioFotograma, 0, `El inicio de «${id}»`), escena: entero(f.escena, 0, `La escena de «${id}»`),
    };
  });
  return {
    version: 1, fps: positivo(d.fps, "Los fotogramas por segundo"), ancho: entero(d.ancho, 1, "El ancho"), alto: entero(d.alto, 1, "El alto"),
    modelo: modelo(d.modelo),
    continuidad: { politicaSemilla: typeof c.politicaSemilla === "string" ? c.politicaSemilla : "derivada", maxFotogramasReferencia: typeof c.maxFotogramasReferencia === "number" ? c.maxFotogramasReferencia : 4 },
    fragmentos,
  };
}

export type RegistroProgreso = { paramsHash: string; archivo: string; sha256: string; bytes: number; frames: number; version: number };
export type ProgresoFragmentos = {
  version: 1;
  /** Qué pasó con cada fragmento en la última ejecución (para explicarlo a la persona): generado, reutilizado o regenerado y por qué. */
  ultimaEjecucion: Array<{ id: string; accion: "generado" | "reutilizado" | "regenerado"; motivo: string }>;
  fragmentos: Record<string, RegistroProgreso>;
};
export const PROGRESO_VACIO = (): ProgresoFragmentos => ({ version: 1, ultimaEjecucion: [], fragmentos: {} });

/** Lee `progreso.json` con tolerancia: un archivo ausente o dañado equivale a «nada hecho» (nunca se confía en él sin el sha256 real). */
export function leerProgreso(texto: string | undefined): ProgresoFragmentos {
  if (texto === undefined) return PROGRESO_VACIO();
  try {
    const d = JSON.parse(texto) as unknown;
    if (!esObj(d) || d.version !== 1 || !esObj(d.fragmentos)) return PROGRESO_VACIO();
    const fragmentos: Record<string, RegistroProgreso> = {};
    for (const [id, r] of Object.entries(d.fragmentos)) {
      if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(id) || !esObj(r)) continue;
      if (typeof r.paramsHash !== "string" || typeof r.archivo !== "string" || typeof r.sha256 !== "string" || !SHA.test(r.sha256)) continue;
      try { assertFileName(r.archivo); } catch { continue; }
      fragmentos[id] = { paramsHash: r.paramsHash, archivo: r.archivo, sha256: r.sha256, bytes: Number(r.bytes) || 0, frames: Number(r.frames) || 0, version: Number(r.version) || 1 };
    }
    return { version: 1, ultimaEjecucion: [], fragmentos };
  } catch { return PROGRESO_VACIO(); }
}
