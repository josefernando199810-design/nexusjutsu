// Pruebas SIMULADAS (sin hardware real) de declaración y catálogo de motores.
import test from "node:test";
import assert from "node:assert/strict";
import { NIVELES_VALIDACION, validarDeclaracion } from "../../lib/lab/motores/declaracion.ts";
import { catalogoDeSerie } from "../../lib/lab/motores/catalogo.ts";

test("el catálogo de serie es válido y declara los seis motores", () => {
  const cat = catalogoDeSerie();
  assert.deepEqual(cat.map((m) => m.id).sort(), ["comfyui", "ffmpeg", "film", "lightx2v", "rife", "seedvr2"]);
  for (const m of cat) assert.deepEqual(validarDeclaracion(m), { valida: true, errores: [] }, m.id);
});

test("los niveles de validación son exactamente las etiquetas pedidas", () => {
  assert.deepEqual([...NIVELES_VALIDACION], [
    "Implementado", "Integrado", "Probado automáticamente", "Probado mediante simulación",
    "Probado con hardware real", "Pendiente de Windows", "Pendiente de GPU", "Experimental", "No compatible",
  ]);
});

test("niveles honestos: nada de serie está 'Probado con hardware real'", () => {
  const cat = catalogoDeSerie();
  assert.ok(cat.every((m) => m.validacion !== "Probado con hardware real"));
  assert.equal(cat.find((m) => m.id === "ffmpeg")?.validacion, "Probado automáticamente");
  assert.equal(cat.find((m) => m.id === "lightx2v")?.validacion, "Pendiente de GPU");
  assert.ok(cat.every((m) => m.requisitos.every((r) => r.estimado)));
});

test("LightX2V declara formatos, optimizaciones y modelos esperados", () => {
  const l = catalogoDeSerie().find((m) => m.id === "lightx2v")!;
  assert.deepEqual(l.formatos, ["bf16", "fp8", "int8", "nvfp4"]);
  for (const o of ["offload-bloque", "teacache", "magcache", "sage-attn", "flash-attn", "lightvae", "lighttae", "pocos-pasos"]) {
    assert.ok(l.optimizaciones.includes(o as never), o);
  }
  for (const mo of ["wan2.1-t2v-14b", "wan2.2-i2v-a14b", "wan2.2-ti2v-5b", "qwen-image"]) assert.ok(l.modelos.includes(mo), mo);
  assert.ok(l.requisitos.some((r) => r.formato === "nvfp4" && r.arquitecturaMin === 120));
});

test("validarDeclaracion devuelve errores en español", () => {
  const malo = { ...catalogoDeSerie()[0], id: "MALO id", validacion: "Listo", calidadEsperada: 300, formatos: ["bf17"], lora: { soporta: true, familias: [] } };
  const r = validarDeclaracion(malo);
  assert.equal(r.valida, false);
  const t = r.errores.join("\n");
  assert.match(t, /id es obligatorio/);
  assert.match(t, /nivel de validación no válido/);
  assert.match(t, /calidad esperada/);
  assert.match(t, /'formatos' solo admite/);
  assert.match(t, /LoRA/);
  assert.equal(validarDeclaracion(null).valida, false);
});

test("un requisito de una operación o formato no declarados se rechaza", () => {
  const m = catalogoDeSerie().find((x) => x.id === "ffmpeg")!;
  m.requisitos.push({ operacion: "interpolar", vramMinMB: 0, ramMinMB: 1, estimado: true });
  m.requisitos.push({ operacion: "unir", formato: "bf16", vramMinMB: 0, ramMinMB: 1, estimado: true });
  const r = validarDeclaracion(m);
  assert.equal(r.valida, false);
  assert.ok(r.errores.some((e) => /no corresponde a una operación declarada/.test(e)));
  assert.ok(r.errores.some((e) => /no declara/.test(e)));
});
