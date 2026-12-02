import { fail, readJson, validateRecordId } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { deletePreset, updatePreset } from "../../../../lib/user-presets.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

// {name?, params?}. Una configuración ajena responde 404.
export async function PATCH(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id } = await params;
    validateRecordId(id);
    return Response.json(await updatePreset(access.principal, id, await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudo guardar la configuración.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id } = await params;
    validateRecordId(id);
    await deletePreset(access.principal, id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, "No se pudo eliminar la configuración.");
  }
}
