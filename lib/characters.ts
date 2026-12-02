import { randomUUID } from "node:crypto";
import { copyFile, mkdir, open, rm } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { validateRecordId } from "./api.ts";
import type { Character } from "./contracts.ts";
import { HttpError, IMAGE_SIGNATURE, readFormData, StoredFile } from "./http.ts";
import * as store from "./store/index.ts";
import { dataDir } from "./store/index.ts";

const CHARACTERS = "characters";
export const MAX_PHOTOS = 12;
export const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const KINDS = ["face", "body", "outfit"] as const;
type Kind = (typeof KINDS)[number];
const NAME_MAX = 120;
const DESCRIPTION_MAX = 2000;
export const PHOTO_CHECK = { photo: { signature: IMAGE_SIGNATURE, error: "Las fotos deben ser imágenes PNG, JPEG o WebP." } };

export const characterDir = (id: string) => join(dataDir(), CHARACTERS, id);

function cleanName(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.trim().length > NAME_MAX) throw new HttpError(400, `El nombre debe tener entre 1 y ${NAME_MAX} caracteres.`);
  return value.trim();
}

function cleanDescription(value: unknown) {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > DESCRIPTION_MAX) throw new HttpError(400, `La descripción debe ser texto de hasta ${DESCRIPTION_MAX} caracteres.`);
  return value.trim();
}

export const listCharacters = () => store.list<Character>(CHARACTERS);

export async function getCharacter(id: string) {
  validateRecordId(id);
  const character = await store.get<Character>(CHARACTERS, id);
  if (!character) throw new HttpError(404, "No se encontró ese personaje.");
  return character;
}

async function save(id: string, patch: Partial<Omit<Character, "id">>) {
  const updated = await store.update<Character>(CHARACTERS, id, { ...patch, updatedAt: new Date().toISOString() });
  if (!updated) throw new HttpError(404, "No se encontró ese personaje.");
  return updated;
}

export async function createCharacter(name: unknown, description: unknown) {
  const now = new Date().toISOString();
  return store.insert<Character>(CHARACTERS, { name: cleanName(name), description: cleanDescription(description), photos: [], createdAt: now, updatedAt: now });
}

export async function patchCharacter(id: string, body: Record<string, unknown>) {
  const character = await getCharacter(id);
  const patch: Partial<Character> = {};
  for (const [key, value] of Object.entries(body)) {
    if (key === "name") patch.name = cleanName(value);
    else if (key === "description") patch.description = cleanDescription(value);
    else if (key === "mainPhoto") {
      if (typeof value !== "string" || !character.photos.some((photo) => photo.file === value)) throw new HttpError(400, "Esa foto no pertenece al personaje.");
      patch.photos = character.photos.map((photo) => ({ ...photo, main: photo.file === value }));
    } else throw new HttpError(400, `El campo ${key} no se puede modificar.`);
  }
  return save(id, patch);
}

export async function deleteCharacter(id: string) {
  await getCharacter(id);
  await store.remove(CHARACTERS, id);
  await rm(characterDir(id), { recursive: true, force: true });
}

// La extensión sale del contenido (ya comprobado con IMAGE_SIGNATURE), no del nombre que dé el usuario.
async function extensionOf(path: string) {
  const handle = await open(path, "r");
  try {
    const head = Buffer.alloc(12);
    await handle.read(head, 0, 12, 0);
    const text = head.toString("latin1");
    return text.startsWith("\x89PNG") ? ".png" : text.startsWith("RIFF") ? ".webp" : ".jpg";
  } finally {
    await handle.close();
  }
}

// Valida todo antes de escribir nada: una petición rechazada no deja fotos sueltas.
export async function addPhotos(id: string, form: FormData) {
  const character = await getCharacter(id);
  const files = form.getAll("photo").filter((entry): entry is StoredFile => entry instanceof StoredFile && entry.size > 0);
  if (files.length === 0) throw new HttpError(400, "Añade al menos una foto (campo photo).");
  if (character.photos.length + files.length > MAX_PHOTOS) throw new HttpError(400, `Un personaje admite como máximo ${MAX_PHOTOS} fotos.`);
  if (files.some((file) => file.size > MAX_PHOTO_BYTES)) throw new HttpError(413, "Cada foto debe pesar como máximo 25 MB.");
  const kind = String(form.get("kind") ?? "face") as Kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, "El tipo de foto debe ser face, body o outfit.");
  const makeMain = form.get("main") === "true";

  const folder = characterDir(id);
  await mkdir(folder, { recursive: true });
  const added: Character["photos"] = [];
  try {
    for (const file of files) {
      const name = `${randomUUID()}${await extensionOf(file.path)}`;
      await copyFile(file.path, join(folder, name));
      added.push({ file: name, main: false, kind });
    }
  } catch (error) {
    await Promise.all(added.map((photo) => rm(join(folder, photo.file), { force: true })));
    throw error;
  }
  let photos = [...character.photos, ...added];
  // Siempre hay una principal si hay fotos: la nueva solo si se pide o si no había ninguna.
  const main = makeMain ? added[0].file : photos.find((photo) => photo.main)?.file ?? photos[0].file;
  photos = photos.map((photo) => ({ ...photo, main: photo.file === main }));
  return save(id, { photos });
}

export async function removePhoto(id: string, file: string) {
  const character = await getCharacter(id);
  if (!character.photos.some((photo) => photo.file === file)) throw new HttpError(404, "El personaje no tiene esa foto.");
  let photos = character.photos.filter((photo) => photo.file !== file);
  if (photos.length > 0 && !photos.some((photo) => photo.main)) photos = photos.map((photo, index) => ({ ...photo, main: index === 0 }));
  await rm(join(characterDir(id), file), { force: true });
  return save(id, { photos });
}

// Solo las fotos registradas, y siempre dentro de la carpeta del personaje.
export async function photoPath(id: string, file: string) {
  const character = await getCharacter(id);
  if (!character.photos.some((photo) => photo.file === file)) throw new HttpError(404, "El personaje no tiene esa foto.");
  const root = resolve(characterDir(id));
  const path = resolve(root, file);
  if (!path.startsWith(root + sep)) throw new HttpError(404, "El personaje no tiene esa foto.");
  return path;
}

// POST /api/characters acepta JSON o multipart (nombre, descripción y fotos juntos).
export async function createFromRequest(request: Request) {
  if (!request.headers.get("Content-Type")?.startsWith("multipart/form-data")) {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw new HttpError(400, "El cuerpo de la petición no es JSON válido.");
    }
    const data = (body ?? {}) as Record<string, unknown>;
    return createCharacter(data.name, data.description);
  }
  const upload = await readFormData(request, PHOTO_CHECK, MAX_PHOTOS * MAX_PHOTO_BYTES + 1024 * 1024);
  try {
    const name = cleanName(upload.form.get("name"));
    const description = cleanDescription(upload.form.get("description") ?? "");
    const files = upload.form.getAll("photo").filter((entry): entry is StoredFile => entry instanceof StoredFile && entry.size > 0);
    if (files.length > MAX_PHOTOS) throw new HttpError(400, `Un personaje admite como máximo ${MAX_PHOTOS} fotos.`);
    if (files.some((file) => file.size > MAX_PHOTO_BYTES)) throw new HttpError(413, "Cada foto debe pesar como máximo 25 MB.");
    const character = await createCharacter(name, description);
    if (files.length === 0) return character;
    try {
      return await addPhotos(character.id, upload.form);
    } catch (error) {
      await deleteCharacter(character.id).catch(() => {});
      throw error;
    }
  } finally {
    await upload.dispose();
  }
}

export async function addPhotosFromRequest(id: string, request: Request) {
  await getCharacter(id);
  const upload = await readFormData(request, PHOTO_CHECK, MAX_PHOTOS * MAX_PHOTO_BYTES + 1024 * 1024);
  try {
    return await addPhotos(id, upload.form);
  } finally {
    await upload.dispose();
  }
}
