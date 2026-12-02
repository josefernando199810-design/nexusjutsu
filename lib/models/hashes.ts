// Caché de sumas SHA-256 en <dataDir>/db/hashes.json, indexada por ruta + tamaño + fecha de modificación.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { readJson, writeJsonAtomic } from "./env.ts";

type Entry = { size: number; mtimeMs: number; sha256: string };

export async function hashFile(file: string, onBytes?: (n: number) => void, signal?: AbortSignal): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file, { highWaterMark: 4 * 1024 * 1024 })) {
    hash.update(chunk as Buffer);
    onBytes?.((chunk as Buffer).length);
    signal?.throwIfAborted();
  }
  return hash.digest("hex");
}

export class HashStore {
  private file: string;
  private entries: Record<string, Entry> | null = null;
  constructor(dataDir: string) { this.file = path.join(dataDir, "db", "hashes.json"); }

  private async load() { return (this.entries ??= await readJson<Record<string, Entry>>(this.file, {})); }

  /** Suma guardada, solo si el archivo no ha cambiado de tamaño ni de fecha desde que se calculó. */
  async known(file: string): Promise<string | null> {
    const entry = (await this.load())[file];
    if (!entry) return null;
    try {
      const s = await stat(file);
      return s.size === entry.size && Math.round(s.mtimeMs) === Math.round(entry.mtimeMs) ? entry.sha256 : null;
    } catch { return null; }
  }
  async remember(file: string, sha256: string): Promise<void> {
    const s = await stat(file);
    (await this.load())[file] = { size: s.size, mtimeMs: s.mtimeMs, sha256 };
    await writeJsonAtomic(this.file, this.entries);
  }
  async forget(file: string): Promise<void> {
    const entries = await this.load();
    if (entries[file]) { delete entries[file]; await writeJsonAtomic(this.file, entries); }
  }
  /** Calcula (o reutiliza) la suma de un archivo. */
  async compute(file: string, onBytes?: (n: number) => void, signal?: AbortSignal): Promise<string> {
    const cached = await this.known(file);
    if (cached) return cached;
    const sha = await hashFile(file, onBytes, signal);
    await this.remember(file, sha);
    return sha;
  }
  /** Fuerza el recálculo (verificación manual). */
  async recompute(file: string, onBytes?: (n: number) => void, signal?: AbortSignal): Promise<string> {
    await this.forget(file);
    return this.compute(file, onBytes, signal);
  }
}
