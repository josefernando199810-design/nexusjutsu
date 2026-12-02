import { readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { checkTool, failTool, type MediaHint } from "../../../../lib/tools/requests.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Comprueba ANTES de generar: modelo elegido, avisos de memoria con sugerencias y si hará falta traducir.
export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const body = await readJson(request);
    const media = (body.media && typeof body.media === "object" ? body.media : {}) as Record<string, unknown>;
    const hint: MediaHint = {};
    for (const key of ["width", "height", "seconds", "frames", "fps"] as const) {
      const value = Number(media[key]);
      if (Number.isFinite(value) && value > 0) hint[key] = value;
    }
    const params = body.params && typeof body.params === "object" ? JSON.stringify(body.params) : body.params;
    return Response.json(await checkTool({ ...body, params }, hint));
  } catch (error) {
    return failTool(error, "No se pudo comprobar la generación.");
  }
}
