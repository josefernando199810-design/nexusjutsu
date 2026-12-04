/*
 * Genjutsu Control · anatomía: editor de correspondencias (tabla hueso de origen -> hueso de destino) de la pantalla.
 *
 * Qué hace: convierte los campos del formulario (`map_<identidad>_<punto destino>` = punto humano, `n_<identidad>`,
 * `sp_<identidad>`) en un mapeo explícito y lo valida con `validarMapeoExplicito` (la validación decisiva es SIEMPRE la
 * del servidor). Solo ave y serpentiforme tienen editor: «otro» usa máscaras + flujo y humanoide/cuadrúpedo ya tienen
 * su mapa documentado. Puro; sin dependencias. Sin verificar: calidad visual real de cualquier mapeo.
 */
import type { Anatomia } from "../personajes.ts";
import { PUNTOS_COCO17 } from "../esqueletos.ts";
import { N_MAX_SERPIENTE, N_MIN_SERPIENTE, N_POR_DEFECTO_SERPIENTE } from "./topologias.ts";
import { resolverTopologia, validarMapeoExplicito, type MapeoExplicito, type ParExplicito, type PoliticaSinPareja, type RefTopologia } from "./transferencia.ts";

export interface MapeoGuardado { n?: number; sinPareja: PoliticaSinPareja; pares: ParExplicito[] }

export const tieneEditorDeMapeo = (a: Anatomia): boolean => a === "ave" || a === "serpentiforme";
export const PUNTOS_ORIGEN_EDITOR: readonly string[] = PUNTOS_COCO17;

export function destinoDeAnatomia(a: Anatomia, n?: number): RefTopologia | undefined {
  if (a === "ave") return { id: "ave22" };
  if (a === "serpentiforme") return { id: "serpiente", n: n ?? N_POR_DEFECTO_SERPIENTE };
  return undefined;
}

/** Puntos de destino que se muestran como filas del editor. */
export function filasDelEditor(a: Anatomia, n?: number): string[] {
  const d = destinoDeAnatomia(a, n);
  const r = d ? resolverTopologia(d) : undefined;
  return r && r.ok ? r.def.puntos : [];
}

export function mapeoExplicitoDe(a: Anatomia, g: MapeoGuardado): MapeoExplicito | undefined {
  const destino = destinoDeAnatomia(a, g.n);
  return destino ? { origen: { id: "coco17" }, destino, pares: g.pares, sinPareja: g.sinPareja } : undefined;
}

export type ResultadoFormularioMapeo = { ok: true; mapeo: MapeoGuardado | undefined } | { ok: false; errores: string[] };

/** Lee el mapeo de un formulario. Sin ninguna pareja rellenada -> sin mapeo (método de máscaras + flujo). */
export function mapeoDeFormulario(identidad: string, anatomia: Anatomia, form: URLSearchParams): ResultadoFormularioMapeo {
  if (!tieneEditorDeMapeo(anatomia)) return { ok: true, mapeo: undefined };
  let n: number | undefined;
  if (anatomia === "serpentiforme") {
    const bruto = (form.get(`n_${identidad}`) ?? "").trim();
    n = bruto === "" ? N_POR_DEFECTO_SERPIENTE : Number(bruto);
    if (!Number.isInteger(n) || n < N_MIN_SERPIENTE || n > N_MAX_SERPIENTE) return { ok: false, errores: [`El número de puntos de la cadena debe ser un entero de ${N_MIN_SERPIENTE} a ${N_MAX_SERPIENTE}.`] };
  }
  const sp = form.get(`sp_${identidad}`) ?? "libre";
  if (sp !== "libre" && sp !== "fijo") return { ok: false, errores: ["La política de huesos sin pareja debe ser «libre» o «fijo»."] };
  const pares: ParExplicito[] = [];
  for (const destino of filasDelEditor(anatomia, n)) {
    const origen = (form.get(`map_${identidad}_${destino}`) ?? "").trim();
    if (origen) pares.push({ origen, destino });
  }
  if (pares.length === 0) return { ok: true, mapeo: n === undefined ? undefined : { n, sinPareja: sp, pares: [] } };
  const g: MapeoGuardado = { ...(n === undefined ? {} : { n }), sinPareja: sp, pares };
  const r = validarMapeoExplicito(mapeoExplicitoDe(anatomia, g)!);
  return r.ok ? { ok: true, mapeo: g } : { ok: false, errores: r.errores.map((e) => `Identidad ${identidad}: ${e}`) };
}
