import { fail, readJson } from "../../../../lib/api.ts";
import { requireAccess } from "../../../../lib/auth/access.ts";
import { deleteUser, publicUsers, updateUser } from "../../../../lib/auth/users.ts";
import { HttpError } from "../../../../lib/http.ts";
import { deleteUserData, releaseUserData } from "../../../../lib/library/user-data.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

// Rol, activar/desactivar y restablecer la contraseña ({role?, disabled?, password?}). Restablecerla obliga a
// cambiarla al entrar y, como desactivar, cierra todas las sesiones de la cuenta.
export async function PATCH(request: Request, { params }: Context) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const { id } = await params;
    const body = await readJson(request);
    const patch = { role: body.role, disabled: body.disabled, password: body.password, mustChangePassword: body.password === undefined ? undefined : true };
    const updated = await updateUser(access.principal.userId, id, patch);
    return Response.json((await publicUsers()).find((user) => user.id === updated.id));
  } catch (error) {
    return fail(error, "No se pudo guardar la cuenta.");
  }
}

// ?archivos=borrar|conservar decide qué pasa con sus generaciones, personajes y proyectos.
export async function DELETE(request: Request, { params }: Context) {
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const { id } = await params;
    const files = new URL(request.url).searchParams.get("archivos") ?? "conservar";
    if (files !== "borrar" && files !== "conservar") throw new HttpError(400, "Indica si quieres borrar o conservar sus archivos (archivos=borrar o archivos=conservar).");
    await deleteUser(access.principal.userId, id);
    // La cuenta ya no existe (ni sus sesiones): se cancela lo que tenía en curso y se borran o se conservan sus datos.
    if (files === "borrar") await deleteUserData(id);
    else await releaseUserData(id);
    return Response.json({ ok: true, archivos: files });
  } catch (error) {
    return fail(error, "No se pudo eliminar la cuenta.");
  }
}
