import { fail } from "../../../lib/api.ts";
import { createFromRequest, listCharacters } from "../../../lib/characters.ts";
import { apiAccess } from "../../../lib/http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await listCharacters());
  } catch (error) {
    return fail(error, "No se pudieron leer los personajes.");
  }
}

export async function POST(request: Request) {
  const denied = apiAccess(request);
  if (denied) return denied;
  try {
    return Response.json(await createFromRequest(request), { status: 201 });
  } catch (error) {
    return fail(error, "No se pudo crear el personaje.");
  }
}
