// Secuencia cinematográfica — puente TOLERANTE hacia el montaje de vídeo (bloque S2). S1 y S2 se desarrollan en paralelo: aquí se
// carga por import dinámico lo que S2 publica, sin que S1 dependa de que ya exista (si falta, la sección de vídeo sigue mostrándose con
// el formulario completo y el botón avisa del motivo; nunca se simula un vídeo).
//   · lib/lab/secuencia/montaje/tipos.ts       → `validarPlanMontaje` (contrato: docs/lab/secuencia/CONTRATO_SECUENCIA.md)
//   · lib/lab/app/ejecutores/secuencia-montaje.ts → `ejecutoresSecuenciaMontaje(c)` → { "secuencia-video": Ejecutor }
// La ruta va en una variable a propósito: `tsc` no intenta resolver un módulo que puede no existir todavía.
import type { Ejecutor } from "../app/nucleo/trabajos.ts";
import type { ContextoEjecutores } from "../app/ejecutores/index.ts";

export type PuenteMontaje = {
  /** Valida y normaliza un plan; lanza Error en español si no es válido. null = el módulo de S2 aún no existe. */
  validarPlan: ((plan: unknown) => unknown) | null;
  ejecutores: ((c: ContextoEjecutores) => Record<string, Ejecutor>) | null;
  /** Por qué no está disponible (módulo ausente o con error al cargarse); null si todo cargó. */
  motivo: string | null;
};

async function intentar<T>(ruta: string, extraer: (m: Record<string, unknown>) => T | null): Promise<{ valor: T | null; motivo: string | null }> {
  try {
    const m = (await import(ruta)) as Record<string, unknown>;
    const v = extraer(m);
    return v ? { valor: v, motivo: null } : { valor: null, motivo: `El módulo ${ruta} no exporta lo esperado.` };
  } catch (e) {
    const x = e as { code?: string; message?: string };
    return { valor: null, motivo: x.code === "ERR_MODULE_NOT_FOUND" || /Cannot find module|Failed to load url|ENOENT/i.test(x.message ?? "") ? `El montaje de vídeo (${ruta}) aún no está instalado.` : `El montaje de vídeo no se pudo cargar: ${(x.message ?? "error").slice(0, 200)}` };
  }
}
export async function cargarPuente(rutaTipos = "../secuencia/montaje/tipos.ts", rutaEjecutores = "../app/ejecutores/secuencia-montaje.ts"): Promise<PuenteMontaje> {
  const t = await intentar(new URL(rutaTipos, import.meta.url).href, (m) => (typeof m.validarPlanMontaje === "function" ? (m.validarPlanMontaje as (x: unknown) => unknown) : null));
  const e = await intentar(new URL(rutaEjecutores, import.meta.url).href, (m) => (typeof m.ejecutoresSecuenciaMontaje === "function" ? (m.ejecutoresSecuenciaMontaje as PuenteMontaje["ejecutores"]) : null));
  return { validarPlan: t.valor, ejecutores: e.valor, motivo: e.motivo ?? t.motivo };
}
export const puenteMontaje: PuenteMontaje = await cargarPuente();

/**
 * Adapta el resultado de `validarPlanMontaje` de S2: `{ problemas: string[]; plan?: PlanMontaje }` (firma real de
 * lib/lab/secuencia/montaje/tipos.ts). Por tolerancia también acepta que devuelva el plan, `{ ok, plan, errores }` o que lance.
 * Devuelve el plan normalizado o lanza Error con TODOS los problemas en español.
 */
export function aplicarValidacion(validar: (x: unknown) => unknown, plan: unknown): unknown {
  const r = validar(plan) as { problemas?: unknown; ok?: boolean; errores?: unknown; plan?: unknown } | null;
  if (r && typeof r === "object") {
    if (Array.isArray(r.problemas)) {
      if (r.problemas.length || !r.plan) throw new Error(r.problemas.map(String).join(" ") || "El plan de montaje no es válido.");
      return r.plan;
    }
    if ("ok" in r) {
      if (r.ok === false) throw new Error(Array.isArray(r.errores) ? r.errores.map(String).join(" ") : String(r.errores ?? "El plan de montaje no es válido."));
      return r.plan ?? plan;
    }
  }
  return r ?? plan;
}
