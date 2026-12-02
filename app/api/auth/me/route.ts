import { requireAccess } from "../../../../lib/auth/access.ts";
import { getUser, hasUsers } from "../../../../lib/auth/users.ts";
import { fail } from "../../../../lib/api.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Quién soy y si ya hay cuentas creadas (para el menú de cuenta y el asistente de Usuarios).
export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { principal } = access;
    const user = principal.userId ? await getUser(principal.userId) : null;
    return Response.json(
      { principal, hasUsers: await hasUsers(), mustChangePassword: principal.kind === "user" && user?.mustChangePassword === true },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return fail(error, "No se pudo leer la sesión.");
  }
}
