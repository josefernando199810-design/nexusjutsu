import { comfyUrl } from "./status.ts";

// Libera la memoria de vídeo: descarga los modelos y vacía la caché de ComfyUI. La biblioteca la llama al terminar
// cada trabajo para que la siguiente herramienta (con otro modelo) tenga la VRAM libre. Nunca lanza: es una
// optimización, y un fallo aquí no debe convertir un trabajo terminado en error.
export async function freeMemory(baseUrl: string = comfyUrl(), fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/+$/, "")}/free`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ unload_models: true, free_memory: true }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}
