// Firma de respuestas del worker (Fase 17).
// Qué hace: el worker firma cada respuesta con HMAC-SHA256 (clave de firma del secreto que autenticó la petición) sobre
// versión + dirección "worker->principal" + workerId + método + ruta + nonce y timestamp DE LA PETICIÓN + estado HTTP +
// sha256(cuerpo de respuesta). Así una respuesta no sirve para otra petición (otro nonce), ni con otro cuerpo o estado,
// ni se puede reflejar una petición como si fuera respuesta (la cadena canónica tiene otra forma y otra etiqueta).
// El cliente del principal verifica con su secreto y rechaza respuestas sin firma, con firma manipulada o de otra petición.
// Al integrarse: usar en el cliente real del principal (lib/engine o el módulo de cola remota) y en el servidor del worker.
// Sin verificar: proxies que recompriman o reescriban cuerpos; relojes desincronizados (la firma de respuesta no usa reloj,
// se liga al nonce de la petición, que el principal ya generó y recuerda).
import { createHash, createHmac } from "node:crypto";
import { deriveSigningKey, safeEqualHex } from "./autenticacion.ts";

export const H_RESPONSE_SIGNATURE = "x-nexus-response-signature";

export type ResponseParts = {
  workerId: string; method: string; path: string; requestNonce: string; requestTimestamp: number; status: number; body: string | Uint8Array;
};

export function canonicalResponse(p: ResponseParts): string {
  const bodyHash = createHash("sha256").update(p.body).digest("hex");
  return ["nexus-worker/v1", "response", "worker->principal", p.workerId, p.method.toUpperCase(), p.path, p.requestNonce, String(p.requestTimestamp), String(p.status), bodyHash].join("\n");
}

/** `signingKey` es la clave derivada (hex), la misma que usa el verificador de peticiones. */
export function signResponse(signingKey: string, p: ResponseParts): string {
  return createHmac("sha256", Buffer.from(signingKey, "hex")).update(canonicalResponse(p)).digest("hex");
}

/** Comprueba la firma de una respuesta. Devuelve un mensaje en español si se rechaza, o null si es válida. */
export function verifyResponse(secret: string, p: ResponseParts, signature: string | string[] | undefined): string | null {
  if (signature === undefined || Array.isArray(signature) || signature === "") return "La respuesta del worker no está firmada.";
  if (!/^[0-9a-f]{64}$/.test(signature)) return "La firma de la respuesta del worker no es válida.";
  const expected = signResponse(deriveSigningKey(secret), p);
  return safeEqualHex(expected, signature) ? null : "La respuesta del worker está manipulada o no corresponde a esta petición.";
}
