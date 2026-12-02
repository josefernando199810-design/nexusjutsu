import { fail } from "../../../../../lib/api.ts";
import { HttpError } from "../../../../../lib/http.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";
import { getGenerationFor } from "../../../../../lib/library/generations.ts";
import { retryGeneration } from "../../../../../lib/library/record.ts";
import { retryToolGeneration } from "../../../../../lib/tools/requests.ts";
import { isToolGeneration } from "../../../../../lib/tools/runner.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const original = await getGenerationFor(access.principal, (await params).id);
    if (isToolGeneration(original)) return Response.json(await retryToolGeneration(access.principal, original), { status: 202 });
    // Repetir un trabajo heredado lo envía al modo clásico (POST /api/jobs), que es solo de administración.
    if (access.principal.role !== "admin") throw new HttpError(403, "Solo una cuenta de administración puede repetir trabajos del modo clásico.");
    return Response.json(await retryGeneration(access.principal, original.id), { status: 202 });
  } catch (error) {
    return fail(error, "No se pudo repetir la generación.");
  }
}
