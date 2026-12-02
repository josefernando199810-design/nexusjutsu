import { NextResponse } from "next/server";
import { apiAccess } from "../../../lib/http.ts";
import { engineSnapshot } from "../../../lib/engine/actions.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return NextResponse.json(await engineSnapshot());
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo consultar el estado del motor." }, { status: 500 });
  }
}
