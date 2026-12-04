// Turno de recursos para el análisis pesado (modelo de visión, transcripción) mediante el árbitro compartido (lib/lab/recursos/arbitro.ts).
// Regla del usuario: NUNCA se interrumpe una generación. Se pide una concesión «pesado» (máximo 1 a la vez): si una generación la tiene,
// el análisis espera EN COLA (el adjunto sigue «procesando» con el motivo en español) y, pasado `esperaMaxMs`, se POSPONE (el
// analizador lo informa como «no-disponible»). La concesión se libera siempre. Al conceder, el árbitro ejecuta su gancho (descarga
// del asistente y, tras ComfyUI, la liberación de su memoria). El árbitro del proceso se comparte por globalThis[Symbol.for("nexusjutsu.arbitro")].
import type { Arbitro } from "../../recursos/arbitro.ts";
import { POSPUESTO, type PesadoConContexto } from "./tipos.ts";

export const CLAVE_ARBITRO = Symbol.for("nexusjutsu.arbitro");
export const arbitroDelProceso = (): Arbitro | null => ((globalThis as unknown as Record<symbol, Arbitro | undefined>)[CLAVE_ARBITRO] ?? null);

export function crearPesadoConArbitro(op: { arbitro: () => Arbitro | null; esperaMaxMs?: number }): PesadoConContexto {
  const esperaMax = op.esperaMaxMs ?? 10 * 60_000;
  return async (etiqueta, fn, ctx) => {
    const arb = op.arbitro();
    if (!arb) return fn();
    const motivo = arb.motivoEspera("pesado");
    if (motivo) ctx.progreso(null, `En espera (${etiqueta === "vision" ? "modelo de visión" : "transcripción"}): ${motivo}. No se interrumpe ninguna generación.`);
    const ctl = new AbortController();
    let agotado = false;
    const t = setTimeout(() => { agotado = true; ctl.abort(); }, esperaMax);
    const fuera = () => ctl.abort();
    if (ctx.signal?.aborted) ctl.abort(); else ctx.signal?.addEventListener("abort", fuera, { once: true });
    let concesion;
    try { concesion = await arb.adquirir({ clase: "pesado", motor: "asistente", prioridad: -10 }, ctl.signal); }
    catch (e) { if (agotado) return POSPUESTO; throw e; }
    finally { clearTimeout(t); ctx.signal?.removeEventListener("abort", fuera); }
    try { ctx.progreso(null, "Procesando"); return await fn(); } finally { concesion.liberar(); }
  };
}
