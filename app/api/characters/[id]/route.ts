import { fail, readJson } from "../../../../lib/api.ts";
import { deleteCharacter, getCharacterFor, patchCharacter } from "../../../../lib/characters.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await getCharacterFor(access.principal, (await params).id));
  } catch (error) {
    return fail(error, "No se pudo leer el personaje.");
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await patchCharacter(access.principal, (await params).id, await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudo modificar el personaje.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    await deleteCharacter(access.principal, (await params).id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, "No se pudo borrar el personaje.");
  }
}
