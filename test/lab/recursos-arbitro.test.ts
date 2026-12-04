// Pruebas SIMULADAS de lib/lab/recursos/arbitro.ts (reloj y motores inventados; sin temporizadores reales ni procesos).
import test from "node:test";
import assert from "node:assert/strict";
import { Arbitro, type Concesion, type ContextoGancho } from "../../lib/lab/recursos/arbitro.ts";

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function reloj() { let t = 1000; return { ahora: () => t, avanzar: (ms: number) => { t += ms; } }; }
// Marca cuándo se resuelve una promesa sin esperarla.
function observar<T>(p: Promise<T>) { const o: { listo: boolean; valor?: T; error?: unknown } = { listo: false }; p.then((v) => { o.listo = true; o.valor = v; }, (e) => { o.listo = true; o.error = e; }); return o; }

test("[simulado] máximo 1 pesado a la vez; el segundo espera a la liberación", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const c1 = await a.adquirir({ clase: "pesado", motor: "comfyui" });
  const p2 = observar(a.adquirir({ clase: "pesado", motor: "lightx2v" }));
  await flush();
  assert.equal(p2.listo, false); assert.deepEqual([a.estado().pesadosActivos, a.estado().enCola], [1, 1]);
  c1.liberar(); await flush();
  assert.equal(p2.listo, true); assert.equal((p2.valor as Concesion).motor, "lightx2v");
  assert.equal(a.estado().pesadosActivos, 1);
});

test("[simulado] los ligeros están limitados y conviven con un pesado", async () => {
  const a = new Arbitro({ ahora: reloj().ahora, maxLigeros: 2 });
  const pesado = await a.adquirir({ clase: "pesado", motor: "comfyui" });
  const l1 = await a.adquirir({ clase: "ligero", motor: "ffmpeg" }), l2 = await a.adquirir({ clase: "ligero", motor: "ffmpeg" });
  const l3 = observar(a.adquirir({ clase: "ligero", motor: "ffmpeg" }));
  await flush();
  assert.equal(l3.listo, false); assert.equal(a.estado().ligerosActivos, 2);
  l1.liberar(); await flush();
  assert.equal(l3.listo, true);
  pesado.liberar(); l2.liberar();
});

test("[simulado] prioridad primero y FIFO entre iguales", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const base = await a.adquirir({ clase: "pesado", motor: "x" });
  const orden: string[] = [];
  const pide = (nombre: string, prioridad: number) => a.adquirir({ clase: "pesado", motor: nombre, prioridad }).then((c) => { orden.push(nombre); c.liberar(); });
  const todos = [pide("A", 0), pide("B", 0), pide("C", 5), pide("D", 0)];
  base.liberar();
  await Promise.all(todos);
  assert.deepEqual(orden, ["C", "A", "B", "D"]);
});

test("[simulado] sin inanición: la espera larga compensa a la prioridad", async () => {
  const r = reloj();
  const a = new Arbitro({ ahora: r.ahora, envejecimientoMs: 10_000 });
  const ocupado = await a.adquirir({ clase: "pesado", motor: "x" });
  const orden: string[] = [];
  const pide = (nombre: string, prioridad: number) => a.adquirir({ clase: "pesado", motor: nombre, prioridad }).then((c) => { orden.push(nombre); return c; });
  const bajo = pide("bajo", 0);
  r.avanzar(60_000); // el de baja prioridad lleva 6 puntos de envejecimiento
  const alto = pide("alto-nuevo", 5);
  ocupado.liberar();
  (await bajo).liberar(); (await alto).liberar();
  assert.deepEqual(orden, ["bajo", "alto-nuevo"]);
  // y sin envejecimiento suficiente, manda la prioridad
  const b = new Arbitro({ ahora: r.ahora, envejecimientoMs: 10_000 });
  const o2 = await b.adquirir({ clase: "pesado", motor: "x" }); const orden2: string[] = [];
  const p = (n: string, pr: number) => b.adquirir({ clase: "pesado", motor: n, prioridad: pr }).then((c) => { orden2.push(n); return c; });
  const x = p("bajo", 0); r.avanzar(10_000); const y = p("alto", 5);
  o2.liberar(); (await y).liberar(); (await x).liberar();
  assert.deepEqual(orden2, ["alto", "bajo"]);
});

test("[simulado] cancelar en la espera: rechaza, sale de la cola y no consume hueco", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const c1 = await a.adquirir({ clase: "pesado", motor: "uno" });
  const ctl = new AbortController();
  const cancelada = observar(a.adquirir({ clase: "pesado", motor: "cancelada" }, ctl.signal));
  const siguiente = observar(a.adquirir({ clase: "pesado", motor: "siguiente" }));
  await flush();
  ctl.abort();
  await flush();
  assert.equal(cancelada.listo, true); assert.ok(cancelada.error); assert.equal(a.estado().enCola, 1);
  c1.liberar(); await flush();
  assert.equal((siguiente.valor as Concesion).motor, "siguiente");
  assert.equal(a.estado().pesadosActivos, 1);
});

test("[simulado] una señal ya cancelada rechaza al instante sin encolar", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const ctl = new AbortController(); ctl.abort();
  await assert.rejects(a.adquirir({ clase: "ligero", motor: "ffmpeg" }, ctl.signal));
  assert.deepEqual([a.estado().enCola, a.estado().ligerosActivos], [0, 0]);
});

test("[simulado] cancelar DESPUÉS de conceder no afecta a la concesión", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const ctl = new AbortController();
  const c = await a.adquirir({ clase: "pesado", motor: "x" }, ctl.signal);
  ctl.abort();
  assert.equal(c.liberada, false); c.liberar(); assert.equal(a.estado().pesadosActivos, 0);
});

test("[simulado] si el ejecutor lanza, la concesión se libera y el siguiente avanza", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const fallo = a.ejecutar({ clase: "pesado", motor: "comfyui" }, async () => { throw new Error("CUDA out of memory"); });
  const siguiente = a.ejecutar({ clase: "pesado", motor: "lightx2v" }, async (c) => c.motor);
  await assert.rejects(fallo, /out of memory/);
  assert.equal(await siguiente, "lightx2v");
  assert.equal(a.estado().pesadosActivos, 0);
});

test("[simulado] ejecutar libera también con excepción síncrona", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  await assert.rejects(a.ejecutar({ clase: "ligero", motor: "ffmpeg" }, () => { throw new Error("boom"); }), /boom/);
  assert.equal(a.estado().ligerosActivos, 0);
});

test("[simulado] liberar es idempotente: una doble liberación no libera el hueco de otro", async () => {
  const a = new Arbitro({ ahora: reloj().ahora });
  const c1 = await a.adquirir({ clase: "pesado", motor: "uno" });
  c1.liberar();
  const c2 = await a.adquirir({ clase: "pesado", motor: "dos" });
  c1.liberar();
  const p3 = observar(a.adquirir({ clase: "pesado", motor: "tres" }));
  await flush();
  assert.equal(p3.listo, false); assert.equal(a.estado().pesadosActivos, 1);
  c2.liberar();
});

test("[simulado] caducidad: una concesión abandonada se recupera con el reloj inyectado", async () => {
  const r = reloj();
  const caducadas: number[] = [];
  const a = new Arbitro({ ahora: r.ahora, caducidadMs: 60_000, alCaducar: (c) => caducadas.push(c.id) });
  const abandonada = await a.adquirir({ clase: "pesado", motor: "colgado" });
  const espera = observar(a.adquirir({ clase: "pesado", motor: "nuevo" }));
  await flush(); assert.equal(espera.listo, false);
  r.avanzar(59_999); assert.equal(a.tick(), 0); await flush(); assert.equal(espera.listo, false);
  r.avanzar(1); assert.equal(a.tick(), 1); await flush();
  assert.equal(espera.listo, true); assert.equal(abandonada.liberada, true); assert.equal(abandonada.motivoLiberacion, "caducada");
  assert.deepEqual(caducadas, [abandonada.id]); assert.ok(a.avisos.length >= 1);
  abandonada.liberar(); // el dueño tardío no libera el hueco del nuevo
  assert.equal(a.estado().pesadosActivos, 1);
});

test("[simulado] renovar actúa de latido y evita la caducidad", async () => {
  const r = reloj();
  const a = new Arbitro({ ahora: r.ahora, caducidadMs: 60_000 });
  const c = await a.adquirir({ clase: "pesado", motor: "largo" });
  for (let i = 0; i < 5; i++) { r.avanzar(50_000); c.renovar(); assert.equal(a.tick(), 0); }
  assert.equal(c.liberada, false);
  r.avanzar(60_001); assert.equal(a.tick(), 1);
});

test("[simulado] gancho antes de conceder un pesado: recibe el motor anterior y se espera a que termine", async () => {
  const llamadas: ContextoGancho[] = []; let terminar!: () => void;
  const a = new Arbitro({ ahora: reloj().ahora, antesDeConcederPesado: (ctx) => { llamadas.push(ctx); return new Promise<void>((res) => { terminar = res; }); } });
  const p1 = observar(a.adquirir({ clase: "pesado", motor: "comfyui" }));
  await flush();
  assert.equal(p1.listo, false); assert.equal(llamadas[0].motorAnterior, null); assert.equal(a.estado().pesadosActivos, 1); // el hueco ya está reservado
  terminar(); await flush();
  assert.equal(p1.listo, true);
  (p1.valor as Concesion).liberar();
  const p2 = observar(a.adquirir({ clase: "pesado", motor: "lightx2v" }));
  await flush(); terminar(); await flush();
  assert.equal(llamadas[1].motorAnterior, "comfyui"); assert.equal(p2.listo, true);
});

test("[simulado] el gancho no se invoca para trabajos ligeros", async () => {
  let n = 0;
  const a = new Arbitro({ ahora: reloj().ahora, antesDeConcederPesado: () => { n += 1; } });
  (await a.adquirir({ clase: "ligero", motor: "ffmpeg" })).liberar();
  assert.equal(n, 0);
});

test("[simulado] si el gancho lanza, se avisa y la concesión continúa", async () => {
  const a = new Arbitro({ ahora: reloj().ahora, antesDeConcederPesado: () => { throw new Error("POST /free falló"); } });
  const c = await a.adquirir({ clase: "pesado", motor: "comfyui" });
  assert.equal(c.liberada, false); assert.match(a.avisos[0], /POST \/free falló/);
  c.liberar();
});

test("[simulado] carrera: cancelar mientras corre el gancho libera el hueco para el siguiente", async () => {
  let terminar!: () => void; let primera = true;
  const a = new Arbitro({ ahora: reloj().ahora, antesDeConcederPesado: () => { if (!primera) return; primera = false; return new Promise<void>((res) => { terminar = res; }); } });
  const ctl = new AbortController();
  const cancelado = observar(a.adquirir({ clase: "pesado", motor: "cancelado" }, ctl.signal));
  const siguiente = observar(a.adquirir({ clase: "pesado", motor: "siguiente" }));
  await flush();
  ctl.abort(); await flush();
  assert.equal(cancelado.listo, false); // todavía se está ejecutando el gancho
  terminar(); await flush();
  assert.ok(cancelado.error); assert.equal((siguiente.valor as Concesion).motor, "siguiente");
  assert.equal(a.estado().pesadosActivos, 1);
});

test("[simulado] estrés: 50 trabajos mezclados con fallos nunca superan 1 pesado y todos terminan", async () => {
  const a = new Arbitro({ ahora: reloj().ahora, maxLigeros: 3 });
  let pesados = 0, maxPesados = 0, ligeros = 0, maxLigeros = 0, hechos = 0;
  const trabajos = Array.from({ length: 50 }, (_, i) => {
    const pesado = i % 3 === 0;
    return a.ejecutar({ clase: pesado ? "pesado" : "ligero", motor: `m${i}`, prioridad: i % 4 }, async () => {
      if (pesado) { pesados++; maxPesados = Math.max(maxPesados, pesados); } else { ligeros++; maxLigeros = Math.max(maxLigeros, ligeros); }
      await flush();
      if (pesado) pesados--; else ligeros--;
      hechos++;
      if (i % 7 === 0) throw new Error("fallo simulado");
    }).catch(() => undefined);
  });
  await Promise.all(trabajos);
  assert.equal(hechos, 50); assert.equal(maxPesados, 1); assert.ok(maxLigeros <= 3);
  assert.deepEqual([a.estado().pesadosActivos, a.estado().ligerosActivos, a.estado().enCola], [0, 0, 0]);
});
