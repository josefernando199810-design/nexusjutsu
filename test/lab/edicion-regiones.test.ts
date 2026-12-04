import test from "node:test";
import assert from "node:assert/strict";
import { validateRegions, planRegions, resolveOverlaps, overlapPixels, masksAtTime, type RegionSpec, type RegionsAccess } from "../../lib/lab/edicion/regiones.ts";
import { rasterRect, countWhite } from "../../lib/lab/edicion/mascaras.ts";

const access: RegionsAccess = { userId: "u1", canUseReference: (_u, r) => r !== "ajeno" };
const reg = (id: number, start: number, end: number, extra: Partial<RegionSpec> = {}): RegionSpec => ({
  id, type: "ropa", prompt: `prompt ${id}`, strength: 0.7, references: [], start, end, priority: id,
  keyframes: [{ t: start, shape: { kind: "rect", x: 0, y: 0, w: 0.5, h: 0.5 } }], ...extra,
});

test("prompts, negativos, fuerza y referencias por región; autorización inyectada", () => {
  const ok = validateRegions([reg(1, 0, 4, { negativePrompt: "borroso", references: [{ id: "r1", role: "identidad" }, { id: "r2", role: "estilo" }] })], 10, access);
  assert.deepEqual(ok.errors, []);
  const bad = validateRegions([reg(1, 0, 4, { references: [{ id: "ajeno", role: "objeto" }] })], 10, access);
  assert.ok(bad.errors.some((e) => /autorización/.test(e)));
  assert.ok(validateRegions([reg(1, 0, 4, { strength: 1.5 })], 10, access).errors.some((e) => /fuerza/.test(e)));
  assert.ok(validateRegions([reg(1, 0, 4, { references: [{ id: "a", role: "identidad" }, { id: "b", role: "identidad" }] })], 10, access).errors.some((e) => /una referencia de identidad/.test(e)));
  assert.ok(validateRegions([reg(1, 0, 4, { references: [{ id: "a", role: "cara" as never }] })], 10, access).errors.some((e) => /papel/.test(e)));
  assert.ok(validateRegions([reg(1, 0, 4, { prompt: " " })], 10, access).errors.length);
});
test("solapes: misma prioridad error; distinta aviso; fusión explícita aviso", () => {
  assert.ok(validateRegions([reg(1, 0, 4, { priority: 1 }), reg(2, 2, 6, { priority: 1 })], 10, access).errors.some((e) => /misma prioridad/.test(e)));
  const w = validateRegions([reg(1, 0, 4, { priority: 1 }), reg(2, 2, 6, { priority: 2 })], 10, access);
  assert.deepEqual(w.errors, []);
  assert.match(w.warnings[0], /gana la región 2/);
  const f = validateRegions([reg(1, 0, 4, { priority: 1, mergeGroup: "g" }), reg(2, 2, 6, { priority: 1, mergeGroup: "g" })], 10, access);
  assert.deepEqual(f.errors, []);
  assert.deepEqual(validateRegions([reg(1, 0, 2), reg(2, 2, 4, { priority: 1 })], 10, access).warnings, []);
});
test("claves fuera de la ventana y duplicados", () => {
  assert.ok(validateRegions([reg(1, 2, 4, { keyframes: [{ t: 0, shape: { kind: "rect", x: 0, y: 0, w: 0.1, h: 0.1 } }] })], 10, access).errors.some((e) => /fuera de su ventana/.test(e)));
  assert.ok(validateRegions([reg(1, 0, 1), reg(1, 3, 4)], 10, access).errors.some((e) => /duplicada/.test(e)));
});
test("plan por segmentos: solo procesa lo necesario y parte por cambios de regiones activas", () => {
  const p = planRegions([reg(1, 2, 6, { priority: 1 }), reg(2, 4, 8, { priority: 2 }), reg(3, 15, 16)], 20, access, 0);
  assert.ok(p.ok);
  assert.deepEqual(p.slices.map((s) => [s.start, s.end, s.tasks.map((t) => t.regionId)]), [[2, 4, [1]], [4, 6, [2, 1]], [6, 8, [2]], [15, 16, [3]]]);
  assert.deepEqual(p.segmentsToProcess, [{ start: 2, end: 8 }, { start: 15, end: 16 }]);
  assert.deepEqual(p.segmentsToCopy, [{ start: 0, end: 2 }, { start: 8, end: 15 }, { start: 16, end: 20 }]);
  assert.equal(p.slices[0].tasks[0].prompt, "prompt 1");
  const m = planRegions([reg(1, 2, 3)], 20, access);
  assert.ok(m.ok && m.segmentsToProcess[0].start === 1.5 && m.segmentsToProcess[0].end === 3.5);
  assert.equal(planRegions([reg(1, 2, 3)], 20, access, -1).ok, false);
  assert.equal(planRegions([reg(1, 2, 3, { references: [{ id: "ajeno", role: "objeto" }] })], 20, access).ok, false);
});
test("resolución de solapes en pantalla: prioridad y fusión", () => {
  const a = rasterRect(100, 100, { x: 0, y: 0, w: 0.6, h: 1 });
  const b = rasterRect(100, 100, { x: 0.4, y: 0, w: 0.6, h: 1 });
  assert.equal(overlapPixels(a, b), 20 * 100);
  const r = resolveOverlaps([{ id: 1, priority: 1, mask: a }, { id: 2, priority: 2, mask: b }]);
  assert.equal(countWhite(r.get(2)!), 6000);
  assert.equal(countWhite(r.get(1)!), 4000);
  assert.equal(overlapPixels(r.get(1)!, r.get(2)!), 0);
  const f = resolveOverlaps([{ id: 1, priority: 1, mergeGroup: "g", mask: a }, { id: 2, priority: 2, mergeGroup: "g", mask: b }]);
  assert.equal(countWhite(f.get(1)!), 6000);
  assert.equal(countWhite(f.get(2)!), 6000);
});
test("masksAtTime solo devuelve regiones activas", () => {
  const ms = masksAtTime([reg(1, 0, 2), reg(2, 5, 6)], 1, 40, 40);
  assert.deepEqual([...ms.keys()], [1]);
  assert.equal(countWhite(ms.get(1)!), 20 * 20);
});
