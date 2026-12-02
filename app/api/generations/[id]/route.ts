import { fail, readJson } from "../../../../lib/api.ts";
import { apiAccess } from "../../../../lib/http.ts";
import { deleteGeneration, getGeneration, patchGeneration } from "../../../../lib/library/generations.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await getGeneration((await params).id));
  } catch (error) {
    return fail(error, "No se pudo leer la generación.");
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await patchGeneration((await params).id, await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudo modificar la generación.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    await deleteGeneration((await params).id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, "No se pudo borrar la generación.");
  }
}
