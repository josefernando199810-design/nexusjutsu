import { fail } from "../../../../../lib/api.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";
import { getGeneration } from "../../../../../lib/library/generations.ts";
import { retryGeneration } from "../../../../../lib/library/record.ts";
import { retryToolGeneration } from "../../../../../lib/tools/requests.ts";
import { isToolGeneration } from "../../../../../lib/tools/runner.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const original = await getGeneration((await params).id);
    return Response.json(isToolGeneration(original) ? await retryToolGeneration(original) : await retryGeneration(original.id), { status: 202 });
  } catch (error) {
    return fail(error, "No se pudo repetir la generación.");
  }
}
