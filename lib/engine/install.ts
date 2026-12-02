import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chmod, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DownloadError, downloadResumable, parseDigest, sha256File } from "./download.ts";
import { createLogger, type Logger } from "./log.ts";
import { ENGINE_NODES, isPinned, nodeZipUrl, nodesToInstall, type EngineNode } from "./nodes.ts";
import { appDir, enginePaths, isInstalled, readEngineSettings, type EngineMarker, type EnginePaths } from "./paths.ts";
import { COMFYUI_PORTABLE_ASSET, COMFYUI_REPO, COMFYUI_TAG, PROXY_VERSION } from "./versions.ts";

// ---------- Estado de la instalación (compartido entre bundles de Next mediante globalThis) ----------
export type InstallState = { running: boolean; message: string | null; error: string | null; finishedAt: string | null };
const KEY = Symbol.for("nexusjutsu.engine.install");
type Holder = { state: InstallState; promise: Promise<void> | null };
function holder(): Holder {
  const g = globalThis as unknown as Record<symbol, Holder | undefined>;
  return (g[KEY] ??= { state: { running: false, message: null, error: null, finishedAt: null }, promise: null });
}
export function getInstallState(): InstallState {
  return { ...holder().state };
}
function setState(patch: Partial<InstallState>) {
  Object.assign(holder().state, patch);
}

export class InstallError extends Error {}

// ---------- extra_model_paths.yaml ----------
// Carpetas estándar de ComfyUI; cada una apunta a la subcarpeta del mismo nombre dentro de la carpeta de modelos.
export const MODEL_FOLDERS = [
  "checkpoints", "diffusion_models", "text_encoders", "clip", "vae", "loras", "clip_vision", "upscale_models", "controlnet",
  "embeddings", "unet", "vae_approx", "model_patches", "audio_encoders", "latent_upscale_models", "background_removal",
  "frame_interpolation", "style_models", "gligen", "hypernetworks", "photomaker", "diffusers", "sams", "ultralytics", "insightface",
] as const;

export function extraModelPathsYaml(modelsDir: string): string {
  const base = modelsDir.replaceAll("\\", "/");
  const lines = ["# Generado por Nexusjutsu. No lo edites: se reescribe en cada instalación y arranque.", "nexusjutsu:", `  base_path: ${JSON.stringify(base)}`, "  is_default: true"];
  for (const folder of MODEL_FOLDERS) lines.push(`  ${folder}: ${folder}/`);
  return `${lines.join("\n")}\n`;
}

export async function writeExtraModelPaths(paths: EnginePaths, modelsDir: string): Promise<void> {
  await mkdir(modelsDir, { recursive: true });
  await Promise.all(MODEL_FOLDERS.map((folder) => mkdir(path.join(/*turbopackIgnore: true*/ modelsDir, folder), { recursive: true })));
  await mkdir(path.dirname(paths.extraModelPaths), { recursive: true });
  await writeFile(paths.extraModelPaths, extraModelPathsYaml(modelsDir), "utf8");
}

// ---------- GitHub: asset fijado y digest ----------
export type PortableAsset = { name: string; url: string; size: number; sha256: string };

export async function resolvePortableAsset(options: { fetchImpl?: typeof fetch; apiBase?: string; tag?: string } = {}): Promise<PortableAsset> {
  const doFetch = options.fetchImpl ?? fetch;
  const base = (options.apiBase ?? "https://api.github.com").replace(/\/+$/, "");
  const tag = options.tag ?? COMFYUI_TAG;
  const response = await doFetch(`${base}/repos/${COMFYUI_REPO}/releases/tags/${encodeURIComponent(tag)}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "nexusjutsu-engine" },
  });
  if (!response.ok) throw new InstallError(`No se pudo consultar la versión ${tag} de ComfyUI en GitHub (HTTP ${response.status}).`);
  const release = (await response.json()) as { assets?: { name?: string; browser_download_url?: string; size?: number; digest?: string }[] };
  const asset = release.assets?.find((item) => item.name === COMFYUI_PORTABLE_ASSET);
  if (!asset?.browser_download_url) throw new InstallError(`La versión ${tag} de ComfyUI no incluye ${COMFYUI_PORTABLE_ASSET}.`);
  const sha256 = parseDigest(asset.digest);
  if (!sha256) throw new InstallError("GitHub no publicó una suma SHA-256 para el paquete de ComfyUI; no se puede verificar, así que no se instala.");
  return { name: asset.name!, url: asset.browser_download_url, size: Number(asset.size) || 0, sha256 };
}

// ---------- Procesos auxiliares ----------
export async function sevenZip(): Promise<string> {
  if (process.env.NEXUSJUTSU_7ZA) return process.env.NEXUSJUTSU_7ZA;
  // App empaquetada: electron-builder excluye el paquete 7zip-bin, así que build/prepare-server.mjs copia 7za.exe a
  // <servidor>/tools/7za.exe (el servidor se ejecuta con cwd = carpeta del servidor).
  const bundled = path.join(/*turbopackIgnore: true*/ process.cwd(), "tools", "7za.exe");
  if (process.platform === "win32" && existsSync(bundled)) return bundled;
  const { path7za } = await import("7zip-bin");
  // Dentro de un paquete asar el binario está desempaquetado.
  const binary = path7za.replace("app.asar", "app.asar.unpacked");
  // npm no siempre conserva el bit de ejecución (Linux/macOS); en Windows no hace falta.
  if (process.platform !== "win32") await chmod(binary, 0o755).catch(() => undefined);
  return binary;
}

export type RunResult = { code: number | null; output: string };

export function runLogged(command: string, args: string[], options: { cwd?: string; env?: NodeJS.ProcessEnv; log?: Logger; onLine?: (line: string) => void } = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: options.cwd, env: { ...process.env, ...options.env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    const feed = (chunk: Buffer) => {
      const text = chunk.toString("utf8");
      output = (output + text).slice(-20000);
      for (const line of text.split(/\r?\n|\r/)) {
        if (!line.trim()) continue;
        options.onLine?.(line);
      }
      options.log?.raw(text);
    };
    child.stdout.on("data", feed);
    child.stderr.on("data", feed);
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, output }));
  });
}

// Extrae cualquier archivo que 7-Zip entienda (.7z y .zip) en una carpeta nueva.
export async function extractArchive(archive: string, destination: string, onPercent?: (percent: number) => void, log?: Logger): Promise<void> {
  await rm(destination, { recursive: true, force: true });
  await mkdir(destination, { recursive: true });
  let last = -1;
  const result = await runLogged(await sevenZip(), ["x", "-y", "-bso0", "-bsp1", `-o${destination}`, archive], {
    log,
    onLine: (line) => {
      const match = /(\d{1,3})%/.exec(line);
      if (match && Number(match[1]) !== last) {
        last = Number(match[1]);
        onPercent?.(last);
      }
    },
  });
  if (result.code !== 0) throw new InstallError(`No se pudo extraer el archivo ${path.basename(archive)} (7-Zip terminó con código ${result.code}).`);
}

async function findPortableRoot(extracted: string): Promise<string> {
  const looksRight = (dir: string) => existsSync(path.join(dir, "python_embeded")) && existsSync(path.join(dir, "ComfyUI"));
  if (looksRight(extracted)) return extracted;
  for (const entry of await readdir(extracted, { withFileTypes: true })) {
    if (entry.isDirectory() && looksRight(path.join(extracted, entry.name))) return path.join(extracted, entry.name);
  }
  throw new InstallError("El paquete de ComfyUI no tiene la estructura esperada (faltan ComfyUI o python_embeded).");
}

// ---------- Nodos personalizados ----------
const NODE_MARKER = ".nexusjutsu-node.json";

async function singleRoot(dir: string): Promise<string> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries.length === 1 && entries[0].isDirectory() ? path.join(dir, entries[0].name) : dir;
}

export async function installNode(paths: EnginePaths, node: EngineNode & { commit: string }, log: Logger, fetchImpl?: typeof fetch): Promise<{ installed: boolean; skippedReason: string | null }> {
  const target = path.join(paths.customNodes, node.id);
  try {
    const current = JSON.parse(await readFile(path.join(target, NODE_MARKER), "utf8")) as { commit?: string };
    if (current.commit === node.commit) return { installed: false, skippedReason: null };
  } catch {
    // no instalado todavía
  }
  const zip = path.join(paths.downloads, `${node.id}-${node.commit}.zip`);
  const extracted = path.join(paths.downloads, `${node.id}-${node.commit}.extract`);
  log.info(`Nodo ${node.id}: descargando ${node.repo}@${node.commit}`);
  await downloadResumable(nodeZipUrl(node), zip, { fetchImpl });
  await extractArchive(zip, extracted, undefined, log);
  let source = await singleRoot(extracted);
  if (node.subdir) source = path.join(source, node.subdir);
  if (!existsSync(source) || (await readdir(source)).length === 0) throw new InstallError(`El nodo ${node.id} no contiene la carpeta esperada.`);
  await rm(target, { recursive: true, force: true });
  await mkdir(paths.customNodes, { recursive: true });
  await rename(source, target);
  await writeFile(path.join(target, NODE_MARKER), JSON.stringify({ repo: node.repo, commit: node.commit, installedAt: new Date().toISOString() }), "utf8");
  await rm(extracted, { recursive: true, force: true });
  await rm(zip, { force: true });
  const requirements = path.join(target, "requirements.txt");
  if (existsSync(requirements)) {
    const pip = await runLogged(paths.python, ["-s", "-m", "pip", "install", "--disable-pip-version-check", "--no-input", "-r", requirements], { cwd: paths.portable, log });
    if (pip.code !== 0) {
      await rm(target, { recursive: true, force: true }); // un nodo sin sus dependencias no carga: mejor no dejarlo a medias
      return { installed: false, skippedReason: `No se pudieron instalar las dependencias de ${node.id} (pip terminó con código ${pip.code}).` };
    }
  }
  return { installed: true, skippedReason: null };
}

// ---------- comfy-api-proxy ----------
export const PROXY_LAUNCHER = `# Generado por Nexusjutsu. Lanza comfy-api-proxy desde su propia carpeta de paquetes (el python embebido ignora PYTHONPATH).
import os
import runpy
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "proxy_packages"))

if len(sys.argv) > 2 and sys.argv[1] == "--apply-patch":
    runpy.run_path(sys.argv[2], run_name="__main__")
else:
    from comfy_api_proxy.cli import main

    raise SystemExit(main(sys.argv[1:]))
`;

export async function installProxy(paths: EnginePaths, log: Logger): Promise<void> {
  await mkdir(paths.proxyPackages, { recursive: true });
  const pip = await runLogged(paths.python, ["-s", "-m", "pip", "install", "--disable-pip-version-check", "--no-input", "--upgrade", "--target", paths.proxyPackages, `comfy-api-proxy==${PROXY_VERSION}`], { cwd: paths.portable, log });
  if (pip.code !== 0) throw new InstallError(`No se pudo instalar comfy-api-proxy ${PROXY_VERSION} (pip terminó con código ${pip.code}).`);
  await writeFile(paths.proxyLauncher, PROXY_LAUNCHER, "utf8");
  const patchSource = path.join(appDir(), "patch_proxy.py");
  if (!existsSync(patchSource)) throw new InstallError("No se encuentra patch_proxy.py en la carpeta de la aplicación.");
  await copyFile(patchSource, paths.proxyPatchCopy);
  const patch = await runLogged(paths.python, ["-s", paths.proxyLauncher, "--apply-patch", paths.proxyPatchCopy], { cwd: paths.portable, log });
  if (patch.code !== 0) throw new InstallError("No se pudo aplicar el parche de progreso al proxy (patch_proxy.py).");
}

// ---------- Instalación completa ----------
export type InstallOptions = { fetchImpl?: typeof fetch; apiBase?: string; skipPlatformCheck?: boolean; paths?: EnginePaths; legacyAllowed?: boolean };

const LEGACY_REGIONS_BLOCKED = new Set(["US", "EU", "UK", "KR"]);

export async function installEngine(options: InstallOptions = {}): Promise<void> {
  const paths = options.paths ?? enginePaths();
  const log = createLogger(paths.logFile);
  const say = (message: string) => {
    setState({ message });
    log.info(`[instalación] ${message}`);
  };
  if (process.platform !== "win32" && !options.skipPlatformCheck) {
    throw new InstallError("La instalación automática del motor solo está disponible en Windows con una tarjeta NVIDIA.");
  }
  await mkdir(paths.root, { recursive: true });
  const settings = readEngineSettings(paths);
  const legacyAllowed = options.legacyAllowed ?? (settings.region !== null && !LEGACY_REGIONS_BLOCKED.has(settings.region));

  if (!existsSync(paths.comfyMain) || !existsSync(paths.python)) {
    say("Buscando la versión fijada de ComfyUI…");
    const asset = await resolvePortableAsset({ fetchImpl: options.fetchImpl, apiBase: options.apiBase });
    const archive = path.join(paths.downloads, asset.name);
    let verified = false;
    if (existsSync(archive)) verified = (await sha256File(archive)) === asset.sha256;
    if (!verified) {
      await rm(archive, { force: true });
      let lastPercent = -1;
      await downloadResumable(asset.url, archive, {
        fetchImpl: options.fetchImpl,
        expectedSize: asset.size || null,
        expectedSha256: asset.sha256,
        onProgress: (done, total) => {
          const percent = total ? Math.floor((done / total) * 100) : -1;
          if (percent !== lastPercent) {
            lastPercent = percent;
            setState({ message: total ? `Descargando ComfyUI (${percent} %)…` : `Descargando ComfyUI (${Math.round(done / 1048576)} MB)…` });
          }
        },
      });
    }
    say("Descarga verificada (SHA-256 correcta). Extrayendo ComfyUI…");
    const extracted = path.join(paths.root, "extract.tmp");
    await extractArchive(archive, extracted, (percent) => setState({ message: `Extrayendo ComfyUI (${percent} %)…` }), log);
    const portableRoot = await findPortableRoot(extracted);
    await rm(paths.portable, { recursive: true, force: true });
    await rename(portableRoot, paths.portable);
    await rm(extracted, { recursive: true, force: true });
    await rm(archive, { force: true });
  }

  say("Configurando las carpetas de modelos…");
  await writeExtraModelPaths(paths, settings.modelsDir);

  const plan = nodesToInstall(legacyAllowed);
  const skipped = plan.skipped.map(({ node, reason }) => ({ id: node.id, reason }));
  let index = 0;
  for (const node of plan.install) {
    index += 1;
    say(`Instalando nodos personalizados (${index} de ${plan.install.length}): ${node.name}…`);
    try {
      const result = await installNode(paths, node, log, options.fetchImpl);
      if (result.skippedReason) skipped.push({ id: node.id, reason: result.skippedReason });
    } catch (error) {
      skipped.push({ id: node.id, reason: error instanceof Error ? error.message : String(error) });
    }
  }

  say("Instalando el proxy de la API…");
  await installProxy(paths, log);

  const marker: EngineMarker = {
    schema: 1,
    comfyuiTag: COMFYUI_TAG,
    proxyVersion: PROXY_VERSION,
    installedAt: new Date().toISOString(),
    nodes: (await Promise.all(ENGINE_NODES.filter(isPinned).map(async (node) => ((await stat(path.join(paths.customNodes, node.id)).catch(() => null)) ? { id: node.id, commit: node.commit } : null)))).filter((item): item is { id: string; commit: string } => item !== null),
    skippedNodes: skipped,
  };
  await writeFile(paths.marker, JSON.stringify(marker, null, 2), "utf8");
  say("Instalación terminada.");
}

// Arranca la instalación en segundo plano; una segunda llamada mientras corre devuelve la misma promesa.
export function startInstall(options: InstallOptions = {}, after?: () => void | Promise<void>): { started: boolean } {
  const h = holder();
  if (h.state.running) return { started: false };
  const paths = options.paths ?? enginePaths();
  if (isInstalled(paths)) return { started: false };
  setState({ running: true, message: "Preparando la instalación…", error: null, finishedAt: null });
  h.promise = installEngine(options)
    .then(async () => {
      setState({ running: false, finishedAt: new Date().toISOString() });
      await after?.();
    })
    .catch((error) => {
      const text = error instanceof DownloadError || error instanceof InstallError ? error.message : `La instalación falló: ${error instanceof Error ? error.message : String(error)}`;
      createLogger(paths.logFile).info(`[instalación] ERROR ${text}`);
      setState({ running: false, error: text, finishedAt: new Date().toISOString() });
    });
  return { started: true };
}
