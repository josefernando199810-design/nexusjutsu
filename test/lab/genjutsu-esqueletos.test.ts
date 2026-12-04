// Pruebas SIMULADAS de lib/lab/genjutsu/esqueletos.ts (puro; sin modelos de pose).
import test from "node:test";
import assert from "node:assert/strict";
import { MAPA_HUMANO_A_CUADRUPEDO, PUNTOS_AP10K17, PUNTOS_COCO17, PUNTOS_DWPOSE133, TOPOLOGIAS, aplicarTransferencia, planearTransferencia } from "../../lib/lab/genjutsu/esqueletos.ts";
import type { Pose } from "../../lib/lab/genjutsu/esqueletos.ts";

test("topologías: 17, 133 y 17 puntos, huesos coherentes y sin duplicados", () => {
  assert.equal(PUNTOS_COCO17.length, 17);
  assert.equal(PUNTOS_DWPOSE133.length, 133);
  assert.equal(PUNTOS_AP10K17.length, 17);
  for (const t of Object.values(TOPOLOGIAS)) {
    assert.equal(new Set(t.puntos).size, t.puntos.length, t.id);
    for (const [a, b] of t.huesos) { assert.ok(t.puntos.includes(a), `${t.id}:${a}`); assert.ok(t.puntos.includes(b), `${t.id}:${b}`); }
  }
});

test("exacta: misma topología es copia directa; DWPose-133 -> COCO-17 usa el cuerpo", () => {
  const r = planearTransferencia("coco17", "humanoide");
  assert.ok(r.ok);
  if (r.ok) { assert.equal(r.plan.modo, "exacta"); assert.equal(r.plan.pares.length, 17); assert.equal(r.plan.requiereReorientacion, false); assert.deepEqual(r.plan.inferidos, []); }
  const d = planearTransferencia("dwpose133", "humanoide", "coco17");
  assert.ok(d.ok);
  if (d.ok) { assert.equal(d.plan.modo, "exacta"); assert.equal(d.plan.descartados.length, 116); }
  const c = planearTransferencia("ap10k17", "cuadrupedo");
  assert.ok(c.ok && c.plan.modo === "exacta");
});

test("adaptada humano -> cuadrúpedo: mapa documentado, puntos inferidos marcados", () => {
  const r = planearTransferencia("dwpose133", "cuadrupedo");
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.plan.modo, "adaptada");
  assert.equal(r.plan.destino, "ap10k17");
  assert.equal(r.plan.requiereReorientacion, true);
  assert.deepEqual(r.plan.inferidos, ["raiz_cola"]);
  // Cubre exactamente los 17 puntos del cuadrúpedo, una vez cada uno.
  assert.deepEqual([...r.plan.pares.map((p) => p.destino)].sort(), [...PUNTOS_AP10K17].sort());
  const por = Object.fromEntries(r.plan.pares.map((p) => [p.destino, p]));
  assert.deepEqual(por.cadera_izq.fuentes, ["cadera_izq"]);
  assert.deepEqual(por.pata_tras_izq.fuentes, ["tobillo_izq"]);
  assert.deepEqual(por.hombro_der.fuentes, ["hombro_der"]);
  assert.deepEqual(por.pata_del_der.fuentes, ["muneca_der"]);
  assert.equal(por.cuello.calidad, "derivado");
  assert.equal(por.raiz_cola.calidad, "inferido");
  assert.match(r.plan.avisos.join(" "), /no es exacta/);
  // Las fuentes existen en el esqueleto humano.
  for (const p of MAPA_HUMANO_A_CUADRUPEDO) for (const f of p.fuentes) assert.ok(PUNTOS_COCO17.includes(f), f);
});

test("prohibido forzar el esqueleto humano sobre un cuadrúpedo", () => {
  const r = planearTransferencia("coco17", "cuadrupedo", "coco17");
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.error, /No se puede forzar el esqueleto humano/);
  const d = planearTransferencia("dwpose133", "ave", "dwpose133");
  assert.equal(d.ok, false);
});

test("sin mapa adaptado: cuadrúpedo -> humano da error; ave, serpentiforme y otro ya NO son error: plan «flujo» sin esqueleto (ajustado por soporte anatómico)", () => {
  // Antes ave/serpentiforme/otro daban error explícito. Ahora hay soporte (lib/lab/genjutsu/anatomia/): el plan por defecto
  // es el método sin esqueleto (máscaras + flujo); el esqueleto humano sigue sin aplicarse nunca.
  for (const a of ["ave", "serpentiforme", "otro"] as const) {
    const r = planearTransferencia("dwpose133", a);
    assert.equal(r.ok, true, a);
    if (r.ok) {
      assert.equal(r.plan.modo, "flujo"); assert.equal(r.plan.destino, "sin_esqueleto"); assert.deepEqual(r.plan.pares, []);
      assert.match(r.plan.avisos.join(" "), new RegExp(`"${a}".*no se aplica el esqueleto humano`));
    }
  }
  const inverso = planearTransferencia("ap10k17", "humanoide");
  assert.equal(inverso.ok, false);
  if (!inverso.ok) assert.match(inverso.error, /No hay mapa de transferencia/);
  assert.equal(planearTransferencia("coco17", "humanoide", "dwpose133").ok, false); // inventaría manos y cara
});

test("aplicarTransferencia: directos, derivado, inferido con menor confianza y huecos", () => {
  const r = planearTransferencia("coco17", "cuadrupedo");
  assert.ok(r.ok);
  if (!r.ok) return;
  const pose: Pose = Object.fromEntries(PUNTOS_COCO17.map((n, i) => [n, { x: i * 10, y: i, c: 0.9 }]));
  pose.tobillo_izq = { x: 5, y: 5, c: 0.05 }; // confianza baja
  pose.cadera_izq = null;
  const out = aplicarTransferencia(r.plan, pose);
  assert.equal(out.pata_tras_izq, null);
  assert.equal(out.cadera_izq, null);
  assert.equal(out.nariz?.calidad, "directo");
  const h5 = pose.hombro_izq!, h6 = pose.hombro_der!;
  assert.equal(out.cuello?.x, (h5.x + h6.x) / 2);
  assert.equal(out.cuello?.calidad, "derivado");
  assert.equal(out.raiz_cola?.calidad, "inferido");
  assert.equal(out.raiz_cola?.c, 0.45); // 0.9 * 0.5 (solo la cadera derecha tiene dato)
});
