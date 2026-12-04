// «Crear video»: 5 escenas por defecto, ampliable hasta 12, con validación en el servidor (13 se rechaza).
import test from "node:test";
import assert from "node:assert/strict";
import { validarCrear, MAX_ESCENAS } from "../../lib/lab/app/ejecutores/video.ts";
import { escenasDeForm, ESCENAS_MAX, ESCENAS_POR_DEFECTO } from "../../lib/lab/app/paginas/video.ts";

const base = { prompt: "mar", estilo: "Auto", calidad: 720, duracion: 12, fps: 24, memoria: "medio" };
const n = (k: number) => Array.from({ length: k }, (_, i) => `escena ${i + 1}`);

test("escenas: 0, 5, 12 se aceptan; 13 se rechaza con el número indicado", () => {
  assert.equal(MAX_ESCENAS, 12); assert.equal(ESCENAS_MAX, 12); assert.equal(ESCENAS_POR_DEFECTO, 5);
  for (const k of [0, 1, 5, 12]) assert.equal(validarCrear({ ...base, escenas: n(k) }).escenas.length, k);
  assert.throws(() => validarCrear({ ...base, escenas: n(13) }), /Máximo 12 escenas \(has indicado 13\)/);
});

test("escenas: las casillas en blanco no cuentan; 13 casillas rellenas sí se rechazan; texto largo se rechaza", () => {
  assert.equal(validarCrear({ ...base, escenas: [...n(5), "", "  ", ""] }).escenas.length, 5);
  assert.equal(validarCrear({ ...base, escenas: [...n(12), "", ""] }).escenas.length, 12);
  assert.throws(() => validarCrear({ ...base, escenas: [...n(12), "una más"] }), /Máximo 12/);
  assert.throws(() => validarCrear({ ...base, escenas: ["x".repeat(501)] }), /demasiado largo/);
});

test("escenas: el formulario envía una casilla «escena» por escena (y el antiguo «escenas» por líneas sigue valiendo)", () => {
  const f = new URLSearchParams();
  for (const e of n(7)) f.append("escena", e);
  assert.equal(escenasDeForm(f).length, 7);
  const viejo = new URLSearchParams({ escenas: "a\nb\nc" });
  assert.deepEqual(escenasDeForm(viejo), ["a", "b", "c"]);
  const mezcla = new URLSearchParams({ escenas: "z" }); mezcla.append("escena", "y");
  assert.deepEqual(escenasDeForm(mezcla), ["y", "z"]);
  const trece = new URLSearchParams(); for (const e of n(13)) trece.append("escena", e);
  assert.throws(() => validarCrear({ ...base, escenas: escenasDeForm(trece) }), /Máximo 12/);
});
