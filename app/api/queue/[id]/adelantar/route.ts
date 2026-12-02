import { fail } from "../../../../../lib/api.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";
import { advance } from "../../../../../lib/queue/scheduler.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Solo administración: el trabajo en espera pasa delante de la rotación (priority).
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    return Response.json(await advance((await params).id));
  } catch (error) {
    return fail(error, "No se pudo adelantar el trabajo.");
  }
}
