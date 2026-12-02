import { fail } from "../../../../../lib/api.ts";
import { HttpError } from "../../../../../lib/http.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";
import { getGenerationFor, isFinished } from "../../../../../lib/library/generations.ts";
import { cancelGeneration } from "../../../../../lib/library/watcher.ts";
import { cancelRun, isToolGeneration } from "../../../../../lib/tools/runner.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const generation = await getGenerationFor(access.principal, (await params).id);
    if (!isToolGeneration(generation)) return Response.json(await cancelGeneration(generation.id));
    if (isFinished(generation)) throw new HttpError(409, "Esta generación ya terminó; no se puede cancelar.");
    return Response.json(await cancelRun(generation.id));
  } catch (error) {
    return fail(error, "No se pudo cancelar la generación.");
  }
}
