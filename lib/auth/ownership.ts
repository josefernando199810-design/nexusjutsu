import { HttpError } from "../http.ts";
import type { Principal } from "./principal.ts";

// Propiedad de los datos (fase 4). Ver docs/DISENO_MULTIUSUARIO.md, «Propiedad de los datos».
export type Owned = { ownerId?: string };

// Igual que los nombres de usuario (lib/auth/users.ts): es lo único que se admite como carpeta de un dueño.
const OWNER_ID = /^[a-z0-9_-]{3,32}$/;

/** La administración ve todo; un invitado solo lo que tiene su userId como dueño. Sin dueño: solo la administración. */
export function canSee(principal: Principal, record: Owned) {
  if (principal.role === "admin") return true;
  return principal.userId !== null && record.ownerId === principal.userId;
}

export const visibleTo = <T extends Owned>(principal: Principal, records: T[]) => records.filter((record) => canSee(principal, record));

/**
 * Devuelve el registro si el principal puede verlo; si no, el mismo 404 que si no existiera (no se revela que existe).
 * `missing` es el mensaje del 404 de ese tipo de registro.
 */
export function assertVisible<T extends Owned>(principal: Principal, record: T, missing: string): T {
  if (!canSee(principal, record)) throw new HttpError(404, missing);
  return record;
}

/** Campo ownerId para un registro nuevo: el userId del principal o nada (administración sin cuenta). */
export const ownerIdOf = (principal: Principal): Owned => (principal.userId ? { ownerId: principal.userId } : {});

/** Partes de la ruta de la carpeta del dueño (["usuarios", id]) o [] sin dueño. Valida el id: nunca sale de la carpeta. */
export function ownerFolder(record: Owned): string[] {
  if (record.ownerId === undefined || record.ownerId === null) return [];
  if (typeof record.ownerId !== "string" || !OWNER_ID.test(record.ownerId)) throw new HttpError(500, "El dueño del registro no es válido.");
  return ["usuarios", record.ownerId];
}
