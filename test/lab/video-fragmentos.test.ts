// Pruebas puras (simuladas, sin ffmpeg) del planificador de fragmentos.
import test from "node:test";
import assert from "node:assert/strict";
import { planSegments, planSelectiveRetry, isValidFrameCount } from "../../lib/lab/video/fragmentos.ts";

test("regla 4k+1: todos los segmentos generan 4k+1 y cubren el total", () => {
  const plan = planSegments({ durationSec: 10, fps: 16, maxFramesPerSegment: 81, overlapFrames: 8 });
  assert.equal(plan.totalFrames, 160);
  for (const s of plan.segments) assert.ok(isValidFrameCount(s.frames, 4), `frames ${s.frames}`);
  assert.equal(plan.segments[0].startFrame, 0);
  assert.equal(plan.segments.at(-1)!.endFrame, 160);
  for (let i = 1; i < plan.segments.length; i++) {
    assert.equal(plan.segments[i].startFrame, plan.segments[i - 1].startFrame + plan.segments[i - 1].frames - 8);
  }
});

test("maxFrames no válido se reduce a 4k+1 (80 -> 77)", () => {
  const plan = planSegments({ durationSec: 10, fps: 16, maxFramesPerSegment: 80, overlapFrames: 4 });
  assert.equal(plan.maxValidFrames, 77);
  assert.equal(plan.segments[0].frames, 77);
});

test("último segmento corto: se redondea a 4k+1 y se recortan los fotogramas sobrantes", () => {
  const plan = planSegments({ durationSec: 4, fps: 24, maxFramesPerSegment: 81, overlapFrames: 8 }); // 96 fotogramas
  assert.equal(plan.segments.length, 2);
  const last = plan.segments[1];
  assert.equal(last.startFrame, 73);
  assert.equal(last.usefulFrames, 23);
  assert.equal(last.frames, 25);
  assert.equal(last.endFrame, 96);
});

test("un solo segmento si cabe", () => {
  const plan = planSegments({ durationSec: 2, fps: 16, maxFramesPerSegment: 81, overlapFrames: 8 }); // 32
  assert.equal(plan.segments.length, 1);
  assert.equal(plan.segments[0].frames, 33);
  assert.equal(plan.segments[0].usefulFrames, 32);
  assert.equal(plan.segments[0].reference, null);
});

test("referencias de continuidad, ids estables y checkpoint inicial", () => {
  const input = { durationSec: 10, fps: 16, maxFramesPerSegment: 49, overlapFrames: 8, baseSeed: 100, params: { cfg: 5 } };
  const a = planSegments(input), b = planSegments(input);
  assert.deepEqual(a.segments.map((s) => s.id), b.segments.map((s) => s.id));
  assert.equal(a.segments[0].id, "seg-001");
  const s2 = a.segments[1];
  assert.equal(s2.reference!.fromSegmentId, "seg-001");
  assert.equal(s2.reference!.count, 8);
  assert.equal(s2.reference!.startFrame, s2.startFrame);
  assert.deepEqual(s2.checkpoint, { state: "pendiente", outputHash: null, seed: 101, params: { cfg: 5 } });
});

test("sin solapamiento la referencia es el último fotograma del anterior", () => {
  const plan = planSegments({ durationSec: 6, fps: 16, maxFramesPerSegment: 49, overlapFrames: 0 });
  const s2 = plan.segments[1];
  assert.equal(s2.reference!.count, 1);
  assert.equal(s2.reference!.startFrame, s2.startFrame - 1);
});

test("solapamiento mayor o igual que el segmento -> error en español", () => {
  assert.throws(() => planSegments({ durationSec: 10, fps: 16, maxFramesPerSegment: 49, overlapFrames: 49 }), /solapamiento/);
  assert.throws(() => planSegments({ durationSec: 10, fps: 16, maxFramesPerSegment: 49, overlapFrames: 60 }), /solapamiento/);
});

test("validación de entradas", () => {
  const ok = { durationSec: 5, fps: 16, maxFramesPerSegment: 49, overlapFrames: 4 };
  assert.throws(() => planSegments({ ...ok, durationSec: 0 }), /duración/);
  assert.throws(() => planSegments({ ...ok, fps: -1 }), /segundo/);
  assert.throws(() => planSegments({ ...ok, maxFramesPerSegment: 0 }), /máximo/);
  assert.throws(() => planSegments({ ...ok, overlapFrames: -1 }), /solapamiento/);
  assert.throws(() => planSegments({ ...ok, frameMultiple: 0 }), /múltiplo/);
});

test("frameMultiple 1 desactiva la restricción", () => {
  const plan = planSegments({ durationSec: 3, fps: 10, maxFramesPerSegment: 20, overlapFrames: 2, frameMultiple: 1 });
  assert.equal(plan.segments[0].frames, 20);
  assert.equal(plan.segments.at(-1)!.endFrame, 30);
});

test("reintento selectivo: repite solo el fallido y marca a revisar al dependiente", () => {
  const plan = planSegments({ durationSec: 10, fps: 16, maxFramesPerSegment: 49, overlapFrames: 8 });
  const done = plan.segments.map((s) => ({ ...s, checkpoint: { ...s.checkpoint, state: "completado" as const, outputHash: "h" + s.index } }));
  const r = planSelectiveRetry(done, ["seg-002"]);
  assert.deepEqual(r.retry, ["seg-002"]);
  assert.deepEqual(r.toReview, ["seg-003"]);
  assert.equal(r.segments[0].checkpoint.state, "completado");
  assert.equal(r.segments[1].checkpoint.state, "pendiente");
  assert.equal(r.segments[1].checkpoint.outputHash, null);
  assert.equal(r.segments[2].checkpoint.state, "a_revisar");
  assert.equal(r.segments[2].checkpoint.outputHash, "h2", "no se descarta la salida del dependiente");
  assert.equal(r.segments[3].checkpoint.state, "completado", "sin cascada");
  assert.equal(done[1].checkpoint.state, "completado", "no muta la entrada");
});

test("reintento selectivo: id desconocido -> error; dos fallidos consecutivos no marcan a revisar al reintentado", () => {
  const plan = planSegments({ durationSec: 10, fps: 16, maxFramesPerSegment: 49, overlapFrames: 8 });
  assert.throws(() => planSelectiveRetry(plan.segments, ["nope"]), /desconocidos/);
  const done = plan.segments.map((s) => ({ ...s, checkpoint: { ...s.checkpoint, state: "completado" as const } }));
  const r = planSelectiveRetry(done, ["seg-001", "seg-002"]);
  assert.deepEqual(r.retry, ["seg-001", "seg-002"]);
  assert.deepEqual(r.toReview, ["seg-003"]);
});
