import { authorize, configuredPassword } from "../http.ts";
import { findSession, sessionToken } from "./sessions.ts";
import { getUser, primaryAdmin, type Role } from "./users.ts";

// Quién hace la petición. Ver docs/DISENO_MULTIUSUARIO.md, «Identidad: Principal».
export type Principal = { kind: "local" | "user" | "password" | "dev"; role: Role; userId: string | null; username: string | null };

async function userPrincipal(request: Request): Promise<Principal | null> {
  const token = sessionToken(request);
  if (!token) return null;
  const session = await findSession(token);
  if (!session) return null;
  const user = await getUser(session.userId);
  if (!user || user.disabled) return null;
  return { kind: "user", role: user.role, userId: user.id, username: user.username };
}

/**
 * Resuelve el principal y, si no lo hay, la respuesta heredada que habría dado authorize() (401 de Basic o 403).
 * Orden: token de Electron, cookie de usuario, contraseña Basic, desarrollo en localhost.
 * Los modos sin cuenta pasan por authorize() tal cual, así que conservan su comportamiento anterior (incluida la
 * comprobación de Host local); la cookie de usuario no la necesita porque el navegador solo la envía a su sitio.
 */
export async function identify(request: Request): Promise<{ principal: Principal | null; denied: Response | null }> {
  const denied = authorize(request);
  if (!denied && process.env.NEXUSJUTSU_SESSION_TOKEN) {
    const primary = await primaryAdmin();
    return { principal: { kind: "local", role: "admin", userId: primary?.id ?? null, username: primary?.username ?? null }, denied: null };
  }
  const user = await userPrincipal(request);
  if (user) return { principal: user, denied: null };
  if (!denied) return { principal: { kind: configuredPassword() ? "password" : "dev", role: "admin", userId: null, username: null }, denied: null };
  return { principal: null, denied };
}

export async function getPrincipal(request: Request): Promise<Principal | null> {
  return (await identify(request)).principal;
}
