import { fail } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { queue } from "../../../lib/library/generations.ts";
import { resumeWatchers } from "../../../lib/library/watcher.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    void resumeWatchers();
    return Response.json(await queue(access.principal));
  } catch (error) {
    return fail(error, "No se pudo leer la cola.");
  }
}
