// Pruebas SIMULADAS: los datos de ejecución son inventados para la prueba (no son mediciones reales).
import test from "node:test";
import assert from "node:assert/strict";
import { validarEjecucion, validarComparacion, claveConfig } from "../../lib/lab/benchmark/esquema.ts";
import type { EjecucionBench, ConfigBench } from "../../lib/lab/benchmark/esquema.ts";
import { agruparComparables, recomendar, recomendarTodo, mediana, calidadCombinada, MENSAJE_SIN_DATOS } from "../../lib/lab/benchmark/comparar.ts";

const CONFIG: ConfigBench = { motor: "m", modelo: "mod", formato: "fp8", offload: "ninguno", atencion: "sdpa", cache: "ninguna", destilado: false, pasos: 30, resolucion: { ancho: 832, alto: 480 }, duracionFragmentoSeg: 5, loras: [] };
function ej(id: string, o: Partial<Omit<EjecucionBench, "config">> & { config?: Partial<ConfigBench>; med?: Partial<EjecucionBench["mediciones"]> } = {}): EjecucionBench {
  return {
    id, origen: o.origen ?? "medido", fechaIso: "2026-12-04T10:00:00Z", tarea: { id: "t2v-5s", descripcion: "texto a vídeo 5 s" },
    config: { ...CONFIG, ...o.config },
    entorno: o.entorno ?? { huellaHardware: "gpu16-ram32", vramTotalGb: 16, ramTotalGb: 32, driver: "555", versiones: { torch: "2.6" } },
    mediciones: { tiempoTotalSeg: 300, tiempoPorPasoSeg: 10, picoRamGb: 20, picoVramGb: 14, temperaturaMaxC: 75, estabilidad: "exito", calidad: { auto: 90, humana: null }, compatibilidadLora: "no-probado", espacioTemporalGb: 3, ...o.med },
  };
}

test("[simulado] validación: exige origen y rechaza datos incoherentes", () => {
  assert.equal(validarEjecucion(ej("a")).ok, true);
  const sinOrigen = { ...ej("a") } as Record<string, unknown>; delete sinOrigen.origen;
  const v = validarEjecucion(sinOrigen);
  assert.equal(v.ok, false);
  assert.match(v.errores[0], /origen/);
  assert.equal(validarEjecucion({ ...ej("a"), origen: "estimado" }).ok, false);
  assert.equal(validarEjecucion(ej("a", { med: { calidad: { auto: 90, humana: 7 } } })).ok, false);
  assert.equal(validarEjecucion(ej("a", { med: { picoVramGb: -1 } })).ok, false);
  assert.equal(validarEjecucion(ej("a", { config: { formato: "fp4" as never } })).ok, false);
  assert.equal(validarEjecucion(null).ok, false);
});

test("[simulado] no se mezclan simuladas con medidas", () => {
  assert.equal(validarComparacion([ej("a"), ej("b")]).ok, true);
  const v = validarComparacion([ej("a"), ej("b", { origen: "simulado" })]);
  assert.equal(v.ok, false);
  assert.match(v.errores.join(" "), /mezclar/);
});

test("[simulado] agrupa por entorno, tarea y origen; mediana solo sobre éxitos", () => {
  const otro = { huellaHardware: "gpu24", vramTotalGb: 24, ramTotalGb: 64, driver: "555", versiones: { torch: "2.6" } };
  const lista = [
    ej("a", { med: { tiempoTotalSeg: 100 } }), ej("b", { med: { tiempoTotalSeg: 300 } }), ej("c", { med: { tiempoTotalSeg: 200 } }),
    ej("d", { med: { estabilidad: "oom", tiempoTotalSeg: 1 } }),
    ej("e", { entorno: otro }), ej("f", { origen: "simulado" }),
  ];
  const { grupos, descartadas } = agruparComparables(lista);
  assert.equal(descartadas.length, 0);
  assert.equal(grupos.length, 3);
  const g = grupos.find((x) => x.origen === "medido" && x.entorno.includes("gpu16"))!;
  assert.equal(g.configuraciones.length, 1);
  assert.equal(g.configuraciones[0].ejecuciones, 4);
  assert.equal(g.configuraciones[0].tasaExito, 0.75);
  assert.equal(g.configuraciones[0].mediana.tiempoTotalSeg, 200);
  const malo = { ...ej("x"), origen: undefined } as unknown as EjecucionBench;
  assert.equal(agruparComparables([malo]).descartadas[0].id, "x");
});

test("[simulado] medianas y calidad combinada", () => {
  assert.equal(mediana([1, 3, 2]), 2);
  assert.equal(mediana([1, 2, 3, 4]), 2.5);
  assert.equal(mediana([]), null);
  assert.equal(calidadCombinada(80, 5), 90);
  assert.equal(calidadCombinada(80, null), 80);
  assert.equal(calidadCombinada(null, 1), 0);
  assert.equal(calidadCombinada(null, null), null);
});

test("[simulado] recomienda la mejor calidad estable que cabe; el tiempo solo desempata al final", () => {
  const lista = [
    ej("a1", { config: { formato: "bf16" }, med: { picoVramGb: 15.5, calidad: { auto: 95, humana: null }, tiempoTotalSeg: 900 } }),
    ej("b1", { config: { formato: "fp8" }, med: { picoVramGb: 12, calidad: { auto: 92, humana: null }, tiempoTotalSeg: 500 } }),
    ej("c1", { config: { formato: "int8" }, med: { picoVramGb: 9, calidad: { auto: 92, humana: null }, tiempoTotalSeg: 400 } }),
    ej("d1", { config: { formato: "nvfp4" }, med: { picoVramGb: 6, calidad: { auto: 99, humana: null }, estabilidad: "oom" } }),
    ej("e1", { config: { formato: "gguf" }, med: { picoVramGb: 20, calidad: { auto: 99, humana: null } } }), // no cabe en 16
  ];
  const [r] = recomendarTodo(lista, { limites: { vramGb: 16, ramGb: 32 } });
  assert.equal(r.recomendacion.estado, "recomendada");
  assert.equal(r.recomendacion.mejor?.config.formato, "bf16"); // mayor calidad que cabe y es estable
  assert.deepEqual(r.recomendacion.ranking.map((c) => c.config.formato), ["bf16", "int8", "fp8"]); // empate de calidad: menos recursos antes que tiempo
  const [r2] = recomendarTodo(lista, { limites: { vramGb: 10, ramGb: 32 } });
  assert.equal(r2.recomendacion.mejor?.config.formato, "int8");
});

test("[simulado] sin datos medidos no inventa: devuelve el mensaje de falta de datos", () => {
  const { grupos } = agruparComparables([ej("s1", { origen: "simulado" })]);
  const r = recomendar(grupos[0], { limites: { vramGb: 16, ramGb: 32 } });
  assert.equal(r.estado, "sin-datos");
  assert.ok(r.mensaje.startsWith(MENSAJE_SIN_DATOS));
  assert.equal(r.mejor, null);
  assert.equal(recomendarTodo([], { limites: { vramGb: 16, ramGb: 32 } }).length, 0);
  const todosFallan = agruparComparables([ej("f1", { med: { estabilidad: "oom" } })]).grupos[0];
  assert.equal(recomendar(todosFallan, { limites: { vramGb: 16, ramGb: 32 } }).estado, "sin-candidata");
});

test("[simulado] claveConfig es estable ante el orden de LoRA", () => {
  assert.equal(claveConfig({ ...CONFIG, loras: ["a", "b"] }), claveConfig({ ...CONFIG, loras: ["b", "a"] }));
  assert.notEqual(claveConfig(CONFIG), claveConfig({ ...CONFIG, pasos: 20 }));
});
