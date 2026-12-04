// Vigilancia periódica del gestor de motores (Fase 5, recursos).
// Qué hace: ejecuta `mantenimiento()` del gestor cada `intervaloMs` (caducidad de concesiones sin latido, tiempo máximo por
//   operación, liberación de motores inactivos). El temporizador es inyectable (pruebas) y por defecto NO retiene el proceso
//   (unref). Una ronda que falla no detiene la vigilancia. `detener()` espera a la ronda en curso: nada queda vivo.
//   También ofrece `conTope`, para la parada amable de un motor que puede estar colgado (nunca se espera sin límite).
// NO mata procesos: solo llama a lo que el gestor tiene registrado para cada motor propio.
// Falta verificar: intervalo adecuado en el PC real (ESTIMADO 5 s).

export type Programador = (f: () => void, ms: number) => { cancelar(): void };
export const INTERVALO_VIGILANCIA_MS = 5000;

const programadorReal: Programador = (f, ms) => {
  const t = setInterval(f, ms);
  (t as { unref?: () => void }).unref?.();
  return { cancelar: () => clearInterval(t) };
};

export type Vigilancia = { iniciar(): void; detener(): Promise<void>; readonly activa: boolean; readonly rondas: number };

export function crearVigilancia(o: { mantenimiento: () => Promise<unknown> | unknown; intervaloMs?: number; programar?: Programador; alError?: (e: unknown) => void }): Vigilancia {
  const programar = o.programar ?? programadorReal;
  let handle: { cancelar(): void } | null = null;
  let enCurso: Promise<void> = Promise.resolve();
  let ejecutando = false; let rondas = 0;
  const ronda = () => {
    if (ejecutando) return; // no se solapan rondas
    ejecutando = true;
    enCurso = (async () => { try { await o.mantenimiento(); } catch (e) { try { o.alError?.(e); } catch { /* el aviso no debe romper la vigilancia */ } } finally { rondas += 1; ejecutando = false; } })();
  };
  return {
    iniciar() { if (!handle) handle = programar(ronda, o.intervaloMs ?? INTERVALO_VIGILANCIA_MS); },
    async detener() { handle?.cancelar(); handle = null; await enCurso; },
    get activa() { return handle !== null; },
    get rondas() { return rondas; },
  };
}

/** Espera `p` como máximo `ms`; si vence, devuelve `{ vencio: true }` (la promesa original sigue sin ser esperada). */
export async function conTope<T>(p: Promise<T>, ms: number): Promise<{ vencio: false; valor: T } | { vencio: true }> {
  let t: ReturnType<typeof setTimeout> | undefined;
  const tope = new Promise<{ vencio: true }>((res) => { t = setTimeout(() => res({ vencio: true }), ms); }); // sin unref: quien lo espera necesita que dispare
  try { return await Promise.race([p.then((valor) => ({ vencio: false as const, valor })), tope]); } finally { clearTimeout(t); }
}
