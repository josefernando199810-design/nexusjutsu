import { NextResponse } from "next/server";
import { isAdminPage, safeNext } from "./lib/auth/next.ts";
import { identify } from "./lib/auth/principal.ts";
import { hasUsers } from "./lib/auth/users.ts";
import { configuredPassword } from "./lib/http.ts";

// Next 16 ejecuta Proxy en el runtime de Node.js (no edge), así que aquí se valida la sesión de verdad con el mismo
// almacén JSON (node:fs) que las rutas: no basta con ver que hay una cookie. Las colas del almacén y los fallos de
// inicio de sesión viven en globalThis, así que se comparten aunque Proxy se empaquete aparte.
export async function proxy(request: Request) {
  const url = new URL(request.url);
  // Inicio de sesión: pública. La espera progresiva la aplica /api/auth/login.
  if (url.pathname === "/entrar") return NextResponse.next();
  const { principal, denied } = await identify(request);
  if (principal) {
    if (principal.role !== "admin" && isAdminPage(url.pathname)) return redirect(request, "/");
    return NextResponse.next();
  }
  // Con cuentas creadas se pide iniciar sesión; con contraseña Basic o sin cuentas, la respuesta de siempre (401/403).
  if (!configuredPassword() && (await hasUsers())) return redirect(request, `/entrar?next=${encodeURIComponent(safeNext(url.pathname + url.search))}`);
  return denied!;
}

// Next exige una URL absoluta. Detrás de tailscale serve, request.url lleva la dirección interna, así que se usa el
// Host y el esquema públicos que llegan en las cabeceras (solo afectan a la respuesta de quien los envía).
function redirect(request: Request, path: string) {
  const protocol = request.headers.get("X-Forwarded-Proto") === "https" ? "https" : new URL(request.url).protocol.replace(":", "");
  const host = request.headers.get("Host") ?? new URL(request.url).host;
  let target: URL;
  try {
    target = new URL(path, `${protocol}://${host}`);
  } catch {
    target = new URL(path, request.url);
  }
  return NextResponse.redirect(target, { status: 307, headers: { "Cache-Control": "no-store" } });
}

// Todas las páginas pasan por la autorización (contraseña o solo localhost). Las rutas /api la aplican ellas mismas,
// así que las subidas grandes nunca pasan por la copia del cuerpo que hace Proxy; los recursos estáticos no llevan datos.
export const config = { matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|brand/|demo/|relight/).*)"] };
