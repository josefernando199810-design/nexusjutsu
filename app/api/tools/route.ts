import { fail } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { getTools } from "../../../lib/tools.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await getTools());
  } catch (error) {
    return fail(error, "No se pudo leer la lista de herramientas.");
  }
}
