// Manifiesto de intermedios de un trabajo por etapas (Fase 5.4).
// Qué hace: describe cada intermedio (etapa, parámetros canónicos, dependencias, archivos con sha256, estado),
// escribe el manifiesto y los archivos de forma atómica (temporal + fsync + rename) y valida rutas e ids.
// Al integrarse: sustituir/reutilizar la escritura atómica de lib/store/index.ts y colgar el directorio del trabajo
// de la carpeta de datos de Nexusjutsu. Solo usa node:* y el hash en streaming de lib/lab/modelos/hash.ts.
// Sin verificar: comportamiento ante fallos de disco reales o cortes de energía (solo pruebas simuladas en tmp), Windows.
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rm } from "node:fs/promises";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { sha256Archivo } from "../modelos/hash.ts";

export const MANIFEST_SCHEMA_VERSION = 1;
export const MANIFEST_FILE = "manifiesto.json";

export type StageStatus = "pending" | "running" | "done" | "failed";
const STATUSES: readonly string[] = ["pending", "running", "done", "failed"];

export type ManifestFile = { path: string; sha256: string; bytes: number };
export type ManifestDependency = { stageId: string; key: string };

export type ManifestEntry = {
  stageId: string;
  index: number;
  ownerId: string;
  jobId: string;
  schemaVersion: number;
  engineVersion: string;
  paramsHash: string;
  dependencies: ManifestDependency[];
  files: ManifestFile[];
  status: StageStatus;
  attempts: number;
  promptId?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export type Manifest = {
  schemaVersion: number;
  jobId: string;
  ownerId: string;
  entries: Record<string, ManifestEntry>;
};

const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const SHA = /^[0-9a-f]{64}$/;

export function assertId(value: string, label = "id"): string {
  if (typeof value !== "string" || !ID.test(value)) throw new Error(`Identificador no válido (${label}): ${String(value).slice(0, 40)}`);
  return value;
}

export function assertFileName(value: string): string {
  if (typeof value !== "string" || !FILE_NAME.test(value) || value.includes("..")) throw new Error(`Nombre de archivo no válido: ${String(value).slice(0, 40)}`);
  return value;
}

/** Resuelve una ruta relativa dentro de la raíz del trabajo; rechaza absolutas, "..", separadores raros y NUL. */
export function resolveInside(root: string, relative: string): string {
  if (typeof relative !== "string" || relative === "" || relative.includes("\0") || relative.includes("\\") || isAbsolute(relative) || /^[A-Za-z]:/.test(relative)) {
    throw new Error(`Ruta no permitida: ${String(relative).slice(0, 60)}`);
  }
  const parts = relative.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) throw new Error(`Ruta no permitida: ${relative.slice(0, 60)}`);
  const base = resolve(root);
  const target = resolve(base, ...parts);
  if (target !== base && !target.startsWith(base + sep)) throw new Error(`Ruta fuera del directorio del trabajo: ${relative.slice(0, 60)}`);
  return target;
}

/** Como `resolveInside`, pero resolviendo enlaces simbólicos: el padre real (o su ancestro existente más cercano) debe seguir dentro
 * de la raíz real del trabajo y el destino, si existe, no puede ser un enlace. */
export async function resolveInsideReal(root: string, relative: string): Promise<string> {
  const target = resolveInside(root, relative);
  const fuera = () => new Error(`Ruta fuera del directorio del trabajo (enlace simbólico): ${relative.slice(0, 60)}`);
  let realRoot: string;
  try { realRoot = await realpath(resolve(root)); } catch { return target; } // la raíz aún no existe: no hay enlaces que seguir
  let actual = dirname(target);
  const resto: string[] = [];
  for (;;) {
    try { actual = await realpath(actual); break; }
    catch {
      const padre = dirname(actual);
      if (padre === actual) throw fuera();
      resto.push(actual.slice(padre.length + 1));
      actual = padre;
    }
  }
  const realPadre = resolve(actual, ...resto.reverse());
  if (realPadre !== realRoot && !realPadre.startsWith(realRoot + sep)) throw fuera();
  const st = await lstat(target).catch(() => undefined);
  if (st && !st.isFile()) throw fuera();
  return target;
}

export function filePathFor(stageId: string, name: string): string {
  return `${assertId(stageId, "etapa")}/${assertFileName(name)}`;
}

/** Solo valores JSON planos: Date, Map, Set, funciones, BigInt, símbolos y objetos con prototipo propio se rechazan. */
function canonicalize(value: unknown, path = "params"): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error(`Valor no representable en JSON (${path}): ${value}`);
    return value;
  }
  if (Array.isArray(value)) return value.map((item, i) => (item === undefined ? null : canonicalize(item, `${path}[${i}]`)));
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`Los parámetros solo admiten JSON plano; tipo no admitido en ${path}: ${(value as object).constructor?.name ?? "objeto"}. Conviértelo antes (por ejemplo, fecha a texto ISO).`);
    }
    // Object.create(null): una clave "__proto__" se conserva como propia y no altera el prototipo.
    const out: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(value as object).sort()) {
      const item = Object.getOwnPropertyDescriptor(value, key)?.value;
      if (item !== undefined) Object.defineProperty(out, key, { value: canonicalize(item, `${path}.${key}`), enumerable: true, writable: true, configurable: true });
    }
    return out;
  }
  throw new Error(`Tipo no admitido en los parámetros (${path}): ${typeof value}`);
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(canonicalize(value)) ?? "null";
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

export function hashParams(params: unknown): string {
  return sha256Hex(canonicalJson(params));
}

/** Clave de idempotencia: jobId + stageId + hash de parámetros + claves de las dependencias. */
export function idempotencyKey(jobId: string, stageId: string, paramsHash: string, dependencyKeys: string[]): string {
  return sha256Hex(canonicalJson({ jobId, stageId, paramsHash, deps: dependencyKeys }));
}

async function fsyncDir(dir: string) {
  try {
    const handle = await open(dir, "r");
    try { await handle.sync(); } finally { await handle.close(); }
  } catch { /* algunos sistemas no permiten fsync de directorios */ }
}

/** Escribe con temporal + fsync + rename. */
export async function writeFileAtomic(target: string, data: string | Uint8Array): Promise<void> {
  const dir = dirname(target);
  await mkdir(dir, { recursive: true });
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    const handle = await open(tmp, "w");
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await rename(tmp, target);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => {});
    throw error;
  }
  await fsyncDir(dir);
}

export function newManifest(jobId: string, ownerId: string): Manifest {
  return { schemaVersion: MANIFEST_SCHEMA_VERSION, jobId: assertId(jobId, "trabajo"), ownerId: assertId(ownerId, "propietario"), entries: {} };
}

function validEntry(value: unknown, key: string): value is ManifestEntry {
  const e = value as ManifestEntry;
  if (!e || typeof e !== "object") return false;
  try { assertId(e.stageId); assertId(e.ownerId); assertId(e.jobId); } catch { return false; }
  return e.stageId === key && STATUSES.includes(e.status) && Number.isInteger(e.index) && Number.isInteger(e.attempts)
    && typeof e.paramsHash === "string" && Array.isArray(e.dependencies) && Array.isArray(e.files)
    && e.files.every((f) => f && typeof f.path === "string" && SHA.test(f.sha256) && Number.isInteger(f.bytes))
    && e.dependencies.every((d) => d && typeof d.stageId === "string" && typeof d.key === "string");
}

/** Lee el manifiesto; undefined si no existe. Un manifiesto ilegible o inválido lanza un error en español. */
export async function readManifest(dir: string): Promise<Manifest | undefined> {
  let text: string;
  try {
    text = await readFile(await resolveInsideReal(dir, MANIFEST_FILE), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  let data: Manifest;
  try { data = JSON.parse(text) as Manifest; } catch { throw new Error("El manifiesto de etapas está dañado (JSON no válido)."); }
  if (!data || data.schemaVersion !== MANIFEST_SCHEMA_VERSION || typeof data.entries !== "object" || data.entries === null) {
    throw new Error("El manifiesto de etapas tiene una versión de esquema no compatible.");
  }
  assertId(data.jobId, "trabajo");
  assertId(data.ownerId, "propietario");
  for (const [key, entry] of Object.entries(data.entries)) {
    if (!validEntry(entry, key)) throw new Error(`La entrada del manifiesto "${key.slice(0, 40)}" no es válida.`);
    if (entry.jobId !== data.jobId || entry.ownerId !== data.ownerId) throw new Error(`La entrada del manifiesto "${key.slice(0, 40)}" pertenece a otro trabajo o propietario.`);
  }
  return data;
}

export async function writeManifest(dir: string, manifest: Manifest): Promise<void> {
  assertId(manifest.jobId, "trabajo");
  assertId(manifest.ownerId, "propietario");
  await writeFileAtomic(await resolveInsideReal(dir, MANIFEST_FILE), JSON.stringify(manifest, null, 2));
}

/** Escribe un intermedio (temporal + fsync + rename), lo relee y verifica su SHA-256. */
export async function writeIntermediate(dir: string, stageId: string, name: string, data: string | Uint8Array): Promise<ManifestFile> {
  const path = filePathFor(stageId, name);
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  const sha = sha256Hex(bytes);
  await writeFileAtomic(await resolveInsideReal(dir, path), bytes);
  const back = await hashFile(dir, path);
  if (back !== sha) throw new Error(`La verificación del intermedio ${path} falló tras escribirlo.`);
  return { path, sha256: sha, bytes: bytes.byteLength };
}

/** SHA-256 de un archivo del trabajo; undefined si no existe. */
export async function hashFile(dir: string, relative: string): Promise<string | undefined> {
  try {
    // En streaming (un intermedio de vídeo puede ser grande) y solo de archivos regulares (modelos/hash.ts: sin colgarse en una tubería).
    return await sha256Archivo(await resolveInsideReal(dir, relative));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function upsertEntry(manifest: Manifest, entry: ManifestEntry): Manifest {
  if (entry.jobId !== manifest.jobId || entry.ownerId !== manifest.ownerId) throw new Error("La etapa no pertenece a este trabajo o propietario.");
  return { ...manifest, entries: { ...manifest.entries, [assertId(entry.stageId, "etapa")]: entry } };
}

export function joinRoot(dir: string, ...parts: string[]) { return join(dir, ...parts); }
