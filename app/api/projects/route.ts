import { fail, readJson } from "../../../lib/api.ts";
import { apiAccess } from "../../../lib/http.ts";
import { createProject, listProjects } from "../../../lib/library/projects.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await listProjects());
  } catch (error) {
    return fail(error, "No se pudieron leer los proyectos.");
  }
}

export async function POST(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await createProject(await readJson(request)), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear el proyecto.");
  }
}
