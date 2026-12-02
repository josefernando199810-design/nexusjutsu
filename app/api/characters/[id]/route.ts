import { fail, readJson } from "../../../../lib/api.ts";
import { deleteCharacter, getCharacter, patchCharacter } from "../../../../lib/characters.ts";
import { apiAccess } from "../../../../lib/http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await getCharacter((await params).id));
  } catch (error) {
    return fail(error, "No se pudo leer el personaje.");
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await patchCharacter((await params).id, await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudo modificar el personaje.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    await deleteCharacter((await params).id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, "No se pudo borrar el personaje.");
  }
}
