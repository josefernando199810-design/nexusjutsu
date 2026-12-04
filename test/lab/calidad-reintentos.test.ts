// Pruebas SIMULADAS de la política de reintentos (pura).
import test from "node:test";
import assert from "node:assert/strict";
import { decidirReintento, mejorIntento, semillaDeIntento, estrategiaDeIntento, ESTRATEGIAS } from "../../lib/lab/calidad/reintentos.ts";
import type { Intento } from "../../lib/lab/calidad/reintentos.ts";
import { UMBRALES_INICIALES } from "../../lib/lab/calidad/evaluar.ts";
import type { Defecto, InformeCalidad } from "../../lib/lab/calidad/evaluar.ts";

function informe(defectos: Defecto[]): InformeCalidad {
  const puntuacion = Math.max(0, 100 - defectos.reduce((s, d) => s + UMBRALES_INICIALES.penalizacion[d.severidad], 0));
  return { fragmentoId: "f", defectos, noEvaluados: [], puntuacion, aprobadoAutomatico: defectos.length === 0, medidasNoDisponibles: [], resumen: [], umbrales: UMBRALES_INICIALES };
}
const negro = (a: number, b: number): Defecto => ({ tipo: "negro", severidad: "grave", desde: a, hasta: b, detalle: "x" });
const cong = (a: number, b: number): Defecto => ({ tipo: "congelado", severidad: "media", desde: a, hasta: b, detalle: "x" });
const intento = (numero: number, defectos: Defecto[], extra: Partial<Intento> = {}): Intento => ({ numero, semilla: numero, estrategia: "s", informe: informe(defectos), ...extra });

test("[simulado] sin defectos: aceptar, con aviso de lo no evaluado", () => {
  const d = decidirReintento([intento(1, [])]);
  assert.equal(d.accion, "aceptar");
  assert.equal(d.revisionHumana, false);
  assert.ok(d.explicacion.some((l) => l.includes("sin evaluar")));
});

test("[simulado] con defectos: reintentar solo los intervalos, semilla y estrategia nuevas, calidad intacta", () => {
  const d = decidirReintento([intento(1, [negro(1, 2), cong(1.9, 2.5), cong(8, 9)])]);
  assert.equal(d.accion, "reintentar");
  assert.equal(d.intervalos.length, 2);
  assert.deepEqual([d.intervalos[0].desde, d.intervalos[0].hasta], [0.75, 2.75]);
  assert.deepEqual(d.intervalos[0].tipos, ["negro", "congelado"]);
  assert.equal(d.intervalos[1].completo, false);
  assert.equal(d.siguiente?.numero, 2);
  assert.equal(d.siguiente?.mantenerCalidadPedida, true);
  assert.notEqual(d.siguiente?.semilla, 1);
  assert.equal(d.siguiente?.estrategia, ESTRATEGIAS[1]);
  assert.equal(d.conservar, 1);
});

test("[simulado] defecto no localizable: regenera el fragmento entero", () => {
  const d = decidirReintento([intento(1, [{ tipo: "danado", severidad: "grave", desde: null, hasta: null, detalle: "x" }])]);
  assert.equal(d.intervalos.length, 1);
  assert.equal(d.intervalos[0].completo, true);
});

test("[simulado] se conserva el mejor aunque el reintento sea peor y se corrige el mejor", () => {
  const hist = [intento(1, [cong(1, 2)]), intento(2, [negro(0, 1), negro(3, 4)])];
  assert.equal(mejorIntento(hist).numero, 1);
  const d = decidirReintento(hist);
  assert.equal(d.conservar, 1);
  assert.equal(d.accion, "reintentar");
  assert.equal(d.siguiente?.numero, 3);
  assert.deepEqual(d.intervalos.map((i) => i.tipos), [["congelado"]]);
  assert.ok(d.explicacion[0].includes("se conserva el mejor"));
});

test("[simulado] al agotar reintentos: revisión humana conservando el mejor", () => {
  const hist = [intento(1, [negro(1, 2)]), intento(2, [negro(1, 2), cong(5, 6)]), intento(3, [negro(1, 2), cong(5, 6), cong(7, 8)])];
  const d = decidirReintento(hist);
  assert.equal(d.accion, "revision-humana");
  assert.equal(d.revisionHumana, true);
  assert.equal(d.conservar, 1);
  assert.equal(d.siguiente, null);
  assert.equal(decidirReintento([intento(1, [negro(1, 2)])], { maxReintentos: 0, semillaBase: 1, margenSeg: 0 }).accion, "revision-humana");
});

test("[simulado] defecto no evaluable automáticamente: revisión humana sin reintentar", () => {
  const d = decidirReintento([intento(1, [], { defectosExternos: [{ tipo: "cara", desde: 1, hasta: 2, detalle: "cara deformada (revisión humana)" }] })]);
  assert.equal(d.accion, "revision-humana");
  assert.equal(d.siguiente, null);
  assert.ok(d.explicacion[0].includes("cara"));
});

test("[simulado] determinismo y semillas distintas por intento", () => {
  assert.equal(semillaDeIntento(7, 2), semillaDeIntento(7, 2));
  assert.notEqual(semillaDeIntento(7, 2), semillaDeIntento(7, 3));
  assert.equal(estrategiaDeIntento(1), ESTRATEGIAS[0]);
  const h = [intento(1, [negro(1, 2)])];
  assert.deepEqual(decidirReintento(h), decidirReintento(h));
  assert.throws(() => decidirReintento([]), /vacío/);
});
