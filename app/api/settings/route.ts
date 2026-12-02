import { fail, readJson } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { getSettings, updateSettings } from "../../../lib/settings.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await getSettings());
  } catch (error) {
    return fail(error, "No se pudieron leer los ajustes.");
  }
}

export async function PUT(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    return Response.json(await updateSettings(await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudieron guardar los ajustes.");
  }
}
