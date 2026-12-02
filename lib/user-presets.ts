import { randomUUID } from "node:crypto";
import { TOOL_IDS, type ToolId } from "./contracts.ts";
import { HttpError } from "./http.ts";
import { get, list, mutate, remove, update } from "./store/index.ts";
import { assertActiveOwner, getUser } from "./auth/users.ts";
import type { Principal } from "./auth/principal.ts";

// Configuraciones con nombre por usuario (fase 5, docs/DISENO_MULTIUSUARIO.md). Guardan parámetros técnicos y el
// modelo elegido; nunca archivos de entrada. El prompt solo si quien guarda lo incluye en `params`.

export const PRESETS = "user-presets";
const COLLECTION = PRESETS;
export const MAX_PRESETS_PER_USER = 50;
export const MAX_PARAMS_BYTES = 32 * 1024;
export const MAX_NAME_LENGTH = 60;

export type UserPreset = {
  id: string;
  /** null: pertenece al administrador (equipo local, contraseña o desarrollo) o es una copia recomendada. */
  ownerId: string | null;
  tool: ToolId;
  name: string;
  params: Record<string, unknown>;
  recommended: boolean;
  submittedToAdmin: boolean;
  createdAt: string;
  updatedAt: string;
};
export type PresetView = UserPreset & { mine: boolean; ownerName: string | null };

type Viewer = Pick<Principal, "role" | "userId">;
const isAdmin = (viewer: Viewer) => viewer.role === "admin";
const notFound = () => new HttpError(404, "No se encontró la configuración.");

export function validateTool(raw: unknown): ToolId {
  if (typeof raw !== "string" || !(TOOL_IDS as readonly string[]).includes(raw)) throw new HttpError(400, "La herramienta no es válida.");
  return raw as ToolId;
}

export function validateName(raw: unknown): string {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) throw new HttpError(400, "Escribe un nombre para la configuración.");
  if (name.length > MAX_NAME_LENGTH) throw new HttpError(400, `El nombre no puede pasar de ${MAX_NAME_LENGTH} caracteres.`);
  return name;
}

export function validateParams(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "Los parámetros deben ser un objeto JSON.");
  if (Buffer.byteLength(JSON.stringify(raw)) > MAX_PARAMS_BYTES) throw new HttpError(413, "Los parámetros ocupan demasiado (máximo 32 KB).");
  return raw as Record<string, unknown>;
}

async function toView(preset: UserPreset, viewer: Viewer, names: Map<string, string | null> = new Map()): Promise<PresetView> {
  let ownerName: string | null = null;
  if (preset.ownerId) {
    if (!names.has(preset.ownerId)) names.set(preset.ownerId, (await getUser(preset.ownerId))?.username ?? null);
    ownerName = names.get(preset.ownerId) ?? null;
  }
  const mine = preset.ownerId === viewer.userId;
  // Un invitado no ve de quién es una recomendada ajena (ni el nombre ni el id, que es el nombre de usuario).
  if (!isAdmin(viewer) && !mine) return { ...preset, ownerId: null, mine, ownerName: null };
  return { ...preset, mine, ownerName };
}

/** Invitado: las suyas y las recomendadas. Administrador: todas. */
export async function listPresets(viewer: Viewer, tool?: ToolId): Promise<PresetView[]> {
  const all = await list<UserPreset>(COLLECTION);
  const visible = all.filter((p) => (!tool || p.tool === tool) && (isAdmin(viewer) || p.recommended || p.ownerId === viewer.userId));
  const names = new Map<string, string | null>();
  const views: PresetView[] = [];
  for (const p of visible) views.push(await toView(p, viewer, names));
  return views.sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Un invitado solo alcanza las suyas (las ajenas y las recomendadas ajenas dan 404). El administrador, todas. */
async function editable(viewer: Viewer, id: string): Promise<UserPreset> {
  const preset = await get<UserPreset>(COLLECTION, id);
  if (!preset || (!isAdmin(viewer) && preset.ownerId !== viewer.userId)) throw notFound();
  return preset;
}

export async function createPreset(viewer: Viewer, input: { tool?: unknown; name?: unknown; params?: unknown }): Promise<PresetView> {
  const tool = validateTool(input.tool);
  const name = validateName(input.name);
  const params = validateParams(input.params);
  const ownerId = viewer.userId;
  const now = new Date().toISOString();
  let created!: UserPreset;
  await mutate<UserPreset>(COLLECTION, async (items) => {
    await assertActiveOwner(ownerId);
    // Las copias recomendadas del administrador (ownerId null y recommended) no cuentan contra su límite personal.
    const own = items.filter((p) => p.ownerId === ownerId && !(p.recommended && p.ownerId === null)).length;
    if (own >= MAX_PRESETS_PER_USER) throw new HttpError(409, `Ya tienes ${MAX_PRESETS_PER_USER} configuraciones. Elimina alguna para guardar otra.`);
    created = { id: randomUUID(), ownerId, tool, name, params, recommended: false, submittedToAdmin: false, createdAt: now, updatedAt: now };
    items.push(created);
  });
  return toView(created, viewer);
}

export async function updatePreset(viewer: Viewer, id: string, patch: { name?: unknown; params?: unknown }): Promise<PresetView> {
  const current = await editable(viewer, id);
  if (patch.name === undefined && patch.params === undefined) throw new HttpError(400, "Indica el nombre o los parámetros que quieres cambiar.");
  const changes: Partial<UserPreset> = { updatedAt: new Date().toISOString() };
  if (patch.name !== undefined) changes.name = validateName(patch.name);
  if (patch.params !== undefined) changes.params = validateParams(patch.params);
  const saved = await update<UserPreset>(COLLECTION, current.id, changes);
  if (!saved) throw notFound();
  return toView(saved, viewer);
}

export async function deletePreset(viewer: Viewer, id: string): Promise<void> {
  const current = await editable(viewer, id);
  await remove(COLLECTION, current.id);
}

/**
 * Solo administración. Una configuración ajena (p. ej. de un invitado) se COPIA con ownerId null y queda recomendada;
 * la original sigue siendo de su dueño. Una propia se marca en el sitio. Repetirlo no duplica.
 */
export async function recommendPreset(viewer: Viewer, id: string): Promise<PresetView> {
  const source = await get<UserPreset>(COLLECTION, id);
  if (!source) throw notFound();
  if (source.recommended) return toView(source, viewer);
  if (source.ownerId === viewer.userId) {
    const saved = await update<UserPreset>(COLLECTION, source.id, { recommended: true, updatedAt: new Date().toISOString() });
    return toView(saved ?? source, viewer);
  }
  const now = new Date().toISOString();
  let copy!: UserPreset;
  await mutate<UserPreset>(COLLECTION, (items) => {
    const same = items.find((p) => p.recommended && p.ownerId === null && p.tool === source.tool && p.name === source.name && JSON.stringify(p.params) === JSON.stringify(source.params));
    if (same) { copy = same; return; }
    copy = { id: randomUUID(), ownerId: null, tool: source.tool, name: source.name, params: source.params, recommended: true, submittedToAdmin: false, createdAt: now, updatedAt: now };
    items.push(copy);
  });
  return toView(copy, viewer);
}

/** Solo administración: deja de ser recomendada (una copia sigue existiendo como configuración del administrador). */
export async function unrecommendPreset(viewer: Viewer, id: string): Promise<PresetView> {
  if (!(await get<UserPreset>(COLLECTION, id))) throw notFound();
  const saved = await update<UserPreset>(COLLECTION, id, { recommended: false, updatedAt: new Date().toISOString() });
  if (!saved) throw notFound();
  return toView(saved, viewer);
}

/** El invitado ofrece una de sus configuraciones al administrador. */
export async function submitPreset(viewer: Viewer, id: string): Promise<PresetView> {
  if (isAdmin(viewer)) throw new HttpError(400, "Como administrador puedes marcarla como recomendada directamente.");
  const current = await editable(viewer, id);
  const saved = await update<UserPreset>(COLLECTION, current.id, { submittedToAdmin: true, updatedAt: new Date().toISOString() });
  if (!saved) throw notFound();
  return toView(saved, viewer);
}
