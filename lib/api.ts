import { HttpError } from "./http.ts";

// Errores de la API interna: siempre { error } en español, con el estado de HttpError o 500.
export function fail(error: unknown, fallback = "No se pudo completar la operación.") {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
  console.error(error);
  return Response.json({ error: fallback }, { status: 500 });
}

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "El cuerpo de la petición no es JSON válido.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new HttpError(400, "Envía un objeto JSON.");
  return body as Record<string, unknown>;
}

// Los ids de registros son UUID generados aquí; cualquier otra cosa no puede existir.
export function validateRecordId(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new HttpError(404, "No se encontró el elemento.");
}
