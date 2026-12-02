import { HttpError, readFormData } from "../../../lib/http.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import type { Principal } from "../../../lib/auth/principal.ts";
import { NextResponse } from "next/server";
import { FILE_CHECKS, submitForm } from "../../../lib/jobs.ts";
import { recordSubmission } from "../../../lib/library/record.ts";

export const runtime = "nodejs";

// Las subidas se transmiten a archivos temporales, así que el límite acota el disco, no la memoria.
const MAX_UPLOADS = 3;
let uploads = 0;

export async function POST(request: Request) {
  // Modo clásico (flujo A): solo administración.
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  if (uploads >= MAX_UPLOADS) return NextResponse.json({ error: "Hay otra subida en curso. Inténtalo de nuevo en unos instantes." }, { status: 429, headers: { "Retry-After": "5" } });
  uploads++;
  try {
    return await submitJob(access.principal, request);
  } finally {
    uploads--;
  }
}

function invalid(error: unknown) {
  return NextResponse.json({ error: error instanceof Error ? error.message : "Petición no válida." }, { status: error instanceof HttpError ? error.status : 400 });
}

async function submitJob(principal: Principal, request: Request) {
  let upload: Awaited<ReturnType<typeof readFormData>>;
  try {
    upload = await readFormData(request, FILE_CHECKS);
  } catch (error) {
    return invalid(error);
  }
  try {
    const { job, kind } = await submitForm(upload.form);
    // El trabajo ya está en ComfyUI: si la biblioteca falla, el usuario sigue viendo su progreso y el aviso queda en el registro del servidor.
    const generation = await recordSubmission(principal, kind, upload.form, job).catch((error) => {
      console.error("No se pudo registrar la generación en la biblioteca.", error);
      return null;
    });
    return NextResponse.json({ ...job, generationId: generation?.id ?? null }, { status: 202 });
  } catch (error) {
    return invalid(error);
  } finally {
    await upload.dispose();
  }
}
