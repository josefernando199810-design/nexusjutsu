// Fase 11 — Genjutsu: exactamente dos herramientas (video-referencia, intercambio-movimiento). Contratos,
// validación anti-mezcla de identidades y planificador PURO (sin modelos).
// Depende al integrarse de: lib/lab/video/fragmentos.ts (segmentos), lib/lab/etapas/manifiesto.ts (intermedios),
// motor ComfyUI (detección de identidades, ejecución) y permisos de personajes guardados.
// Falta verificar: ejecución real (GPU), detección real de identidades, calidad del intercambio.

export const GENJUTSU_TOOLS = ["video-referencia", "intercambio-movimiento"] as const;
export type GenjutsuTool = (typeof GENJUTSU_TOOLS)[number];
export const TEST_CLIP_MAX_SECONDS = 5;
/** Controles técnicos que NO se exponen: los elige el motor. */
export const FORBIDDEN_CONTROLS = ["steps", "pasos", "cfg", "denoise", "sampler", "scheduler", "seed"];

export type Preserve = { ritmo: boolean; gestos: boolean; camara: boolean; audio: boolean };
export type VideoReferenceRequest = {
  tool: "video-referencia";
  videoId: string; duration: number; prompt: string;
  referenceIds?: string[];
  preserve?: Partial<Preserve>;
};
export type BBox = { x: number; y: number; w: number; h: number };
export type Identity = { id: string; thumbnail: string; frame: number; box: BBox };
export type Assignment = { identityId: string; referenceId: string };
export type MotionSwapRequest = {
  tool: "intercambio-movimiento";
  videoId: string; duration: number;
  identities: Identity[];
  assignments: Assignment[];
  /** Referencias que se permite usar para más de una identidad (indicación explícita). */
  allowSharedReferences?: string[];
  preserve?: Partial<Preserve>;
};
export type GenjutsuRequest = VideoReferenceRequest | MotionSwapRequest;

export type GenjutsuStep = { id: string; kind: "prueba" | "completo"; start: number; end: number; label: string };
export type GenjutsuPlan = {
  ok: true; tool: GenjutsuTool; steps: GenjutsuStep[]; constraints: string[];
  replacedIdentities: string[]; keptIdentities: string[]; warnings: string[];
};
export type PlanFailure = { ok: false; errors: string[] };

export function resolvePreserve(tool: GenjutsuTool, p?: Partial<Preserve>): Preserve {
  // Ambas herramientas conservan por defecto ritmo, gestos, cámara y audio (ejemplo del plan: gatos bailando
  // convertidos en ratones medievales conservando ritmo, gestos, cámara y audio). La petición puede desactivar
  // cualquiera; la capacidad real del modelo decide hasta dónde se cumple.
  const def: Preserve = { ritmo: true, gestos: true, camara: true, audio: true };
  void tool;
  return { ...def, ...(p ?? {}) };
}

/** Permiso inyectado por el servidor para usar una referencia (personaje o subida) por id. */
export type GenjutsuAccess = { userId: string; canUseReference: (userId: string, referenceId: string) => boolean };

export function validateGenjutsu(req: GenjutsuRequest, access: GenjutsuAccess): string[] {
  const errors: string[] = [];
  const raw = req as unknown as Record<string, unknown>;
  if (!GENJUTSU_TOOLS.includes(req.tool as GenjutsuTool)) return ["Herramienta Genjutsu no válida; solo hay «video-referencia» e «intercambio-movimiento»."];
  for (const k of FORBIDDEN_CONTROLS)
    if (k in raw) errors.push(`El control técnico «${k}» no se expone: lo elige el motor.`);
  if (!(req.duration > 0)) errors.push("La duración del vídeo no es válida.");
  if (!req.videoId) errors.push("Falta el vídeo de origen.");
  const checkRef = (id: string) => {
    if (!id || !access.canUseReference(access.userId, id)) errors.push(`No tienes autorización para usar la referencia ${id}.`);
  };
  if ("authorized" in raw) errors.push("La petición no puede incluir campos de autorización.");
  if (req.tool === "video-referencia") {
    for (const id of req.referenceIds ?? []) checkRef(id);
    if (!req.prompt?.trim()) errors.push("Escribe cómo quieres reinterpretar el vídeo.");
    if (new Set(req.referenceIds ?? []).size !== (req.referenceIds ?? []).length) errors.push("Hay referencias repetidas.");
  } else {
    const ids = new Set(req.identities.map((i) => i.id));
    if (ids.size !== req.identities.length) errors.push("Hay identidades duplicadas.");
    if (!req.identities.length) errors.push("No se ha detectado ninguna identidad en el vídeo.");
    for (const i of req.identities) {
      const b = i.box;
      if (!(b.w > 0 && b.h > 0 && b.x >= 0 && b.y >= 0 && b.x + b.w <= 1 && b.y + b.h <= 1)) errors.push(`La caja de la identidad ${i.id} no es válida.`);
    }
    const byIdentity = new Map<string, string[]>();
    const byRef = new Map<string, string[]>();
    for (const a of req.assignments) {
      checkRef(a.referenceId);
      if (!ids.has(a.identityId)) { errors.push(`La identidad ${a.identityId} no existe en el vídeo.`); continue; }
      byIdentity.set(a.identityId, [...(byIdentity.get(a.identityId) ?? []), a.referenceId]);
      byRef.set(a.referenceId, [...(byRef.get(a.referenceId) ?? []), a.identityId]);
    }
    for (const [id, refs] of byIdentity)
      if (refs.length > 1) errors.push(`La identidad ${id} tiene ${refs.length} referencias asignadas; solo se permite una (evita mezclar identidades).`);
    const shared = new Set(req.allowSharedReferences ?? []);
    for (const [ref, idents] of byRef)
      if (idents.length > 1 && !shared.has(ref)) errors.push(`La referencia ${ref} está asignada a varias identidades (${idents.join(", ")}); indícalo explícitamente si es intencionado.`);
    if (!req.assignments.length) errors.push("Asigna al menos una referencia a una identidad.");
  }
  return errors;
}

export function planGenjutsu(req: GenjutsuRequest, access: GenjutsuAccess): GenjutsuPlan | PlanFailure {
  const errors = validateGenjutsu(req, access);
  if (errors.length) return { ok: false, errors };
  const p = resolvePreserve(req.tool, req.preserve);
  const constraints: string[] = [];
  if (p.ritmo) constraints.push("Conservar el ritmo y la duración del original.");
  if (p.gestos) constraints.push("Conservar movimientos y gestos.");
  if (p.camara) constraints.push("Conservar la cámara.");
  if (p.audio) constraints.push("Conservar el audio original.");
  constraints.push("Los parámetros técnicos (pasos, CFG, denoise) los elige el motor.");
  const warnings: string[] = [];
  let replaced: string[] = [], kept: string[] = [];
  if (req.tool === "intercambio-movimiento") {
    constraints.push("Conservar escenario.");
    replaced = [...new Set(req.assignments.map((a) => a.identityId))];
    kept = req.identities.map((i) => i.id).filter((i) => !replaced.includes(i));
    if (kept.length) constraints.push(`Identidades sin referencia, se conservan: ${kept.join(", ")}.`);
  }
  const testEnd = Math.min(TEST_CLIP_MAX_SECONDS, req.duration);
  const steps: GenjutsuStep[] = [{ id: "prueba", kind: "prueba", start: 0, end: testEnd, label: `Clip de prueba (0–${testEnd} s)` }];
  if (req.duration > testEnd) steps.push({ id: "completo", kind: "completo", start: 0, end: req.duration, label: "Vídeo completo (tras aprobar la prueba)" });
  else warnings.push("El vídeo es más corto que el clip de prueba: la prueba equivale al vídeo completo.");
  return { ok: true, tool: req.tool, steps, constraints, replacedIdentities: replaced, keptIdentities: kept, warnings };
}
