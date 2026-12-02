import { fail } from "../../../../lib/api.ts";
import { clearedSessionCookie, deleteSession, sessionToken } from "../../../../lib/auth/sessions.ts";
import { crossOriginDenied } from "../../../../lib/http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Borra la sesión de usuario de esta petición (si la hay) y la cookie. No exige principal: una sesión ya caducada
// también debe poder cerrarse; la comprobación de origen evita que otra web cierre la sesión.
export async function POST(request: Request) {
  const foreign = crossOriginDenied(request);
  if (foreign) return foreign;
  try {
    const token = sessionToken(request);
    if (token) await deleteSession(token);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store", "Set-Cookie": clearedSessionCookie(request) } });
  } catch (error) {
    return fail(error, "No se pudo cerrar la sesión.");
  }
}
