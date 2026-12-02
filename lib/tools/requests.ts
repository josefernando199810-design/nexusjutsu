// Peticiones de la interfaz para las herramientas nuevas: comprobar antes de generar, crear (multipart), repetir
// y detectar personas. Resuelve el modelo (perfil o elección manual), la región, la memoria y la traducción.
import { randomInt } from "node:crypto";
import { copyFile, mkdir, open, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { ownerIdOf } from "../auth/ownership.ts";
import type { Principal } from "../auth/principal.ts";
import { getCharacterFor, photoPath } from "../characters.ts";
import { PROFILES, TOOL_IDS, type Generation, type GenerationFile, type HardwareInfo, type ModelEntry, type Profile, type ToolId } from "../contracts.ts";
import { HttpError, IMAGE_SIGNATURE, MAX_UPLOAD_BYTES, readFormData, StoredFile, VIDEO_SIGNATURE } from "../http.ts";
import { allowedInRegion } from "../licensing.ts";
import { createGeneration, deleteGeneration, generationDir, getGeneration, getGenerationFor, resolveFile, updateGeneration } from "../library/generations.ts";
import { checkFit, classify, pickModel } from "../models/compat.ts";
import { loadCatalog } from "../models/env.ts";
import { installedModelIds } from "../models/state.ts";
import { getSettings } from "../settings.ts";
import { getHardware } from "../system/hardware.ts";
import { TRANSLATORS } from "./aux-graphs.ts";
import { bindingFor, DANCE_AMPLITUDES, DANCE_STYLES, hasBinding, type BindInput, type Plan, type ToolOptions } from "./bindings.ts";
import { probeVideo } from "./media.ts";
import { imageSize } from "./image-size.ts";
import { DETECT_TOOL, detectionSamples, ENGINE_TAG, readDetection, type ToolParams } from "./runner.ts";
import { assertQueueRoom, assertStorageRoom, assertWithinLimits, uploadLimit, withQueueRoom } from "../queue/limits.ts";
import { enqueue } from "../queue/scheduler.ts";
import { FORMATS, QUALITIES, scailSegments, type Format, type Quality, type Size } from "./sizes.ts";

/** Error con datos extra para la interfaz (modelo recomendado, avisos que confirmar). */
export class ToolRequestError extends HttpError {
  extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(status, message);
    this.extra = extra;
  }
}

type Deps = { catalog: () => ModelEntry[]; installed: () => Promise<Set<string>>; hardware: () => Promise<HardwareInfo | null> };
const defaults: Deps = {
  catalog: () => loadCatalog(),
  installed: async () => new Set(await installedModelIds().catch(() => [])),
  hardware: async () => { try { return await getHardware(); } catch { return null; } },
};
let deps: Deps = defaults;
export function setRequestDeps(next: Partial<Deps>) { deps = { ...defaults, ...next }; }

// ---------- validación de parámetros ----------
export type ToolForm = {
  tool: ToolId;
  modelId: string | null;
  profile: Profile;
  prompt: string;
  quality: Quality;
  format: Format;
  durationSeconds: number | null;
  seed: number;
  negativePrompt: string;
  variations: number;
  options: ToolOptions;
  confirmWarnings: boolean;
};

const AUDIO_SIGNATURE = /^(?:ID3|\xff[\xe0-\xff]|RIFF[^]{4}WAVE|[^]{4}ftyp(?:M4A |mp42|isom)|OggS|fLaC)/;
const SLOT = /^[a-z0-9_]{1,32}$/;
const slotKind = (slot: string) => slot === "video" ? "video" : slot === "audio" ? "audio" : "image";

function parseParams(raw: unknown): Record<string, unknown> {
  if (raw === undefined || raw === null || raw === "") return {};
  try {
    const value = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // se informa abajo
  }
  throw new HttpError(400, "Los parámetros (params) deben ser un objeto JSON.");
}

export function parseToolForm(fields: Record<string, unknown>): ToolForm {
  const tool = fields.tool;
  if (typeof tool !== "string" || !(TOOL_IDS as readonly string[]).includes(tool)) throw new HttpError(400, "Indica una herramienta válida.");
  const params = parseParams(fields.params);
  const profile = (typeof fields.profile === "string" && fields.profile ? fields.profile : "auto") as Profile;
  if (!PROFILES.includes(profile)) throw new HttpError(400, `El perfil debe ser uno de: ${PROFILES.join(", ")}.`);
  const prompt = typeof fields.prompt === "string" ? fields.prompt.trim() : "";
  if (prompt.length > 2000) throw new HttpError(400, "Las instrucciones deben tener como máximo 2000 caracteres.");
  const quality = (params.quality ?? "standard") as Quality;
  if (!QUALITIES.includes(quality)) throw new HttpError(400, "Elige una calidad válida: borrador, estándar o alta.");
  const format = (params.format ?? "original") as Format;
  if (!FORMATS.includes(format)) throw new HttpError(400, "Elige un formato válido: 16:9, 9:16, 1:1, 4:5 u original.");
  const duration = params.durationSeconds === undefined || params.durationSeconds === null ? null : Number(params.durationSeconds);
  if (duration !== null && !(Number.isFinite(duration) && duration >= 1 && duration <= 30)) throw new HttpError(400, "La duración debe estar entre 1 y 30 segundos.");
  const seed = params.seed === undefined || params.seed === null || params.seed === "" ? randomInt(0, 2 ** 32) : Number(params.seed);
  if (!Number.isInteger(seed) || seed < 0 || seed > 2 ** 48) throw new HttpError(400, "La semilla debe ser un número entero positivo.");
  const variations = params.variations === undefined ? 1 : Number(params.variations);
  if (!Number.isInteger(variations) || variations < 1 || variations > 4) throw new HttpError(400, "Las variaciones deben ser de 1 a 4.");
  const negative = typeof params.negativePrompt === "string" ? params.negativePrompt.trim().slice(0, 500) : "";
  const rawOptions = (params.options && typeof params.options === "object" ? params.options : {}) as Record<string, unknown>;
  const options: ToolOptions = {};
  if (rawOptions.upscaleFactor !== undefined) {
    if (![2, 4].includes(Number(rawOptions.upscaleFactor))) throw new HttpError(400, "El factor de ampliación debe ser ×2 o ×4.");
    options.upscaleFactor = Number(rawOptions.upscaleFactor) as 2 | 4;
  }
  if (rawOptions.multiplier !== undefined) {
    if (![2, 3, 4].includes(Number(rawOptions.multiplier))) throw new HttpError(400, "El multiplicador de fotogramas debe ser ×2, ×3 o ×4.");
    options.multiplier = Number(rawOptions.multiplier) as 2 | 3 | 4;
  }
  for (const key of ["slowMotion", "keepAudio", "replaceMode"] as const) {
    if (rawOptions[key] !== undefined) {
      if (typeof rawOptions[key] !== "boolean") throw new HttpError(400, `La opción ${key} debe ser verdadero o falso.`);
      options[key] = rawOptions[key] as boolean;
    }
  }
  if (rawOptions.danceStyle !== undefined) {
    const value = Number(rawOptions.danceStyle);
    if (!Number.isInteger(value) || value < 0 || value >= DANCE_STYLES.length) throw new HttpError(400, "Elige un estilo de baile de la lista.");
    options.danceStyle = value;
  }
  if (rawOptions.amplitude !== undefined) {
    const value = Number(rawOptions.amplitude);
    if (!Number.isInteger(value) || value < 0 || value >= DANCE_AMPLITUDES.length) throw new HttpError(400, "Elige una amplitud de movimiento de la lista.");
    options.amplitude = value;
  }
  const modelId = typeof fields.modelId === "string" && fields.modelId.trim() ? fields.modelId.trim() : null;
  return { tool: tool as ToolId, modelId, profile, prompt, quality, format, durationSeconds: duration, seed, negativePrompt: negative, variations, options, confirmWarnings: fields.confirmWarnings === "true" || fields.confirmWarnings === true };
}

// ---------- modelo ----------
export type Resolved = { model: ModelEntry; explanation: string; hardware: HardwareInfo | null };

export async function resolveModel(tool: ToolId, modelId: string | null, profile: Profile): Promise<Resolved> {
  const [settings, installed, hardware] = await Promise.all([getSettings(), deps.installed(), deps.hardware()]);
  const catalog = deps.catalog();
  const connected = catalog.filter((model) => model.tasks.includes(tool) && hasBinding(tool, model.id));
  if (!connected.length) throw new ToolRequestError(409, "Esta herramienta todavía no tiene un flujo de generación conectado en Nexusjutsu.");
  const allowed = connected.filter((model) => allowedInRegion(model.license, settings.region));
  if (modelId) {
    const model = catalog.find((item) => item.id === modelId);
    if (!model || !connected.includes(model)) throw new HttpError(400, "Ese modelo no sirve para esta herramienta.");
    if (!allowed.includes(model)) throw new ToolRequestError(403, `La licencia de ${model.name} no permite usarlo en tu región.`);
    if (!installed.has(model.id)) throw new ToolRequestError(409, `${model.name} no está instalado. Descárgalo desde Modelos de IA.`, { recommendedModelId: model.id });
    return { model, explanation: `Elegido por ti: ${model.name}.`, hardware };
  }
  if (!allowed.length) throw new ToolRequestError(403, "La licencia de los modelos de esta herramienta no permite usarlos en tu región.");
  const usable = allowed.filter((model) => installed.has(model.id));
  const picked = pickModel(tool, profile, hardware, usable);
  const model = picked.id ? usable.find((item) => item.id === picked.id) : null;
  if (!model) {
    const rank = ["recommended", "compatible", "optimized", "not-recommended", "incompatible"];
    const recommended = [...allowed].filter((item) => !installed.has(item.id))
      .sort((a, b) => rank.indexOf(classify(a, hardware).compatibility) - rank.indexOf(classify(b, hardware).compatibility) || b.quality - a.quality)[0] ?? null;
    throw new ToolRequestError(409, picked.explanation, { recommendedModelId: recommended?.id ?? null, recommendedModelName: recommended?.name ?? null });
  }
  return { model, explanation: picked.explanation, hardware };
}

// ---------- comprobación previa ----------
export type MediaHint = { width?: number; height?: number; seconds?: number; frames?: number; fps?: number };
export type CheckResult = {
  modelId: string; modelName: string; explanation: string; warnings: string[]; notes: string[]; plan: Plan;
  translation: { needed: boolean; translator: string | null; note: string | null };
};

function translationPlan(multilingual: boolean, prompt: string, translate: boolean, installed: Set<string>) {
  if (!translate || multilingual || !prompt.trim()) return { needed: false, translator: null, note: null };
  const translator = TRANSLATORS.find((item) => installed.has(item.id))?.id ?? null;
  return {
    needed: true, translator,
    note: translator ? null : "No hay un modelo traductor instalado (recomendado: Qwen3.5 9B). La instrucción se enviará tal cual; este modelo entiende mejor el inglés.",
  };
}

function planOf(form: ToolForm, model: ModelEntry, media: BindInput["media"], image: Size | null): Plan {
  const binding = bindingFor(form.tool, model.id)!;
  return binding.plan({
    generationId: "check", tool: form.tool, prompt: form.prompt, negativePrompt: form.negativePrompt, files: {}, format: form.format, quality: form.quality,
    durationSeconds: form.durationSeconds, seed: form.seed, batch: form.variations, modelFiles: model.files, options: form.options, media, imageSize: image,
  });
}

function fitWarnings(model: ModelEntry, plan: Plan, hardware: HardwareInfo | null, output: "image" | "video"): string[] {
  const size = plan.size ?? { width: 1024, height: 1024 };
  return checkFit(model, { resolution: size, seconds: output === "video" ? plan.seconds ?? 5 : 0 }, hardware);
}

export async function checkTool(fields: Record<string, unknown>, hint: MediaHint = {}): Promise<CheckResult> {
  const form = parseToolForm(fields);
  const { model, explanation, hardware } = await resolveModel(form.tool, form.modelId, form.profile);
  const binding = bindingFor(form.tool, model.id)!;
  const media = hint.width && hint.height && hint.seconds
    ? { width: hint.width, height: hint.height, seconds: hint.seconds, fps: hint.fps ?? 30, frames: hint.frames ?? Math.ceil(hint.seconds * (hint.fps ?? 30)) }
    : null;
  const image = !media && hint.width && hint.height ? { width: hint.width, height: hint.height } : null;
  const plan = planOf(form, model, media, image);
  const output = /video|dance|swap|motion|interpolate/.test(form.tool) && form.tool !== "image-person-swap" ? "video" : "image";
  const [settings, installed] = await Promise.all([getSettings(), deps.installed()]);
  return {
    modelId: model.id, modelName: model.name, explanation, warnings: fitWarnings(model, plan, hardware, output), notes: [], plan,
    translation: translationPlan(binding.multilingual, form.prompt, settings.translatePrompts, installed),
  };
}

// ---------- archivos de entrada ----------
type Collected = { inputs: GenerationFile[]; audio: string[]; slots: Map<string, number> };

async function signatureOk(file: StoredFile, kind: "image" | "video" | "audio") {
  const handle = await open(file.path, "r");
  try {
    const head = Buffer.alloc(12);
    await handle.read(head, 0, 12, 0);
    const text = head.toString("latin1");
    return kind === "image" ? IMAGE_SIGNATURE.test(text) : kind === "video" ? VIDEO_SIGNATURE.test(text) : AUDIO_SIGNATURE.test(text);
  } finally {
    await handle.close();
  }
}

const EXT: Record<string, string> = { image: ".png", video: ".mp4", audio: ".mp3" };
function extensionOf(name: string, kind: string) {
  const ext = extname(name).toLowerCase();
  const allowed = kind === "image" ? [".png", ".jpg", ".jpeg", ".webp"] : kind === "video" ? [".mp4", ".mov", ".webm", ".mkv", ".m4v"] : [".mp3", ".wav", ".m4a", ".ogg", ".flac"];
  return allowed.includes(ext) ? ext : EXT[kind];
}

async function addInput(folder: string, collected: Collected, slot: string, source: string, originalName: string) {
  const kind = slotKind(slot);
  const n = (collected.slots.get(slot) ?? 0) + 1;
  collected.slots.set(slot, n);
  const name = `${slot}-${n}${extensionOf(originalName, kind)}`;
  await copyFile(source, join(folder, name));
  const { size: bytes } = await stat(join(folder, name));
  if (kind === "audio") collected.audio.push(name);
  else collected.inputs.push({ name, kind: kind as "image" | "video", bytes });
}

// Las referencias de la biblioteca y los personajes deben ser del principal (o la administración): lo ajeno no existe.
async function collectInputs(principal: Principal, form: FormData, folder: string, characterSlots: Map<string, string>): Promise<Collected> {
  await mkdir(folder, { recursive: true });
  const collected: Collected = { inputs: [], audio: [], slots: new Map() };
  for (const [field, value] of form.entries()) {
    const match = field.match(/^(input|ref)\.(.+)$/);
    if (!match) continue;
    const slot = match[2];
    if (!SLOT.test(slot)) throw new HttpError(400, `Hueco de archivo no válido: ${slot}.`);
    if (match[1] === "input") {
      if (!(value instanceof StoredFile) || value.size === 0) continue;
      if (!(await signatureOk(value, slotKind(slot)))) {
        throw new HttpError(400, slotKind(slot) === "video" ? "El vídeo debe ser MP4, MOV, MKV o WebM." : slotKind(slot) === "audio" ? "El audio debe ser MP3, WAV o M4A." : "Las imágenes deben ser PNG, JPEG o WebP.");
      }
      await addInput(folder, collected, slot, value.path, value.name);
    } else {
      const [id, name] = String(value).split("/");
      const found = id && name ? await resolveFile(principal, id, name).catch(() => null) : null;
      if (!found) throw new HttpError(400, "No se encontró el archivo de la biblioteca que usas como referencia.");
      await addInput(folder, collected, slot, found.path, found.file.name);
    }
  }
  for (const [slot, characterId] of characterSlots) {
    if (collected.slots.has(slot)) continue;
    const character = await usableCharacter(principal, characterId);
    const photo = character.photos.find((item) => item.main) ?? character.photos[0];
    if (!photo) throw new HttpError(400, `El personaje ${character.name} no tiene fotos.`);
    await addInput(folder, collected, slot, await photoPath(principal, character.id, photo.file), photo.file);
  }
  return collected;
}

const usableCharacter = (principal: Principal, id: string) => getCharacterFor(principal, id).catch(() => { throw new HttpError(400, "Ese personaje ya no existe."); });

// ---------- crear ----------
function parseJsonList(raw: unknown, what: string): unknown[] {
  if (raw === undefined || raw === null || raw === "") return [];
  try {
    const value = JSON.parse(String(raw));
    if (Array.isArray(value)) return value;
  } catch {
    // abajo
  }
  throw new HttpError(400, `${what} debe ser una lista JSON.`);
}

const fieldsOf = (form: FormData) => Object.fromEntries([...form.entries()].filter(([, value]) => typeof value === "string")) as Record<string, string>;

/**
 * Antes de leer (y guardar en disco) el cuerpo de un invitado: hueco en la cola y cuota de almacenamiento, y el tope de
 * subida de invitados (maxUploadMB; readFormData corta por Content-Length o al pasarse mientras lee).
 */
async function readUpload(principal: Principal, request: Request) {
  await assertQueueRoom(principal);
  await assertStorageRoom(principal);
  return readFormData(request, {}, await uploadLimit(principal, MAX_UPLOAD_BYTES));
}

export async function createFromRequest(principal: Principal, request: Request): Promise<Generation> {
  const { form, dispose } = await readUpload(principal, request);
  try {
    return await createFromForm(principal, form);
  } finally {
    await dispose();
  }
}

export async function createFromForm(principal: Principal, form: FormData): Promise<Generation> {
  const fields = fieldsOf(form);
  const parsed = parseToolForm(fields);
  await assertQueueRoom(principal);
  const { model, explanation, hardware } = await resolveModel(parsed.tool, parsed.modelId, parsed.profile);
  const binding = bindingFor(parsed.tool, model.id)!;
  const settings = await getSettings();
  const installed = await deps.installed();

  // Personajes: el primero rellena el hueco de persona (o de personaje en el baile) si no hay foto.
  const characterIds = parseJsonList(fields.characterIds, "characterIds").filter((id): id is string => typeof id === "string");
  const characterSlots = new Map<string, string>();
  const personSlot = binding.requires(parsed.tool).find((slot) => ["person", "character"].includes(slot));
  if (personSlot && characterIds[0]) characterSlots.set(personSlot, characterIds[0]);

  // Personas elegidas en la detección (sustitución y control de movimiento).
  const persons = parseJsonList(fields.persons, "persons").map((item) => {
    const value = item as { index?: unknown; keep?: unknown; characterId?: unknown };
    if (!Number.isInteger(value.index) || (value.index as number) < 0 || (value.index as number) > 63) throw new HttpError(400, "Persona no válida.");
    if (typeof value.characterId === "string") characterSlots.set(`person_${value.index}`, value.characterId);
    return { index: value.index as number, keep: value.keep === true };
  });
  const detectionId = typeof fields.detectionId === "string" && fields.detectionId ? fields.detectionId : null;
  if (persons.length && !bindingFor(parsed.tool, model.id)?.tools.some((tool) => ["character-swap", "multi-character-swap", "motion-transfer"].includes(tool))) {
    throw new HttpError(400, "Esta herramienta no admite elegir personas.");
  }
  if (persons.length && model.id !== "scail-2-int8") throw new HttpError(400, "Elegir personas solo funciona con SCAIL-2 (la plantilla de Wan-Animate-2 no permite elegir a quién seguir).");
  if (persons.length && !detectionId) throw new HttpError(400, "Detecta las personas del vídeo antes de elegir a quién sustituir.");
  const replaced = persons.filter((person) => !person.keep);
  if (persons.length && !replaced.length) throw new HttpError(400, "Elige al menos una persona que sustituir (o desmarca «conservar original»).");
  if (parsed.tool !== "multi-character-swap" && replaced.length > 1) throw new HttpError(400, "Esta herramienta sustituye a una sola persona; usa «Cambiar varios personajes».");
  if (replaced.length > 4) throw new HttpError(400, "Se pueden sustituir como máximo 4 personas.");
  // Todo lo que se cita por id debe ser del principal: personajes, detección y generación de origen.
  for (const id of [...characterIds, ...characterSlots.values()]) await usableCharacter(principal, id);
  if (detectionId) await getGenerationFor(principal, detectionId).catch(() => { throw new HttpError(400, "La detección de personas no está lista. Vuelve a detectar."); });
  if (typeof fields.fromGeneration === "string" && fields.fromGeneration) {
    await getGenerationFor(principal, fields.fromGeneration).catch(() => { throw new HttpError(400, "No se encontró la generación de origen."); });
  }
  const detection = detectionId ? await readDetection(detectionId).catch(() => { throw new HttpError(400, "La detección de personas no está lista. Vuelve a detectar."); }) : null;
  for (const person of replaced) {
    const found = detection?.people.find((item) => item.index === person.index);
    if (!found) throw new HttpError(400, "Esa persona no aparece en la detección.");
    if (!found.firstFrameVisible) throw new HttpError(400, `La persona ${found.label} no aparece en el primer fotograma: SAM 3 necesita verla al principio para seguirla.`);
  }

  await assertStorageRoom(principal);
  // Comprobar el hueco y crear el registro ("pending", que ya cuenta) bajo el cerrojo del dueño: sin carreras.
  const generation = await withQueueRoom(principal, () => createGeneration({ tool: parsed.tool, title: "Preparando…", stage: "pending", prompt: parsed.prompt || null, modelId: model.id, profile: parsed.profile, characterIds, ...ownerIdOf(principal) }));
  return discardOnError(generation.id, async () => {
  const folder = join(await generationDir(generation), "inputs");
  const collected = await collectInputs(principal, form, folder, characterSlots);

  // Huecos obligatorios.
  for (const slot of binding.requires(parsed.tool)) {
    if (slot === "person" && replaced.length) {
      for (const person of replaced) if (!collected.slots.has(`person_${person.index}`)) throw new HttpError(400, `Añade una foto o un personaje para la persona ${(detection?.people.find((item) => item.index === person.index)?.label) ?? person.index + 1}.`);
      continue;
    }
    if (!collected.slots.has(slot)) throw new HttpError(400, `Falta un archivo: ${SLOT_NAMES[slot] ?? slot}.`);
  }

  const video = collected.inputs.find((item) => item.kind === "video");
  const media = video ? await probeVideo(join(folder, video.name)) : null;
  const image = collected.inputs.find((item) => item.kind === "image");
  const inputSize = image ? await imageSize(join(folder, image.name)) : null;
  const plan = planOf({ ...parsed, options: { ...parsed.options, fixedSize: detection?.size ?? null } }, model, media, inputSize);
  await assertWithinLimits(principal, workload(parsed.tool, parsed.options, plan, media ?? inputSize));
  const output = /video|dance|swap|motion|interpolate/.test(parsed.tool) && parsed.tool !== "image-person-swap" ? "video" : "image";
  const warnings = fitWarnings(model, plan, hardware, output);
  if (warnings.length && !parsed.confirmWarnings) {
    throw new ToolRequestError(409, "Revisa los avisos de memoria antes de generar.", { warnings, needsConfirmation: true });
  }

  const translation = translationPlan(binding.multilingual, parsed.prompt, settings.translatePrompts, installed);
  const notes = [explanation, ...(translation.note ? [translation.note] : [])];
  const params: ToolParams = {
    engine: ENGINE_TAG, quality: parsed.quality, format: parsed.format, durationSeconds: parsed.durationSeconds, seed: parsed.seed,
    negativePrompt: parsed.negativePrompt, variations: parsed.variations, options: parsed.options,
    translation: translation.needed ? { original: parsed.prompt, translated: null, translator: translation.translator, note: translation.note } : null,
    persons: persons.length ? persons : null, detectionId, audioInputs: collected.audio, notes,
  };
  const saved = await updateGeneration(generation.id, {
    inputs: collected.inputs, params: { ...params, ...(typeof fields.fromGeneration === "string" && fields.fromGeneration ? { fromGeneration: fields.fromGeneration } : {}) },
    title: `${TITLES[parsed.tool] ?? parsed.tool} · ${new Date().toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short" })}`,
  });
  return enqueue(saved.id);
  });
}

/** Lo que se comprueba contra los límites de invitados: el plan y, si no da el tamaño, la entrada (× ampliación). */
function workload(tool: ToolId, options: ToolOptions, plan: Plan, input: Size | null) {
  return { plan, input: input ? { width: input.width, height: input.height } : null, upscaleFactor: /upscale$/.test(tool) ? options.upscaleFactor ?? 4 : null };
}

/** Si algo falla antes de arrancar, el registro a medio crear no se queda en la biblioteca. */
async function discardOnError<T>(id: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    await deleteGeneration(id).catch(() => {});
    throw error;
  }
}

const SLOT_NAMES: Record<string, string> = { image: "la imagen", video: "el vídeo", person: "la foto de la persona", character: "la foto del personaje", outfit: "la ropa de referencia", audio: "la canción" };
const TITLES: Partial<Record<ToolId, string>> = {
  "text-to-image": "Texto a imagen", "image-to-image": "Imagen a imagen", "image-edit": "Edición de imagen", "image-person-swap": "Cambio de persona",
  "image-outfit": "Cambio de vestuario", "image-background": "Fondo de imagen", "image-object-remove": "Quitar objetos", "image-upscale": "Ampliación",
  "image-face-restore": "Restaurar rostros", "text-to-video": "Texto a vídeo", "image-to-video": "Imagen a vídeo", "motion-transfer": "Control de movimiento",
  "character-swap": "Cambio de personaje", "multi-character-swap": "Cambio de varios personajes", "video-upscale": "Ampliación de vídeo",
  "video-interpolate": "Interpolación", "music-to-dance": "Baile desde música",
};

// ---------- repetir ----------
// La copia es de quien la repite (la ruta ya comprobó que puede ver el original).
export async function retryToolGeneration(principal: Principal, original: Generation): Promise<Generation> {
  const params = original.params as unknown as ToolParams;
  await assertQueueRoom(principal);
  await assertStorageRoom(principal);
  if (original.tool !== DETECT_TOOL) await assertWithinLimits(principal, await retryWorkload(original, params));
  const copy = await withQueueRoom(principal, () => createGeneration({
    tool: original.tool, title: original.title, stage: "pending", prompt: original.prompt, modelId: original.modelId, profile: original.profile,
    characterIds: original.characterIds, projectId: original.projectId, ...ownerIdOf(principal),
    params: { ...original.params, translation: params.translation ? { ...params.translation, translated: params.translation.translated } : null, notes: [] },
  }));
  const from = join(await generationDir(original), "inputs");
  const to = join(await generationDir(copy), "inputs");
  await mkdir(to, { recursive: true });
  try {
    for (const name of [...original.inputs.map((file) => file.name), ...(params.audioInputs ?? [])]) await copyFile(join(from, name), join(to, name));
  } catch {
    throw new HttpError(409, "Faltan los archivos originales de esta generación; no se puede repetir.");
  }
  await updateGeneration(copy.id, { inputs: original.inputs });
  return enqueue(copy.id);
}

/** Recalcula el plan de una generación guardada (para los límites al repetir) con sus archivos originales. */
async function retryWorkload(original: Generation, params: ToolParams) {
  const model = deps.catalog().find((item) => item.id === original.modelId);
  const binding = model ? bindingFor(original.tool as ToolId, model.id) : null;
  if (!model || !binding) throw new HttpError(409, "La herramienta o el modelo de esta generación ya no están disponibles.");
  const folder = join(await generationDir(original), "inputs");
  const video = original.inputs.find((item) => item.kind === "video");
  const image = original.inputs.find((item) => item.kind === "image");
  const media = video ? await probeVideo(join(folder, video.name)).catch(() => null) : null;
  const inputSize = image ? await imageSize(join(folder, image.name)).catch(() => null) : null;
  const detection = params.detectionId ? await readDetection(params.detectionId).catch(() => null) : null;
  const plan = binding.plan({
    generationId: original.id, tool: original.tool as ToolId, prompt: original.prompt ?? "", negativePrompt: params.negativePrompt, files: {}, format: params.format,
    quality: params.quality, durationSeconds: params.durationSeconds, seed: params.seed, batch: params.variations, modelFiles: model.files,
    options: { ...params.options, fixedSize: detection?.size ?? null }, media, imageSize: inputSize,
  });
  return workload(original.tool as ToolId, params.options, plan, media ?? inputSize);
}

// ---------- detectar personas ----------
export async function detectFromRequest(principal: Principal, request: Request): Promise<Generation> {
  const { form, dispose } = await readUpload(principal, request);
  try {
    const fields = fieldsOf(form);
    const parsed = parseToolForm({ ...fields, tool: fields.tool || "character-swap" });
    await assertQueueRoom(principal);
    if (!["character-swap", "multi-character-swap", "motion-transfer"].includes(parsed.tool)) throw new HttpError(400, "Detectar personas solo sirve para sustituir personajes o copiar movimiento.");
    const [settings, installed] = await Promise.all([getSettings(), deps.installed()]);
    const scail = deps.catalog().find((model) => model.id === "scail-2-int8");
    if (!scail || !allowedInRegion(scail.license, settings.region)) throw new ToolRequestError(403, "SCAIL-2 no está permitido en tu región.");
    if (!installed.has(scail.id)) throw new ToolRequestError(409, "Para detectar y elegir personas necesitas SCAIL-2 (incluye SAM 3.1). Descárgalo desde Modelos de IA.", { recommendedModelId: scail.id });
    const generation = await withQueueRoom(principal, () => createGeneration({ tool: DETECT_TOOL, title: "Detectando personas…", stage: "pending", modelId: "sam-3.1", ...ownerIdOf(principal) }));
    return await discardOnError(generation.id, async () => {
    const folder = join(await generationDir(generation), "inputs");
    const collected = await collectInputs(principal, form, folder, new Map());
    const video = collected.inputs.find((item) => item.kind === "video");
    if (!video) throw new HttpError(400, "Añade el vídeo antes de detectar personas.");
    const media = await probeVideo(join(folder, video.name));
    const plan = planOf(parsed, scail, media, null);
    const frames = plan.frames ?? Math.ceil((plan.seconds ?? 5) * 24);
    const samples = detectionSamples(frames, Math.min(8, scailSegments(frames)));
    const params: ToolParams = {
      engine: ENGINE_TAG, quality: parsed.quality, format: parsed.format, durationSeconds: parsed.durationSeconds, seed: 0, negativePrompt: "", variations: 1, options: {},
      translation: null, persons: null, detectionId: null, audioInputs: [], notes: media ? [] : ["No se pudo leer la duración del vídeo; se supuso 24 fps."],
      detection: { size: plan.size!, seconds: parsed.durationSeconds, samples },
    };
    await updateGeneration(generation.id, { inputs: collected.inputs, params });
    return enqueue(generation.id);
    });
  } finally {
    await dispose();
  }
}

export { getGeneration };

/** Como fail() de lib/api.ts, pero con los datos extra de ToolRequestError (modelo recomendado, avisos). */
export function failTool(error: unknown, fallback: string): Response {
  if (error instanceof ToolRequestError) return Response.json({ error: error.message, ...error.extra }, { status: error.status });
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  console.error(error);
  return Response.json({ error: fallback }, { status: 500 });
}
