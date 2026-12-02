import { configuredPassword, crossOriginDenied } from "../http.ts";
import { identify, type Principal } from "./principal.ts";
import { hasUsers } from "./users.ts";

export type Access = { principal: Principal; response?: undefined } | { principal?: undefined; response: Response };

const noStore = { "Cache-Control": "no-store" };

/**
 * Acceso a una ruta de la API: exige un principal (equipo local, cuenta, contraseña Basic o desarrollo), la misma
 * protección CSRF de siempre y, con `admin: true`, el rol de administración.
 * Uso: `const access = await requireAccess(request); if (access.response) return access.response;`
 */
export async function requireAccess(request: Request, { admin = false }: { admin?: boolean } = {}): Promise<Access> {
  const { principal, denied } = await identify(request);
  if (!principal) {
    // Sin cuentas creadas, o con contraseña Basic, se responde exactamente como antes.
    if (configuredPassword() || !(await hasUsers())) return { response: denied! };
    return { response: Response.json({ error: "Tu sesión ha terminado. Vuelve a iniciar sesión." }, { status: 401, headers: noStore }) };
  }
  const foreign = crossOriginDenied(request);
  if (foreign) return { response: foreign };
  if (admin && principal.role !== "admin") {
    return { response: Response.json({ error: "Solo una cuenta de administración puede hacer esto." }, { status: 403, headers: noStore }) };
  }
  return { principal };
}
