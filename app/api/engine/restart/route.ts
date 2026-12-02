import { NextResponse } from "next/server";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { EngineActionError, restartEngine } from "../../../../lib/engine/actions.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    return NextResponse.json(await restartEngine());
  } catch (error) {
    const status = error instanceof EngineActionError ? error.status : 500;
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo completar la acción del motor." }, { status });
  }
}
