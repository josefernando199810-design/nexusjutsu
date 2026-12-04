import test from "node:test";
import assert from "node:assert/strict";
import {
  buildPanel, assignReference, setIntensity, allowSharedReference, panelToRequest, startFlow, confirmDetection, updatePanel, requestTest, registerTestClip,
  approveTest, startRender, completeRender, cancelFlow, simulateDetection, validateConsent, TRANSITIONS,
  type ConsentRegistry, type FlowDeps, type FlowSession, type Result,
} from "../../lib/lab/edicion/genjutsu-control.ts";

const consent: ConsentRegistry = {
  find: (u, i, r) => (u === "u1" && r !== "sinconsentimiento" ? { identityId: i, referenceId: r, grantedBy: "u1", at: "2026-12-01T10:00:00Z", statement: "Autorizo el uso" } : undefined),
};
const deps: FlowDeps = { access: { userId: "u1", canUseReference: (_u, r) => r !== "ajeno" }, consent, now: () => "2026-12-03T12:00:00Z" };
const val = <T,>(r: Result<T>): T => { assert.ok(r.ok, r.ok ? "" : r.errors.join("; ")); return r.value; };
function assigned(duration = 30): FlowSession {
  let p = buildPanel("v", duration, simulateDetection(2));
  p = assignReference(p, "id1", "r1");
  let s = startFlow("u1", p);
  s = val(confirmDetection(s));
  return s;
}

test("panel: identidades numeradas, intensidad, preservación, clip de prueba ≤ 5 s", () => {
  const p = buildPanel("v", 30, simulateDetection(2));
  assert.deepEqual(p.identities.map((i) => i.number), [1, 2]);
  assert.equal(p.preserve.audio, true);
  assert.equal(p.preserve.labios, true);
  assert.deepEqual(p.testClip, { start: 0, end: 5 });
  assert.deepEqual(buildPanel("v", 3, simulateDetection(1)).testClip, { start: 0, end: 3 });
  assert.equal(setIntensity(p, "id1", 0.3).controls[0].intensity, 0.3);
  assert.throws(() => setIntensity(p, "id1", 2));
  assert.throws(() => assignReference(p, "nada", "r1"));
  assert.throws(() => simulateDetection(9));
});
test("anti-mezcla: referencia compartida solo con indicación explícita", () => {
  let s = assigned();
  let p = assignReference(s.panel, "id2", "r1");
  s = val(updatePanel(s, p));
  const r = requestTest(s, deps);
  assert.ok(!r.ok && r.errors.some((e) => /varias identidades/.test(e)));
  s = val(updatePanel(s, allowSharedReference(p, "r1")));
  assert.ok(requestTest(s, deps).ok);
  assert.deepEqual(panelToRequest(p).assignments.length, 2);
});
test("flujo completo detectar → asignar → probar → aprobar → renderizar → completado", () => {
  let s = assigned();
  assert.equal(s.state, "asignar");
  s = val(requestTest(s, deps));
  assert.equal(s.state, "probar");
  assert.equal(s.plan?.steps[0].kind, "prueba");
  s = val(registerTestClip(s, "clip1"));
  s = val(approveTest(s, "clip1", deps));
  assert.equal(s.state, "aprobar");
  assert.deepEqual(s.approval, { by: "u1", at: "2026-12-03T12:00:00Z", testClipId: "clip1" });
  s = val(startRender(s, deps));
  s = val(completeRender(s));
  assert.equal(s.state, "completado");
  assert.deepEqual(s.history.map((h) => h.to), ["asignar", "probar", "aprobar", "renderizar", "completado"]);
});
test("transiciones inválidas rechazadas (no se salta la prueba ni la aprobación)", () => {
  const s0 = startFlow("u1", buildPanel("v", 30, simulateDetection(1)));
  assert.ok(!requestTest(s0, deps).ok);
  assert.ok(!startRender(s0, deps).ok);
  const s = assigned();
  const r = startRender(s, deps);
  assert.ok(!r.ok && /Transición no válida/.test(r.errors[0]));
  assert.ok(!approveTest(s, "x", deps).ok);
  let p = val(requestTest(s, deps));
  const noClip = approveTest(p, "clip1", deps);
  assert.ok(!noClip.ok && /clip de prueba/.test(noClip.errors[0]));
  p = val(registerTestClip(p, "clip1"));
  const wrong = approveTest(p, "otro", deps);
  assert.ok(!wrong.ok && /vigente/.test(wrong.errors[0]));
  assert.ok(!completeRender(p).ok);
  assert.ok(!registerTestClip(s, "c").ok);
  const done = val(cancelFlow(s));
  assert.ok(!cancelFlow(done).ok && !updatePanel(done, done.panel).ok);
  for (const to of TRANSITIONS.completado) assert.fail(to);
});
test("sin identidades no se avanza; editar tras probar invalida prueba y aprobación", () => {
  assert.ok(!confirmDetection(startFlow("u1", buildPanel("v", 30, []))).ok);
  let s = val(requestTest(assigned(), deps));
  s = val(registerTestClip(s, "clip1"));
  s = val(approveTest(s, "clip1", deps));
  s = val(updatePanel(s, setIntensity(s.panel, "id1", 0.5)));
  assert.equal(s.state, "asignar");
  assert.equal(s.testClipId, undefined);
  assert.equal(s.approval, undefined);
  assert.ok(!startRender(s, deps).ok);
});
test("consentimiento: registro inyectado; sin registro no se avanza; referencia no autorizada", () => {
  let p = assignReference(buildPanel("v", 30, simulateDetection(1)), "id1", "sinconsentimiento");
  let s = val(confirmDetection(startFlow("u1", p)));
  const r = requestTest(s, deps);
  assert.ok(!r.ok && /consentimiento/.test(r.errors[0]));
  p = assignReference(p, "id1", "ajeno");
  s = val(updatePanel(s, p));
  const r2 = requestTest(s, deps);
  assert.ok(!r2.ok && r2.errors.some((e) => /autorización/.test(e)));
  const otro = startFlow("u2", p);
  assert.equal(validateConsent([{ identityId: "id1", referenceId: "r1" }], otro.userId, consent).length, 1);
  const incompleto: ConsentRegistry = { find: (_u, i, r) => ({ identityId: i, referenceId: r, grantedBy: "", at: "no-fecha", statement: "" }) };
  assert.match(validateConsent([{ identityId: "id1", referenceId: "r1" }], "u1", incompleto)[0], /incompleto/);
});
test("el render revalida el consentimiento (revocado tras aprobar)", () => {
  let s = val(requestTest(assigned(), deps));
  s = val(registerTestClip(s, "c"));
  s = val(approveTest(s, "c", deps));
  const revoked = startRender(s, { ...deps, consent: { find: () => undefined } });
  assert.ok(!revoked.ok && /consentimiento/.test(revoked.errors[0]));
});
