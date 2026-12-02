import { validateRecordId } from "../api.ts";
import { assertVisible, ownerIdOf, visibleTo } from "../auth/ownership.ts";
import type { Principal } from "../auth/principal.ts";
import { assertActiveOwner } from "../auth/users.ts";
import type { Generation, Project } from "../contracts.ts";
import { HttpError } from "../http.ts";
import * as store from "../store/index.ts";

export const PROJECTS = "projects";
const NAME_MAX = 120;
const MISSING = "No se encontró ese proyecto.";

function cleanName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > NAME_MAX) throw new HttpError(400, `El nombre debe tener entre 1 y ${NAME_MAX} caracteres.`);
  return value.trim();
}

export const listProjects = async (principal: Principal) => visibleTo(principal, await store.list<Project>(PROJECTS));

/** El proyecto si el principal puede verlo; si no, el mismo 404 que si no existiera. */
export async function getProjectFor(principal: Principal, id: string) {
  validateRecordId(id);
  const project = await store.get<Project>(PROJECTS, id);
  if (!project) throw new HttpError(404, MISSING);
  return assertVisible(principal, project, MISSING);
}

export function createProject(principal: Principal, body: Record<string, unknown>) {
  const now = new Date().toISOString();
  const owner = ownerIdOf(principal);
  return store.insert<Project>(PROJECTS, { name: cleanName(body.name), createdAt: now, updatedAt: now, ...owner }, () => assertActiveOwner(owner.ownerId));
}

export async function renameProject(principal: Principal, id: string, body: Record<string, unknown>) {
  await getProjectFor(principal, id);
  const updated = await store.update<Project>(PROJECTS, id, { name: cleanName(body.name), updatedAt: new Date().toISOString() });
  if (!updated) throw new HttpError(404, MISSING);
  return updated;
}

// Las generaciones del proyecto no se borran: solo quedan sin proyecto.
export async function deleteProject(principal: Principal, id: string) {
  await getProjectFor(principal, id);
  await removeProject(id);
}

/** Sin comprobar el dueño (rutas: deleteProject; servidor: borrar una cuenta). */
export async function removeProject(id: string) {
  await store.remove(PROJECTS, id);
  await store.mutate<Generation>("generations", (items) => {
    for (const item of items) if (item.projectId === id) item.projectId = null;
  });
}
