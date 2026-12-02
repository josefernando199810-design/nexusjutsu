"use client";

// Acceso a la API interna de Nexusjutsu desde la interfaz.
// Todas las funciones devuelven datos reales o lanzan ApiFailure con un mensaje en español apto para mostrar.

import { useCallback, useEffect, useState } from "react";

export class ApiFailure extends Error {
  status: number;
  /** Cuerpo JSON de la respuesta de error (p. ej. recommendedModelId o warnings). */
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

function describeStatus(status: number): string {
  if (status === 404) return "Esta función todavía no está conectada en esta versión.";
  if (status === 401 || status === 403) return "No tienes acceso. Vuelve a abrir Nexusjutsu e inténtalo de nuevo.";
  if (status === 413) return "El archivo es demasiado grande.";
  if (status >= 500) return "Nexusjutsu no pudo completar la operación. Inténtalo de nuevo en unos segundos.";
  return `La operación no se pudo completar (código ${status}).`;
}

async function parse<T>(res: Response): Promise<T> {
  const type = res.headers.get("content-type") ?? "";
  if (!res.ok) {
    let message = describeStatus(res.status);
    let data: Record<string, unknown> = {};
    if (type.includes("application/json")) {
      try {
        const body = (await res.json()) as { error?: unknown };
        if (body && typeof body === "object") data = body as Record<string, unknown>;
        if (typeof body.error === "string" && body.error.trim()) message = body.error;
      } catch { /* cuerpo vacío o no JSON */ }
    }
    throw new ApiFailure(message, res.status, data);
  }
  if (res.status === 204) return undefined as T;
  if (!type.includes("application/json")) throw new ApiFailure("La respuesta del servicio no tiene el formato esperado.", res.status);
  return (await res.json()) as T;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new ApiFailure("No se pudo conectar con el servicio local de Nexusjutsu.", 0);
  }
  return parse<T>(res);
}

export const api = {
  get: <T>(url: string, signal?: AbortSignal) => request<T>(url, { signal }),
  post: <T>(url: string, body?: unknown) =>
    request<T>(url, body instanceof FormData
      ? { method: "POST", body }
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }),
  put: <T>(url: string, body: unknown) =>
    request<T>(url, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  patch: <T>(url: string, body: unknown) =>
    request<T>(url, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  del: <T>(url: string) => request<T>(url, { method: "DELETE" }),
};

export function errorText(error: unknown): string {
  if (error instanceof ApiFailure) return error.message;
  return "Ha ocurrido un error inesperado.";
}

export type Remote<T> = { data: T | null; error: string | null; loading: boolean; reload: () => void };

/** Lee una ruta de la API y, si intervalMs > 0, la vuelve a leer periódicamente mientras la pestaña está visible. */
export function useRemote<T>(url: string | null, intervalMs = 0): Remote<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(url !== null);
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!url) { setLoading(false); return; }
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    const run = async () => {
      if (document.visibilityState === "hidden" && intervalMs > 0) { timer = setTimeout(run, intervalMs); return; }
      controller = new AbortController();
      try {
        const next = await api.get<T>(url, controller.signal);
        if (!alive) return;
        setData(next);
        setError(null);
      } catch (err) {
        if (!alive || (err instanceof DOMException && err.name === "AbortError")) return;
        setError(errorText(err));
      } finally {
        if (alive) setLoading(false);
      }
      if (alive && intervalMs > 0) timer = setTimeout(run, intervalMs);
    };
    run();
    return () => { alive = false; clearTimeout(timer); controller?.abort(); };
  }, [url, intervalMs, tick]);

  return { data, error, loading, reload };
}

/** URL pública de un archivo de una generación. */
export function generationFileUrl(id: string, name: string): string {
  return `/api/generations/${encodeURIComponent(id)}/files/${encodeURIComponent(name)}`;
}

export function characterPhotoUrl(id: string, file: string): string {
  return `/api/characters/${encodeURIComponent(id)}/photos/${encodeURIComponent(file)}`;
}
