// Pruebas SIMULADAS de lib/lab/genjutsu/etapas.ts (grafo de 16 etapas, claves e invalidación). No se ejecuta ningún motor.
import test from "node:test";
import assert from "node:assert/strict";
import { ETAPAS, clavesDePlan, construirPlan, construirPlanDetallado, invalidacion } from "../../lib/lab/genjutsu/etapas.ts";
import type { OpcionesGenjutsu } from "../../lib/lab/genjutsu/etapas.ts";
import { planResume } from "../../lib/lab/etapas/reanudar.ts";
import { newManifest, upsertEntry, hashParams, idempotencyKey } from "../../lib/lab/etapas/manifiesto.ts";

function opciones(extra: Partial<OpcionesGenjutsu> = {}): OpcionesGenjutsu {
  return {
    videoId: "video-abc", duracionSeg: 12, fps: 24, instruccion: "Convierte a las tres bailarinas en tres gatos reales; no añadas personajes.",
    asignaciones: ["a", "b", "c"].map((l) => ({ origenId: `bailarina-${l}`, destinoId: `gato-${l}`, referencias: [`sha-gato-${l}`], anatomia: "cuadrupedo" as const })),
    tieneAudio: true, audioId: "audio-1", tieneLabios: false, ...extra,
  };
}
const ids = (p: { stageId: string }[]) => p.map((s) => s.stageId);

test("hay 16 etapas definidas, numeradas 1..16, con intermedios y modelos sin verificar", () => {
  assert.equal(ETAPAS.length, 16);
  assert.deepEqual(ETAPAS.map((e) => e.numero), Array.from({ length: 16 }, (_, i) => i + 1));
  for (const e of ETAPAS) for (const m of e.modelos) { assert.equal(m.verificado, false); assert.match(m.nota, /sin verificar/); }
  assert.deepEqual(ETAPAS.slice(0, 6).map((e) => e.titulo), ["Análisis de escena", "Seguimiento de personajes", "Extracción de pose", "Profundidad y cámara", "Máscaras", "Audio"]);
});

test("plan completo (labios + audio + 14 + 15): 16 etapas en orden, dependencias previas y compatible con planResume", async () => {
  const plan = construirPlan("intercambio_movimiento", opciones({ tieneLabios: true, interpolar: true, restaurar: true, asignaciones: [{ origenId: "o1", destinoId: "d1", referencias: ["r"], anatomia: "humanoide" }] }));
  assert.equal(plan.length, 16);
  assert.deepEqual(plan.map((s) => s.numero), Array.from({ length: 16 }, (_, i) => i + 1));
  const vistos = new Set<string>();
  for (const s of plan) { for (const d of s.dependsOn) assert.ok(vistos.has(d), `${s.stageId} -> ${d}`); vistos.add(s.stageId); }
  assert.deepEqual(plan.find((s) => s.stageId === "audio")?.dependsOn, []);
  assert.deepEqual(plan.find((s) => s.stageId === "exportacion")?.dependsOn, ["restauracion", "audio"]);
  const rp = await planResume(plan, undefined, async () => undefined);
  assert.equal(rp.repeat.length, 16);
  assert.equal(plan.find((s) => s.stageId === "interpolacion")?.opcional, true);
});

test("14 y 15 no se fuerzan; 12 solo con labios y audio", () => {
  const d = construirPlanDetallado("video_con_referencia", opciones());
  assert.equal(d.plan.length, 13);
  assert.deepEqual(d.omitidas.map((o) => o.numero), [12, 14, 15]);
  assert.match(d.omitidas[0].motivo, /No hay labios/);
  assert.match(construirPlanDetallado("video_con_referencia", opciones({ tieneLabios: true, tieneAudio: false })).omitidas[0].motivo, /No hay audio/);
  const conLabios = construirPlan("video_con_referencia", opciones({ tieneLabios: true }));
  assert.equal(conLabios.length, 14);
  assert.deepEqual(conLabios.find((s) => s.stageId === "union")?.dependsOn, ["sincronia_labial"]);
  assert.deepEqual(construirPlan("video_con_referencia", opciones()).find((s) => s.stageId === "union")?.dependsOn, ["continuidad"]);
});

test("tres bailarinas -> tres gatos: transferencia adaptada, nunca esqueleto humano forzado", () => {
  const d = construirPlanDetallado("video_con_referencia", opciones());
  assert.deepEqual(d.transferencias.map((t) => t.modo), ["adaptada", "adaptada", "adaptada"]);
  assert.equal((d.plan.find((s) => s.stageId === "instrucciones")!.params as { asignaciones: unknown[] }).asignaciones.length, 3, "sin personajes añadidos ni eliminados");
  assert.throws(() => construirPlan("video_con_referencia", opciones({ transferencia: "exacta" })), /solo admite la adaptada/);
  const humano = opciones({ asignaciones: [{ origenId: "o", destinoId: "d", referencias: ["r"], anatomia: "humanoide" }] });
  assert.equal(construirPlanDetallado("intercambio_movimiento", humano).transferencias[0].modo, "exacta");
  assert.throws(() => construirPlan("video_con_referencia", opciones({ asignaciones: [{ origenId: "o", destinoId: "d", referencias: ["r"], anatomia: "cuadrupedo", antropomorfo: true }] })), /no se permiten animales humanoides/);
  // Ajustado por el soporte anatómico: un ave ya no da error; el plan usa el método sin esqueleto («flujo»), nunca el humano.
  for (const anatomia of ["ave", "serpentiforme", "otro"] as const) {
    const d = construirPlanDetallado("video_con_referencia", opciones({ asignaciones: [{ origenId: "o", destinoId: "d", referencias: ["r"], anatomia }] }));
    assert.equal(d.transferencias[0].modo, "flujo", anatomia);
  }
});

test("validaciones de opciones: 1:1, referencias, duración", () => {
  const a = opciones().asignaciones;
  assert.throws(() => construirPlan("video_con_referencia", opciones({ asignaciones: [a[0], { ...a[1], destinoId: a[0].destinoId }] })), /1:1/);
  assert.throws(() => construirPlan("video_con_referencia", opciones({ asignaciones: [{ ...a[0], referencias: [] }] })), /imagen de referencia/);
  assert.throws(() => construirPlan("video_con_referencia", opciones({ duracionSeg: 0 })), RangeError);
  assert.throws(() => construirPlan("otra" as never, opciones()), /desconocida/);
});

test("las claves coinciden con las de planResume (mismo hashParams + idempotencyKey)", async () => {
  const plan = construirPlan("video_con_referencia", opciones());
  const claves = clavesDePlan(plan, "job1");
  const manifest = newManifest("job1", "owner1");
  // Se registra la primera etapa como terminada con su clave real y planResume debe reutilizarla.
  const s = plan[0];
  const entry = { stageId: s.stageId, index: 0, ownerId: "owner1", jobId: "job1", schemaVersion: 1, engineVersion: "v", paramsHash: hashParams(s.params), dependencies: [], files: [{ path: "analisis_escena/escenas.json", sha256: "a".repeat(64), bytes: 1 }], status: "done" as const, attempts: 1, createdAt: "t", updatedAt: "t" };
  const rp = await planResume(plan, upsertEntry(manifest, entry), async () => "a".repeat(64));
  assert.deepEqual(rp.reuse, ["analisis_escena"]);
  assert.equal(rp.decisions[0].key, claves.get("analisis_escena")!.key);
  assert.equal(rp.decisions[0].key, idempotencyKey("job1", "analisis_escena", hashParams(s.params), []));
  assert.equal(rp.decisions[1].key, claves.get("seguimiento_personajes")!.key);
});

const SIEMPRE_REUTILIZADAS = ["analisis_escena", "seguimiento_personajes", "extraccion_pose", "profundidad_camara", "mascaras", "audio"];

test("invalidación: cambiar la referencia del destino no repite análisis/pose/profundidad/máscaras/audio", () => {
  const antes = construirPlan("video_con_referencia", opciones({ tieneLabios: true }));
  const o = opciones({ tieneLabios: true });
  o.asignaciones[1] = { ...o.asignaciones[1], referencias: ["sha-gato-b-NUEVO"] };
  const r = invalidacion(antes, construirPlan("video_con_referencia", o));
  assert.deepEqual(r.repetir, ["instrucciones", "preparacion", "movimiento", "fragmentos", "continuidad", "sincronia_labial", "union", "exportacion"]);
  assert.deepEqual(r.reutilizar, SIEMPRE_REUTILIZADAS);
  assert.match(r.motivos.instrucciones, /parámetros/);
  assert.match(r.motivos.preparacion, /Depende de instrucciones/);
});

test("invalidación: cambiar la instrucción repite desde instrucciones", () => {
  const antes = construirPlan("intercambio_movimiento", opciones());
  const r = invalidacion(antes, construirPlan("intercambio_movimiento", opciones({ instruccion: "Gatos atigrados, mismo ritmo." })));
  assert.deepEqual(r.reutilizar, SIEMPRE_REUTILIZADAS);
  assert.equal(r.repetir[0], "instrucciones");
  assert.ok(r.repetir.includes("exportacion"));
});

test("invalidación: el audio es independiente del vídeo", () => {
  // Sin labios: solo se rehacen audio y exportación.
  const sin = invalidacion(construirPlan("video_con_referencia", opciones()), construirPlan("video_con_referencia", opciones({ audioId: "audio-2" })));
  assert.deepEqual(sin.repetir, ["audio", "exportacion"]);
  // Con labios: además sincronía y unión, pero no fragmentos ni continuidad.
  const con = invalidacion(construirPlan("video_con_referencia", opciones({ tieneLabios: true })), construirPlan("video_con_referencia", opciones({ tieneLabios: true, audioId: "audio-2" })));
  assert.deepEqual(con.repetir, ["audio", "sincronia_labial", "union", "exportacion"]);
  assert.ok(con.reutilizar.includes("fragmentos") && con.reutilizar.includes("continuidad"));
  // Y un cambio en el vídeo (fps) no toca el audio.
  const fps = invalidacion(construirPlan("video_con_referencia", opciones()), construirPlan("video_con_referencia", opciones({ fps: 30 })));
  assert.ok(fps.reutilizar.includes("audio"));
  assert.ok(fps.repetir.includes("analisis_escena") && fps.repetir.includes("exportacion"));
});

test("invalidación: activar interpolación solo rehace 14 y 16; quitar 12 rehace 13 y 16", () => {
  const base = construirPlan("video_con_referencia", opciones());
  const r = invalidacion(base, construirPlan("video_con_referencia", opciones({ interpolar: true })));
  assert.deepEqual(r.repetir, ["interpolacion", "exportacion"]);
  assert.ok(r.reutilizar.includes("union"));
  const l = invalidacion(construirPlan("video_con_referencia", opciones({ tieneLabios: true })), base);
  assert.deepEqual(l.eliminadas, ["sincronia_labial"]);
  assert.deepEqual(l.repetir, ["union", "exportacion"]);
});

test("invalidación: planes idénticos no repiten nada; ids de etapas sin duplicados", () => {
  const p = construirPlan("video_con_referencia", opciones({ tieneLabios: true, interpolar: true, restaurar: true }));
  const r = invalidacion(p, construirPlan("video_con_referencia", opciones({ tieneLabios: true, interpolar: true, restaurar: true })));
  assert.deepEqual(r.repetir, []);
  assert.equal(new Set(ids(p)).size, p.length);
});
