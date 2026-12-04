// Carpetas vigiladas — qué carpetas puede vigilar cada usuario.
// - Administración: cualquier carpeta válida (la define ella como dueña del equipo).
// - Invitado: SOLO dentro de las raíces que la administración le permite o de su área de datos (`<datos>/carpetas-vigiladas/areas/u-<id>`).
// La ruta se valida con validarRaiz (modelos/raices.ts: UNC, «C:foo», «..», existencia, realpath, no raíz de disco) y se COMPARA por su ruta real,
// así un enlace simbólico o una unión que salga de la raíz permitida se rechaza. Se guarda y se vigila la ruta real.
import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { estaDentroDe } from "../importador/rutas.ts";
import { validarRaiz } from "../modelos/raices.ts";

export type ResultadoCarpeta = { ok: true; real: string } | { ok: false; motivo: string };

export const areaDeUsuario = (datos: string, usuarioId: string) => join(datos, "carpetas-vigiladas", "areas", `u-${usuarioId.replace(/[^a-z0-9_-]/gi, "_")}`);

export async function resolverCarpeta(ruta: string, o: { esAdmin: boolean; raicesInvitado: readonly string[]; area: string; plataforma?: NodeJS.Platform }): Promise<ResultadoCarpeta> {
  const plataforma = o.plataforma ?? process.platform;
  const v = await validarRaiz(ruta, plataforma);
  if (!v.ok) return { ok: false, motivo: v.motivo };
  if (o.esAdmin) return { ok: true, real: v.real };
  for (const raiz of [...o.raicesInvitado, o.area]) {
    let real: string;
    try { real = await realpath(raiz); } catch { continue; } // raíz que ya no existe: no concede nada
    if (estaDentroDe(real, v.real, plataforma)) return { ok: true, real: v.real };
  }
  return { ok: false, motivo: "Solo puedes vigilar carpetas dentro de las que permite la administración o de tu área de datos." };
}
