// Pruebas simuladas (datos en memoria, sin GPU ni disco real) de la biblioteca central de recursos.
import assert from "node:assert/strict";
import test from "node:test";
import { checkCompatibility, checkLicense, validateAuthorization, type CompatTarget, type SpecialAuthorization } from "../../lib/lab/biblioteca/compatibilidad.ts";
import { canTransition, describeIncompatibility, transition, USAGE_STATES } from "../../lib/lab/biblioteca/estados.ts";
import { isInsideRoots, addReference, compareVersions, deriveInventory, fromIdentified, type Resource } from "../../lib/lab/biblioteca/recurso.ts";
import { proposeEquivalent, resolveWeight, selectLoras, DEFAULT_WEIGHT_POLICY } from "../../lib/lab/biblioteca/seleccion.ts";
import { newHistory, planUpdate, promote, registerVersion, rollback } from "../../lib/lab/biblioteca/versiones.ts";

const lic = (over: Record<string, unknown> = {}) => ({
  name: "Apache-2.0", url: "https://example.org/lic", kind: "open" as const, personalUse: true, commercialUse: "yes" as const,
  commercialNote: null, excludedRegions: [] as ("US" | "EU" | "UK" | "KR" | "OTHER")[], verifiedAt: "2026-12-01", ...over,
});
const lora = (id: string, over: Partial<Resource> = {}): Resource => ({
  id, name: id, kind: "lora", architecture: "flux", baseModel: "flux-dev", format: "safetensors", version: "1.0",
  source: { origin: "local", url: null, retrievedAt: null }, license: lic(), sizeBytes: 100, sha256: "a".repeat(64),
  dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 500, measuredMB: null }, tests: [],
  physicalPath: `/m/${id}.safetensors`, references: [], inventory: "verificado", usage: "activado-automatico", ...over,
});
const target = (over: Partial<CompatTarget> = {}): CompatTarget => ({
  architecture: "flux", baseModel: "flux-dev", acceptedFormats: ["safetensors", "gguf"], installedNodes: {}, installedResourceIds: [],
  availableMemoryMB: 8000, license: { region: "EU", purpose: "personal", authorizations: [], now: new Date("2026-12-03") }, ...over,
});
const auth = (over: Partial<SpecialAuthorization> = {}): SpecialAuthorization => ({
  resourceId: "m1", grantedBy: "Titular S.L.", grantedAt: "2026-11-01", scope: "uso personal", reference: "CONTRATO-42",
  regions: ["EU"], expiresAt: null, ...over,
});

test("transiciones: válidas, inválidas y incompatible exige reverificación", () => {
  assert.equal(transition("en-evaluacion", "activado-automatico").ok, true);
  assert.equal(transition("activado-automatico", "activado-automatico").ok, false);
  assert.equal(transition("incompatible", "activado-automatico").ok, false);
  assert.equal(transition("incompatible", "solo-manual").ok, false);
  assert.equal(transition("incompatible", "activado-automatico", { reverified: true }).ok, true);
  assert.equal(canTransition("incompatible", "en-evaluacion"), true);
  assert.equal(canTransition("incompatible", "desactivado"), true);
  for (const s of USAGE_STATES) assert.equal(canTransition(s, "incompatible"), s !== "incompatible");
});

test("remedios: conversión solo si hay conversor conocido", () => {
  const sin = describeIncompatibility({ kind: "arquitectura", resource: "sdxl", target: "flux" });
  assert.match(sin.remedio, /no hay conversión conocida/);
  const con = describeIncompatibility({ kind: "arquitectura", resource: "sdxl", target: "flux" }, [{ scope: "arquitectura", from: "sdxl", to: "flux", name: "ConvX" }]);
  assert.match(con.remedio, /ConvX/);
  assert.doesNotMatch(con.remedio, /no hay conversión/);
  assert.match(describeIncompatibility({ kind: "formato-inseguro", format: "ckpt" }).motivo, /ckpt/);
  assert.match(describeIncompatibility({ kind: "memoria", neededMB: 9000, availableMB: 4000 }).remedio, /memoria/);
  assert.match(describeIncompatibility({ kind: "version-nodo", node: "N", required: "2.0", installed: "1.0" }).motivo, /1\.0/);
  assert.match(describeIncompatibility({ kind: "dependencia", dependencyKind: "node", missing: "N" }).motivo, /Falta el nodo/);
  assert.match(describeIncompatibility({ kind: "modelo-base", resource: null, target: "x" }).motivo, /desconocido/);
});

test("inventario: verificado exige hash; sin evidencia es desconocido", () => {
  const h = "b".repeat(64);
  assert.equal(deriveInventory(h, { pathExists: null, everSeen: false, computedSha256: null }).state, "desconocido");
  assert.equal(deriveInventory(h, { pathExists: false, everSeen: true, computedSha256: null }).state, "faltante");
  assert.equal(deriveInventory(h, { pathExists: false, everSeen: false, computedSha256: null }).state, "desconocido");
  assert.equal(deriveInventory(h, { pathExists: true, everSeen: true, computedSha256: null }).state, "instalado");
  assert.equal(deriveInventory(h, { pathExists: true, everSeen: true, computedSha256: "c".repeat(64) }).state, "instalado");
  assert.equal(deriveInventory(h, { pathExists: true, everSeen: true, computedSha256: h.toUpperCase() }).state, "verificado");
});

test("rutas: una copia física, referencias validadas y fromIdentified", () => {
  const r = lora("a");
  assert.equal(addReference(r, "/refs/a.safetensors", ["/refs"]).ok, true);
  assert.equal(addReference(r, "/otro/a.safetensors", ["/refs"]).ok, false);
  assert.equal(addReference(r, "/refs/../etc/x", ["/refs"]).ok, false);
  assert.equal(addReference(r, "/m/a.safetensors", ["/m"]).ok, false);
  const ok = addReference(r, "/refs/a.safetensors", ["/refs"]);
  if (ok.ok) assert.equal(addReference(ok.resource, "/refs/a.safetensors", ["/refs"]).ok, false);
  const idr = fromIdentified({ kind: "lora", architecture: "sdxl", baseModel: null, format: "safetensors", sha256: null, sizeBytes: 5, paths: ["/m/x", "/n/x"], confidence: 0.9 },
    { id: "x", name: "X", version: "1", source: { origin: "importado", url: null, retrievedAt: null }, license: null });
  assert.equal(idr.inventory, "desconocido");
  assert.equal(idr.usage, "en-evaluacion");
  assert.equal(idr.physicalPath, "/m/x");
  assert.deepEqual(idr.references, ["/n/x"]);
});

test("compareVersions", () => {
  assert.equal(compareVersions("1.2.10", "1.2.9"), 1);
  assert.equal(compareVersions("v2", "2.0.0"), 0);
  assert.equal(compareVersions("1.0", "1.1"), -1);
});

test("compatibilidad: LoRA SDXL sobre FLUX es incompatible con motivo", () => {
  const r = checkCompatibility(lora("s", { architecture: "sdxl", baseModel: "sdxl-base" }), target());
  assert.equal(r.verdict, "incompatible");
  assert.equal(r.reasons[0].kind, "arquitectura");
  assert.match(r.explanations[0].motivo, /sdxl/);
  assert.match(r.explanations[0].remedio, /no hay conversión conocida/);
  assert.equal(r.reasons.some((x) => x.kind === "modelo-base"), false);
});

test("compatibilidad: base, formato, nodos, dependencias, memoria, desconocidos", () => {
  assert.equal(checkCompatibility(lora("a"), target()).verdict, "compatible");
  assert.equal(checkCompatibility(lora("a", { baseModel: "flux-schnell" }), target()).reasons[0].kind, "modelo-base");
  assert.equal(checkCompatibility(lora("a", { format: "ckpt" }), target()).reasons[0].kind, "formato-inseguro");
  assert.equal(checkCompatibility(lora("a", { format: "onnx" }), target()).reasons[0].kind, "formato-no-soportado");
  const dep = lora("a", { dependencies: [{ kind: "node", ref: "NodoX", minVersion: "2.0" }, { kind: "resource", ref: "vae1", minVersion: null }] });
  assert.deepEqual(checkCompatibility(dep, target()).reasons.map((x) => x.kind), ["dependencia", "dependencia"]);
  assert.equal(checkCompatibility(dep, target({ installedNodes: { NodoX: "1.5" }, installedResourceIds: ["vae1"] })).reasons[0].kind, "version-nodo");
  assert.equal(checkCompatibility(dep, target({ installedNodes: { NodoX: "2.1" }, installedResourceIds: ["vae1"] })).verdict, "compatible");
  const mem = checkCompatibility(lora("a", { memory: { estimatedMB: 100, measuredMB: 9000 } }), target());
  assert.equal(mem.reasons[0].kind, "memoria"); // la medida manda sobre la estimada
  assert.equal(checkCompatibility(lora("a", { architecture: null }), target()).verdict, "no-verificable");
  assert.equal(checkCompatibility(lora("a", { license: null }), target()).verdict, "no-verificable");
  assert.equal(checkCompatibility(lora("a", { kind: "upscaler", architecture: "esrgan" }), target()).verdict, "compatible");
});

test("licencias por región configurada y autorización especial", () => {
  const m = lora("m1", { license: lic({ excludedRegions: ["EU"] }) });
  const t = (region: "EU" | "US" | null, authorizations: SpecialAuthorization[] = []) =>
    target({ license: { region, purpose: "personal", authorizations, now: new Date("2026-12-03") } });
  assert.equal(checkCompatibility(m, t("US")).verdict, "compatible");
  const eu = checkCompatibility(m, t("EU"));
  assert.equal(eu.verdict, "incompatible");
  assert.equal(eu.reasons[0].kind, "licencia-region");
  assert.equal(checkCompatibility(m, t(null)).verdict, "no-verificable"); // sin región no se adivina
  assert.equal(checkCompatibility(m, t("EU", [auth()])).verdict, "compatible");
  assert.match(checkCompatibility(m, t("EU", [auth()])).warnings.join(" "), /CONTRATO-42/);
  for (const bad of [auth({ reference: " " }), auth({ grantedBy: "" }), auth({ scope: "" }), auth({ regions: ["US"] }),
    auth({ resourceId: "otro" }), auth({ expiresAt: "2026-01-01" }), auth({ grantedAt: "no-fecha" }), auth({ grantedAt: "2099-01-01" })]) {
    assert.equal(checkCompatibility(m, t("EU", [bad])).verdict, "incompatible");
  }
  assert.equal(validateAuthorization(auth(), "m1", "EU", new Date("2026-12-03")).valid, true);
  const nc = lora("n", { license: lic({ commercialUse: "no", personalUse: false }) });
  const c = (purpose: "personal" | "commercial") => checkLicense(nc, { region: "US", purpose, authorizations: [], now: new Date() });
  assert.equal(c("commercial").verdict, "incompatible");
  assert.equal(c("personal").verdict, "incompatible");
  const cond = lora("c", { license: lic({ commercialUse: "conditional", commercialNote: "Gratis bajo 20 M USD" }) });
  const r = checkLicense(cond, { region: "US", purpose: "commercial", authorizations: [], now: new Date() });
  assert.equal(r.verdict, "compatible");
  assert.match(r.warnings[0], /20 M USD/);
});

const req = { goals: ["piel realista"], style: "Auto" as const, stage: "refinado" as const };

test("selección: instalados+activos primero, solo-manual y otros estados excluidos", () => {
  const good = lora("piel1", { capabilities: ["piel-realista"] });
  const manual = lora("piel2", { capabilities: ["piel-realista"], usage: "solo-manual" });
  const evalu = lora("piel3", { capabilities: ["piel-realista"], usage: "en-evaluacion" });
  const miss = lora("piel4", { capabilities: ["piel-realista"], inventory: "faltante" });
  const unk = lora("piel5", { capabilities: ["piel-realista"], inventory: "desconocido" });
  const res = selectLoras([manual, evalu, miss, unk, good], target(), req);
  assert.deepEqual(res.selected.map((s) => s.resource.id), ["piel1"]);
  assert.equal(res.discarded.length, 4);
  assert.match(res.discarded.find((d) => d.resource.id === "piel2")!.reason, /solo manual/);
  assert.ok(res.log.some((l) => l.startsWith("Se usó piel1 porque")));
  assert.ok(res.log.some((l) => l.startsWith("Se descartó piel2 porque")));
});

test("selección: incompatibles descartados con motivo; etapa, estilo y objetivo", () => {
  const sdxl = lora("sdxl", { architecture: "sdxl", baseModel: "sdxl", capabilities: ["piel-realista"] });
  const stage = lora("det", { capabilities: ["piel-realista", "etapa:detalle"] });
  const anime = lora("an", { capabilities: ["piel-realista", "estilo:anime-2.5d"] });
  const nogoal = lora("ng", { capabilities: ["pocos-pasos"] });
  const ok = lora("ok", { capabilities: ["Piel Realista", "etapa:refinado", "estilo:live-action"] });
  const res = selectLoras([sdxl, stage, anime, nogoal, ok], target(), { ...req, style: "Live Action" });
  assert.deepEqual(res.selected.map((s) => s.resource.id), ["ok"]);
  assert.match(res.discarded.find((d) => d.resource.id === "sdxl")!.reason, /no es compatible/);
  assert.match(res.discarded.find((d) => d.resource.id === "det")!.reason, /etapa/);
  assert.match(res.discarded.find((d) => d.resource.id === "an")!.reason, /estilo/);
  assert.match(res.discarded.find((d) => d.resource.id === "ng")!.reason, /capacidades/);
});

test("selección: combinación solo con capacidades distintas, máximo y conflictos", () => {
  const a = lora("a", { capabilities: ["piel-realista"] });
  const dup = lora("dup", { capabilities: ["piel-realista"] });
  const b = lora("b", { capabilities: ["pocos-pasos"] });
  const c = lora("c", { capabilities: ["detalle-fino"] });
  const q = { ...req, goals: ["piel realista", "pocos pasos", "detalle fino"] };
  const r1 = selectLoras([a, dup, b, c], target(), q);
  assert.deepEqual(r1.selected.map((s) => s.resource.id).sort(), ["a", "b", "c"]);
  assert.match(r1.discarded[0].reason, /distintas/);
  const r2 = selectLoras([a, b, c], target(), { ...q, maxCombine: 2 });
  assert.equal(r2.selected.length, 2);
  assert.match(r2.discarded[0].reason, /máximo de 2/);
  const bx = lora("bx", { capabilities: ["pocos-pasos"], conflictsWith: ["a"] });
  const r3 = selectLoras([a, bx], target(), q);
  assert.deepEqual(r3.selected.map((s) => s.resource.id), ["a"]);
  assert.match(r3.discarded[0].reason, /no es compatible con a/);
  const bb = lora("bb", { capabilities: ["pocos-pasos"], baseModel: "flux-schnell" });
  const r4 = selectLoras([a, bb], target({ baseModel: null }), q);
  assert.deepEqual(r4.selected.map((s) => s.resource.id), ["a"]);
  const big = lora("big", { capabilities: ["pocos-pasos"], memory: { estimatedMB: 7800, measuredMB: null } });
  const r5 = selectLoras([a, big], target(), q);
  assert.deepEqual(r5.selected.map((s) => s.resource.id), ["a"]);
  assert.match(r5.discarded[0].reason, /memoria/);
});

test("pesos: por defecto, acotados y ajustados solo con evidencia", () => {
  const P = DEFAULT_WEIGHT_POLICY;
  const t = (rating: number, weight: number) => ({ at: "x", kind: "valoracion" as const, passed: true, rating, weight });
  assert.equal(resolveWeight(lora("a"), P).weight, 0.8);
  assert.equal(resolveWeight(lora("a", { tests: [t(5, 1.1), t(5, 1.1)] }), P).weight, 0.8); // evidencia insuficiente
  assert.equal(resolveWeight(lora("a", { tests: [t(5, 1), t(4, 1), t(5, 1.1)] }), P).weight, 1.03);
  assert.equal(resolveWeight(lora("a", { tests: [t(5, 3), t(5, 3), t(5, 3)] }), P).weight, 1.2);
  assert.equal(resolveWeight(lora("a", { tests: [t(5, 0), t(5, 0.01), t(5, 0.05)] }), P).weight, 0.2);
  assert.equal(resolveWeight(lora("a", { tests: [t(2, 1), t(2, 1), t(2, 1)] }), P).weight, 0.8); // valoración baja
  assert.equal(resolveWeight(lora("a"), { ...P, default: 5 }).weight, 1.2);
});

test("equivalente instalado evita descarga redundante", () => {
  const missing = lora("faltante", { capabilities: ["piel-realista"], inventory: "faltante" });
  const eq = lora("eq", { capabilities: ["piel-realista", "extra"] });
  const other = lora("otro", { capabilities: ["anime"] });
  const p = proposeEquivalent(missing, [other, eq], target());
  assert.equal(p.proposed?.id, "eq");
  assert.match(p.message, /no hace falta descargarlo/);
  assert.equal(proposeEquivalent(missing, [other], target()).proposed, null);
  assert.equal(proposeEquivalent(missing, [lora("m", { capabilities: ["piel-realista"], usage: "solo-manual" })], target()).proposed, null);
});

test("versiones: planUpdate, promote y rollback conservan la anterior", () => {
  const t = target();
  const tested = [{ at: "x", kind: "prueba" as const, passed: true }];
  const v1 = lora("m", { version: "1.0", usage: "en-evaluacion", tests: tested });
  let h = newHistory("m");
  const r1 = registerVersion(h, v1, "t1");
  assert.ok(r1.ok);
  h = (r1 as { history: typeof h }).history;
  assert.equal(registerVersion(h, v1, "t").ok, false);
  assert.equal(registerVersion(h, lora("otro"), "t").ok, false);
  assert.equal(promote(h, "1.0", "", t).ok, false); // exige confirmación
  const p1 = promote(h, "1.0", "usuario", t);
  assert.ok(p1.ok);
  h = (p1 as { history: typeof h }).history;
  assert.equal(h.current, "1.0");
  assert.equal(h.versions[0].resource.usage, "activado-automatico");

  const same = planUpdate(h, lora("m", { version: "1.0" }), t, "t2");
  assert.equal(same.action, "sin-novedad");
  const plan = planUpdate(h, lora("m", { version: "1.1", usage: "activado-automatico", tests: tested }), t, "t2");
  assert.equal(plan.action, "evaluar");
  assert.equal(plan.replacesCurrent, false);
  assert.equal(plan.isolated, true);
  assert.equal(plan.history.current, "1.0"); // la probada no se reemplaza
  assert.equal(plan.history.versions[1].resource.usage, "en-evaluacion");
  assert.equal(plan.history.versions[1].status, "en-evaluacion");

  const bad = planUpdate(h, lora("m", { version: "2.0", architecture: "sdxl" }), t, "t3");
  assert.equal(bad.action, "rechazar");
  assert.equal(bad.history.current, "1.0");
  assert.equal(bad.history.versions[1].status, "rechazada");
  assert.equal(bad.history.versions[1].resource.usage, "incompatible");
  assert.equal(promote(bad.history, "2.0", "u", t).ok, false);

  assert.equal(promote(plan.history, "1.1", "u", t).ok, true);
  const noTest = planUpdate(h, lora("m", { version: "1.2" }), t, "t4");
  assert.equal(promote(noTest.history, "1.2", "u", t).ok, false); // sin prueba superada

  const p2 = promote(plan.history, "1.1", "u", t);
  const h2 = (p2 as { history: typeof h }).history;
  assert.equal(h2.current, "1.1");
  assert.deepEqual(h2.previous, ["1.0"]);
  assert.equal(h2.versions[0].status, "anterior");
  assert.equal(h2.versions[0].resource.usage, "solo-manual"); // conservada, no automática
  assert.equal(promote(h2, "1.1", "u", t).ok, false);

  const rb = rollback(h2, t);
  assert.ok(rb.ok);
  const h3 = (rb as { history: typeof h }).history;
  assert.equal(h3.current, "1.0");
  assert.equal(h3.versions.length, 3 - 1); // ninguna versión se borra
  assert.equal(h3.versions[1].status, "en-evaluacion");
  assert.equal(h3.versions[0].resource.usage, "activado-automatico");
  assert.equal(rollback(h3, t).ok, false);
  assert.equal(rollback(newHistory("m"), t).ok, false);
  assert.equal(rollback(h2, target({ architecture: "sdxl" })).ok, false);
});

test("isInsideRoots compara por segmentos y admite realpath inyectado", () => {
  assert.equal(isInsideRoots("/datos/..foo/a.bin", ["/datos"]), true);
  assert.equal(isInsideRoots("/datos/../etc/x", ["/datos"]), false);
  assert.equal(isInsideRoots("/datos", ["/datos"]), false);
  const real = (p: string) => (p.startsWith("/datos/enlace") ? p.replace("/datos/enlace", "/etc") : p);
  assert.equal(isInsideRoots("/datos/enlace/x", ["/datos"]), true); // léxico: no ve el symlink
  assert.equal(isInsideRoots("/datos/enlace/x", ["/datos"], real), false);
  assert.equal(isInsideRoots("/datos/a", ["/datos"], () => { throw new Error("ENOENT"); }), false);
});
