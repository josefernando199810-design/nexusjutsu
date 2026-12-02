import { fail } from "../../../lib/api.ts";
import { createFromRequest, listCharacters } from "../../../lib/characters.ts";
import { requireAccess } from "../../../lib/auth/access.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await listCharacters(access.principal));
  } catch (error) {
    return fail(error, "No se pudieron leer los personajes.");
  }
}

export async function POST(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  try {
    return Response.json(await createFromRequest(access.principal, request), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear el personaje.");
  }
}
