// Visión local con Ollama para el análisis de imágenes y fotogramas (solo 127.0.0.1; nada sale del equipo).
// Detección REAL: GET /api/tags lista los modelos instalados y POST /api/show comprueba la capacidad «vision»
// (campo `capabilities`, o `projector_info`/familias clip·mllama en versiones antiguas). Se prefiere el modelo de chat configurado si
// tiene visión; si no, el primer modelo instalado con visión. Sin visión → {disponible:false, motivo}: NUNCA se inventa una descripción.
// La generación usa `keep_alive: 0` (el modelo se descarga al terminar y libera VRAM) y sin seguir redirecciones.
// Todo lo que devuelve el modelo es TEXTO NO CONFIABLE. Sin verificar contra un Ollama real en la nube (pruebas con un Ollama falso).
import { assertLocalBaseUrl, LocalModelError } from "../../prompts/adaptador.ts";

export type FetchVision = (url: string, init: { method: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "error" }) => Promise<Response>;
export type DeteccionVision = { disponible: true; modelo: string } | { disponible: false; motivo: string };

export const INSTRUCCION_IMAGEN = "Describe en español lo que se ve en la imagen: personajes (aspecto, ropa, pose, expresión), objetos, entorno, composición (encuadre, planos), iluminación, estilo visual y, si se aprecia, movimiento. Sé concreto y no inventes lo que no se ve.";

export function crearVision(op: { baseUrl: string; modeloPreferido?: string | null; fetch?: FetchVision; tiempoMs?: number; cacheMs?: number; ahora?: () => number }) {
  const base = assertLocalBaseUrl(op.baseUrl).replace(/\/v1$/, "");
  const doFetch: FetchVision = op.fetch ?? ((u, i) => fetch(u, i));
  const tiempo = op.tiempoMs ?? 240_000;
  const cacheMs = op.cacheMs ?? 10_000;
  const ahora = op.ahora ?? Date.now;
  let cache: { en: number; v: DeteccionVision } | null = null;

  async function pedir(ruta: string, cuerpo: unknown | undefined, ms: number, signal?: AbortSignal): Promise<Response> {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), ms);
    const alAbortar = () => c.abort();
    if (signal?.aborted) c.abort(); else signal?.addEventListener("abort", alAbortar, { once: true });
    try {
      const r = await doFetch(`${base}${ruta}`, { method: cuerpo === undefined ? "GET" : "POST", headers: cuerpo === undefined ? undefined : { "content-type": "application/json" }, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo), signal: c.signal, redirect: "error" });
      if (r.redirected) throw new LocalModelError("host-no-permitido", "Ollama respondió con una redirección; se rechaza.");
      return r;
    } catch (e) {
      if (e instanceof LocalModelError) throw e;
      throw new LocalModelError(signal?.aborted ? "cancelado" : c.signal.aborted ? "tiempo-agotado" : "servidor-apagado", signal?.aborted ? "Cancelado." : c.signal.aborted ? "Ollama tardó demasiado." : `No se pudo conectar con Ollama en ${base}.`);
    } finally { clearTimeout(t); signal?.removeEventListener("abort", alAbortar); }
  }

  const tieneVision = (j: { capabilities?: unknown; projector_info?: unknown; details?: { families?: unknown } }): boolean => {
    if (Array.isArray(j.capabilities)) return j.capabilities.includes("vision");
    if (j.projector_info && typeof j.projector_info === "object") return true;
    const fam = Array.isArray(j.details?.families) ? j.details!.families as unknown[] : [];
    return fam.some((f) => typeof f === "string" && /clip|mllama|vision/i.test(f));
  };

  async function detectar(signal?: AbortSignal): Promise<DeteccionVision> {
    if (cache && ahora() - cache.en < cacheMs) return cache.v;
    let v: DeteccionVision;
    try {
      const r = await pedir("/api/tags", undefined, 5000, signal);
      if (!r.ok) v = { disponible: false, motivo: `Ollama respondió con error ${r.status}.` };
      else {
        const d = (await r.json()) as { models?: { name?: unknown; model?: unknown }[] };
        const nombres = [...new Set((Array.isArray(d?.models) ? d.models : []).map((m) => (typeof m?.name === "string" ? m.name : typeof m?.model === "string" ? m.model : "")).filter(Boolean))].slice(0, 60);
        const pref = (op.modeloPreferido ?? "").trim();
        const orden = [...nombres.filter((n) => n === pref || n === `${pref}:latest`), ...nombres.filter((n) => n !== pref && n !== `${pref}:latest`)];
        v = { disponible: false, motivo: nombres.length ? "Ningún modelo instalado en Ollama tiene capacidad de visión (p. ej. «ollama pull qwen2.5vl» o «gemma3»)." : "Ollama no tiene modelos instalados." };
        for (const n of orden) {
          const s = await pedir("/api/show", { model: n }, 5000, signal).catch(() => null);
          if (!s?.ok) continue;
          const j = (await s.json().catch(() => null)) as Parameters<typeof tieneVision>[0] | null;
          if (j && tieneVision(j)) { v = { disponible: true, modelo: n }; break; }
        }
      }
    } catch (e) { v = { disponible: false, motivo: e instanceof LocalModelError ? e.message : "No se pudo consultar Ollama." }; }
    cache = { en: ahora(), v };
    return v;
  }

  /** Describe una o varias imágenes (base64 sin prefijo). Lanza LocalModelError si falla. Texto devuelto = NO confiable. */
  async function describir(modelo: string, imagenesB64: string[], instruccion: string, signal?: AbortSignal): Promise<string> {
    const r = await pedir("/api/chat", { model: modelo, stream: false, think: false, keep_alive: 0, messages: [{ role: "user", content: instruccion, images: imagenesB64 }], options: { temperature: 0.2 } }, tiempo, signal);
    if (!r.ok) throw new LocalModelError("error-servidor", `Ollama respondió con error ${r.status} al describir la imagen.`);
    const j = (await r.json().catch(() => null)) as { message?: { content?: unknown } } | null;
    const t = j?.message?.content;
    if (typeof t !== "string" || !t.trim()) throw new LocalModelError("respuesta-invalida", "El modelo de visión no devolvió texto.");
    return t.trim().slice(0, 6000);
  }
  return { detectar, describir, info: () => ({ baseUrl: base }) };
}
export type Vision = ReturnType<typeof crearVision>;
