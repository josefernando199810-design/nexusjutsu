// Invalidación selectiva de etapas al reanudar (lib/lab/etapas/reanudar.ts + ejecutar.ts).
// REAL: disco, manifiesto con sha256, planResume y ejecutarEtapas. Manejadores SIMULADOS (cuentan llamadas), sin GPU ni motores.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutarEtapas, type EtapaEjecutable, type Manejador } from "../../lib/lab/etapas/ejecutar.ts";
import { hashFile, readManifest } from "../../lib/lab/etapas/manifiesto.ts";
import { planResume } from "../../lib/lab/etapas/reanudar.ts";

// A -> B -> C (cadena transitiva) y D independiente (otra rama); E depende de C y D.
const plan = (pa: unknown = { v: 1 }, pd: unknown = { v: 1 }): EtapaEjecutable[] => [
  { stageId: "a", dependsOn: [], params: pa, intermedios: [{ nombre: "a.txt" }] },
  { stageId: "b", dependsOn: ["a"], params: { v: 1 }, intermedios: [{ nombre: "b.txt" }] },
  { stageId: "c", dependsOn: ["b"], params: { v: 1 }, intermedios: [{ nombre: "c.txt" }] },
  { stageId: "d", dependsOn: [], params: pd, intermedios: [{ nombre: "d.txt" }] },
  { stageId: "e", dependsOn: ["c", "d"], params: { v: 1 }, intermedios: [{ nombre: "e.txt" }] },
];
function manejadores(llamadas: Record<string, number>): Record<string, Manejador> {
  const m: Record<string, Manejador> = {};
  for (const id of ["a", "b", "c", "d", "e"]) m[id] = async (ctx) => { llamadas[id] = (llamadas[id] ?? 0) + 1; return { archivos: [{ nombre: `${id}.txt`, datos: `${id}:${ctx.intento}` }] }; };
  return m;
}
const correr = (dir: string, p: EtapaEjecutable[], llamadas: Record<string, number>) => ejecutarEtapas({ plan: p, dir, jobId: "job1", ownerId: "u1", manejadores: manejadores(llamadas) });
const nuevaDir = () => mkdtemp(join(tmpdir(), "nx-inval-"));
const estadoJson = async (dir: string) => JSON.parse(await readFile(join(dir, "estado-etapas.json"), "utf8")) as { etapas: { stageId: string; reutilizada?: boolean; invalidacion?: { motivo: string; origen?: string } }[] };

test("sin cambios: todo se reutiliza y no se llama a ningún manejador", async () => {
  const dir = await nuevaDir(); const l1: Record<string, number> = {}; const l2: Record<string, number> = {};
  await correr(dir, plan(), l1);
  const r = await correr(dir, plan(), l2);
  assert.equal(r.estado, "completada");
  assert.deepEqual(l2, {});
  assert.ok(r.etapas.every((e) => e.reutilizada));
});

test("cambio de parámetros en A invalida B, C y E (transitivo) y conserva la independiente D", async () => {
  const dir = await nuevaDir(); const l1: Record<string, number> = {}; const l2: Record<string, number> = {};
  await correr(dir, plan(), l1);
  const r = await correr(dir, plan({ v: 2 }), l2);
  assert.equal(r.estado, "completada");
  assert.deepEqual(Object.keys(l2).sort(), ["a", "b", "c", "e"], "D no se repite");
  const por = new Map(r.etapas.map((e) => [e.stageId, e]));
  assert.equal(por.get("d")!.reutilizada, true);
  assert.ok(!por.get("a")!.reutilizada && !por.get("b")!.reutilizada && !por.get("c")!.reutilizada && !por.get("e")!.reutilizada);
  const m = await readManifest(dir);
  assert.equal(m!.entries.d.attempts, 1);
  assert.equal(m!.entries.a.attempts, 2);
});

test("el motivo queda registrado en estado-etapas.json: «depende de X, que cambió» con la etapa raíz", async () => {
  const dir = await nuevaDir();
  await correr(dir, plan(), {});
  await correr(dir, plan({ v: 2 }), {});
  const e = await estadoJson(dir);
  const inv = new Map(e.etapas.map((x) => [x.stageId, x.invalidacion]));
  assert.match(inv.get("a")!.motivo, /parámetros han cambiado/);
  assert.equal(inv.get("a")!.origen, undefined);
  assert.match(inv.get("b")!.motivo, /Depende de «a», que cambió/);
  assert.equal(inv.get("b")!.origen, "a");
  assert.match(inv.get("c")!.motivo, /Depende de «b», que cambió \(origen: «a»\)/);
  assert.equal(inv.get("c")!.origen, "a");
  assert.equal(inv.get("e")!.origen, "a");
  assert.equal(inv.get("d"), undefined, "la independiente no figura como invalidada");
});

test("cambio en la etapa del medio (B) invalida C y E pero conserva A y D", async () => {
  const dir = await nuevaDir(); const l2: Record<string, number> = {};
  await correr(dir, plan(), {});
  const p = plan(); p[1] = { ...p[1], params: { v: 2 } };
  await correr(dir, p, l2);
  assert.deepEqual(Object.keys(l2).sort(), ["b", "c", "e"]);
});

test("artefacto corrupto de A invalida sus dependientes y NO la independiente D", async () => {
  const dir = await nuevaDir(); const l2: Record<string, number> = {};
  await correr(dir, plan(), {});
  await writeFile(join(dir, "a", "a.txt"), "corrupto");
  const r = await correr(dir, plan(), l2);
  assert.equal(r.estado, "completada");
  assert.deepEqual(Object.keys(l2).sort(), ["a", "b", "c", "e"]);
  const e = await estadoJson(dir);
  assert.match(e.etapas.find((x) => x.stageId === "a")!.invalidacion!.motivo, /Archivo ausente o dañado/);
  assert.match(e.etapas.find((x) => x.stageId === "b")!.invalidacion!.motivo, /Depende de «a», que cambió: Archivo ausente o dañado/);
  assert.equal(await hashFile(dir, "a/a.txt") !== undefined, true);
});

test("artefacto corrupto de una etapa intermedia (D) solo invalida a D y a E", async () => {
  const dir = await nuevaDir(); const l2: Record<string, number> = {};
  await correr(dir, plan(), {});
  await writeFile(join(dir, "d", "d.txt"), "corrupto");
  await correr(dir, plan(), l2);
  assert.deepEqual(Object.keys(l2).sort(), ["d", "e"]);
});

test("planResume: el origen y el motivo de la raíz se propagan por la cadena", async () => {
  const dir = await nuevaDir();
  await correr(dir, plan(), {});
  const m = await readManifest(dir);
  const r = await planResume(plan({ v: 3 }), m, (rel) => hashFile(dir, rel));
  assert.deepEqual(r.repeat, ["a", "b", "c", "e"]);
  assert.deepEqual(r.reuse, ["d"]);
  const dc = r.decisions.find((d) => d.stageId === "c")!;
  assert.equal(dc.origin, "a");
  assert.match(dc.reason, /Los parámetros han cambiado/);
});
