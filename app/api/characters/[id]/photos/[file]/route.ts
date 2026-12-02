import { fail } from "../../../../../../lib/api.ts";
import { photoPath, removePhoto } from "../../../../../../lib/characters.ts";
import { requireAccess } from "../../../../../../lib/auth/access.ts";
import { serveFile } from "../../../../../../lib/library/serve.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; file: string }> };

export async function GET(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id, file } = await params;
    return await serveFile(request, await photoPath(access.principal, id, file), file);
  } catch (error) {
    return fail(error, "No se pudo leer la foto.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id, file } = await params;
    return Response.json(await removePhoto(access.principal, id, file));
  } catch (error) {
    return fail(error, "No se pudo borrar la foto.");
  }
}
