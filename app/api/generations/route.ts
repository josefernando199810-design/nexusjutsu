import { fail, readJson } from "../../../lib/api.ts";
import { apiAccess } from "../../../lib/http.ts";
import { createManual, listGenerations, parseFilters } from "../../../lib/library/generations.ts";
import { resumeWatchers } from "../../../lib/library/watcher.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    const filters = parseFilters(new URL(request.url).searchParams);
    void resumeWatchers();
    return Response.json(await listGenerations(filters));
  } catch (error) {
    return fail(error, "No se pudo leer la biblioteca.");
  }
}

export async function POST(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await createManual(await readJson(request)), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear el registro.");
  }
}
