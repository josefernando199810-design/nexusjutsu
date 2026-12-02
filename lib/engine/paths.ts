import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// Carpeta de datos de Nexusjutsu: la fija la app de escritorio; en desarrollo es ./.nexusjutsu-data.
export function dataDir(): string {
  return process.env.NEXUSJUTSU_DATA_DIR?.trim() || path.resolve(".nexusjutsu-data");
}

// Carpeta donde vive patch_proxy.py: en la app de escritorio es la carpeta resources (NEXUSJUTSU_RESOURCES_DIR,
// la fija electron/servidor.ts); NEXUSJUTSU_APP_DIR la sustituye si se define; en desarrollo, la raíz del proyecto.
export function appDir(): string {
  return process.env.NEXUSJUTSU_APP_DIR?.trim() || process.env.NEXUSJUTSU_RESOURCES_DIR?.trim() || process.cwd();
}

export type EnginePaths = ReturnType<typeof enginePaths>;

export function enginePaths(base: string = dataDir()) {
  const root = path.join(base, "engine");
  const portable = path.join(root, "ComfyUI_windows_portable");
  const windows = process.platform === "win32";
  const comfyDir = path.join(portable, "ComfyUI");
  return {
    dataDir: base,
    root,
    portable,
    downloads: path.join(root, "downloads"),
    python: path.join(portable, "python_embeded", windows ? "python.exe" : "python"),
    comfyDir,
    comfyMain: path.join(comfyDir, "main.py"),
    customNodes: path.join(comfyDir, "custom_nodes"),
    // El python embebido ignora PYTHONPATH (usa python3xx._pth), así que el proxy vive en una carpeta propia y lo
    // lanza un script que la añade a sys.path. Así sus dependencias no tocan las de ComfyUI.
    proxyPackages: path.join(root, "proxy_packages"),
    proxyLauncher: path.join(root, "run_proxy.py"),
    proxyPatchCopy: path.join(root, "patch_proxy.py"),
    extraModelPaths: path.join(root, "extra_model_paths.yaml"),
    marker: path.join(root, "install.json"),
    pidFile: path.join(root, "pids.json"),
    logsDir: path.join(base, "logs"),
    logFile: path.join(base, "logs", "engine.log"),
    settingsFile: path.join(base, "db", "settings.json"),
  };
}

export type EngineMarker = {
  schema: 1;
  comfyuiTag: string;
  proxyVersion: string;
  installedAt: string;
  nodes: { id: string; commit: string }[];
  skippedNodes: { id: string; reason: string }[];
};

export function readMarker(paths: EnginePaths = enginePaths()): EngineMarker | null {
  try {
    const marker = JSON.parse(readFileSync(paths.marker, "utf8")) as EngineMarker;
    return marker?.schema === 1 ? marker : null;
  } catch {
    return null;
  }
}

// Instalada = el marcador final existe y los archivos clave están. El marcador se escribe al terminar, así que una
// instalación interrumpida nunca cuenta como instalada.
export function isInstalled(paths: EnginePaths = enginePaths()): boolean {
  return readMarker(paths) !== null && existsSync(paths.python) && existsSync(paths.comfyMain);
}

// La app de escritorio fija NEXUSJUTSU_MANAGED_ENGINE=1; sin ella, ComfyUI lo arranca el usuario a mano (desarrollo).
export function isManaged(): boolean {
  return process.env.NEXUSJUTSU_MANAGED_ENGINE === "1";
}

// Ajustes que el motor necesita. Se leen de db/settings.json (contrato: un archivo por colección) sin importar el
// módulo de ajustes de otra área; si falta o no se entiende, se usan valores por defecto seguros.
export function readEngineSettings(paths: EnginePaths = enginePaths()): { modelsDir: string; developerMode: boolean; region: string | null } {
  let raw: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(readFileSync(paths.settingsFile, "utf8")) as Record<string, unknown>;
    raw = parsed && typeof parsed.data === "object" && parsed.data !== null ? (parsed.data as Record<string, unknown>) : parsed;
  } catch {
    // sin archivo de ajustes todavía
  }
  const configured = typeof raw.modelsDir === "string" && raw.modelsDir.trim() ? raw.modelsDir.trim() : null;
  return {
    modelsDir: path.resolve(configured ?? process.env.NEXUSJUTSU_MODELS_DIR?.trim() ?? path.join(paths.dataDir, "models")),
    developerMode: raw.developerMode === true,
    region: typeof raw.region === "string" ? raw.region : null,
  };
}
