import { NextResponse } from "next/server";
import { apiAccess } from "../../../../lib/http.ts";
import { EngineActionError, installEngineInBackground } from "../../../../lib/engine/actions.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Lanza la instalación en segundo plano y responde al instante; el progreso se consulta con GET /api/engine.
export async function POST(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return NextResponse.json(await installEngineInBackground());
  } catch (error) {
    const status = error instanceof EngineActionError ? error.status : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo completar la acción del motor." }, { status });
  }
}
