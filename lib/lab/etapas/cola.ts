// Orden de la cola tras un reinicio: función pura. Ordena los encolados por queuedAt y luego id, y separa los que
// estaban en ejecución para reconciliarlos con el motor (ver planResume). Ignora los terminados.
// Al integrarse: alimentar con las filas persistidas de lib/queue/.
export type QueueEntry = { id: string; queuedAt: number | string; status: string };
export type RestoredQueue<T extends QueueEntry> = { queued: T[]; toReconcile: T[] };

function ms(value: number | string): number {
  const n = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER;
}

export function restoreQueueOrder<T extends QueueEntry>(entries: readonly T[]): RestoredQueue<T> {
  const cmp = (a: T, b: T) => ms(a.queuedAt) - ms(b.queuedAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return {
    queued: entries.filter((e) => e.status === "queued").sort(cmp),
    toReconcile: entries.filter((e) => e.status === "running").sort(cmp),
  };
}
