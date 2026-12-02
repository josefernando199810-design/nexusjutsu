import type { EngineStatus } from "../contracts.ts";

// Versión mínima: pregunta a ComfyUI si responde. El agente del motor la sustituirá manteniendo esta firma.
export async function getEngineStatus(): Promise<EngineStatus> {
  const url = (process.env.COMFYUI_URL?.trim() || "http://127.0.0.1:8188").replace(/\/+$/, "");
  try {
    const response = await fetch(`${url}/system_stats`, { cache: "no-store", signal: AbortSignal.timeout(2000) });
    if (!response.ok) return { state: "error", message: `ComfyUI respondió con el código ${response.status}.`, version: null, url };
    const stats = await response.json().catch(() => null);
    const version = typeof stats?.system?.comfyui_version === "string" ? stats.system.comfyui_version : null;
    return { state: "ready", message: null, version, url };
  } catch {
    return { state: "stopped", message: "ComfyUI no responde.", version: null, url };
  }
}
