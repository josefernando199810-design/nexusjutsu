// Contexto compartido del administrador de modelos (singleton en globalThis, sobrevive a la recarga en caliente).
import type { ModelsEnv } from "./env.ts";
import { defaultEnv } from "./env.ts";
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
export type ModelsContext = { env: ModelsEnv; hashes: HashStore; manager: DownloadManager; verifications: Map<string, Verification> };

export function createContext(env: ModelsEnv = defaultEnv()): ModelsContext {
  const hashes = new HashStore(env.dataDir);
  return { env, hashes, manager: new DownloadManager(env, hashes), verifications: new Map() };
}

const KEY = Symbol.for("nexusjutsu.models.context");
export function getContext(): ModelsContext {
  const g = globalThis as { [key: symbol]: unknown };
  return (g[KEY] ??= createContext()) as ModelsContext;
}
