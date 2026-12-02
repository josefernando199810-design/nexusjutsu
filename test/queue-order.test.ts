// Fase 6: orden de turnos de la cola (función pura) y estimación del tiempo de espera.
import assert from "node:assert/strict";
import test from "node:test";
import { averageDurations, estimateWaits, planOrder, type Waiting } from "../lib/queue/order.ts";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 2, 10, minute)).toISOString();
const job = (id: string, owner: string, minute: number, extra: Partial<Waiting> = {}): Waiting => ({ id, owner, queuedAt: at(minute), priority: null, tool: "text-to-image", ...extra });
const ids = (items: Waiting[]) => items.map((item) => item.id);

test("rotación justa: A,A,A,B en cola → A,B,A,A", () => {
  const order = planOrder([job("a1", "ana", 1), job("a2", "ana", 2), job("a3", "ana", 3), job("b1", "beto", 4)], new Map());
  assert.deepEqual(ids(order), ["a1", "b1", "a2", "a3"]);
});

test("un solo dueño: sus trabajos van seguidos en orden de llegada", () => {
  const order = planOrder([job("a3", "ana", 3), job("a1", "ana", 1), job("a2", "ana", 2)], new Map());
  assert.deepEqual(ids(order), ["a1", "a2", "a3"]);
});

test("el dueño atendido hace menos tiempo espera: sin dueño (administración) cuenta como uno más", () => {
  // Ana acaba de usar la máquina; la administración (owner "") y Beto no.
  const served = new Map([["ana", at(30)], ["beto", at(5)]]);
  const order = planOrder([job("a1", "ana", 1), job("b1", "beto", 2), job("x1", "", 3), job("x2", "", 4)], served);
  assert.deepEqual(ids(order), ["x1", "b1", "a1", "x2"]);
});

test("adelantar (priority) pasa delante de la rotación; el último adelantado va primero (y cuenta como turno servido)", () => {
  const order = planOrder([job("a1", "ana", 1), job("b1", "beto", 2), job("a2", "ana", 3, { priority: 1 }), job("b2", "beto", 4, { priority: 2 })], new Map());
  assert.deepEqual(ids(order), ["b2", "a2", "b1", "a1"]);
});

test("media de duración: últimos 10 completados de cada herramienta", () => {
  // Los dos más antiguos (terminados hace una hora) duraron 1000 s y quedan fuera de los 10 últimos.
  const done = Array.from({ length: 12 }, (_, i) => {
    const start = i < 2 ? at(i - 60) : at(i);
    return { tool: "t", stage: "completed" as const, startedAt: start, finishedAt: new Date(Date.parse(start) + (i < 2 ? 1000 : 10) * 1000).toISOString() };
  });
  const averages = averageDurations([...done, { tool: "t", stage: "failed", startedAt: at(1), finishedAt: at(50) }]);
  assert.equal(averages.get("t"), 10);
});

test("espera estimada: trabajos por delante más lo que le queda al activo; sin datos, null", () => {
  const order = [job("a1", "ana", 1), job("b1", "beto", 2, { tool: "video" }), job("a2", "ana", 3, { tool: "nuevo" })];
  const averages = new Map([["text-to-image", 30], ["video", 100]]);
  const now = Date.parse(at(20));
  const active = { tool: "text-to-image", startedAt: new Date(now - 20_000).toISOString() };
  assert.deepEqual(estimateWaits(order, averages, active, now), [10, 40, 140]);
  assert.deepEqual(estimateWaits(order, averages, null, now), [0, 30, 130]);
  assert.deepEqual(estimateWaits([job("z", "ana", 1, { tool: "nuevo" }), ...order], averages, null, now), [0, null, null, null]);
  assert.deepEqual(estimateWaits(order, averages, { tool: "nuevo", startedAt: at(19) }, now), [null, null, null]);
});
