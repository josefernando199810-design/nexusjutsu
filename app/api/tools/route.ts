import { fail } from "../../../lib/api.ts";
import { apiAccess } from "../../../lib/http.ts";
import { getTools } from "../../../lib/tools.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await getTools());
  } catch (error) {
    return fail(error, "No se pudo leer la lista de herramientas.");
  }
}
