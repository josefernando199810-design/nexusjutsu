import test from "node:test";
import assert from "node:assert/strict";
import { planRefinement, validateImageRequest, type Capabilities, type ImageRequest, type CapabilityName, type ImageAccess } from "../../lib/lab/edicion/imagen.ts";

const ALL: CapabilityName[] = ["generar","editar","corregir-manos","corregir-rostros","corregir-ojos","corregir-piel","corregir-cabello","corregir-proporciones","detalle","ampliar","verificar"];
const caps = (omit: CapabilityName[] = []): Capabilities => ({ available: ALL.filter((c) => !omit.includes(c)) });
const OWN = new Set(["mio"]);
const access: ImageAccess = { userId: "u1", canUseCharacter: (_u, id) => OWN.has(id), canUseUpload: (_u, id) => id !== "ajena" };
const base: ImageRequest = { prompt: "una mujer", style: "Live Action", quality: "Ultra" };

test("etapas secuenciales en orden con descarga e intermedio", () => {
  const p = planRefinement({ ...base, ultraHd: "4K" }, caps(), access);
  assert.ok(p.ok);
  assert.deepEqual(p.stages.map((s) => s.kind), ["base","correccion","detalles","ampliacion","verificacion"]);
  assert.ok(p.stages.every((s, i) => s.order === i + 1 && s.saveIntermediate && s.status === "disponible"));
  assert.equal(p.stages[0].unloadModelsBefore, false);
  assert.ok(p.stages.slice(1).every((s) => s.unloadModelsBefore));
});
test("8K es ampliación y no añade detalle real", () => {
  const p = planRefinement({ ...base, ultraHd: "8K" }, caps(), access);
  assert.ok(p.ok);
  assert.equal(p.resolutionPixels, 7680);
  assert.match(p.stages[3].label, /resolución/);
  assert.ok(p.notes.some((n) => /no añade detalle real/.test(n)));
  assert.equal(p.realDetailPasses, 2);
});
test("Ultra Detalle suma pasadas de refinado", () => {
  const a = planRefinement(base, caps(), access), b = planRefinement({ ...base, ultraDetalle: true }, caps(), access);
  assert.ok(a.ok && b.ok);
  assert.equal(b.realDetailPasses, a.realDetailPasses + 1);
});
test("prioridad de corrección por estilo", () => {
  const live = planRefinement(base, caps(), access), anim = planRefinement({ ...base, style: "Animación 3D" }, caps(), access);
  assert.ok(live.ok && anim.ok);
  assert.equal(live.stages[1].priority, "alta");
  assert.equal(live.stages[1].targets?.length, 6);
  assert.equal(anim.stages[1].priority, "normal");
  assert.deepEqual(anim.stages[1].targets, ["manos", "rostros"]);
});
test("calidad Normal: solo base", () => {
  const p = planRefinement({ ...base, quality: "Normal" }, caps(), access);
  assert.ok(p.ok);
  assert.deepEqual(p.stages.map((s) => s.kind), ["base"]);
});
test("capacidad ausente -> no disponible con motivo", () => {
  const p = planRefinement({ ...base, ultraHd: "4K" }, caps(["ampliar", "detalle"]), access);
  assert.ok(p.ok);
  const amp = p.stages.find((s) => s.kind === "ampliacion")!;
  assert.equal(amp.status, "no disponible");
  assert.match(amp.reason!, /ampliar/);
  assert.equal(p.stages.find((s) => s.kind === "detalles")!.status, "no disponible");
});
test("corrección parcial: omite solo lo no disponible", () => {
  const p = planRefinement(base, caps(["corregir-ojos"]), access);
  assert.ok(p.ok);
  const c = p.stages[1];
  assert.equal(c.status, "disponible");
  assert.ok(!c.targets!.includes("ojos"));
  assert.match(c.reason!, /ojos/);
});
test("sin ninguna corrección disponible -> no disponible", () => {
  const p = planRefinement(base, caps(["corregir-manos","corregir-rostros","corregir-ojos","corregir-piel","corregir-cabello","corregir-proporciones"]), access);
  assert.ok(p.ok);
  assert.equal(p.stages[1].status, "no disponible");
});
test("edición con regiones conserva zonas no solicitadas", () => {
  const p = planRefinement({ ...base, sourceImageId: "i1", regions: [{ id: "r1", label: "camisa", maskId: "m1" }] }, caps(), access);
  assert.ok(p.ok);
  assert.equal(p.stages[0].protectedMask, "inversa(m1)");
  assert.ok(p.constraints.some((c) => /Conservar zonas no solicitadas/.test(c)));
});
test("preserveUnrequested=false no protege", () => {
  const p = planRefinement({ ...base, sourceImageId: "i1", preserveUnrequested: false, regions: [{ id: "r1", label: "x", maskId: "m1" }] }, caps(), access);
  assert.ok(p.ok);
  assert.equal(p.stages[0].protectedMask, undefined);
});
test("validaciones", () => {
  assert.ok(validateImageRequest({ ...base, prompt: " " }, access).length);
  assert.ok(validateImageRequest({ ...base, quality: "Medio", ultraHd: "8K" }, access).some((e) => /Ultra/.test(e)));
  assert.ok(validateImageRequest({ ...base, prompt: "mira @2", references: [{ index: 1, source: "subida", id: "a", role: "estilo" }] }, access).some((e) => /@2/.test(e)));
  assert.ok(validateImageRequest({ ...base, references: [{ index: 1, source: "personaje", id: "p", role: "personaje" }] }, access).some((e) => /autorización/.test(e)));
  assert.ok(validateImageRequest({ ...base, references: [{ index: 2, source: "subida", id: "a", role: "estilo" }] }, access).some((e) => /numerarse/.test(e)));
  assert.ok(validateImageRequest({ ...base, regions: [{ id: "r", label: "x", maskId: "m" }] }, access).some((e) => /editar/.test(e)));
  assert.deepEqual(validateImageRequest({ ...base, prompt: "con @1", references: [{ index: 1, source: "personaje", id: "mio", role: "personaje" }] }, access), []);
  const bad = planRefinement({ ...base, prompt: "" }, caps(), access);
  assert.equal(bad.ok, false);
});
test("personaje ajeno: authorized del cliente no concede acceso", () => {
  const ref = { index: 1, source: "personaje" as const, id: "ajeno", role: "personaje" as const };
  const forged = { ...ref, authorized: true } as never;
  const a = validateImageRequest({ ...base, prompt: "con @1", references: [ref] }, access);
  assert.ok(a.some((e) => /autorización para usar el personaje/.test(e)));
  const b = validateImageRequest({ ...base, prompt: "con @1", references: [forged] }, access);
  assert.ok(b.some((e) => /autorización para usar el personaje/.test(e)));
  assert.ok(b.some((e) => /campo de autorización/.test(e)));
  assert.equal(planRefinement({ ...base, prompt: "con @1", references: [forged] }, caps(), access).ok, false);
});
test("subida ajena rechazada", () => {
  const e = validateImageRequest({ ...base, prompt: "@1", references: [{ index: 1, source: "subida", id: "ajena", role: "estilo" }] }, access);
  assert.ok(e.some((x) => /imagen subida/.test(x)));
});
