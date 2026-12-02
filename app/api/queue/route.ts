import { fail } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { resumeWatchers } from "../../../lib/library/watcher.ts";
import { queueEntries } from "../../../lib/queue/scheduler.ts";
import { resumeRuns } from "../../../lib/tools/runner.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Trabajos visibles para el principal; los que esperan llevan position, total y etaSeconds de la cola global (fase 6).
export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    void resumeWatchers();
    void resumeRuns().catch(() => {});
    return Response.json(await queueEntries(access.principal));
  } catch (error) {
    return fail(error, "No se pudo leer la cola.");
  }
}
