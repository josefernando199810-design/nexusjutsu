// Fase 10 — Edición de vídeo por regiones numeradas: contratos, validación y planificador PURO.
// Depende al integrarse de: lib/lab/video/fragmentos.ts (ejecución por segmentos), lib/lab/etapas/manifiesto.ts
// (intermedios), motor ComfyUI para máscaras/seguimiento, y el registro de versiones de proyecto de Nexusjutsu.
// Falta verificar: ejecución real (GPU), detección y seguimiento reales, rasterizado de trazos a máscara.

export type RegionType = "persona" | "objeto" | "manos" | "cabello" | "ropa" | "fondo" | "libre";
export const REGION_TYPES: RegionType[] = ["persona", "objeto", "manos", "cabello", "ropa", "fondo", "libre"];
export const MAX_REGIONS = 8;
export const DEFAULT_MARGIN_SECONDS = 0.5;
export const MAX_MARGIN_SECONDS = 30;

export type Point = { x: number; y: number }; // normalizado 0–1
export type Stroke = { mode: "pincel" | "borrador"; size: number; points: Point[] };
export type MaskHistory = { strokes: Stroke[]; undone: Stroke[] };

export type VideoRegion = {
  id: number; // número visible de la región
  type: RegionType;
  mask: MaskHistory;
  prompt: string;
  referenceId?: string;
  start: number; // s
  end: number; // s
};

export type CapabilityName = "deteccion-automatica" | "seguimiento-mascara" | "edicion-region" | "quitar-marca-agua";
export type Capabilities = { available: CapabilityName[] };
export type AuthorizedMaterial = { by: string; at: string; statement: string };

/** Permiso inyectado por el servidor para usar una referencia (personaje o subida) por id. */
export type VideoAccess = { userId: string; canUseReference: (userId: string, referenceId: string) => boolean };

export type VideoEditRequest = {
  videoId: string;
  duration: number;
  regions: VideoRegion[];
  generalPrompt?: string;
  autoDetect?: boolean;
  trackMask?: boolean;
  marginSeconds?: number;
  watermarkRemoval?: { regionId: number; authorizedMaterial?: AuthorizedMaterial };
  parentVersionId?: string;
};

// --- Historial de máscara (inmutable) ---
export function newMask(): MaskHistory { return { strokes: [], undone: [] }; }
export function addStroke(h: MaskHistory, s: Stroke): MaskHistory {
  if (!(s.size > 0 && s.size <= 1)) throw new Error("Tamaño de trazo no válido (0–1).");
  if (!s.points.length || s.points.some((p) => !(p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1)))
    throw new Error("Los puntos del trazo deben estar en coordenadas normalizadas 0–1.");
  return { strokes: [...h.strokes, s], undone: [] };
}
export function undo(h: MaskHistory): MaskHistory {
  if (!h.strokes.length) return h;
  return { strokes: h.strokes.slice(0, -1), undone: [...h.undone, h.strokes[h.strokes.length - 1]] };
}
export function redo(h: MaskHistory): MaskHistory {
  if (!h.undone.length) return h;
  return { strokes: [...h.strokes, h.undone[h.undone.length - 1]], undone: h.undone.slice(0, -1) };
}
/** Una máscara está vacía si no tiene ningún trazo de pincel vigente. */
export function maskIsEmpty(h: MaskHistory): boolean { return !h.strokes.some((s) => s.mode === "pincel"); }

// --- Validación ---
export type Validation = { errors: string[]; warnings: string[] };
export function validateAuthorization(a?: AuthorizedMaterial): string | undefined {
  if (!a || !a.by?.trim() || !a.statement?.trim() || !a.at || Number.isNaN(Date.parse(a.at)))
    return "No se puede quitar una marca de agua sin una declaración registrada de que el material es tuyo o está autorizado.";
  return undefined;
}
export function validateMargin(m: unknown): string | undefined {
  if (typeof m !== "number" || !Number.isFinite(m) || m < 0 || m > MAX_MARGIN_SECONDS)
    return `El margen debe ser un número entre 0 y ${MAX_MARGIN_SECONDS} s.`;
  return undefined;
}
export function validateVideoEdit(req: VideoEditRequest, access: VideoAccess): Validation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!(req.duration > 0)) errors.push("La duración del vídeo no es válida.");
  if (req.marginSeconds !== undefined) { const m = validateMargin(req.marginSeconds); if (m) errors.push(m); }
  if (req.regions.length > MAX_REGIONS) errors.push(`Máximo ${MAX_REGIONS} regiones.`);
  if (!req.regions.length && !req.generalPrompt?.trim() && !req.watermarkRemoval) errors.push("Define al menos una región o un prompt general.");
  const ids = new Set<number>();
  for (const r of req.regions) {
    if (ids.has(r.id)) errors.push(`Región ${r.id} duplicada.`);
    ids.add(r.id);
    if (!REGION_TYPES.includes(r.type)) errors.push(`Región ${r.id}: tipo no válido.`);
    if (r.referenceId !== undefined && !access.canUseReference(access.userId, r.referenceId))
      errors.push(`Región ${r.id}: no tienes autorización para usar la referencia ${r.referenceId}.`);
    if (!r.prompt.trim()) errors.push(`Región ${r.id}: escribe un prompt.`);
    if (maskIsEmpty(r.mask) && !(req.autoDetect && req.generalPrompt?.trim())) errors.push(`Región ${r.id}: dibuja una máscara.`);
    if (!(r.start >= 0 && r.end > r.start && r.end <= req.duration))
      errors.push(`Región ${r.id}: el intervalo [${r.start}, ${r.end}] s debe estar dentro de la duración (${req.duration} s).`);
  }
  for (let i = 0; i < req.regions.length; i++) for (let j = i + 1; j < req.regions.length; j++) {
    const a = req.regions[i], b = req.regions[j];
    if (a.start < b.end && b.start < a.end)
      warnings.push(`Las regiones ${a.id} y ${b.id} coinciden en el tiempo; si se solapan en pantalla el resultado puede mezclarse.`);
  }
  if (req.watermarkRemoval) {
    const m = validateAuthorization(req.watermarkRemoval.authorizedMaterial);
    if (m) errors.push(m);
    if (!ids.has(req.watermarkRemoval.regionId)) errors.push("La marca de agua debe indicarse como una región existente.");
  }
  return { errors, warnings };
}

// --- Planificación ---
export type TimeSegment = { start: number; end: number };
export function mergeIntervals(list: TimeSegment[]): TimeSegment[] {
  const s = [...list].sort((a, b) => a.start - b.start);
  const out: TimeSegment[] = [];
  for (const i of s) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}
export function complement(segs: TimeSegment[], duration: number): TimeSegment[] {
  const out: TimeSegment[] = [];
  let cur = 0;
  for (const s of segs) { if (s.start > cur) out.push({ start: cur, end: s.start }); cur = s.end; }
  if (cur < duration) out.push({ start: cur, end: duration });
  return out;
}
function round(n: number) { return Math.round(n * 1000) / 1000; }
function neededSegments(regions: VideoRegion[], duration: number, margin: number): TimeSegment[] {
  return mergeIntervals(regions.map((r) => ({
    start: round(Math.max(0, r.start - margin)), end: round(Math.min(duration, r.end + margin)),
  })));
}

export type EditVersion = {
  id: string; parentVersionId?: string; videoId: string; duration: number;
  regions: VideoRegion[]; processedSegments: TimeSegment[];
  /** Opciones con las que se creó la versión (para exigir las mismas capacidades al corregir una zona). */
  autoDetect?: boolean; trackMask?: boolean; watermarkRegionId?: number;
};
export type PlannedFeature = { name: string; status: "disponible" | "no disponible"; reason?: string };
export type VideoEditPlan = {
  ok: true;
  warnings: string[];
  segmentsToProcess: TimeSegment[];
  segmentsToCopy: TimeSegment[];
  originalPreserved: true;
  newVersion: EditVersion;
  features: PlannedFeature[];
  regionIds: number[];
};
export type PlanFailure = { ok: false; errors: string[]; warnings: string[] };

function checkSegments(segs: TimeSegment[], duration: number): string | undefined {
  return segs.every((g) => Number.isFinite(g.start) && Number.isFinite(g.end) && g.start >= 0 && g.start < g.end && g.end <= duration)
    ? undefined : "Los segmentos resultantes no son válidos (deben cumplir 0 ≤ inicio < fin ≤ duración).";
}
function buildFeatures(o: { edit: boolean; autoDetect?: boolean; trackMask?: boolean; watermark?: boolean }, caps: Capabilities): PlannedFeature[] {
  const features: PlannedFeature[] = [];
  const feat = (name: string, cap: CapabilityName, why: string) => {
    const has = caps.available.includes(cap);
    features.push({ name, status: has ? "disponible" : "no disponible", ...(has ? {} : { reason: why }) });
  };
  feat("edicion-region", "edicion-region", "El motor no declara edición por región.");
  if (o.autoDetect) feat("deteccion-automatica", "deteccion-automatica", "Detección automática no disponible: dibuja las máscaras a mano.");
  if (o.trackMask) feat("seguimiento-mascara", "seguimiento-mascara", "Seguimiento de máscara no disponible: la máscara se aplica fija.");
  if (o.watermark) feat("quitar-marca-agua", "quitar-marca-agua", "Eliminación de marcas de agua no disponible.");
  return features;
}

export function planVideoEdit(req: VideoEditRequest, caps: Capabilities, newVersionId: string, access: VideoAccess): VideoEditPlan | PlanFailure {
  const v = validateVideoEdit(req, access);
  if (v.errors.length) return { ok: false, ...v };
  const margin = req.marginSeconds ?? DEFAULT_MARGIN_SECONDS;
  const features = buildFeatures({ edit: true, autoDetect: req.autoDetect, trackMask: req.trackMask, watermark: !!req.watermarkRemoval }, caps);
  const segs = neededSegments(req.regions, req.duration, margin);
  const segErr = checkSegments(segs, req.duration);
  if (segErr) return { ok: false, errors: [segErr], warnings: v.warnings };
  return {
    ok: true, warnings: v.warnings, segmentsToProcess: segs, segmentsToCopy: complement(segs, req.duration),
    originalPreserved: true,
    newVersion: {
      id: newVersionId, ...(req.parentVersionId ? { parentVersionId: req.parentVersionId } : {}), videoId: req.videoId, duration: req.duration,
      regions: req.regions, processedSegments: segs,
      ...(req.autoDetect ? { autoDetect: true } : {}), ...(req.trackMask ? { trackMask: true } : {}),
      ...(req.watermarkRemoval ? { watermarkRegionId: req.watermarkRemoval.regionId } : {}),
    },
    features, regionIds: req.regions.map((r) => r.id),
  };
}

/** Corrige una sola zona de una versión existente, sin repetir el resto. */
export function planRegionFix(version: EditVersion, regionId: number, newVersionId: string, caps: Capabilities, access: VideoAccess, marginSeconds = DEFAULT_MARGIN_SECONDS): VideoEditPlan | PlanFailure {
  const region = version.regions.find((r) => r.id === regionId);
  if (!region) return { ok: false, errors: [`La región ${regionId} no existe en esta versión.`], warnings: [] };
  const errors: string[] = [];
  const m = validateMargin(marginSeconds); if (m) errors.push(m);
  if (region.referenceId !== undefined && !access.canUseReference(access.userId, region.referenceId))
    errors.push(`Región ${regionId}: no tienes autorización para usar la referencia ${region.referenceId}.`);
  if (errors.length) return { ok: false, errors, warnings: [] };
  const segs = neededSegments([region], version.duration, marginSeconds);
  const segErr = checkSegments(segs, version.duration);
  if (segErr) return { ok: false, errors: [segErr], warnings: [] };
  const features = buildFeatures({
    edit: true, autoDetect: version.autoDetect, trackMask: version.trackMask, watermark: version.watermarkRegionId === regionId,
  }, caps);
  return {
    ok: true, warnings: [], segmentsToProcess: segs, segmentsToCopy: complement(segs, version.duration),
    originalPreserved: true,
    newVersion: { ...version, id: newVersionId, parentVersionId: version.id, processedSegments: segs },
    features, regionIds: [regionId],
  };
}
