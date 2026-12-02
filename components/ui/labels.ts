// Textos en español y formatos compartidos por toda la interfaz.

import type {
  Compatibility, DownloadState, EngineState, GenerationStage, InstallState, LicenseInfo, Profile, Region, ToolId,
} from "../../lib/contracts.ts";

export const STAGE_LABEL: Record<GenerationStage, string> = {
  queued: "En espera",
  pending: "Pendiente",
  "preparing-model": "Preparando modelo",
  analyzing: "Analizando archivos",
  "detecting-people": "Detectando personajes",
  generating: "Generando",
  processing: "Procesando resultado",
  completed: "Completado",
  failed: "Error",
  canceled: "Cancelado",
};
export const STAGE_FLOW: GenerationStage[] = ["queued", "pending", "preparing-model", "analyzing", "detecting-people", "generating", "processing", "completed"];
export const TERMINAL_STAGES: GenerationStage[] = ["completed", "failed", "canceled"];
export const isActiveStage = (stage: GenerationStage) => !TERMINAL_STAGES.includes(stage);

export const COMPAT_LABEL: Record<Compatibility, string> = {
  recommended: "Recomendado para tu computadora",
  compatible: "Compatible",
  optimized: "Compatible con optimización",
  "not-recommended": "No recomendado",
  incompatible: "No compatible",
};
export const COMPAT_SHORT: Record<Compatibility, string> = {
  recommended: "Recomendado",
  compatible: "Compatible",
  optimized: "Con optimización",
  "not-recommended": "No recomendado",
  incompatible: "No compatible",
};
export const COMPAT_TONE: Record<Compatibility, "ok" | "info" | "warn" | "danger"> = {
  recommended: "ok", compatible: "info", optimized: "info", "not-recommended": "warn", incompatible: "danger",
};
export const COMPAT_ORDER: Compatibility[] = ["recommended", "compatible", "optimized", "not-recommended", "incompatible"];

export const INSTALL_LABEL: Record<InstallState, string> = {
  "not-installed": "Sin instalar",
  downloading: "Descargando",
  paused: "En pausa",
  verifying: "Comprobando archivos",
  installed: "Instalado",
  damaged: "Archivos dañados",
  "blocked-license": "Bloqueado por licencia",
};
export const DOWNLOAD_LABEL: Record<DownloadState, string> = {
  queued: "En espera", downloading: "Descargando", paused: "En pausa", verifying: "Comprobando",
  done: "Completada", failed: "Fallida", canceled: "Cancelada",
};

export const PROFILE_LABEL: Record<Profile, string> = { auto: "Automático", fast: "Rápido", balanced: "Equilibrado", quality: "Máxima calidad" };
export const PROFILE_HINT: Record<Profile, string> = {
  auto: "Nexusjutsu elige el mejor modelo instalado para tu equipo.",
  fast: "Prioriza la velocidad para probar ideas.",
  balanced: "Buen equilibrio entre tiempo y calidad.",
  quality: "El mejor resultado posible, aunque tarde más.",
};

export const REGION_LABEL: Record<Region, string> = {
  US: "Estados Unidos", EU: "Unión Europea", UK: "Reino Unido", KR: "Corea del Sur", OTHER: "Otro país o región",
};

export const ENGINE_LABEL: Record<EngineState, string> = {
  "not-installed": "Motor sin instalar",
  installing: "Instalando motor",
  stopped: "Motor detenido",
  starting: "Iniciando motor",
  ready: "Motor listo",
  error: "Error del motor",
  external: "Motor externo conectado",
};
export const ENGINE_TONE: Record<EngineState, "ok" | "info" | "warn" | "danger" | "muted"> = {
  "not-installed": "muted", installing: "info", stopped: "muted", starting: "info", ready: "ok", error: "danger", external: "ok",
};

export const TOOL_NAME: Record<ToolId, string> = {
  "text-to-image": "Texto a imagen",
  "image-to-image": "Imagen a imagen",
  "image-edit": "Editar con instrucciones",
  "image-person-swap": "Cambiar persona en una foto",
  "image-outfit": "Cambiar ropa",
  "image-background": "Cambiar fondo",
  "image-object-remove": "Quitar objetos",
  "image-upscale": "Mejorar resolución",
  "image-face-restore": "Restaurar rostros",
  "text-to-video": "Texto a vídeo",
  "image-to-video": "Imagen a vídeo",
  "video-to-video": "Transformar vídeo",
  "motion-transfer": "Transferir movimiento",
  "character-swap": "Sustituir un personaje",
  "multi-character-swap": "Sustituir varios personajes",
  "video-object": "Sustituir objetos",
  "video-background": "Cambiar escenario",
  "video-extend": "Alargar vídeo",
  "video-upscale": "Mejorar resolución",
  "video-face-fix": "Corregir rostros",
  "video-interpolate": "Suavizar movimiento",
  "video-audio": "Añadir sonido",
  "music-to-dance": "Baile desde música",
};

/** Nombre en español de una herramienta, incluidas las heredadas (simple, advanced, object...). */
export function toolName(tool: string): string {
  if (tool in TOOL_NAME) return TOOL_NAME[tool as ToolId];
  const legacy: Record<string, string> = {
    simple: "Sustitución simple", advanced: "Sustitución avanzada", montage: "Montaje", object: "Sustitución de objetos",
    picture: "Desde una imagen", face: "Corregir rostros", color: "Ajuste de color",
  };
  return legacy[tool] ?? "Herramienta";
}

export function licenseUse(license: LicenseInfo): string {
  const commercial = license.commercialUse === "yes" ? "uso comercial permitido"
    : license.commercialUse === "conditional" ? "uso comercial con condiciones" : "sin uso comercial";
  return `${license.personalUse ? "Uso personal permitido" : "Sin uso personal"} · ${commercial}`;
}

const nf1 = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
const nf0 = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 0 });

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes)) return "—";
  if (bytes < 1024) return `${nf0.format(bytes)} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) { value /= 1024; i++; }
  return `${value >= 100 ? nf0.format(value) : nf1.format(value)} ${units[i]}`;
}
export const formatMB = (mb: number | null | undefined) => (mb == null ? "—" : formatBytes(mb * 1024 * 1024));
export const formatGB = (mb: number | null | undefined) => (mb == null ? "—" : `${nf1.format(mb / 1024)} GB`);

export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${String(m).padStart(2, "0")} min`;
  if (m > 0) return `${m} min ${String(s).padStart(2, "0")} s`;
  return `${s} s`;
}

/** Espera aproximada de la cola (fase 6), redondeada: nunca da una precisión que no tiene. */
export function formatWait(seconds: number): string {
  if (seconds < 60) return "menos de 1 min";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `unos ${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `unas ${h} h ${m} min` : `unas ${h} h`;
}

/** «Turno 2 de 5 · empieza en unos 3 min» para un trabajo en espera (GET /api/queue). */
export function turnText(turn: { position: number | null; total: number | null; etaSeconds: number | null }): string | null {
  if (turn.position === null || turn.total === null) return null;
  const eta = turn.etaSeconds === null ? "" : turn.etaSeconds < 1 ? " · empieza enseguida" : ` · empieza en ${formatWait(turn.etaSeconds)}`;
  return `Turno ${turn.position} de ${turn.total}${eta}`;
}

const dateFmt = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : dateFmt.format(d);
}

export function percent(value: number, max: number): number {
  if (!max || max <= 0) return 0;
  return Math.max(0, Math.min(100, (value / max) * 100));
}
export const formatPct = (v: number) => `${nf0.format(v)} %`;
