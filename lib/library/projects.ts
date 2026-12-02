import { validateRecordId } from "../api.ts";
import type { Generation, Project } from "../contracts.ts";
import { HttpError } from "../http.ts";
import * as store from "../store/index.ts";

const PROJECTS = "projects";
const NAME_MAX = 120;

function cleanName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > NAME_MAX) throw new HttpError(400, `El nombre debe tener entre 1 y ${NAME_MAX} caracteres.`);
  return value.trim();
}

export const listProjects = () => store.list<Project>(PROJECTS);

export async function getProject(id: string) {
  validateRecordId(id);
  const project = await store.get<Project>(PROJECTS, id);
  if (!project) throw new HttpError(404, "No se encontró ese proyecto.");
  return project;
}

export function createProject(body: Record<string, unknown>) {
  const now = new Date().toISOString();
  return store.insert<Project>(PROJECTS, { name: cleanName(body.name), createdAt: now, updatedAt: now });
}

export async function renameProject(id: string, body: Record<string, unknown>) {
  await getProject(id);
  const updated = await store.update<Project>(PROJECTS, id, { name: cleanName(body.name), updatedAt: new Date().toISOString() });
  if (!updated) throw new HttpError(404, "No se encontró ese proyecto.");
  return updated;
}

// Las generaciones del proyecto no se borran: solo quedan sin proyecto.
export async function deleteProject(id: string) {
  await getProject(id);
  await store.remove(PROJECTS, id);
  await store.mutate<Generation>("generations", (items) => {
    for (const item of items) if (item.projectId === id) item.projectId = null;
  });
}
