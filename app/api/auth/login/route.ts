import { fail, readJson } from "../../../../lib/api.ts";
import { MAX_USER_PASSWORD, verifyPassword } from "../../../../lib/auth/passwords.ts";
import { createSession, sessionCookie } from "../../../../lib/auth/sessions.ts";
import { getUser, toPublic } from "../../../../lib/auth/users.ts";
import { crossOriginDenied, signInFailed, signInSucceeded, signInThrottled } from "../../../../lib/http.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const WRONG = "Usuario o contraseña incorrectos.";
const noStore = { "Cache-Control": "no-store" };

// Pública (sin principal): {username, password} → cookie de sesión. Misma espera progresiva que la contraseña Basic.
export async function POST(request: Request) {
  const foreign = crossOriginDenied(request);
  if (foreign) return foreign;
  const slowed = signInThrottled(request);
  if (slowed) return slowed;
  try {
    const body = await readJson(request);
    const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
    const password = typeof body.password === "string" ? body.password : "";
    const user = /^[a-z0-9_-]{3,32}$/.test(username) ? await getUser(username) : null;
    // Siempre se calcula un hash, exista o no la cuenta, para no delatarla por el tiempo de respuesta.
    const ok = password.length > 0 && [...password].length <= MAX_USER_PASSWORD && (await verifyPassword(password, user?.passwordHash ?? null));
    if (!user || !ok) {
      signInFailed(request);
      return Response.json({ error: WRONG }, { status: 401, headers: noStore });
    }
    signInSucceeded(request);
    if (user.disabled) return Response.json({ error: "Esta cuenta está desactivada. Pide a quien administra Nexusjutsu que la active." }, { status: 403, headers: noStore });
    const token = await createSession(user.id);
    return Response.json({ user: toPublic(user) }, { headers: { ...noStore, "Set-Cookie": sessionCookie(request, token) } });
  } catch (error) {
    return fail(error, "No se pudo iniciar sesión.");
  }
}
