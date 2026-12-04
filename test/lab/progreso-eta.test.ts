// Pruebas del estimador de ETA y formato de progreso (puras, con tiempos simulados).
import test from "node:test";
import assert from "node:assert/strict";
import {
  createTracker, estimateEta, historyRate, recordHistory, combineFragmentEta, formatProgress, formatDuration,
} from "../../lib/lab/progreso/eta.ts";
import type { HistoryEntry } from "../../lib/lab/progreso/eta.ts";

test("sin muestras y sin historial -> calculando", () => {
  assert.deepEqual(estimateEta({ status: "en_curso", totalSteps: 20, samples: [] }), { kind: "calculando" });
  const t = createTracker(0, 20);
  assert.deepEqual(t.estimate(), { kind: "calculando" });
});

test("una muestra o menos de 5 s medidos -> calculando", () => {
  const t = createTracker(0, 20);
  t.record(1000, 1);
  assert.equal(t.estimate().kind, "calculando");
  t.record(3000, 2);
  assert.equal(t.estimate().kind, "calculando");
  t.record(6000, 3);
  assert.equal(t.estimate().kind, "estimado");
});

test("con muestras: velocidad medida", () => {
  const t = createTracker(0, 20);
  t.record(0, 0);
  t.record(10000, 5); // 2 s/paso
  const e = t.estimate();
  assert.equal(e.kind, "estimado");
  if (e.kind === "estimado") {
    assert.equal(e.source, "medido");
    assert.equal(e.msPerStep, 2000);
    assert.equal(e.remainingMs, 30000);
  }
});

test("solo historial: da ETA sin muestras; mezcla con medido", () => {
  const hist: HistoryEntry[] = [
    { tool: "t2v", model: "wan", resolution: "480p", hardware: "gpu1", steps: 20, durationMs: 40000 },
    { tool: "t2v", model: "wan", resolution: "480p", hardware: "gpu1", steps: 20, durationMs: 60000 },
    { tool: "t2v", model: "otro", resolution: "480p", hardware: "gpu1", steps: 20, durationMs: 1000 },
  ];
  const rate = historyRate(hist, { tool: "t2v", model: "wan", resolution: "480p", hardware: "gpu1" });
  assert.equal(rate, 2500);
  assert.equal(historyRate(hist, { tool: "x", model: "wan", resolution: "480p", hardware: "gpu1" }), null);
  const h = estimateEta({ status: "en_curso", totalSteps: 20, samples: [], historyMsPerStep: rate });
  assert.deepEqual(h, { kind: "estimado", remainingMs: 50000, msPerStep: 2500, source: "historial" });
  // medido 1000 ms/paso, historial 2500, 10/20 hechos -> peso medido 0.65
  const m = estimateEta({ status: "en_curso", totalSteps: 20, samples: [{ tMs: 0, done: 0 }, { tMs: 10000, done: 10 }], historyMsPerStep: rate });
  assert.equal(m.kind, "estimado");
  if (m.kind === "estimado") {
    assert.equal(m.source, "mezcla");
    assert.ok(Math.abs(m.msPerStep - (0.65 * 1000 + 0.35 * 2500)) < 1e-9);
  }
  assert.throws(() => recordHistory([], { tool: "a", model: "b", resolution: "c", hardware: "d", steps: 0, durationMs: 5 }), /historial/);
  assert.equal(recordHistory([], hist[0]).length, 1);
});

test("velocidad variable: la ETA sigue a la ventana reciente", () => {
  const t = createTracker(0, 100);
  for (let i = 0; i <= 10; i++) t.record(i * 1000, i); // 1 s/paso
  const lento = t.estimate();
  // se acelera a 0.2 s/paso durante los últimos 5 registros
  let now = 10000, done = 10;
  for (let i = 0; i < 5; i++) { now += 200; done += 1; t.record(now, done); }
  const rapido = t.estimate();
  assert.ok(lento.kind === "estimado" && rapido.kind === "estimado");
  if (lento.kind === "estimado" && rapido.kind === "estimado") {
    assert.equal(lento.msPerStep, 1000);
    assert.ok(rapido.msPerStep < 400);
    assert.ok(rapido.remainingMs < lento.remainingMs);
  }
});

test("pausa no cuenta como tiempo activo y no da ETA; reanudar continúa", () => {
  const t = createTracker(0, 20);
  t.record(0, 0);
  t.record(10000, 5);
  t.pause(10000);
  assert.deepEqual(t.estimate(), { kind: "pausado" });
  assert.equal(t.elapsedMs(70000), 10000);
  t.resume(70000);
  t.record(80000, 10); // 10 s activos para 5 pasos más
  const e = t.estimate();
  assert.ok(e.kind === "estimado" && e.msPerStep === 2000);
  assert.equal(t.elapsedMs(80000), 20000);
  assert.throws(() => t.resume(80000), /reanudar/);
});

test("cancelación: no da ETA y no admite más progreso", () => {
  const t = createTracker(0, 20);
  t.record(0, 0);
  t.record(10000, 5);
  t.cancel(12000);
  assert.deepEqual(t.estimate(), { kind: "cancelado" });
  assert.equal(t.elapsedMs(99999), 12000);
  assert.throws(() => t.record(13000, 6), /cancelado/);
  t.complete(20000); // no cambia un estado final
  assert.equal(t.status(), "cancelado");
  assert.equal(estimateEta({ status: "cancelado", totalSteps: 20, samples: [], historyMsPerStep: 100 }).kind, "cancelado");
});

test("completado y fallido", () => {
  const t = createTracker(0, 2);
  t.record(0, 0);
  t.record(6000, 2);
  assert.deepEqual(t.estimate(), { kind: "terminado" });
  const f = createTracker(0, 5);
  f.fail(100);
  assert.deepEqual(f.estimate(), { kind: "fallido" });
});

test("validaciones del tracker", () => {
  assert.throws(() => createTracker(0, 0), /pasos/);
  const t = createTracker(0, 5);
  t.record(100, 2);
  assert.throws(() => t.record(200, 1), /retroceder/);
  assert.throws(() => t.record(200, 9), /entre 0/);
});

test("combineFragmentEta: pendientes con duración media o con pasos por fragmento", () => {
  const cur = { kind: "estimado", remainingMs: 10000, msPerStep: 1000, source: "medido" } as const;
  assert.equal((combineFragmentEta(cur, 2, [30000, 50000]) as { remainingMs: number }).remainingMs, 90000);
  assert.equal((combineFragmentEta(cur, 2, [], 20) as { remainingMs: number }).remainingMs, 50000);
  assert.deepEqual(combineFragmentEta(cur, 2, []), { kind: "calculando" });
  assert.deepEqual(combineFragmentEta({ kind: "calculando" }, 2, [1]), { kind: "calculando" });
  assert.deepEqual(combineFragmentEta({ kind: "cancelado" }, 2, [1]), { kind: "cancelado" });
});

test("formatProgress en español", () => {
  const base = { status: "en_curso" as const, stage: { index: 2, total: 4 }, model: "Wan 2.1", fragment: { index: 3, total: 7 }, elapsedMs: 80000 };
  assert.equal(
    formatProgress({ ...base, eta: { kind: "estimado", remainingMs: 170000, msPerStep: 1, source: "medido" } }),
    "Etapa 2 de 4 · Modelo Wan 2.1 · Fragmento 3 de 7 · 1 min 20 s transcurridos · quedan ~3 min",
  );
  assert.equal(
    formatProgress({ ...base, eta: { kind: "calculando" } }),
    "Etapa 2 de 4 · Modelo Wan 2.1 · Fragmento 3 de 7 · 1 min 20 s transcurridos · Calculando…",
  );
  const full = formatProgress({ ...base, eta: { kind: "calculando" }, queuePosition: 2, usage: { vramMb: 10240, ramMb: 20480 } });
  assert.match(full, /^En cola: posición 2 · Etapa 2/);
  assert.match(full, /VRAM 10\.0 GB · RAM 20\.0 GB$/);
  assert.match(formatProgress({ ...base, eta: { kind: "cancelado" } }), /Cancelado$/);
  assert.match(formatProgress({ ...base, eta: { kind: "pausado" } }), /En pausa$/);
  assert.equal(formatDuration(3_900_000), "1 h 5 min");
  assert.equal(formatDuration(45000), "45 s");
});
