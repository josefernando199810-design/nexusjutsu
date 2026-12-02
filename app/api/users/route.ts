import { fail, readJson } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { createUser, publicUsers, toPublic } from "../../../lib/auth/users.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    return Response.json(await publicUsers(), { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error, "No se pudieron leer las cuentas.");
  }
}

// No hay registro abierto: solo la administración crea cuentas, siempre con contraseña temporal (se cambia al entrar).
export async function POST(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const body = await readJson(request);
    const user = await createUser({ username: body.username, password: body.password, role: body.role ?? "guest" }, { temporary: true });
    return Response.json(toPublic(user), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear la cuenta.");
  }
}
