// Uso TOLERANTE del gestor de recursos desde el asistente (análisis de adjuntos, embeddings, reranker).
// Qué hace: `conMotor(gestor, "vision", …, fn)` pide el turno del motor registrado en el gestor (lib/lab/recursos/motores.ts: `usar`), ejecuta `fn`
// y libera el turno SIEMPRE. Si no hay gestor (árbitro simple, pruebas, `arbitro:false`) o el motor no está registrado, ejecuta `fn` sin más: el
// asistente nunca depende del gestor para funcionar. Nunca interrumpe una generación: `usar` espera su turno en la cola del árbitro.
// El registro de los motores (visión, embeddings, whisper, remotion) está en lib/lab/motores/registro-asistente.ts.
export type ConcesionTolerante = { liberar(): void };
export type GestorTolerante = {
  motoresRegistrados?: () => string[];
  usar?: (motor: string, t: { trabajoId?: string; tipo?: string; prioridad?: number; signal?: AbortSignal }) => Promise<ConcesionTolerante>;
  disponibilidadPara?: (tipo: string) => Promise<{ ahora: boolean; alternativa: "cpu" | "modelo-ligero" | "esperar" | null; motivo: string }>;
};

/** Devuelve el gestor si `x` tiene la forma de uno (usar + motoresRegistrados); si no, null. */
export function comoGestor(x: unknown): GestorTolerante | null {
  const g = x as GestorTolerante | null | undefined;
  return g && typeof g === "object" && typeof g.usar === "function" && typeof g.motoresRegistrados === "function" ? g : null;
}
export const motorRegistrado = (g: GestorTolerante | null, motor: string): boolean => { try { return !!g?.motoresRegistrados?.().includes(motor); } catch { return false; } };

export async function conMotor<T>(gestor: unknown | null | undefined, motor: string, op: { tipo?: string; signal?: AbortSignal; esperaMaxMs?: number }, fn: () => Promise<T>): Promise<T> {
  const g = comoGestor(gestor);
  if (!g || !motorRegistrado(g, motor)) return fn();
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), op.esperaMaxMs ?? 60_000);
  const fuera = () => ctl.abort();
  if (op.signal?.aborted) ctl.abort(); else op.signal?.addEventListener("abort", fuera, { once: true });
  let c: ConcesionTolerante;
  try { c = await g.usar!(motor, { ...(op.tipo ? { tipo: op.tipo } : {}), prioridad: -10, signal: ctl.signal }); }
  finally { clearTimeout(t); op.signal?.removeEventListener("abort", fuera); }
  try { return await fn(); } finally { c.liberar(); }
}
