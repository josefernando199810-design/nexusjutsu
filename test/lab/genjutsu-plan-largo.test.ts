// Pruebas SIMULADAS de lib/lab/genjutsu/plan-largo.ts: aritmética de planificación y estado; no se genera vídeo.
import test from "node:test";
import assert from "node:assert/strict";
import { DURACION_MAXIMA_SEG, crearProgreso, fragmentosAfectadosPorDestino, fragmentosAfectadosPorTramo, parsearProgreso, planificarLargo, reintentarAfectados, resumenProgreso, semillaEstable, serializarProgreso } from "../../lib/lab/genjutsu/plan-largo.ts";
import type { EntradaPlanLargo } from "../../lib/lab/genjutsu/plan-largo.ts";
import { attemptOf, completeFragment, startFragment } from "../../lib/lab/largos/reanudar.ts";
import type { LongVideoState } from "../../lib/lab/largos/reanudar.ts";

const FPS = 24;
function entrada(extra: Partial<EntradaPlanLargo> = {}): EntradaPlanLargo {
  const total = 300 * FPS;
  return {
    jobId: "job-largo", duracionSeg: 300, fps: FPS, cortesEscena: [60, 150.5, 240], modelo: { model: "modelo-simulado", version: "1", maxFrames: 81, overlapFrames: 8 }, perfilMemoria: "alto", semillaBase: 1234,
    origenes: [
      { id: "o-a", pistaId: "pista-01", intervalosVisibles: [{ desde: 0, hasta: total }], intervalosOcluidos: [], archivoCajas: "cajas-a.json", archivoMascaras: "mascaras-a.mp4" },
      { id: "o-b", pistaId: "pista-02", intervalosVisibles: [{ desde: 0, hasta: 1000 }, { desde: 1500, hasta: total }], intervalosOcluidos: [{ desde: 1000, hasta: 1500 }], archivoCajas: null, archivoMascaras: null },
      { id: "o-c", pistaId: "pista-03", intervalosVisibles: [{ desde: 0, hasta: 3000 }], intervalosOcluidos: [], archivoCajas: null, archivoMascaras: null },
    ],
    destinos: ["a", "b", "c"].map((l) => ({ id: `gato-${l}`, referencias: [`ref-gato-${l}-1.png`, `ref-gato-${l}-2.png`], anatomia: "cuadrupedo" as const })),
    asignaciones: [{ origenId: "o-a", destinoId: "gato-a" }, { origenId: "o-b", destinoId: "gato-b" }, { origenId: "o-c", destinoId: "gato-c" }],
    tieneAudio: true, prompt: "tres gatos bailando", ...extra,
  };
}

test("5 minutos: fragmentos válidos 4k+1, sin huecos, con solapamiento solo dentro de cada escena", () => {
  const p = planificarLargo(entrada());
  const fr = p.plan.fragments;
  assert.equal(p.plan.totalFrames, 300 * FPS);
  assert.ok(fr.length > 80 && fr.length < 200, `fragmentos: ${fr.length}`);
  assert.equal(fr[0].startFrame, 0);
  assert.equal(fr[fr.length - 1].endFrame, p.plan.totalFrames);
  for (let i = 0; i < fr.length; i++) {
    assert.equal((fr[i].frames - 1) % 4, 0, `${fr[i].id} frames=${fr[i].frames}`);
    assert.ok(fr[i].frames <= 81);
    assert.ok(fr[i].usefulFrames >= 1 && fr[i].endFrame > fr[i].startFrame);
    if (i > 0) {
      assert.ok(fr[i].startFrame <= fr[i - 1].endFrame, `hueco antes de ${fr[i].id}`);
      assert.equal(fr[i].overlapFrames, fr[i].continuesScene ? 8 : 0);
    }
  }
  // Cada corte de escena (en fotogramas) empieza un fragmento nuevo sin solapamiento.
  for (const c of [60, 150.5, 240].map((s) => Math.round(s * FPS))) {
    const f = fr.find((x) => x.startFrame === c);
    assert.ok(f, `corte ${c}`);
    assert.equal(f.continuesScene, false);
    assert.equal(f.overlapFrames, 0);
  }
  assert.equal(p.contratos.length, fr.length);
  assert.equal(p.contratos[0].modo, "inicio");
});

test("más de 5 minutos o asignación inválida se rechazan", () => {
  assert.equal(DURACION_MAXIMA_SEG, 300);
  assert.throws(() => planificarLargo(entrada({ duracionSeg: 301 })), /duración máxima es de 5 minutos/);
  assert.throws(() => planificarLargo(entrada({ asignaciones: entrada().asignaciones.slice(0, 2) })), /Asignación de personajes no válida.*no tiene destino/);
});

test("semillas estables por fragmento: se repiten al replanificar y no dependen de otras escenas", () => {
  const a = planificarLargo(entrada());
  const b = planificarLargo(entrada());
  assert.deepEqual(a.fragmentos.map((f) => f.semilla), b.fragmentos.map((f) => f.semilla));
  assert.equal(new Set(a.fragmentos.map((f) => f.semilla)).size, a.fragmentos.length, "semillas distintas");
  assert.equal(semillaEstable(1, 0, 0), semillaEstable(1, 0, 0));
  assert.notEqual(semillaEstable(1, 0, 0), semillaEstable(2, 0, 0));
  // Añadir un corte tardío no cambia las semillas de la primera escena.
  const c = planificarLargo(entrada({ cortesEscena: [60, 150.5, 240, 280] }));
  const primera = (p: typeof a) => p.fragmentos.filter((f) => f.sceneIndex === 0).map((f) => f.semilla);
  assert.deepEqual(primera(c), primera(a));
  // El contrato de continuidad usa esa misma semilla.
  assert.equal(a.contratos[5].semilla, a.fragmentos[5].semilla);
});

test("referencias persistentes por personaje y primer/último fotograma de referencia", () => {
  const p = planificarLargo(entrada());
  assert.deepEqual(p.referenciasPorDestino["gato-a"], ["ref-gato-a-1.png", "ref-gato-a-2.png"]);
  for (const f of p.fragmentos) for (const x of f.personajes) assert.deepEqual(x.referencias, p.referenciasPorDestino[x.destinoId]);
  const f0 = p.fragmentos[0];
  assert.equal(f0.primerFotograma.uso, "inicio_de_escena");
  assert.equal(f0.ultimoFotograma.uso, "ancla_final");
  const frag = p.plan.fragments;
  frag.forEach((f, i) => {
    assert.equal(p.fragmentos[i].primerFotograma.indiceGlobal, f.startFrame);
    assert.equal(p.fragmentos[i].ultimoFotograma.indiceGlobal, f.endFrame - 1);
    assert.equal(p.fragmentos[i].primerFotograma.uso, f.continuesScene ? "continuacion" : "inicio_de_escena");
    assert.deepEqual(f.references, [...new Set(Object.keys(p.referenciasPorDestino).sort().flatMap((d) => p.referenciasPorDestino[d]))]);
  });
});

test("personajes ocluidos en un fragmento conservan su destino; el que sale deja de figurar", () => {
  const p = planificarLargo(entrada());
  const dentroOclusion = p.fragmentos.find((f) => p.plan.fragments[f.indice].startFrame >= 1000 && p.plan.fragments[f.indice].endFrame <= 1500)!;
  const b = dentroOclusion.personajes.find((x) => x.origenId === "o-b")!;
  assert.equal(b.estado, "ocluido");
  assert.equal(b.destinoId, "gato-b");
  const tarde = p.fragmentos[p.fragmentos.length - 1];
  assert.equal(tarde.personajes.some((x) => x.origenId === "o-c"), false);
  assert.ok(p.avisos.length === 0 || p.avisos.every((a) => /ningún personaje/.test(a)));
});

test("reintento solo de fragmentos afectados por un destino o un tramo", () => {
  const p = planificarLargo(entrada());
  const deC = fragmentosAfectadosPorDestino(p, "gato-c");
  assert.ok(deC.length > 0 && deC.length < p.fragmentos.length, "cambiar gato-c no regenera todo");
  const tramo = fragmentosAfectadosPorTramo(p, 2000, 2100);
  assert.ok(tramo.length >= 1 && tramo.length <= 3);
  assert.throws(() => fragmentosAfectadosPorTramo(p, 5, 5), RangeError);

  let s: LongVideoState = crearProgreso(p);
  // Se completan los tres primeros fragmentos (simulado) y se reintenta el segundo.
  for (const id of p.plan.fragments.slice(0, 3).map((f) => f.id)) {
    s = startFragment(s, id);
    s = completeFragment(s, id, `hash-${id}`, attemptOf(s, id));
  }
  const ids = p.plan.fragments.map((f) => f.id);
  const r = reintentarAfectados(s, [ids[1]]);
  assert.deepEqual(r.retry, [ids[1]]);
  assert.deepEqual(r.toReview, [ids[2]], "solo el que usó a ids[1] de referencia pasa a revisar");
  const res = resumenProgreso(r.state);
  assert.equal(res.total, ids.length);
  assert.equal(res.completados, 1);
  assert.equal(res.aRevisar, 1);
  assert.equal(res.pendientes, ids.length - 2);
  assert.equal(r.state.fragments[0].checkpoint.state, "completado");
});

test("progreso persistible: ida y vuelta y rechazo si cambia el plan", () => {
  const p = planificarLargo(entrada());
  let s = crearProgreso(p);
  const id = p.plan.fragments[0].id;
  s = startFragment(s, id);
  s = completeFragment(s, id, "hash-0", attemptOf(s, id));
  const json = serializarProgreso(s, p);
  const vuelta = parsearProgreso(json, p);
  assert.equal(vuelta.fragments[0].checkpoint.state, "completado");
  assert.equal(vuelta.fragments[0].checkpoint.outputHash, "hash-0");
  const otro = planificarLargo(entrada({ destinos: entrada().destinos.map((d) => (d.id === "gato-a" ? { ...d, referencias: ["otra.png"] } : d)) }));
  assert.throws(() => parsearProgreso(json, otro), /pertenece a otro plan/);
  assert.throws(() => parsearProgreso("no json", p), /no es JSON válido/);
  assert.throws(() => parsearProgreso(JSON.stringify({ version: 2 }), p), /formato no reconocido/);
});
