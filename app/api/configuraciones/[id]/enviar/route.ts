import { fail, validateRecordId } from "../../../../../lib/api.ts";
import { requireAccess } from "../../../../../lib/auth/access.ts";
import { submitPreset } from "../../../../../lib/user-presets.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

// El invitado envía una de sus configuraciones al administrador, que decide si la recomienda.
export async function POST(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id } = await params;
    validateRecordId(id);
    return Response.json(await submitPreset(access.principal, id));
  } catch (error) {
    return fail(error, "No se pudo enviar la configuración.");
  }
}
