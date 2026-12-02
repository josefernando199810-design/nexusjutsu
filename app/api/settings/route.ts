import { fail, readJson } from "../../../lib/api.ts";
import { apiAccess } from "../../../lib/http.ts";
import { getSettings, updateSettings } from "../../../lib/settings.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await getSettings());
  } catch (error) {
    return fail(error, "No se pudieron leer los ajustes.");
  }
}

export async function PUT(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await updateSettings(await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudieron guardar los ajustes.");
  }
}
