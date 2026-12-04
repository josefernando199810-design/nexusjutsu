// Turno de recursos para el análisis pesado (modelo de visión, transcripción) mediante el árbitro compartido (lib/lab/recursos/arbitro.ts).
// Regla del usuario: NUNCA se interrumpe una generación. Se pide una concesión «pesado» (máximo 1 a la vez): si una generación la tiene,
// el análisis espera EN COLA (el adjunto sigue «procesando» con el motivo en español) y, pasado `esperaMaxMs`, se POSPONE (el
// analizador lo informa como «no-disponible»). La concesión se libera siempre. Al conceder, el árbitro ejecuta su gancho (descarga
// del asistente y, tras ComfyUI, la liberación de su memoria). El árbitro del proceso se comparte por globalThis[Symbol.for("nexusjutsu.arbitro")].
import type { Arbitro } from "../../recursos/arbitro.ts";
import { POSPUESTO, type PesadoConContexto } from "./tipos.ts";
import { comoGestor, motorRegistrado } from "../uso-motores.ts";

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

const MOTOR_DE_ETIQUETA: Record<string, "vision" | "whisper"> = { vision: "vision", transcripcion: "whisper" };
const QUE = { vision: "modelo de visión", whisper: "transcripción" } as const;

/**
 * Turno de recursos mediante el GESTOR (motores `vision` y `whisper` registrados por lib/lab/motores/registro-asistente.ts). Antes de pedir el
 * turno consulta `disponibilidadPara` (visión/whisper en GPU: espera a que no haya un pesado activo ni falte memoria; whisper en CPU: solo RAM) y
 * muestra «En espera…» sin interrumpir nada; pasado `esperaMaxMs` el análisis se POSPONE. Sin gestor o con el motor sin registrar usa `respaldo`
 * (el comportamiento anterior sobre el árbitro simple). La concesión se libera siempre.
 */
export function crearPesadoConGestor(op: { gestor: () => unknown | null; respaldo: PesadoConContexto; esperaMaxMs?: number; sondeoMs?: number; whisperSinGpu?: () => boolean; dormir?: (ms: number, signal?: AbortSignal) => Promise<void> }): PesadoConContexto {
  const esperaMax = op.esperaMaxMs ?? 10 * 60_000, sondeo = op.sondeoMs ?? 2000;
  const dormir = op.dormir ?? ((ms: number, signal?: AbortSignal) => new Promise<void>((r) => { const t = setTimeout(r, ms); signal?.addEventListener("abort", () => { clearTimeout(t); r(); }, { once: true }); }));
  return async (etiqueta, fn, ctx) => {
    const g = comoGestor(op.gestor());
    const motor = MOTOR_DE_ETIQUETA[etiqueta];
    if (!g || !motor || !motorRegistrado(g, motor)) return op.respaldo(etiqueta, fn, ctx);
    const tipo = motor === "vision" ? "vision" : op.whisperSinGpu?.() ? "asistente-cpu" : "whisper";
    const limite = Date.now() + esperaMax;
    let avisado = false;
    for (;;) {
      if (ctx.signal?.aborted) throw Object.assign(new Error("Cancelado."), { name: "AbortError" });
      const d = g.disponibilidadPara ? await g.disponibilidadPara(tipo).catch(() => null) : null;
      if (!d || d.ahora) break;
      if (!avisado) { ctx.progreso(null, `En espera (${QUE[motor]}): ${d.motivo} No se interrumpe ninguna generación.`); avisado = true; }
      if (Date.now() >= limite) return POSPUESTO;
      await dormir(sondeo, ctx.signal);
    }
    const ctl = new AbortController();
    let agotado = false;
    const t = setTimeout(() => { agotado = true; ctl.abort(); }, Math.max(1, limite - Date.now()));
    const fuera = () => ctl.abort();
    if (ctx.signal?.aborted) ctl.abort(); else ctx.signal?.addEventListener("abort", fuera, { once: true });
    let c;
    try { c = await g.usar!(motor, { tipo: `asistente-${motor}`, prioridad: -10, signal: ctl.signal }); }
    catch (e) { if (agotado) return POSPUESTO; throw e; }
    finally { clearTimeout(t); ctx.signal?.removeEventListener("abort", fuera); }
    try { ctx.progreso(null, "Procesando"); return await fn(); } finally { c.liberar(); }
  };
}
