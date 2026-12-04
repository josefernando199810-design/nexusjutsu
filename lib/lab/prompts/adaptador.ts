// Adaptador de modelo de lenguaje LOCAL para "Creación de prompts" (Fase 7).
// Qué hace: habla con servidores locales con API compatible OpenAI (llama.cpp server, Ollama /v1, LM Studio):
// streaming SSE, cancelación con AbortSignal, descubrimiento de modelos y errores claros en español.
// Seguridad: solo acepta baseUrl con host 127.0.0.1, ::1 o localhost. Nunca usa APIs externas ni simula respuestas.
// Al integrarse: `fetch` se inyecta (en producción, el global); el ajuste de la URL base saldría de los ajustes de Nexusjutsu.
// Sin verificar: comportamiento contra servidores reales (solo pruebas con un fetch simulado), Windows, imágenes en modelos de visión reales.

export type ChatRole = "system" | "user" | "assistant";
export type ChatMessage = { role: ChatRole; content: string };
export type ChatImage = { mime: string; base64: string };
export type ChatOptions = { signal?: AbortSignal; maxTokens?: number; temperature?: number; images?: ChatImage[] };
export type Chunk = { type: "text"; text: string } | { type: "done"; finishReason: string };

export type LocalModelInfo = { kind: "openai-compatible-local"; baseUrl: string; model: string | null };
export type LocalModelsResult =
  | { estado: "ok"; modelos: { id: string }[] }
  | { estado: "sin-modelo"; mensaje: string }
  | { estado: "servidor-apagado"; mensaje: string };

export interface LocalChatModel {
  info(): LocalModelInfo;
  chat(messages: ChatMessage[], options?: ChatOptions): AsyncIterable<Chunk>;
}

export type LocalErrorCode = "host-no-permitido" | "servidor-apagado" | "sin-modelo" | "modelo-no-cargado" | "contexto-excedido" | "tiempo-agotado" | "cancelado" | "respuesta-invalida" | "error-servidor";

export class LocalModelError extends Error {
  code: LocalErrorCode;
  constructor(code: LocalErrorCode, message: string) {
    super(message);
    this.name = "LocalModelError";
    this.code = code;
  }
}

export type FetchLike = (url: string, init: { method: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "error" }) => Promise<Response>;

const HOSTS_LOCALES = ["127.0.0.1", "::1", "[::1]", "localhost"];

/** Valida y normaliza la URL base (sin barra final). Rechaza cualquier host que no sea local. */
export function assertLocalBaseUrl(baseUrl: string): string {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new LocalModelError("host-no-permitido", "La dirección del modelo local no es válida.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new LocalModelError("host-no-permitido", "La dirección del modelo local debe ser http o https.");
  if (!HOSTS_LOCALES.includes(url.hostname.toLowerCase())) {
    throw new LocalModelError("host-no-permitido", "Solo se permiten modelos de lenguaje locales (127.0.0.1, ::1 o localhost). Nexusjutsu no usa servicios externos.");
  }
  if (url.username || url.password) throw new LocalModelError("host-no-permitido", "La dirección del modelo local no puede llevar credenciales.");
  return url.toString().replace(/\/+$/, "");
}

export type OpenAiLocalOptions = { baseUrl: string; model?: string; fetch?: FetchLike; timeoutMs?: number; firstChunkTimeoutMs?: number; idleTimeoutMs?: number; maxBufferChars?: number };
// Tiempos: `firstChunkTimeoutMs` (alias histórico `timeoutMs`) cubre conexión + primer fragmento; `idleTimeoutMs` es el máximo
// entre fragmentos (se reinicia con cada uno). Una respuesta larga que sigue llegando NO se aborta.

function mensajeServidorApagado(base: string) {
  return `No se pudo conectar con el servidor de modelo local en ${base}. Comprueba que esté encendido.`;
}

async function bodyText(response: Response) {
  try {
    return (await response.text()).slice(0, 2000);
  } catch {
    return "";
  }
}

function erroresHttp(status: number, text: string): LocalModelError {
  const t = text.toLowerCase();
  if (/context|n_ctx|too many tokens|maximum.*length|exceeds/.test(t)) return new LocalModelError("contexto-excedido", "La conversación supera el contexto del modelo. Acórtala o empieza una nueva.");
  if (status === 404 || /model.*(not found|not loaded|no .*loaded)|no model|loading model/.test(t)) return new LocalModelError("modelo-no-cargado", "El modelo no está cargado en el servidor local. Cárgalo (o descárgalo) allí y vuelve a intentarlo.");
  if (status === 503) return new LocalModelError("modelo-no-cargado", "El servidor local aún está cargando el modelo. Espera un momento.");
  return new LocalModelError("error-servidor", `El servidor local respondió con error ${status}.`);
}

export function openAiCompatibleLocal(options: OpenAiLocalOptions): LocalChatModel & { listLocalModels(signal?: AbortSignal): Promise<LocalModelsResult> } {
  const base = assertLocalBaseUrl(options.baseUrl);
  const doFetch: FetchLike = options.fetch ?? ((url, init) => fetch(url, init));
  const firstChunkMs = options.firstChunkTimeoutMs ?? options.timeoutMs ?? 120_000;
  const idleMs = options.idleTimeoutMs ?? 120_000;
  const maxBuffer = options.maxBufferChars ?? 1_000_000;
  const root = base.endsWith("/v1") ? base : `${base}/v1`;

  async function listLocalModels(signal?: AbortSignal): Promise<LocalModelsResult> {
    let response: Response;
    try {
      response = await doFetch(`${root}/models`, { method: "GET", signal, redirect: "error" });
    } catch {
      return { estado: "servidor-apagado", mensaje: mensajeServidorApagado(base) };
    }
    if (!response.ok) return { estado: "sin-modelo", mensaje: "El servidor local no listó modelos. Carga o descarga un modelo en el servidor." };
    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return { estado: "sin-modelo", mensaje: "El servidor local devolvió una lista de modelos ilegible." };
    }
    const raw = (data as { data?: unknown })?.data;
    const modelos = Array.isArray(raw) ? raw.filter((m): m is { id: string } => typeof (m as { id?: unknown })?.id === "string").map((m) => ({ id: m.id })) : [];
    if (modelos.length === 0) return { estado: "sin-modelo", mensaje: "No hay ningún modelo de lenguaje local disponible. Instala y carga uno en tu servidor local; Nexusjutsu no inventa respuestas sin modelo." };
    return { estado: "ok", modelos };
  }

  async function* chat(messages: ChatMessage[], opts: ChatOptions = {}): AsyncGenerator<Chunk> {
    let model = options.model ?? null;
    if (!model) {
      const found = await listLocalModels(opts.signal);
      if (found.estado === "servidor-apagado") throw new LocalModelError("servidor-apagado", found.mensaje);
      if (found.estado === "sin-modelo") throw new LocalModelError("sin-modelo", found.mensaje);
      model = found.modelos[0].id;
    }
    const wire = messages.map((m, i) => {
      const last = i === messages.length - 1 && m.role === "user";
      if (last && opts.images?.length) {
        return { role: m.role, content: [{ type: "text", text: m.content }, ...opts.images.map((img) => ({ type: "image_url", image_url: { url: `data:${img.mime};base64,${img.base64}` } }))] };
      }
      return { role: m.role, content: m.content };
    });
    const body = JSON.stringify({ model, messages: wire, stream: true, ...(opts.maxTokens ? { max_tokens: opts.maxTokens } : {}), ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}) });

    const controller = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const arm = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, ms);
    };
    const disarm = () => clearTimeout(timer);
    arm(firstChunkMs);
    const onAbort = () => controller.abort();
    if (opts.signal?.aborted) controller.abort();
    else opts.signal?.addEventListener("abort", onAbort, { once: true });
    const translate = (error: unknown): LocalModelError => {
      if (error instanceof LocalModelError) return error;
      if (timedOut) return new LocalModelError("tiempo-agotado", "El modelo local tardó demasiado en responder (tiempo agotado).");
      if (opts.signal?.aborted || controller.signal.aborted) return new LocalModelError("cancelado", "Generación cancelada.");
      return new LocalModelError("servidor-apagado", mensajeServidorApagado(base));
    };

    try {
      let response: Response;
      try {
        response = await doFetch(`${root}/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body, signal: controller.signal, redirect: "error" });
      } catch (error) {
        throw translate(error);
      }
      if (!response.ok) throw erroresHttp(response.status, await bodyText(response));
      if (!response.body) throw new LocalModelError("respuesta-invalida", "El servidor local no envió contenido.");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let finish = "stop";
      try {
        for (;;) {
          let step: ReadableStreamReadResult<Uint8Array>;
          try {
            step = await reader.read();
          } catch (error) {
            throw translate(error);
          } finally {
            disarm();
          }
          if (step.done) break;
          buffer += decoder.decode(step.value, { stream: true });
          let nl: number;
          while ((nl = buffer.indexOf("\n")) >= 0) {
            const line = buffer.slice(0, nl).replace(/\r$/, "").trim();
            buffer = buffer.slice(nl + 1);
            if (!line.startsWith("data:")) continue;
            const payload = line.slice(5).trim();
            if (payload === "[DONE]") {
              yield { type: "done", finishReason: finish };
              return;
            }
            let json: { choices?: { delta?: { content?: unknown }; finish_reason?: string | null }[]; error?: { message?: string } };
            try {
              json = JSON.parse(payload);
            } catch {
              throw new LocalModelError("respuesta-invalida", "El servidor local envió un fragmento ilegible.");
            }
            if (json === null || typeof json !== "object" || Array.isArray(json)) throw new LocalModelError("respuesta-invalida", "El servidor local envió un fragmento con formato inesperado.");
            if (json.error) throw erroresHttp(500, String(json.error.message ?? ""));
            if (json.choices !== undefined && !Array.isArray(json.choices)) throw new LocalModelError("respuesta-invalida", "El servidor local envió un fragmento con formato inesperado.");
            const choice = json.choices?.[0] ?? undefined;
            if (choice?.finish_reason) finish = choice.finish_reason;
            const text = choice?.delta?.content;
            if (typeof text === "string" && text) yield { type: "text", text };
          }
          if (buffer.length > maxBuffer) throw new LocalModelError("respuesta-invalida", "El servidor local envió una línea demasiado larga sin saltos de línea; se cancela la respuesta.");
          arm(idleMs);
        }
        // El flujo terminó sin [DONE]: se informa; no se da por completo.
        throw new LocalModelError("respuesta-invalida", "La respuesta del servidor local se cortó antes de terminar.");
      } finally {
        reader.cancel().catch(() => {});
      }
    } finally {
      disarm();
      opts.signal?.removeEventListener("abort", onAbort);
    }
  }

  return { info: () => ({ kind: "openai-compatible-local", baseUrl: base, model: options.model ?? null }), chat, listLocalModels };
}
