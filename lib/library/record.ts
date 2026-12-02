import { openAsBlob } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { Generation, GenerationFile } from "../contracts.ts";
import type { JobKind, PublicJob } from "../comfy.ts";
import { HttpError, StoredFile } from "../http.ts";
import { submitForm } from "../jobs.ts";
import { createGeneration, generationDir, getGeneration, updateGeneration } from "./generations.ts";
import { contentTypeOf, kindOf } from "./serve.ts";
import { watchGeneration } from "./watcher.ts";

const TITLES: Record<JobKind, string> = {
  simple: "Cambio de personaje", advanced: "Cambio de varios personajes", advanced_maxq: "Cambio de varios personajes (máxima calidad)",
  object: "Edición de objetos", fit: "Encajar objeto", face: "Cara del personaje", color: "Corrección de color", people: "Buscar personas",
  mask: "Máscara de personas", montage: "Montaje de personajes",
};

// Los campos del formulario sin archivos; los que se repiten (role, lora...) quedan como lista.
function paramsOf(form: FormData) {
  const params: Record<string, string | string[]> = {};
  for (const [name, value] of form.entries()) {
    if (typeof value !== "string") continue;
    const previous = params[name];
    params[name] = previous === undefined ? value : Array.isArray(previous) ? [...previous, value] : [previous, value];
  }
  return params;
}

const INPUT_NAME = /^([a-z_]+)-\d+\.[A-Za-z0-9]{1,5}$/;

// Registra el envío en la biblioteca: parámetros, copias de los archivos subidos (para poder repetirlo) y un vigilante.
export async function recordSubmission(kind: JobKind, form: FormData, job: PublicJob, title?: string): Promise<Generation> {
  const params = paramsOf(form);
  const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
  const generation = await createGeneration({
    tool: kind, title: title ?? `${TITLES[kind]} · ${new Date().toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}`,
    prompt: first(params.change_to)?.trim() || first(params.role)?.trim() || null, modelId: first(params.model) ?? null,
    params, jobId: job.id, stage: "pending",
  });
  const folder = join(await generationDir(generation.id), "inputs");
  await mkdir(folder, { recursive: true });
  const inputs: GenerationFile[] = [];
  const counts: Record<string, number> = {};
  for (const [field, value] of form.entries()) {
    if (!(value instanceof StoredFile) || value.size === 0 || !/^[a-z_]+$/.test(field)) continue;
    const extension = value.name.match(/\.[A-Za-z0-9]{1,5}$/)?.[0].toLowerCase() ?? "";
    const name = `${field}-${(counts[field] = (counts[field] ?? 0) + 1)}${extension}`;
    const kindOfFile = kindOf(name);
    if (!kindOfFile) continue;
    await copyFile(value.path, join(folder, name));
    inputs.push({ name, kind: kindOfFile, bytes: value.size });
  }
  const saved = await updateGeneration(generation.id, { inputs });
  watchGeneration(saved.id);
  return saved;
}

// Repite una generación heredada con los mismos parámetros e insumos guardados, por la misma lógica que POST /api/jobs.
export async function retryGeneration(id: string): Promise<Generation> {
  const original = await getGeneration(id);
  if (typeof original.params.mode !== "string") throw new HttpError(409, "Esta generación no se puede repetir: no se guardaron sus parámetros.");
  const form = new FormData();
  for (const [name, value] of Object.entries(original.params)) {
    for (const item of Array.isArray(value) ? value : [value]) form.append(name, String(item));
  }
  const folder = join(await generationDir(id), "inputs");
  for (const file of original.inputs) {
    const field = file.name.match(INPUT_NAME)?.[1];
    if (!field) continue;
    const path = join(folder, file.name);
    form.append(field, new StoredFile(await openAsBlob(path).catch(() => { throw new HttpError(409, "Faltan los archivos originales de esta generación; no se puede repetir."); }), file.name, contentTypeOf(file.name) ?? "", path));
  }
  const { job, kind } = await submitForm(form);
  return recordSubmission(kind, form, job, original.title);
}
