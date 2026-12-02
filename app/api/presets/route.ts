import { requireAccess } from "../../../lib/auth/access.ts";
import { NextResponse } from "next/server";
import { listTonePresets } from "../../../lib/comfy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  return NextResponse.json({ tone: await listTonePresets() });
}
