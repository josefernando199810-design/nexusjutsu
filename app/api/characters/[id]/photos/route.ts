import { fail } from "../../../../../lib/api.ts";
import { addPhotosFromRequest } from "../../../../../lib/characters.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await addPhotosFromRequest(access.principal, (await params).id, request), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudieron guardar las fotos.");
  }
}
