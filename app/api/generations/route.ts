import { fail, readJson } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { createManual, listGenerations, parseFilters } from "../../../lib/library/generations.ts";
import { resumeWatchers } from "../../../lib/library/watcher.ts";
import { createFromRequest, failTool } from "../../../lib/tools/requests.ts";
import { resumeRuns } from "../../../lib/tools/runner.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const filters = parseFilters(new URL(request.url).searchParams);
    void resumeWatchers();
    void resumeRuns().catch(() => {});
    return Response.json(await listGenerations(access.principal, filters));
  } catch (error) {
    return fail(error, "No se pudo leer la biblioteca.");
  }
}

// multipart/form-data: crea y arranca una generación de las herramientas nuevas (espacio de trabajo).
// JSON: registro manual en la biblioteca (sin generar nada).
export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  if (/^multipart\/form-data/i.test(request.headers.get("Content-Type") ?? "")) {
    try {
      return Response.json(await createFromRequest(access.principal, request), { status: 202 });
    } catch (error) {
      return failTool(error, "No se pudo iniciar la generación.");
    }
  }
  try {
    return Response.json(await createManual(access.principal, await readJson(request)), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear el registro.");
  }
}
