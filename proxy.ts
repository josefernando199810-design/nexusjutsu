import { NextResponse } from "next/server";
import { authorize } from "./lib/http.ts";

export function proxy(request: Request) {
  return authorize(request) ?? NextResponse.next();
}

// Todas las páginas pasan por la autorización (contraseña o solo localhost). Las rutas /api la aplican ellas mismas,
// así que las subidas grandes nunca pasan por la copia del cuerpo que hace Proxy; los recursos estáticos no llevan datos.
export const config = { matcher: ["/((?!api/|_next/static|_next/image|favicon.ico|brand/|demo/|relight/).*)"] };
