// Pantallas de acceso: primer arranque (crear administración), entrar y salir.
import { esc, redirigir } from "../nucleo/http.ts";
import { pagina, tarjeta } from "../nucleo/plantilla.ts";
import { cookieSesion, cookieSesionBorrada, volver, type Rutas } from "../servidor.ts";

const destinoSeguro = (v: string | null) => (v && /^\/[a-z0-9\-/]*$/.test(v) && !v.startsWith("//") ? v : "/");

export function registrarAcceso(r: Rutas) {
  r.get("/bienvenida", async (_p, c) => {
    if (await c.s.sesiones.hayUsuarios()) return redirigir("/");
    return pagina(c.v, {
      titulo: "Bienvenida", activa: "", cuerpo: tarjeta("Crea la cuenta de administración", `
<p>Es el primer arranque del laboratorio. Esta cuenta podrá crear usuarios invitados y gestionar modelos.</p>
<form method="post" action="/bienvenida" class="nx-form">
<label>Usuario <input name="nombre" required pattern="[a-z0-9_\\-]{3,32}" autocomplete="username" placeholder="admin"></label>
<label>Contraseña <input name="contrasena" type="password" required minlength="10" autocomplete="new-password"></label>
<button class="nx-boton nx-boton--primario" type="submit">Crear y entrar</button></form>`),
    });
  });
  r.post("/bienvenida", async (p, c) => {
    const f = await p.formulario();
    try {
      await c.s.sesiones.crearPrimerAdmin(f.get("nombre") ?? "", f.get("contrasena") ?? "");
      const { token } = await c.s.sesiones.entrar(f.get("nombre") ?? "", f.get("contrasena") ?? "");
      return redirigir("/", { "set-cookie": cookieSesion(token) });
    } catch (e) {
      return volver("/bienvenida", "error", (e as Error).message);
    }
  });
  r.get("/entrar", async (p, c) => {
    if (c.v.usuario) return redirigir("/");
    const volverA = destinoSeguro(p.query.get("volver"));
    return pagina(c.v, {
      titulo: "Entrar", activa: "", cuerpo: tarjeta("Inicia sesión", `
<form method="post" action="/entrar" class="nx-form"><input type="hidden" name="volver" value="${esc(volverA)}">
<label>Usuario <input name="nombre" required autocomplete="username"></label>
<label>Contraseña <input name="contrasena" type="password" required autocomplete="current-password"></label>
<button class="nx-boton nx-boton--primario" type="submit">Entrar</button></form>`),
    });
  });
  r.post("/entrar", async (p, c) => {
    const f = await p.formulario();
    try {
      const { token } = await c.s.sesiones.entrar(f.get("nombre") ?? "", f.get("contrasena") ?? "");
      return redirigir(destinoSeguro(f.get("volver")), { "set-cookie": cookieSesion(token) });
    } catch (e) {
      return volver("/entrar", "error", (e as Error).message);
    }
  });
  r.post("/salir", async (_p, c) => {
    if (c.token) await c.s.sesiones.salir(c.token);
    return redirigir("/entrar", { "set-cookie": cookieSesionBorrada() });
  });
}
