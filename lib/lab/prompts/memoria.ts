// Coordinación de memoria con la cola de generación (Fase 7).
// Qué hace: antes de una generación pesada, `beforeHeavyGeneration(model)` pide al servidor LOCAL descargar de VRAM el
// modelo conversacional, pero solo si lo gestiona Nexusjutsu. Para Ollama: POST /api/generate con {model, keep_alive: 0}.
// llama.cpp server y LM Studio no exponen una descarga estándar por API: en ese caso se INFORMA al usuario (no se actúa).
// Nunca cierra procesos ajenos ni mata servidores. Solo habla con 127.0.0.1/::1/localhost (reutiliza assertLocalBaseUrl).
// Al integrarse: llamarlo desde el planificador de lib/queue/ antes de cargar el modelo de difusión.
// Sin verificar: efecto real sobre VRAM de Ollama (solo prueba con fetch simulado).
import { assertLocalBaseUrl, type FetchLike } from "./adaptador.ts";

export type ManagedModel = {
  runtime: "ollama" | "llama.cpp" | "lmstudio" | "otro";
  baseUrl: string;
  model: string;
  /** true solo si Nexusjutsu inició/gestiona este modelo; si el usuario lo usa por su cuenta, no se toca. */
  managedByNexusjutsu: boolean;
};
export type UnloadResult = { unloaded: boolean; mensaje: string };

export async function beforeHeavyGeneration(model: ManagedModel, deps: { fetch?: FetchLike } = {}): Promise<UnloadResult> {
  const base = assertLocalBaseUrl(model.baseUrl);
  if (!model.managedByNexusjutsu) return { unloaded: false, mensaje: "El modelo conversacional no lo gestiona Nexusjutsu; no se descarga. Si falta memoria de vídeo, ciérralo tú." };
  if (model.runtime !== "ollama") return { unloaded: false, mensaje: `El servidor (${model.runtime}) no permite descargar el modelo por API. Si la generación falla por falta de memoria, descárgalo manualmente.` };
  const doFetch: FetchLike = deps.fetch ?? ((url, init) => fetch(url, init));
  const root = base.replace(/\/v1$/, "");
  try {
    const response = await doFetch(`${root}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: model.model, keep_alive: 0 }), redirect: "error" });
    if (!response.ok) return { unloaded: false, mensaje: `Ollama no aceptó descargar el modelo (error ${response.status}).` };
    return { unloaded: true, mensaje: "Modelo conversacional descargado de la memoria para liberar VRAM." };
  } catch {
    return { unloaded: false, mensaje: "No se pudo contactar con Ollama para descargar el modelo; se continúa sin liberar memoria." };
  }
}
