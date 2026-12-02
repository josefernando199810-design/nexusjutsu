import { fail } from "../../../../../../lib/api.ts";
import { photoPath, removePhoto } from "../../../../../../lib/characters.ts";
import { apiAccess } from "../../../../../../lib/http.ts";
import { serveFile } from "../../../../../../lib/library/serve.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; file: string }> };

export async function GET(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    const { id, file } = await params;
    return await serveFile(request, await photoPath(id, file), file);
  } catch (error) {
    return fail(error, "No se pudo leer la foto.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    const { id, file } = await params;
    return Response.json(await removePhoto(id, file));
  } catch (error) {
    return fail(error, "No se pudo borrar la foto.");
  }
}
