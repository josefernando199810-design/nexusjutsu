// Protocolo de Nexus Worker (Fase 17), versión 1: mensajes entre el equipo principal y los workers.
// Qué hace: tipos versionados (registro, latido, capacidades, asignación, progreso, resultado, cancelación, error),
// capacidades por GPU y un validador estructural mínimo. Solo tipos y funciones puras.
// Al integrarse: la VRAM/GPU real vendría de lib/system/hardware.ts (en el worker); los ids de etapa/trabajo, de lib/queue/.
// Sin verificar: detección real de GPUs, hashes de modelos reales, compatibilidad con ComfyUI.
export const PROTOCOL_VERSION = 1;

/** Cada GPU se describe por separado. La VRAM de GPUs o máquinas distintas NUNCA se suma. */
export type GpuInfo = { index: number; name: string; vramMb: number };
export type ModelInfo = { name: string; sha256: string; bytes?: number };
export type WorkerCapabilities = {
  gpus: GpuInfo[];
  models: ModelInfo[];
  engineVersion: string;
  /** Trabajos en ejecución ahora mismo. */
  activeJobs: number;
  /** Límite de trabajos simultáneos que acepta este worker. */
  maxConcurrentJobs: number;
  /** Si acepta recibir modelos autorizados que no tiene. */
  acceptsModelTransfer: boolean;
};

/** Mayor VRAM de UNA sola GPU (máximo, no suma). 0 si no hay GPU. */
export function largestSingleGpuVramMb(caps: Pick<WorkerCapabilities, "gpus">): number {
  return caps.gpus.reduce((m, g) => Math.max(m, g.vramMb), 0);
}

type Base = { v: typeof PROTOCOL_VERSION };
export type RegisterMessage = Base & { type: "register"; workerId: string; name: string; capabilities: WorkerCapabilities };
export type HeartbeatMessage = Base & { type: "heartbeat"; workerId: string; sentAt: number; activeJobs: number };
export type CapabilitiesMessage = Base & { type: "capabilities"; workerId: string; capabilities: WorkerCapabilities };
export type StageInput = { id: string; sha256: string; bytes: number };
export type AssignMessage = Base & {
  type: "assign"; key: string; attempt: number; jobId: string; stageId: string; ownerId: string;
  stageKind: string; params: Record<string, unknown>; inputs: StageInput[]; models: ModelInfo[]; vramMb: number;
};
export type ProgressMessage = Base & { type: "progress"; key: string; attempt: number; fraction: number; note?: string };
export type ResultMessage = Base & {
  type: "result"; key: string; attempt: number; ok: boolean; outputs: StageInput[]; simulated?: boolean; label?: string;
};
export type CancelMessage = Base & { type: "cancel"; key: string; attempt: number };
export type ErrorMessage = Base & { type: "error"; key?: string; attempt?: number; code: string; message: string };

export type WorkerMessage =
  | RegisterMessage | HeartbeatMessage | CapabilitiesMessage | AssignMessage
  | ProgressMessage | ResultMessage | CancelMessage | ErrorMessage;

const TYPES: readonly string[] = ["register", "heartbeat", "capabilities", "assign", "progress", "result", "cancel", "error"];

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

export const LIMITS = { maxGpus: 16, maxVramMb: 1_048_576, maxModels: 10_000, maxConcurrent: 1_000 } as const;

/** Valida forma y rangos razonables de las capacidades declaradas por un worker (datos no confiables). */
export function validateCapabilities(c: unknown): string | null {
  if (!isObj(c) || !Array.isArray(c.gpus) || !Array.isArray(c.models)) return "Capacidades inválidas.";
  if (c.gpus.length > LIMITS.maxGpus) return "Demasiadas GPU declaradas.";
  for (const g of c.gpus) {
    if (!isObj(g) || typeof g.vramMb !== "number" || !Number.isFinite(g.vramMb) || g.vramMb < 0 || g.vramMb > LIMITS.maxVramMb) return "GPU inválida.";
    if (!Number.isInteger(g.index) || (g.index as number) < 0 || typeof g.name !== "string" || g.name.length > 200) return "GPU inválida.";
  }
  if (c.models.length > LIMITS.maxModels) return "Demasiados modelos declarados.";
  for (const m of c.models) if (!isObj(m) || typeof m.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(m.sha256)) return "Hash de modelo inválido.";
  if (typeof c.engineVersion !== "string" || c.engineVersion.length > 64) return "Versión de motor inválida.";
  const n = (v: unknown, min: number) => typeof v === "number" && Number.isInteger(v) && v >= min && v <= LIMITS.maxConcurrent;
  if (!n(c.activeJobs, 0) || !n(c.maxConcurrentJobs, 1)) return "Carga o límite de trabajos inválido.";
  if (typeof c.acceptsModelTransfer !== "boolean") return "Capacidades inválidas.";
  return null;
}

/** Valida la forma mínima. Devuelve un mensaje de error en español o null si es válido. */
export function validateMessage(x: unknown): string | null {
  if (!isObj(x)) return "El mensaje no es un objeto.";
  if (x.v !== PROTOCOL_VERSION) return `Versión de protocolo no soportada (se esperaba ${PROTOCOL_VERSION}).`;
  if (typeof x.type !== "string" || !TYPES.includes(x.type)) return "Tipo de mensaje desconocido.";
  if (x.type === "assign" || x.type === "progress" || x.type === "result" || x.type === "cancel") {
    if (typeof x.key !== "string" || !x.key) return "Falta la clave de la etapa.";
    if (!Number.isInteger(x.attempt) || (x.attempt as number) < 1) return "Número de intento inválido.";
  }
  if (x.type === "assign" && (typeof x.vramMb !== "number" || x.vramMb < 0)) return "VRAM de etapa inválida.";
  if (x.type === "register" || x.type === "capabilities") {
    const e = validateCapabilities(x.capabilities);
    if (e) return e;
  }
  return null;
}

/** Clave idempotente de una etapa: trabajo + etapa (no incluye el intento). */
export function stageKey(jobId: string, stageId: string): string {
  return `${jobId}::${stageId}`;
}
