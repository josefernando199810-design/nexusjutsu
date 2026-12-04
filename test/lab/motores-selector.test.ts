// Pruebas SIMULADAS del selector de motores (motores y contextos sintéticos, sin hardware real).
import test from "node:test";
import assert from "node:assert/strict";
import type { DeclaracionMotor } from "../../lib/lab/motores/declaracion.ts";
import { catalogoDeSerie } from "../../lib/lab/motores/catalogo.ts";
import { elegirMotor } from "../../lib/lab/motores/selector.ts";
import type { ContextoSeleccion } from "../../lib/lab/motores/selector.ts";
import { historialVacio, lectorDesde, registrarResultado } from "../../lib/lab/motores/historial.ts";

function mk(id: string, o: Partial<DeclaracionMotor> = {}, vram = 8000): DeclaracionMotor {
  return {
    id, nombre: id, tipo: "generacion", aliado: true, pesado: true, modelos: [], formatos: ["fp8"],
    operaciones: ["imagen-a-video"],
    dependencias: [],
    requisitos: [{ operacion: "imagen-a-video", formato: "fp8", vramMinMB: vram, ramMinMB: 8000, estimado: true }],
    arquitecturasCuda: [], sistemas: ["linux", "windows"], optimizaciones: [], lora: { soporta: false, familias: [] },
    cancelacion: true, reanudacion: "paso", calidadEsperada: 90, velocidadRelativa: 5,
    disponibilidad: { sonda: "simulada" }, validacion: "Probado mediante simulación", ...o,
  };
}

const ctx = (o: Partial<ContextoSeleccion> = {}, ids: string[] = []): ContextoSeleccion => ({
  vramLibreMB: 24000, ramLibreMB: 64000, sistema: "linux", arquitecturaCuda: 89,
  disponibles: Object.fromEntries(ids.map((i) => [i, true])), ...o,
});

test("nunca elige solo por velocidad: gana el más estable aunque sea más lento", () => {
  const rapido = mk("rapido", { velocidadRelativa: 10 });
  const lento = mk("lento", { velocidadRelativa: 2 });
  let h = historialVacio();
  for (let i = 0; i < 4; i++) {
    h = registrarResultado(h, { motorId: "lento", modelo: "", operacion: "imagen-a-video", ok: true, duracionMs: 9000 });
    h = registrarResultado(h, { motorId: "rapido", modelo: "", operacion: "imagen-a-video", ok: i === 0, oom: i > 1, duracionMs: 1000 });
  }
  const r = elegirMotor({ operacion: "imagen-a-video" }, [rapido, lento], ctx({ historial: lectorDesde(h) }, ["rapido", "lento"]));
  assert.equal(r.estado, "elegido");
  assert.equal(r.motorId, "lento");
  assert.ok(r.explicacion.some((l) => /velocidad solo desempata/.test(l)));
});

test("a igualdad de estabilidad, validación y calidad, la velocidad desempata al final", () => {
  const a = mk("a", { velocidadRelativa: 3 });
  const b = mk("b", { velocidadRelativa: 9 });
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [a, b], ctx({}, ["a", "b"])).motorId, "b");
  const c = mk("c", { velocidadRelativa: 9, validacion: "Pendiente de GPU" });
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [a, c], ctx({}, ["a", "c"])).motorId, "a");
});

test("un motor experimental no desplaza a uno validado, salvo petición explícita", () => {
  const val = mk("validado", { velocidadRelativa: 2, calidadEsperada: 80 });
  const exp = mk("exp", { validacion: "Experimental", velocidadRelativa: 10, calidadEsperada: 99 });
  const c = ctx({}, ["validado", "exp"]);
  const normal = elegirMotor({ operacion: "imagen-a-video" }, [exp, val], c);
  assert.equal(normal.motorId, "validado");
  assert.ok(normal.explicacion.some((l) => /experimental/.test(l)));
  assert.equal(elegirMotor({ operacion: "imagen-a-video", motorForzado: "exp" }, [exp, val], c).motorId, "exp");
  // Con permiso explícito entra al ranking, pero la validación pesa más que su calidad/velocidad.
  assert.equal(elegirMotor({ operacion: "imagen-a-video", permitirExperimental: true }, [exp, val], c).motorId, "validado");
});

test("solo un experimental existe: no se usa sin petición y se explica", () => {
  const r = elegirMotor({ operacion: "imagen-a-video" }, [mk("exp", { validacion: "Experimental" })], ctx({}, ["exp"]));
  assert.equal(r.estado, "no-disponible");
  assert.match(r.remedio, /expresamente/);
});

test("recursos insuficientes ahora pero suficientes en total: esperar", () => {
  const r = elegirMotor({ operacion: "imagen-a-video" }, [mk("a", {}, 16000)], ctx({ vramLibreMB: 4000, vramTotalMB: 24000 }, ["a"]));
  assert.equal(r.estado, "esperar");
  assert.equal(r.motorId, undefined);
  assert.match(r.motivo, /memoria/);
  assert.match(r.remedio, /Espere|cierre/);
});

test("no cabe ni vaciado: no-disponible con remedio en español", () => {
  const r = elegirMotor({ operacion: "imagen-a-video" }, [mk("a", {}, 48000)], ctx({ vramTotalMB: 24000 }, ["a"]));
  assert.equal(r.estado, "no-disponible");
  assert.match(r.motivo, /48000 MB/);
  assert.match(r.remedio, /cuantizada|memoria/);
});

test("motor no disponible en ejecución, SO y GPU incompatibles", () => {
  const a = mk("a");
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [a], ctx({ disponibles: { a: false } })).estado, "no-disponible");
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [a], ctx({ sistema: "macos" }, ["a"])).estado, "no-disponible");
  const g = mk("g", { arquitecturasCuda: [89] });
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [g], ctx({ arquitecturaCuda: 75 }, ["g"])).estado, "no-disponible");
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [g], ctx({ arquitecturaCuda: null }, ["g"])).estado, "no-disponible");
  assert.equal(elegirMotor({ operacion: "imagen-a-video" }, [g], ctx({ arquitecturaCuda: 120 }, ["g"])).estado, "elegido");
});

test("no baja la calidad en silencio: propuesta que requiere confirmación", () => {
  const m = mk("m", { calidadEsperada: 90, requisitos: [
    { operacion: "imagen-a-video", formato: "bf16", vramMinMB: 40000, ramMinMB: 8000, estimado: true },
    { operacion: "imagen-a-video", formato: "fp8", vramMinMB: 12000, ramMinMB: 8000, estimado: true },
  ], formatos: ["bf16", "fp8"] });
  const c = ctx({}, ["m"]);
  const r = elegirMotor({ operacion: "imagen-a-video", calidadSolicitada: 90 }, [m], c);
  assert.equal(r.estado, "propuesta-confirmacion");
  assert.equal(r.requiereConfirmacion, true);
  assert.equal(r.formato, "fp8");
  assert.ok((r.calidadEfectiva ?? 100) < 90);
  assert.match(r.motivo, /por debajo de la solicitada/);
  const ok = elegirMotor({ operacion: "imagen-a-video", calidadSolicitada: 90, aceptaMenorCalidad: true }, [m], c);
  assert.equal(ok.estado, "elegido");
  assert.equal(ok.requiereConfirmacion, false);
});

test("cuando cabe el mejor formato, se usa sin penalización", () => {
  const m = catalogoDeSerie().find((x) => x.id === "comfyui")!;
  const r = elegirMotor({ operacion: "texto-a-imagen", modelo: "sdxl", calidadSolicitada: 85 }, [m], ctx({ vramLibreMB: 24000 }, ["comfyui"]));
  assert.equal(r.estado, "elegido");
  assert.equal(r.formato, "bf16");
});

test("filtra por modelo, LoRA y formatos disponibles/permitidos", () => {
  const cat = catalogoDeSerie();
  const c = ctx({}, cat.map((m) => m.id));
  const r1 = elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", lora: { familia: "wan" } }, cat, c);
  assert.equal(r1.estado, "elegido");
  assert.ok(["comfyui", "lightx2v"].includes(r1.motorId!));
  const r2 = elegirMotor({ operacion: "imagen-a-video", modelo: "sdxl" }, cat.filter((m) => m.id === "lightx2v"), c);
  assert.equal(r2.estado, "no-disponible");
  const r3 = elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", lora: { familia: "sdxl" } }, cat.filter((m) => m.id === "lightx2v"), c);
  assert.equal(r3.estado, "no-disponible");
  const l = cat.filter((m) => m.id === "lightx2v");
  const r4 = elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", formatosPermitidos: ["int8"] }, l, c);
  assert.equal(r4.formato, "int8");
  const r5 = elegirMotor({ operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b" }, l, ctx({ formatosEnDisco: ["fp8"] }, ["lightx2v"]));
  assert.equal(r5.formato, "fp8");
  // nvfp4 exige sm_120: no se elige en sm_89 aunque se permita.
  const r6 = elegirMotor({ operacion: "imagen-a-video", formatosPermitidos: ["nvfp4"] }, l, c);
  assert.equal(r6.estado, "no-disponible");
});

test("el pico de VRAM medido en el historial prevalece sobre la estimación", () => {
  const a = mk("a", {}, 8000);
  const h = registrarResultado(historialVacio(), { motorId: "a", modelo: "", operacion: "imagen-a-video", ok: true, duracionMs: 1, picoVramMB: 30000 });
  const r = elegirMotor({ operacion: "imagen-a-video" }, [a], ctx({ historial: lectorDesde(h), vramTotalMB: 24000 }, ["a"]));
  assert.equal(r.estado, "no-disponible");
});

test("determinismo: mismo resultado sea cual sea el orden de entrada", () => {
  const cat = catalogoDeSerie();
  const c = ctx({}, cat.map((m) => m.id));
  const t = { operacion: "imagen-a-video" as const, modelo: "wan2.2-i2v-a14b" };
  const a = elegirMotor(t, cat, c);
  const b = elegirMotor(t, [...cat].reverse(), c);
  assert.deepEqual(a, b);
  assert.deepEqual(a, elegirMotor(t, cat, c));
});

test("la explicación es paso a paso y en español", () => {
  const r = elegirMotor({ operacion: "unir" }, catalogoDeSerie(), ctx({}, ["ffmpeg"]));
  assert.equal(r.motorId, "ffmpeg");
  assert.match(r.explicacion[0], /^Paso 1/);
  assert.ok(r.explicacion.some((l) => /Descartado/.test(l)));
});
