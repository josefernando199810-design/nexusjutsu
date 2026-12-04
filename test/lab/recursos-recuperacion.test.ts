// Pruebas SIMULADAS de lib/lab/recursos/recuperacion.ts (motores, memoria y reloj de espera inventados; sin GPU ni procesos reales).
import test from "node:test";
import assert from "node:assert/strict";
import { Arbitro, type Concesion } from "../../lib/lab/recursos/arbitro.ts";
import { ejecutarConRecuperacion, memoriaLista, recuperarTrasOOM, type DependenciasRecuperacion, type PuntoProgreso } from "../../lib/lab/recursos/recuperacion.ts";
import type { Attempt, RetryRequest } from "../../lib/lab/recursos/oom.ts";
import { strategyLadder, type ToolNeeds } from "../../lib/lab/recursos/perfiles.ts";
import { buildSnapshot, type MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";

const OOM = "torch.OutOfMemoryError: CUDA out of memory. Tried to allocate 2.00 GiB";
const needs: ToolNeeds = { weightsVramMB: 14000, activationMBPerMegapixel: 1000, megapixels: 1, offloadRamMB: 6000 };
const request: RetryRequest = { requestedProfile: "equilibrado", needs, quality: { width: 1024, height: 1024, steps: 30 } };
const snap = (vramFree: number, ramAvail = 24000): MemorySnapshot => buildSnapshot({
  ramUsableMB: 32768, ramAvailableMB: ramAvail, cpuLoadPct: 5, gpuName: "RTX 5070 Ti",
  nvidia: { vramTotalMB: 16303, vramUsedMB: 16303 - vramFree, vramFreeMB: vramFree, tempC: 50, utilPct: 0 },
});
const nivel0 = () => strategyLadder(needs, snap(14500))[0];

function entorno(mediciones: MemorySnapshot[], extra: Partial<DependenciasRecuperacion> = {}) {
  const arbitro = new Arbitro({ ahora: () => 0 });
  const eventos: string[] = []; const guardados: PuntoProgreso[] = [];
  let i = 0;
  const deps: DependenciasRecuperacion = {
    arbitro, solicitud: { clase: "pesado", motor: "comfyui", trabajoId: "t1" },
    medir: async () => { eventos.push("medir"); return mediciones[Math.min(i++, mediciones.length - 1)]; },
    liberarMotor: async () => { eventos.push("liberarMotor"); },
    esperar: async (ms) => { eventos.push(`esperar:${ms}`); },
    guardarProgreso: async (p) => { eventos.push("guardar"); guardados.push(p); },
    obtenerProgreso: () => ({ trabajoId: "t1", etapa: "muestreo", detalle: { pasoHecho: 12 } }),
    ...extra,
  };
  return { arbitro, eventos, guardados, deps };
}
const intentoFallido = (): Attempt[] => [{ strategy: nivel0(), error: OOM }];

test("[simulado] memoriaLista: umbral explícito y umbral derivado de la escalera", () => {
  assert.equal(memoriaLista(snap(3000), request), false);
  assert.equal(memoriaLista(snap(14500), request), true);
  assert.equal(memoriaLista(snap(5000), request, { vramLibreMinMB: 6000 }), false);
  assert.equal(memoriaLista(snap(7000), request, { vramLibreMinMB: 6000, ramDisponibleMinMB: 30000 }), false);
  assert.equal(memoriaLista(snap(7000), request, { vramLibreMinMB: 6000, ramDisponibleMinMB: 10000 }), true);
});

test("[simulado] tras OOM: guarda progreso, libera turno y motor, espera a que baje la memoria y reintenta con estrategia más eficiente", async () => {
  const e = entorno([snap(3000), snap(3500), snap(14500), snap(14500)]);
  const concesion = await e.arbitro.adquirir(e.deps.solicitud);
  let turnoLibreAlLiberarMotor = false;
  e.deps.liberarMotor = async () => { e.eventos.push("liberarMotor"); turnoLibreAlLiberarMotor = concesion.liberada; };
  const r = await recuperarTrasOOM(intentoFallido(), request, concesion, e.deps);
  assert.equal(e.eventos[0], "guardar"); // el progreso se guarda ANTES de tocar nada
  assert.equal(turnoLibreAlLiberarMotor, true);
  assert.deepEqual(e.eventos.filter((x) => x.startsWith("esperar")), ["esperar:5000", "esperar:5000"]);
  assert.equal(r.esperas, 2); assert.equal(r.memoriaBajo, true);
  assert.equal(r.plan.action, "retry");
  if (r.plan.action === "retry") { assert.ok(r.plan.strategy.level > 0); assert.equal(r.plan.freeOwnEngine, true); assert.equal(r.plan.killForeignProcesses, false); assert.deepEqual(r.plan.quality, request.quality); }
  assert.ok(r.concesion && !r.concesion.liberada); assert.equal(e.arbitro.estado().pesadosActivos, 1);
  assert.deepEqual(e.guardados[0], { trabajoId: "t1", etapa: "muestreo", detalle: { pasoHecho: 12 } });
  r.concesion?.liberar();
});

test("[simulado] un fallo que no es de memoria no se reintenta y deja libre el árbitro", async () => {
  const e = entorno([snap(14500)]);
  const concesion = await e.arbitro.adquirir(e.deps.solicitud);
  const r = await recuperarTrasOOM([{ strategy: nivel0(), error: "ValueError: nodo desconocido" }], request, concesion, e.deps);
  assert.equal(r.plan.action, "fail"); assert.equal(r.concesion, null);
  assert.deepEqual(e.eventos, []); assert.equal(e.arbitro.estado().pesadosActivos, 0);
});

test("[simulado] si la memoria no baja, tras el tope de esperas pregunta al usuario sin bajar calidad y sin dejar concesiones", async () => {
  const e = entorno([snap(3000)], { maxEsperas: 3, intervaloMs: 1000 });
  const concesion = await e.arbitro.adquirir(e.deps.solicitud);
  const r = await recuperarTrasOOM(intentoFallido(), request, concesion, e.deps);
  assert.equal(r.esperas, 3); assert.equal(r.memoriaBajo, false);
  assert.equal(r.plan.action, "ask-user"); assert.equal(r.concesion, null);
  assert.equal(e.arbitro.estado().pesadosActivos, 0);
  assert.ok(r.notas.some((n) => /La memoria no bajó tras 3 esperas/.test(n)));
  if (r.plan.action === "ask-user") assert.ok(r.plan.options.filter((o) => o.lowersQuality).every((o) => /solo si tú lo confirmas/.test(o.label)));
});

test("[simulado] si falla guardar el progreso o liberar el motor, se anota y se continúa", async () => {
  const e = entorno([snap(14500)], { guardarProgreso: async () => { throw new Error("disco lleno"); }, liberarMotor: async () => { throw new Error("motor no responde"); } });
  const concesion = await e.arbitro.adquirir(e.deps.solicitud);
  const r = await recuperarTrasOOM(intentoFallido(), request, concesion, e.deps);
  assert.equal(r.plan.action, "retry");
  assert.ok(r.notas.some((n) => /No se pudo guardar el punto de progreso \(disco lleno\)/.test(n)));
  assert.ok(r.notas.some((n) => /No se pudo liberar el motor \(motor no responde\)/.test(n)));
  r.concesion?.liberar();
});

test("[simulado] cancelar durante la espera propaga el error y no deja concesiones", async () => {
  const ctl = new AbortController();
  const e = entorno([snap(3000)], { signal: ctl.signal, esperar: async () => { ctl.abort(); throw ctl.signal.reason; } });
  const concesion = await e.arbitro.adquirir(e.deps.solicitud);
  await assert.rejects(recuperarTrasOOM(intentoFallido(), request, concesion, e.deps));
  assert.equal(e.arbitro.estado().pesadosActivos, 0);
});

test("[simulado] durante la espera de memoria no se retiene el turno pesado", async () => {
  const e = entorno([snap(3000), snap(14500), snap(14500)], { esperar: async () => { enEspera.push(e.arbitro.estado().pesadosActivos); } });
  const enEspera: number[] = [];
  const concesion = await e.arbitro.adquirir(e.deps.solicitud);
  const r = await recuperarTrasOOM(intentoFallido(), request, concesion, e.deps);
  assert.deepEqual(enEspera, [0]); // durante la espera no se retiene el turno pesado
  r.concesion?.liberar();
});

test("[simulado] ejecutarConRecuperacion: OOM, recuperación y éxito con estrategia más eficiente", async () => {
  const e = entorno([snap(14500)]);
  const usadas: number[] = [];
  const r = await ejecutarConRecuperacion(async (estrategia, intento, c: Concesion) => {
    usadas.push(estrategia.level); assert.equal(c.liberada, false);
    if (intento === 1) throw new Error(OOM);
    return "imagen.png";
  }, nivel0(), request, e.deps);
  assert.equal(r.estado, "completado");
  if (r.estado === "completado") { assert.equal(r.valor, "imagen.png"); assert.equal(r.intentos, 2); assert.equal(r.historial.length, 1); }
  assert.equal(usadas[0], 0); assert.ok(usadas[1] > 0);
  assert.equal(e.guardados.length, 1);
  assert.equal(e.arbitro.estado().pesadosActivos, 0); // la concesión final se libera
});

test("[simulado] ejecutarConRecuperacion: tras agotar los reintentos devuelve opciones al usuario", async () => {
  const e = entorno([snap(14500)]);
  let ejecuciones = 0;
  const r = await ejecutarConRecuperacion(async () => { ejecuciones++; throw new Error(OOM); }, nivel0(), request, e.deps);
  assert.ok(ejecuciones <= 3);
  assert.equal(r.estado, "requiere-usuario");
  assert.equal(e.arbitro.estado().pesadosActivos, 0);
  if (r.estado === "requiere-usuario") assert.ok(r.plan.options.some((o) => o.id === "cancel"));
});

test("[simulado] ejecutarConRecuperacion: un error ajeno a la memoria termina como fallido y libera", async () => {
  const e = entorno([snap(14500)]);
  const r = await ejecutarConRecuperacion(async () => { throw new Error("archivo de entrada corrupto"); }, nivel0(), request, e.deps);
  assert.equal(r.estado, "fallido");
  if (r.estado === "fallido") assert.match(r.motivo, /corrupto/);
  assert.equal(e.arbitro.estado().pesadosActivos, 0); assert.deepEqual(e.guardados, []);
});

test("[simulado] ejecutarConRecuperacion: mientras recupera, otro trabajo pesado en cola no se salta el turno ni hay dos a la vez", async () => {
  const e = entorno([snap(14500)]);
  let activos = 0, maximo = 0;
  const otro = e.arbitro.ejecutar({ clase: "pesado", motor: "lightx2v" }, async () => { activos++; maximo = Math.max(maximo, activos); await Promise.resolve(); activos--; });
  const r = await ejecutarConRecuperacion(async (_s, intento) => {
    activos++; maximo = Math.max(maximo, activos);
    try { if (intento === 1) throw new Error(OOM); return "ok"; } finally { activos--; }
  }, nivel0(), request, e.deps);
  await otro;
  assert.equal(r.estado, "completado"); assert.equal(maximo, 1);
});
