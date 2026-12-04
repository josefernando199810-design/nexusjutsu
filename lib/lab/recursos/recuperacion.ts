// Recuperación tras fallo de memoria (Fase 5, recursos).
// Qué hace: tras un OOM combina classifyFailure/planRetry (oom.ts) con el árbitro: guarda el punto de progreso (callback
//   inyectado, para reanudar sin repetir lo hecho), LIBERA la concesión, libera el motor propio (callback inyectado), ESPERA a
//   que la memoria baje (medición + reloj de espera inyectados, con tope), vuelve a pedir turno pesado al árbitro y reintenta
//   con una estrategia más eficiente. Nunca baja la calidad en silencio (si no queda salida devuelve las opciones al usuario) y
//   nunca mata procesos ajenos. Máximo MAX_RETRIES reintentos automáticos.
// Al integrarse: liberarMotor sería POST /free de ComfyUI; medir, hardware.ts + inventarioASnapshot; guardarProgreso, el
//   manifiesto de etapas (lib/lab/etapas/reanudar.ts) o el almacén de trabajos. Falta verificar: los textos reales de OOM de
//   Windows/ComfyUI (ver oom.ts) y los tiempos de espera (ESTIMADOS). Las pruebas usan motores y reloj simulados.

import type { Arbitro, Concesion, SolicitudConcesion } from "./arbitro.ts";
import { classifyFailure, planRetry, MAX_RETRIES, type Attempt, type RetryPlan, type RetryRequest } from "./oom.ts";
import { evaluateStrategy, strategyLadder, type MemoryStrategy } from "./perfiles.ts";
import type { MemorySnapshot } from "./snapshot.ts";

export type UmbralMemoria = { vramLibreMinMB?: number; ramDisponibleMinMB?: number };
export type PuntoProgreso = { trabajoId: string; etapa: string; detalle?: Record<string, unknown> };

export type DependenciasRecuperacion = {
  arbitro: Arbitro;
  solicitud: SolicitudConcesion; // se reutiliza para volver a pedir turno (clase "pesado")
  medir: () => Promise<MemorySnapshot>;
  liberarMotor: () => Promise<void>; // libera SOLO nuestro motor (p. ej. POST /free)
  esperar: (ms: number, signal?: AbortSignal) => Promise<void>; // reloj de espera inyectado
  guardarProgreso: (p: PuntoProgreso) => Promise<void>;
  obtenerProgreso: () => PuntoProgreso;
  umbral?: UmbralMemoria;
  intervaloMs?: number; // por defecto 5000
  maxEsperas?: number; // por defecto 6
  signal?: AbortSignal;
};

export type ResultadoRecuperacion = {
  plan: RetryPlan;
  concesion: Concesion | null; // solo si plan.action === "retry"
  esperas: number; // cuántas veces se esperó a que bajara la memoria
  memoriaBajo: boolean;
  notas: string[];
};

// ¿Ya bajó la memoria? Con umbral explícito se exige; sin él, que alguna estrategia de la escalera quepa.
export function memoriaLista(snapshot: MemorySnapshot, request: RetryRequest, umbral?: UmbralMemoria): boolean {
  if (umbral && (umbral.vramLibreMinMB !== undefined || umbral.ramDisponibleMinMB !== undefined)) {
    if (umbral.vramLibreMinMB !== undefined && (snapshot.vramFreeMB ?? 0) < umbral.vramLibreMinMB) return false;
    if (umbral.ramDisponibleMinMB !== undefined && snapshot.ramAvailableMB < umbral.ramDisponibleMinMB) return false;
    return true;
  }
  const opts = { dynamicVram: request.dynamicVram };
  return strategyLadder(request.needs, snapshot, opts).some((s) => evaluateStrategy(snapshot, request.needs, s, 1, opts).fits);
}

// Un paso de recuperación. `concesionActual` es la que tenía el trabajo fallido (puede ser null si ya se liberó).
export async function recuperarTrasOOM(historial: Attempt[], request: RetryRequest, concesionActual: Concesion | null, deps: DependenciasRecuperacion): Promise<ResultadoRecuperacion> {
  const notas: string[] = [];
  const ultimo = historial[historial.length - 1];
  if (!ultimo || !classifyFailure(ultimo.error).isOom) {
    concesionActual?.liberar();
    return { plan: { action: "fail", reason: "El fallo no parece de memoria; no se reintenta automáticamente." }, concesion: null, esperas: 0, memoriaBajo: false, notas };
  }
  // 1) Guardar el progreso ANTES de tocar nada: así se puede reanudar aunque algo más falle.
  try { await deps.guardarProgreso(deps.obtenerProgreso()); notas.push("Se guardó el punto de progreso para reanudar."); }
  catch (error) { notas.push(`No se pudo guardar el punto de progreso (${error instanceof Error ? error.message : String(error)}); se continúa.`); }
  // 2) Liberar el turno y el motor propio.
  concesionActual?.liberar();
  try { await deps.liberarMotor(); } catch (error) { notas.push(`No se pudo liberar el motor (${error instanceof Error ? error.message : String(error)}); se espera igualmente.`); }
  // 3) Esperar a que la memoria baje.
  const intervalo = deps.intervaloMs ?? 5000, maxEsperas = deps.maxEsperas ?? 6;
  let esperas = 0, snapshot = await deps.medir();
  while (!memoriaLista(snapshot, request, deps.umbral) && esperas < maxEsperas) {
    if (deps.signal?.aborted) throw abortado(deps.signal);
    await deps.esperar(intervalo, deps.signal);
    if (deps.signal?.aborted) throw abortado(deps.signal);
    esperas += 1; snapshot = await deps.medir();
  }
  const memoriaBajo = memoriaLista(snapshot, request, deps.umbral);
  if (!memoriaBajo) notas.push(`La memoria no bajó tras ${esperas} esperas de ${intervalo} ms.`);
  // 4) Volver a pedir turno pesado (el gancho del árbitro puede descargar modelos del motor anterior) y volver a medir.
  const concesion = await deps.arbitro.adquirir({ ...deps.solicitud, clase: "pesado" }, deps.signal);
  let plan: RetryPlan;
  try { plan = planRetry(historial, await deps.medir(), request); }
  catch (error) { concesion.liberar(); throw error; }
  if (plan.action !== "retry") { concesion.liberar(); return { plan, concesion: null, esperas, memoriaBajo, notas }; }
  return { plan, concesion, esperas, memoriaBajo, notas };
}

function abortado(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const e = new Error("La recuperación se canceló."); e.name = "AbortError"; return e;
}

export type ResultadoEjecucion<T> =
  | { estado: "completado"; valor: T; intentos: number; historial: Attempt[] }
  | { estado: "requiere-usuario"; plan: Extract<RetryPlan, { action: "ask-user" }>; historial: Attempt[] }
  | { estado: "fallido"; motivo: string; historial: Attempt[] };

// Bucle completo: ejecuta con la estrategia inicial y, si hay OOM, recupera y reintenta (máx. MAX_RETRIES). Siempre libera.
export async function ejecutarConRecuperacion<T>(
  ejecutar: (estrategia: MemoryStrategy, intento: number, concesion: Concesion) => Promise<T>,
  estrategiaInicial: MemoryStrategy, request: RetryRequest, deps: DependenciasRecuperacion,
): Promise<ResultadoEjecucion<T>> {
  const historial: Attempt[] = [];
  let estrategia = estrategiaInicial;
  let concesion: Concesion | null = await deps.arbitro.adquirir({ ...deps.solicitud, clase: "pesado" }, deps.signal);
  try {
    for (let intento = 1; intento <= MAX_RETRIES + 1; intento++) {
      try {
        const valor = await ejecutar(estrategia, intento, concesion as Concesion);
        return { estado: "completado", valor, intentos: intento, historial };
      } catch (error) {
        const mensaje = error instanceof Error ? error.message : String(error);
        if (!classifyFailure(mensaje).isOom) return { estado: "fallido", motivo: mensaje, historial };
        historial.push({ strategy: estrategia, error: mensaje });
        const actual: Concesion | null = concesion; concesion = null; // recuperarTrasOOM se encarga de liberarla
        const r = await recuperarTrasOOM(historial, request, actual, deps);
        if (r.plan.action === "retry") { estrategia = r.plan.strategy; concesion = r.concesion; continue; }
        if (r.plan.action === "ask-user") return { estado: "requiere-usuario", plan: r.plan, historial };
        return { estado: "fallido", motivo: r.plan.reason, historial };
      }
    }
    return { estado: "fallido", motivo: "Se agotaron los reintentos automáticos.", historial };
  } finally {
    concesion?.liberar();
  }
}
