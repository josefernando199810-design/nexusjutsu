// Aplicación de laboratorio — limpieza de Motion Graphics al ELIMINAR un usuario.
// Qué borra (solo de ESE usuario): sus flujos guardados (filas de la tabla `flujos-motion` con su `ownerId`) y su carpeta de
// biblioteca de motion (`<datos>/motion-biblioteca/<id>`: marcas, estilos y referencias; hoy la biblioteca de lib/lab/motion/flujos
// aún no se escribe en disco desde la app, así que normalmente no existe y el borrado no hace nada). Los de otros usuarios no se tocan.
// Sus renders (trabajos «motion-*» y salidas) ya los borra/reasigna eliminarUsuario con el resto de trabajos.
// Idempotente. Los flujos son personales: se borran siempre, también al «reasignar» lo privado (como las conversaciones).
// Quién lo llama: la pantalla de usuarios (paginas/sistema.ts) tras `Servicios.eliminarUsuario`; lo correcto a largo plazo es llamarlo
// desde dentro de `eliminarUsuario` (servicios.ts), que en esta tarea no se podía tocar (ver ficha).
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { tablaFlujos } from "./motion-flujo.ts";

const ID_SEGURO = /^[\w-]{1,64}$/;

export async function limpiarMotionDeUsuario(datos: string, usuarioId: string): Promise<{ flujos: number }> {
  if (!ID_SEGURO.test(usuarioId)) throw new Error("Identificador de usuario no válido.");
  const tabla = tablaFlujos(datos);
  let flujos = 0;
  for (const f of await tabla.list()) if (f.ownerId === usuarioId) { await tabla.remove(f.id); flujos++; }
  await rm(join(datos, "motion-biblioteca", usuarioId), { recursive: true, force: true });
  return { flujos };
}
