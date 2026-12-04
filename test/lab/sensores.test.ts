// Pruebas de recursos/sensores.ts: salidas de nvidia-smi SIMULADAS, sin nvidia-smi (todo null, nunca inventado), sensores de CPU
// Linux sobre un árbol /sys falso REAL en disco, Windows «sin sensor», umbrales adaptativos, avisos y bloqueo con histéresis.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { avisosDe, crearSupervisor, erroresMemoriaDe, leerTempCpu, NOTA_SIN_SENSOR_WINDOWS, NVIDIA_SENSORES_ARGS, obtenerGestor, parsearSensoresNvidia, umbralesPara, type GestorTolerante, type LecturaSensores } from "../../lib/lab/recursos/sensores.ts";

const sinGpu = async () => { throw new Error("spawn nvidia-smi ENOENT"); };
const statfsOk = async (p: string) => ({ bavail: p.includes("lleno") ? 100 : 50_000_000, bsize: 4096, blocks: 100_000_000 });
const cpusConCarga = (idle: number[]) => { let i = 0; return () => [{ model: "AMD Ryzen 7 7800X3D 8-Core Processor", times: { user: 100 * (i + 1), nice: 0, sys: 0, idle: idle[Math.min(i++, idle.length - 1)], irq: 0 } }]; };
const osFalso = (idle = [0, 50, 100]) => ({ cpus: cpusConCarga(idle), totalmem: () => 32 * 1024 ** 3, freemem: () => 8 * 1024 ** 3 });
const dormirYa = async () => {};

test("parsearSensoresNvidia: consulta exacta, campos N/A son null y se elige la GPU con más VRAM", () => {
  assert.deepEqual(NVIDIA_SENSORES_ARGS, ["--query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw", "--format=csv,noheader,nounits"]);
  assert.deepEqual(parsearSensoresNvidia("71, 38, 5120, 16303, 212.45\n"), { tempC: 71, utilPct: 38, vramUsadaMB: 5120, vramTotalMB: 16303, potenciaW: 212.45 });
  assert.deepEqual(parsearSensoresNvidia("65, 10, 900, 16303, [N/A]"), { tempC: 65, utilPct: 10, vramUsadaMB: 900, vramTotalMB: 16303, potenciaW: null });
  assert.equal(parsearSensoresNvidia("40, 5, 100, 4096, 20\n70, 90, 8000, 16303, 200")?.vramTotalMB, 16303);
  assert.equal(parsearSensoresNvidia("[N/A], [N/A], [N/A], [N/A], [N/A]"), null);
  assert.equal(parsearSensoresNvidia(""), null);
  assert.equal(parsearSensoresNvidia("basura sin comas"), null);
  assert.equal(parsearSensoresNvidia("999, 5, 100, 4096, 20")?.tempC, null, "una temperatura absurda se descarta");
});

async function arbolSys(): Promise<{ raiz: string; limpiar: () => Promise<void> }> {
  const raiz = await mkdtemp(join(tmpdir(), "nx-sys-"));
  const hw = join(raiz, "hwmon", "hwmon3");
  await mkdir(hw, { recursive: true });
  await writeFile(join(hw, "name"), "k10temp\n");
  await writeFile(join(hw, "temp1_input"), "52750\n"); await writeFile(join(hw, "temp1_label"), "Tctl\n");
  await writeFile(join(hw, "temp2_input"), "49000\n"); await writeFile(join(hw, "temp2_label"), "Tdie\n");
  const otro = join(raiz, "hwmon", "hwmon1"); await mkdir(otro, { recursive: true });
  await writeFile(join(otro, "name"), "nvme\n"); await writeFile(join(otro, "temp1_input"), "99000\n");
  return { raiz, limpiar: () => rm(raiz, { recursive: true, force: true }) };
}

test("temperatura de CPU: Linux (k10temp, Tdie antes que Tctl, ignora nvme), thermal_zone, Windows y sin sensor", async () => {
  const t = await arbolSys();
  try {
    const m = await leerTempCpu({ plataforma: "linux", raizSys: t.raiz });
    assert.equal(m.valor, 49); assert.match(m.fuente!, /hwmon:k10temp \(Tdie\)/);
    // solo thermal_zone
    const z = await mkdtemp(join(tmpdir(), "nx-sys2-"));
    await mkdir(join(z, "thermal", "thermal_zone0"), { recursive: true });
    await writeFile(join(z, "thermal", "thermal_zone0", "type"), "x86_pkg_temp\n"); await writeFile(join(z, "thermal", "thermal_zone0", "temp"), "61000\n");
    const m2 = await leerTempCpu({ plataforma: "linux", raizSys: z });
    assert.equal(m2.valor, 61); assert.match(m2.fuente!, /thermal_zone/);
    await rm(z, { recursive: true, force: true });
    // vacío: sin sensor
    const vacio = await mkdtemp(join(tmpdir(), "nx-sys3-"));
    const m3 = await leerTempCpu({ plataforma: "linux", raizSys: vacio });
    assert.equal(m3.valor, null); assert.equal(m3.fuente, null); assert.match(m3.nota!, /No se encontró/);
    await rm(vacio, { recursive: true, force: true });
  } finally { await t.limpiar(); }
  const w = await leerTempCpu({ plataforma: "win32" });
  assert.equal(w.valor, null); assert.equal(w.nota, NOTA_SIN_SENSOR_WINDOWS); assert.match(w.nota!, /LibreHardwareMonitor/);
  // fuente externa documentada para Windows (inyectada): solo entonces hay valor
  assert.equal((await leerTempCpu({ plataforma: "win32", externo: async () => 58 })).valor, 58);
  assert.equal((await leerTempCpu({ plataforma: "win32", externo: async () => { throw new Error("sin servidor"); } })).valor, null);
  assert.equal((await leerTempCpu({ plataforma: "win32", externo: async () => 500 })).valor, null, "valor absurdo: sin sensor");
});

test("supervisor con nvidia-smi simulado: medidas con fuente, RAM, carga de CPU, discos y ubicación desconectada sin consultar", async () => {
  const llamadas: string[] = [];
  const sup = crearSupervisor({
    runner: async (cmd, args) => { llamadas.push(`${cmd} ${args[0]}`); return args[0].startsWith("--query-compute-apps") ? "4242, python.exe, [N/A]\n" : "72, 41, 6000, 16303, 230.5\n"; },
    statfs: async (p) => { llamadas.push(`statfs ${p}`); return statfsOk(p); },
    plataforma: "linux", os: osFalso(), fsSensor: { listar: async () => [], leer: async () => null }, dormir: dormirYa,
    gestor: () => null, gpuNombre: "NVIDIA GeForce RTX 5070 Ti",
    ubicaciones: async () => [{ id: "datos", etiqueta: "Datos", ruta: "/datos", conectada: true }, { id: "ext", etiqueta: "SSD externo", ruta: "/ext", conectada: false }, { id: "ssd", etiqueta: "SSD interno", ruta: "/ssd", conectada: null }],
    ahora: () => 1_000,
  });
  const l = await sup.leer();
  assert.equal(l.gpu.tempC.valor, 72); assert.equal(l.gpu.tempC.fuente, "nvidia-smi");
  assert.equal(l.gpu.potenciaW.valor, 230.5); assert.equal(l.gpu.vramTotalMB.valor, 16303);
  assert.equal(l.cpu.tempC.valor, null); assert.equal(l.cpu.tempC.fuente, null);
  assert.equal(l.cpu.cargaPct.valor, 67); // lecturas: total 100 → 250 (+150) con idle 0 → 50 (+50): 1 - 50/150 = 67 %
  assert.equal(l.ram.totalMB.valor, 32768); assert.equal(l.ram.usadaMB.valor, 24576);
  assert.equal(l.procesosGpu[0].processName, "python.exe"); assert.equal(l.procesosGpu[0].usedMemoryMB, null);
  const ext = l.discos.find((d) => d.id === "ext")!;
  assert.equal(ext.conectada, false); assert.equal(ext.libreMB.valor, null);
  assert.ok(!llamadas.includes("statfs /ext"), "una ubicación desconectada no se consulta");
  assert.ok(llamadas.includes("statfs /ssd") && llamadas.includes("statfs /datos"));
  assert.ok(l.discos.find((d) => d.id === "ssd")!.libreMB.valor! > 100_000);
  assert.equal(l.gestor.disponible, false);
});

test("sin nvidia-smi: todas las medidas de GPU son null, sin fuente y con nota; nada inventado", async () => {
  const sup = crearSupervisor({ runner: sinGpu, statfs: statfsOk, plataforma: "win32", os: osFalso(), dormir: dormirYa, gestor: () => null, ubicaciones: async () => [], ahora: () => 5 });
  const l = await sup.leer();
  for (const m of [l.gpu.tempC, l.gpu.utilPct, l.gpu.vramUsadaMB, l.gpu.vramTotalMB, l.gpu.potenciaW, l.cpu.tempC]) { assert.equal(m.valor, null); assert.equal(m.fuente, null); }
  assert.match(l.gpu.nota!, /Sin sensor de GPU/);
  assert.match(l.cpu.tempC.nota!, /LibreHardwareMonitor/);
  assert.deepEqual(l.procesosGpu, []);
  assert.deepEqual(l.avisos.filter((a) => /gpu|cpu-temp/.test(a.id)), [], "sin sensor no hay avisos de temperatura");
  assert.equal(l.bloqueoPesados.activo, false);
  assert.equal(l.ram.usadaMB.valor !== null, true, "la RAM sí se mide (node:os)");
});

test("umbrales adaptativos: por defecto, portátil, RAM grande, sobrescritura y valores inválidos", () => {
  const base = umbralesPara({ gpuNombre: "NVIDIA GeForce RTX 5070 Ti", ramTotalMB: 32768 }).umbrales;
  assert.equal(base.gpuAvisoC, 83); assert.equal(base.gpuBloqueoC, 88); assert.equal(base.porValidar, true);
  assert.ok(Math.abs(base.ramAvisoPct - 90.6) < 0.2);
  assert.equal(umbralesPara({ gpuNombre: "NVIDIA GeForce RTX 4070 Laptop GPU" }).umbrales.gpuBloqueoC, 85);
  assert.ok(umbralesPara({ ramTotalMB: 65536 }).umbrales.ramAvisoPct > base.ramAvisoPct, "con más RAM la reserva relativa es menor");
  assert.equal(umbralesPara({}, { gpuAvisoC: 80, gpuBloqueoC: 86 }).umbrales.gpuBloqueoC, 86);
  const mal = umbralesPara({}, { gpuAvisoC: 90, gpuBloqueoC: 85, discoAvisoMB: "abc" });
  assert.equal(mal.umbrales.gpuBloqueoC, 88); assert.ok(mal.errores.length >= 2);
  assert.ok(umbralesPara({}, { gpuBloqueoC: 120 }).errores.length >= 1, "un bloqueo a 120 °C no protegería nada");
});

test("bloqueo de pesados: ≥ 88 °C pide al gestor, histéresis hasta ≤ 80 °C, sin sensor no cambia nada, gestor sin soporte", async () => {
  const pedidos: (string | null)[] = [];
  const gestor: GestorTolerante = { estado: () => ({ motores: [] }), bloquearPesados: (m) => { pedidos.push(m); } };
  let temp: number | null = 70;
  const sup = crearSupervisor({
    runner: async (_c, a) => (a[0].startsWith("--query-compute-apps") ? "" : temp === null ? "[N/A], 1, 1, 16303, 1" : `${temp}, 90, 9000, 16303, 280`),
    statfs: statfsOk, plataforma: "linux", os: osFalso(), dormir: dormirYa, fsSensor: { listar: async () => [], leer: async () => null },
    gestor: () => gestor, ubicaciones: async () => [], ahora: () => 1,
  });
  const paso = async (t: number | null) => { temp = t; return sup.leer(); };
  assert.equal((await paso(70)).bloqueoPesados.activo, false);
  const a = await paso(84);
  assert.equal(a.bloqueoPesados.activo, false); assert.ok(a.avisos.some((x) => x.id === "gpu-temp-aviso" && x.nivel === "aviso"));
  const b = await paso(88);
  assert.equal(b.bloqueoPesados.activo, true); assert.equal(b.bloqueoPesados.accion, "bloqueado"); assert.equal(pedidos.length, 1); assert.match(pedidos[0]!, /88 °C/);
  assert.ok(b.avisos.some((x) => x.id === "gpu-temp-bloqueo" && x.nivel === "critico"));
  assert.equal((await paso(85)).bloqueoPesados.activo, true, "histéresis: sigue bloqueado por encima de 80");
  assert.equal(pedidos.length, 1, "no se repite el pedido");
  assert.equal((await paso(null)).bloqueoPesados.activo, true, "sin sensor no se levanta el bloqueo");
  const c = await paso(79);
  assert.equal(c.bloqueoPesados.activo, false); assert.equal(c.bloqueoPesados.accion, "reanudado"); assert.deepEqual(pedidos, [pedidos[0], null]);

  // gestor que no ofrece bloquearPesados: se informa «no-soportado» (no se simula)
  const sin = crearSupervisor({ runner: async (_c, a) => (a[0].startsWith("--query-compute-apps") ? "" : "90, 99, 9000, 16303, 300"), statfs: statfsOk, plataforma: "linux", os: osFalso(), dormir: dormirYa, fsSensor: { listar: async () => [], leer: async () => null }, gestor: () => ({ estado: () => ({ motores: [] }) }), ubicaciones: async () => [] });
  const l = await sin.leer();
  assert.equal(l.bloqueoPesados.activo, true); assert.equal(l.bloqueoPesados.accion, "no-soportado");
});

test("gestor: se obtiene de s.gestorRecursos o de globalThis; motores activos, bloqueados y errores de memoria", async () => {
  const g: GestorTolerante = { estado: () => ({ motores: [{ id: "comfy", nombre: "ComfyUI", estado: "en-uso", trabajosActivos: 1 }, { id: "ollama", nombre: "Asistente", estado: "cargado" }, { id: "rife", estado: "bloqueado" }, { id: "x", estado: "descargado" }], historial: [{ en: 5, motor: "comfy", tipo: "error", motivo: "CUDA out of memory al cargar" }, { motor: "a", tipo: "cargando", motivo: "ok" }] }) };
  assert.equal(obtenerGestor({ gestorRecursos: g }), g);
  const simbolo = Symbol.for("nexusjutsu.arbitro");
  assert.equal(obtenerGestor({}, { [simbolo]: g }), g);
  assert.equal(obtenerGestor({}, {}), null);
  assert.equal(obtenerGestor({ gestorRecursos: { sinEstado: true } }, {}), null);
  const sup = crearSupervisor({ runner: sinGpu, statfs: statfsOk, plataforma: "linux", os: osFalso(), dormir: dormirYa, fsSensor: { listar: async () => [], leer: async () => null }, gestor: () => g, ubicaciones: async () => [] });
  const l = await sup.leer();
  assert.deepEqual(l.motoresActivos.map((m) => m.id), ["comfy", "ollama"]);
  assert.deepEqual(l.motoresBloqueados.map((m) => m.id), ["rife"]);
  assert.equal(l.erroresMemoria.length, 1); assert.match(l.erroresMemoria[0].texto, /out of memory/);
  assert.ok(l.avisos.some((a) => a.id === "motor-bloqueado:rife") && l.avisos.some((a) => a.id === "errores-memoria"));
  assert.equal(erroresMemoriaDe([{ motivo: "todo bien" }]).length, 0);
});

test("avisosDe: RAM, VRAM y disco por umbral (lectura fabricada)", () => {
  const m = (valor: number | null) => ({ valor, fuente: valor === null ? null : "t" });
  const l = { umbrales: umbralesPara({ ramTotalMB: 32768 }).umbrales, gpu: { tempC: m(60), vramUsadaMB: m(16000), vramTotalMB: m(16303) }, cpu: { tempC: m(96) }, ram: { usadaMB: m(31900), totalMB: m(32768) }, discos: [{ id: "d", etiqueta: "Disco D", libreMB: m(3000) }], motoresBloqueados: [], erroresMemoria: [] } as unknown as LecturaSensores;
  const ids = avisosDe(l).map((a) => a.id);
  assert.deepEqual(ids.sort(), ["cpu-temp-critica", "disco-critico:d", "ram-alta", "vram-alta"].sort());
});
