import { arch, cpus, freemem, release, totalmem, platform as osPlatform, availableParallelism } from "node:os";
import { readFile } from "node:fs/promises";
import type { GpuInfo, HardwareInfo } from "../contracts.ts";
import { getSettings } from "../settings.ts";
import { dataDir } from "../store/index.ts";
import { column, COMMAND_TIMEOUT_MS, diskOf, NVIDIA_QUERY, nvidiaSmi, numberColumn, run, statfs, type Exec, type StatFs } from "./commands.ts";

export const NO_NVIDIA_WARNING = "No se detectó una GPU NVIDIA con controlador CUDA";
// Windows informa la RAM utilizable: un equipo con 32 GB instalados suele dar unos 31 GB, así que el límite deja margen.
const MIN_RAM_MB = 30 * 1024;
const MIN_DISK_MB = 100 * 1024;
const CACHE_MS = 10 * 60_000;

export type HardwareDeps = {
  exec: Exec; statfs: StatFs; readText: (path: string) => Promise<string | null>;
  platform: NodeJS.Platform; release: string; arch: string; totalmem: number; freemem: number;
  cpus: { model: string }[]; parallelism: number; dataDir: string; modelsDir: string;
};

export function parseCudaVersion(header: string | null) {
  return header?.match(/CUDA Version:\s*([\d.]+)/i)?.[1] ?? null;
}

export function parseNvidiaGpus(csv: string | null, cudaVersion: string | null): GpuInfo[] {
  const gpus: GpuInfo[] = [];
  for (const line of (csv ?? "").split(/\r?\n/)) {
    const fields = line.split(",");
    if (fields.length < 7 || !column(fields[0])) continue;
    gpus.push({
      name: column(fields[0])!, vendor: "nvidia", vramTotalMB: numberColumn(fields[1]), driver: column(fields[5]),
      cudaVersion, computeCapability: column(fields[6]),
    });
  }
  return gpus;
}

const POWERSHELL = (script: string) => ["-NoProfile", "-NonInteractive", "-Command", script];

async function osName(deps: HardwareDeps) {
  if (deps.platform === "win32") {
    const caption = (await deps.exec("powershell.exe", POWERSHELL("(Get-CimInstance Win32_OperatingSystem).Caption"), COMMAND_TIMEOUT_MS))?.trim();
    if (caption) return caption;
    const ver = (await deps.exec("cmd", ["/c", "ver"], COMMAND_TIMEOUT_MS))?.split(/\r?\n/).map((line) => line.trim()).find(Boolean);
    if (ver) return ver;
  } else if (deps.platform === "linux") {
    const text = await deps.readText("/etc/os-release");
    const pretty = text?.match(/^PRETTY_NAME=(?:"([^"]*)"|(.*))$/m);
    const name = (pretty?.[1] ?? pretty?.[2])?.trim();
    if (name) return name;
  } else if (deps.platform === "darwin") {
    const version = (await deps.exec("sw_vers", ["-productVersion"], COMMAND_TIMEOUT_MS))?.trim();
    if (version) return `macOS ${version}`;
  }
  return `${deps.platform} ${deps.release}`;
}

const vendorOf = (name: string): GpuInfo["vendor"] => (/nvidia/i.test(name) ? "nvidia" : /amd|radeon/i.test(name) ? "amd" : /intel/i.test(name) ? "intel" : "other");

// Las GPU que nvidia-smi no ve (AMD, Intel o NVIDIA sin controlador), solo en Windows y sin AdapterRAM (limitado a 4 GB).
async function otherGpus(deps: HardwareDeps, hasNvidia: boolean): Promise<GpuInfo[]> {
  if (deps.platform !== "win32") return [];
  const output = await deps.exec("powershell.exe", POWERSHELL("Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress"), COMMAND_TIMEOUT_MS);
  if (!output?.trim()) return [];
  try {
    const parsed = JSON.parse(output);
    const rows: { Name?: string; DriverVersion?: string }[] = Array.isArray(parsed) ? parsed : [parsed];
    return rows.filter((row) => typeof row?.Name === "string" && row.Name.trim())
      .map((row) => ({ name: row.Name!.trim(), vendor: vendorOf(row.Name!), vramTotalMB: null, driver: row.DriverVersion?.trim() || null, cudaVersion: null, computeCapability: null }))
      // Las NVIDIA que nvidia-smi ya describió no se repiten.
      .filter((gpu) => !(hasNvidia && gpu.vendor === "nvidia"));
  } catch {
    return [];
  }
}

// Núcleos físicos cuando el sistema los da; si no, los hilos (no hay otra cifra real).
async function physicalCores(deps: HardwareDeps, threads: number) {
  if (deps.platform === "linux") {
    const text = await deps.readText("/proc/cpuinfo");
    const cores = [...(text ?? "").matchAll(/^physical id\s*:\s*(\d+)[^]*?^core id\s*:\s*(\d+)/gm)];
    const unique = new Set(cores.map((match) => `${match[1]}:${match[2]}`));
    if (unique.size > 0) return unique.size;
  } else if (deps.platform === "win32") {
    const output = await deps.exec("powershell.exe", POWERSHELL("(Get-CimInstance Win32_Processor | Measure-Object NumberOfCores -Sum).Sum"), COMMAND_TIMEOUT_MS);
    const cores = Number(output?.trim());
    if (Number.isInteger(cores) && cores > 0) return cores;
  }
  return threads;
}

export async function collectHardware(deps: HardwareDeps): Promise<HardwareInfo> {
  const [header, csv, name] = await Promise.all([
    nvidiaSmi(deps.exec, deps.platform, []),
    nvidiaSmi(deps.exec, deps.platform, NVIDIA_QUERY),
    osName(deps),
  ]);
  const nvidia = parseNvidiaGpus(csv, parseCudaVersion(header));
  const gpus = [...nvidia, ...(await otherGpus(deps, nvidia.length > 0))];
  const threads = deps.cpus.length || deps.parallelism;
  const paths = [...new Set([deps.dataDir, deps.modelsDir])];
  const disks = (await Promise.all(paths.map((path) => diskOf(deps.statfs, path)))).filter((disk): disk is NonNullable<typeof disk> => disk !== null);
  const ramMB = Math.round(deps.totalmem / 1024 ** 2);

  const warnings: string[] = [];
  if (nvidia.length === 0) warnings.push(NO_NVIDIA_WARNING);
  if (ramMB < MIN_RAM_MB) warnings.push("Tu equipo tiene menos de 32 GB de RAM: los modelos de vídeo grandes pueden ir muy lentos o no cargar.");
  for (const disk of disks.filter((disk) => disk.freeMB < MIN_DISK_MB)) {
    warnings.push(`Quedan menos de 100 GB libres en el disco de ${disk.path}: los modelos ocupan decenas de GB cada uno.`);
  }
  return {
    detectedAt: new Date().toISOString(),
    os: { platform: deps.platform, release: deps.release, name, arch: deps.arch },
    cpu: { model: deps.cpus[0]?.model?.trim() || "Desconocida", cores: await physicalCores(deps, threads), threads },
    ramMB, gpus, disks, warnings,
  };
}

export async function systemDeps(): Promise<HardwareDeps> {
  const settings = await getSettings();
  return {
    exec: run, statfs, readText: (path) => readFile(path, "utf8").catch(() => null),
    platform: osPlatform(), release: release(), arch: arch(), totalmem: totalmem(), freemem: freemem(),
    cpus: cpus(), parallelism: availableParallelism(), dataDir: dataDir(), modelsDir: settings.modelsDir,
  };
}

let cache: { at: number; value: HardwareInfo } | null = null;

// El hardware casi no cambia: se guarda 10 minutos. `force` vuelve a detectarlo.
export async function getHardware(force = false): Promise<HardwareInfo> {
  if (!force && cache && Date.now() - cache.at < CACHE_MS) return cache.value;
  const value = await collectHardware(await systemDeps());
  cache = { at: Date.now(), value };
  return value;
}
