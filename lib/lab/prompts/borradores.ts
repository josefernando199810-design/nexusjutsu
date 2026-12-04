// Borradores/planes de generación del asistente de prompts (Fase 7).
// Qué hace: modela el borrador (destino, prompt, referencias numeradas con papel, estilo, calidad), valida que el destino
// esté realmente disponible y gestiona el envío: prepareSend() calcula un coste estimado y emite un token de confirmación;
// confirmSend() exige ese token (de un solo uso, ligado al borrador y al usuario, con caducidad) antes de encolar.
// El asistente (modelo) NO tiene acceso a confirmSend: la confirmación procede de la interfaz, tras una acción del usuario.
// Al integrarse: `enqueue` debe llamar a la cola real de lib/queue/ con la propiedad (ownerId) del actor; el coste real
// debe venir del planificador. Sin verificar: el coste es una heurística relativa, no medida; tokens solo en memoria
// (un reinicio los invalida, lo cual es seguro).
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const DESTINOS = ["crear-imagen", "crear-video", "editar-imagen", "editar-video", "genjutsu-control", "motion-historias", "secuencia-cinematografica"] as const;
export type Destino = (typeof DESTINOS)[number];
export const ESTILOS = ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"] as const;
export type Estilo = (typeof ESTILOS)[number];
export const CALIDADES = ["Normal", "Medio", "Ultra"] as const;
export type Calidad = (typeof CALIDADES)[number];

export type Referencia = { numero: number; tipo: "adjunto" | "personaje"; id: string; papel: string };
/** Plan de una secuencia cinematográfica (solo destino «secuencia-cinematografica»): formato de docs/lab/secuencia/CONTRATO_SECUENCIA.md (guía visual compartida + escenas). */
export type PlanSecuenciaBorrador = {
  titulo: string;
  guia: { personajes: string[]; estilo: string; paleta: string[]; iluminacion: string; direccion: string; bloqueos: string[]; semillaBase: number };
  escenas: { orden: number; prompt: string }[];
};
export const MAX_ESCENAS_PLAN = 12;
export const BLOQUEOS_GUIA = ["identidad", "rostro", "proporciones", "vestimenta", "accesorios", "estilo", "paleta", "iluminacion", "sombras", "texturas"] as const;
export type Borrador = { destino: Destino; prompt: string; referencias: Referencia[]; estilo: Estilo; calidad: Calidad; plan?: PlanSecuenciaBorrador };

export type DraftValidation = { ok: boolean; errors: string[]; warnings: string[] };

export function validateDraft(draft: Borrador, availableTools: readonly string[]): DraftValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!(DESTINOS as readonly string[]).includes(draft.destino)) errors.push("Destino desconocido.");
  else if (!availableTools.includes(draft.destino)) errors.push(`El destino «${draft.destino}» no está disponible en este equipo.`);
  if (typeof draft.prompt !== "string" || draft.prompt.trim() === "") errors.push("El prompt está vacío.");
  else if (draft.prompt.length > 8000) errors.push("El prompt es demasiado largo (máximo 8000 caracteres).");
  if (!(ESTILOS as readonly string[]).includes(draft.estilo)) errors.push("Estilo no válido.");
  if (!(CALIDADES as readonly string[]).includes(draft.calidad)) errors.push("Calidad no válida.");
  const refs = Array.isArray(draft.referencias) ? draft.referencias : [];
  refs.forEach((r, i) => {
    if (!r || typeof r !== "object" || Array.isArray(r)) { errors.push(`La referencia en la posición ${i + 1} no es válida.`); return; }
    if (r.numero !== i + 1) errors.push(`Las referencias deben numerarse 1..n sin saltos (la posición ${i + 1} tiene el número ${r.numero}).`);
    if (r.tipo !== "adjunto" && r.tipo !== "personaje") errors.push(`La referencia @${r.numero} tiene un tipo no válido.`);
    if (typeof r.id !== "string" || r.id === "") errors.push(`La referencia @${r.numero} no tiene id.`);
    if (typeof r.papel !== "string" || r.papel.trim() === "") errors.push(`La referencia @${r.numero} necesita un papel (p. ej. «personaje principal»).`);
  });
  const used = new Set([...(draft.prompt ?? "").matchAll(/@(\d+)/g)].map((m) => Number(m[1])));
  for (const n of used) if (n < 1 || n > refs.length) errors.push(`El prompt menciona @${n}, que no existe.`);
  for (const r of refs) if (r && typeof r === "object" && !used.has(r.numero)) warnings.push(`La referencia @${r.numero} no se menciona en el prompt.`);
  if ((draft.destino === "editar-imagen" || draft.destino === "editar-video") && refs.length === 0) errors.push("Editar requiere al menos una referencia (el archivo a editar).");
  if (draft.destino === "secuencia-cinematografica") errors.push(...validarPlanSecuencia(draft.plan));
  else if (draft.plan !== undefined) errors.push("Solo el destino «secuencia-cinematografica» admite un plan de escenas.");
  return { ok: errors.length === 0, errors, warnings };
}

/** Valida el plan de escenas de una secuencia (forma y límites; el contenido de los prompts es texto, nunca se ejecuta). */
export function validarPlanSecuencia(plan: unknown): string[] {
  const e: string[] = [];
  if (!plan || typeof plan !== "object" || Array.isArray(plan)) return ["La secuencia necesita un plan con guía visual y escenas."];
  const p = plan as Partial<PlanSecuenciaBorrador>;
  if (typeof p.titulo !== "string" || !p.titulo.trim() || p.titulo.length > 120) e.push("El título de la secuencia debe tener de 1 a 120 caracteres.");
  const g = p.guia;
  if (!g || typeof g !== "object") e.push("Falta la guía visual compartida.");
  else {
    for (const k of ["estilo", "iluminacion", "direccion"] as const) if (typeof g[k] !== "string" || g[k].length > 600) e.push(`La guía visual: «${k}» debe ser texto de hasta 600 caracteres.`);
    if (!Array.isArray(g.paleta) || g.paleta.length > 12 || !g.paleta.every((c) => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c))) e.push("La paleta debe ser una lista de hasta 12 colores #RRGGBB.");
    if (!Array.isArray(g.personajes) || g.personajes.length > 12 || !g.personajes.every((c) => typeof c === "string" && c.length > 0 && c.length <= 80)) e.push("Los personajes de la guía deben ser hasta 12 identificadores.");
    if (!Array.isArray(g.bloqueos) || !g.bloqueos.every((b) => (BLOQUEOS_GUIA as readonly string[]).includes(b))) e.push(`Los bloqueos de la guía deben ser de: ${BLOQUEOS_GUIA.join(", ")}.`);
    if (!Number.isInteger(g.semillaBase) || g.semillaBase < 0 || g.semillaBase > 2 ** 31) e.push("La semilla base no es válida.");
  }
  if (!Array.isArray(p.escenas) || p.escenas.length < 1 || p.escenas.length > MAX_ESCENAS_PLAN) e.push(`La secuencia necesita de 1 a ${MAX_ESCENAS_PLAN} escenas.`);
  else p.escenas.forEach((x, i) => {
    if (!x || typeof x !== "object" || x.orden !== i + 1) e.push(`Las escenas deben numerarse 1..n sin saltos (la posición ${i + 1}).`);
    else if (typeof x.prompt !== "string" || !x.prompt.trim() || x.prompt.length > 1500) e.push(`La escena ${i + 1} necesita un prompt de 1 a 1500 caracteres.`);
  });
  return e;
}

export type EstimatedCost = { unidades: number; aproximado: true; descripcion: string };

export function estimateCost(draft: Borrador): EstimatedCost {
  const base: Record<Destino, number> = { "crear-imagen": 1, "editar-imagen": 1.5, "crear-video": 8, "editar-video": 10, "genjutsu-control": 12, "motion-historias": 0.5, "secuencia-cinematografica": Math.max(1, draft.plan?.escenas.length ?? 1) };
  const calidad = { Normal: 1, Medio: 1.8, Ultra: 3.5 }[draft.calidad] ?? 1;
  const unidades = Math.round(base[draft.destino] * calidad * (1 + 0.1 * draft.referencias.length) * 10) / 10;
  return { unidades, aproximado: true, descripcion: `Coste relativo estimado: ${unidades} unidades (referencia: 1 = imagen normal). Es una estimación, no una medición.` };
}

const canonical = (d: Borrador) => JSON.stringify({ destino: d.destino, prompt: d.prompt, referencias: d.referencias.map((r) => [r.numero, r.tipo, r.id, r.papel]), estilo: d.estilo, calidad: d.calidad, plan: d.plan ?? null });
export const draftHash = (d: Borrador) => createHash("sha256").update(canonical(d)).digest("hex");

export type SendActor = { id: string };
export type PrepareResult = { requiresConfirmation: true; estimatedCost: EstimatedCost; confirmationToken: string; expiresAt: number };
export type SendGateOptions = {
  availableTools: () => readonly string[];
  /** Obligatorio: ¿puede este usuario usar esa referencia (adjunto/personaje)? Se comprueba al preparar y al confirmar. */
  canUseReference: (actor: SendActor, ref: Referencia) => boolean | Promise<boolean>;
  /** `jobId` vacío y `enlace` = el destino se «abre» (no se encola nada): ver destinos.ts. */
  enqueue: (draft: Borrador, actor: SendActor) => Promise<{ jobId: string; enlace?: string }>;
  now?: () => number;
  ttlMs?: number;
};

export class SendError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SendError";
  }
}

export function createSendGate(options: SendGateOptions) {
  const now = options.now ?? Date.now;
  const ttl = options.ttlMs ?? 5 * 60_000;
  const pending = new Map<string, { hash: string; actorId: string; expiresAt: number }>();
  const digest = (token: string) => createHash("sha256").update(token).digest("hex");

  async function checkReferences(draft: Borrador, actor: SendActor) {
    for (const r of draft.referencias) {
      let ok = false;
      try {
        ok = (await options.canUseReference(actor, r)) === true;
      } catch {
        ok = false;
      }
      if (!ok) throw new SendError(`No tienes acceso a la referencia @${r.numero}.`);
    }
  }

  async function prepareSend(draft: Borrador, actor: SendActor): Promise<PrepareResult> {
    const v = validateDraft(draft, options.availableTools());
    if (!v.ok) throw new SendError(`El borrador no es válido: ${v.errors.join(" ")}`);
    await checkReferences(draft, actor);
    for (const [k, p] of pending) if (p.expiresAt <= now()) pending.delete(k);
    const token = randomBytes(24).toString("hex");
    const expiresAt = now() + ttl;
    pending.set(digest(token), { hash: draftHash(draft), actorId: actor.id, expiresAt });
    return { requiresConfirmation: true, estimatedCost: estimateCost(draft), confirmationToken: token, expiresAt };
  }

  async function confirmSend(draft: Borrador, confirmationToken: string, actor: SendActor): Promise<{ jobId: string; enlace?: string }> {
    const key = typeof confirmationToken === "string" ? digest(confirmationToken) : "";
    const entry = pending.get(key);
    if (!entry) throw new SendError("Falta una confirmación válida del usuario (token desconocido o ya usado).");
    pending.delete(key); // un solo uso: se consume aunque falle la comprobación siguiente
    if (entry.expiresAt <= now()) throw new SendError("La confirmación caducó. Revisa el borrador y confirma de nuevo.");
    const a = Buffer.from(entry.actorId);
    const b = Buffer.from(actor.id);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new SendError("La confirmación pertenece a otro usuario.");
    if (entry.hash !== draftHash(draft)) throw new SendError("El borrador cambió después de la confirmación. Confirma de nuevo.");
    const v = validateDraft(draft, options.availableTools());
    if (!v.ok) throw new SendError(`El borrador ya no es válido: ${v.errors.join(" ")}`);
    await checkReferences(draft, actor);
    return options.enqueue(draft, actor);
  }

  return { prepareSend, confirmSend };
}
