import { NextResponse } from "next/server";
import { requireAccess } from "../../../lib/auth/access.ts";
import { engineSnapshot } from "../../../lib/engine/actions.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    return NextResponse.json(await engineSnapshot());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo consultar el estado del motor." }, { status: 500 });
  }
}
