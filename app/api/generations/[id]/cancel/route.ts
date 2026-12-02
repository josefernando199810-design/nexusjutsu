import { fail } from "../../../../../lib/api.ts";
import { apiAccess } from "../../../../../lib/http.ts";
import { cancelGeneration } from "../../../../../lib/library/watcher.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await cancelGeneration((await params).id));
  } catch (error) {
    return fail(error, "No se pudo cancelar la generación.");
  }
}
