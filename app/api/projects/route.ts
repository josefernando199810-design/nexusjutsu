import { fail, readJson } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { createProject, listProjects } from "../../../lib/library/projects.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await listProjects(access.principal));
  } catch (error) {
    return fail(error, "No se pudieron leer los proyectos.");
  }
}

export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await createProject(access.principal, await readJson(request)), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear el proyecto.");
  }
}
