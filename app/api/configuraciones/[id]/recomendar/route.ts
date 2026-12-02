import { fail, validateRecordId } from "../../../../../lib/api.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";
import { recommendPreset, unrecommendPreset } from "../../../../../lib/user-presets.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

// Solo administración. POST marca como recomendada (la de un invitado se copia con ownerId null); DELETE la desmarca.
export async function POST(request: Request, { params }: Context) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const { id } = await params;
    validateRecordId(id);
    return Response.json(await recommendPreset(access.principal, id));
  } catch (error) {
    return fail(error, "No se pudo recomendar la configuración.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const { id } = await params;
    validateRecordId(id);
    return Response.json(await unrecommendPreset(access.principal, id));
  } catch (error) {
    return fail(error, "No se pudo quitar la recomendación.");
  }
}
