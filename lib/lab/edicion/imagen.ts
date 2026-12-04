// Fase 9 — Contrato y planificador PURO de creación/edición de imagen (sin modelos).
// Depende al integrarse de: lib/lab/etapas/manifiesto.ts (guardar el intermedio de cada etapa con hash),
// el motor ComfyUI (lib/engine/) para ejecutar cada etapa y la descarga de modelos entre etapas,
// y lib/lab/biblioteca/seleccion.ts (tipo Style; LoRA por etapa).
// Falta verificar: ejecución real (requiere GPU), nombres reales de capacidades del motor, calidad visual.
import type { Style } from "../biblioteca/seleccion.ts";

export type ImageStyle = Style;
export type Quality = "Normal" | "Medio" | "Ultra";
export type UpscaleTarget = "2K" | "4K" | "8K";
export const UPSCALE_LONG_SIDE: Record<UpscaleTarget, number> = { "2K": 2048, "4K": 3840, "8K": 7680 };
export const MAX_REFERENCES = 10;

export type ReferenceRole = "personaje" | "estilo" | "pose" | "objeto" | "fondo" | "otro";
export type ImageReference = {
  index: number; // 1..n => @1..@n
  source: "subida" | "personaje";
  id: string;
  role: ReferenceRole;
};
/** Permisos inyectados por el servidor (nunca provienen de la petición del cliente). */
export type ImageAccess = {
  userId: string;
  canUseCharacter: (userId: string, characterId: string) => boolean;
  canUseUpload: (userId: string, uploadId: string) => boolean;
};
export type EditRegion = { id: string; label: string; maskId: string };

export type ImageRequest = {
  prompt: string;
  style: ImageStyle;
  quality: Quality;
  references?: ImageReference[];
  ultraDetalle?: boolean;
  ultraHd?: UpscaleTarget;
  width?: number;
  height?: number;
  /** Edición natural: regiones opcionales (máscara). */
  regions?: EditRegion[];
  /** Conservar zonas no solicitadas (máscara inversa protegida). Por defecto true al editar. */
  preserveUnrequested?: boolean;
  /** Si se edita una imagen existente. */
  sourceImageId?: string;
};

export type CapabilityName =
  | "generar" | "editar" | "corregir-manos" | "corregir-rostros" | "corregir-ojos"
  | "corregir-piel" | "corregir-cabello" | "corregir-proporciones" | "detalle" | "ampliar" | "verificar";
export type Capabilities = { available: CapabilityName[] };

export type StageKind = "base" | "correccion" | "detalles" | "ampliacion" | "verificacion";
export type PlannedStage = {
  id: string;
  order: number;
  kind: StageKind;
  label: string;
  status: "disponible" | "no disponible";
  reason?: string;
  capability: CapabilityName[];
  unloadModelsBefore: boolean;
  saveIntermediate: boolean;
  intermediateName: string;
  priority?: "alta" | "normal";
  targets?: string[];
  detailPasses?: number;
  targetLongSide?: number;
  /** Máscara protegida (inversa de las regiones) cuando se conservan zonas. */
  protectedMask?: string;
};
export type RefinementPlan = {
  ok: true;
  stages: PlannedStage[];
  constraints: string[];
  notes: string[];
  resolutionPixels?: number;
  realDetailPasses: number;
};
export type PlanFailure = { ok: false; errors: string[] };

const CORRECTION_CAP: Record<string, CapabilityName> = {
  manos: "corregir-manos", rostros: "corregir-rostros", ojos: "corregir-ojos",
  piel: "corregir-piel", cabello: "corregir-cabello", proporciones: "corregir-proporciones",
};
const ALL_TARGETS = Object.keys(CORRECTION_CAP);

export function validateImageRequest(req: ImageRequest, access: ImageAccess): string[] {
  const errors: string[] = [];
  if (!req.prompt || !req.prompt.trim()) errors.push("Escribe una descripción para la imagen.");
  if (!["Auto", "Live Action", "Anime 2.5D", "Animación 3D"].includes(req.style)) errors.push("Estilo no válido.");
  if (!["Normal", "Medio", "Ultra"].includes(req.quality)) errors.push("Calidad no válida.");
  if ((req.ultraDetalle || req.ultraHd) && req.quality !== "Ultra")
    errors.push("«Ultra Detalle» y «Ultra HD» solo están disponibles con calidad Ultra.");
  if (req.ultraHd && !(req.ultraHd in UPSCALE_LONG_SIDE)) errors.push("Resolución Ultra HD no válida (máximo 8K).");
  const refs = req.references ?? [];
  if (refs.length > MAX_REFERENCES) errors.push(`Máximo ${MAX_REFERENCES} referencias.`);
  refs.forEach((r, i) => {
    if (r.index !== i + 1) errors.push(`Las referencias deben numerarse @1..@${refs.length} en orden (falla @${r.index}).`);
    if ("authorized" in (r as Record<string, unknown>))
      errors.push(`La referencia @${r.index} incluye un campo de autorización no permitido.`);
    if (!r.id) errors.push(`La referencia @${r.index} no tiene origen.`);
    else if (r.source === "personaje") {
      if (!access.canUseCharacter(access.userId, r.id)) errors.push(`No tienes autorización para usar el personaje de @${r.index}.`);
    } else if (r.source === "subida") {
      if (!access.canUseUpload(access.userId, r.id)) errors.push(`No tienes autorización para usar la imagen subida de @${r.index}.`);
    } else errors.push(`La referencia @${r.index} tiene un origen no válido.`);
  });
  const mentioned = [...req.prompt.matchAll(/@(\d+)/g)].map((m) => Number(m[1]));
  for (const n of mentioned) if (n < 1 || n > refs.length) errors.push(`El texto menciona @${n} pero esa referencia no existe.`);
  const regions = req.regions ?? [];
  if (regions.length && !req.sourceImageId) errors.push("Las regiones solo se pueden usar al editar una imagen existente.");
  if (req.preserveUnrequested === true && !regions.length && req.sourceImageId)
    errors.push("Para conservar zonas no solicitadas indica al menos una región a editar.");
  for (const w of [req.width, req.height])
    if (w !== undefined && (!Number.isInteger(w) || w < 64)) errors.push("Dimensiones no válidas.");
  return errors;
}

function stage(base: Omit<PlannedStage, "order" | "status" | "unloadModelsBefore" | "saveIntermediate" | "intermediateName">, caps: Capabilities, order: number, unload: boolean): PlannedStage {
  const missing = base.capability.filter((c) => !caps.available.includes(c));
  return {
    ...base, order,
    status: missing.length ? "no disponible" : "disponible",
    ...(missing.length ? { reason: `Capacidad no disponible en este equipo: ${missing.join(", ")}.` } : {}),
    unloadModelsBefore: unload,
    saveIntermediate: true,
    intermediateName: `${String(order).padStart(2, "0")}-${base.kind}.png`,
  };
}

export function planRefinement(req: ImageRequest, caps: Capabilities, access: ImageAccess): RefinementPlan | PlanFailure {
  const errors = validateImageRequest(req, access);
  if (errors.length) return { ok: false, errors };
  const editing = !!req.sourceImageId;
  const regions = req.regions ?? [];
  const preserve = editing && (req.preserveUnrequested ?? true);
  const highPriority = req.style === "Live Action" || req.style === "Anime 2.5D";
  const stages: PlannedStage[] = [];
  const constraints: string[] = [];
  let n = 0;

  const protectedMask = preserve && regions.length ? `inversa(${regions.map((r) => r.maskId).join("+")})` : undefined;
  if (protectedMask) constraints.push("Conservar zonas no solicitadas: máscara inversa protegida; ninguna etapa puede modificarlas.");
  if (editing && regions.length) constraints.push(`Editar solo las regiones: ${regions.map((r) => r.label).join(", ")}.`);

  stages.push(stage({
    id: "base", kind: "base", label: editing ? "Edición base" : "Imagen base",
    capability: [editing ? "editar" : "generar"],
    ...(protectedMask ? { protectedMask } : {}),
  }, caps, ++n, false));

  if (req.quality !== "Normal") {
    const targets = highPriority ? ALL_TARGETS : ["manos", "rostros"];
    stages.push(stage({
      id: "correccion", kind: "correccion", label: "Corrección localizada",
      capability: targets.map((t) => CORRECTION_CAP[t]), targets,
      priority: highPriority ? "alta" : "normal",
      ...(protectedMask ? { protectedMask } : {}),
    }, caps, ++n, true));
    // Una capacidad concreta ausente no debe anular las demás correcciones: se reparte por objetivo.
    const last = stages[stages.length - 1];
    const okTargets = targets.filter((t) => caps.available.includes(CORRECTION_CAP[t]));
    if (last.status === "no disponible" && okTargets.length) {
      last.status = "disponible";
      last.targets = okTargets;
      const lost = targets.filter((t) => !okTargets.includes(t));
      last.reason = `Correcciones no disponibles (omitidas): ${lost.join(", ")}.`;
    }
  }

  const detailPasses = req.quality === "Normal" ? 0 : (req.quality === "Medio" ? 1 : 2) + (req.ultraDetalle ? 1 : 0);
  if (detailPasses > 0) {
    stages.push(stage({
      id: "detalles", kind: "detalles", label: "Detalles (refinado)", capability: ["detalle"], detailPasses,
      ...(protectedMask ? { protectedMask } : {}),
    }, caps, ++n, true));
  }

  const notes: string[] = [];
  let resolutionPixels: number | undefined;
  if (req.ultraHd) {
    resolutionPixels = UPSCALE_LONG_SIDE[req.ultraHd];
    stages.push(stage({
      id: "ampliacion", kind: "ampliacion", label: `Ampliación a ${req.ultraHd} (resolución)`, capability: ["ampliar"],
      targetLongSide: resolutionPixels,
    }, caps, ++n, true));
    notes.push(`La ampliación a ${req.ultraHd} aumenta la resolución (píxeles) por ampliación; no añade detalle real por sí sola. El detalle real procede de las pasadas de refinado (${detailPasses}).`);
    if (req.ultraHd === "8K" && detailPasses < 3)
      notes.push("8K sin «Ultra Detalle» tendrá más píxeles pero poco detalle nuevo.");
  } else {
    notes.push("Sin ampliación: la resolución es la de generación. El detalle real depende de las pasadas de refinado.");
  }
  if (req.quality !== "Normal") {
    stages.push(stage({ id: "verificacion", kind: "verificacion", label: "Verificación", capability: ["verificar"] }, caps, ++n, true));
  }
  notes.push("Los modelos se descargan de memoria entre etapas y cada etapa guarda su intermedio.");
  return { ok: true, stages, constraints, notes, resolutionPixels, realDetailPasses: detailPasses };
}
