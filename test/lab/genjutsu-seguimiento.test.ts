// Pruebas SIMULADAS de lib/lab/genjutsu/seguimiento.ts: detecciones sintéticas (no hay detector ni SAM 2 aquí).
import test from "node:test";
import assert from "node:assert/strict";
import { asignacionHungara, aPersonajesOrigen, iou, seguir, similitudCoseno } from "../../lib/lab/genjutsu/seguimiento.ts";
import type { Deteccion, DeteccionesFotograma } from "../../lib/lab/genjutsu/seguimiento.ts";
import { validarAsignaciones } from "../../lib/lab/genjutsu/personajes.ts";

const caja = (x: number) => ({ x, y: 100, w: 100, h: 200 });
const EMB = { A: [1, 0.05, 0], B: [0.05, 1, 0], C: [0, 0.05, 1] };

/** Tres bailarinas A, B, C en x = 0, 300, 600 con una deriva lenta; `ocultas` indica fotogramas sin detección por bailarina. */
function escena(n: number, opts: { ocultas?: Record<string, [number, number]>; conEmbedding?: boolean; reaparece?: Record<string, number> } = {}): DeteccionesFotograma[] {
  const base: Record<string, number> = { A: 0, B: 300, C: 600 };
  const out: DeteccionesFotograma[] = [];
  for (let f = 0; f < n; f++) {
    const dets: Deteccion[] = [];
    for (const k of ["A", "B", "C"] as const) {
      const oc = opts.ocultas?.[k];
      if (oc && f >= oc[0] && f < oc[1]) continue;
      const salto = oc && f >= oc[1] ? (opts.reaparece?.[k] ?? 0) : 0;
      dets.push({ caja: caja(base[k] + f * 2 + salto), confianza: 0.9, embedding: opts.conEmbedding === false ? undefined : EMB[k] });
    }
    out.push({ fotograma: f, detecciones: dets });
  }
  return out;
}

test("IoU y coseno básicos", () => {
  assert.equal(iou(caja(0), caja(0)), 1);
  assert.equal(iou(caja(0), caja(500)), 0);
  assert.ok(Math.abs(iou(caja(0), caja(50)) - 1 / 3) < 1e-9);
  assert.equal(similitudCoseno([1, 0], [0, 1]), 0);
  assert.throws(() => similitudCoseno([1], [1, 2]), RangeError);
});

test("húngaro: óptimo global (donde el voraz falla), rectangular y puertas prohibidas", () => {
  // Voraz: fila 0 elige col 0 (1) y fila 1 queda con col 1 (100) = 101; óptimo: 2 + 2 = 4.
  assert.deepEqual(asignacionHungara([[1, 2], [2, 100]]), [1, 0]);
  assert.deepEqual(asignacionHungara([[5, 1, 9]]), [1]);
  assert.deepEqual(asignacionHungara([[3], [1], [2]]), [-1, 0, -1]);
  assert.deepEqual(asignacionHungara([[Infinity, 1], [Infinity, Infinity]]), [1, -1]);
  assert.deepEqual(asignacionHungara([]), []);
});

test("tres bailarinas sin oclusión: tres pistas estables con intervalos completos", () => {
  const r = seguir(escena(40));
  assert.equal(r.pistas.length, 3);
  assert.deepEqual(r.avisos, []);
  for (const p of r.pistas) { assert.deepEqual(p.visibles, [{ desde: 0, hasta: 40 }]); assert.deepEqual(p.ocluidos, []); }
  // La detección i de cada fotograma (A, B, C) va siempre a la misma pista.
  for (let i = 0; i < 3; i++) assert.equal(new Set(r.asignaciones.filter((a) => a.indice === i).map((a) => a.pistaId)).size, 1);
});

test("oclusión y reaparición: B se tapa 10 fotogramas y vuelve con la misma identidad", () => {
  const r = seguir(escena(40, { ocultas: { B: [10, 20] } }));
  assert.equal(r.pistas.length, 3, "no debe nacer una pista nueva");
  const b = r.pistas[1];
  assert.deepEqual(b.visibles, [{ desde: 0, hasta: 10 }, { desde: 20, hasta: 40 }]);
  assert.deepEqual(b.ocluidos, [{ desde: 10, hasta: 20 }]);
  assert.equal(r.avisos.length, 0);
  // Convertido a personajes de origen y validado con tres gatos: sin cambios de identidad.
  const origenes = aPersonajesOrigen(r.pistas);
  const destinos = origenes.map((o, i) => ({ id: `gato-${i}`, referencias: [`g${i}.png`], anatomia: "cuadrupedo" as const }));
  assert.equal(validarAsignaciones(origenes, destinos, origenes.map((o, i) => ({ origenId: o.id, destinoId: `gato-${i}` }))).ok, true);
});

test("reaparición lejos (IoU 0) se reconoce por apariencia sin intercambios", () => {
  const r = seguir(escena(40, { ocultas: { B: [10, 20] }, reaparece: { B: 150 } }));
  assert.equal(r.pistas.length, 3);
  assert.deepEqual(r.pistas[1].ocluidos, [{ desde: 10, hasta: 20 }]);
  assert.equal(r.pistas[0].visibles.length, 1);
  assert.equal(r.pistas[2].visibles.length, 1);
});

test("oclusión más larga que el máximo: pista perdida, aviso y pista nueva al volver", () => {
  const r = seguir(escena(60, { ocultas: { B: [10, 50] } }), { maxOclusion: 15 });
  assert.equal(r.pistas.length, 4);
  assert.equal(r.pistas[1].estado, "perdida");
  assert.deepEqual(r.pistas[1].ocluidos, [], "una pista perdida no cuenta su hueco como oclusión");
  assert.ok(r.avisos.some((a) => a.tipo === "pista_perdida" && a.pistas[0] === r.pistas[1].id));
});

test("oclusión al final del vídeo cuenta como oclusión si no se superó el máximo", () => {
  const r = seguir(escena(30, { ocultas: { C: [25, 30] } }));
  assert.deepEqual(r.pistas[2].ocluidos, [{ desde: 25, hasta: 30 }]);
  assert.equal(r.pistas[2].estado, "ocluida");
});

test("reaparición ambigua (dos pistas ocluidas idénticas): no se reasigna y se avisa", () => {
  const e = escena(20).map((f) => ({ ...f, detecciones: f.detecciones.slice(0, 2).map((d) => ({ ...d, embedding: [1, 0, 0] })) }));
  // A y B con la misma apariencia desaparecen en 10..19 y aparece una detección lejana con esa apariencia.
  const frames = e.map((f) => (f.fotograma >= 10 ? { ...f, detecciones: f.fotograma === 15 ? [{ caja: caja(900), confianza: 0.9, embedding: [1, 0, 0] }] : [] } : f));
  const r = seguir(frames);
  assert.ok(r.avisos.some((a) => a.tipo === "reaparicion_ambigua"), JSON.stringify(r.avisos));
  assert.equal(r.pistas.length, 3, "la detección dudosa se convierte en pista nueva en vez de adivinar");
});

test("cruce de dos personas sin apariencia: aviso de posible intercambio", () => {
  const frames: DeteccionesFotograma[] = [];
  for (let f = 0; f < 21; f++) {
    // Dos cajas que se acercan hasta coincidir en el fotograma 10 y se separan.
    const d = Math.abs(f - 10) * 3;
    frames.push({ fotograma: f, detecciones: [{ caja: caja(300 - d), confianza: 0.9 }, { caja: caja(300 + d), confianza: 0.9 }] });
  }
  const r = seguir(frames);
  assert.ok(r.avisos.some((a) => a.tipo === "posible_intercambio"), "debe avisar cuando no hay forma de distinguirlas");
});

test("cruce con apariencia distinta: la identidad no cambia y no hay avisos", () => {
  const frames: DeteccionesFotograma[] = [];
  for (let f = 0; f < 21; f++) {
    const d = Math.abs(f - 10) * 6;
    frames.push({ fotograma: f, detecciones: [{ caja: caja(300 - d - 10), confianza: 0.9, embedding: [1, 0, 0] }, { caja: caja(300 + d + 10), confianza: 0.9, embedding: [0, 1, 0] }] });
  }
  const r = seguir(frames);
  assert.equal(r.pistas.length, 2);
  assert.deepEqual(r.avisos, []);
  for (let i = 0; i < 2; i++) assert.equal(new Set(r.asignaciones.filter((a) => a.indice === i).map((a) => a.pistaId)).size, 1);
});

test("detecciones de baja confianza se ignoran; fotogramas desordenados se rechazan", () => {
  const r = seguir([{ fotograma: 0, detecciones: [{ caja: caja(0), confianza: 0.1 }, { caja: caja(400), confianza: 0.9 }] }]);
  assert.equal(r.pistas.length, 1);
  assert.throws(() => seguir([{ fotograma: 3, detecciones: [] }, { fotograma: 3, detecciones: [] }]), RangeError);
});
