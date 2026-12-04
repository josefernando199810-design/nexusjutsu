// Pruebas de lib/lab/genjutsu/anatomia/transferencia.ts: compatibilidad, rechazo de mapeos implícitos y mapeo explícito.
import test from "node:test";
import assert from "node:assert/strict";
import { planearTransferenciaAnatomica, resolverTopologia, validarMapeoExplicito, type MapeoExplicito } from "../../lib/lab/genjutsu/anatomia/transferencia.ts";
import { aplicarTransferencia, planearTransferencia } from "../../lib/lab/genjutsu/esqueletos.ts";
import { mapeoDeFormulario } from "../../lib/lab/genjutsu/anatomia/formulario.ts";

const brazosAAlas: MapeoExplicito = {
  origen: { id: "coco17" }, destino: { id: "ave22" },
  pares: [
    { origen: "hombro_izq", destino: "ala_hombro_izq" }, { origen: "codo_izq", destino: "ala_codo_izq" }, { origen: "muneca_izq", destino: "ala_muneca_izq" },
    { origen: "hombro_der", destino: "ala_hombro_der" }, { origen: "codo_der", destino: "ala_codo_der" }, { origen: "muneca_der", destino: "ala_muneca_der" },
  ],
};

test("humano -> ave y humano -> serpiente SIN mapeo explícito se rechazan con mensaje claro", () => {
  for (const destino of [{ id: "ave22" }, { id: "serpiente", n: 10 }] as const) for (const id of ["coco17", "dwpose133"] as const) {
    const r = planearTransferenciaAnatomica({ id }, destino);
    assert.equal(r.ok, false, `${id}->${destino.id}`);
    if (!r.ok) { assert.match(r.errores.join(" "), /de forma implícita/); assert.match(r.errores.join(" "), /mapeo explícito/); }
  }
  // Y a la inversa (ave -> humano, cuadrúpedo -> ave) tampoco hay nada implícito.
  assert.equal(planearTransferenciaAnatomica({ id: "ave22" }, { id: "coco17" }).ok, false);
  assert.equal(planearTransferenciaAnatomica({ id: "ap10k17" }, { id: "ave22" }).ok, false);
  assert.equal(planearTransferenciaAnatomica({ id: "serpiente" }, { id: "ave22" }).ok, false);
});

test("compatibles sin mapeo: misma topología (exacta), serpiente M->N (remuestreada), DWPose->COCO, humano->cuadrúpedo, destino «otro» (flujo)", () => {
  const ave = planearTransferenciaAnatomica({ id: "ave22" }, { id: "ave22" });
  assert.ok(ave.ok && ave.plan.modo === "exacta" && ave.plan.pares.length === 22);
  const s = planearTransferenciaAnatomica({ id: "serpiente", n: 8 }, { id: "serpiente", n: 20 });
  assert.ok(s.ok && s.plan.modo === "remuestreada");
  const s2 = planearTransferenciaAnatomica({ id: "serpiente", n: 8 }, { id: "serpiente", n: 8 });
  assert.ok(s2.ok && s2.plan.modo === "exacta");
  assert.ok(planearTransferenciaAnatomica({ id: "dwpose133" }, { id: "coco17" }).ok);
  const gato = planearTransferenciaAnatomica({ id: "coco17" }, { id: "ap10k17" });
  assert.ok(gato.ok && gato.plan.modo === "adaptada" && gato.plan.pares.length === 17);
  assert.equal(planearTransferenciaAnatomica({ id: "ap10k17" }, { id: "coco17" }).ok, false, "cuadrúpedo -> humano sigue sin mapa");
  for (const o of ["coco17", "ave22", "serpiente"] as const) { const f = planearTransferenciaAnatomica({ id: o }, { id: "otro" }); assert.ok(f.ok && f.plan.modo === "flujo" && f.plan.pares.length === 0, o); }
  assert.equal(planearTransferenciaAnatomica({ id: "nada" as never }, { id: "ave22" }).ok, false);
});

test("mapeo EXPLÍCITO válido (brazos -> alas): adaptado, huesos sin pareja libres o fijos, nada inventado", () => {
  const r = planearTransferenciaAnatomica({ id: "coco17" }, { id: "ave22" }, brazosAAlas);
  assert.ok(r.ok); if (!r.ok) return;
  assert.equal(r.plan.modo, "explicita"); assert.equal(r.plan.requiereReorientacion, true);
  assert.equal(r.plan.pares.length, 6);
  assert.equal(r.plan.libres.length, 22 - 6); assert.deepEqual(r.plan.fijos, []);
  assert.ok(r.plan.libres.includes("pico") && r.plan.libres.includes("cola_punta"));
  assert.ok(r.plan.descartados.includes("nariz") && !r.plan.descartados.includes("codo_izq"));
  assert.match(r.plan.avisos.join(" "), /humano → ave/); assert.match(r.plan.avisos.join(" "), /no está validada/);
  const fijo = validarMapeoExplicito({ ...brazosAAlas, sinPareja: "fijo" });
  assert.ok(fijo.ok && fijo.plan.fijos.length === 16 && fijo.plan.libres.length === 0);
  // Los puntos sin pareja NO aparecen en la pose transferida (no se inventan).
  const pose = { hombro_izq: { x: 1, y: 1, c: 0.9 }, codo_izq: { x: 2, y: 2, c: 0.9 }, muneca_izq: { x: 3, y: 3, c: 0.9 } };
  const t = aplicarTransferencia(r.plan, pose);
  assert.deepEqual(Object.keys(t).sort(), brazosAAlas.pares.map((p) => p.destino).sort());
  assert.equal(t.ala_codo_izq?.x, 2); assert.equal(t.ala_codo_der, null); assert.equal(t.pico, undefined);
});

test("mapeo explícito humano -> serpiente (cadena de N): válido y con N variable", () => {
  const m = (n: number): MapeoExplicito => ({ origen: { id: "coco17" }, destino: { id: "serpiente", n }, pares: [{ origen: "nariz", destino: "col_0" }, { origen: "hombro_izq", destino: "col_1" }, { origen: "cadera_izq", destino: `col_${n - 1}` }] });
  for (const n of [4, 12, 40]) { const r = validarMapeoExplicito(m(n)); assert.ok(r.ok, `n=${n}`); }
  // col_0–col_1 cubre un hueso completo; sin él sería inválido.
  const suelto = validarMapeoExplicito({ origen: { id: "coco17" }, destino: { id: "serpiente", n: 12 }, pares: [{ origen: "nariz", destino: "col_0" }, { origen: "cadera_izq", destino: "col_5" }] });
  assert.equal(suelto.ok, false); if (!suelto.ok) assert.match(suelto.errores.join(" "), /ningún hueso completo/);
  // col_11 no existe con n=8.
  const fuera = validarMapeoExplicito({ origen: { id: "coco17" }, destino: { id: "serpiente", n: 8 }, pares: [{ origen: "nariz", destino: "col_11" }] });
  assert.equal(fuera.ok, false); if (!fuera.ok) assert.match(fuera.errores.join(" "), /no existe/);
});

test("mapeo explícito INVÁLIDO: vacío, puntos inexistentes, duplicados, extremos desconocidos, destino sin puntos, política mala", () => {
  const err = (m: unknown) => { const r = validarMapeoExplicito(m as MapeoExplicito); assert.equal(r.ok, false, JSON.stringify(m)); return r.ok ? "" : r.errores.join(" | "); };
  assert.match(err({ ...brazosAAlas, pares: [] }), /vacío/);
  assert.match(err({ ...brazosAAlas, pares: [{ origen: "ala_codo_izq", destino: "ala_codo_izq" }] }), /origen «ala_codo_izq» no existe/);
  assert.match(err({ ...brazosAAlas, pares: [{ origen: "codo_izq", destino: "codo_izq" }] }), /destino «codo_izq» no existe/);
  assert.match(err({ ...brazosAAlas, pares: [...brazosAAlas.pares, { origen: "nariz", destino: "ala_codo_izq" }] }), /más de una pareja/);
  assert.match(err({ ...brazosAAlas, pares: [...brazosAAlas.pares, { origen: "codo_izq", destino: "pico" }] }), /alimenta a más de un destino/);
  assert.match(err({ ...brazosAAlas, destino: { id: "dragon" } }), /Topología desconocida/);
  assert.match(err({ ...brazosAAlas, origen: undefined }), /Topología desconocida/);
  assert.match(err({ ...brazosAAlas, destino: { id: "otro" } }), /no tiene puntos/);
  assert.match(err({ ...brazosAAlas, sinPareja: "inventar" }), /libre.*fijo/);
  assert.match(err({ ...brazosAAlas, pares: "x" }), /no son una lista/);
  assert.match(err({ ...brazosAAlas, pares: [null] }), /no es válida/);
  assert.match(err({ ...brazosAAlas, destino: { id: "serpiente", n: 1000 } }), /admite de 3 a 64/);
  assert.match(err(null), /no es válido/);
});

test("mapeo explícito: avisa de cruces izquierda/derecha y exige que corresponda a las topologías del plan", () => {
  const cruzado = validarMapeoExplicito({ ...brazosAAlas, pares: [{ origen: "hombro_izq", destino: "ala_hombro_der" }, { origen: "codo_izq", destino: "ala_codo_der" }] });
  assert.ok(cruzado.ok && /cruza izquierda y derecha/.test(cruzado.plan.avisos.join(" ")));
  const r = planearTransferenciaAnatomica({ id: "coco17" }, { id: "serpiente", n: 10 }, brazosAAlas);
  assert.equal(r.ok, false); if (!r.ok) assert.match(r.errores.join(" "), /no corresponde/);
  const r2 = planearTransferenciaAnatomica({ id: "dwpose133" }, { id: "ave22" }, brazosAAlas);
  assert.equal(r2.ok, false, "el mapeo es de COCO-17: no se reutiliza en silencio con otra topología");
});

test("esqueletos.planearTransferencia: ave/serpentiforme/otro -> «flujo» sin esqueleto; forzar el esqueleto humano sigue prohibido", () => {
  for (const a of ["ave", "serpentiforme", "otro"] as const) { const r = planearTransferencia("dwpose133", a); assert.ok(r.ok && r.plan.modo === "flujo" && r.plan.destino === "sin_esqueleto"); }
  assert.equal(planearTransferencia("coco17", "ave", "coco17").ok, false);
  assert.equal(planearTransferencia("dwpose133", "serpentiforme", "dwpose133").ok, false);
  assert.ok(resolverTopologia({ id: "coco17" }).ok);
});

test("regresión humanoide/cuadrúpedo: planes de siempre", () => {
  const h = planearTransferencia("dwpose133", "humanoide"); assert.ok(h.ok && h.plan.modo === "exacta" && h.plan.pares.length === 133);
  const c = planearTransferencia("coco17", "cuadrupedo"); assert.ok(c.ok && c.plan.modo === "adaptada" && c.plan.pares.length === 17 && c.plan.requiereReorientacion);
});

test("formulario: mapeoDeFormulario valida en servidor (N, política, mapeos malos) y sin tabla = sin mapeo", () => {
  const f = (o: Record<string, string>) => new URLSearchParams(o);
  assert.deepEqual(mapeoDeFormulario("id1", "humanoide", f({ map_id1_pico: "nariz" })), { ok: true, mapeo: undefined });
  assert.deepEqual(mapeoDeFormulario("id1", "otro", f({})), { ok: true, mapeo: undefined });
  assert.deepEqual(mapeoDeFormulario("id1", "ave", f({})), { ok: true, mapeo: undefined });
  const ok = mapeoDeFormulario("id1", "ave", f({ map_id1_ala_hombro_izq: "hombro_izq", map_id1_ala_codo_izq: "codo_izq", sp_id1: "fijo" }));
  assert.ok(ok.ok && ok.mapeo!.pares.length === 2 && ok.mapeo!.sinPareja === "fijo");
  assert.equal(mapeoDeFormulario("id1", "ave", f({ map_id1_pico: "nariz" })).ok, false, "punto suelto sin hueso completo");
  assert.equal(mapeoDeFormulario("id1", "ave", f({ map_id1_pico: "no_existe", map_id1_cabeza: "nariz" })).ok, false);
  assert.equal(mapeoDeFormulario("id1", "ave", f({ sp_id1: "inventar" })).ok, false);
  for (const n of ["2", "65", "x", "3.5"]) assert.equal(mapeoDeFormulario("id1", "serpentiforme", f({ n_id1: n })).ok, false, n);
  const s = mapeoDeFormulario("id1", "serpentiforme", f({ n_id1: "6", map_id1_col_0: "nariz", map_id1_col_1: "hombro_izq", map_id1_col_9: "cadera_izq" }));
  assert.ok(s.ok && s.mapeo!.n === 6 && s.mapeo!.pares.length === 2, "col_9 queda fuera de una cadena de 6: ignorada");
});
