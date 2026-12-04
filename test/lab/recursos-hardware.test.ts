// Pruebas SIMULADAS de lib/lab/recursos/hardware.ts (salidas de nvidia-smi y valores inventados; no miden GPU ni Windows reales).
import test from "node:test";
import assert from "node:assert/strict";
import { construirInventario, cpuLoadPct, detectarCambiosHardware, externalVramMB, inventarioASnapshot, parseNvidiaAppsCsv, parseNvidiaGpuCsv, readCpuRam, readDisk, type OsLike, type Runner, type StatFs } from "../../lib/lab/recursos/hardware.ts";

const GPU_CSV = "NVIDIA GeForce RTX 5070 Ti, 16303, 1200, 14900, 45, 3, 572.83, 12.0\n";
const MB = 1048576;
const fakeOs = (totalGB: number, freeGB: number): OsLike => ({ cpus: () => Array.from({ length: 16 }, () => ({ model: "AMD Ryzen 7 7800X3D 8-Core Processor " })), totalmem: () => totalGB * 1024 * MB, freemem: () => freeGB * 1024 * MB });
const statfsOk: StatFs = async (p) => ({ bavail: p.includes("tmp") ? 100000 : 500000, bsize: 4096, blocks: 1000000 });

function runnerFalso(gpu = GPU_CSV, apps = "No running processes found\n") {
  const llamadas: { cmd: string; args: string[] }[] = [];
  const runner: Runner = async (cmd, args) => { llamadas.push({ cmd, args }); return args.some((a) => a.startsWith("--query-gpu")) ? gpu : apps; };
  return { runner, llamadas };
}

test("[simulado] parseNvidiaGpuCsv lee los 8 campos y tolera N/A", () => {
  const [g] = parseNvidiaGpuCsv(GPU_CSV);
  assert.equal(g.name, "NVIDIA GeForce RTX 5070 Ti");
  assert.deepEqual([g.vramTotalMB, g.vramUsedMB, g.vramFreeMB, g.tempC, g.utilPct], [16303, 1200, 14900, 45, 3]);
  assert.equal(g.driverVersion, "572.83"); assert.equal(g.computeCap, "12.0");
  const [h] = parseNvidiaGpuCsv("GPU X, 8000, 100, 7900, [N/A], [Not Supported], 550.1, [N/A]");
  assert.equal(h.tempC, null); assert.equal(h.utilPct, null); assert.equal(h.computeCap, null);
  assert.deepEqual(parseNvidiaGpuCsv("basura\n\n,,,"), []);
  assert.deepEqual(parseNvidiaGpuCsv(null), []);
});

test("[simulado] parseNvidiaAppsCsv: procesos, N/A de WDDM y salida vacía", () => {
  const procs = parseNvidiaAppsCsv("4242, C:\\Program Files\\Blender\\blender.exe, 3500\n5150, chrome.exe, [N/A]\n");
  assert.equal(procs.length, 2);
  assert.equal(procs[0].usedMemoryMB, 3500); assert.equal(procs[1].usedMemoryMB, null);
  assert.deepEqual(parseNvidiaAppsCsv("No running processes found"), []);
  assert.deepEqual(parseNvidiaAppsCsv(""), []);
  assert.deepEqual(parseNvidiaAppsCsv("abc, x, 1\n-3, y, 2"), []);
});

test("[simulado] externalVramMB excluye los PID propios y cuenta los desconocidos", () => {
  const procs = parseNvidiaAppsCsv("100, comfy.exe, 9000\n200, blender.exe, 3000\n300, chrome.exe, [N/A]");
  assert.deepEqual(externalVramMB(procs, [100]), { usedMB: 3000, unknownCount: 1 });
  assert.deepEqual(externalVramMB(procs), { usedMB: 12000, unknownCount: 1 });
});

test("[simulado] construirInventario usa el runner con argumentos en array y sin ejecutar nada real", async () => {
  const { runner, llamadas } = runnerFalso(GPU_CSV, "200, blender.exe, 3000");
  const inv = await construirInventario({ runner, statfs: statfsOk, rutaTemporal: "D:/tmp", rutaSalida: "D:/salida", os: fakeOs(32, 20), ahora: () => 1234 });
  assert.equal(llamadas.length, 2);
  for (const l of llamadas) { assert.equal(l.cmd, "nvidia-smi"); assert.ok(Array.isArray(l.args)); assert.ok(l.args.every((a) => a.startsWith("--"))); }
  assert.ok(llamadas[0].args[0].includes("name,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu,driver_version,compute_cap"));
  assert.ok(llamadas[1].args[0].includes("--query-compute-apps=pid,process_name,used_memory"));
  assert.equal(inv.tomadoEn, 1234);
  assert.equal(inv.gpu?.vramTotalMB, 16303);
  assert.equal(inv.cpu.ramTotalMB, 32768); assert.equal(inv.cpu.logicalCores, 16); assert.equal(inv.cpu.cpuModel, "AMD Ryzen 7 7800X3D 8-Core Processor");
  assert.equal(inv.procesosExternosGpu.length, 1);
  assert.equal(inv.discoTemporal?.freeMB, Math.floor((100000 * 4096) / MB));
  assert.deepEqual(inv.avisos, []);
});

test("[simulado] construirInventario degrada con avisos si nvidia-smi o statfs fallan", async () => {
  const runner: Runner = async () => { throw new Error("no encontrado"); };
  const statfs: StatFs = async () => { throw new Error("EACCES"); };
  const inv = await construirInventario({ runner, statfs, rutaTemporal: "X:/t", rutaSalida: "X:/s", os: fakeOs(32, 20) });
  assert.equal(inv.gpu, null); assert.equal(inv.discoTemporal, null);
  assert.equal(inv.avisos.length, 4);
  assert.ok(inv.avisos.every((a) => /No se pud/.test(a)));
  const s = inventarioASnapshot(inv);
  assert.equal(s.vramTotalMB, null); assert.equal(s.modelsDiskFreeMB, null);
});

test("[simulado] detectarCambiosHardware reutiliza hardwareChanges: RAM 32 -> 64 y GPU nueva", async () => {
  const base = { statfs: statfsOk, rutaTemporal: "D:/tmp", rutaSalida: "D:/s" };
  const a = await construirInventario({ ...base, runner: runnerFalso().runner, os: fakeOs(32, 20) });
  const igual = await construirInventario({ ...base, runner: runnerFalso().runner, os: fakeOs(32, 8) });
  assert.deepEqual(detectarCambiosHardware(a, igual), []); // la RAM libre no cuenta como cambio
  const ram = await construirInventario({ ...base, runner: runnerFalso().runner, os: fakeOs(64, 50) });
  const cambiosRam = detectarCambiosHardware(a, ram);
  assert.equal(cambiosRam.length, 1); assert.match(cambiosRam[0], /RAM instalada cambió de 32 GB a 64 GB/);
  const nueva = await construirInventario({ ...base, runner: runnerFalso("NVIDIA GeForce RTX 6090, 32768, 0, 32768, 40, 0, 600.1, 13.0").runner, os: fakeOs(32, 20) });
  const cambiosGpu = detectarCambiosHardware(a, nueva);
  assert.ok(cambiosGpu.some((c) => /GPU cambió/.test(c))); assert.ok(cambiosGpu.some((c) => /VRAM dedicada cambió/.test(c)));
});

test("[simulado] cpuLoadPct, readCpuRam y readDisk con bigint", async () => {
  const t0 = [{ times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }], t1 = [{ times: { user: 300, nice: 0, sys: 100, idle: 1600, irq: 0 } }];
  assert.equal(cpuLoadPct(t0, t1), 25);
  assert.equal(cpuLoadPct(t0, t0), null);
  assert.equal(readCpuRam(fakeOs(32, 10)).ramFreeMB, 10240);
  const r = await readDisk(async () => ({ bavail: 1000n, bsize: 4096n, blocks: 2000n }), "C:/x");
  assert.equal(r.disk?.freeMB, Math.floor((1000 * 4096) / MB)); assert.equal(r.error, null);
  const e = await readDisk(async () => { throw new Error("boom"); }, "C:/x");
  assert.equal(e.disk, null); assert.match(e.error ?? "", /«C:\/x»/);
});
