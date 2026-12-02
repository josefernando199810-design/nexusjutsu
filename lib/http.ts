import { createHash, timingSafeEqual } from "node:crypto";
import { openAsBlob } from "node:fs";
import { mkdir, mkdtemp, open as openFile, rm, type FileHandle } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function validateJobId(id: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(id) || id.startsWith("http")) throw new HttpError(400, "ID de trabajo no válido.");
}

// NEXUSJUTSU_PASSWORD, y OPENJUTSU_PASSWORD por compatibilidad con instalaciones anteriores.
export const configuredPassword = () => process.env.NEXUSJUTSU_PASSWORD || process.env.OPENJUTSU_PASSWORD;
export const MIN_PASSWORD_LENGTH = 12;
export const PASSWORD_TOO_SHORT = `NEXUSJUTSU_PASSWORD debe tener al menos ${MIN_PASSWORD_LENGTH} caracteres. Elige una contraseña más larga y vuelve a empezar.`;

// Failed sign-ins back off per client: 5 free tries, then 1 s doubling to 5 min, forgotten after an hour without failures.
// Next fills X-Forwarded-For with the socket address only when the request has none, so its last entry names the client
// only behind a proxy or tunnel that appends it. Served directly, a client can forge it, so each client's free tries also
// count against one shared allowance.
const FREE_FAILURES = 5;
const SHARED_FREE_FAILURES = 20;
const MAX_DELAY = 5 * 60_000;
const FORGET_AFTER = 60 * 60_000;
const MAX_CLIENTS = 1000;
type Failures = { count: number; last: number };
// Proxy is bundled apart from the route handlers, so both keep their record on globalThis.
const { failures, shared } = ((globalThis as { [key: symbol]: unknown })[Symbol.for("openjutsu.failures")] ??=
  { failures: new Map(), shared: { count: 0, last: 0 } }) as { failures: Map<string, Failures>; shared: Failures };

function waitAfter(entry: Failures | undefined, free: number, now: number) {
  if (!entry || entry.count <= free || now - entry.last > FORGET_AFTER) return 0;
  return Math.max(0, entry.last + Math.min(1000 * 2 ** (entry.count - free - 1), MAX_DELAY) - now);
}

function recordFailure(client: string, now: number) {
  const entry = failures.get(client);
  const count = entry && now - entry.last <= FORGET_AFTER ? entry.count + 1 : 1;
  failures.delete(client);
  failures.set(client, { count, last: now });
  // Map order is oldest failure first, so expired and excess clients are at the front.
  for (const [key, { last }] of failures) {
    if (failures.size <= MAX_CLIENTS && now - last <= FORGET_AFTER) break;
    failures.delete(key);
  }
  if (count <= FREE_FAILURES) {
    shared.count = now - shared.last <= FORGET_AFTER ? shared.count + 1 : 1;
    shared.last = now;
  }
}

// Solo tailscale serve (o un proxy https equivalente) separa a los clientes: añade X-Forwarded-Proto: https y la IP real en
// X-Forwarded-For. Sin eso, X-Forwarded-For lo pone Next (la dirección de bucle local) o lo inventa un proceso local, así
// que todas esas peticiones cuentan como un único cliente "local".
const signInClient = (request: Request) =>
  request.headers.get("X-Forwarded-Proto")?.trim().toLowerCase() === "https" ? request.headers.get("X-Forwarded-For")?.split(",").at(-1)?.trim() ?? "" : "local";

const LOOPBACK_ADDRESS = /^(127\.\d+\.\d+\.\d+|::1|::ffff:127\.\d+\.\d+\.\d+|\[::1\])$/i;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * ¿La petición llegó a través de un proxy (tailscale serve, un túnel, nginx…)? Next rellena por su cuenta
 * X-Forwarded-For (con la dirección del socket, siempre de bucle local porque solo escuchamos en 127.0.0.1),
 * X-Forwarded-Proto (http) y X-Forwarded-Host (el Host) cuando no vienen, así que su mera presencia no basta: cuenta
 * como proxificada si alguna dirección de X-Forwarded-For no es de bucle local, si el esquema público es https, si
 * X-Forwarded-Host no es local o si trae la cabecera estándar Forwarded. Un proxy local que no añade nada de esto no se
 * puede distinguir (por eso, con cuentas creadas, ninguna petición sin sesión es administración).
 */
export function isProxied(request: Request) {
  const headers = request.headers;
  if (headers.has("Forwarded")) return true;
  if (headers.get("X-Forwarded-Proto")?.trim().toLowerCase() === "https") return true;
  const host = headers.get("X-Forwarded-Host");
  if (host !== null && !LOCAL_HOST.test(host.trim())) return true;
  const chain = headers.get("X-Forwarded-For");
  return chain !== null && chain.split(",").some((entry) => entry.trim() !== "" && !LOOPBACK_ADDRESS.test(entry.trim()));
}

/** Aviso de arranque fuera de la app de escritorio: con cuentas, sin token ni contraseña, el acceso depende de las sesiones. */
export function exposureWarning({ hasUsers, token, password }: { hasUsers: boolean; token: boolean; password: boolean }) {
  if (!hasUsers || token || password) return null;
  return "Aviso: hay cuentas creadas y Nexusjutsu se sirve sin el token de la app de escritorio ni NEXUSJUTSU_PASSWORD. "
    + "Ninguna petición sin sesión es administración: entra con tu cuenta en /entrar. No lo expongas detrás de un proxy sin revisar docs/SEGURIDAD.md.";
}

// Espera progresiva compartida por la contraseña Basic y el inicio de sesión de usuarios (/api/auth/login).
// Devuelve la respuesta 429 si este cliente (o el conjunto) debe esperar antes de volver a intentarlo.
export function signInThrottled(request: Request) {
  const now = performance.now();
  const wait = Math.max(waitAfter(failures.get(signInClient(request)), FREE_FAILURES, now), waitAfter(shared, SHARED_FREE_FAILURES, now));
  if (wait <= 0) return null;
  const seconds = Math.ceil(wait / 1000);
  return Response.json({ error: `Demasiados inicios de sesión fallidos. Inténtalo de nuevo en ${seconds} s.` }, {
    status: 429,
    headers: { "Retry-After": String(seconds), "Cache-Control": "no-store" },
  });
}

export function signInFailed(request: Request) {
  recordFailure(signInClient(request), performance.now());
}

export function signInSucceeded(request: Request) {
  failures.delete(signInClient(request));
}

// Desktop app: Electron starts the server with a random per-launch token and sends it as an HttpOnly, SameSite=Strict
// cookie (or, for its own health checks, a header). Other local users and processes can reach the port but not the token.
// Keep these names in step with electron/seguridad.ts.
export const SESSION_COOKIE = "nexusjutsu_session";
export const SESSION_HEADER = "X-Nexusjutsu-Session";

const digest = (value: string) => createHash("sha256").update(value).digest();

function sessionDenied(request: Request) {
  const expected = process.env.NEXUSJUTSU_SESSION_TOKEN;
  if (!expected) return null;
  const supplied = [request.headers.get(SESSION_HEADER) ?? ""];
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === SESSION_COOKIE) supplied.push(value.join("="));
  }
  // Hash first so the constant-time comparison never depends on the token's length.
  const wanted = digest(expected);
  let ok = false;
  for (const candidate of supplied) ok = timingSafeEqual(digest(candidate), wanted) || ok;
  if (ok) return null;
  return Response.json({ error: "Esta sesión de Nexusjutsu no es válida. Abre Nexusjutsu desde su acceso directo." }, { status: 403, headers: { "Cache-Control": "no-store" } });
}

export function authorize(request: Request) {
  const denied = authorizeHost(request);
  return denied ?? sessionDenied(request);
}

function authorizeHost(request: Request) {
  const password = configuredPassword();
  if (password) {
    const encoded = request.headers.get("Authorization")?.match(/^Basic\s+(\S+)$/i)?.[1] ?? "";
    // Refuse before comparing, or the answer to a correct guess would still leak at full speed.
    if (encoded) {
      const slowed = signInThrottled(request);
      if (slowed) return slowed;
    }
    const supplied = createHash("sha256").update(Buffer.from(encoded, "base64")).digest();
    const expected = createHash("sha256").update(`nexusjutsu:${password}`).digest();
    if (timingSafeEqual(supplied, expected)) {
      signInSucceeded(request);
    } else {
      // A request without credentials is the browser asking for the sign-in prompt, not a guess.
      if (encoded) signInFailed(request);
      return Response.json({ error: "Inicia sesión en Nexusjutsu." }, {
        status: 401,
        headers: { "WWW-Authenticate": 'Basic realm="Nexusjutsu", charset="UTF-8"', "Cache-Control": "no-store" },
      });
    }
  } else {
    // instrumentation.ts refuses to start password-free on a network address; this only stops DNS rebinding.
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
    const hosts = [new URL(request.url).host, request.headers.get("Host"), request.headers.get("X-Forwarded-Host")];
    if (hosts.some((host) => host !== null && !local.test(host))) {
      return Response.json({ error: "Define NEXUSJUTSU_PASSWORD antes de exponer Nexusjutsu fuera de localhost." }, { status: 403 });
    }
  }
  return null;
}

export const PASSWORD_REQUIRED = "Define NEXUSJUTSU_PASSWORD antes de servir Nexusjutsu en una dirección de red.";

// Any peer can fake a localhost Host header, so password-free use needs every listening socket on loopback or a local pipe.
export function loopbackOnly(addresses: (AddressInfo | string | null)[]) {
  return addresses.length > 0 && addresses.every((address) => typeof address === "string" || /^(127\.|::1$|::ffff:127\.)/.test(address?.address ?? ""));
}

// Protección CSRF de la API: Origin del mismo sitio y Sec-Fetch-Site propio. Detrás de un proxy (tailscale serve) el
// esquema público llega en X-Forwarded-Proto; si falta, basta con que el host del Origin coincida con Host.
export function crossOriginDenied(request: Request) {
  const url = new URL(request.url);
  const host = request.headers.get("Host") ?? url.host;
  const protocol = request.headers.get("X-Forwarded-Proto");
  const origin = request.headers.get("Origin");
  const site = request.headers.get("Sec-Fetch-Site");
  let sameOrigin = origin === null;
  if (!sameOrigin && (protocol === "http" || protocol === "https")) {
    sameOrigin = origin === new URL(`${protocol}://${host}`).origin;
  } else if (!sameOrigin && !protocol) {
    try {
      const parsed = new URL(origin!);
      sameOrigin = (parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.origin === origin
        && parsed.host === new URL(`${parsed.protocol}//${host}`).host;
    } catch {
      sameOrigin = false;
    }
  }
  if (!sameOrigin || (site !== null && site !== "same-origin" && site !== "none")) {
    return Response.json({ error: "No se permiten peticiones a la API desde otro origen." }, { status: 403 });
  }
  return null;
}

// Comprobación síncrona heredada (equipo local, desarrollo o contraseña Basic) sin cuentas de usuario.
// Las rutas usan requireAccess (lib/auth/access.ts), que además reconoce las sesiones de usuario y los roles.
export function apiAccess(request: Request) {
  return authorize(request) ?? crossOriginDenied(request);
}

// Total multipart body, including reference pictures and boundaries; the proxy separately caps each file at 500 MB.
export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;
const MAX_FIELD_BYTES = 1024 * 1024;
const MAX_HEADER_BYTES = 16 * 1024;
const MAX_FILES = 16;
const HEAD_BYTES = 12;

// Leading bytes of what ComfyUI's loaders read: MP4/MOV, MKV/WebM and AVI; PNG, JPEG and WebP.
export const VIDEO_SIGNATURE = /^(?:[^]{4}ftyp|\x1a\x45\xdf\xa3|RIFF[^]{4}AVI )/;
export const IMAGE_SIGNATURE = /^(?:\x89PNG\r\n\x1a\n|\xff\xd8\xff|RIFF[^]{4}WEBP)/;
export type FileCheck = { signature: RegExp; error: string };

// A file part already on disk, so it can be uploaded without reading it into memory.
export class StoredFile extends File {
  readonly path: string;

  constructor(blob: Blob, name: string, type: string, path: string) {
    super([blob], name, { type });
    this.path = path;
  }
}

// ComfyUI keeps the upload under its temp file's name, and Windows reserves device names even with an extension.
export function uploadName(name: string) {
  const safe = name.replace(/[^\w.\- ]+/g, "_").slice(-100).replace(/[. ]+$/, "") || "upload";
  return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(safe) ? `_${safe}` : safe;
}

type Part = { name: string; text?: Buffer[]; file?: { name: string; type: string; path: string; handle: FileHandle; head: Buffer; size: number; check?: FileCheck } };

// Streams a multipart body to temp files, checking each file's first bytes as they arrive. Call dispose() when done.
export async function readFormData(request: Request, checks: Record<string, FileCheck> = {}, limit = MAX_UPLOAD_BYTES) {
  const tooLarge = () => new HttpError(413, `Las subidas deben sumar como máximo ${Math.round(limit / 1024 / 1024)} MB.`);
  if (Number(request.headers.get("Content-Length")) > limit) throw tooLarge();
  const boundary = request.headers.get("Content-Type")?.match(/^multipart\/form-data\s*;.*?\bboundary=(?:"([^"]+)"|([^\s;]+))/i);
  if (!boundary || !request.body) throw new HttpError(400, "Envía la subida como multipart/form-data.");
  const malformed = () => new HttpError(400, "La subida no es un formulario multipart válido.");
  const delimiter = Buffer.from(`\r\n--${boundary[1] ?? boundary[2]}`);
  const dir = await mkdtemp(join(tmpdir(), "openjutsu-"));
  const dispose = () => rm(dir, { recursive: true, force: true });
  const reader = request.body.getReader();
  const form = new FormData();
  let part: Part | null = null;
  let size = 0;
  let fieldBytes = 0;
  let files = 0;

  const open = async (headers: string): Promise<Part> => {
    const disposition = headers.match(/^content-disposition:[ \t]*form-data(.*)$/im)?.[1] ?? "";
    const param = (key: string) => disposition.match(new RegExp(`;\\s*${key}=(?:"([^"]*)"|([^;\\s]+))`, "i"))?.slice(1).find((value) => value !== undefined);
    const name = param("name") ?? "";
    const filename = param("filename");
    if (filename === undefined) return { name, text: [] };
    if (++files > MAX_FILES) throw new HttpError(400, `Envía como máximo ${MAX_FILES} archivos.`);
    const path = join(dir, String(files), uploadName(filename));
    await mkdir(dirname(path));
    const type = headers.match(/^content-type:[ \t]*([^\r\n]*)$/im)?.[1].trim() ?? "";
    return { name, file: { name: filename, type, path, handle: await openFile(path, "wx"), head: Buffer.alloc(0), size: 0, check: Object.hasOwn(checks, name) ? checks[name] : undefined } };
  };
  const sniff = (file: NonNullable<Part["file"]>) => {
    if (file.check && !file.check.signature.test(file.head.toString("latin1"))) throw new HttpError(400, file.check.error);
    file.check = undefined;
  };
  const write = async ({ text, file }: Part, chunk: Buffer) => {
    if (text) {
      fieldBytes += chunk.length;
      if (fieldBytes > MAX_FIELD_BYTES) throw new HttpError(413, `Los campos del formulario deben sumar como máximo ${MAX_FIELD_BYTES / 1024 / 1024} MB.`);
      text.push(Buffer.from(chunk));
    } else if (file && chunk.length > 0) {
      if (file.head.length < HEAD_BYTES) file.head = Buffer.concat([file.head, chunk.subarray(0, HEAD_BYTES - file.head.length)]);
      if (file.head.length === HEAD_BYTES) sniff(file);
      file.size += chunk.length;
      await file.handle.write(chunk);
    }
  };
  const finish = async ({ name, text, file }: Part) => {
    if (text) form.append(name, Buffer.concat(text).toString("utf8"));
    if (!file) return;
    await file.handle.close();
    if (file.size > 0) sniff(file);
    form.append(name, new StoredFile(await openAsBlob(file.path), file.name, file.type, file.path));
  };

  try {
    // The leading line break lets the first boundary match the delimiter that ends every part.
    let buffer = Buffer.from("\r\n");
    let state: "preamble" | "next" | "headers" | "body" | "end" = "preamble";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw tooLarge();
      buffer = Buffer.concat([buffer, value]);
      for (let more = true; more;) {
        if (state === "preamble" || state === "body") {
          const at = buffer.indexOf(delimiter);
          // Without a delimiter, keep only the tail that could still start one.
          const end = at === -1 ? Math.max(0, buffer.length - delimiter.length + 1) : at;
          if (part) await write(part, buffer.subarray(0, end));
          buffer = buffer.subarray(at === -1 ? end : at + delimiter.length);
          if (at === -1) more = false;
          else {
            if (part) await finish(part);
            part = null;
            state = "next";
          }
        } else if (state === "next") {
          const mark = buffer.toString("latin1", 0, 2);
          if (mark.length < 2) more = false;
          else if (mark === "--") state = "end";
          else if (mark !== "\r\n") throw malformed();
          else {
            buffer = buffer.subarray(2);
            state = "headers";
          }
        } else if (state === "headers") {
          const at = buffer.indexOf("\r\n\r\n");
          if (at === -1) {
            if (buffer.length > MAX_HEADER_BYTES) throw malformed();
            more = false;
          } else {
            part = await open(buffer.toString("utf8", 0, at));
            buffer = buffer.subarray(at + 4);
            state = "body";
          }
        } else {
          buffer = Buffer.alloc(0);
          more = false;
        }
      }
    }
    if (state !== "end") throw malformed();
    return { form, dispose };
  } catch (error) {
    await reader.cancel().catch(() => {});
    await part?.file?.handle.close().catch(() => {});
    await dispose();
    throw error;
  }
}
