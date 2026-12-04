// Aplicación de laboratorio — usuarios, contraseñas y sesiones persistentes (sobreviven a reinicios).
// Contraseñas con scrypt (node:crypto) y sal por usuario; sesiones con id aleatorio de 32 bytes guardado como hash sha256
// (si alguien lee el archivo no puede usar las cookies); token CSRF por sesión; bloqueo temporal tras 5 fallos.
// El primer arranque no tiene usuarios: /bienvenida crea la cuenta de administración (solo mientras no exista ninguna).
// Al integrarse en Codex: sustituir por lib/auth (mismos conceptos: admin/guest, sesión por cookie).
import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { Almacen } from "./almacen.ts";

const scrypt = promisify(scryptCb) as (p: string, s: Buffer, n: number) => Promise<Buffer>;

export type Rol = "admin" | "guest";
export type UsuarioFila = { id: string; nombre: string; rol: Rol; activo: boolean; sal: string; hash: string; creadoEn: string };
export type SesionFila = { id: string; usuarioId: string; csrf: string; creadaEn: number; caduca: number };
export type Usuario = { id: string; nombre: string; rol: Rol; activo: boolean; creadoEn: string };

export const DURACION_SESION_MS = 7 * 24 * 3600 * 1000;
const NOMBRE_USUARIO = /^[a-z0-9_-]{3,32}$/;

export class ErrorSesion extends Error {
  codigo: "credenciales" | "bloqueado" | "invalido" | "existe" | "no_encontrado" | "prohibido";
  constructor(codigo: ErrorSesion["codigo"], mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorSesion"; }
}

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const vista = (u: UsuarioFila): Usuario => ({ id: u.id, nombre: u.nombre, rol: u.rol, activo: u.activo, creadoEn: u.creadoEn });

export function validarContrasena(c: string): string | null {
  if (typeof c !== "string" || c.length < 10) return "La contraseña debe tener al menos 10 caracteres.";
  if (c.length > 200) return "La contraseña es demasiado larga.";
  return null;
}

export function crearSesiones(deps: { usuarios: Almacen<UsuarioFila>; sesiones: Almacen<SesionFila>; ahora?: () => number }) {
  const ahora = deps.ahora ?? Date.now;
  const fallos = new Map<string, { n: number; hasta: number }>();

  async function hashear(contrasena: string, sal: Buffer) { return (await scrypt(contrasena.normalize("NFC"), sal, 64)).toString("hex"); }

  async function crearUsuario(datos: { nombre: string; rol: Rol; contrasena: string }): Promise<Usuario> {
    const nombre = String(datos.nombre ?? "").trim().toLowerCase();
    if (!NOMBRE_USUARIO.test(nombre)) throw new ErrorSesion("invalido", "El nombre de usuario debe tener 3–32 letras minúsculas, números, «_» o «-».");
    if (datos.rol !== "admin" && datos.rol !== "guest") throw new ErrorSesion("invalido", "Rol no válido.");
    const error = validarContrasena(datos.contrasena);
    if (error) throw new ErrorSesion("invalido", error);
    if ((await deps.usuarios.list()).some((u) => u.nombre === nombre)) throw new ErrorSesion("existe", "Ya existe un usuario con ese nombre.");
    const sal = randomBytes(16);
    const fila = await deps.usuarios.insert({ id: nombre, nombre, rol: datos.rol, activo: true, sal: sal.toString("hex"), hash: await hashear(datos.contrasena, sal), creadoEn: new Date(ahora()).toISOString() });
    return vista(fila);
  }

  return {
    async hayUsuarios() { return (await deps.usuarios.list()).length > 0; },
    /** Solo funciona si no hay ningún usuario (primer arranque). */
    async crearPrimerAdmin(nombre: string, contrasena: string) {
      if ((await deps.usuarios.list()).length > 0) throw new ErrorSesion("prohibido", "La cuenta de administración ya existe.");
      return crearUsuario({ nombre, rol: "admin", contrasena });
    },
    crearUsuario,
    async listar(): Promise<Usuario[]> { return (await deps.usuarios.list()).map(vista).sort((a, b) => a.nombre.localeCompare(b.nombre)); },
    async obtener(id: string): Promise<Usuario | null> { const u = await deps.usuarios.get(id); return u ? vista(u) : null; },
    async activos(): Promise<ReadonlySet<string>> { return new Set((await deps.usuarios.list()).filter((u) => u.activo).map((u) => u.id)); },
    async cambiarActivo(id: string, activo: boolean) {
      const u = await deps.usuarios.get(id);
      if (!u) throw new ErrorSesion("no_encontrado", "Usuario no encontrado.");
      if (!activo && u.rol === "admin" && (await deps.usuarios.list()).filter((x) => x.rol === "admin" && x.activo).length <= 1) {
        throw new ErrorSesion("prohibido", "No se puede desactivar la última cuenta de administración.");
      }
      await deps.usuarios.update(id, { activo });
      if (!activo) for (const s of await deps.sesiones.list()) if (s.usuarioId === id) await deps.sesiones.remove(s.id);
    },
    async cambiarContrasena(id: string, contrasena: string) {
      const error = validarContrasena(contrasena);
      if (error) throw new ErrorSesion("invalido", error);
      const sal = randomBytes(16);
      if (!(await deps.usuarios.update(id, { sal: sal.toString("hex"), hash: await hashear(contrasena, sal) }))) throw new ErrorSesion("no_encontrado", "Usuario no encontrado.");
      for (const s of await deps.sesiones.list()) if (s.usuarioId === id) await deps.sesiones.remove(s.id);
    },
    async eliminarUsuario(id: string) {
      const u = await deps.usuarios.get(id);
      if (!u) throw new ErrorSesion("no_encontrado", "Usuario no encontrado.");
      if (u.rol === "admin" && (await deps.usuarios.list()).filter((x) => x.rol === "admin").length <= 1) throw new ErrorSesion("prohibido", "No se puede eliminar la última cuenta de administración.");
      for (const s of await deps.sesiones.list()) if (s.usuarioId === id) await deps.sesiones.remove(s.id);
      await deps.usuarios.remove(id);
    },
    /** Comprueba la contraseña de un usuario sin crear sesión (para «cambiar mi contraseña»). Cuenta para el bloqueo. */
    async verificarContrasena(id: string, contrasena: string): Promise<boolean> {
      const u = await deps.usuarios.get(id);
      if (!u) return false;
      const f = fallos.get(u.nombre);
      if (f && f.hasta > ahora()) throw new ErrorSesion("bloqueado", "Demasiados intentos. Espera un minuto.");
      const ok = timingSafeEqual(Buffer.from(await hashear(String(contrasena ?? ""), Buffer.from(u.sal, "hex")), "hex"), Buffer.from(u.hash, "hex"));
      if (!ok) { const n = (f?.n ?? 0) + 1; fallos.set(u.nombre, { n, hasta: n >= 5 ? ahora() + 60_000 : 0 }); }
      else fallos.delete(u.nombre);
      return ok;
    },
    /** Devuelve el token de la cookie (solo existe aquí; en disco se guarda su hash). */
    async entrar(nombre: string, contrasena: string): Promise<{ token: string; usuario: Usuario }> {
      const clave = String(nombre ?? "").trim().toLowerCase();
      const f = fallos.get(clave);
      if (f && f.hasta > ahora()) throw new ErrorSesion("bloqueado", "Demasiados intentos. Espera un minuto.");
      const u = (await deps.usuarios.list()).find((x) => x.nombre === clave);
      // Se calcula el hash aunque el usuario no exista, para no revelar qué nombres existen por el tiempo de respuesta.
      const calculado = Buffer.from(await hashear(String(contrasena ?? ""), Buffer.from(u?.sal ?? "00".repeat(16), "hex")), "hex");
      const ok = !!u && u.activo && timingSafeEqual(calculado, Buffer.from(u.hash, "hex"));
      if (!ok) {
        const n = (f?.n ?? 0) + 1;
        fallos.set(clave, { n, hasta: n >= 5 ? ahora() + 60_000 : 0 });
        throw new ErrorSesion("credenciales", "Usuario o contraseña incorrectos.");
      }
      fallos.delete(clave);
      const token = randomBytes(32).toString("base64url");
      await deps.sesiones.insert({ id: sha(token), usuarioId: u!.id, csrf: randomBytes(24).toString("base64url"), creadaEn: ahora(), caduca: ahora() + DURACION_SESION_MS });
      return { token, usuario: vista(u!) };
    },
    async salir(token: string) { await deps.sesiones.remove(sha(token)); },
    /** Usuario y token CSRF de la sesión, o null si no hay sesión válida. */
    async deToken(token: string | undefined): Promise<{ usuario: Usuario; csrf: string } | null> {
      if (!token || token.length > 100) return null;
      const s = await deps.sesiones.get(sha(token));
      if (!s) return null;
      if (s.caduca < ahora()) { await deps.sesiones.remove(s.id); return null; }
      const u = await deps.usuarios.get(s.usuarioId);
      if (!u || !u.activo) return null;
      return { usuario: vista(u), csrf: s.csrf };
    },
    /** Comparación en tiempo constante del token CSRF. */
    csrfValido(esperado: string, recibido: unknown): boolean {
      if (typeof recibido !== "string" || recibido.length !== esperado.length) return false;
      return timingSafeEqual(Buffer.from(esperado), Buffer.from(recibido));
    },
    async purgarCaducadas() {
      let n = 0;
      for (const s of await deps.sesiones.list()) if (s.caduca < ahora()) { await deps.sesiones.remove(s.id); n++; }
      return n;
    },
  };
}
export type Sesiones = ReturnType<typeof crearSesiones>;
