import { authorize, configuredPassword, isProxied } from "../http.ts";
import { findSession, sessionToken } from "./sessions.ts";
import { getUser, hasUsers, primaryAdmin, type Role, type User } from "./users.ts";

// Quién hace la petición. Ver docs/DISENO_MULTIUSUARIO.md, «Identidad: Principal».
export type Principal = { kind: "local" | "user" | "password" | "dev"; role: Role; userId: string | null; username: string | null };

async function userPrincipal(request: Request): Promise<{ principal: Principal; user: User } | null> {
  const token = sessionToken(request);
  if (!token) return null;
  const session = await findSession(token);
  if (!session) return null;
  const user = await getUser(session.userId);
  if (!user || user.disabled) return null;
  return { principal: { kind: "user", role: user.role, userId: user.id, username: user.username }, user };
}

const proxiedDenied = () => Response.json(
  { error: "Define NEXUSJUTSU_PASSWORD o crea las cuentas antes de exponer Nexusjutsu a través de un proxy." },
  { status: 403, headers: { "Cache-Control": "no-store" } },
);

/**
 * Resuelve el principal y, si no lo hay, la respuesta heredada que habría dado authorize() (401 de Basic o 403).
 * Orden: token de Electron, cookie de usuario, contraseña Basic, desarrollo en localhost (solo sin cuentas y sin proxy).
 * Los modos sin cuenta pasan por authorize() tal cual, así que conservan su comportamiento anterior (incluida la
 * comprobación de Host local); la cookie de usuario no la necesita porque el navegador solo la envía a su sitio.
 */
export async function identify(request: Request): Promise<{ principal: Principal | null; denied: Response | null; user?: User }> {
  const denied = authorize(request);
  if (!denied && process.env.NEXUSJUTSU_SESSION_TOKEN) {
    const primary = await primaryAdmin();
    return { principal: { kind: "local", role: "admin", userId: primary?.id ?? null, username: primary?.username ?? null }, denied: null };
  }
  const user = await userPrincipal(request);
  if (user) return { principal: user.principal, denied: null, user: user.user };
  if (!denied && configuredPassword()) return { principal: { kind: "password", role: "admin", userId: null, username: null }, denied: null };
  // Desarrollo (sin token ni contraseña): solo mientras no haya cuentas y la petición no llegue por un proxy. Con cuentas,
  // quien no tiene sesión no es nadie (se le pide entrar), así que un proxy delante no regala la administración.
  if (!denied && !isProxied(request) && !(await hasUsers())) return { principal: { kind: "dev", role: "admin", userId: null, username: null }, denied: null };
  return { principal: null, denied: denied ?? proxiedDenied() };
}

export async function getPrincipal(request: Request): Promise<Principal | null> {
  return (await identify(request)).principal;
}
