import { fail, readJson } from "../../../lib/api.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { createPreset, listPresets, validateTool } from "../../../lib/user-presets.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Configuraciones con nombre de cada herramienta. ?tool= filtra. Invitado: las suyas y las recomendadas; administrador: todas.
export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    const tool = new URL(request.url).searchParams.get("tool");
    const presets = await listPresets(access.principal, tool ? validateTool(tool) : undefined);
    return Response.json({ role: access.principal.role, presets }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return fail(error, "No se pudieron leer las configuraciones.");
  }
}

// {tool, name, params}
export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await createPreset(access.principal, await readJson(request)), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo guardar la configuración.");
  }
}
