import { requireAccess } from "../../../../lib/auth/access.ts";
import { detectFromRequest, failTool } from "../../../../lib/tools/requests.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Detecta las personas de un vídeo con SAM 3.1 (multipart: input.video o ref.video, tool y params como al generar).
export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await detectFromRequest(access.principal, request), { status: 202 });
  } catch (error) {
    return failTool(error, "No se pudo detectar a las personas.");
  }
}
