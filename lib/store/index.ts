import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

// Almacén JSON local: un archivo por colección en <dataDir>/db/<nombre>.json, escrito de forma atómica
// (archivo temporal más rename) y serializado con una cola por colección. Solo módulos nativos de Node.

export function dataDir() {
  return process.env.NEXUSJUTSU_DATA_DIR?.trim() || resolve(".nexusjutsu-data");
}

const NAME = /^[a-z][a-z0-9_-]{0,63}$/i;

function filePath(name: string) {
  if (!NAME.test(name)) throw new Error(`Nombre de colección no válido: ${name}`);
  return join(dataDir(), "db", `${name}.json`);
}

// Cada colección tiene su cola; la clave incluye la carpeta para que cambiar dataDir (pruebas) no las mezcle.
const queues = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.store.queues")] ??= new Map()) as Map<string, Promise<unknown>>;

async function serialized<T>(name: string, task: () => Promise<T>): Promise<T> {
  const key = filePath(name);
  const run = (queues.get(key) ?? Promise.resolve()).then(task, task);
  queues.set(key, run.catch(() => {}));
  return run;
}

async function readRaw(name: string): Promise<unknown> {
  const path = filePath(name);
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    const aside = `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    await rename(path, aside).catch(() => {});
    console.warn(`El archivo de datos "${name}.json" estaba corrupto; se guardó aparte como ${aside} y se empieza vacío.`);
    return undefined;
  }
}

async function writeAtomic(name: string, value: unknown) {
  const path = filePath(name);
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2));
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => {});
    throw error;
  }
}

async function readList<T>(name: string): Promise<T[]> {
  const value = await readRaw(name);
  return Array.isArray(value) ? (value as T[]) : [];
}

type Row = { id: string; [key: string]: unknown };

export function list<T extends Row = Row>(name: string): Promise<T[]> {
  return serialized(name, () => readList<T>(name));
}

export async function get<T extends Row = Row>(name: string, id: string): Promise<T | null> {
  return (await list<T>(name)).find((item) => item.id === id) ?? null;
}

// `guard` se ejecuta dentro de la cola de la colección, justo antes de escribir: si lanza, no se inserta nada.
export function insert<T extends Row = Row>(name: string, item: Omit<T, "id"> & { id?: string }, guard?: () => Promise<void>): Promise<T> {
  return serialized(name, async () => {
    if (guard) await guard();
    const items = await readList<T>(name);
    const created = { ...item, id: randomUUID() } as T;
    items.push(created);
    await writeAtomic(name, items);
    return created;
  });
}

// El id no se puede cambiar. Devuelve null si no existe.
export function update<T extends Row = Row>(name: string, id: string, patch: Partial<Omit<T, "id">>): Promise<T | null> {
  return serialized(name, async () => {
    const items = await readList<T>(name);
    const index = items.findIndex((item) => item.id === id);
    if (index === -1) return null;
    items[index] = { ...items[index], ...patch, id } as T;
    await writeAtomic(name, items);
    return items[index];
  });
}

export function remove(name: string, id: string): Promise<boolean> {
  return serialized(name, async () => {
    const items = await readList<Row>(name);
    const kept = items.filter((item) => item.id !== id);
    if (kept.length === items.length) return false;
    await writeAtomic(name, kept);
    return true;
  });
}

// Quita varias filas de una vez (p. ej. al borrar un proyecto se desasignan sus generaciones con `mutate`).
export function mutate<T extends Row = Row>(name: string, change: (items: T[]) => void | Promise<void>): Promise<void> {
  return serialized(name, async () => {
    const items = await readList<T>(name);
    await change(items);
    await writeAtomic(name, items);
  });
}

// Documentos sueltos (un objeto en vez de una lista), como los ajustes.
export function readDoc<T>(name: string, fallback: T): Promise<T> {
  return serialized(name, async () => {
    const value = await readRaw(name);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as T) : fallback;
  });
}

export function writeDoc(name: string, value: object): Promise<void> {
  return serialized(name, () => writeAtomic(name, value));
}
