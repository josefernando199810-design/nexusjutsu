// Autenticación de Nexus Worker (Fase 17).
// Qué hace: emparejamiento con código de un solo uso que caduca -> secreto compartido por worker; el principal solo
// guarda un verificador derivado (sha256 con dominio), no el secreto original. Cada petición se firma con
// HMAC-SHA256 sobre dirección + método + host + workerId + ruta con query + timestamp + nonce + sha256(cuerpo); ventana de ±60 s; anti-replay con caché de
// nonces; revocación; comparación en tiempo constante.
// Nota honesta: el verificador sigue siendo material sensible (permite verificar firmas) y debe guardarse con permisos
// restringidos; guardarlo "con hash" evita revelar el secreto original, pero no equivale a una contraseña con hash lento.
// Transporte: el cifrado NO lo da este módulo. Se asume HTTPS sobre una red privada (Tailscale/WireGuard);
// assertSecureUrl exige `https:` y solo permite http en 127.0.0.1 si se pide explícitamente (pruebas).
// Al integrarse: persistir el registro con lib/store/index.ts (JSON atómico) y exponerlo bajo rutas API del principal.
// Rotación (doble secreto con periodo de gracia) y revocación inmediata: ver rotate()/revoke() del registro.
// Anti-replay tras reinicio: la caché de nonces se puede exportar/importar (exportNonces/importNonces, caducan solas) y
// además `notBefore` rechaza cualquier petición firmada antes del arranque (cierra el replay aunque no se persista nada).
// Rechaza cabeceras de autenticación duplicadas (valor ambiguo). Las respuestas se firman en respuestas.ts.
// Sin verificar: proxies que reescriban rutas, relojes desincronizados entre equipos reales.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const SIGNATURE_WINDOW_MS = 60_000;
export const H_WORKER = "x-nexus-worker";
export const H_TIMESTAMP = "x-nexus-timestamp";
export const H_NONCE = "x-nexus-nonce";
export const H_SIGNATURE = "x-nexus-signature";

const sha256Hex = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");

/** Clave de firma derivada del secreto. Worker y principal la derivan igual; el principal solo guarda ésta. */
export function deriveSigningKey(secret: string): string {
  return sha256Hex(`nexus-worker/v1:${secret}`);
}

export function bodyHash(body: string | Uint8Array): string {
  return sha256Hex(body);
}

export type Direction = "principal->worker" | "worker->principal";
export type SignParts = {
  direction: Direction; method: string; host: string; workerId: string;
  /** Destino de la petición tal cual viaja: ruta + query. */
  path: string; timestamp: number; nonce: string; body: string | Uint8Array;
};

/** Cadena canónica: etiqueta de dirección y host impiden reflejar una petición hacia el otro sentido u otro host. */
export function canonicalString(p: SignParts): string {
  return ["nexus-worker/v1", p.direction, p.method.toUpperCase(), p.host.toLowerCase(), p.workerId, p.path, String(p.timestamp), p.nonce, bodyHash(p.body)].join("\n");
}

export function sign(signingKey: string, p: SignParts): string {
  return createHmac("sha256", Buffer.from(signingKey, "hex")).update(canonicalString(p)).digest("hex");
}

export function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ba.length !== bb.length) {
    timingSafeEqual(ba, ba); // evita atajos por longitud
    return false;
  }
  return timingSafeEqual(ba, bb);
}

export type SignedHeaders = Record<string, string>;

/** Firma una petición saliente. `secret` es el secreto compartido del worker. */
export function signRequest(
  args: { workerId: string; secret: string; method: string; path: string; host?: string; direction?: Direction; body?: string | Uint8Array; now?: number; nonce?: string },
): SignedHeaders {
  const ts = args.now ?? Date.now();
  const nonce = args.nonce ?? randomBytes(16).toString("hex");
  const sig = sign(deriveSigningKey(args.secret), {
    direction: args.direction ?? "principal->worker", method: args.method, host: args.host ?? "", workerId: args.workerId,
    path: args.path, timestamp: ts, nonce, body: args.body ?? "",
  });
  return { [H_WORKER]: args.workerId, [H_TIMESTAMP]: String(ts), [H_NONCE]: nonce, [H_SIGNATURE]: sig };
}

/** Exige HTTPS; http solo en 127.0.0.1 si allowLoopbackHttp (pruebas). Lanza Error en español. */
export function assertSecureUrl(url: string, opts: { allowLoopbackHttp?: boolean } = {}): URL {
  let u: URL;
  try { u = new URL(url); } catch { throw new Error("La dirección del worker no es válida."); }
  if (u.protocol === "https:") return u;
  if (u.protocol === "http:" && opts.allowLoopbackHttp === true && u.hostname === "127.0.0.1") return u;
  throw new Error("Se exige HTTPS (red privada Tailscale/WireGuard); solo se admite http en 127.0.0.1 durante pruebas.");
}

export type WorkerRecord = {
  workerId: string; name: string; verifier: string; createdAt: number; revoked: boolean;
  /** Verificador del secreto anterior, válido solo hasta `previousValidUntil` (periodo de gracia de una rotación). */
  previousVerifier?: string; previousValidUntil?: number;
};
export const MAX_GRACE_MS = 24 * 60 * 60_000;
export const DEFAULT_GRACE_MS = 5 * 60_000;
export type PairingResult = { workerId: string; secret: string };

export type WorkerRegistry = {
  createPairingCode(ttlMs?: number): string;
  pair(code: string, name: string): PairingResult | { error: string };
  /** Revocación inmediata: también anula el secreto anterior de una rotación en curso. */
  revoke(workerId: string): boolean;
  /** Rota el secreto: devuelve el nuevo; el anterior sigue valiendo `graceMs` (máx. 24 h) y luego deja de valer. */
  rotate(workerId: string, graceMs?: number): { secret: string; graceUntil: number } | { error: string };
  /** Termina antes de tiempo el periodo de gracia (el secreto anterior deja de valer ya). */
  endGrace(workerId: string): boolean;
  /** Copia de los registros (para persistirlos). Contiene verificadores: tratar como sensible. */
  snapshot(): WorkerRecord[];
  /** Fuente única de verdad de la revocación: true si está revocado O no existe en el registro. */
  isRevoked(workerId: string): boolean;
  get(workerId: string): WorkerRecord | undefined;
  list(): WorkerRecord[];
};

/** Registro del principal. `now` inyectable. Los códigos se guardan como hash y se consumen al usarse. */
export function createWorkerRegistry(opts: { now?: () => number; initial?: readonly WorkerRecord[] } = {}): WorkerRegistry {
  const now = opts.now ?? Date.now;
  const codes = new Map<string, number>(); // sha256(código) -> caducidad
  const workers = new Map<string, WorkerRecord>();
  for (const r of opts.initial ?? []) {
    if (r && typeof r.workerId === "string" && ID_FORMAT.test(r.workerId) && typeof r.verifier === "string" && /^[0-9a-f]{64}$/.test(r.verifier)) {
      const ok = typeof r.previousVerifier === "string" && /^[0-9a-f]{64}$/.test(r.previousVerifier) && Number.isFinite(r.previousValidUntil);
      workers.set(r.workerId, {
        workerId: r.workerId, name: (typeof r.name === "string" ? r.name : "").slice(0, 200), verifier: r.verifier, createdAt: Number(r.createdAt) || 0, revoked: r.revoked !== false, // ante la duda, revocado
        ...(ok ? { previousVerifier: r.previousVerifier, previousValidUntil: r.previousValidUntil } : {}),
      });
    }
  }
  return {
    createPairingCode(ttlMs = 10 * 60_000) {
      const code = randomBytes(5).toString("hex").toUpperCase();
      codes.set(sha256Hex(code), now() + ttlMs);
      return code;
    },
    pair(code, name) {
      const h = sha256Hex(String(code).trim().toUpperCase());
      const exp = codes.get(h);
      codes.delete(h); // un solo uso, también si estaba caducado
      if (exp === undefined) return { error: "Código de emparejamiento inválido o ya usado." };
      if (now() > exp) return { error: "El código de emparejamiento ha caducado." };
      const workerId = `w_${randomBytes(6).toString("hex")}`;
      const secret = randomBytes(32).toString("hex");
      workers.set(workerId, { workerId, name, verifier: deriveSigningKey(secret), createdAt: now(), revoked: false });
      return { workerId, secret };
    },
    revoke(workerId) {
      const w = workers.get(workerId);
      if (!w) return false;
      w.revoked = true;
      delete w.previousVerifier;
      delete w.previousValidUntil;
      return true;
    },
    rotate(workerId, graceMs = DEFAULT_GRACE_MS) {
      const w = workers.get(workerId);
      if (!w || w.revoked) return { error: "Worker desconocido o revocado: no se puede rotar su secreto." };
      if (!Number.isFinite(graceMs) || graceMs < 0 || graceMs > MAX_GRACE_MS) return { error: "El periodo de gracia debe estar entre 0 y 24 horas." };
      const secret = randomBytes(32).toString("hex");
      const graceUntil = now() + graceMs;
      // Una segunda rotación durante la gracia descarta el secreto más antiguo: solo hay dos secretos vigentes a la vez.
      if (graceMs > 0) { w.previousVerifier = w.verifier; w.previousValidUntil = graceUntil; } else { delete w.previousVerifier; delete w.previousValidUntil; }
      w.verifier = deriveSigningKey(secret);
      return { secret, graceUntil };
    },
    endGrace(workerId) {
      const w = workers.get(workerId);
      if (!w || w.previousVerifier === undefined) return false;
      delete w.previousVerifier;
      delete w.previousValidUntil;
      return true;
    },
    snapshot: () => [...workers.values()].map((w) => ({ ...w })),
    isRevoked: (id) => workers.get(id)?.revoked !== false,
    get: (id) => workers.get(id),
    list: () => [...workers.values()],
  };
}

export type VerifyFailure = "falta_cabecera" | "cabecera_ambigua" | "fuera_de_ventana" | "firma_invalida" | "worker_revocado" | "nonce_repetido" | "demasiadas_peticiones";
export type VerifyResult = { ok: true; workerId: string } | { ok: false; reason: VerifyFailure; message: string };
// Mensajes internos (registro/depuración). Hacia el exterior usa GENERIC_AUTH_ERROR: no se revela si el worker existe.
const MESSAGES: Record<VerifyFailure, string> = {
  falta_cabecera: "Petición sin firma completa.",
  cabecera_ambigua: "Cabecera de autenticación duplicada o ambigua.",
  fuera_de_ventana: "La marca de tiempo está fuera de la ventana permitida.",
  firma_invalida: "Firma inválida.",
  worker_revocado: "Este worker ha sido revocado.",
  nonce_repetido: "Petición repetida (nonce ya usado).",
  demasiadas_peticiones: "Demasiadas peticiones recientes.",
};
export const GENERIC_AUTH_ERROR = { code: "no_autorizado", message: "Petición no autorizada." } as const;
export const MAX_NONCES = 10_000;
const NONCE_FORMAT = /^[A-Za-z0-9_-]{1,128}$/;
const ID_FORMAT = /^[A-Za-z0-9_-]{1,64}$/;

export type VerifyRequest = { method: string; path: string; host?: string; headers: Record<string, string | string[] | undefined>; body?: string | Uint8Array };
export type Verifier = {
  verify(req: VerifyRequest): VerifyResult;
  /** Igual que verify, pero indica con qué secreto firmó el llamante (para firmar la respuesta con ese mismo secreto). */
  verifyFull(req: VerifyRequest): VerifyResult & { keyUsed?: "current" | "previous"; signingKey?: string; nonce?: string; timestamp?: number };
  /** Nonces vigentes (para persistir). Caducan solos: entradas con `exp` pasado se descartan al importar. */
  exportNonces(): { k: string; exp: number }[];
  importNonces(entries: readonly { k: string; exp: number }[]): number;
};

/**
 * Verificador genérico. `lookup` devuelve la clave de firma (hex) y si está revocado, o undefined si no existe.
 * Orden: primero la firma (con clave ficticia si el worker no existe), después ventana, revocación y nonce; así un
 * llamante sin secreto siempre recibe "firma_invalida" y no distingue existente/revocado/desconocido.
 */
export function createVerifier(opts: {
  lookup: (workerId: string) => { signingKey: string; revoked: boolean; previousKey?: string; previousValidUntil?: number } | undefined;
  now?: () => number;
  /** Rechaza peticiones firmadas antes de este instante (p. ej. el arranque del proceso): cierra el replay tras reinicio. */
  notBefore?: number;
  windowMs?: number;
  direction?: Direction;
  maxNonces?: number;
}): Verifier {
  const now = opts.now ?? Date.now;
  const windowMs = opts.windowMs ?? SIGNATURE_WINDOW_MS;
  const direction = opts.direction ?? "principal->worker";
  const maxNonces = opts.maxNonces ?? MAX_NONCES;
  const dummyKey = sha256Hex(randomBytes(16));
  const dummyKey2 = sha256Hex(randomBytes(16));
  // Map conserva el orden de inserción; la caducidad es t+2*ventana, casi monótona: se poda desde el principio, O(1) amortizado.
  const seen = new Map<string, number>();
  const header = (h: Record<string, string | string[] | undefined>, k: string) => {
    const v = h[k];
    return Array.isArray(v) ? v[0] : v;
  };
  const fail = (reason: VerifyFailure): VerifyResult => ({ ok: false, reason, message: MESSAGES[reason] });
  const verifyFull: Verifier["verifyFull"] = (req) => {
    const rawId = req.headers[H_WORKER], rawTs = req.headers[H_TIMESTAMP], rawNonce = req.headers[H_NONCE], rawSig = req.headers[H_SIGNATURE];
    // Una cabecera repetida es ambigua (¿cuál firma?): se rechaza en vez de quedarse con la primera.
    if ([rawId, rawTs, rawNonce, rawSig].some((h) => Array.isArray(h) && h.length !== 1)) return fail("cabecera_ambigua");
    const id = header(req.headers, H_WORKER), tsRaw = header(req.headers, H_TIMESTAMP);
    const nonce = header(req.headers, H_NONCE), sig = header(req.headers, H_SIGNATURE);
    if (!id || !tsRaw || !nonce || !sig) return fail("falta_cabecera");
    if (!ID_FORMAT.test(id) || !NONCE_FORMAT.test(nonce) || !/^\d{1,16}$/.test(tsRaw)) return fail("firma_invalida");
    const rec = opts.lookup(id);
    const ts = Number(tsRaw);
    const t = now();
    const parts = { direction, method: req.method, host: req.host ?? "", workerId: id, path: req.path, timestamp: ts, nonce, body: req.body ?? "" };
    // Se calculan siempre las dos firmas (actual y anterior) para no filtrar por tiempo si hay rotación en curso.
    const curKey = rec?.signingKey ?? dummyKey;
    const prevKey = rec?.previousKey ?? dummyKey2;
    const okCur = safeEqualHex(sign(curKey, parts), sig);
    const okPrev = safeEqualHex(sign(prevKey, parts), sig) && rec?.previousKey !== undefined && t <= (rec.previousValidUntil ?? -1);
    if (!rec || !(okCur || okPrev)) return fail("firma_invalida");
    if (Math.abs(t - ts) > windowMs || (opts.notBefore !== undefined && ts < opts.notBefore)) return fail("fuera_de_ventana");
    if (rec.revoked) return fail("worker_revocado");
    for (const [k, exp] of seen) { if (exp >= t) break; seen.delete(k); }
    const nk = `${id}:${nonce}`;
    if (seen.has(nk)) return fail("nonce_repetido");
    if (seen.size >= maxNonces) return fail("demasiadas_peticiones");
    seen.set(nk, t + windowMs * 2); // solo tras firma válida: no se llena la caché con basura
    return { ok: true, workerId: id, keyUsed: okCur ? "current" : "previous", signingKey: okCur ? curKey : prevKey, nonce, timestamp: ts };
  };
  return {
    verify(req) {
      const r = verifyFull(req);
      return r.ok ? { ok: true, workerId: r.workerId } : r;
    },
    verifyFull,
    exportNonces: () => [...seen].map(([k, exp]) => ({ k, exp })),
    importNonces(entries) {
      const t = now();
      let n = 0;
      for (const e of entries) {
        if (!e || typeof e.k !== "string" || e.k.length > 200 || !Number.isFinite(e.exp) || e.exp < t || e.exp > t + windowMs * 2 + 1000) continue;
        if (seen.size >= maxNonces) break;
        if (!seen.has(e.k)) { seen.set(e.k, e.exp); n++; }
      }
      // Map conserva inserción: reordenar por caducidad mantiene la poda desde el principio correcta.
      const ordered = [...seen].sort((a, b) => a[1] - b[1]);
      seen.clear();
      for (const [k, v] of ordered) seen.set(k, v);
      return n;
    },
  };
}

/** Verificador del principal respaldado por el registro (respeta revocación). */
export function createRegistryVerifier(registry: WorkerRegistry, opts: { now?: () => number; windowMs?: number; maxNonces?: number; notBefore?: number } = {}): Verifier {
  return createVerifier({
    ...opts,
    lookup: (id) => {
      const r = registry.get(id);
      return r ? { signingKey: r.verifier, revoked: r.revoked, previousKey: r.previousVerifier, previousValidUntil: r.previousValidUntil } : undefined;
    },
  });
}
