// Detección de hardware inyectable (Fase 5, recursos).
// Qué hace: parsers PUROS de la salida de nvidia-smi (GPU y procesos externos en la GPU), lectura de CPU/RAM desde un objeto
//   compatible con node:os, espacio libre en disco por ruta (statfs inyectado) y construcción de un InventarioHardware. Detecta
//   cambios (RAM 32 -> 64 GB, GPU nueva) reutilizando hardwareChanges de snapshot.ts. NUNCA ejecuta nada por su cuenta: todo
//   comando pasa por un `runner(cmd, args)` inyectado y los argumentos son siempre un array (sin shell).
// Al integrarse: el runner real sería lib/system/commands.ts (exec/nvidiaSmi) y statfs sería fs.promises.statfs; el inventario
//   alimentaría el snapshot (inventarioASnapshot) que consumen perfiles.ts y admision.ts. Solo lectura; no toca BIOS, voltajes
//   ni límites eléctricos o térmicos.
// Falta verificar: la salida real de nvidia-smi en Windows con la RTX 5070 Ti (en WDDM used_memory de los procesos suele ser
//   [N/A]; aquí se trata como desconocido), y statfs en volúmenes de Windows. Las pruebas usan datos simulados.

import os from "node:os";
import { buildSnapshot, hardwareChanges, type MemorySnapshot } from "./snapshot.ts";

export type Runner = (cmd: string, args: string[]) => Promise<string>;

export const NVIDIA_GPU_ARGS = ["--query-gpu=name,memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu,driver_version,compute_cap", "--format=csv,noheader,nounits"];
export const NVIDIA_APPS_ARGS = ["--query-compute-apps=pid,process_name,used_memory", "--format=csv,noheader,nounits"];

export type GpuInfo = {
  name: string; vramTotalMB: number; vramUsedMB: number; vramFreeMB: number;
  tempC: number | null; utilPct: number | null; driverVersion: string | null; computeCap: string | null;
};
export type GpuProcess = { pid: number; processName: string; usedMemoryMB: number | null }; // null = el controlador no lo informa

const num = (field: string | undefined) => {
  const value = field?.trim();
  if (!value || /n\/a|not supported|\[/i.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};
const text = (field: string | undefined) => {
  const value = field?.trim();
  return value && !/n\/a|not supported|\[/i.test(value) ? value : null;
};

export function parseNvidiaGpuCsv(csv: string | null | undefined): GpuInfo[] {
  const gpus: GpuInfo[] = [];
  for (const line of (csv ?? "").split(/\r?\n/)) {
    const f = line.split(",");
    if (f.length < 4) continue;
    const name = f[0].trim(), total = num(f[1]), used = num(f[2]), free = num(f[3]);
    if (!name || total === null || used === null || free === null || total <= 0) continue;
    gpus.push({ name, vramTotalMB: total, vramUsedMB: used, vramFreeMB: free, tempC: num(f[4]), utilPct: num(f[5]), driverVersion: text(f[6]), computeCap: text(f[7]) });
  }
  return gpus;
}

// "No running processes found" (o salida vacía) = ningún proceso de cómputo.
export function parseNvidiaAppsCsv(csv: string | null | undefined): GpuProcess[] {
  const procs: GpuProcess[] = [];
  for (const line of (csv ?? "").split(/\r?\n/)) {
    const f = line.split(",");
    if (f.length < 2) continue;
    const pid = num(f[0]);
    if (pid === null || !Number.isInteger(pid) || pid <= 0) continue;
    procs.push({ pid, processName: f[1].trim() || "desconocido", usedMemoryMB: num(f[2]) });
  }
  return procs;
}

// Procesos de la GPU que NO son nuestros (no se matan jamás: solo se descuentan y se espera).
export function externalGpuProcesses(procs: GpuProcess[], ownPids: number[] = []): GpuProcess[] {
  return procs.filter((p) => !ownPids.includes(p.pid));
}
export function externalVramMB(procs: GpuProcess[], ownPids: number[] = []): { usedMB: number; unknownCount: number } {
  let usedMB = 0, unknownCount = 0;
  for (const p of externalGpuProcesses(procs, ownPids)) {
    if (p.usedMemoryMB === null) unknownCount += 1; else usedMB += p.usedMemoryMB;
  }
  return { usedMB, unknownCount };
}

export type NvidiaReading<T> = { value: T; error: string | null };
export async function readGpus(runner: Runner): Promise<NvidiaReading<GpuInfo[]>> {
  try { return { value: parseNvidiaGpuCsv(await runner("nvidia-smi", [...NVIDIA_GPU_ARGS])), error: null }; }
  catch (error) { return { value: [], error: `No se pudo consultar la GPU con nvidia-smi: ${errorText(error)}` }; }
}
export async function readGpuProcesses(runner: Runner): Promise<NvidiaReading<GpuProcess[]>> {
  try { return { value: parseNvidiaAppsCsv(await runner("nvidia-smi", [...NVIDIA_APPS_ARGS])), error: null }; }
  catch (error) { return { value: [], error: `No se pudieron consultar los procesos de la GPU: ${errorText(error)}` }; }
}
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

// ---- CPU y RAM (compatible con node:os) ----
export type OsLike = { cpus(): { model: string; times?: { user: number; nice: number; sys: number; idle: number; irq: number } }[]; totalmem(): number; freemem(): number };
export type CpuRamInfo = { cpuModel: string | null; logicalCores: number; ramTotalMB: number; ramFreeMB: number };

export function readCpuRam(source: OsLike = os): CpuRamInfo {
  const cpus = source.cpus();
  return { cpuModel: cpus[0]?.model?.trim() || null, logicalCores: cpus.length, ramTotalMB: Math.round(source.totalmem() / 1048576), ramFreeMB: Math.round(source.freemem() / 1048576) };
}

type CpuTimes = { user: number; nice: number; sys: number; idle: number; irq: number };
const sumTimes = (cpus: { times?: CpuTimes }[]) => cpus.reduce((acc, c) => {
  const t = c.times; if (!t) return acc;
  return { idle: acc.idle + t.idle, total: acc.total + t.user + t.nice + t.sys + t.idle + t.irq };
}, { idle: 0, total: 0 });
// Carga de CPU entre dos lecturas de os.cpus(); null si no hay datos comparables.
export function cpuLoadPct(prev: { times?: CpuTimes }[], next: { times?: CpuTimes }[]): number | null {
  const a = sumTimes(prev), b = sumTimes(next);
  const total = b.total - a.total;
  if (!(total > 0)) return null;
  return Math.round(Math.min(100, Math.max(0, (1 - (b.idle - a.idle) / total) * 100)));
}

// ---- Disco ----
export type StatFsResult = { bavail: number | bigint; bsize: number | bigint; blocks: number | bigint };
export type StatFs = (path: string) => Promise<StatFsResult>;
export type DiskInfo = { path: string; freeMB: number; totalMB: number };

export async function readDisk(statfs: StatFs, path: string): Promise<{ disk: DiskInfo | null; error: string | null }> {
  try {
    const r = await statfs(path);
    const bsize = Number(r.bsize);
    return { disk: { path, freeMB: Math.floor((Number(r.bavail) * bsize) / 1048576), totalMB: Math.floor((Number(r.blocks) * bsize) / 1048576) }, error: null };
  } catch (error) {
    return { disk: null, error: `No se pudo leer el espacio libre de «${path}»: ${errorText(error)}` };
  }
}

// ---- Inventario ----
export type InventarioHardware = {
  tomadoEn: number;
  gpus: GpuInfo[]; gpu: GpuInfo | null; // gpu = la de mayor VRAM (la que usa el motor)
  cpu: CpuRamInfo;
  procesosGpu: GpuProcess[]; procesosExternosGpu: GpuProcess[];
  discoTemporal: DiskInfo | null; discoSalida: DiskInfo | null;
  avisos: string[];
};

export type DependenciasInventario = {
  runner: Runner; statfs: StatFs; rutaTemporal: string; rutaSalida: string;
  os?: OsLike; ahora?: () => number; ownPids?: number[]; cargaCpuPct?: number | null;
};

export async function construirInventario(deps: DependenciasInventario): Promise<InventarioHardware> {
  const avisos: string[] = [];
  const [gpuRead, procRead, temp, salida] = await Promise.all([readGpus(deps.runner), readGpuProcesses(deps.runner), readDisk(deps.statfs, deps.rutaTemporal), readDisk(deps.statfs, deps.rutaSalida)]);
  for (const e of [gpuRead.error, procRead.error, temp.error, salida.error]) if (e) avisos.push(e);
  if (!gpuRead.error && gpuRead.value.length === 0) avisos.push("nvidia-smi no devolvió ninguna GPU con VRAM dedicada.");
  const gpus = gpuRead.value;
  const gpu = [...gpus].sort((a, b) => b.vramTotalMB - a.vramTotalMB)[0] ?? null;
  return {
    tomadoEn: (deps.ahora ?? Date.now)(), gpus, gpu, cpu: readCpuRam(deps.os ?? os),
    procesosGpu: procRead.value, procesosExternosGpu: externalGpuProcesses(procRead.value, deps.ownPids),
    discoTemporal: temp.disk, discoSalida: salida.disk, avisos,
  };
}

// Instantánea de memoria (snapshot.ts) a partir del inventario; reutiliza buildSnapshot.
export function inventarioASnapshot(inv: InventarioHardware, cargaCpuPct: number | null = null): MemorySnapshot {
  return buildSnapshot({
    ramUsableMB: inv.cpu.ramTotalMB, ramAvailableMB: inv.cpu.ramFreeMB, gpuName: inv.gpu?.name ?? null,
    nvidia: inv.gpu ? { vramTotalMB: inv.gpu.vramTotalMB, vramUsedMB: inv.gpu.vramUsedMB, vramFreeMB: inv.gpu.vramFreeMB, tempC: inv.gpu.tempC, utilPct: inv.gpu.utilPct } : null,
    cpuLoadPct: cargaCpuPct, modelsDiskFreeMB: inv.discoTemporal?.freeMB ?? null,
  });
}

// Cambios de hardware entre dos inventarios (ampliación de RAM, GPU nueva, nuevo controlador).
export function detectarCambiosHardware(prev: InventarioHardware, next: InventarioHardware): string[] {
  const reasons = hardwareChanges(inventarioASnapshot(prev), inventarioASnapshot(next));
  const d0 = prev.gpu?.driverVersion ?? null, d1 = next.gpu?.driverVersion ?? null;
  if (d0 !== d1 && prev.gpu && next.gpu) reasons.push(`El controlador de la GPU cambió de ${d0 ?? "?"} a ${d1 ?? "?"}. Conviene volver a medir.`);
  return reasons;
}
