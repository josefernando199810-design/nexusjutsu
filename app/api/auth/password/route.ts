import { fail, readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { verifyPassword } from "../../../../lib/auth/passwords.ts";
import { createSession, sessionCookie } from "../../../../lib/auth/sessions.ts";
import { getUser, updateUser } from "../../../../lib/auth/users.ts";
import { signInFailed, signInSucceeded, signInThrottled } from "../../../../lib/http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Cambia la contraseña de la propia cuenta (pide la actual). Cierra todas sus sesiones y abre una nueva para esta.
export async function PUT(request: Request) {
  const access = await requireAccess(request);
  if (access.response) return access.response;
  const { principal } = access;
  if (!principal.userId) return Response.json({ error: "Esta sesión no tiene una cuenta de usuario. Crea primero la cuenta de administración en Usuarios." }, { status: 400 });
  const slowed = signInThrottled(request);
  if (slowed) return slowed;
  try {
    const body = await readJson(request);
    const user = await getUser(principal.userId);
    if (!user) return Response.json({ error: "No se encontró tu cuenta." }, { status: 404 });
    if (typeof body.current !== "string" || !(await verifyPassword(body.current, user.passwordHash))) {
      signInFailed(request);
      return Response.json({ error: "La contraseña actual no es correcta." }, { status: 400 });
    }
    signInSucceeded(request);
    await updateUser(user.id, user.id, { password: body.password, mustChangePassword: false });
    if (principal.kind !== "user") return Response.json({ ok: true });
    const token = await createSession(user.id);
    return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store", "Set-Cookie": sessionCookie(request, token) } });
  } catch (error) {
    return fail(error, "No se pudo cambiar la contraseña.");
  }
}
