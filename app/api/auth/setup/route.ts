import { fail, readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { createUser, toPublic } from "../../../../lib/auth/users.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Crea el administrador principal. Solo desde este equipo (ventana de Nexusjutsu o desarrollo) y sin cuentas previas.
export async function POST(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  if (access.principal.kind !== "local" && access.principal.kind !== "dev") {
    return Response.json({ error: "La cuenta de administración principal solo se puede crear desde la ventana de Nexusjutsu en este equipo." }, { status: 403 });
  }
  try {
    const body = await readJson(request);
    const user = await createUser({ username: body.username, password: body.password, role: "admin" }, { first: true });
    return Response.json({ user: toPublic(user, true) }, { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear la cuenta de administración.");
  }
}
