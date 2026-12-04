// Pruebas SIMULADAS del historial de motores (datos sintéticos, sin ejecuciones reales).
import test from "node:test";
import assert from "node:assert/strict";
import {
  deserializarHistorial, historialVacio, lectorDesde, puntuarEstabilidad, registrarResultado, resumir, serializarHistorial,
} from "../../lib/lab/motores/historial.ts";

const r = (o: Partial<Parameters<typeof registrarResultado>[1]> = {}) => ({
  motorId: "lightx2v", modelo: "wan2.2-i2v-a14b", operacion: "imagen-a-video", ok: true, duracionMs: 1000, ...o,
});

test("registra éxitos, fallos, OOM, duración y picos máximos sin mutar el original", () => {
  const h0 = historialVacio();
  let h = registrarResultado(h0, r({ picoVramMB: 9000, picoRamMB: 20000 }));
  h = registrarResultado(h, r({ ok: false, duracionMs: 3000 }));
  h = registrarResultado(h, r({ oom: true, picoVramMB: 11000 }));
  assert.equal(h0.entradas.length, 0);
  const s = resumir(h, "lightx2v", "wan2.2-i2v-a14b", "imagen-a-video");
  assert.deepEqual([s.ejecuciones, s.exitos, s.fallos, s.oom, s.oomRecientes], [3, 1, 2, 1, 1]);
  assert.equal(s.picoVramMB, 11000);
  assert.equal(s.picoRamMB, 20000);
  assert.equal(s.duracionMediaMs, 1667);
});

test("claves separadas por motor, modelo y operación; sin datos = neutral", () => {
  const h = registrarResultado(historialVacio(), r());
  assert.equal(resumir(h, "comfyui", "wan2.2-i2v-a14b", "imagen-a-video").ejecuciones, 0);
  assert.equal(resumir(h, "lightx2v", "otro", "imagen-a-video").ejecuciones, 0);
  assert.equal(puntuarEstabilidad(resumir(h, "x", "y", "z")), 0.5);
});

test("la estabilidad premia éxitos y penaliza OOM recientes", () => {
  let bueno = historialVacio();
  let oom = historialVacio();
  for (let i = 0; i < 5; i++) {
    bueno = registrarResultado(bueno, r());
    oom = registrarResultado(oom, r({ oom: i >= 3 }));
  }
  const pb = puntuarEstabilidad(resumir(bueno, "lightx2v", "wan2.2-i2v-a14b", "imagen-a-video"));
  const po = puntuarEstabilidad(resumir(oom, "lightx2v", "wan2.2-i2v-a14b", "imagen-a-video"));
  assert.ok(pb > 0.5 && po < pb);
  assert.equal(typeof lectorDesde(bueno), "function");
});

test("serialización ida y vuelta y rechazo de contenido inválido", () => {
  const h = registrarResultado(registrarResultado(historialVacio(), r()), r({ motorId: "rife", ok: false }));
  const d = deserializarHistorial(serializarHistorial(h));
  assert.ok(d.ok);
  if (d.ok) assert.deepEqual(d.historial, h);
  for (const malo of ["no json", "{\"version\":2,\"entradas\":[]}", JSON.stringify({ version: 1, entradas: [{ motorId: "a" }] })]) {
    const x = deserializarHistorial(malo);
    assert.equal(x.ok, false);
    if (!x.ok) assert.match(x.error, /historial/i);
  }
  assert.throws(() => registrarResultado(historialVacio(), r({ duracionMs: -1 })), /duración/);
});
