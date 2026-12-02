import { HttpError } from "../http.ts";
import { list, mutate } from "../store/index.ts";
import { hashPassword, MAX_USER_PASSWORD, MIN_USER_PASSWORD } from "./passwords.ts";
import { deleteUserSessions } from "./sessions.ts";

// Cuentas de usuario (db/users.json). El id es el propio nombre de usuario y no cambia nunca.
export type Role = "admin" | "guest";
export type User = {
  id: string;
  username: string;
  role: Role;
  passwordHash: string;
  disabled: boolean;
  createdAt: string;
  mustChangePassword?: boolean;
};
/** Lo que la API devuelve de una cuenta: nunca el hash. */
export type PublicUser = Omit<User, "passwordHash"> & { primary: boolean };

const COLLECTION = "users";
const USERNAME = /^[a-z0-9_-]{3,32}$/;

export function normalizeUsername(raw: unknown) {
  const username = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!USERNAME.test(username)) throw new HttpError(400, "El nombre de usuario debe tener de 3 a 32 caracteres: letras sin acentos, números, guion o guion bajo.");
  return username;
}

export function validatePassword(raw: unknown) {
  const password = typeof raw === "string" ? raw : "";
  const length = [...password].length;
  if (length < MIN_USER_PASSWORD) throw new HttpError(400, `La contraseña debe tener al menos ${MIN_USER_PASSWORD} caracteres.`);
  if (length > MAX_USER_PASSWORD) throw new HttpError(400, `La contraseña puede tener como máximo ${MAX_USER_PASSWORD} caracteres.`);
  return password;
}

function validateRole(raw: unknown): Role {
  if (raw !== "admin" && raw !== "guest") throw new HttpError(400, "El rol debe ser administración o invitado.");
  return raw;
}

export const listUsers = () => list<User>(COLLECTION);

export async function getUser(id: string) {
  return (await listUsers()).find((user) => user.id === id) ?? null;
}

/**
 * Un registro nuevo solo puede ser de una cuenta que existe y está activa. Se llama dentro de la cola del almacén justo al
 * insertar (store.insert con guard, o dentro de mutate): una creación que empezó antes de eliminar la cuenta no deja
 * después un registro con el ownerId del usuario borrado. Sin dueño (administración sin cuenta) no hay nada que comprobar.
 */
export async function assertActiveOwner(ownerId: string | null | undefined) {
  if (ownerId === undefined || ownerId === null) return;
  const user = await getUser(ownerId);
  if (!user || user.disabled) throw new HttpError(403, "Esta cuenta ya no existe o está desactivada.");
}

export async function hasUsers() {
  return (await listUsers()).length > 0;
}

// El administrador principal es el primer administrador creado (con POST /api/auth/setup); si ya no existe, el siguiente más antiguo.
function primaryOf(users: User[]) {
  return users.filter((user) => user.role === "admin").sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0] ?? null;
}

export async function primaryAdmin() {
  return primaryOf(await listUsers());
}

export async function publicUsers(): Promise<PublicUser[]> {
  const users = await listUsers();
  const primary = primaryOf(users);
  return users.map((user) => toPublic(user, user.id === primary?.id));
}

export function toPublic({ passwordHash: _hash, ...user }: User, primary = false): PublicUser {
  return { ...user, primary };
}

const activeAdmins = (users: User[]) => users.filter((user) => user.role === "admin" && !user.disabled);

/**
 * Crea una cuenta. `first: true` (solo POST /api/auth/setup) exige que no haya ninguna; en otro caso exige que ya
 * exista el administrador principal, para que nadie pueda saltarse el asistente creando antes una cuenta de invitado.
 * `temporary: true` (cuentas que crea la administración) marca la contraseña como temporal: se cambia al entrar.
 */
export async function createUser(input: { username: unknown; password: unknown; role: unknown }, { first = false, temporary = false } = {}) {
  const username = normalizeUsername(input.username);
  const password = validatePassword(input.password);
  const role = first ? "admin" : validateRole(input.role);
  const passwordHash = await hashPassword(password);
  let created: User | null = null;
  await mutate<User>(COLLECTION, (users) => {
    if (first && users.length > 0) throw new HttpError(409, "Ya existe una cuenta de administración. Entra con ella para gestionar las demás.");
    if (!first && users.length === 0) throw new HttpError(409, "Primero crea tu cuenta de administrador en Usuarios.");
    if (users.some((user) => user.id === username)) throw new HttpError(409, `Ya existe una cuenta llamada «${username}».`);
    created = { id: username, username, role, passwordHash, disabled: false, createdAt: new Date().toISOString(), ...(temporary && !first ? { mustChangePassword: true } : {}) };
    users.push(created);
  });
  return created! as User;
}

/**
 * Cambia el rol, el estado o la contraseña de una cuenta. `actorId` es quien lo pide (null si no tiene cuenta).
 * Nadie puede desactivarse ni quitarse el rol de administración a sí mismo, y siempre queda un administrador activo.
 * Desactivar o restablecer la contraseña cierra todas sus sesiones.
 */
export async function updateUser(actorId: string | null, id: string, patch: { role?: unknown; disabled?: unknown; password?: unknown; mustChangePassword?: boolean }) {
  const role = patch.role === undefined ? undefined : validateRole(patch.role);
  if (patch.disabled !== undefined && typeof patch.disabled !== "boolean") throw new HttpError(400, "El estado debe ser activado o desactivado.");
  const disabled = patch.disabled as boolean | undefined;
  const passwordHash = patch.password === undefined ? undefined : await hashPassword(validatePassword(patch.password));
  let updated: User | null = null;
  await mutate<User>(COLLECTION, (users) => {
    const index = users.findIndex((user) => user.id === id);
    if (index === -1) throw new HttpError(404, "No se encontró la cuenta.");
    const current = users[index];
    const next: User = { ...current };
    if (role !== undefined) next.role = role;
    if (disabled !== undefined) next.disabled = disabled;
    if (passwordHash !== undefined) {
      next.passwordHash = passwordHash;
      next.mustChangePassword = patch.mustChangePassword ?? false;
    }
    if (id === actorId && next.disabled && !current.disabled) throw new HttpError(409, "No puedes desactivar tu propia cuenta.");
    if (id === actorId && next.role !== "admin" && current.role === "admin") throw new HttpError(409, "No puedes quitarte a ti mismo el rol de administración.");
    const remaining = activeAdmins(users.map((user, i) => (i === index ? next : user)));
    if (remaining.length === 0 && activeAdmins(users).length > 0) throw new HttpError(409, "Debe quedar al menos una cuenta de administración activa.");
    users[index] = next;
    updated = next;
  });
  const result = updated! as User;
  if (passwordHash !== undefined || result.disabled) await deleteUserSessions(id);
  return result;
}

/** Elimina una cuenta y sus sesiones. Con las mismas reglas que desactivar. */
export async function deleteUser(actorId: string | null, id: string) {
  if (id === actorId) throw new HttpError(409, "No puedes eliminar tu propia cuenta.");
  await mutate<User>(COLLECTION, (users) => {
    const index = users.findIndex((user) => user.id === id);
    if (index === -1) throw new HttpError(404, "No se encontró la cuenta.");
    if (activeAdmins(users).length > 0 && activeAdmins(users.filter((_, i) => i !== index)).length === 0) {
      throw new HttpError(409, "No puedes eliminar la última cuenta de administración activa.");
    }
    users.splice(index, 1);
  });
  await deleteUserSessions(id);
}
