import { createHash, randomBytes } from "node:crypto";
import { list, mutate, update } from "../store/index.ts";

// Sesiones de usuario (db/sessions.json). La cookie lleva 32 bytes aleatorios en base64url; en disco solo se guarda
// su sha256, así que una copia del archivo no sirve para entrar.
export type Session = { id: string; userId: string; createdAt: string; lastSeenAt: string; expiresAt: string };

export const USER_COOKIE = "nexusjutsu_user";
export const SESSION_MAX_AGE = 30 * 24 * 60 * 60_000;
export const SESSION_IDLE = 7 * 24 * 60 * 60_000;
// lastSeenAt se reescribe como mucho cada 5 minutos por sesión, no en cada petición.
export const TOUCH_EVERY = 5 * 60_000;
export const MAX_SESSIONS_PER_USER = 10;

const COLLECTION = "sessions";
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

const expired = (session: Session, now: number) =>
  Date.parse(session.expiresAt) <= now || now - Date.parse(session.lastSeenAt) >= SESSION_IDLE;

/** Crea una sesión y devuelve el token para la cookie. Aprovecha para limpiar las caducadas y las que sobran. */
export async function createSession(userId: string, now = Date.now()) {
  const token = randomBytes(32).toString("base64url");
  const stamp = new Date(now).toISOString();
  await mutate<Session>(COLLECTION, (sessions) => {
    for (let i = sessions.length - 1; i >= 0; i--) if (expired(sessions[i], now)) sessions.splice(i, 1);
    sessions.push({ id: hash(token), userId, createdAt: stamp, lastSeenAt: stamp, expiresAt: new Date(now + SESSION_MAX_AGE).toISOString() });
    // Como mucho MAX_SESSIONS_PER_USER por cuenta: se cierran las más antiguas (el orden del archivo es el de creación).
    const own = sessions.filter((session) => session.userId === userId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const old of own.slice(0, Math.max(0, own.length - MAX_SESSIONS_PER_USER))) sessions.splice(sessions.indexOf(old), 1);
  });
  return token;
}

/** Devuelve la sesión válida de este token (y actualiza lastSeenAt con moderación) o null. */
export async function findSession(token: string, now = Date.now()) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const id = hash(token);
  const session = (await list<Session>(COLLECTION)).find((item) => item.id === id);
  if (!session) return null;
  if (expired(session, now)) {
    await deleteSession(token);
    return null;
  }
  if (now - Date.parse(session.lastSeenAt) >= TOUCH_EVERY) await update<Session>(COLLECTION, id, { lastSeenAt: new Date(now).toISOString() });
  return session;
}

export async function deleteSession(token: string) {
  const id = hash(token);
  await mutate<Session>(COLLECTION, (sessions) => {
    const index = sessions.findIndex((item) => item.id === id);
    if (index !== -1) sessions.splice(index, 1);
  });
}

export async function deleteUserSessions(userId: string) {
  await mutate<Session>(COLLECTION, (sessions) => {
    for (let i = sessions.length - 1; i >= 0; i--) if (sessions[i].userId === userId) sessions.splice(i, 1);
  });
}

export async function purgeExpiredSessions(now = Date.now()) {
  await mutate<Session>(COLLECTION, (sessions) => {
    for (let i = sessions.length - 1; i >= 0; i--) if (expired(sessions[i], now)) sessions.splice(i, 1);
  });
}

/** Valor de la cookie de usuario en la petición, si la trae. */
export function sessionToken(request: Request) {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [name, ...value] = part.trim().split("=");
    if (name === USER_COOKIE) return value.join("=");
  }
  return null;
}

// Secure solo cuando la petición llegó por https (tailscale serve lo indica en X-Forwarded-Proto).
const secure = (request: Request) =>
  (request.headers.get("X-Forwarded-Proto") ?? new URL(request.url).protocol.replace(":", "")) === "https" ? "; Secure" : "";

export function sessionCookie(request: Request, token: string) {
  return `${USER_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE / 1000}${secure(request)}`;
}

export function clearedSessionCookie(request: Request) {
  return `${USER_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure(request)}`;
}
