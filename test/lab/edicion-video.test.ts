import test from "node:test";
import assert from "node:assert/strict";
import { newMask, addStroke, undo, redo, maskIsEmpty, validateVideoEdit, planVideoEdit, planRegionFix, mergeIntervals, type VideoRegion, type VideoEditRequest, type Capabilities, type MaskHistory, type VideoAccess } from "../../lib/lab/edicion/video.ts";

const stroke = { mode: "pincel" as const, size: 0.1, points: [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.5 }] };
const mask = (): MaskHistory => addStroke(newMask(), stroke);
const reg = (id: number, start: number, end: number, extra: Partial<VideoRegion> = {}): VideoRegion =>
  ({ id, type: "ropa", mask: mask(), prompt: "chaqueta roja", start, end, ...extra });
const req = (regions: VideoRegion[], extra: Partial<VideoEditRequest> = {}): VideoEditRequest => ({ videoId: "v1", duration: 20, regions, ...extra });
const access: VideoAccess = { userId: "u1", canUseReference: (_u, r) => r !== "ajeno" };
const caps: Capabilities = { available: ["edicion-region"] };

test("historial deshacer/rehacer", () => {
  let h = addStroke(newMask(), stroke);
  h = addStroke(h, { ...stroke, mode: "borrador" });
  assert.equal(h.strokes.length, 2);
  h = undo(h);
  assert.equal(h.strokes.length, 1);
  assert.equal(h.undone.length, 1);
  h = redo(h);
  assert.equal(h.strokes.length, 2);
  h = undo(undo(h));
  assert.ok(maskIsEmpty(h));
  assert.equal(undo(h), h);
  assert.equal(redo(newMask()).strokes.length, 0);
  // un trazo nuevo invalida el rehacer
  assert.equal(addStroke(undo(mask()), stroke).undone.length, 0);
});
test("trazos fuera de 0–1 se rechazan", () => {
  assert.throws(() => addStroke(newMask(), { mode: "pincel", size: 0.1, points: [{ x: 1.2, y: 0 }] }), /0–1/);
  assert.throws(() => addStroke(newMask(), { mode: "pincel", size: 0, points: [{ x: 0, y: 0 }] }));
});
test("región fuera de intervalo", () => {
  const v = validateVideoEdit(req([reg(1, 15, 25)]), access);
  assert.ok(v.errors.some((e) => /dentro de la duración/.test(e)));
  assert.ok(validateVideoEdit(req([reg(1, 5, 5)]), access).errors.length);
  assert.ok(validateVideoEdit(req([reg(1, -1, 3)]), access).errors.length);
});
test("solapadas en el mismo intervalo -> aviso; en distinto intervalo no", () => {
  assert.equal(validateVideoEdit(req([reg(1, 1, 5), reg(2, 4, 8)]), access).warnings.length, 1);
  assert.equal(validateVideoEdit(req([reg(1, 1, 5), reg(2, 5, 8)]), access).warnings.length, 0);
});
test("máximo de regiones, prompt y máscara vacíos", () => {
  const many = Array.from({ length: 9 }, (_, i) => reg(i + 1, 0, 1));
  assert.ok(validateVideoEdit(req(many), access).errors.some((e) => /Máximo/.test(e)));
  assert.ok(validateVideoEdit(req([reg(1, 0, 1, { prompt: "" })]), access).errors.length);
  assert.ok(validateVideoEdit(req([reg(1, 0, 1, { mask: newMask() })]), access).errors.some((e) => /máscara/.test(e)));
  assert.ok(validateVideoEdit(req([reg(1, 0, 1), reg(1, 2, 3)]), access).errors.some((e) => /duplicada/.test(e)));
});
test("solo segmentos necesarios con margen y unión", () => {
  const p = planVideoEdit(req([reg(1, 2, 4), reg(2, 4.2, 5), reg(3, 15, 16)]), caps, "v2", access);
  assert.ok(p.ok);
  assert.deepEqual(p.segmentsToProcess, [{ start: 1.5, end: 5.5 }, { start: 14.5, end: 16.5 }]);
  assert.deepEqual(p.segmentsToCopy, [{ start: 0, end: 1.5 }, { start: 5.5, end: 14.5 }, { start: 16.5, end: 20 }]);
  assert.equal(p.originalPreserved, true);
  assert.equal(p.newVersion.id, "v2");
  assert.notEqual(p.newVersion.id, "v1");
});
test("margen recortado a los límites del vídeo", () => {
  const p = planVideoEdit(req([reg(1, 0, 1), reg(2, 19.8, 20)]), caps, "v2", access);
  assert.ok(p.ok);
  assert.deepEqual(p.segmentsToProcess, [{ start: 0, end: 1.5 }, { start: 19.3, end: 20 }]);
});
test("mergeIntervals", () => {
  assert.deepEqual(mergeIntervals([{ start: 5, end: 6 }, { start: 1, end: 3 }, { start: 2, end: 4 }]), [{ start: 1, end: 4 }, { start: 5, end: 6 }]);
});
test("planRegionFix corrige una zona sin repetir todo", () => {
  const p = planVideoEdit(req([reg(1, 2, 4), reg(2, 15, 16)]), caps, "v2", access);
  assert.ok(p.ok);
  const fix = planRegionFix(p.newVersion, 2, "v3", caps, access);
  assert.ok(fix.ok);
  assert.deepEqual(fix.segmentsToProcess, [{ start: 14.5, end: 16.5 }]);
  assert.deepEqual(fix.regionIds, [2]);
  assert.equal(fix.newVersion.parentVersionId, "v2");
  const none = planRegionFix(p.newVersion, 9, "v3", caps, access);
  assert.equal(none.ok, false);
});
test("marca de agua sin autorización rechazada", () => {
  const r = req([reg(1, 0, 5, { type: "objeto" })], { watermarkRemoval: { regionId: 1 } });
  const p = planVideoEdit(r, { available: ["quitar-marca-agua"] }, "v2", access);
  assert.equal(p.ok, false);
  assert.ok(!p.ok && p.errors.some((e) => /marca de agua/.test(e)));
  const vacia = req([reg(1, 0, 5)], { watermarkRemoval: { regionId: 1, authorizedMaterial: { by: "u", at: "ayer?", statement: "" } } });
  assert.equal(planVideoEdit(vacia, caps, "v2", access).ok, false);
});
test("marca de agua con autorización aceptada", () => {
  const r = req([reg(1, 0, 5)], { watermarkRemoval: { regionId: 1, authorizedMaterial: { by: "u1", at: "2026-12-03T10:00:00Z", statement: "Es mi material" } } });
  const p = planVideoEdit(r, { available: ["quitar-marca-agua", "edicion-region"] }, "v2", access);
  assert.ok(p.ok);
  assert.equal(p.features.find((f) => f.name === "quitar-marca-agua")!.status, "disponible");
});
test("detección y seguimiento solo si existe la capacidad", () => {
  const r = req([reg(1, 0, 5)], { generalPrompt: "cambia el coche", autoDetect: true, trackMask: true });
  const p = planVideoEdit(r, caps, "v2", access);
  assert.ok(p.ok);
  assert.equal(p.features.find((f) => f.name === "deteccion-automatica")!.status, "no disponible");
  assert.match(p.features.find((f) => f.name === "seguimiento-mascara")!.reason!, /no disponible/);
  const q = planVideoEdit(r, { available: ["edicion-region", "deteccion-automatica", "seguimiento-mascara"] }, "v2", access);
  assert.ok(q.ok && q.features.every((f) => f.status === "disponible"));
});
test("sin regiones ni prompt general -> error", () => {
  assert.ok(validateVideoEdit(req([]), access).errors.length);
});
test("marginSeconds inválido se rechaza", () => {
  for (const m of [-2, NaN, Infinity, 1000])
    assert.equal(planVideoEdit(req([reg(1, 2, 4)], { marginSeconds: m }), caps, "v2", access).ok, false, String(m));
  const ok = planVideoEdit(req([reg(1, 2, 4)], { marginSeconds: 0 }), caps, "v2", access);
  assert.ok(ok.ok && ok.segmentsToProcess.every((s) => s.start >= 0 && s.start < s.end && s.end <= 20));
  const p = planVideoEdit(req([reg(1, 2, 4)]), caps, "v2", access);
  assert.ok(p.ok);
  for (const m of [-2, NaN]) assert.equal(planRegionFix(p.newVersion, 1, "v3", caps, access, m).ok, false);
});
test("planRegionFix exige capacidades", () => {
  const p = planVideoEdit(req([reg(1, 2, 4)], { generalPrompt: "x", autoDetect: true, trackMask: true }), { available: ["edicion-region", "deteccion-automatica", "seguimiento-mascara"] }, "v2", access);
  assert.ok(p.ok);
  const f = planRegionFix(p.newVersion, 1, "v3", { available: [] }, access);
  assert.ok(f.ok);
  assert.deepEqual(f.features.map((x) => [x.name, x.status]), [["edicion-region", "no disponible"], ["deteccion-automatica", "no disponible"], ["seguimiento-mascara", "no disponible"]]);
  const g = planRegionFix(p.newVersion, 1, "v3", { available: ["edicion-region"] }, access);
  assert.ok(g.ok && g.features.find((x) => x.name === "edicion-region")!.status === "disponible");
});
test("referencia de región ajena rechazada", () => {
  assert.ok(validateVideoEdit(req([reg(1, 0, 1, { referenceId: "ajeno" })]), access).errors.some((e) => /autorización/.test(e)));
  const p = planVideoEdit(req([reg(1, 0, 1, { referenceId: "mio" })]), caps, "v2", access);
  assert.ok(p.ok);
  const bad = { ...p.newVersion, regions: [reg(1, 0, 1, { referenceId: "ajeno" })] };
  assert.equal(planRegionFix(bad, 1, "v3", caps, access).ok, false);
});
