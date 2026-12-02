// Entorno del administrador de modelos: rutas, ajustes, hardware, catálogo y utilidades de archivos.
// Todo lo que toca el sistema (carpetas, región, hardware, statfs, política de hosts) se puede sustituir en las pruebas.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, readFile, rename, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import type { HardwareInfo, ModelEntry, Region } from "../contracts.ts";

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
  /** Política de URLs descargables; por defecto solo https y los hosts de Hugging Face. */
  isUrlAllowed: (url: URL) => boolean;
  /** Esperas entre reintentos automáticos ante errores de red (ms); su longitud es el número de reintentos. */
  retryDelaysMs: number[];
  /** Margen de espacio libre que se exige además de lo que falta por descargar. */
  spaceMarginBytes: number;
};

export const ALLOWED_HOSTS = [/^huggingface\.co$/, /^cdn-lfs[\w-]*\.huggingface\.co$/, /^cas-bridge\.xethub\.hf\.co$/];
export function isAllowedUrl(url: URL): boolean {
  return url.protocol === "https:" && !url.username && !url.password && ALLOWED_HOSTS.some((re) => re.test(url.hostname));
}

export function resolveDataDir(): string {
  return process.env.NEXUSJUTSU_DATA_DIR || path.resolve(".nexusjutsu-data");
}

const CATALOG_URL = new URL("./catalog.json", import.meta.url);
/** Lee el catálogo; si falta o es inválido, devuelve un catálogo vacío. */
export function loadCatalog(file?: string): ModelEntry[] {
  try {
    const data: unknown = JSON.parse(readFileSync(file ?? process.env.NEXUSJUTSU_CATALOG ?? CATALOG_URL, "utf8"));
    return Array.isArray(data) ? (data as ModelEntry[]) : [];
  } catch {
    return [];
  }
}

// Importación tolerante: los módulos de ajustes y hardware pertenecen a otra área y pueden no existir aún.
async function settingsModule(): Promise<{ getSettings?: () => unknown } | null> {
  try {
    // @ts-ignore el módulo puede no existir todavía
    return (await import("../settings.ts")) as { getSettings?: () => unknown };
  } catch { return null; }
}

export function defaultEnv(overrides: Partial<ModelsEnv> = {}): ModelsEnv {
  const dataDir = overrides.dataDir ?? resolveDataDir();
  const settings = async () => {
    try { return (await (await settingsModule())?.getSettings?.()) as { modelsDir?: string; region?: Region } | undefined; } catch { return undefined; }
  };
  return {
    dataDir,
    getModelsDir: async () => (await settings())?.modelsDir || path.join(dataDir, "models"),
    getRegion: async () => (await settings())?.region ?? "OTHER",
    getHardware: async () => {
      try {
        // @ts-ignore el módulo puede no existir todavía
        const mod = (await import("../system/hardware.ts")) as { getHardware?: () => Promise<HardwareInfo> };
        return (await mod.getHardware?.()) ?? null;
      } catch { return null; }
    },
    getCatalog: () => loadCatalog(),
    statfs: (dir) => statfs(dir),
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
export async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2));
  await rename(tmp, file);
}

export const formatGB = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1).replace(".", ",")} GB`;
