// Pruebas SIMULADAS del plan (estimaciones heurísticas) y del almacén (E/S real en un directorio temporal).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readdir, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generarPlan, exportarPlanJson, pesosEstimadosGb } from "../../lib/lab/benchmark/plan.ts";
import { crearAlmacen, validarRaiz } from "../../lib/lab/benchmark/almacen.ts";
import type { EjecucionBench } from "../../lib/lab/benchmark/esquema.ts";

const MODELOS = [{ id: "grande-14b", motor: "m", parametrosB: 14 }, { id: "pequeno-5b", motor: "m", parametrosB: 5 }];

test("[simulado] el plan poda lo imposible y ordena de lo más seguro a lo más arriesgado", () => {
  const plan = generarPlan({ modelos: MODELOS, maxPruebas: 500 });
  assert.equal(plan.hardwareObjetivo.vramGb, 16);
  assert.ok(plan.pruebas.length > 0);
  assert.ok(plan.podadas > 0);
  const cfgs = plan.pruebas.map((p) => p.config);
  // 14B en bf16 (28 GB) sin offload no cabe en 16 GB
  assert.ok(!cfgs.some((c) => c.modelo === "grande-14b" && c.formato === "bf16" && c.offload === "ninguno"));
  // nvfp4 no declarado como soportado
  assert.ok(!cfgs.some((c) => c.formato === "nvfp4"));
  // destilado nunca con caché; offload sin sentido para modelos que caben sobrados
  assert.ok(!cfgs.some((c) => c.destilado && c.cache !== "ninguna"));
  assert.ok(!cfgs.some((c) => c.modelo === "pequeno-5b" && c.formato === "int8" && c.offload !== "ninguno"));
  for (let i = 1; i < plan.pruebas.length; i++) assert.ok(plan.pruebas[i - 1].riesgo <= plan.pruebas[i].riesgo);
  assert.deepEqual(plan.pruebas.map((p) => p.orden), plan.pruebas.map((_, i) => i + 1));
  assert.ok(plan.ejemplosPodadas.length > 0);
  assert.match(plan.nota, /ESTIMADO/);
});

test("[simulado] nvfp4 solo si se declara soporte; límite de pruebas y JSON exportable", () => {
  const con = generarPlan({ modelos: MODELOS, soportaNvfp4: true, maxPruebas: 1000 });
  assert.ok(con.pruebas.some((p) => p.config.formato === "nvfp4"));
  const corto = generarPlan({ modelos: MODELOS, maxPruebas: 5 });
  assert.equal(corto.pruebas.length, 5);
  assert.ok(corto.recortadasPorLimite > 0);
  const json = exportarPlanJson(corto);
  assert.deepEqual(JSON.parse(json), corto);
  assert.equal(pesosEstimadosGb(14, "bf16"), 28);
  assert.throws(() => generarPlan({ modelos: [] }), /al menos un modelo/);
  assert.throws(() => generarPlan({ modelos: [{ id: "x", motor: "m", parametrosB: 0 }] }), /parametrosB/);
  assert.deepEqual(generarPlan({ modelos: MODELOS }), generarPlan({ modelos: MODELOS })); // determinista
});

const EJ: EjecucionBench = {
  id: "run-1", origen: "simulado", fechaIso: "2026-12-04T10:00:00Z", tarea: { id: "t", descripcion: "d" },
  config: { motor: "m", modelo: "x", formato: "fp8", offload: "ninguno", atencion: "sdpa", cache: "ninguna", destilado: false, pasos: 20, resolucion: { ancho: 640, alto: 360 }, duracionFragmentoSeg: 3, loras: [] },
  entorno: { huellaHardware: "h", vramTotalGb: 16, ramTotalGb: 32, driver: "1", versiones: {} },
  mediciones: { tiempoTotalSeg: 1, tiempoPorPasoSeg: 0.1, picoRamGb: 1, picoVramGb: 1, temperaturaMaxC: null, estabilidad: "exito", calidad: { auto: null, humana: null }, compatibilidadLora: "no-probado", espacioTemporalGb: 0 },
};

test("[simulado] almacén: guarda de forma atómica, lee, lista y rechaza lo inválido", async () => {
  const raiz = await mkdtemp(join(tmpdir(), "nexus-bench-"));
  try {
    const a = crearAlmacen(raiz, [tmpdir()]);
    const ruta = await a.guardarEjecucion(EJ);
    assert.ok(ruta.endsWith(join("ejecuciones", "run-1.json")));
    assert.deepEqual(await a.leerEjecucion("run-1"), EJ);
    assert.equal(await a.leerEjecucion("no-existe"), null);
    await a.guardarEjecucion({ ...EJ, id: "run-2" });
    assert.deepEqual((await a.listarEjecuciones()).map((e) => e.id), ["run-1", "run-2"]);
    assert.deepEqual((await readdir(join(raiz, "ejecuciones"))).filter((n: string) => n.endsWith(".tmp")), []); // sin temporales
    await a.guardarJson("planes", "plan-1", { ok: true });
    assert.deepEqual(await readdir(join(raiz, "planes")), ["plan-1.json"]);
    const sinOrigen = { ...EJ, id: "run-3" } as Record<string, unknown>; delete sinOrigen.origen;
    await assert.rejects(() => a.guardarEjecucion(sinOrigen as unknown as EjecucionBench), /origen/);
    await assert.rejects(() => a.guardarEjecucion({ ...EJ, id: "../fuera" }), /Nombre no válido/);
    await assert.rejects(() => a.leerEjecucion("a/b"), /Nombre no válido/);
    await mkdir(join(raiz, "ejecuciones"), { recursive: true });
    await writeFile(join(raiz, "ejecuciones", "malo.json"), "{\"id\":\"malo\"}");
    await assert.rejects(() => a.leerEjecucion("malo"), /corrupto/);
  } finally {
    await rm(raiz, { recursive: true, force: true });
  }
});

test("[simulado] validación de la raíz", () => {
  assert.throws(() => validarRaiz("relativa/ruta"), /absoluta/);
  assert.throws(() => validarRaiz("/tmp/../etc"), /\.\./);
  assert.throws(() => validarRaiz(""), /no es válida/);
  assert.throws(() => validarRaiz("/etc/bench", ["/tmp"]), /fuera de los directorios permitidos/);
  assert.equal(validarRaiz("/tmp/bench", ["/tmp"]), "/tmp/bench");
});
