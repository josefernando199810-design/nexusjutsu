// Fase 11 (prioridad 7) — GENJUTSU CONTROL: contrato del panel de control, máquina de estados del flujo
// (detectar → asignar → probar → aprobar → renderizar) y validación de consentimiento sobre la identidad.
// Depende al integrarse de: genjutsu.ts (validación/plan anti-mezcla), un registro de consentimientos del servidor
// (inyectado: aquí no se inventa ninguno), el detector de identidades del motor y el ejecutor por segmentos.
// Falta verificar: detección REAL de identidades (aquí solo existe un detector SIMULADO para pruebas; sin modelos ni GPU),
// calidad del intercambio, y renderizado real del clip de prueba/completo.
import { validateGenjutsu, planGenjutsu, resolvePreserve, TEST_CLIP_MAX_SECONDS, type MotionSwapRequest, type Identity, type Assignment, type Preserve, type GenjutsuAccess, type GenjutsuPlan } from "./genjutsu.ts";

// --- Consentimiento ---
export type ConsentRecord = { identityId: string; referenceId: string; grantedBy: string; at: string; statement: string };
/** Registro inyectado por el servidor: devuelve el consentimiento vigente o undefined. No se inventa nunca. */
export type ConsentRegistry = { find: (userId: string, identityId: string, referenceId: string) => ConsentRecord | undefined };
export function validateConsent(assignments: Assignment[], userId: string, registry: ConsentRegistry): string[] {
  const errors: string[] = [];
  for (const a of assignments) {
    const c = registry.find(userId, a.identityId, a.referenceId);
    if (!c) errors.push(`Falta el consentimiento registrado para usar la referencia ${a.referenceId} sobre la identidad ${a.identityId}.`);
    else if (!c.grantedBy?.trim() || !c.statement?.trim() || Number.isNaN(Date.parse(c.at)) || c.identityId !== a.identityId || c.referenceId !== a.referenceId)
      errors.push(`El consentimiento de la identidad ${a.identityId} está incompleto o no corresponde a esta asignación.`);
  }
  return errors;
}

// --- Contrato del panel ---
export type IdentityControl = { identityId: string; number: number; referenceId?: string; intensity: number };
export type ControlPanel = {
  videoId: string; duration: number;
  identities: (Identity & { number: number })[];
  controls: IdentityControl[];
  /** Bloqueo anti-mezcla: una referencia solo para una identidad, salvo `allowShared` explícito. */
  antiMixLock: boolean;
  allowShared: string[];
  preserve: Preserve & { labios: boolean };
  testClip: { start: number; end: number };
};
export const DEFAULT_INTENSITY = 0.8;
export function buildPanel(videoId: string, duration: number, identities: Identity[], preserve?: Partial<Preserve & { labios: boolean }>): ControlPanel {
  const numbered = identities.map((i, k) => ({ ...i, number: k + 1 }));
  const p = resolvePreserve("intercambio-movimiento", preserve);
  return {
    videoId, duration, identities: numbered,
    controls: numbered.map((i) => ({ identityId: i.id, number: i.number, intensity: DEFAULT_INTENSITY })),
    antiMixLock: true, allowShared: [],
    preserve: { ...p, labios: preserve?.labios ?? true },
    testClip: { start: 0, end: Math.min(TEST_CLIP_MAX_SECONDS, duration) },
  };
}
export function assignReference(panel: ControlPanel, identityId: string, referenceId: string | undefined): ControlPanel {
  if (!panel.controls.some((c) => c.identityId === identityId)) throw new Error(`La identidad ${identityId} no existe en el panel.`);
  return { ...panel, controls: panel.controls.map((c) => (c.identityId === identityId ? { ...c, referenceId } : c)) };
}
export function setIntensity(panel: ControlPanel, identityId: string, intensity: number): ControlPanel {
  if (!(intensity >= 0 && intensity <= 1)) throw new Error("La intensidad debe estar entre 0 y 1.");
  if (!panel.controls.some((c) => c.identityId === identityId)) throw new Error(`La identidad ${identityId} no existe en el panel.`);
  return { ...panel, controls: panel.controls.map((c) => (c.identityId === identityId ? { ...c, intensity } : c)) };
}
export function allowSharedReference(panel: ControlPanel, referenceId: string): ControlPanel {
  return { ...panel, allowShared: [...new Set([...panel.allowShared, referenceId])] };
}
/** Convierte el panel en la petición validada por genjutsu.ts. */
export function panelToRequest(panel: ControlPanel, permitirDesbloqueo = false): MotionSwapRequest {
  const { labios: _l, ...preserve } = panel.preserve; void _l;
  return {
    tool: "intercambio-movimiento", videoId: panel.videoId, duration: panel.duration,
    identities: panel.identities.map(({ number: _n, ...i }) => { void _n; return i; }),
    assignments: panel.controls.filter((c) => c.referenceId).map((c) => ({ identityId: c.identityId, referenceId: c.referenceId as string })),
    ...(panel.antiMixLock || !permitirDesbloqueo ? { allowSharedReferences: panel.allowShared } : { allowSharedReferences: panel.controls.map((c) => c.referenceId).filter((x): x is string => !!x) }),
    preserve,
  };
}

// --- Máquina de estados ---
export type FlowState = "detectar" | "asignar" | "probar" | "aprobar" | "renderizar" | "completado" | "cancelado";
export const TRANSITIONS: Record<FlowState, FlowState[]> = {
  detectar: ["asignar", "cancelado"],
  asignar: ["probar", "detectar", "cancelado"],
  probar: ["aprobar", "asignar", "cancelado"],
  aprobar: ["renderizar", "asignar", "cancelado"],
  renderizar: ["completado", "cancelado"],
  completado: [],
  cancelado: [],
};
export type Approval = { by: string; at: string; testClipId: string };
export type FlowSession = {
  state: FlowState; panel: ControlPanel; userId: string;
  testClipId?: string; approval?: Approval; plan?: GenjutsuPlan;
  history: { from: FlowState; to: FlowState }[];
};
/** `allowAntiMixUnlock`: permiso explícito del servidor para que el cliente desactive el anti-mezcla (por defecto no). */
export type FlowDeps = { access: GenjutsuAccess; consent: ConsentRegistry; now: () => string; allowAntiMixUnlock?: boolean };
export type Result<T> = { ok: true; value: T } | { ok: false; errors: string[] };
const fail = (...errors: string[]): { ok: false; errors: string[] } => ({ ok: false, errors });

export function startFlow(userId: string, panel: ControlPanel): FlowSession {
  return { state: "detectar", panel, userId, history: [] };
}
function move(s: FlowSession, to: FlowState, patch: Partial<FlowSession> = {}): Result<FlowSession> {
  if (!TRANSITIONS[s.state].includes(to)) return fail(`Transición no válida: no se puede pasar de «${s.state}» a «${to}».`);
  // Toda entrada en «asignar» invalida prueba, aprobación y plan anteriores.
  if (to === "asignar") patch = { ...patch, testClipId: undefined, approval: undefined, plan: undefined };
  return { ok: true, value: { ...s, ...patch, state: to, history: [...s.history, { from: s.state, to }] } };
}
/** detectar → asignar: exige al menos una identidad detectada. */
export function confirmDetection(s: FlowSession): Result<FlowSession> {
  if (s.state !== "detectar") return fail(`La detección solo se confirma en el estado «detectar» (estado actual: «${s.state}»).`);
  if (!s.panel.identities.length) return fail("No se ha detectado ninguna identidad en el vídeo.");
  return move(s, "asignar");
}
const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Valida la forma del panel recibido del cliente; devuelve un mensaje en español o undefined si es correcto. */
export function validatePanelShape(p: unknown): string | undefined {
  const mal = (campo: string) => `El panel no es válido: el campo «${campo}» falta o tiene un formato incorrecto.`;
  if (!esObj(p)) return "El panel no es válido: debe ser un objeto.";
  if (typeof p.videoId !== "string") return mal("videoId");
  if (typeof p.duration !== "number" || !Number.isFinite(p.duration)) return mal("duration");
  if (!Array.isArray(p.identities) || p.identities.length > 64) return mal("identities");
  for (const i of p.identities) if (!esObj(i) || typeof i.id !== "string" || typeof i.number !== "number") return mal("identities");
  if (!Array.isArray(p.controls) || p.controls.length > 64) return mal("controls");
  for (const c of p.controls) {
    if (!esObj(c) || typeof c.identityId !== "string" || typeof c.number !== "number" || typeof c.intensity !== "number") return mal("controls");
    if (c.referenceId !== undefined && typeof c.referenceId !== "string") return mal("controls");
  }
  if (typeof p.antiMixLock !== "boolean") return mal("antiMixLock");
  if (!Array.isArray(p.allowShared) || p.allowShared.some((x) => typeof x !== "string")) return mal("allowShared");
  if (!esObj(p.preserve)) return mal("preserve");
  if (!esObj(p.testClip) || typeof p.testClip.start !== "number" || typeof p.testClip.end !== "number") return mal("testClip");
  return undefined;
}
/** Cambia el panel solo en «asignar»; cualquier cambio posterior invalida la prueba y la aprobación (se vuelve a asignar). */
export function updatePanel(s: FlowSession, panel: ControlPanel): Result<FlowSession> {
  const forma = validatePanelShape(panel);
  if (forma) return fail(forma);
  if (s.state === "asignar") return { ok: true, value: { ...s, panel } };
  if (s.state === "probar" || s.state === "aprobar") {
    const r = move(s, "asignar", { panel, testClipId: undefined, approval: undefined, plan: undefined });
    return r;
  }
  return fail(`No se puede editar el panel en el estado «${s.state}».`);
}
/** asignar → probar: valida anti-mezcla, autorización de referencias y consentimiento. */
export function requestTest(s: FlowSession, deps: FlowDeps): Result<FlowSession> {
  if (s.state !== "asignar") return move(s, "probar");
  const forma = validatePanelShape(s.panel);
  if (forma) return fail(forma);
  const req = panelToRequest(s.panel, deps.allowAntiMixUnlock === true);
  const errors = [...validateGenjutsu(req, deps.access), ...validateConsent(req.assignments, s.userId, deps.consent)];
  if (errors.length) return fail(...errors);
  const plan = planGenjutsu(req, deps.access);
  if (!plan.ok) return fail(...plan.errors);
  return move(s, "probar", { plan, testClipId: undefined, approval: undefined });
}
/** Registra el clip de prueba generado (id) sin cambiar de estado: sigue en «probar» hasta aprobar. */
export function registerTestClip(s: FlowSession, testClipId: string): Result<FlowSession> {
  if (s.state !== "probar") return fail(`No se puede registrar un clip de prueba en el estado «${s.state}».`);
  if (!testClipId.trim()) return fail("Falta el identificador del clip de prueba.");
  return { ok: true, value: { ...s, testClipId } };
}
/** probar → aprobar: aprobación explícita del usuario sobre un clip de prueba existente. */
export function approveTest(s: FlowSession, approvedClipId: string, deps: FlowDeps): Result<FlowSession> {
  if (s.state !== "probar") return move(s, "aprobar");
  if (!s.testClipId) return fail("Primero hay que generar el clip de prueba.");
  if (approvedClipId !== s.testClipId) return fail("La aprobación no corresponde al clip de prueba vigente.");
  return move(s, "aprobar", { approval: { by: s.userId, at: deps.now(), testClipId: approvedClipId } });
}
/** aprobar → renderizar: el render completo exige aprobación vigente y revalida consentimiento. */
export function startRender(s: FlowSession, deps: FlowDeps): Result<FlowSession> {
  if (s.state !== "aprobar") return move(s, "renderizar");
  if (!s.approval || s.approval.testClipId !== s.testClipId) return fail("El render completo requiere la aprobación explícita del clip de prueba.");
  const errors = validateConsent(panelToRequest(s.panel, deps.allowAntiMixUnlock === true).assignments, s.userId, deps.consent);
  if (errors.length) return fail(...errors);
  return move(s, "renderizar");
}
export function completeRender(s: FlowSession): Result<FlowSession> { return move(s, "completado"); }
export function cancelFlow(s: FlowSession): Result<FlowSession> { return move(s, "cancelado"); }

// --- Detector SIMULADO (solo pruebas/UI sin modelos) ---
/** SIMULADO: reparte N identidades en columnas iguales. No detecta nada real; sustituir por el detector del motor. */
export function simulateDetection(count: number, frame = 0): Identity[] {
  if (!Number.isInteger(count) || count < 0 || count > 8) throw new Error("El número de identidades simuladas debe estar entre 0 y 8.");
  return Array.from({ length: count }, (_, i) => ({ id: `id${i + 1}`, thumbnail: `simulada-${i + 1}.png`, frame, box: { x: i / count + 0.01, y: 0.1, w: 1 / count - 0.02, h: 0.8 } }));
}
