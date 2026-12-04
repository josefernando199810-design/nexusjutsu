// Límites de petición de Nexus Worker (Fase 17): tamaño de cuerpo, tiempo máximo y cabeceras ambiguas.
// Qué hace: constantes por defecto, comprobación de cabeceras crudas (duplicadas o contradictorias, contra "request
// smuggling" y firmas ambiguas), lectura de cuerpo con tope (responde 413 sin leer el resto) y lectura acotada de
// respuestas en el cliente. Solo usa node:http / Web streams; sin dependencias.
// Al integrarse: aplicar en el servidor real del worker y en el cliente del principal; si hay proxy inverso, repetir allí el tope.
// Sin verificar: comportamiento ante proxies reales y HTTP/2; los tiempos se probaron solo en 127.0.0.1.
import type { IncomingMessage, ServerResponse } from "node:http";

export const DEFAULT_LIMITS = { maxBodyBytes: 1_000_000, requestTimeoutMs: 15_000, maxResponseBytes: 2_000_000 } as const;

// Cabeceras que no pueden repetirse: un valor distinto por copia sería ambiguo para firma, longitud o destino.
const SINGLE = new Set(["host", "content-length", "content-type", "transfer-encoding", "x-nexus-worker", "x-nexus-timestamp", "x-nexus-nonce", "x-nexus-signature", "x-nexus-response-signature"]);

/** `rawHeaders` es la lista plana [nombre, valor, ...] de Node. Devuelve un mensaje en español o null si es aceptable. */
export function findAmbiguousHeaders(rawHeaders: readonly string[]): string | null {
  const seen = new Set<string>();
  for (let i = 0; i < rawHeaders.length; i += 2) {
    const name = rawHeaders[i].toLowerCase();
    if (!SINGLE.has(name)) continue;
    if (seen.has(name)) return `Cabecera duplicada o ambigua: ${name}.`;
    seen.add(name);
  }
  if (seen.has("content-length") && seen.has("transfer-encoding")) return "Content-Length y Transfer-Encoding a la vez: petición ambigua.";
  return null;
}

/** Lee el cuerpo con tope. Devuelve null si se superó (ya se respondió 413 y se cerrará la conexión). */
export function readLimitedBody(req: IncomingMessage, res: ServerResponse, maxBytes: number, onTooLarge: () => void): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const declared = Number(req.headers["content-length"] ?? 0);
    const reject = () => { onTooLarge(); resolve(null); };
    if (Number.isFinite(declared) && declared > maxBytes) { reject(); return; }
    const chunks: Buffer[] = [];
    let size = 0, done = false;
    req.on("data", (c: Buffer) => {
      if (done) return;
      size += c.length;
      if (size > maxBytes) { done = true; chunks.length = 0; reject(); return; }
      chunks.push(c);
    });
    req.on("end", () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on("error", () => { if (!done) { done = true; resolve(null); } });
    res.on("close", () => { if (!done) { done = true; resolve(null); } });
  });
}

/** Lee una respuesta fetch con tope de bytes; lanza Error en español si se supera. */
export async function readLimitedResponse(r: Response, maxBytes: number): Promise<string> {
  const declared = Number(r.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) { void r.body?.cancel().catch(() => undefined); throw new Error("La respuesta del worker supera el tamaño máximo permitido."); }
  if (!r.body) return "";
  const reader = r.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { void reader.cancel().catch(() => undefined); throw new Error("La respuesta del worker supera el tamaño máximo permitido."); }
    parts.push(value);
  }
  return Buffer.concat(parts).toString("utf8");
}
