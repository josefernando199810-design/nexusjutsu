// Contrato compartido entre la interfaz, la API interna, el motor y la app de escritorio de Nexusjutsu.
// Cambiar un tipo de aquí es un cambio de contrato: avisa al coordinador (ver docs/arquitectura/CONTRATO.md).

// ---------- Ajustes y región ----------
export const REGIONS = ["US", "EU", "UK", "KR", "OTHER"] as const;
export type Region = (typeof REGIONS)[number];
export const PROFILES = ["auto", "fast", "balanced", "quality"] as const;
export type Profile = (typeof PROFILES)[number];

export type Settings = {
  schema: 1;
  region: Region; // país o zona de uso; decide qué licencias se pueden activar
  onboardingDone: boolean;
  profile: Profile; // perfil de generación por defecto
  dataDir: string; // solo lectura: carpeta de datos de Nexusjutsu (la fija la app de escritorio)
  modelsDir: string; // carpeta de modelos que usa ComfyUI (extra_model_paths)
  outputsDir: string; // carpeta de la biblioteca de generaciones
  translatePrompts: boolean; // traducir internamente las instrucciones cuando el modelo lo necesite
  developerMode: boolean; // muestra el diagnóstico del motor
  hasHfToken: boolean; // solo lectura: hay un token de Hugging Face guardado (el token nunca sale del servidor)
  externalApis: false; // siempre desactivadas por defecto; ninguna API de pago está integrada
  remoteAccess: RemoteAccess; // acceso desde los dispositivos del dueño (Tailscale); cambiarlo exige reiniciar la app
  remoteAccessStatus: RemoteAccessStatus; // solo lectura: puerto real en uso (lo fija la app de escritorio)
  guestLimits: GuestLimits; // límites de los trabajos de invitados (fase 7); la administración no tiene límites
};
export type GuestLimits = {
  maxQueued: number; // trabajos propios en espera o en curso a la vez
  maxDurationSec: number | null; // duración máxima de un vídeo; null = sin límite
  maxLongSidePx: number | null; // lado largo máximo del resultado; null = sin límite
  maxSteps: number | null; // pasos de muestreo máximos (solo modelos cuyos pasos dependen de la petición); null = sin límite
  maxUploadMB: number; // tamaño máximo de una subida (trabajo o fotos de personaje), en MB
  maxStorageGB: number | null; // espacio máximo de la carpeta usuarios/<id> (biblioteca y personajes), en GB; null = sin límite
};
/** Lo que GET /api/settings devuelve a un invitado: sin carpetas, acceso remoto ni token (ver lib/settings.ts, guestView). */
export type GuestSettings = Pick<Settings, "schema" | "region" | "profile" | "translatePrompts" | "externalApis" | "guestLimits">;
export type RemoteAccess = { enabled: boolean; port: number };
export type RemoteAccessStatus = {
  activePort: number | null; // puerto en el que escucha el servidor ahora; null fuera de la app de escritorio
  matches: boolean; // el arranque actual coincide con el ajuste guardado
  restartNeeded: boolean; // hay que reiniciar la app para aplicar el ajuste
  portBusy: boolean; // el puerto configurado estaba ocupado al arrancar y se usa otro
};

// ---------- Hardware y recursos (datos reales; null cuando no se pueden leer) ----------
export type GpuInfo = {
  name: string;
  vendor: "nvidia" | "amd" | "intel" | "other";
  vramTotalMB: number | null;
  driver: string | null;
  cudaVersion: string | null; // CUDA máxima que admite el controlador (nvidia-smi)
  computeCapability: string | null;
};
export type HardwareInfo = {
  detectedAt: string;
  os: { platform: string; release: string; name: string; arch: string };
  cpu: { model: string; cores: number; threads: number };
  ramMB: number;
  gpus: GpuInfo[];
  disks: { path: string; freeMB: number; totalMB: number }[];
  warnings: string[]; // en español
};
export type ResourceUsage = {
  at: string;
  gpu: { utilPct: number | null; vramUsedMB: number | null; vramTotalMB: number | null; tempC: number | null } | null;
  ram: { usedMB: number; totalMB: number };
  disk: { path: string; freeMB: number; totalMB: number } | null;
  engine: EngineStatus;
};

// ---------- Motor (ComfyUI gestionado) ----------
export type EngineState = "not-installed" | "installing" | "stopped" | "starting" | "ready" | "error" | "external";
export type EngineStatus = { state: EngineState; message: string | null; version: string | null; url: string | null };

// ---------- Catálogo de modelos ----------
export type LicenseInfo = {
  name: string; // nombre oficial, p. ej. "Apache-2.0", "MiniMax H3 Community License Agreement"
  url: string; // enlace al texto oficial
  kind: "open" | "community" | "non-commercial" | "proprietary";
  personalUse: boolean;
  commercialUse: "yes" | "conditional" | "no";
  commercialNote: string | null; // en español, p. ej. "Gratis por debajo de 20 M USD de ingresos anuales"
  excludedRegions: Region[]; // regiones donde la licencia NO permite usarlo
  verifiedAt: string; // fecha en que se leyó el texto oficial
};
export type ModelFile = {
  url: string; // descarga directa (https://huggingface.co/.../resolve/<commit>/<ruta>)
  folder: string; // carpeta de ComfyUI: diffusion_models, text_encoders, vae, loras, checkpoints, upscale_models, ...
  filename: string; // nombre final dentro de la carpeta (puede incluir subcarpeta)
  sizeBytes: number;
  sha256: string; // en minúsculas; se verifica tras descargar
};
export type ModelEntry = {
  id: string; // estable, kebab-case
  name: string; // nombre oficial (p. ej. "Wan 2.2 Animate 14B")
  vendor: string;
  family: string;
  description: string; // en español, una frase
  tasks: ToolId[];
  files: ModelFile[]; // todos los archivos necesarios (también codificadores y VAE compartidos)
  vramMinMB: number; // mínimo con optimización (aprox.)
  vramRecMB: number; // recomendado (aprox.)
  ramMinMB: number;
  estimatesSource: string; // de dónde salen las cifras de memoria; "aproximación" si no hay medición
  quality: 1 | 2 | 3 | 4 | 5; // estimación relativa, documentada
  speed: 1 | 2 | 3 | 4 | 5;
  license: LicenseInfo;
  preview: string | null; // ruta pública a una imagen/vídeo demostrativo con licencia de uso clara
  previewCredit: string | null; // origen y licencia del demostrativo; indica si NO lo generó Nexusjutsu
  comfyTemplate: string | null; // plantilla oficial de ComfyUI de la que sale el workflow
  gated: boolean; // repo de Hugging Face de acceso condicionado: hay que aceptar su licencia con una cuenta y usar un token
};
export type Compatibility = "recommended" | "compatible" | "optimized" | "not-recommended" | "incompatible";
export type InstallState = "not-installed" | "downloading" | "paused" | "verifying" | "installed" | "damaged" | "blocked-license";
export type CatalogItem = ModelEntry & {
  compatibility: Compatibility;
  compatibilityReason: string; // en español
  install: { state: InstallState; downloadedBytes: number; totalBytes: number; error: string | null };
  allowedInRegion: boolean;
  needsToken: boolean; // gated y sin token de Hugging Face guardado
};

// ---------- Herramientas ----------
export const TOOL_IDS = [
  "text-to-image", "image-to-image", "image-edit", "image-person-swap", "image-outfit", "image-background", "image-object-remove",
  "image-upscale", "image-face-restore",
  "text-to-video", "image-to-video", "video-to-video", "motion-transfer", "character-swap", "multi-character-swap",
  "video-object", "video-background", "video-extend", "video-upscale", "video-face-fix", "video-interpolate", "video-audio", "music-to-dance",
] as const;
export type ToolId = (typeof TOOL_IDS)[number];
export type ToolAvailability = "available" | "needs-model" | "blocked-region" | "unavailable";
export type ToolInfo = {
  id: ToolId;
  name: string; // en español
  category: "image" | "video";
  description: string;
  availability: ToolAvailability;
  reason: string | null; // por qué no está disponible, en español
  models: string[]; // ids de catálogo que la pueden ejecutar
};

// ---------- Biblioteca ----------
export type GenerationStage =
  | "queued" | "pending" | "preparing-model" | "analyzing" | "detecting-people" | "generating" | "processing" | "completed" | "failed" | "canceled";
export type GenerationFile = { name: string; kind: "image" | "video" | "json"; bytes: number };
export type Generation = {
  id: string;
  createdAt: string;
  updatedAt: string;
  tool: ToolId | string; // las herramientas heredadas usan su tipo de trabajo (simple, advanced, object...)
  title: string;
  prompt: string | null;
  modelId: string | null;
  profile: Profile | null;
  params: Record<string, unknown>; // parámetros enviados (para reutilizar o repetir)
  inputs: GenerationFile[]; // copias locales de las referencias
  outputs: GenerationFile[];
  jobId: string | null; // id del trabajo en ComfyUI
  stage: GenerationStage;
  progress: { value: number; max: number } | null; // solo si el motor informa un valor real
  startedAt: string | null;
  finishedAt: string | null;
  error: string | null;
  favorite: boolean;
  projectId: string | null;
  characterIds: string[];
  ownerId?: string; // userId del dueño (fase 4); sin él, solo lo ve la administración
  queuedAt?: string | null; // cuándo entró en la cola por turnos (fase 6, solo herramientas nuevas)
  priority?: number | null; // adelantado por la administración: más alto, antes (fase 6)
};
/** Elemento de GET /api/queue: en espera lleva su turno real en la cola global (sin revelar trabajos ajenos). */
export type QueueEntry = Generation & {
  position: number | null; // 1 = el siguiente en empezar; null si no está en espera
  total: number | null; // trabajos en espera en toda la cola (de todos los dueños)
  etaSeconds: number | null; // espera aproximada hasta que empiece; null si no hay datos
  ownerName: string | null; // solo para la administración: dueño del trabajo (null = administración / sin dueño)
};
export type Character = {
  id: string;
  name: string;
  description: string;
  photos: { file: string; main: boolean; kind: "face" | "body" | "outfit" }[];
  createdAt: string;
  updatedAt: string;
  ownerId?: string;
};
export type Project = { id: string; name: string; createdAt: string; updatedAt: string; ownerId?: string };

// ---------- Descargas ----------
export type DownloadState = "queued" | "downloading" | "paused" | "verifying" | "done" | "failed" | "canceled";
export type DownloadInfo = { modelId: string; state: DownloadState; downloadedBytes: number; totalBytes: number; bytesPerSec: number | null; error: string | null };

// ---------- Errores de la API ----------
export type ApiError = { error: string }; // mensaje en español, apto para mostrar al usuario
