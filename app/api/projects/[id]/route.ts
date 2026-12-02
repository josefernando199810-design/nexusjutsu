import { fail, readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { deleteProject, getProjectFor, renameProject } from "../../../../lib/library/projects.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await getProjectFor(access.principal, (await params).id));
  } catch (error) {
    return fail(error, "No se pudo leer el proyecto.");
  }
}

export async function PATCH(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await renameProject(access.principal, (await params).id, await readJson(request)));
  } catch (error) {
    return fail(error, "No se pudo modificar el proyecto.");
  }
}

export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    await deleteProject(access.principal, (await params).id);
    return Response.json({ ok: true });
  } catch (error) {
    return fail(error, "No se pudo borrar el proyecto.");
  }
}
