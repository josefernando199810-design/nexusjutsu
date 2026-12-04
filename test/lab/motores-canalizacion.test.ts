// Pruebas SIMULADAS de canalizaciones multimotor: ejecutores falsos, sin procesos ni GPU.
import test from "node:test";
import assert from "node:assert/strict";
import { catalogoDeSerie } from "../../lib/lab/motores/catalogo.ts";
import { ejecutarCanalizacion, planificarCanalizacion } from "../../lib/lab/motores/canalizacion.ts";
import type { EjecutorMotor, PasoCanalizacion, PoliticaReintento } from "../../lib/lab/motores/canalizacion.ts";
import type { ContextoSeleccion } from "../../lib/lab/motores/selector.ts";

const motores = catalogoDeSerie();
const ctx = (o: Partial<ContextoSeleccion> = {}): ContextoSeleccion => ({
  vramLibreMB: 48000, ramLibreMB: 96000, sistema: "linux", arquitecturaCuda: 89,
  disponibles: Object.fromEntries(motores.map((m) => [m.id, true])), ...o,
});

const base: PasoCanalizacion[] = [
  { id: "preparar", operacion: "preparar", motorForzado: "comfyui", entradas: ["foto"], salidas: ["prep"] },
  { id: "video", operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", motorForzado: "lightx2v", entradas: ["prep"], salidas: ["clip"] },
  { id: "refinar", operacion: "refinar", motorForzado: "comfyui", entradas: ["clip"], salidas: ["clip-ref"] },
  { id: "interp", operacion: "interpolar", opcional: true, entradas: ["clip-ref"], salidas: ["clip-fps"] },
  { id: "rest", operacion: "restaurar", opcional: true, entradas: ["clip-fps"], salidas: ["clip-hd"] },
  { id: "unir", operacion: "unir", entradas: ["clip-hd"], salidas: ["final"] },
];

function falsos(log: string[], fallar: Record<string, number> = {}): Record<string, EjecutorMotor> {
  const intentos: Record<string, number> = {};
  return Object.fromEntries(motores.map((m) => [m.id, {
    async cargar() { log.push(`cargar ${m.id}`); },
    async descargar() { log.push(`descargar ${m.id}`); },
    async ejecutar(pp: { paso: PasoCanalizacion }) {
      const id = pp.paso.id;
      intentos[id] = (intentos[id] ?? 0) + 1;
      log.push(`ejecutar ${id}#${intentos[id]}`);
      if (intentos[id] <= (fallar[id] ?? 0)) throw new Error("fallo simulado");
      return Object.fromEntries(pp.paso.salidas.map((s) => [s, `ref:${s}`]));
    },
  } satisfies EjecutorMotor]));
}
const politica = (max: number): PoliticaReintento => ({ maxIntentos: max, reintentable: () => true });

test("pasos opcionales no se fuerzan y sus artefactos se enlazan", () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  assert.equal(plan.ok, true, plan.errores.join("|"));
  const estados = Object.fromEntries(plan.pasos.map((p) => [p.paso.id, p.estado]));
  assert.equal(estados.interp, "omitido");
  assert.equal(estados.rest, "omitido");
  assert.deepEqual(plan.pasos.find((p) => p.paso.id === "unir")?.entradas, ["clip-ref"]);
  assert.equal(plan.pasos.find((p) => p.paso.id === "unir")?.motorId, "ffmpeg");
});

test("pasos opcionales solicitados o justificados por la evaluación sí se planifican", () => {
  const pasos = base.map((p) => (p.id === "interp" ? { ...p, solicitado: true } : p.id === "rest" ? { ...p, justificadoPorEvaluacion: true } : p));
  const plan = planificarCanalizacion(pasos, motores, ctx(), ["foto"]);
  assert.equal(plan.ok, true, plan.errores.join("|"));
  const interp = plan.pasos.find((p) => p.paso.id === "interp");
  assert.equal(interp?.estado, "listo");
  assert.ok(["rife", "film"].includes(interp!.motorId!));
  assert.equal(plan.pasos.find((p) => p.paso.id === "rest")?.motorId, "seedvr2");
});

test("descarga entre motores pesados distintos: nunca dos pesados cargados a la vez", () => {
  const pasos = base.map((p) => (p.id === "interp" ? { ...p, solicitado: true } : p));
  const plan = planificarCanalizacion(pasos, motores, ctx(), ["foto"]);
  const pesados = new Set(motores.filter((m) => m.pesado).map((m) => m.id));
  let cargados = 0;
  let max = 0;
  for (const a of plan.acciones) {
    if (!pesados.has(a.motorId)) continue;
    if (a.tipo === "cargar") cargados++;
    if (a.tipo === "descargar") cargados--;
    max = Math.max(max, cargados);
  }
  assert.equal(max, 1);
  assert.equal(cargados, 0);
  const sec = plan.acciones.filter((a) => a.tipo !== "ejecutar").map((a) => `${a.tipo} ${a.motorId}`);
  assert.deepEqual(sec.slice(0, 4), ["cargar comfyui", "descargar comfyui", "cargar lightx2v", "descargar lightx2v"]);
  // ffmpeg es ligero: no se carga ni descarga.
  assert.ok(!plan.acciones.some((a) => a.motorId === "ffmpeg" && a.tipo !== "ejecutar"));
});

test("valida ciclos, artefactos sin productor, pasos duplicados y pasos sin motor", () => {
  const ciclo: PasoCanalizacion[] = [
    { id: "a", operacion: "unir", entradas: ["y"], salidas: ["x"] },
    { id: "b", operacion: "unir", entradas: ["x"], salidas: ["y"] },
  ];
  assert.match(planificarCanalizacion(ciclo, motores, ctx()).errores.join(" "), /ciclo/);
  const huerfano = planificarCanalizacion([{ id: "a", operacion: "unir", entradas: ["nada"], salidas: ["x"] }], motores, ctx());
  assert.match(huerfano.errores.join(" "), /nadie produce/);
  const dup = planificarCanalizacion([
    { id: "a", operacion: "unir", entradas: [], salidas: ["x"] },
    { id: "a", operacion: "unir", entradas: [], salidas: ["y"] },
  ], motores, ctx());
  assert.match(dup.errores.join(" "), /repetido/);
  const sinMotor = planificarCanalizacion([{ id: "a", operacion: "ampliar", motorForzado: "ffmpeg", entradas: [], salidas: ["x"] }], motores, ctx());
  assert.equal(sinMotor.ok, false);
  assert.equal(sinMotor.pasos[0].estado, "sin-motor");
  assert.match(sinMotor.errores[0], /sin motor/);
});

test("memoria insuficiente ahora: el plan marca 'esperar' y no se ejecuta", async () => {
  const plan = planificarCanalizacion(base, motores, ctx({ vramLibreMB: 2000, vramTotalMB: 48000 }), ["foto"]);
  assert.equal(plan.ok, false);
  assert.ok(plan.pasos.some((p) => p.estado === "esperar"));
  const log: string[] = [];
  const r = await ejecutarCanalizacion(plan, falsos(log), motores, { politica: politica(1) });
  assert.equal(r.estado, "rechazada");
  assert.deepEqual(log, []);
});

test("calidad menor requiere confirmación explícita antes de ejecutar", async () => {
  const pasos: PasoCanalizacion[] = [{ id: "v", operacion: "imagen-a-video", modelo: "wan2.2-i2v-a14b", motorForzado: "lightx2v", calidadSolicitada: 100, entradas: [], salidas: ["c"] }];
  const plan = planificarCanalizacion(pasos, motores, ctx());
  assert.deepEqual(plan.confirmacionesPendientes, ["v"]);
  const log: string[] = [];
  const no = await ejecutarCanalizacion(plan, falsos(log), motores, { politica: politica(1) });
  assert.equal(no.estado, "rechazada");
  assert.match(no.error!, /confirmaciones/);
  const si = await ejecutarCanalizacion(plan, falsos(log), motores, { politica: politica(1), confirmados: ["v"] });
  assert.equal(si.estado, "completada");
});

test("ejecución completa: orden, descargas y artefactos", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const log: string[] = [];
  const r = await ejecutarCanalizacion(plan, falsos(log), motores, { politica: politica(1), artefactosExistentes: { foto: "ref:foto" }, ahora: () => 0 });
  assert.equal(r.estado, "completada");
  assert.deepEqual(log, [
    "cargar comfyui", "ejecutar preparar#1", "descargar comfyui", "cargar lightx2v", "ejecutar video#1", "descargar lightx2v",
    "cargar comfyui", "ejecutar refinar#1", "ejecutar unir#1", "descargar comfyui",
  ]);
  assert.equal(r.artefactos.final, "ref:final");
  assert.ok(r.registro.some((e) => e.evento === "omitido" && e.pasoId === "interp"));
});

test("reintenta solo el paso fallido, sin repetir los anteriores", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const log: string[] = [];
  const r = await ejecutarCanalizacion(plan, falsos(log, { video: 2 }), motores, { politica: politica(3), artefactosExistentes: { foto: "f" } });
  assert.equal(r.estado, "completada");
  assert.equal(log.filter((l) => l.startsWith("ejecutar video")).length, 3);
  assert.equal(log.filter((l) => l.startsWith("ejecutar preparar")).length, 1);
  assert.equal(r.registro.filter((e) => e.evento === "reintento").length, 2);
});

test("agotados los intentos: falla el paso, queda registro y se descarga el motor", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const log: string[] = [];
  const r = await ejecutarCanalizacion(plan, falsos(log, { video: 9 }), motores, { politica: politica(2), artefactosExistentes: { foto: "f" } });
  assert.equal(r.estado, "fallida");
  assert.equal(r.pasoFallido, "video");
  assert.deepEqual(r.pasosCompletados, ["preparar"]);
  assert.equal(log.at(-1), "descargar lightx2v");
  assert.equal(r.registro.filter((e) => e.evento === "fallo").length, 2);
});

test("la política puede negar el reintento (p. ej. OOM)", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const log: string[] = [];
  const pol: PoliticaReintento = { maxIntentos: 5, reintentable: () => false };
  const r = await ejecutarCanalizacion(plan, falsos(log, { video: 1 }), motores, { politica: pol, artefactosExistentes: { foto: "f" } });
  assert.equal(r.estado, "fallida");
  assert.equal(log.filter((l) => l.startsWith("ejecutar video")).length, 1);
});

test("cancelación con AbortSignal: se detiene, no sigue y descarga", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const ctrl = new AbortController();
  const log: string[] = [];
  const ej = falsos(log);
  const orig = ej.lightx2v.ejecutar;
  ej.lightx2v.ejecutar = async (pp, senal, art) => {
    ctrl.abort();
    log.push("abortado en video");
    if (senal?.aborted) throw new Error("interrumpido");
    return orig(pp, senal, art);
  };
  const r = await ejecutarCanalizacion(plan, ej, motores, { politica: politica(3), senal: ctrl.signal, artefactosExistentes: { foto: "f" } });
  assert.equal(r.estado, "cancelada");
  assert.ok(!log.some((l) => l.startsWith("ejecutar refinar")));
  assert.equal(log.at(-1), "descargar lightx2v");
  assert.ok(r.registro.some((e) => e.evento === "cancelado"));
});

test("señal ya cancelada antes de empezar: no se ejecuta nada", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const ctrl = new AbortController();
  ctrl.abort();
  const log: string[] = [];
  const r = await ejecutarCanalizacion(plan, falsos(log), motores, { politica: politica(1), senal: ctrl.signal, artefactosExistentes: { foto: "f" } });
  assert.equal(r.estado, "cancelada");
  assert.deepEqual(log, []);
});

test("reanudación: los pasos con salidas existentes no se repiten", async () => {
  const plan = planificarCanalizacion(base, motores, ctx(), ["foto"]);
  const log: string[] = [];
  const r = await ejecutarCanalizacion(plan, falsos(log), motores, { politica: politica(1), artefactosExistentes: { foto: "f", prep: "p", clip: "c" } });
  assert.equal(r.estado, "completada");
  assert.ok(!log.some((l) => /preparar|video/.test(l)));
  assert.ok(r.registro.filter((e) => e.evento === "reanudado").length === 2);
});
