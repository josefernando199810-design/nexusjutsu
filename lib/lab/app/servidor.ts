// Aplicación de laboratorio — servidor HTTP (solo 127.0.0.1). Une enrutador, sesión, CSRF, archivos estáticos y páginas.
// Reglas comunes: sin usuarios → /bienvenida; sin sesión → /entrar (API → 401); todo POST exige token CSRF (campo _csrf o
// cabecera x-csrf) y origen propio; los errores de servicio se traducen a 404/400/409 sin filtrar detalles internos.
// Arranque: node --experimental-strip-types lib/lab/app/iniciar.ts --datos <carpeta> --puerto 4600
import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { cookie, crearEnrutador, ErrorHttp, escribirRespuesta, html, json, peticionDesdeNode, redirigir, type Enrutador, type Peticion, type Respuesta } from "./nucleo/http.ts";
import { cookieFlash, leerFlash, COOKIE_FLASH, pagina, type Flash, type Vista } from "./nucleo/plantilla.ts";
import { DURACION_SESION_MS } from "./nucleo/sesion.ts";
import { actores, type Servicios } from "./servicios.ts";
export { actores };
import { registrarPaginas } from "./paginas/index.ts";

export const COOKIE_SESION = "nx_sesion";
export type Ctx = { s: Servicios; v: Vista; p: Peticion; token: string | null };
export type Rutas = Enrutador<Ctx>;

/** Redirección con aviso (patrón POST → redirección → GET). */
export const volver = (a: string, tipo: Flash["tipo"], texto: string): Respuesta => redirigir(a, { "set-cookie": cookieFlash({ tipo, texto }) });

/** Traduce errores de servicios a HTTP. Mensajes en español pensados para el usuario; nunca trazas. */
export function estadoDeError(e: unknown): { estado: number; mensaje: string } {
  const x = e as { name?: string; codigo?: string; code?: string; status?: number; estado?: number; message?: string };
  if (e instanceof ErrorHttp) return { estado: e.estado, mensaje: e.message };
  if (x?.name === "ChatError" && typeof x.status === "number") return { estado: x.status, mensaje: x.message ?? "Error." };
  const porCodigo: Record<string, number> = { no_encontrado: 404, sin_permiso: 403, prohibido: 403, invalido: 400, estado: 409, existe: 409, sin_cambios: 409, credenciales: 401, bloqueado: 429 };
  if (x?.codigo && porCodigo[x.codigo]) return { estado: porCodigo[x.codigo], mensaje: x.message ?? "Error." };
  return { estado: 500, mensaje: "Error interno del laboratorio. Lo ocurrido quedó en el registro del servidor." };
}

// Cada pantalla puede tener su propio <nombre>.css/.js en estatico/ (lo incluye en su HTML): así no comparten archivo.
/** Página GET a la que volver tras un POST fallido: la de origen (Referer del mismo host) o, si no hay, el inicio. */
function paginaAnterior(p: Peticion): string {
  try { const u = new URL(String(p.cabeceras.referer ?? "")); if (u.host === p.cabeceras.host) return u.pathname + u.search; } catch { /* sin Referer válido */ }
  return "/";
}

const ESTATICO = /^([a-z0-9-]{1,40})\.(css|js)$/;
const MIME_ESTATICO = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8" } as const;
const DIR_ESTATICO = fileURLToPath(new URL("./estatico/", import.meta.url));
const RUTAS_PUBLICAS = new Set(["/entrar", "/bienvenida"]);

export function crearAplicacion(s: Servicios, opciones: { registro?: (m: string) => void } = {}) {
  const r = crearEnrutador<Ctx>();
  const log = opciones.registro ?? ((m: string) => console.error(m));
  registrarPaginas(r);

  async function atender(p: Peticion): Promise<Respuesta> {
    // Archivos estáticos (lista cerrada de nombres).
    if (p.metodo === "GET" && p.ruta.startsWith("/estatico/")) {
      const n = p.ruta.slice("/estatico/".length);
      const m = ESTATICO.exec(n);
      if (!m) return html("No encontrado", 404);
      // nexus-lab.css = estilos de los componentes aislados (lib/lab/diseno), compartidos con la demo.
      const datos = await readFile(n === "nexus-lab.css" ? fileURLToPath(new URL("../diseno/nexus-lab.css", import.meta.url)) : join(DIR_ESTATICO, n)).catch(() => null);
      if (!datos) return html("No encontrado", 404);
      return { estado: 200, cabeceras: { "content-type": MIME_ESTATICO[m[2] as "css" | "js"], "cache-control": "no-cache", "x-content-type-options": "nosniff" }, cuerpo: datos };
    }
    const hayUsuarios = await s.sesiones.hayUsuarios();
    const token = p.cookies[COOKIE_SESION] ?? null;
    const sesion = await s.sesiones.deToken(token ?? undefined);
    const v: Vista = { usuario: sesion?.usuario ?? null, csrf: sesion?.csrf ?? null, flash: leerFlash(p.cookies[COOKIE_FLASH]), capacidades: {} };
    const api = p.ruta.startsWith("/api/");

    if (!hayUsuarios && p.ruta !== "/bienvenida") return redirigir("/bienvenida");
    if (!v.usuario && !RUTAS_PUBLICAS.has(p.ruta)) {
      if (api) return json({ error: "Inicia sesión." }, 401);
      return redirigir(`/entrar${p.ruta !== "/" ? `?volver=${encodeURIComponent(p.ruta)}` : ""}`);
    }
    if (p.metodo === "POST") {
      // Origen propio (defensa adicional a SameSite=Strict).
      const origen = p.cabeceras.origin;
      if (origen && origen !== `http://${p.cabeceras.host}`) return json({ error: "Origen no permitido." }, 403);
      if (v.usuario) {
        const tipo = String(p.cabeceras["content-type"] ?? "");
        let recibido: unknown = p.cabeceras["x-csrf"];
        if (!recibido && tipo.startsWith("application/x-www-form-urlencoded")) recibido = (await p.formulario()).get("_csrf");
        if (!s.sesiones.csrfValido(v.csrf!, recibido)) return api ? json({ error: "Token de seguridad no válido. Recarga la página." }, 403) : volver(paginaAnterior(p), "error", "La sesión de seguridad caducó. Vuelve a intentarlo.");
      }
    }
    if (v.usuario) v.capacidades = await s.motor.capacidades().catch(() => ({}));
    const m = r.buscar(p.metodo, p.ruta);
    if (m === "metodo") return api ? json({ error: "Método no permitido." }, 405) : html("Método no permitido", 405);
    if (!m) return api ? json({ error: "No encontrado." }, 404) : pagina(v, { titulo: "No encontrado", activa: "", cuerpo: `<p>Esta página no existe. <a href="/">Volver al inicio</a>.</p>`, estado: 404 });
    p.params = m.params;
    const ctx: Ctx = { s, v, p, token };
    try {
      return await m.manejador(p, ctx);
    } catch (e) {
      const { estado, mensaje } = estadoDeError(e);
      if (estado >= 500) log(`[nexus-lab] ${p.metodo} ${p.ruta}: ${(e as Error)?.stack ?? e}`);
      if (api) return json({ error: mensaje }, estado);
      if (p.metodo === "POST" && estado < 500) {
        return volver(paginaAnterior(p), "error", mensaje);
      }
      return pagina(v, { titulo: estado === 404 ? "No encontrado" : "Error", activa: "", cuerpo: `<p class="nx-errores">${mensaje.replace(/[<>&]/g, "")}</p><p><a href="/">Volver al inicio</a></p>`, estado });
    }
  }

  function escuchar(puerto: number, host = "127.0.0.1"): Promise<Server> {
    if (!["127.0.0.1", "::1", "localhost"].includes(host)) throw new Error("El laboratorio solo escucha en este equipo (127.0.0.1).");
    const server = createServer((req, res) => {
      // Protección contra DNS rebinding: una web externa que resuelva su dominio a 127.0.0.1 no puede usar la app
      // (p. ej. crear la cuenta de administración en /bienvenida antes que el dueño). Solo Host loopback y este puerto.
      const dir = server.address();
      if (!hostPermitido(req.headers.host, typeof dir === "object" && dir ? dir.port : puerto)) {
        res.statusCode = 421; res.setHeader("Content-Type", "text/plain; charset=utf-8"); res.end("Host no permitido: abre la aplicación en http://127.0.0.1"); return;
      }
      const c = new AbortController();
      res.on("close", () => c.abort());
      atender(peticionDesdeNode(req, c.signal))
        .then((resp) => escribirRespuesta(res, resp))
        .catch((e) => { log(`[nexus-lab] ${e?.stack ?? e}`); if (!res.headersSent) { res.statusCode = 500; res.end("Error interno"); } else res.end(); });
    });
    return new Promise((ok, mal) => { server.once("error", mal); server.listen(puerto, host, () => ok(server)); });
  }

  return { atender, escuchar, rutas: r.rutas };
}

/** Cabecera Host aceptada: solo 127.0.0.1, localhost o [::1] con el puerto en el que escucha el laboratorio. */
export function hostPermitido(host: string | undefined, puerto: number): boolean {
  if (typeof host !== "string" || host.length > 64) return false;
  const h = host.trim().toLowerCase();
  return ["127.0.0.1", "localhost", "[::1]"].some((n) => h === `${n}:${puerto}` || (puerto === 80 && h === n));
}

export const cookieSesion = (token: string) => cookie(COOKIE_SESION, token, { maxAge: Math.floor(DURACION_SESION_MS / 1000) });
export const cookieSesionBorrada = () => cookie(COOKIE_SESION, "", { maxAge: 0 });
