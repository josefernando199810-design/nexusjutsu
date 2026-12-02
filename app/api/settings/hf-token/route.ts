import { fail, readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { clearHfToken, saveHfToken } from "../../../../lib/models/hf-token.ts";
import { dataDir } from "../../../../lib/store/index.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// El token solo se escribe y se borra aquí; nunca se devuelve (GET /api/settings solo dice si hay uno).
export async function PUT(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const body = (await readJson(request)) as { token?: unknown } | null;
    const user = await saveHfToken(dataDir(), body?.token);
    return Response.json({ hasHfToken: true, user });
  } catch (error) {
    return fail(error, "No se pudo guardar el token.");
  }
}

export async function DELETE(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    await clearHfToken(dataDir());
    return Response.json({ hasHfToken: false });
  } catch (error) {
    return fail(error, "No se pudo olvidar el token.");
  }
}
