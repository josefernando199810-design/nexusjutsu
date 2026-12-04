// Pruebas SIMULADAS de lib/lab/recursos/monitor.ts (lecturas y reloj inventados; sin temporizadores reales ni GPU real).
import test from "node:test";
import assert from "node:assert/strict";
import { MonitorRecursos, pendientePorSegundo, type MuestraRecursos, type ResultadoMuestreo } from "../../lib/lab/recursos/monitor.ts";
import { RESERVAS_POR_DEFECTO } from "../../lib/lab/recursos/reservas.ts";

const base = (t: number, o: Partial<MuestraRecursos> = {}): MuestraRecursos => ({ t, ramUsadaMB: 12000, ramTotalMB: 32768, vramUsadaMB: 6000, vramTotalMB: 16000, gpuTempC: 60, discoTemporalLibreMB: 100000, ...o });

function monitorCon(muestras: MuestraRecursos[], extra: Record<string, unknown> = {}) {
  let i = 0;
  const m = new MonitorRecursos({ ahora: () => muestras[Math.min(i, muestras.length - 1)].t, leer: () => muestras[i++], reservas: { ...RESERVAS_POR_DEFECTO }, ...extra });
  return { m, correr: async (): Promise<ResultadoMuestreo> => { let r!: ResultadoMuestreo; for (let k = 0; k < muestras.length; k++) r = await m.muestrear(); return r; } };
}

test("[simulado] pendientePorSegundo", () => {
  assert.equal(pendientePorSegundo([{ t: 0, v: 0 }]), null);
  assert.equal(pendientePorSegundo([{ t: 0, v: 100 }, { t: 1000, v: 300 }, { t: 2000, v: 500 }]), 200);
  assert.equal(pendientePorSegundo([{ t: 0, v: 5 }, { t: 0, v: 7 }]), null);
});

test("[simulado] estable: continuar y sin avisos", async () => {
  const { correr } = monitorCon(Array.from({ length: 8 }, (_, i) => base(i * 1000)));
  const r = await correr();
  assert.equal(r.recomendacion, "continuar"); assert.deepEqual(r.avisos, []);
});

test("[simulado] la ventana conserva solo las últimas N muestras", async () => {
  const { m, correr } = monitorCon(Array.from({ length: 10 }, (_, i) => base(i * 1000)), { ventana: 4 });
  await correr();
  assert.equal(m.ventana.length, 4); assert.equal(m.ventana[0].t, 6000);
});

test("[simulado] VRAM subiendo hacia el límite: recomienda pausar tras el paso actual (no matar)", async () => {
  const { correr } = monitorCon(Array.from({ length: 6 }, (_, i) => base(i * 1000, { vramUsadaMB: 8000 + i * 200 })));
  const r = await correr();
  assert.equal(r.recomendacion, "pausar-tras-paso-actual");
  assert.equal(r.avisos[0].tipo, "vram-subiendo"); assert.match(r.avisos[0].mensaje, /pausar tras el paso actual/);
});

test("[simulado] una subida lenta de VRAM no dispara la pausa", async () => {
  const { correr } = monitorCon(Array.from({ length: 6 }, (_, i) => base(i * 1000, { vramUsadaMB: 8000 + i * 5 })));
  assert.equal((await correr()).recomendacion, "continuar");
});

test("[simulado] VRAM por encima del 95 % es crítica de inmediato", async () => {
  const { correr } = monitorCon([base(0, { vramUsadaMB: 15500 })]);
  const r = await correr();
  assert.equal(r.recomendacion, "pausar-tras-paso-actual"); assert.match(r.avisos[0].mensaje, /VRAM está al 97 %/);
});

test("[simulado] RAM casi llena pausa; RAM subiendo solo advierte", async () => {
  const llena = await monitorCon([base(0, { ramUsadaMB: 32000 })]).correr();
  assert.equal(llena.recomendacion, "pausar-tras-paso-actual"); assert.equal(llena.avisos[0].tipo, "ram-alta");
  const sube = await monitorCon(Array.from({ length: 6 }, (_, i) => base(i * 1000, { ramUsadaMB: 20000 + i * 200 }))).correr();
  assert.equal(sube.avisos[0].nivel, "advertencia"); assert.equal(sube.recomendacion, "continuar");
});

test("[simulado] temperatura: un pico breve no pausa; sostenida sí, y se reanuda con histéresis", async () => {
  const pico = monitorCon([base(0, { gpuTempC: 60 }), base(10_000, { gpuTempC: 90 }), base(20_000, { gpuTempC: 61 })]);
  assert.equal((await pico.correr()).recomendacion, "continuar");

  const serie = [...Array.from({ length: 8 }, (_, i) => base(i * 10_000, { gpuTempC: 85 })), base(80_000, { gpuTempC: 80 }), base(90_000, { gpuTempC: 74 })];
  const { m } = monitorCon(serie);
  const res: ResultadoMuestreo[] = [];
  for (let i = 0; i < serie.length; i++) res.push(await m.muestrear());
  assert.equal(res[7].recomendacion, "pausar-tras-paso-actual"); // 70 s sostenidos a 85 °C
  assert.match(res[7].avisos[0].mensaje, /No se cambia ningún límite/);
  assert.equal(res[8].recomendacion, "pausar-tras-paso-actual"); // 80 °C: aún por encima de 75
  assert.equal(res[9].recomendacion, "continuar"); // 74 °C: reanuda
});

test("[simulado] disco temporal agotándose por tendencia y por debajo del mínimo", async () => {
  const tendencia = await monitorCon(Array.from({ length: 6 }, (_, i) => base(i * 1000, { discoTemporalLibreMB: 25000 - i * 100 }))).correr();
  assert.equal(tendencia.avisos[0].tipo, "disco-agotandose"); assert.equal(tendencia.recomendacion, "pausar-tras-paso-actual");
  const holgado = await monitorCon(Array.from({ length: 6 }, (_, i) => base(i * 1000, { discoTemporalLibreMB: 90000 - i * 100 }))).correr();
  assert.equal(holgado.recomendacion, "continuar");
  const bajo = await monitorCon([base(0, { discoTemporalLibreMB: 5000 })]).correr();
  assert.match(bajo.avisos[0].mensaje, /Queda poco disco temporal/);
});

test("[simulado] valores nulos (sin GPU o sin lectura de disco) no producen avisos", async () => {
  const r = await monitorCon([base(0, { vramUsadaMB: null, vramTotalMB: null, gpuTempC: null, discoTemporalLibreMB: null })]).correr();
  assert.deepEqual(r.avisos, []);
});

test("[simulado] guarda el pico de RAM/VRAM/temperatura por trabajo", async () => {
  const datos = [base(0, { ramUsadaMB: 10000, vramUsadaMB: 5000, gpuTempC: 50 }), base(1000, { ramUsadaMB: 14000, vramUsadaMB: 11000, gpuTempC: 70 }), base(2000, { ramUsadaMB: 9000, vramUsadaMB: 6000, gpuTempC: 65 })];
  const { m } = monitorCon(datos);
  m.iniciarTrabajo("t1");
  await m.muestrear(); await m.muestrear();
  m.iniciarTrabajo("t2"); // empieza más tarde: no ve el pico anterior
  await m.muestrear();
  assert.deepEqual(m.finalizarTrabajo("t1"), { trabajoId: "t1", ramMaxMB: 14000, vramMaxMB: 11000, tempMaxC: 70, muestras: 3 });
  assert.deepEqual(m.finalizarTrabajo("t2"), { trabajoId: "t2", ramMaxMB: 9000, vramMaxMB: 6000, tempMaxC: 65, muestras: 1 });
  assert.equal(m.finalizarTrabajo("t1"), null);
});

test("[simulado] iniciar usa un planificador inyectado y no solapa lecturas lentas", async () => {
  let latido!: () => void; let cancelado = false; let lecturas = 0; let liberarLectura!: () => void;
  const m = new MonitorRecursos({ ahora: () => 0, reservas: { ...RESERVAS_POR_DEFECTO }, leer: () => { lecturas++; return new Promise<MuestraRecursos>((res) => { liberarLectura = () => res(base(0)); }); } });
  const resultados: ResultadoMuestreo[] = [];
  m.iniciar((cb) => { latido = cb; return () => { cancelado = true; }; }, (r) => resultados.push(r));
  latido(); latido(); // el segundo latido llega con la lectura en curso
  assert.equal(lecturas, 1);
  liberarLectura(); await new Promise((r) => setImmediate(r));
  assert.equal(resultados.length, 1);
  latido(); assert.equal(lecturas, 2);
  m.parar(); assert.equal(cancelado, true);
});
