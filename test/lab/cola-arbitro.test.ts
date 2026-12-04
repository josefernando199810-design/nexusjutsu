// [SIMULADO] Cola de la app + árbitro entre motores + recuperación tras falta de memoria.
// Ejecutores, medidas de memoria y esperas son dobles inyectados: no hay GPU, ComfyUI ni modelos reales.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, type ContextoEjecucion, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { clasificarTipo } from "../../lib/lab/app/nucleo/recursos.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import { Arbitro } from "../../lib/lab/recursos/arbitro.ts";
import type { ToolNeeds } from "../../lib/lab/recursos/perfiles.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";

const actor = { id: "u1", rol: "admin" } as const;
const OOM = "CUDA out of memory. Tried to allocate 2.00 GiB";
const NEEDS: ToolNeeds = { weightsVramMB: 2048, offloadRamMB: 4096, allowedPrecisions: ["native"] };
const snap = (o: Partial<MemorySnapshot> = {}): MemorySnapshot => ({
  ramInstalledNominalGB: 32, ramUsableMB: 32000, ramAvailableMB: 24000, gpuName: "GPU simulada", vramTotalMB: 16000, vramFreeMB: 15000,
  gpuSharedUsedMB: null, cpuLoadPct: 10, gpuTempC: 50, modelsDiskFreeMB: 500000, ...o,
});
const pausa = (ms = 5) => new Promise<void>((r) => setTimeout(r, ms));
async function hasta(cond: () => boolean | Promise<boolean>, ms = 3000) {
  const fin = Date.now() + ms;
  while (!(await cond())) { if (Date.now() > fin) throw new Error("tiempo agotado esperando la condición"); await pausa(); }
}
const clasificar = (needs: ToolNeeds = NEEDS) => (tipo: string) => (tipo.startsWith("ligero") ? { clase: "ligero" as const } : { clase: "pesado" as const, needs });

type Opciones = { comportamiento?: (t: TrabajoFila, c: ContextoEjecucion) => Promise<void> | void };
function ejecutor(o: Opciones = {}): Ejecutor {
  return { disponible: async () => null, validar: (p) => p, ejecutar: async (t, c) => { await o.comportamiento?.(t, c); return []; } };
}
async function nuevaCola(ejecutores: Record<string, Ejecutor>, extra: Partial<Parameters<typeof crearTrabajos>[0]> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "cola-arbitro-"));
  const almacen = crearAlmacenArchivo<TrabajoFila>(dir, "trabajos");
  const cola = crearTrabajos({ almacen, dirSalidas: join(dir, "s"), ejecutores, ...extra });
  return { cola, almacen, dir };
}
const fila = async (almacen: { get(id: string): Promise<TrabajoFila | null> }, id: string) => (await almacen.get(id))!;
const esperarEstado = (almacen: { get(id: string): Promise<TrabajoFila | null> }, id: string, estados: string[]) => hasta(async () => estados.includes((await almacen.get(id))?.estado ?? ""));

test("[SIMULADO] dos colas comparten el árbitro: dos trabajos pesados nunca corren a la vez y el segundo explica su espera", async () => {
  const arbitro = new Arbitro({ ahora: Date.now });
  let activos = 0, maximo = 0;
  let abrir!: () => void; const puerta = new Promise<void>((r) => { abrir = r; });
  const ej = ejecutor({ comportamiento: async () => { activos++; maximo = Math.max(maximo, activos); await puerta; activos--; } });
  const A = await nuevaCola({ pesado: ej }, { arbitro, clasificar: clasificar(), motorDe: () => "comfyui" });
  const B = await nuevaCola({ pesado: ej }, { arbitro, clasificar: clasificar(), motorDe: () => "lightx2v" });
  const a = await A.cola.encolar(actor, { tipo: "pesado", titulo: "A", parametros: {} });
  await hasta(() => activos === 1);
  const b = await B.cola.encolar(actor, { tipo: "pesado", titulo: "B", parametros: {} });
  await hasta(async () => /^Esperando: otro trabajo pesado usa la GPU ahora/.test((await fila(B.almacen, b.id)).etapa ?? ""));
  assert.equal(activos, 1);
  assert.equal(arbitro.estado().enCola, 1);
  abrir();
  await esperarEstado(A.almacen, a.id, ["completado"]); await esperarEstado(B.almacen, b.id, ["completado"]);
  assert.equal(maximo, 1, "nunca dos pesados a la vez");
  assert.deepEqual([arbitro.estado().pesadosActivos, arbitro.estado().ligerosActivos, arbitro.estado().enCola], [0, 0, 0]);
  await A.cola.detener(); await B.cola.detener();
});

test("[SIMULADO] un trabajo ligero corre aunque otro motor tenga el turno pesado; uno pesado espera con motivo y es cancelable", async () => {
  const arbitro = new Arbitro({ ahora: Date.now });
  const externa = await arbitro.adquirir({ clase: "pesado", motor: "lightx2v", trabajoId: "ajeno" });
  const { cola, almacen } = await nuevaCola({ ligero: ejecutor(), pesado: ejecutor() }, { arbitro, clasificar: clasificar() });
  const l = await cola.encolar(actor, { tipo: "ligero", titulo: "L", parametros: {} });
  await esperarEstado(almacen, l.id, ["completado"]);
  const p = await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await hasta(async () => /Esperando: otro trabajo pesado usa la GPU ahora: «lightx2v»/.test((await fila(almacen, p.id)).etapa ?? ""));
  assert.doesNotMatch((await fila(almacen, p.id)).etapa ?? "", /ajeno/, "el motivo no revela trabajos de otros usuarios");
  assert.equal((await fila(almacen, p.id)).estado, "ejecutando");
  await cola.cancelar(actor, p.id);
  await esperarEstado(almacen, p.id, ["cancelado"]);
  assert.equal(arbitro.estado().enCola, 0, "la espera cancelada sale de la cola del árbitro");
  externa.liberar();
  assert.equal(arbitro.estado().pesadosActivos, 0);
  await cola.detener();
});

test("[SIMULADO] motivoEspera: libre → null; ocupado → motivo; tope de ligeros explicado", () => {
  const a = new Arbitro({ ahora: Date.now, maxLigeros: 1 });
  assert.equal(a.motivoEspera("pesado"), null);
  void a.adquirir({ clase: "ligero", motor: "ffmpeg" });
  assert.match(a.motivoEspera("ligero") ?? "", /ya hay 1 trabajos ligeros/);
  assert.equal(a.motivoEspera("pesado"), null, "un ligero no bloquea al pesado");
});

function recuperacion(o: { medir?: () => MemorySnapshot; libres?: { n: number }; perfil?: "automatico" | "economico" | "equilibrado" | "maxima-calidad-segura"; esperar?: (ms: number, s?: AbortSignal) => Promise<void> } = {}) {
  const libres = o.libres ?? { n: 0 };
  return { perfil: async () => o.perfil ?? "equilibrado", medir: async () => (o.medir ?? snap)(), liberarMotor: async () => { libres.n++; }, esperar: o.esperar ?? (async () => {}), intervaloMs: 1 };
}

test("[SIMULADO] OOM → libera el motor, espera y reintenta con éxito dentro del perfil (nivel más conservador, nota visible)", async () => {
  const niveles: (number | undefined)[] = []; const libres = { n: 0 };
  const arbitro = new Arbitro({ ahora: Date.now });
  const { cola, almacen } = await nuevaCola({ pesado: ejecutor({ comportamiento: (_t, c) => { niveles.push(c.estrategia?.level); if (niveles.length === 1) throw new Error(OOM); } }) },
    { arbitro, clasificar: clasificar(), recuperacion: recuperacion({ libres }) });
  const t = await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await esperarEstado(almacen, t.id, ["completado", "fallido"]);
  const f = await fila(almacen, t.id);
  assert.equal(f.estado, "completado");
  assert.equal(niveles.length, 2);
  assert.ok(niveles[1]! > niveles[0]!, "la segunda estrategia es más conservadora");
  assert.equal(libres.n, 1);
  assert.match(f.mensaje ?? "", /tras 1 reintento\(s\) por falta de memoria.*la calidad solicitada no cambió/);
  assert.equal(arbitro.estado().pesadosActivos, 0);
  await cola.detener();
});

test("[SIMULADO] OOM repetido: se detiene en el límite de planRetry, falla explicado y sin bucle", async () => {
  let llamadas = 0; const libres = { n: 0 };
  const arbitro = new Arbitro({ ahora: Date.now });
  const { cola, almacen } = await nuevaCola({ pesado: ejecutor({ comportamiento: () => { llamadas++; throw new Error(OOM); } }) },
    { arbitro, clasificar: clasificar(), recuperacion: recuperacion({ libres }) });
  const t = await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await esperarEstado(almacen, t.id, ["fallido", "completado", "pendiente-validacion"]);
  const f = await fila(almacen, t.id);
  assert.equal(f.estado, "fallido");
  assert.equal(llamadas, 3, "1 intento + 2 reintentos y nada más");
  assert.equal(libres.n, 3, "se libera tras cada fallo, también el último");
  assert.match(f.mensaje ?? "", /Sin memoria tras 2 reintentos automáticos/);
  assert.match(f.mensaje ?? "", /Qué puedes hacer/);
  assert.equal(arbitro.estado().pesadosActivos, 0);
  await cola.detener();
});

test("[SIMULADO] OOM cuya única salida baja la precisión fuera del perfil → «requiere decisión», sin reintentar solo", async () => {
  let llamadas = 0;
  const needs: ToolNeeds = { weightsVramMB: 20000, offloadRamMB: 4096, allowedPrecisions: ["native", "fp8"] };
  const arbitro = new Arbitro({ ahora: Date.now });
  const { cola, almacen } = await nuevaCola({ pesado: ejecutor({ comportamiento: () => { llamadas++; throw new Error(OOM); } }) },
    { arbitro, clasificar: clasificar(needs), recuperacion: recuperacion({ perfil: "maxima-calidad-segura", medir: () => snap({ vramTotalMB: 8000, vramFreeMB: 7000 }) }) });
  const t = await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await esperarEstado(almacen, t.id, ["pendiente-validacion", "fallido", "completado"]);
  const f = await fila(almacen, t.id);
  assert.equal(f.estado, "pendiente-validacion");
  assert.equal(llamadas, 1, "no se reintentó solo");
  assert.match(f.mensaje ?? "", /^Requiere tu decisión: .*perfil/);
  assert.ok(f.decision && f.decision.opciones.some((o) => o.id === "lower-precision" && o.bajaCalidad));
  assert.ok(f.decision!.opciones.some((o) => o.id === "close-other-apps" && !o.bajaCalidad));
  assert.equal(arbitro.estado().pesadosActivos, 0);
  await cola.detener();
});

test("[SIMULADO] cancelar durante la espera del reintento libera la concesión y deja el trabajo cancelado", async () => {
  let enEspera = false;
  const arbitro = new Arbitro({ ahora: Date.now });
  const esperar = (_ms: number, s?: AbortSignal) => new Promise<void>((res) => { enEspera = true; s?.addEventListener("abort", () => res(), { once: true }); });
  const { cola, almacen } = await nuevaCola({ pesado: ejecutor({ comportamiento: () => { throw new Error(OOM); } }) },
    { arbitro, clasificar: clasificar(), recuperacion: { ...recuperacion({ esperar }), medir: async () => snap({ vramFreeMB: 100, ramAvailableMB: 100 }) } });
  const t = await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await hasta(() => enEspera);
  await hasta(async () => /Esperando: la memoria debe bajar/.test((await fila(almacen, t.id)).etapa ?? ""));
  await cola.cancelar(actor, t.id);
  await esperarEstado(almacen, t.id, ["cancelado"]);
  assert.deepEqual([arbitro.estado().pesadosActivos, arbitro.estado().enCola], [0, 0]);
  await cola.detener();
});

test("[SIMULADO] apagar mientras espera el turno no deja concesiones ni esperas colgadas; el trabajo se reanuda al arrancar", async () => {
  const arbitro = new Arbitro({ ahora: Date.now });
  const externa = await arbitro.adquirir({ clase: "pesado", motor: "lightx2v" });
  const { cola, almacen } = await nuevaCola({ pesado: ejecutor() }, { arbitro, clasificar: clasificar() });
  const t = await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await hasta(() => arbitro.estado().enCola === 1);
  await cola.detener();
  assert.equal(arbitro.estado().enCola, 0);
  assert.equal((await fila(almacen, t.id)).estado, "ejecutando", "queda para recuperar() en el próximo arranque");
  externa.liberar();
  assert.equal(arbitro.estado().pesadosActivos, 0);
  assert.deepEqual(await cola.recuperar(), { reanudados: 1, fallidos: 0 });
});

test("[SIMULADO] apagar con un trabajo en marcha libera su concesión", async () => {
  const arbitro = new Arbitro({ ahora: Date.now });
  let corriendo = false;
  const { cola } = await nuevaCola({ pesado: ejecutor({ comportamiento: (_t, c) => new Promise<void>((_, rej) => { corriendo = true; c.senal.addEventListener("abort", () => rej(new Error("abortado")), { once: true }); }) }) },
    { arbitro, clasificar: clasificar() });
  await cola.encolar(actor, { tipo: "pesado", titulo: "P", parametros: {} });
  await hasta(() => corriendo);
  assert.equal(arbitro.estado().pesadosActivos, 1);
  await cola.detener();
  assert.equal(arbitro.estado().pesadosActivos, 0);
});

test("[SIMULADO] si el gancho «antes de pesado» lanza, la cola sigue y el aviso queda registrado", async () => {
  const arbitro = new Arbitro({ ahora: Date.now, antesDeConcederPesado: async () => { throw new Error("ComfyUI no responde"); } });
  const { cola, almacen } = await nuevaCola({ pesado: ejecutor() }, { arbitro, clasificar: clasificar() });
  const a = await cola.encolar(actor, { tipo: "pesado", titulo: "A", parametros: {} });
  const b = await cola.encolar(actor, { tipo: "pesado", titulo: "B", parametros: {} });
  await esperarEstado(almacen, a.id, ["completado", "fallido"]); await esperarEstado(almacen, b.id, ["completado", "fallido"]);
  assert.equal((await fila(almacen, a.id)).estado, "completado");
  assert.equal((await fila(almacen, b.id)).estado, "completado");
  assert.ok(arbitro.avisos.some((x) => /gancho previo.*ComfyUI no responde/.test(x)));
  await cola.detener();
});

test("[SIMULADO] ETA basada en evidencia: «Calculando…» sin muestras suficientes, nunca un tiempo inventado", async () => {
  let reportado = false; let abrir!: () => void; const puerta = new Promise<void>((r) => { abrir = r; });
  const { cola, almacen } = await nuevaCola({ ligero: ejecutor({ comportamiento: async (_t, c) => { c.progreso(0.1, "Paso 1"); reportado = true; await puerta; } }) },
    { arbitro: new Arbitro({ ahora: Date.now }), clasificar: clasificar() });
  const t = await cola.encolar(actor, { tipo: "ligero", titulo: "L", parametros: {} });
  await hasta(() => reportado); await pausa(30);
  assert.equal((await fila(almacen, t.id)).eta, "Calculando…");
  abrir(); await esperarEstado(almacen, t.id, ["completado"]);
  assert.equal((await fila(almacen, t.id)).eta, null);
  await cola.detener();
});

test("[SIMULADO] servicios: el gancho de liberación solo actúa al cambiar de motor y su fallo se registra sin tumbar nada", async () => {
  const datos = await mkdtemp(join(tmpdir(), "servicios-arbitro-"));
  const llamadas: string[] = [];
  const s = await crearServicios({ datos, recursos: false, liberarMotor: async (url) => { llamadas.push(url); throw new Error("sin ComfyUI"); } });
  assert.ok(s.arbitro);
  (await s.arbitro!.adquirir({ clase: "pesado", motor: "comfyui" })).liberar();
  (await s.arbitro!.adquirir({ clase: "pesado", motor: "comfyui" })).liberar();
  assert.equal(llamadas.length, 0, "comfyui → comfyui reutiliza modelos");
  (await s.arbitro!.adquirir({ clase: "pesado", motor: "lightx2v" })).liberar();
  assert.deepEqual(llamadas, ["http://127.0.0.1:8188"]);
  assert.ok(s.avisosRecursos.some((a) => /No se pudo liberar la memoria del motor \(sin ComfyUI\)/.test(a)));
  assert.equal(clasificarTipo("crear-video").clase, "pesado");
  assert.equal(clasificarTipo("recortar").clase, "ligero");
  await s.trabajos.detener();
});
