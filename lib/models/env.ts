// Entorno del administrador de modelos: rutas, ajustes, hardware, catálogo y utilidades de archivos.
// Todo lo que toca el sistema (carpetas, región, hardware, statfs, política de hosts) se puede sustituir en las pruebas.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import type { HardwareInfo, ModelEntry, Region } from "../contracts.ts";
import { readHfToken } from "./hf-token.ts";
import { getSettings } from "../settings.ts";
import { getHardware } from "../system/hardware.ts";

export type StatfsResult = { bavail: number | bigint; bsize: number | bigint };
export type ModelsEnv = {
  dataDir: string;
  /** Carpeta de modelos de ComfyUI (ajustes) o <dataDir>/models. */
  getModelsDir: () => Promise<string>;
  getRegion: () => Promise<Region>;
  /** null si no se pudo analizar el equipo. */
  getHardware: () => Promise<HardwareInfo | null>;
  /** Lista de modelos (catalog.json, o la ruta alternativa de las pruebas). */
  getCatalog: () => ModelEntry[];
  statfs: (dir: string) => Promise<StatfsResult>;
  /** Token de Hugging Face guardado en local (o null). */
  getHfToken: () => Promise<string | null>;
  /** Hosts a los que se puede enviar el token: solo huggingface.co, nunca CDN ni otros servidores. */
  isTokenHost: (url: URL) => boolean;
  /** Política de URLs descargables; por defecto solo https y los hosts de Hugging Face. */
  isUrlAllowed: (url: URL) => boolean;
  /** Esperas entre reintentos automáticos ante errores de red (ms); su longitud es el número de reintentos. */
  retryDelaysMs: number[];
  /** Margen de espacio libre que se exige además de lo que falta por descargar. */
  spaceMarginBytes: number;
  /** Descargas simultáneas del núcleo que crea este contexto (por defecto 1; el núcleo compartido del proceso usa el suyo). */
  maxConcurrentDownloads?: number;
};

// Hugging Face redirige las descargas a su CDN, que cambia de nombre según región y almacenamiento
// (cdn-lfs*.hf.co, cas-bridge.xethub.hf.co, us.aws.cdn.hf.co...). hf.co es dominio de Hugging Face, así que se admite
// cualquier subdominio suyo. El token nunca va a la CDN (isTokenHost) y cada archivo se verifica con su sha256.
export const ALLOWED_HOSTS = [/^huggingface\.co$/, /^cdn-lfs[\w-]*\.huggingface\.co$/, /^(?:[a-z0-9-]+\.)+hf\.co$/];
export function isAllowedUrl(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password && ALLOWED_HOSTS.some((re) => re.test(url.hostname));
}

export const isHfHost = (url: URL) => url.protocol === "https:" && url.hostname === "huggingface.co";

export function resolveDataDir(): string {
  return process.env.NEXUSJUTSU_DATA_DIR || path.resolve(".nexusjutsu-data");
}

// En la app empaquetada el servidor se ejecuta con cwd = carpeta del servidor, donde build/prepare-server.mjs copia
// lib/models/catalog.json; en desarrollo y pruebas, cwd es la raíz del proyecto.
export function catalogPath(): string {
  return process.env.NEXUSJUTSU_CATALOG || path.join(process.cwd(), "lib", "models", "catalog.json");
}
/** Lee el catálogo; si falta o es inválido, devuelve un catálogo vacío. */
export function loadCatalog(file?: string): ModelEntry[] {
  try {
    const data: unknown = JSON.parse(readFileSync(/*turbopackIgnore: true*/ file ?? catalogPath(), "utf8"));
    return Array.isArray(data) ? (data as ModelEntry[]) : [];
  } catch {
    return [];
  }
}


export function defaultEnv(overrides: Partial<ModelsEnv> = {}): ModelsEnv {
  const dataDir = overrides.dataDir ?? resolveDataDir();
  const settings = async () => {
    try { return await getSettings(); } catch { return undefined; }
  };
  return {
    dataDir,
    getModelsDir: async () => (await settings())?.modelsDir || path.join(dataDir, "models"),
    getRegion: async () => (await settings())?.region ?? "OTHER",
    getHardware: async () => {
      try { return await getHardware(); } catch { return null; }
    },
    getCatalog: () => loadCatalog(),
    statfs: (dir) => statfs(dir),
    getHfToken: () => readHfToken(dataDir),
    isTokenHost: isHfHost,
    isUrlAllowed: isAllowedUrl,
    retryDelaysMs: [2000, 5000, 15000],
    spaceMarginBytes: 2 * 1024 ** 3,
    ...overrides,
  };
}

/** Ruta final de un archivo del modelo, garantizando que queda dentro de la carpeta de modelos. */
export function fileDest(modelsDir: string, file: { folder: string; filename: string }): string {
  const root = path.resolve(modelsDir);
  const dest = path.resolve(root, file.folder, file.filename);
  const rel = path.relative(root, dest);
  if (!file.folder || !file.filename || rel.startsWith("..") || path.isAbsolute(rel)) throw new Error(`Ruta de archivo no válida en el catálogo: ${file.folder}/${file.filename}`);
  return dest;
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  try { return JSON.parse(await readFile(file, "utf8")) as T; } catch { return fallback; }
}
/** Escritura atómica (archivo temporal + rename). */
export async function writeJsonAtomic(file: string, data: unknown, mode?: number): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2), mode === undefined ? undefined : { mode });
  await rename(tmp, file);
}

export const formatGB = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1).replace(".", ",")} GB`;
