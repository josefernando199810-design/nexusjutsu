// Cola por turnos de las herramientas nuevas (fase 6). Ver docs/DISENO_MULTIUSUARIO.md, «Cola por turnos y límites».
// - Un único trabajo activo a la vez contra ComfyUI: un solo bucle (`drain`) por proceso, guardado en globalThis.
// - El estado de la cola vive en las generaciones (stage "queued", queuedAt, priority), así que sobrevive a un reinicio.
// - El orden lo decide planOrder (lib/queue/order.ts), el mismo que usa GET /api/queue para la posición.
// - El flujo heredado (POST /api/jobs, modo clásico) no pasa por aquí; mientras tenga un trabajo vigilado, no se arranca nada.
import type { Principal } from "../auth/principal.ts";
import type { Generation, QueueEntry } from "../contracts.ts";
import { HttpError } from "../http.ts";
import { allGenerations, getGeneration, isFinished, queue, updateGeneration } from "../library/generations.ts";
import { legacyActive } from "../library/watcher.ts";
import { activeRunIds, isToolGeneration, isBlocked, startRun } from "../tools/runner.ts";
import { averageDurations, estimateWaits, planOrder, type Waiting } from "./order.ts";

type SchedulerDeps = { legacyBusy: () => boolean | Promise<boolean>; retryMs: number };
const defaults: SchedulerDeps = { legacyBusy: legacyActive, retryMs: 3000 };
const q = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.tool-queue")] ??= { loop: null, again: false, timer: null, deps: { ...defaults } }) as {
  loop: Promise<void> | null;
  again: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  deps: SchedulerDeps;
};
export function setSchedulerDeps(deps: Partial<SchedulerDeps>) { q.deps = { ...defaults, ...deps }; }
/** Para runsIdle(): el bucle en marcha, si lo hay. */
export const schedulerLoop = () => q.loop;

const ownerKey = (generation: Pick<Generation, "ownerId">) => generation.ownerId ?? "";

export type Snapshot = {
  order: Generation[]; // en espera, en el orden en que empezarán
  active: Generation | null; // el que se ejecuta ahora
  averages: Map<string, number>;
};

/** Foto de la cola global calculada a partir de las generaciones guardadas. */
export async function snapshot(): Promise<Snapshot> {
  const tools = (await allGenerations()).filter(isToolGeneration);
  const running = new Set(activeRunIds());
  // Solo lo que encoló enqueue(): queuedAt lo escribe únicamente el servidor (ni el registro manual ni PATCH lo aceptan).
  const waiting = tools.filter((item) => item.stage === "queued" && item.queuedAt);
  const served = new Map<string, string>();
  for (const item of tools) {
    if (item.startedAt && (served.get(ownerKey(item)) ?? "") < item.startedAt) served.set(ownerKey(item), item.startedAt);
  }
  const entries: Waiting[] = waiting.map((item) => ({ id: item.id, owner: ownerKey(item), queuedAt: item.queuedAt!, priority: item.priority ?? null, tool: item.tool }));
  const byId = new Map(waiting.map((item) => [item.id, item]));
  return {
    order: planOrder(entries, served).map((entry) => byId.get(entry.id)!),
    active: tools.find((item) => running.has(item.id) && !isFinished(item)) ?? null,
    averages: averageDurations(tools),
  };
}

/**
 * GET /api/queue: lo que el principal puede ver (lib/library/generations.ts, queue) con su turno en la cola GLOBAL.
 * Un invitado ve cuántos trabajos hay en total y su posición, pero nada de los trabajos ajenos.
 * Los que esperan van primero, en el orden real de la cola.
 */
export async function queueEntries(principal: Principal, now = Date.now()): Promise<QueueEntry[]> {
  const [visible, { order, active, averages }] = await Promise.all([queue(principal), snapshot()]);
  const waits = estimateWaits(order, averages, active, now);
  const turn = new Map(order.map((item, index) => [item.id, { position: index + 1, etaSeconds: waits[index] }]));
  const admin = principal.role === "admin";
  const entries = visible.map((item): QueueEntry => {
    const found = item.stage === "queued" ? turn.get(item.id) : undefined;
    return { ...item, position: found?.position ?? null, total: found ? order.length : null, etaSeconds: found?.etaSeconds ?? null, ownerName: admin ? item.ownerId ?? null : null };
  });
  const waiting = entries.filter((item) => item.position !== null).sort((a, b) => a.position! - b.position!);
  return [...waiting, ...entries.filter((item) => item.position === null)];
}

/** Deja una generación (ya con sus archivos) en espera y despierta al planificador. */
export async function enqueue(id: string): Promise<Generation> {
  const saved = await updateGeneration(id, { stage: "queued", queuedAt: new Date().toISOString(), priority: null, progress: null });
  void kick();
  return saved;
}

/** Adelantar (solo administración, lo comprueba la ruta): pasa delante de la rotación y de los adelantados antes. */
export async function advance(id: string): Promise<Generation> {
  const generation = await getGeneration(id);
  if (!isToolGeneration(generation) || generation.stage !== "queued") throw new HttpError(409, "Solo se puede adelantar un trabajo que está esperando en la cola.");
  const top = Math.max(0, ...(await allGenerations()).filter((item) => item.stage === "queued").map((item) => item.priority ?? 0));
  const saved = await updateGeneration(id, { priority: top + 1 });
  void kick();
  return saved;
}

/** Arranca el bucle si no lo está. Un solo bucle a la vez: es lo que garantiza un solo trabajo activo. */
export function kick(): Promise<void> {
  q.again = true;
  if (!q.loop) q.loop = drain().finally(() => { q.loop = null; });
  return q.loop;
}

async function drain() {
  while (q.again) {
    q.again = false;
    for (;;) {
      if (await q.deps.legacyBusy()) return retryLater();
      const next = (await snapshot()).order[0];
      if (!next) break;
      // Sin await entre la lectura y el arranque: si se canceló mientras tanto, isBlocked lo dice (ver cancelRun).
      if (isBlocked(next.id)) continue;
      const done = startRun(next.id);
      await done; // nunca rechaza: un fallo queda en la generación y se sigue con el siguiente
    }
  }
}

function retryLater() {
  if (q.timer) return;
  q.timer = setTimeout(() => { q.timer = null; void kick(); }, q.deps.retryMs);
  q.timer.unref?.();
}
