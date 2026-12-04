// Contexto compartido del administrador de modelos (singleton en globalThis, sobrevive a la recarga en caliente).
import type { ModelsEnv } from "./env.ts";
import { defaultEnv } from "./env.ts";
import { crearNucleo, type Nucleo } from "../descargas/nucleo.ts";
import { obtenerNucleoGlobal } from "../descargas/global.ts";
import path from "node:path";
import { DownloadManager } from "./downloader.ts";
import { HashStore } from "./hashes.ts";

export type Verification = {
  modelId: string;
  running: boolean;
  checkedBytes: number;
  totalBytes: number;
  damagedFiles: string[];
  error: string | null;
  done: Promise<void>;
};
export type ModelsContext = { env: ModelsEnv; hashes: HashStore; manager: DownloadManager; nucleo: Nucleo; verifications: Map<string, Verification> };

/** Sin `nucleo` se crea uno propio (pruebas, contextos aislados); `getContext()` usa el núcleo compartido del proceso. */
export function createContext(env: ModelsEnv = defaultEnv(), nucleo?: Nucleo): ModelsContext {
  const hashes = new HashStore(env.dataDir);
  const core = nucleo ?? crearNucleo({ maxConcurrentes: env.maxConcurrentDownloads ?? 1, archivoEstado: path.join(env.dataDir, "db", "descargas.json") });
  return { env, hashes, manager: new DownloadManager(env, hashes, core), nucleo: core, verifications: new Map() };
}

const KEY = Symbol.for("nexusjutsu.models.context");
export function getContext(): ModelsContext {
  const g = globalThis as { [key: symbol]: unknown };
  return (g[KEY] ??= createContext(defaultEnv(), obtenerNucleoGlobal())) as ModelsContext;
}
