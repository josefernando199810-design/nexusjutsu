import { mkdir, rm } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { validateRecordId } from "../api.ts";
import type { Generation, GenerationFile, GenerationStage } from "../contracts.ts";
import { HttpError } from "../http.ts";
import { getSettings } from "../settings.ts";
import * as store from "../store/index.ts";
import { getProject } from "./projects.ts";

export const GENERATIONS = "generations";
export const STAGES: readonly GenerationStage[] = ["pending", "preparing-model", "analyzing", "detecting-people", "generating", "processing", "completed", "failed", "canceled"];
export const FINISHED: readonly GenerationStage[] = ["completed", "failed", "canceled"];
export const isFinished = (generation: Pick<Generation, "stage">) => FINISHED.includes(generation.stage);

// La biblioteca vive en la carpeta de salidas de los ajustes (por defecto <dataDir>/library).
export async function libraryDir() {
  return (await getSettings()).outputsDir;
}

export async function generationDir(id: string) {
  validateRecordId(id);
  return join(await libraryDir(), id);
}

export type NewGeneration = Partial<Omit<Generation, "id" | "createdAt" | "updatedAt">> & { tool: string; title: string };

export async function createGeneration(init: NewGeneration): Promise<Generation> {
  const now = new Date().toISOString();
  const generation = await store.insert<Generation>(GENERATIONS, {
    createdAt: now, updatedAt: now, prompt: null, modelId: null, profile: null, params: {}, inputs: [], outputs: [], jobId: null,
    stage: "completed", progress: null, startedAt: null, finishedAt: null, error: null, favorite: false, projectId: null, characterIds: [],
    ...init,
  });
  await mkdir(await generationDir(generation.id), { recursive: true });
  return generation;
}

export async function getGeneration(id: string): Promise<Generation> {
  validateRecordId(id);
  const generation = await store.get<Generation>(GENERATIONS, id);
  if (!generation) throw new HttpError(404, "No se encontró esa generación.");
  return generation;
}

export async function updateGeneration(id: string, patch: Partial<Omit<Generation, "id">>): Promise<Generation> {
  const updated = await store.update<Generation>(GENERATIONS, id, { ...patch, updatedAt: new Date().toISOString() });
  if (!updated) throw new HttpError(404, "No se encontró esa generación.");
  return updated;
}

export async function deleteGeneration(id: string) {
  await getGeneration(id);
  await store.remove(GENERATIONS, id);
  await rm(await generationDir(id), { recursive: true, force: true });
}

const TITLE_MAX = 200;

// Solo estos campos se editan a mano; el resto lo escribe el servidor.
export async function patchGeneration(id: string, body: Record<string, unknown>) {
  await getGeneration(id);
  const patch: Partial<Generation> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "title") {
      if (typeof value !== "string" || !value.trim() || value.trim().length > TITLE_MAX) throw new HttpError(400, `El título debe tener entre 1 y ${TITLE_MAX} caracteres.`);
      patch.title = value.trim();
    } else if (key === "favorite") {
      if (typeof value !== "boolean") throw new HttpError(400, "El campo favorite debe ser verdadero o falso.");
      patch.favorite = value;
    } else if (key === "projectId") {
      if (value !== null && typeof value !== "string") throw new HttpError(400, "El proyecto debe ser un id o null.");
      if (typeof value === "string") await getProject(value).catch(() => { throw new HttpError(400, "Ese proyecto no existe."); });
      patch.projectId = value;
    } else {
      throw new HttpError(400, `El campo ${key} no se puede modificar.`);
    }
  }
  return updateGeneration(id, patch);
}

export async function createManual(body: Record<string, unknown>) {
  const text = (key: string, max: number) => {
    const value = body[key];
    if (value === undefined || value === null) return null;
    if (typeof value !== "string" || value.length > max) throw new HttpError(400, `El campo ${key} debe ser texto de hasta ${max} caracteres.`);
    return value;
  };
  if (typeof body.tool !== "string" || !body.tool.trim()) throw new HttpError(400, "Indica la herramienta (tool) de la generación.");
  if (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.length > TITLE_MAX)) throw new HttpError(400, `El título debe tener entre 1 y ${TITLE_MAX} caracteres.`);
  const stage = body.stage ?? "completed";
  if (!STAGES.includes(stage as GenerationStage)) throw new HttpError(400, `La etapa debe ser una de: ${STAGES.join(", ")}.`);
  if (body.params !== undefined && (typeof body.params !== "object" || body.params === null || Array.isArray(body.params))) throw new HttpError(400, "Los parámetros (params) deben ser un objeto.");
  const projectId = body.projectId ?? null;
  if (projectId !== null) {
    if (typeof projectId !== "string") throw new HttpError(400, "El proyecto debe ser un id o null.");
    await getProject(projectId).catch(() => { throw new HttpError(400, "Ese proyecto no existe."); });
  }
  const now = new Date().toISOString();
  return createGeneration({
    tool: body.tool.trim(), title: (body.title as string | undefined)?.trim() || body.tool.trim(), prompt: text("prompt", 20_000), modelId: text("modelId", 200),
    params: (body.params as Record<string, unknown> | undefined) ?? {}, stage: stage as GenerationStage, projectId: projectId as string | null,
    finishedAt: FINISHED.includes(stage as GenerationStage) ? now : null,
  });
}

export type Filters = { tool?: string; model?: string; favorite?: boolean; project?: string; q?: string; kind?: "image" | "video"; status?: GenerationStage[] };

export function parseFilters(params: URLSearchParams): Filters {
  const filters: Filters = {};
  if (params.has("tool")) filters.tool = params.get("tool")!;
  if (params.has("model")) filters.model = params.get("model")!;
  if (params.has("project")) filters.project = params.get("project")!;
  if (params.get("q")?.trim()) filters.q = params.get("q")!.trim().toLowerCase();
  const favorite = params.get("favorite");
  if (favorite !== null) {
    if (favorite !== "true" && favorite !== "false") throw new HttpError(400, "El filtro favorite debe ser true o false.");
    filters.favorite = favorite === "true";
  }
  const kind = params.get("kind");
  if (kind !== null) {
    if (kind !== "image" && kind !== "video") throw new HttpError(400, "El filtro kind debe ser image o video.");
    filters.kind = kind;
  }
  const status = params.get("status");
  if (status !== null) {
    const stages = status.split(",").map((stage) => stage.trim()) as GenerationStage[];
    if (!stages.every((stage) => STAGES.includes(stage))) throw new HttpError(400, `El filtro status debe usar etapas válidas: ${STAGES.join(", ")}.`);
    filters.status = stages;
  }
  return filters;
}

export async function listGenerations(filters: Filters = {}): Promise<Generation[]> {
  return (await store.list<Generation>(GENERATIONS))
    .filter((item) =>
      (filters.tool === undefined || item.tool === filters.tool)
      && (filters.model === undefined || item.modelId === filters.model)
      && (filters.favorite === undefined || item.favorite === filters.favorite)
      && (filters.project === undefined || item.projectId === filters.project)
      && (filters.kind === undefined || item.outputs.some((file) => file.kind === filters.kind))
      && (filters.status === undefined || filters.status.includes(item.stage))
      && (filters.q === undefined || `${item.title}\n${item.prompt ?? ""}`.toLowerCase().includes(filters.q)))
    // Las más recientes primero; con la misma marca de tiempo, la insertada después va antes (sort es estable).
    .reverse()
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// El nombre debe ser exactamente uno de los registrados y quedarse dentro de la carpeta de la generación.
export async function resolveFile(id: string, name: string): Promise<{ path: string; file: GenerationFile } | null> {
  const generation = await getGeneration(id);
  if (!name || name !== basename(name) || /[\\/]/.test(name) || name === "." || name === "..") return null;
  const root = resolve(await generationDir(id));
  for (const [folder, files] of [["outputs", generation.outputs], ["inputs", generation.inputs]] as const) {
    const file = files.find((candidate) => candidate.name === name);
    if (!file) continue;
    const path = resolve(root, folder, name);
    if (path.startsWith(root + sep)) return { path, file };
  }
  return null;
}

// Las no terminadas primero y, detrás, las 20 últimas terminadas.
export async function queue(): Promise<Generation[]> {
  const all = await listGenerations();
  return [...all.filter((item) => !isFinished(item)), ...all.filter(isFinished).slice(0, 20)];
}
