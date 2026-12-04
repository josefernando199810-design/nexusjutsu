// ¿Hay una generación pesada usando (o a punto de usar) la GPU? Consulta tolerante al gestor/árbitro de recursos del proceso.
// Regla del usuario: el asistente NUNCA interrumpe una generación. Antes de usar GPU (chat, embeddings, análisis pesado) se consulta aquí:
// si hay motivo, el asistente responde con herramientas sin GPU y conocimiento almacenado, usa el modelo ligero/CPU configurado, o espera
// mostrando «Esperando recursos…».
// Acceso: `gestorRecursos`/`arbitro` de Servicios o globalThis[Symbol.for("nexusjutsu.arbitro")]. Si existe `disponibilidadPara(tipo)` (la añade
// el gestor de recursos: tipos «asistente-gpu», «asistente-cpu», «vision», «embeddings», «whisper»; devuelve `{ ahora, alternativa, motivo }`,
// quizá en una promesa) se usa; si no, `motivoEspera("pesado")` del árbitro actual. Sin árbitro se considera libre (no se inventa un bloqueo).
export const CLAVE_ARBITRO_GPU = Symbol.for("nexusjutsu.arbitro");
export type TipoUsoGpu = "asistente-gpu" | "asistente-cpu" | "vision" | "embeddings" | "whisper";
export type DisponibilidadGpu = { libre: boolean; motivo: string | null; alternativa: "cpu" | "modelo-ligero" | "esperar" | null };
const LIBRE: DisponibilidadGpu = { libre: true, motivo: null, alternativa: null };

type ArbitroTolerante = { disponibilidadPara?: (tipo: string) => unknown; motivoEspera?: (clase: "pesado" | "ligero") => string | null };

/** Interpreta lo que devuelva `disponibilidadPara` ({ahora, alternativa, motivo} y formas antiguas); undefined = forma no reconocida. */
export function interpretarDisponibilidad(r: unknown): DisponibilidadGpu | undefined {
  if (r === null || r === undefined || r === true) return LIBRE;
  if (r === false) return { libre: false, motivo: "hay una generación en curso", alternativa: null };
  if (typeof r === "string") return r ? { libre: false, motivo: r, alternativa: null } : LIBRE;
  if (typeof r === "object") {
    const o = r as Record<string, unknown>;
    const motivo = typeof o.motivo === "string" && o.motivo ? o.motivo : "hay una generación en curso";
    const alt = o.alternativa === "cpu" || o.alternativa === "modelo-ligero" || o.alternativa === "esperar" ? o.alternativa : null;
    if (o.ahora === false || o.disponible === false || o.libre === false || o.ocupado === true) return { libre: false, motivo, alternativa: alt };
    if (o.ahora === true || o.disponible === true || o.libre === true || o.ocupado === false) return LIBRE;
  }
  return undefined;
}

/** Disponibilidad de la GPU para `tipo` ahora mismo. Nunca lanza ni carga nada. */
export async function disponibilidadGpu(arbitro: unknown | null | undefined, tipo: TipoUsoGpu = "asistente-gpu"): Promise<DisponibilidadGpu> {
  const a = (arbitro ?? (globalThis as unknown as Record<symbol, unknown>)[CLAVE_ARBITRO_GPU] ?? null) as ArbitroTolerante | null;
  if (!a || typeof a !== "object") return LIBRE;
  try {
    if (typeof a.disponibilidadPara === "function") { const r = interpretarDisponibilidad(await a.disponibilidadPara(tipo)); if (r !== undefined) return r; }
    if (typeof a.motivoEspera === "function") { const m = a.motivoEspera("pesado"); return m ? { libre: false, motivo: m, alternativa: "esperar" } : LIBRE; }
  } catch { /* un fallo al consultar no debe tumbar el chat: se trata como libre */ }
  return LIBRE;
}
export const motivoGpuOcupada = async (arbitro: unknown | null | undefined, tipo: TipoUsoGpu = "asistente-gpu"): Promise<string | null> => (await disponibilidadGpu(arbitro, tipo)).motivo;
