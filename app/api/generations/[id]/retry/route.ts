import { fail } from "../../../../../lib/api.ts";
import { apiAccess } from "../../../../../lib/http.ts";
import { retryGeneration } from "../../../../../lib/library/record.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await retryGeneration((await params).id), { status: 202 });
  } catch (error) {
    return fail(error, "No se pudo repetir la generación.");
  }
}
