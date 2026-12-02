import { fail } from "../../../../../../lib/api.ts";
import { requireAccess } from "../../../../../../lib/auth/access.ts";
import { resolveFile } from "../../../../../../lib/library/generations.ts";
import { serveFile } from "../../../../../../lib/library/serve.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string; name: string }> }) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const { id, name } = await params;
    const found = await resolveFile(access.principal, id, name);
    if (!found) return Response.json({ error: "Esa generación no tiene ese archivo." }, { status: 404 });
    const download = new URL(request.url).searchParams.has("download");
    return await serveFile(request, found.path, found.file.name, download ? { "Content-Disposition": `attachment; filename="${found.file.name.replace(/[^\w.\- ]+/g, "_")}"` } : {});
  } catch (error) {
    return fail(error, "No se pudo leer el archivo.");
  }
}
