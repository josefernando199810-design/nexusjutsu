// Estado de instalación de cada modelo, verificación, reparación y desinstalación.
import { rmdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { CatalogItem, InstallState, ModelEntry } from "../contracts.ts";
import { getContext, type ModelsContext, type Verification } from "./context.ts";
import { uniqueFiles } from "./downloader.ts";
import { fileDest } from "./env.ts";

type FileCheck = { dest: string; exists: boolean; sizeOk: boolean; hashBad: boolean };

async function checkFiles(model: ModelEntry, ctx: ModelsContext): Promise<FileCheck[]> {
  const dir = await ctx.env.getModelsDir();
  const out: FileCheck[] = [];
  for (const file of uniqueFiles(model)) {
    const dest = fileDest(dir, file);
    const s = await stat(dest).catch(() => null);
    const sizeOk = !!s && s.size === file.sizeBytes;
    // Un hash ya calculado (verificación manual o descarga) que no coincide marca el archivo como dañado.
    const known = sizeOk ? await ctx.hashes.known(dest) : null;
    out.push({ dest, exists: !!s, sizeOk, hashBad: known !== null && known !== file.sha256.toLowerCase() });
  }
  return out;
}

/** Todos los archivos del modelo existen con el tamaño correcto (y sin hash verificado distinto). No mira licencias. */
export async function isInstalled(model: ModelEntry, ctx: ModelsContext = getContext()): Promise<boolean> {
  const checks = await checkFiles(model, ctx);
  return checks.length > 0 && checks.every((c) => c.sizeOk && !c.hashBad);
}

/** Para otras áreas: ¿está instalado el modelo con ese id del catálogo? */
export async function isModelInstalled(id: string, ctx: ModelsContext = getContext()): Promise<boolean> {
  const model = ctx.env.getCatalog().find((m) => m.id === id);
  return !!model && isInstalled(model, ctx);
}

/** Ids de los modelos del catálogo con todos sus archivos instalados (no mira licencias). */
export async function installedModelIds(ctx: ModelsContext = getContext()): Promise<string[]> {
  const ids: string[] = [];
  for (const model of ctx.env.getCatalog()) if (await isInstalled(model, ctx)) ids.push(model.id);
  return ids;
}

export async function installState(model: ModelEntry, ctx: ModelsContext = getContext()): Promise<InstallState> {
  const region = await ctx.env.getRegion();
  if (model.license.excludedRegions.includes(region)) return "blocked-license";
  const verification = ctx.verifications.get(model.id);
  if (verification?.running) return "verifying";
  const job = await ctx.manager.get(model.id);
  if (job?.state === "queued" || job?.state === "downloading") return "downloading";
  if (job?.state === "verifying") return "verifying";
  if (job?.state === "paused") return "paused";
  const checks = await checkFiles(model, ctx);
  if (checks.some((c) => c.exists && (!c.sizeOk || c.hashBad))) return "damaged";
  if (checks.length > 0 && checks.every((c) => c.sizeOk)) return "installed";
  return "not-installed";
}

export async function installInfo(model: ModelEntry, ctx: ModelsContext = getContext()): Promise<CatalogItem["install"]> {
  const state = await installState(model, ctx);
  const total = uniqueFiles(model).reduce((n, f) => n + f.sizeBytes, 0);
  const verification = ctx.verifications.get(model.id);
  const job = await ctx.manager.get(model.id);
  if (verification?.running) return { state, downloadedBytes: verification.checkedBytes, totalBytes: verification.totalBytes, error: null };
  if (state === "installed") return { state, downloadedBytes: total, totalBytes: total, error: verification?.error ?? null };
  if (job && job.state !== "done" && job.state !== "canceled") return { state, downloadedBytes: job.downloadedBytes, totalBytes: job.totalBytes || total, error: job.error };
  return { state, downloadedBytes: 0, totalBytes: total, error: state === "damaged" ? (verification?.error ?? "Hay archivos dañados o incompletos. Usa Reparar para volver a descargarlos.") : null };
}

// ---------- verificación ----------
/** Recalcula los hashes en segundo plano (con progreso en installInfo) y marca los dañados. */
export function verify(model: ModelEntry, ctx: ModelsContext = getContext()): Verification {
  const current = ctx.verifications.get(model.id);
  if (current?.running) return current;
  const record: Verification = { modelId: model.id, running: true, checkedBytes: 0, totalBytes: uniqueFiles(model).reduce((n, f) => n + f.sizeBytes, 0), damagedFiles: [], error: null, done: Promise.resolve() };
  ctx.verifications.set(model.id, record);
  record.done = (async () => {
    try {
      const dir = await ctx.env.getModelsDir();
      for (const file of uniqueFiles(model)) {
        const dest = fileDest(dir, file);
        const s = await stat(dest).catch(() => null);
        if (!s) continue; // lo que falta lo repone "reparar"
        if (s.size !== file.sizeBytes) { record.damagedFiles.push(file.filename); record.checkedBytes += file.sizeBytes; continue; }
        const sha = await ctx.hashes.recompute(dest, (n) => { record.checkedBytes += n; });
        if (sha !== file.sha256.toLowerCase()) record.damagedFiles.push(file.filename);
      }
      if (record.damagedFiles.length) record.error = `Archivos dañados: ${record.damagedFiles.join(", ")}. Usa Reparar para volver a descargarlos.`;
    } catch (error) {
      record.error = `No se pudo verificar el modelo: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      record.running = false;
    }
  })();
  return record;
}

/** Carpeta de LoRA: sus archivos finales se conservan SIEMPRE (decisión del usuario): reparar no los borra ni los sustituye. */
export const esCarpetaLora = (folder: string) => /^loras?(\/|$)/i.test(folder.replace(/\\/g, "/"));

/** Reparar = volver a descargar solo lo dañado o ausente (la descarga omite lo que ya está verificado). Un LoRA existente no se toca. */
export async function repair(model: ModelEntry, ctx: ModelsContext = getContext()) {
  const dir = await ctx.env.getModelsDir();
  for (const file of uniqueFiles(model)) {
    const dest = fileDest(dir, file);
    const s = await stat(dest).catch(() => null);
    if (s && !esCarpetaLora(file.folder) && (s.size !== file.sizeBytes || (await ctx.hashes.known(dest)) !== null && (await ctx.hashes.known(dest)) !== file.sha256.toLowerCase())) {
      await rm(dest, { force: true });
      await ctx.hashes.forget(dest);
    }
  }
  ctx.verifications.delete(model.id);
  return ctx.manager.start(model);
}

// ---------- desinstalación ----------
/** Borra los archivos del modelo que no usa ningún otro modelo instalado. Devuelve los archivos borrados. */
export async function uninstall(model: ModelEntry, ctx: ModelsContext = getContext()): Promise<string[]> {
  const dir = await ctx.env.getModelsDir();
  const active = await ctx.manager.get(model.id);
  if (active && ["queued", "downloading", "verifying", "paused", "failed"].includes(active.state)) await ctx.manager.cancel(model.id);
  await ctx.manager.forget(model.id);
  ctx.verifications.delete(model.id);

  const shared = new Set<string>();
  for (const other of ctx.env.getCatalog()) {
    if (other.id === model.id) continue;
    if (!(await isInstalled(other, ctx))) continue;
    for (const f of uniqueFiles(other)) shared.add(fileDest(dir, f));
  }
  const removed: string[] = [];
  for (const file of uniqueFiles(model)) {
    const dest = fileDest(dir, file);
    if (shared.has(dest)) continue;
    const existed = await stat(dest).then(() => true, () => false);
    await rm(dest, { force: true });
    await rm(`${dest}.part`, { force: true });
    await ctx.hashes.forget(dest);
    if (existed) removed.push(file.filename);
    // Quita subcarpetas vacías (sin tocar la carpeta del tipo de modelo).
    const root = path.join(path.resolve(dir), file.folder);
    for (let d = path.dirname(dest); d.startsWith(root + path.sep); d = path.dirname(d)) {
      if (!(await rmdir(d).then(() => true, () => false))) break;
    }
  }
  return removed;
}
