import { fail } from "../../../../../lib/api.ts";
import { apiAccess } from "../../../../../lib/http.ts";
import { getGeneration } from "../../../../../lib/library/generations.ts";
import { retryGeneration } from "../../../../../lib/library/record.ts";
import { retryToolGeneration } from "../../../../../lib/tools/requests.ts";
import { isToolGeneration } from "../../../../../lib/tools/runner.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    const original = await getGeneration((await params).id);
    return Response.json(isToolGeneration(original) ? await retryToolGeneration(original) : await retryGeneration(original.id), { status: 202 });
  } catch (error) {
    return fail(error, "No se pudo repetir la generación.");
  }
}
