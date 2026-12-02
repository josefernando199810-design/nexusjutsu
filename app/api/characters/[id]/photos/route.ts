import { fail } from "../../../../../lib/api.ts";
import { addPhotosFromRequest } from "../../../../../lib/characters.ts";
import { apiAccess } from "../../../../../lib/http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await addPhotosFromRequest((await params).id, request), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudieron guardar las fotos.");
  }
}
