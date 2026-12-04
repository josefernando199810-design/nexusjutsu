// Pruebas de etapas.json de GENJUTSU (plan, no ejecución). REAL: escritura en disco; SIMULADO: no hay GPU ni modelos.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { contenidoEtapas, MAX_IDENTIDADES_PLAN, planEtapasGenjutsu } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";

const medios = { duracion: 6, fps: 24, audio: true };
const trabajo = (peticion: unknown, extra: Record<string, unknown> = {}): TrabajoFila => ({
  id: "job1", ownerId: "u1", tipo: "genjutsu", titulo: "t", parametros: { entrada: "vid1", peticion, ...extra },
  estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null,
});
const swap = (n: number, anatomias: Record<string, unknown> = {}) => ({
  tool: "intercambio-movimiento", videoId: "vid1", duration: 6,
  assignments: Array.from({ length: n }, (_, i) => ({ identityId: `id${i + 1}`, referenceId: `ref${i + 1}` })), anatomias,
});
const leer = async (dir: string) => JSON.parse(await readFile(join(dir, "etapas.json"), "utf8")) as Record<string, any>;

test("plan humano -> humano: transferencia exacta, 16 etapas planificadas y claves serializables", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-gje-"));
  const s = await planEtapasGenjutsu(dir, trabajo(swap(1, { id1: "humanoide" })), "intercambio_movimiento", medios);
  assert.equal(s.nombre, "etapas.json"); assert.equal(s.mime, "application/json"); assert.ok(s.bytes > 100);
  const j = await leer(dir);
  assert.equal(j.estado, "planificado");
  assert.equal(j.transferencias[0].modo, "exacta");
  assert.equal(j.plan.length + j.omitidas.length, 16);
  assert.equal(Object.keys(j.claves).length, j.plan.length);
  assert.match(j.claves.exportacion.key, /\S/);
  assert.ok((await readdir(dir)).every((f) => !f.endsWith(".tmp")), "sin temporales");
});

test("tres bailarines humanos -> tres gatos: identidades independientes y transferencia ADAPTADA", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-gje-"));
  await planEtapasGenjutsu(dir, trabajo(swap(3, { id1: "cuadrupedo", id2: "cuadrupedo", id3: "cuadrupedo" })), "intercambio_movimiento", medios);
  const j = await leer(dir);
  assert.equal(j.estado, "planificado");
  assert.equal(j.transferencias.length, 3);
  assert.deepEqual(j.transferencias.map((x: any) => x.origenId), ["id1", "id2", "id3"]);
  assert.equal(new Set(j.transferencias.map((x: any) => x.destinoId)).size, 3);
  for (const x of j.transferencias) assert.equal(x.modo, "adaptada", "no promete exactitud entre anatomías distintas");
  assert.equal(j.plan.find((e: any) => e.stageId === "extraccion_pose").params.topologia, "dwpose133");
  assert.match(JSON.stringify(j.aviso), /no es exacta/);
});

test("anatomías mezcladas: cada identidad con su modo (humano exacta, gato adaptada)", () => {
  const j = contenidoEtapas(trabajo(swap(2, { id2: "cuadrupedo" })), "intercambio_movimiento", medios) as any;
  assert.deepEqual(j.transferencias.map((x: any) => x.modo), ["exacta", "adaptada"]);
});

test("un destino cuadrúpedo nunca sale como exacta", () => {
  const j = contenidoEtapas(trabajo(swap(1, { id1: "cuadrupedo" })), "intercambio_movimiento", medios) as any;
  assert.equal(j.estado, "planificado");
  assert.notEqual(j.transferencias[0].modo, "exacta");
});

test("ave, serpentiforme y otro -> etapas.json PLANIFICADO con método «flujo» (ajustado: antes era un error)", async () => {
  // Con soporte anatómico no es un error: el plan se escribe con transferencia «flujo» y nunca se usa el esqueleto humano.
  for (const a of ["ave", "serpentiforme", "otro"]) {
    const dir = await mkdtemp(join(tmpdir(), "nx-gje-"));
    const s = await planEtapasGenjutsu(dir, trabajo(swap(1, { id1: a })), "intercambio_movimiento", medios);
    assert.equal(s.nombre, "etapas.json");
    const j = await leer(dir);
    assert.equal(j.error, undefined, a);
    assert.equal(j.estado, "planificado");
    assert.deepEqual(j.transferencias.map((t: { modo: string }) => t.modo), ["flujo"]);
  }
});

test("entrada malformada -> error en español y nunca excepción", async () => {
  const casos: unknown[] = [
    null, "texto", [], {},
    { videoId: "vid1", assignments: "no" },
    { videoId: "vid1", assignments: [] },
    { videoId: "vid1", assignments: [null] },
    { videoId: "vid1", assignments: [{ identityId: "../x", referenceId: "r" }] },
    { videoId: "vid1", assignments: [{ identityId: "a", referenceId: 5 }] },
    swap(1, { id1: "dragon" }), swap(1, { id1: 7 }),
    { ...swap(1), anatomias: "x" },
    { ...swap(1), videoId: { a: 1 } },
    swap(MAX_IDENTIDADES_PLAN + 1),
  ];
  for (const c of casos) {
    const dir = await mkdtemp(join(tmpdir(), "nx-gje-"));
    await planEtapasGenjutsu(dir, trabajo(c), "intercambio_movimiento", medios);
    const j = await leer(dir);
    assert.equal(typeof j.error, "string", JSON.stringify(c));
    assert.ok(j.error.length > 10);
  }
  const mal = contenidoEtapas({ ...trabajo(swap(1)), parametros: null }, "intercambio_movimiento", medios) as any;
  assert.equal(typeof mal.error, "string");
  const malMedios = contenidoEtapas(trabajo(swap(1)), "intercambio_movimiento", { duracion: NaN, fps: 24, audio: true }) as any;
  assert.match(malMedios.error, /vídeo/);
});

test("anatomía heredada del prototipo (clave inexistente en Object.prototype) no se cuela", () => {
  const j = contenidoEtapas(trabajo(swap(1, {}), {}), "intercambio_movimiento", medios) as any;
  assert.equal(j.transferencias[0].modo, "exacta", "sin anatomía explícita = humanoide");
  const peligro = contenidoEtapas(trabajo({ ...swap(1), anatomias: JSON.parse('{"__proto__":{"id1":"ave"}}') }), "intercambio_movimiento", medios) as any;
  assert.equal(peligro.transferencias[0].modo, "exacta");
});

test("«video con referencia»: un solo sujeto; sin referencias el error es claro", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-gje-"));
  await planEtapasGenjutsu(dir, trabajo({ tool: "video-referencia", videoId: "vid1", prompt: "un cuento", referenceIds: ["r1"] }), "video_con_referencia", medios);
  const j = await leer(dir);
  assert.equal(j.estado, "planificado"); assert.equal(j.transferencias.length, 1);
  const sin = contenidoEtapas(trabajo({ tool: "video-referencia", videoId: "vid1", prompt: "x", referenceIds: [] }), "video_con_referencia", medios) as any;
  assert.match(sin.error, /referencia/);
});

test("las claves son estables entre ejecuciones y cambian si cambia la anatomía", () => {
  const a = contenidoEtapas(trabajo(swap(1, { id1: "cuadrupedo" })), "intercambio_movimiento", medios) as any;
  const b = contenidoEtapas(trabajo(swap(1, { id1: "cuadrupedo" })), "intercambio_movimiento", medios) as any;
  const c = contenidoEtapas(trabajo(swap(1, { id1: "humanoide" })), "intercambio_movimiento", medios) as any;
  assert.deepEqual(a.claves, b.claves);
  assert.notEqual(a.claves.movimiento.key, c.claves.movimiento.key);
});
