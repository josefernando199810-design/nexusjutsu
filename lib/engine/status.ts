import type { EngineStatus } from "../contracts.ts";
import { getInstallState } from "./install.ts";
import { enginePaths, isInstalled, readMarker } from "./paths.ts";
import { peekSupervisor } from "./supervisor.ts";
import { COMFYUI_TAG, DEFAULT_COMFY_PORT, ENGINE_HOST } from "./versions.ts";

export function comfyUrl(): string {
  return (process.env.COMFYUI_URL?.trim() || `http://${ENGINE_HOST}:${DEFAULT_COMFY_PORT}`).replace(/\/+$/, "");
}

// Modo desarrollo: ComfyUI lo arranca el usuario; Nexusjutsu solo comprueba si responde.
async function externalStatus(): Promise<EngineStatus> {
  const url = comfyUrl();
  try {
    const response = await fetch(`${url}/system_stats`, { signal: AbortSignal.timeout(1500) });
    if (response.ok) {
      const stats = (await response.json().catch(() => null)) as { system?: { comfyui_version?: string } } | null;
      return { state: "external", message: `Usando un ComfyUI externo en ${url}.`, version: stats?.system?.comfyui_version ?? null, url };
    }
  } catch {
    // sin respuesta
  }
  return { state: "external", message: `No se puede conectar con el ComfyUI externo en ${url}. Arráncalo a mano o configura COMFYUI_URL.`, version: null, url };
}

export async function getEngineStatus(): Promise<EngineStatus> {
  if (process.env.NEXUSJUTSU_MANAGED_ENGINE !== "1") return externalStatus();
  const install = getInstallState();
  if (install.running) return { state: "installing", message: install.message ?? "Instalando el motor…", version: null, url: null };
  const paths = enginePaths();
  if (!isInstalled(paths)) {
    if (install.error) return { state: "error", message: install.error, version: null, url: null };
    return { state: "not-installed", message: "El motor de generación todavía no está instalado. Pulsa Instalar para descargarlo.", version: null, url: null };
  }
  const version = readMarker(paths)?.comfyuiTag ?? COMFYUI_TAG;
  const supervisor = peekSupervisor();
  if (!supervisor) return { state: "stopped", message: "El motor está detenido.", version, url: null };
  const status = supervisor.status();
  return { ...status, version, message: status.message ?? (status.state === "stopped" ? "El motor está detenido." : status.state === "ready" ? "El motor está listo." : null) };
}
