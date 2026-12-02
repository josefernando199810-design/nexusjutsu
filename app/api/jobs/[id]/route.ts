import { HttpError } from "../../../../lib/http.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { assertJobVisible } from "../../../../lib/library/generations.ts";
import { NextResponse } from "next/server";
import { getJob, publicJob } from "../../../../lib/comfy.ts";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id } = await params;
    await assertJobVisible(access.principal, id);
    return NextResponse.json(publicJob(await getJob(id)));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo comprobar el trabajo." }, { status: error instanceof HttpError ? error.status : 502 });
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id } = await params;
    await assertJobVisible(access.principal, id);
    const job = await getJob(id);
    return NextResponse.json(publicJob(await job.cancel()));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudo cancelar el trabajo." }, { status: error instanceof HttpError ? error.status : 502 });
  }
}
