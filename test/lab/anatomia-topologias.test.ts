// Pruebas de lib/lab/genjutsu/anatomia/topologias.ts y plan-etapas.ts. SIMULADO/puro: no hay detectores ni GPU.
import test from "node:test";
import assert from "node:assert/strict";
import { ANATOMIA_AVE, N_MAX_SERPIENTE, N_MIN_SERPIENTE, PUNTOS_AVE, cadenaDePose, cadenaSerpentiforme, comprobarDefinicion, definicionOtro, definicionPorAnatomia, giroMaxPorArticulacion, puntosParaLongitud, remuestrearCadena, validarGrafoPartes } from "../../lib/lab/genjutsu/anatomia/topologias.ts";
import { planDeEtapasPorAnatomia } from "../../lib/lab/genjutsu/anatomia/plan-etapas.ts";
import { ANATOMIAS } from "../../lib/lab/genjutsu/personajes.ts";

test("AVE: 22 puntos, árbol conexo sin huesos colgantes, simetrías izq/der y límites en articulaciones de dos huesos", () => {
  assert.equal(PUNTOS_AVE.length, 22);
  assert.deepEqual(comprobarDefinicion(ANATOMIA_AVE), []);
  assert.equal(ANATOMIA_AVE.huesos.length, 21, "un árbol de 22 nodos tiene 21 huesos");
  assert.equal(ANATOMIA_AVE.simetrias.length, 8);
  for (const [a, b] of ANATOMIA_AVE.simetrias) assert.equal(a.replace(/_izq$/, ""), b.replace(/_der$/, ""));
  // Cada punto lateral tiene pareja y los del eje no.
  const lat = new Set(ANATOMIA_AVE.simetrias.flat());
  for (const p of ANATOMIA_AVE.eje) assert.ok(!lat.has(p), p);
  assert.equal(lat.size + ANATOMIA_AVE.eje.length, 22);
  // Alas y patas por lado.
  for (const l of ["izq", "der"]) for (const b of ["ala_hombro", "ala_codo", "ala_muneca", "ala_punta", "cadera", "rodilla", "tobillo", "dedos"]) assert.ok(PUNTOS_AVE.includes(`${b}_${l}`));
  assert.ok(ANATOMIA_AVE.limites.length >= 9);
  assert.ok(ANATOMIA_AVE.controles.includes("pose"));
  assert.equal(ANATOMIA_AVE.detector.estado, "pendiente de modelo");
  assert.equal(ANATOMIA_AVE.detector.nombre, "detector de puntos de aves (por determinar)");
  assert.equal(ANATOMIA_AVE.detector.verificado, false);
});

test("SERPENTIFORME: cadena de N variable cabeza→cola, sin extremidades ni simetrías", () => {
  for (const n of [N_MIN_SERPIENTE, 5, 12, 33, N_MAX_SERPIENTE]) {
    const d = cadenaSerpentiforme(n);
    assert.equal(d.puntos.length, n); assert.equal(d.huesos.length, n - 1);
    assert.deepEqual(comprobarDefinicion(d), [], `n=${n}`);
    assert.equal(d.puntos[0], "col_0"); assert.equal(d.puntos[n - 1], `col_${n - 1}`);
    assert.deepEqual(d.simetrias, []);
    assert.equal(d.limites.length, n - 2);
  }
  assert.throws(() => cadenaSerpentiforme(2), RangeError);
  assert.throws(() => cadenaSerpentiforme(65), RangeError);
  assert.throws(() => cadenaSerpentiforme(7.5), RangeError);
  // Con más puntos, el giro permitido por articulación es menor o igual.
  assert.ok(giroMaxPorArticulacion(40) < giroMaxPorArticulacion(8));
  assert.equal(cadenaSerpentiforme().detector.estado, "pendiente de modelo");
});

test("N adaptable a la longitud del cuerpo (razón largo/ancho) y acotado", () => {
  assert.equal(puntosParaLongitud(2), 5);
  assert.ok(puntosParaLongitud(20) > puntosParaLongitud(8));
  assert.equal(puntosParaLongitud(1000), 48);
  assert.throws(() => puntosParaLongitud(0), RangeError);
  assert.throws(() => puntosParaLongitud(NaN), RangeError);
});

test("remuestrearCadena: pasa de M a N puntos por curva, conserva extremos, equidistante y sin inventar confianza", () => {
  const recta = Array.from({ length: 5 }, (_, i) => ({ x: i * 10, y: 0, c: 0.9 }));
  const r = remuestrearCadena(recta, 9);
  assert.equal(r.length, 9);
  assert.ok(Math.abs(r[0].x) < 1e-9 && Math.abs(r[8].x - 40) < 1e-6);
  for (let i = 1; i < 9; i++) assert.ok(Math.abs(r[i].x - r[i - 1].x - 5) < 0.2, `paso ${i}`);
  // Curva: los puntos se separan de la recta (no es una polilínea trivial) y la longitud de arco es uniforme.
  const curva = [{ x: 0, y: 0, c: 1 }, { x: 10, y: 10, c: 0.5 }, { x: 20, y: 0, c: 1 }, { x: 30, y: 10, c: 1 }];
  const q = remuestrearCadena(curva, 20);
  const pasos = q.slice(1).map((p, i) => Math.hypot(p.x - q[i].x, p.y - q[i].y));
  assert.ok(Math.max(...pasos) / Math.min(...pasos) < 1.25);
  assert.ok(q.some((p) => p.c === 0.5), "la confianza es la mínima de los vecinos");
  assert.deepEqual([q[0].x, q[0].y], [0, 0]);
  assert.ok(Math.abs(q[19].x - 30) < 1e-6 && Math.abs(q[19].y - 10) < 1e-6);
  // Mismo N: ida y vuelta casi idéntica en una recta; casos límite.
  assert.equal(remuestrearCadena(recta, 2).length, 2);
  assert.throws(() => remuestrearCadena([{ x: 0, y: 0, c: 1 }], 5), RangeError);
  assert.throws(() => remuestrearCadena(recta, 1), RangeError);
  assert.equal(remuestrearCadena([{ x: 1, y: 1, c: 1 }, { x: 1, y: 1, c: 1 }], 4).length, 4, "cadena de longitud cero no revienta");
});

test("cadenaDePose: un hueco o confianza baja corta la cadena (null), no se rellena", () => {
  const pose = Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`col_${i}`, { x: i, y: 0, c: 0.9 }]));
  assert.equal(cadenaDePose(pose, 4)!.length, 4);
  assert.equal(cadenaDePose({ ...pose, col_2: { x: 2, y: 0, c: 0.05 } }, 4), null);
  assert.equal(cadenaDePose({ ...pose, col_3: null }, 4), null);
});

test("OTRO: sin grafo = sin puntos, método máscaras + flujo; con grafo del usuario, validado", () => {
  const sin = definicionOtro();
  assert.equal(sin.metodo, "mascaras_flujo"); assert.deepEqual(sin.puntos, []);
  assert.ok(!sin.controles.includes("pose")); assert.ok(sin.controles.includes("flujo_optico") && sin.controles.includes("mascara"));
  const g = { partes: ["cuerpo", "tentaculo_izq", "tentaculo_der"], huesos: [["cuerpo", "tentaculo_izq"], ["cuerpo", "tentaculo_der"]] as Array<[string, string]> };
  assert.deepEqual(validarGrafoPartes(g), []);
  const d = definicionOtro(g);
  assert.deepEqual(comprobarDefinicion(d), []);
  assert.deepEqual(d.simetrias, [["tentaculo_izq", "tentaculo_der"]]);
  assert.equal(d.detector.estado, "pendiente de modelo");
  const malos: Array<[unknown, RegExp]> = [
    [{ partes: [], huesos: [] }, /ninguna parte/],
    [{ partes: ["a", "a"], huesos: [] }, /repetida/],
    [{ partes: ["a", "b"], huesos: [["a", "c"]] }, /no existe/],
    [{ partes: ["a", "b", "c"], huesos: [["a", "b"]] }, /colgando/],
    [{ partes: ["a", "b", "c", "d"], huesos: [["a", "b"], ["c", "d"]] }, /conexo/],
    [{ partes: ["a", "b"], huesos: [["a", "b"], ["b", "a"]] }, /repetido/],
    [{ partes: ["A b"], huesos: [] }, /Nombre de parte no válido/],
    [{ partes: ["a", "b"], huesos: [["a", "a"]] }, /consigo misma/],
    [{ partes: Array.from({ length: 65 }, (_, i) => `p${i}`), huesos: [] }, /Demasiadas/],
    [null, /partes/],
  ];
  for (const [g2, re] of malos) assert.match(validarGrafoPartes(g2 as never).join(" "), re);
  assert.throws(() => definicionOtro({ partes: ["a", "b"], huesos: [] }), /no válido/);
});

test("comprobarDefinicion detecta huesos colgantes, repetidos y límites mal puestos", () => {
  const mal = { ...ANATOMIA_AVE, puntos: [...ANATOMIA_AVE.puntos, "huerfano"], huesos: [...ANATOMIA_AVE.huesos, ["pico", "fantasma"] as [string, string]], limites: [{ punto: "pecho", minGrados: 10, maxGrados: 100, nota: "" }] };
  const e = comprobarDefinicion(mal).join(" ");
  assert.match(e, /huerfano cuelga/); assert.match(e, /inexistente/); assert.match(e, /dos huesos/);
});

test("plan de etapas por anatomía: ave, serpentiforme y otro ya NO son error; detector «pendiente de modelo»", () => {
  for (const a of ["ave", "serpentiforme"] as const) {
    const r = planDeEtapasPorAnatomia(a);
    assert.ok(r.ok, a); if (!r.ok) continue;
    assert.equal(r.plan.metodo, "mascaras_flujo"); assert.equal(r.plan.transferencia.modo, "flujo"); assert.equal(r.plan.transferencia.explicita, false);
    assert.equal(r.plan.detector.estado, "pendiente de modelo"); assert.equal(r.plan.detector.verificado, false);
    assert.match(r.plan.detector.nombre, /\(por determinar\)$/);
    assert.equal(r.plan.estado, "plan sin validación real");
    assert.deepEqual(r.plan.etapasAfectadas.map((e) => e.stageId), ["extraccion_pose", "mascaras", "movimiento"]);
    assert.match(r.plan.avisos.join(" "), /no se aplica el esqueleto humano/);
  }
  const ave = planDeEtapasPorAnatomia("ave"); assert.ok(ave.ok && ave.plan.detector.nombre === "detector de puntos de aves (por determinar)");
  const otro = planDeEtapasPorAnatomia("otro");
  assert.ok(otro.ok); if (otro.ok) { assert.equal(otro.plan.metodo, "mascaras_flujo"); assert.match(otro.plan.detector.nombre, /máscara.*flujo/); assert.ok(!otro.plan.controles.includes("pose")); }
  const serp = planDeEtapasPorAnatomia("serpentiforme", { n: 20 }); assert.ok(serp.ok);
  assert.equal(planDeEtapasPorAnatomia("serpentiforme", { n: 2 }).ok, false);
  // Todas las anatomías conocidas producen plan.
  for (const a of ANATOMIAS) assert.ok(planDeEtapasPorAnatomia(a).ok, a);
  assert.equal(planDeEtapasPorAnatomia("dragon" as never).ok, false);
  assert.equal(definicionPorAnatomia("humanoide"), undefined);
});

test("regresión: humanoide exacto y cuadrúpedo adaptado siguen igual en el plan por anatomía", () => {
  const h = planDeEtapasPorAnatomia("humanoide"); assert.ok(h.ok && h.plan.transferencia.modo === "exacta" && h.plan.metodo === "esqueleto");
  const c = planDeEtapasPorAnatomia("cuadrupedo"); assert.ok(c.ok && c.plan.transferencia.modo === "adaptada");
  if (c.ok) assert.match(c.plan.avisos.join(" "), /no es exacta/);
});
