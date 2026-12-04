// Cableado T29: la anatomía (ave/serpentiforme/otro, mapeo explícito) llega a extraccion_pose y a la petición del trabajo.
import test from "node:test";
import assert from "node:assert/strict";
import { construirPlanDetallado, type OpcionesGenjutsu } from "../../lib/lab/genjutsu/etapas.ts";
import { contenidoEtapas } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import { mapeoExplicitoDe } from "../../lib/lab/genjutsu/anatomia/formulario.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";

const medios = { duracion: 6, fps: 24, audio: true };
const trabajo = (peticion: unknown): TrabajoFila => ({
  id: "job1", ownerId: "u1", tipo: "genjutsu", titulo: "t", parametros: { entrada: "vid1", peticion },
  estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null,
});
const peticion = (anatomias: Record<string, unknown>, mapeos?: unknown) => ({
  tool: "intercambio-movimiento", videoId: "vid1", duration: 6,
  assignments: Object.keys(anatomias).map((id) => ({ identityId: id, referenceId: `ref-${id}` })), anatomias, ...(mapeos === undefined ? {} : { mapeos }),
});
const mapaAve = () => mapeoExplicitoDe("ave", { sinPareja: "libre", pares: [
  { origen: "hombro_izq", destino: "ala_hombro_izq" }, { origen: "codo_izq", destino: "ala_codo_izq" }, { origen: "muneca_izq", destino: "ala_muneca_izq" },
] });
const pose = (j: any) => j.plan.find((e: any) => e.stageId === "extraccion_pose").params;

test("ave y serpentiforme sin mapeo: detector no humano en extraccion_pose y modo flujo", () => {
  const j = contenidoEtapas(trabajo(peticion({ a: "ave", s: "serpentiforme" })), "intercambio_movimiento", medios) as any;
  assert.equal(j.estado, "planificado", j.error);
  const det = pose(j).detectores;
  assert.equal(det.length, 2);
  for (const d of det) { assert.notEqual(d.detector.nombre, "DWPose"); assert.equal(d.detector.verificado, false); assert.equal(d.modo, "flujo"); }
  assert.deepEqual(j.transferencias.map((t: any) => t.modo), ["flujo", "flujo"]);
});

test("humanoide: extraccion_pose sin detectores (sin cambios para el caso humano)", () => {
  const j = contenidoEtapas(trabajo(peticion({ h: "humanoide" })), "intercambio_movimiento", medios) as any;
  assert.deepEqual(pose(j), { topologia: "dwpose133" });
});

test("ave con mapeo válido: pasa, modo explícita y el mapeo entra en los parámetros", () => {
  const m = mapaAve()!;
  const j = contenidoEtapas(trabajo(peticion({ a: "ave" }, { a: m })), "intercambio_movimiento", medios) as any;
  assert.equal(j.estado, "planificado", j.error);
  assert.equal(pose(j).detectores[0].modo, "explicita");
  assert.equal(j.transferencias[0].modo, "explicita");
  const j2 = contenidoEtapas(trabajo(peticion({ a: "ave" }, { a: { ...m, pares: m.pares.slice(0, 2) } })), "intercambio_movimiento", medios) as any;
  assert.notEqual(j.claves.extraccion_pose.key, j2.claves.extraccion_pose.key);
});

test("mapeo inválido o malformado: error claro, nunca esqueleto humano", () => {
  const m = mapaAve()!;
  const casos: Array<[string, unknown, RegExp]> = [
    ["destino inexistente", { ...m, pares: [{ origen: "codo_izq", destino: "no_existe" }] }, /no existe/],
    ["vacío", { ...m, pares: [] }, /vacío/],
    ["no es objeto", "x", /objeto/],
    ["sin pares", { origen: m.origen, destino: m.destino }, /pares|lista/],
    ["sin topologías", {}, /./],
  ];
  for (const [n, mapeo, re] of casos) {
    const j = contenidoEtapas(trabajo(peticion({ a: "ave" }, { a: mapeo })), "intercambio_movimiento", medios) as any;
    assert.equal(j.estado, "no_planificado", n);
    assert.match(j.error, re, n);
  }
  const j = contenidoEtapas(trabajo(peticion({ a: "humanoide" }, { a: m })), "intercambio_movimiento", medios) as any;
  assert.equal(j.estado, "no_planificado"); assert.match(j.error, /no admite mapeo/);
  const k = contenidoEtapas(trabajo(peticion({ a: "ave" }, [])), "intercambio_movimiento", medios) as any;
  assert.equal(k.estado, "no_planificado");
});

test("construirPlanDetallado: mapeo de otra anatomía rechazado; humano->ave sin mapeo nunca usa DWPose", () => {
  const base: OpcionesGenjutsu = { videoId: "v", duracionSeg: 5, fps: 24, instruccion: "", tieneAudio: false, tieneLabios: false, asignaciones: [{ origenId: "o", destinoId: "d", referencias: ["r"], anatomia: "serpentiforme", mapeo: mapaAve()! }] };
  assert.throws(() => construirPlanDetallado("intercambio_movimiento", base), /no corresponde/);
  const sin = construirPlanDetallado("intercambio_movimiento", { ...base, asignaciones: [{ ...base.asignaciones[0], mapeo: undefined }] });
  assert.equal(sin.transferencias[0].modo, "flujo");
});
