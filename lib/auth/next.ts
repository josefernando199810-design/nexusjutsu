// Destino tras iniciar sesión (?next=): solo rutas relativas de esta app, nunca otra web ni la propia /entrar.
// Sin dependencias de Node: lo usan proxy.ts y la página /entrar.
export function safeNext(raw: string | null | undefined) {
  const value = raw ?? "";
  if (!value.startsWith("/") || value.startsWith("//") || /[\\\u0000-\u001f]/.test(value)) return "/";
  if (value === "/entrar" || value.startsWith("/entrar?") || value.startsWith("/entrar/") || value.startsWith("/api/")) return "/";
  return value;
}

/** Páginas que un invitado no puede abrir (el proxy le devuelve a Inicio). */
export const ADMIN_PAGES = ["/modelos", "/configuracion", "/usuarios", "/clasico", "/bienvenida"];

export const isAdminPage = (pathname: string) => ADMIN_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`));
