import test from "node:test";
import assert from "node:assert/strict";
import { planGenjutsu, validateGenjutsu, GENJUTSU_TOOLS, type MotionSwapRequest, type VideoReferenceRequest, type Identity, type GenjutsuAccess } from "../../lib/lab/edicion/genjutsu.ts";

const access: GenjutsuAccess = { userId: "u1", canUseReference: (_u, r) => r !== "ajeno" };
const id = (n: string): Identity => ({ id: n, thumbnail: `${n}.png`, frame: 10, box: { x: 0.1, y: 0.1, w: 0.3, h: 0.5 } });
const swap = (extra: Partial<MotionSwapRequest> = {}): MotionSwapRequest => ({
  tool: "intercambio-movimiento", videoId: "v", duration: 30, identities: [id("A"), id("B")],
  assignments: [{ identityId: "A", referenceId: "r1" }], ...extra,
});
const vr = (extra: Partial<VideoReferenceRequest> = {}): VideoReferenceRequest => ({ tool: "video-referencia", videoId: "v", duration: 30, prompt: "estilo acuarela", ...extra });

test("exactamente dos herramientas", () => {
  assert.deepEqual([...GENJUTSU_TOOLS], ["video-referencia", "intercambio-movimiento"]);
  assert.ok(validateGenjutsu({ ...vr(), tool: "otra" } as never, access)[0].includes("solo hay"));
});
test("intercambio: conserva por defecto y mantiene identidades sin referencia", () => {
  const p = planGenjutsu(swap(), access);
  assert.ok(p.ok);
  assert.deepEqual(p.replacedIdentities, ["A"]);
  assert.deepEqual(p.keptIdentities, ["B"]);
  for (const k of [/escenario/, /gestos/, /cámara/, /audio/, /ritmo/]) assert.ok(p.constraints.some((c) => k.test(c)), String(k));
});
test("identidad con dos referencias rechazada", () => {
  const p = planGenjutsu(swap({ assignments: [{ identityId: "A", referenceId: "r1" }, { identityId: "A", referenceId: "r2" }] }), access);
  assert.equal(p.ok, false);
  assert.ok(!p.ok && /mezclar/.test(p.errors[0]));
});
test("referencia a dos identidades: rechazada salvo indicación explícita", () => {
  const a = [{ identityId: "A", referenceId: "r1" }, { identityId: "B", referenceId: "r1" }];
  assert.equal(planGenjutsu(swap({ assignments: a }), access).ok, false);
  const ok = planGenjutsu(swap({ assignments: a, allowSharedReferences: ["r1"] }), access);
  assert.ok(ok.ok);
  assert.deepEqual(ok.keptIdentities, []);
});
test("identidad inexistente, sin asignaciones, caja inválida", () => {
  assert.ok(validateGenjutsu(swap({ assignments: [{ identityId: "Z", referenceId: "r" }] }), access).some((e) => /no existe/.test(e)));
  assert.ok(validateGenjutsu(swap({ assignments: [] }), access).some((e) => /Asigna/.test(e)));
  assert.ok(validateGenjutsu(swap({ identities: [{ ...id("A"), box: { x: 0.9, y: 0, w: 0.5, h: 0.5 } }] }), access).some((e) => /caja/.test(e)));
});
test("plan: primero clip de prueba ≤ 5 s y luego completo", () => {
  const p = planGenjutsu(swap(), access);
  assert.ok(p.ok);
  assert.equal(p.steps[0].kind, "prueba");
  assert.ok(p.steps[0].end <= 5);
  assert.equal(p.steps[1].kind, "completo");
  assert.equal(p.steps[1].end, 30);
});
test("vídeo corto: la prueba equivale al completo", () => {
  const p = planGenjutsu(vr({ duration: 3 }), access);
  assert.ok(p.ok);
  assert.equal(p.steps.length, 1);
  assert.equal(p.steps[0].end, 3);
  assert.ok(p.warnings.length);
});
test("video-referencia: opciones de conservación se traducen a restricciones", () => {
  // Por defecto conserva ritmo, gestos, cámara y audio; la petición puede desactivar algunos.
  const def = planGenjutsu(vr(), access);
  assert.ok(def.ok);
  assert.ok(["ritmo", "gestos", "cámara", "audio"].every((k) => def.constraints.some((c) => c.includes(k))));
  const p = planGenjutsu(vr({ preserve: { camara: false, gestos: false } }), access);
  assert.ok(p.ok);
  assert.ok(p.constraints.some((c) => /ritmo/.test(c)) && p.constraints.some((c) => /audio/.test(c)));
  assert.ok(!p.constraints.some((c) => /cámara/.test(c)) && !p.constraints.some((c) => /gestos/.test(c)));
  assert.equal(planGenjutsu(vr({ prompt: " " }), access).ok, false);
  assert.equal(planGenjutsu(vr({ referenceIds: ["a", "a"] }), access).ok, false);
});
test("controles técnicos no se exponen", () => {
  const e = validateGenjutsu({ ...vr(), cfg: 7, steps: 30 } as never, access);
  assert.equal(e.length, 2);
  assert.ok(e.every((m) => /motor/.test(m)));
});
test("referencia ajena rechazada en ambas herramientas", () => {
  assert.ok(validateGenjutsu(vr({ referenceIds: ["ajeno"] }), access).some((e) => /autorización/.test(e)));
  assert.equal(planGenjutsu(swap({ assignments: [{ identityId: "A", referenceId: "ajeno" }] }), access).ok, false);
  assert.ok(validateGenjutsu({ ...vr(), authorized: true } as never, access).some((e) => /autorización/.test(e)));
});
