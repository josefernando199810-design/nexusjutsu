// Orden de turnos de la cola (fase 6) y estimación de la espera. Funciones puras: el planificador
// (lib/queue/scheduler.ts) y GET /api/queue usan exactamente el mismo orden.
import type { Generation } from "../contracts.ts";

/** Un trabajo en espera. `owner` es el ownerId o "" (administración sin cuenta / sin dueño), que cuenta como un dueño más. */
export type Waiting = { id: string; owner: string; queuedAt: string; priority: number | null; tool: string };

const byArrival = (a: Waiting, b: Waiting) => a.queuedAt.localeCompare(b.queuedAt) || a.id.localeCompare(b.id);

/**
 * Orden en que se ejecutarán los trabajos en espera.
 * 1. Los adelantados por la administración (`priority`), el de prioridad más alta primero.
 * 2. El resto por rotación: le toca al dueño atendido hace más tiempo (`served`: última vez que empezó un trabajo suyo;
 *    sin entrada = nunca o hace mucho), y a igualdad, al que lleva más esperando. Dentro de cada dueño, por llegada.
 * Si solo espera un dueño, sus trabajos van seguidos. Cada turno asignado cuenta como «atendido ahora» para el siguiente.
 */
export function planOrder(waiting: Waiting[], served: Map<string, string>): Waiting[] {
  const lastServed = new Map(served);
  let clock = 0; // turnos simulados: siempre más recientes que cualquier fecha real
  const turn = (owner: string) => lastServed.set(owner, `~${String(++clock).padStart(9, "0")}`); // "~" ordena después de los dígitos de una fecha ISO

  const result: Waiting[] = [];
  const prioritized = waiting.filter((item) => item.priority !== null).sort((a, b) => (b.priority! - a.priority!) || byArrival(a, b));
  for (const item of prioritized) { result.push(item); turn(item.owner); }

  const lines = new Map<string, Waiting[]>();
  for (const item of waiting.filter((entry) => entry.priority === null).sort(byArrival)) {
    lines.set(item.owner, [...(lines.get(item.owner) ?? []), item]);
  }
  while (lines.size) {
    let next: string | null = null;
    for (const [owner, line] of lines) {
      if (next === null) { next = owner; continue; }
      const [a, b] = [lastServed.get(owner) ?? "", lastServed.get(next) ?? ""];
      if (a < b || (a === b && byArrival(line[0], lines.get(next)![0]) < 0)) next = owner;
    }
    const line = lines.get(next!)!;
    result.push(line.shift()!);
    turn(next!);
    if (!line.length) lines.delete(next!);
  }
  return result;
}

type Finished = Pick<Generation, "tool" | "stage" | "startedAt" | "finishedAt">;

/** Media en segundos de los últimos 10 trabajos completados de cada herramienta. */
export function averageDurations(items: Finished[], last = 10): Map<string, number> {
  const byTool = new Map<string, { finishedAt: string; seconds: number }[]>();
  for (const item of items) {
    if (item.stage !== "completed" || !item.startedAt || !item.finishedAt) continue;
    const seconds = (Date.parse(item.finishedAt) - Date.parse(item.startedAt)) / 1000;
    if (!Number.isFinite(seconds) || seconds < 0) continue;
    byTool.set(item.tool, [...(byTool.get(item.tool) ?? []), { finishedAt: item.finishedAt, seconds }]);
  }
  const averages = new Map<string, number>();
  for (const [tool, runs] of byTool) {
    const recent = runs.sort((a, b) => b.finishedAt.localeCompare(a.finishedAt)).slice(0, last);
    averages.set(tool, recent.reduce((sum, run) => sum + run.seconds, 0) / recent.length);
  }
  return averages;
}

/**
 * Segundos de espera hasta que empiece cada trabajo de `order`: lo que le queda al activo (su media menos lo que lleva)
 * más la media de cada trabajo que va por delante (la de su herramienta). Si falta una media necesaria, null.
 */
export function estimateWaits(order: Pick<Waiting, "tool">[], averages: Map<string, number>, active: { tool: string; startedAt: string | null } | null, now = Date.now()): (number | null)[] {
  let wait: number | null = 0;
  if (active) {
    const average = averages.get(active.tool);
    const elapsed = active.startedAt ? Math.max(0, (now - Date.parse(active.startedAt)) / 1000) : 0;
    wait = average === undefined ? null : Math.max(0, average - elapsed);
  }
  return order.map((item) => {
    const current = wait === null ? null : Math.round(wait);
    const average = averages.get(item.tool);
    wait = wait === null || average === undefined ? null : wait + average;
    return current;
  });
}
