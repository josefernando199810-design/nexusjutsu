// Cliente directo de ComfyUI (sin el proxy heredado): subida de archivos, cola, progreso real por WebSocket,
// cancelación, historial y descarga de resultados.
import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import type { ApiGraph } from "./graph.ts";

export type ComfyEvent =
  | { type: "executing"; node: string | null }
  | { type: "progress"; node: string | null; value: number; max: number }
  | { type: "cached"; nodes: string[] };
export type RunResult = { status: "success" | "error" | "interrupted"; error: string | null; outputs: Record<string, Record<string, unknown>> };
export type OutputFile = { filename: string; subfolder: string; type: string };

export class ComfyError extends Error {}

type Deps = { fetch: typeof fetch; WebSocket: typeof WebSocket | undefined; pollMs: number };

export class ComfyClient {
  readonly baseUrl: string;
  readonly clientId = randomUUID();
  private deps: Deps;

  constructor(baseUrl: string, deps: Partial<Deps> = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.deps = { fetch: deps.fetch ?? fetch, WebSocket: "WebSocket" in deps ? deps.WebSocket : globalThis.WebSocket, pollMs: deps.pollMs ?? 1000 };
  }

  private async request(path: string, init?: RequestInit): Promise<Response> {
    try {
      return await this.deps.fetch(`${this.baseUrl}${path}`, init);
    } catch {
      throw new ComfyError(`No se puede conectar con ComfyUI en ${this.baseUrl}. Comprueba que el motor está en marcha.`);
    }
  }

  async alive(): Promise<boolean> {
    try {
      const response = await this.deps.fetch(`${this.baseUrl}/system_stats`, { signal: AbortSignal.timeout(3000) });
      return response.ok;
    } catch {
      return false;
    }
  }

  /** Sube un archivo a input/<subfolder>/ (POST /upload/image sirve para imagen, vídeo y audio). Devuelve el nombre para el grafo. */
  async upload(path: string, name: string, subfolder = "nexusjutsu"): Promise<string> {
    const form = new FormData();
    form.append("image", await openAsBlob(path), name);
    form.append("subfolder", subfolder);
    form.append("type", "input");
    form.append("overwrite", "true");
    const response = await this.request("/upload/image", { method: "POST", body: form });
    if (!response.ok) throw new ComfyError(`ComfyUI no aceptó el archivo ${name} (${response.status}).`);
    const body = (await response.json()) as { name: string; subfolder?: string };
    return body.subfolder ? `${body.subfolder}/${body.name}` : body.name;
  }

  /** Encola el grafo y devuelve su prompt_id. Un 400 trae los errores de validación de ComfyUI. */
  async queue(graph: ApiGraph): Promise<string> {
    const response = await this.request("/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: graph, client_id: this.clientId }) });
    const body = (await response.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string }; node_errors?: Record<string, { class_type?: string; errors?: { message?: string; details?: string }[] }> };
    if (!response.ok || !body.prompt_id) {
      const details = Object.values(body.node_errors ?? {}).flatMap((item) => (item.errors ?? []).map((error) => `${item.class_type ?? "nodo"}: ${error.message ?? ""} ${error.details ?? ""}`.trim()));
      throw new ComfyError(`ComfyUI rechazó el trabajo${body.error?.message ? `: ${body.error.message}` : ""}${details.length ? ` (${details.slice(0, 3).join("; ")})` : ""}.`);
    }
    return body.prompt_id;
  }

  async history(promptId: string): Promise<{ status: string | null; completed: boolean; messages: unknown[]; outputs: Record<string, Record<string, unknown>> } | null> {
    const response = await this.request(`/history/${encodeURIComponent(promptId)}`);
    if (!response.ok) return null;
    const body = (await response.json()) as Record<string, { outputs?: Record<string, Record<string, unknown>>; status?: { status_str?: string; completed?: boolean; messages?: unknown[] } }>;
    const item = body[promptId];
    if (!item) return null;
    return { status: item.status?.status_str ?? null, completed: item.status?.completed === true, messages: item.status?.messages ?? [], outputs: item.outputs ?? {} };
  }

  async queueState(): Promise<{ running: string[]; pending: string[] }> {
    const response = await this.request("/queue");
    if (!response.ok) return { running: [], pending: [] };
    const body = (await response.json()) as { queue_running?: unknown[][]; queue_pending?: unknown[][] };
    const idsOf = (list: unknown[][] | undefined) => (list ?? []).map((item) => String(item[1]));
    return { running: idsOf(body.queue_running), pending: idsOf(body.queue_pending) };
  }

  /** Cancela: si se está ejecutando, /interrupt; si espera en la cola, se borra de ella. */
  async cancel(promptId: string): Promise<void> {
    const { running, pending } = await this.queueState();
    if (running.includes(promptId)) {
      await this.request("/interrupt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt_id: promptId }) });
    } else if (pending.includes(promptId)) {
      await this.request("/queue", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ delete: [promptId] }) });
    }
  }

  async view(file: OutputFile): Promise<Response> {
    const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type });
    const response = await this.request(`/view?${query}`);
    if (!response.ok || !response.body) throw new ComfyError(`ComfyUI no entregó el archivo ${file.filename}.`);
    return response;
  }

  async free(): Promise<void> {
    await this.request("/free", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }) }).catch(() => {});
  }

  /**
   * Abre el WebSocket antes de encolar (para no perder mensajes), encola y espera el final. El progreso llega por
   * `onEvent`; si el WebSocket no está disponible o se corta, se sigue sondeando /history hasta el final.
   */
  async run(graph: ApiGraph, onEvent: (event: ComfyEvent) => void, signal: AbortSignal, onQueued?: (promptId: string) => void): Promise<RunResult & { promptId: string }> {
    const socket = await this.openSocket();
    let promptId: string | null = null;
    let finished = null as ((result: RunResult["status"], error?: string) => void) | null;
    const done = new Promise<{ status: RunResult["status"]; error: string | null }>((resolve) => { finished = (status, error) => resolve({ status, error: error ?? null }); });
    const early: MessageEvent[] = [];
    const handle = (message: MessageEvent) => {
      if (typeof message.data !== "string") return; // vistas previas binarias
      let parsed: { type?: string; data?: Record<string, unknown> };
      try { parsed = JSON.parse(message.data); } catch { return; }
      const data = parsed.data ?? {};
      if (!promptId) { early.push(message); return; }
      if (data.prompt_id !== undefined && data.prompt_id !== promptId) return;
      if (parsed.type === "executing") {
        const nodeId = typeof data.node === "string" ? data.node : null;
        onEvent({ type: "executing", node: nodeId });
        if (nodeId === null && data.prompt_id === promptId) finished?.("success");
      } else if (parsed.type === "progress") {
        onEvent({ type: "progress", node: typeof data.node === "string" ? data.node : null, value: Number(data.value) || 0, max: Number(data.max) || 0 });
      } else if (parsed.type === "execution_cached") {
        onEvent({ type: "cached", nodes: Array.isArray(data.nodes) ? data.nodes.map(String) : [] });
      } else if (parsed.type === "execution_success") {
        finished?.("success");
      } else if (parsed.type === "execution_error") {
        finished?.("error", `${data.node_type ? `${data.node_type}: ` : ""}${String(data.exception_message ?? "error desconocido").trim()}`);
      } else if (parsed.type === "execution_interrupted") {
        finished?.("interrupted");
      }
    };
    socket?.addEventListener("message", handle);
    try {
      promptId = await this.queue(graph);
      onQueued?.(promptId);
      for (const message of early.splice(0)) handle(message);
      const onAbort = () => { void this.cancel(promptId!).catch(() => {}); };
      signal.addEventListener("abort", onAbort, { once: true });
      if (signal.aborted) onAbort();
      // Sondeo de respaldo: también detecta el final si el WebSocket no llega a abrirse o se corta.
      let over = false;
      const poll = (async () => {
        while (!over) {
          await new Promise((resolve) => setTimeout(resolve, this.deps.pollMs));
          const item = await this.history(promptId!).catch(() => null);
          if (item && (item.completed || item.status === "error" || item.status === "success")) {
            const interrupted = item.messages.some((m) => Array.isArray(m) && m[0] === "execution_interrupted");
            const failure = item.messages.find((m) => Array.isArray(m) && m[0] === "execution_error") as [string, Record<string, unknown>] | undefined;
            if (interrupted) finished?.("interrupted");
            else if (item.status === "error") finished?.("error", failure ? `${failure[1].node_type ? `${failure[1].node_type}: ` : ""}${String(failure[1].exception_message ?? "").trim()}` : undefined);
            else finished?.("success");
            return;
          }
          if (signal.aborted && !item) {
            const { running, pending } = await this.queueState().catch(() => ({ running: [promptId!], pending: [] as string[] }));
            if (!running.includes(promptId!) && !pending.includes(promptId!)) { finished?.("interrupted"); return; }
          }
        }
      })();
      const result = await done;
      over = true;
      await poll.catch(() => {});
      // El historial puede tardar un instante en escribirse tras el último mensaje.
      let outputs: RunResult["outputs"] = {};
      for (let attempt = 0; attempt < 20; attempt++) {
        const item = await this.history(promptId).catch(() => null);
        if (item) { outputs = item.outputs; break; }
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      signal.removeEventListener("abort", onAbort);
      return { ...result, status: signal.aborted ? "interrupted" : result.status, outputs, promptId };
    } finally {
      finished = null;
      socket?.removeEventListener("message", handle);
      socket?.close();
    }
  }

  private openSocket(): Promise<WebSocket | null> {
    const Impl = this.deps.WebSocket;
    if (!Impl) return Promise.resolve(null);
    return new Promise((resolve) => {
      let socket: WebSocket;
      try {
        socket = new Impl(`${this.baseUrl.replace(/^http/, "ws")}/ws?clientId=${this.clientId}`);
      } catch {
        resolve(null);
        return;
      }
      const timer = setTimeout(() => { socket.close(); resolve(null); }, 3000);
      socket.addEventListener("open", () => { clearTimeout(timer); resolve(socket); }, { once: true });
      socket.addEventListener("error", () => { clearTimeout(timer); resolve(null); }, { once: true });
    });
  }
}

/** Archivos guardados por los nodos indicados (imágenes, vídeos; cualquier lista de {filename, subfolder, type}). */
export function outputFiles(outputs: Record<string, Record<string, unknown>>, nodeIds: string[]): OutputFile[] {
  const files: OutputFile[] = [];
  for (const id of nodeIds) {
    for (const value of Object.values(outputs[id] ?? {})) {
      if (!Array.isArray(value)) continue;
      for (const item of value) {
        if (item && typeof item === "object" && typeof (item as OutputFile).filename === "string") {
          const file = item as OutputFile;
          files.push({ filename: file.filename, subfolder: file.subfolder ?? "", type: file.type ?? "output" });
        }
      }
    }
  }
  return files;
}
