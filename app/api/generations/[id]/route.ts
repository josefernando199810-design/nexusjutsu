import { fail, readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { deleteGeneration, getGenerationFor, patchGeneration } from "../../../../lib/library/generations.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await getGenerationFor(access.principal, (await params).id));
  } catch (error) {
    return fail(error, "No se pudo leer la generación.");
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await patchGeneration(access.principal, (await params).id, await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudo modificar la generación.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    await deleteGeneration((await getGenerationFor(access.principal, (await params).id)).id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, "No se pudo borrar la generación.");
  }
}
