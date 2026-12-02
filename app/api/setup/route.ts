import { requireAccess } from "../../../lib/auth/access.ts";
import { MAX_CHARACTERS } from "../../../lib/advanced.ts";
import { JOB_KINDS, loadGraph } from "../../../lib/comfy.ts";
import { checkSetup, setupGraph, type SetupRequest } from "../../../lib/setup.ts";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const selection: SetupRequest = await request.json();
    if (!selection || !JOB_KINDS.includes(selection.kind)) return Response.json({ error: "Modo desconocido." }, { status: 400 });
    if ("pictures" in selection && (!Number.isInteger(selection.pictures) || selection.pictures < 1 || selection.pictures > MAX_CHARACTERS)) {
      return Response.json({ error: `Añade de 1 a ${MAX_CHARACTERS} fotos de personaje.` }, { status: 400 });
    }
    const graph = setupGraph(await loadGraph(selection.kind), selection);
    return Response.json(await checkSetup(graph));
  } catch {
    return Response.json({ error: "No se pudieron comprobar estos ajustes. Revísalos e inténtalo de nuevo." }, { status: 400 });
  }
}
