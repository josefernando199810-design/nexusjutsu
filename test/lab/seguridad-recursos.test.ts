// [simulado] Revisión de seguridad de recursos y cola: concesiones que caducan, callbacks que fallan, cancelación durante
// la espera, apagado, aislamiento entre usuarios y fallos que antes acababan como rechazos sin capturar (caída del proceso).
// Reloj, nvidia-smi y ejecutores simulados; el almacén es real sobre una carpeta temporal.
import test from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Arbitro } from "../../lib/lab/recursos/arbitro.ts";
import { MonitorRecursos } from "../../lib/lab/recursos/monitor.ts";
import { RESERVAS_POR_DEFECTO } from "../../lib/lab/recursos/reservas.ts";
import { recuperarTrasOOM } from "../../lib/lab/recursos/recuperacion.ts";
import { buildSnapshot } from "../../lib/lab/recursos/snapshot.ts";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { crearGuardianRecursos } from "../../lib/lab/app/nucleo/recursos.ts";

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond: () => Promise<boolean>, ms = 5000) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) { if (await cond()) return; await espera(10); }
  throw new Error("tiempo agotado esperando la condición");
}
/** Captura rechazos sin capturar durante `fn` (antes de la corrección, tumbaban el proceso). */
async function sinRechazosHuerfanos(fn: () => Promise<void>): Promise<unknown[]> {
  const huerfanos: unknown[] = [];
  const oyente = (e: unknown) => { huerfanos.push(e); };
  process.on("unhandledRejection", oyente);
  try { await fn(); await espera(30); } finally { process.off("unhandledRejection", oyente); }
  return huerfanos;
}

test("[simulado] árbitro: una concesión caducada detectada al consultar el estado se entrega al que espera", async () => {
  let t = 0;
  const a = new Arbitro({ ahora: () => t });
  await a.adquirir({ clase: "pesado", motor: "comfyui", caducidadMs: 1000 }); // el dueño "muere" sin liberar
  let servido = false;
  void a.adquirir({ clase: "pesado", motor: "lightx2v" }).then(() => { servido = true; });
  await flush();
  assert.equal(servido, false);
  t = 5000;
  assert.equal(a.estado().pesadosActivos, 1, "la nueva concesión ocupa el hueco recuperado");
  await flush();
  assert.equal(servido, true, "no debe depender de un tick() posterior");
});

test("[simulado] monitor: un fallo en alResultado/alError no se convierte en rechazo sin capturar", async () => {
  const m = new MonitorRecursos({ ahora: () => 0, reservas: RESERVAS_POR_DEFECTO,
    leer: () => ({ t: 0, ramUsadaMB: 1, ramTotalMB: 10, vramUsadaMB: null, vramTotalMB: null, gpuTempC: null, discoTemporalLibreMB: null }) });
  const huerfanos = await sinRechazosHuerfanos(async () => {
    m.iniciar((cada) => { cada(); return () => {}; }, () => { throw new Error("pantalla rota"); });
    await espera(10);
    const m2 = new MonitorRecursos({ ahora: () => 0, reservas: RESERVAS_POR_DEFECTO, leer: () => { throw new Error("sensor"); } });
    m2.iniciar((cada) => { cada(); return () => {}; }, () => {}, () => { throw new Error("registro roto"); });
  });
  m.parar();
  assert.deepEqual(huerfanos, []);
});

test("[simulado] recuperación tras OOM: cancelar durante la espera de memoria corta la espera en el acto", async () => {
  const lleno = buildSnapshot({ ramUsableMB: 32768, ramAvailableMB: 2000, cpuLoadPct: 5, gpuName: "RTX", nvidia: { vramTotalMB: 16303, vramUsedMB: 16000, vramFreeMB: 303, tempC: 50, utilPct: 0 } });
  const ctrl = new AbortController();
  let mediciones = 0;
  const p = recuperarTrasOOM([{ strategy: { level: 0 } as never, error: "CUDA out of memory" }],
    { requestedProfile: "equilibrado", needs: { weightsVramMB: 14000, offloadRamMB: 6000 }, quality: { width: 512, height: 512, steps: 10 } } as never, null, {
      arbitro: new Arbitro({ ahora: () => 0 }), solicitud: { clase: "pesado", motor: "comfyui" },
      medir: async () => { mediciones++; return lleno; }, liberarMotor: async () => {},
      esperar: async () => { ctrl.abort(); }, // la espera termina por cancelación (como un temporizador abortable)
      guardarProgreso: async () => {}, obtenerProgreso: () => ({ trabajoId: "t", etapa: "x" }), maxEsperas: 50, signal: ctrl.signal,
    });
  await assert.rejects(p);
  assert.ok(mediciones <= 2, `no debe seguir midiendo tras cancelar (midió ${mediciones} veces)`);
});

test("[simulado] guardián: la espera larga no acumula oyentes de cancelación", async () => {
  let vueltas = 0;
  const g = crearGuardianRecursos({ dirTemporal: "/t", dirSalida: "/s", esperaMs: 1,
    runner: async (_c, args) => args[0].startsWith("--query-gpu") ? `RTX, 16303, ${vueltas++ < 5 ? 16000 : 1000}, ${vueltas < 6 ? 303 : 15303}, 50, 10, 580.00, 12.0\n` : "",
    statfs: async () => ({ bavail: 200 * 1024 * 256, bsize: 4096, blocks: 500 * 1024 * 256 }) });
  const ctrl = new AbortController();
  assert.equal(await g.antes("crear-video", ctrl.signal, () => {}), null);
  assert.ok(vueltas >= 5);
  assert.equal(getEventListeners(ctrl.signal, "abort").length, 0);
});

const tmp = () => mkdtemp(join(tmpdir(), "nx-seg-"));
const ejecutorOk = (extra: Partial<Ejecutor> = {}): Ejecutor => ({
  disponible: async () => null, validar: (p) => p,
  ejecutar: async (_t, c) => { await writeFile(join(c.dir, "salida.txt"), "hecho"); return [{ nombre: "salida.txt", mime: "text/plain", bytes: 5 }]; },
  ...extra,
});

test("[simulado] cola: un ejecutor cuya comprobación de disponibilidad falla no tumba el servidor", async () => {
  const dir = await tmp();
  const cola = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"),
    ejecutores: { roto: ejecutorOk({ disponible: async () => { throw new Error("ComfyUI devolvió basura"); } }), ok: ejecutorOk() } });
  const ana = { id: "ana", rol: "guest" as const };
  let id = "", id2 = "";
  const huerfanos = await sinRechazosHuerfanos(async () => {
    id = (await cola.encolar(ana, { tipo: "roto", titulo: "x", parametros: {} })).id;
    await hasta(async () => (await cola.obtener(ana, id)).estado === "pendiente-validacion");
    id2 = (await cola.encolar(ana, { tipo: "ok", titulo: "y", parametros: {} })).id;
    await hasta(async () => (await cola.obtener(ana, id2)).estado === "completado");
  });
  assert.deepEqual(huerfanos, []);
  assert.match((await cola.obtener(ana, id)).mensaje ?? "", /No se pudo comprobar/);
  await cola.detener();
});

test("[simulado] cola: aislamiento total entre usuarios (ver, cancelar, reintentar, eliminar, descargar)", async () => {
  const dir = await tmp();
  let soltar: () => void = () => {};
  const bloqueo = new Promise<void>((r) => { soltar = r; });
  const cola = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"),
    ejecutores: { ok: ejecutorOk({ ejecutar: async (_t, c) => { await bloqueo; await writeFile(join(c.dir, "salida.txt"), "hecho"); return [{ nombre: "salida.txt", mime: "text/plain", bytes: 5 }]; } }) } });
  const ana = { id: "ana", rol: "guest" as const }, beto = { id: "beto", rol: "guest" as const };
  const t = await cola.encolar(ana, { tipo: "ok", titulo: "x", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "ejecutando");
  for (const op of [() => cola.obtener(beto, t.id), () => cola.cancelar(beto, t.id), () => cola.reintentar(beto, t.id), () => cola.eliminar(beto, t.id), () => cola.rutaSalida(beto, t.id, "salida.txt")]) {
    await assert.rejects(op(), /no encontrado/i);
  }
  assert.equal((await cola.obtener(ana, t.id)).estado, "ejecutando", "beto no pudo cancelarlo");
  assert.deepEqual((await cola.listar(beto, { todos: true })).map((x) => x.id), [], "un invitado no ve los de otros ni pidiendo «todos»");
  soltar();
  await hasta(async () => (await cola.obtener(ana, t.id)).estado === "completado");
  await assert.rejects(cola.rutaSalida(beto, t.id, "salida.txt"), /no encontrado/i);
  await cola.detener();
});

test("[simulado] cola: apagar durante la espera de recursos no ejecuta nada y deja el trabajo para reanudar", async () => {
  const dir = await tmp();
  let ejecutado = 0;
  const recursos = { antes: (_t: string, senal: AbortSignal, avisar: (e: string) => void) => {
    avisar("Esperando recursos: VRAM ocupada");
    return new Promise<string | null>((res) => senal.addEventListener("abort", () => res(null), { once: true }));
  } };
  const cola = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"),
    ejecutores: { ok: ejecutorOk({ ejecutar: async () => { ejecutado++; return []; } }) }, recursos });
  const ana = { id: "ana", rol: "guest" as const };
  const t = await cola.encolar(ana, { tipo: "ok", titulo: "x", parametros: {} });
  await hasta(async () => (await cola.obtener(ana, t.id)).etapa === "Esperando recursos: VRAM ocupada");
  await cola.detener();
  assert.equal(ejecutado, 0);
  assert.equal((await crearAlmacenArchivo<TrabajoFila>(dir, "trabajos").get(t.id))!.estado, "ejecutando");
});
