// Pruebas simuladas (directorio temporal, motor doble) de la recuperación de etapas. No usan GPU ni ComfyUI.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { restoreQueueOrder } from "../../lib/lab/etapas/cola.ts";
import * as M from "../../lib/lab/etapas/manifiesto.ts";
import { createAuxPromptStore } from "../../lib/lab/etapas/prompts-aux.ts";
import { planResume, type EngineState, type PlanStage } from "../../lib/lab/etapas/reanudar.ts";

const plan = (over: Record<string, unknown> = {}): PlanStage[] => [
  { stageId: "base", dependsOn: [], params: { seed: 1, steps: 20, ...over } },
  { stageId: "upscale", dependsOn: ["base"], params: { factor: 2 } },
  { stageId: "video", dependsOn: ["upscale"], params: { fps: 24 } },
  { stageId: "audio", dependsOn: [], params: { voz: "a" } },
];

async function build(dir: string, stages = plan(), status: Record<string, M.StageStatus> = {}) {
  let manifest = M.newManifest("job1", "own1");
  const keys = new Map<string, string>();
  stages.forEach((s, index) => { keys.set(s.stageId, ""); void index; });
  const done = new Map<string, string>();
  for (const [index, s] of stages.entries()) {
    const ph = M.hashParams(s.params);
    const deps = s.dependsOn.map((d) => ({ stageId: d, key: done.get(d) as string }));
    const key = M.idempotencyKey("job1", s.stageId, ph, deps.map((d) => d.key));
    done.set(s.stageId, key);
    const file = await M.writeIntermediate(dir, s.stageId, "out.bin", `datos-${s.stageId}`);
    manifest = M.upsertEntry(manifest, {
      stageId: s.stageId, index, ownerId: "own1", jobId: "job1", schemaVersion: 1, engineVersion: "v1", paramsHash: ph,
      dependencies: deps, files: [file], status: status[s.stageId] ?? "done", attempts: 1, promptId: `p-${s.stageId}`,
      createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
    });
  }
  await M.writeManifest(dir, manifest);
  return manifest;
}
const tmp = () => mkdtemp(join(tmpdir(), "etapas-"));
const reader = (dir: string) => (p: string) => M.hashFile(dir, p);

test("escritura atómica: manifiesto reversible y sin temporales", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir);
    assert.deepEqual(await M.readManifest(dir), m);
    const names = [...await readdir(dir), ...await readdir(join(dir, "base"))];
    assert.ok(!names.some((n) => n.endsWith(".tmp")));
    assert.equal(await M.readManifest(await tmp()), undefined);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("manifiesto dañado lanza error en español", async () => {
  const dir = await tmp();
  try {
    await writeFile(join(dir, M.MANIFEST_FILE), "{no json");
    await assert.rejects(M.readManifest(dir), /dañado/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("todo válido: se reutiliza todo", async () => {
  const dir = await tmp();
  try {
    const r = await planResume(plan(), await build(dir), reader(dir));
    assert.deepEqual(r.reuse, ["base", "upscale", "video", "audio"]);
    assert.equal(r.repeat.length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("archivo corrupto invalida solo esa etapa y sus dependientes", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir);
    await writeFile(join(dir, "upscale", "out.bin"), "corrupto");
    const r = await planResume(plan(), m, reader(dir));
    assert.deepEqual(r.reuse, ["base", "audio"]);
    assert.deepEqual(r.repeat, ["upscale", "video"]);
    await rm(join(dir, "base", "out.bin"));
    const r2 = await planResume(plan(), m, reader(dir));
    assert.deepEqual(r2.reuse, ["audio"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("cambio de parámetros invalida la etapa y su cascada, no las independientes", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir);
    const r = await planResume(plan({ steps: 30 }), m, reader(dir));
    assert.deepEqual(r.reuse, ["audio"]);
    assert.deepEqual(r.repeat, ["base", "upscale", "video"]);
    const r2 = await planResume(plan(), m, reader(dir), { engineVersion: "v2" });
    assert.equal(r2.reuse.length, 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("reconciliación de etapas running", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir, plan(), { audio: "running" });
    const run = async (state: EngineState | "throw") => planResume(plan(), m, reader(dir), {
      askEngine: async (id) => { assert.equal(id, "p-audio"); if (state === "throw") throw new Error("x"); return state; },
    });
    assert.deepEqual((await run("running")).wait, ["audio"]);
    assert.deepEqual((await run("done")).collect, ["audio"]);
    assert.deepEqual((await run("failed")).repeat, ["audio"]);
    const u = await run("unknown");
    assert.deepEqual(u.repeat, ["audio"]);
    assert.deepEqual(u.reuse, ["base", "upscale", "video"]);
    assert.deepEqual((await run("throw")).repeat, ["audio"]);
    assert.deepEqual((await planResume(plan(), m, reader(dir))).repeat, ["audio"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("idempotencia: clave estable y sensible a parámetros y dependencias", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir);
    const a = await planResume(plan(), m, reader(dir));
    const b = await planResume(plan(), m, reader(dir));
    assert.deepEqual(a.decisions.map((d) => d.key), b.decisions.map((d) => d.key));
    const c = await planResume(plan({ steps: 21 }), m, reader(dir));
    assert.notEqual(a.decisions[0].key, c.decisions[0].key);
    assert.notEqual(a.decisions[2].key, c.decisions[2].key);
    assert.equal(a.decisions[3].key, c.decisions[3].key);
    assert.equal(M.hashParams({ b: 1, a: { d: 1, c: 2 } }), M.hashParams({ a: { c: 2, d: 1 }, b: 1 }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("plan con dependencia que no precede se rechaza", async () => {
  await assert.rejects(planResume([{ stageId: "a", dependsOn: ["b"], params: {} }], undefined, async () => undefined), /no precede/);
});

test("rutas maliciosas e ids no válidos rechazados", async () => {
  const dir = await tmp();
  try {
    for (const bad of ["../x", "/etc/passwd", "a/../../b", "a\\b", "C:/x", "a//b", "", "a\0b", "./a"]) {
      assert.throws(() => M.resolveInside(dir, bad), /Ruta no permitida/, bad);
    }
    assert.ok(M.resolveInside(dir, "base/out.bin").startsWith(dir));
    await assert.rejects(M.writeIntermediate(dir, "../fuera", "a.bin", "x"), /no válido/);
    await assert.rejects(M.writeIntermediate(dir, "base", "..", "x"), /no válido/);
    await assert.rejects(M.writeIntermediate(dir, "base", "a/b", "x"), /no válido/);
    assert.throws(() => M.newManifest("a b", "o"), /no válido/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("prompts auxiliares: deduplicación concurrente y reutilización", async () => {
  const dir = await tmp();
  try {
    const store = createAuxPromptStore(dir);
    let calls = 0;
    const produce = async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return "a cat"; };
    const req = { kind: "traduccion" as const, input: "un gato", model: "m1" };
    const [x, y] = await Promise.all([store.get(req, produce), store.get(req, produce)]);
    assert.equal(calls, 1);
    assert.equal(x.text, y.text);
    const z = await createAuxPromptStore(dir).get(req, produce);
    assert.equal(calls, 1);
    assert.equal(z.reused, true);
    await store.get({ ...req, model: "m2" }, produce);
    assert.equal(calls, 2);
    await writeFile(join(dir, "aux", `${z.key}.json`), "roto");
    const w = await store.get(req, produce);
    assert.equal(calls, 3);
    assert.equal(w.reused, false);
    await assert.rejects(store.get({ ...req, kind: "otro" as never }, produce), /no válido/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("orden de cola restaurado", () => {
  const r = restoreQueueOrder([
    { id: "c", queuedAt: 5, status: "queued" },
    { id: "b", queuedAt: 5, status: "queued" },
    { id: "a", queuedAt: "1970-01-01T00:00:00.009Z", status: "queued" },
    { id: "r2", queuedAt: 2, status: "running" },
    { id: "r1", queuedAt: 1, status: "running" },
    { id: "d", queuedAt: 0, status: "done" },
  ]);
  assert.deepEqual(r.queued.map((e) => e.id), ["b", "c", "a"]);
  assert.deepEqual(r.toReconcile.map((e) => e.id), ["r1", "r2"]);
});

test("dependientes de una etapa wait/collect quedan blocked, no repeat", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir, plan(), { base: "running" });
    const r = await planResume(plan(), m, reader(dir), { askEngine: async () => "running" });
    assert.deepEqual(r.wait, ["base"]);
    assert.deepEqual(r.blocked, ["upscale", "video"]);
    assert.deepEqual(r.repeat, []);
    const c = await planResume(plan(), m, reader(dir), { askEngine: async () => "done" });
    assert.deepEqual(c.collect, ["base"]);
    assert.deepEqual(c.blocked, ["upscale", "video"]);
    const f = await planResume(plan(), m, reader(dir), { askEngine: async () => "failed" });
    assert.deepEqual(f.repeat, ["base", "upscale", "video"]);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("done sin archivos no se reutiliza salvo noFiles", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir);
    const vacio = { ...m, entries: { ...m.entries, audio: { ...m.entries.audio, files: [] } } };
    assert.deepEqual((await planResume(plan(), vacio, reader(dir))).repeat, ["audio"]);
    const p = plan(); p[3] = { ...p[3], noFiles: true };
    assert.ok((await planResume(p, vacio, reader(dir))).reuse.includes("audio"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("canonicalJson rechaza tipos no planos y conserva __proto__", () => {
  assert.throws(() => M.hashParams({ f: new Date() }), /JSON plano/);
  assert.throws(() => M.hashParams({ m: new Map() }), /JSON plano/);
  assert.throws(() => M.hashParams({ n: 1n }), /no admitido/);
  assert.throws(() => M.hashParams({ f: () => 1 }), /no admitido/);
  assert.throws(() => M.hashParams({ x: NaN }), /JSON/);
  const a = JSON.parse('{"__proto__":{"seed":1}}');
  const b = JSON.parse('{"__proto__":{"seed":2}}');
  assert.notEqual(M.hashParams(a), M.hashParams(b));
  assert.notEqual(M.hashParams(a), M.hashParams({}));
});

test("readManifest rechaza entradas de otro trabajo o propietario", async () => {
  const dir = await tmp();
  try {
    const m = await build(dir);
    await M.writeManifest(dir, { ...m, entries: { ...m.entries, audio: { ...m.entries.audio, jobId: "otro" } } });
    await assert.rejects(M.readManifest(dir), /otro trabajo/);
    await M.writeManifest(dir, { ...m, entries: { ...m.entries, audio: { ...m.entries.audio, ownerId: "otro" } } });
    await assert.rejects(M.readManifest(dir), /otro trabajo/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
