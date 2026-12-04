// Instantánea de memoria del equipo (Fase 5.1).
// Qué hace: separa SIN mezclar RAM del sistema y VRAM de la GPU (sufijos RamMB / VramMB), redondea la RAM utilizable que
//   informa el SO a la clase instalada (31,1 GB -> 32), interpreta la salida de nvidia-smi y detecta cambios de hardware.
// Al integrarse: reutilizar lib/system/hardware.ts (HardwareInfo.ramMB = RAM utilizable, GpuInfo.vramTotalMB) y
//   lib/system/commands.ts (nvidiaSmi/exec) para obtener los datos; aquí todo llega por parámetro (inyección).
// Falta verificar: la salida real de nvidia-smi en Windows con la RTX 5070 Ti; la carga de CPU y la memoria compartida de
//   GPU (Windows) las tendría que medir el integrador. Las pruebas usan datos simulados.

export type MemorySnapshot = {
  ramInstalledNominalGB: number | null; // RAM física instalada (clase nominal), derivada de la utilizable
  ramUsableMB: number; // RAM utilizable que reporta el SO
  ramAvailableMB: number; // RAM disponible ahora
  gpuName: string | null;
  vramTotalMB: number | null; // VRAM dedicada total (null = sin GPU / desconocida)
  vramFreeMB: number | null; // VRAM dedicada libre ahora (ya descuenta a otros procesos)
  gpuSharedUsedMB: number | null; // memoria compartida de GPU en uso, si se conoce
  cpuLoadPct: number | null;
  gpuTempC: number | null;
  modelsDiskFreeMB: number | null; // espacio libre del disco de modelos
};

const RAM_CLASSES_GB = [4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256, 384, 512];

// Windows informa menos de lo instalado (31,1 GB en 32). Se redondea hacia la clase igual o superior más cercana.
export function nominalRamClassGB(usableMB: number): number | null {
  if (!Number.isFinite(usableMB) || usableMB <= 0) return null;
  const gb = usableMB / 1024;
  for (const cls of RAM_CLASSES_GB) if (gb <= cls * 1.02) return cls; // 2 % de tolerancia por redondeos
  return Math.ceil(gb);
}

export type NvidiaMemorySample = { vramTotalMB: number; vramUsedMB: number; vramFreeMB: number; tempC: number | null; utilPct: number | null };

const num = (field: string | undefined) => {
  const value = field?.trim();
  if (!value || /n\/a|not supported|\[/i.test(value)) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

// `nvidia-smi --query-gpu=memory.total,memory.used,memory.free,temperature.gpu,utilization.gpu --format=csv,noheader,nounits`
export function parseNvidiaMemoryCsv(csv: string | null): NvidiaMemorySample[] {
  const samples: NvidiaMemorySample[] = [];
  for (const line of (csv ?? "").split(/\r?\n/)) {
    const fields = line.split(",");
    if (fields.length < 3) continue;
    const total = num(fields[0]), used = num(fields[1]), free = num(fields[2]);
    if (total === null || used === null || free === null || total <= 0) continue;
    samples.push({ vramTotalMB: total, vramUsedMB: used, vramFreeMB: free, tempC: num(fields[3]), utilPct: num(fields[4]) });
  }
  return samples;
}

export type SnapshotInput = {
  ramUsableMB: number; ramAvailableMB: number; gpuName?: string | null; nvidia?: NvidiaMemorySample | null;
  gpuSharedUsedMB?: number | null; cpuLoadPct?: number | null; modelsDiskFreeMB?: number | null;
};

export function buildSnapshot(input: SnapshotInput): MemorySnapshot {
  const gpu = input.nvidia ?? null;
  return {
    ramInstalledNominalGB: nominalRamClassGB(input.ramUsableMB),
    ramUsableMB: input.ramUsableMB, ramAvailableMB: input.ramAvailableMB,
    gpuName: input.gpuName ?? null,
    vramTotalMB: gpu?.vramTotalMB ?? null, vramFreeMB: gpu?.vramFreeMB ?? null,
    gpuSharedUsedMB: input.gpuSharedUsedMB ?? null, cpuLoadPct: input.cpuLoadPct ?? null,
    gpuTempC: gpu?.tempC ?? null, modelsDiskFreeMB: input.modelsDiskFreeMB ?? null,
  };
}

const vramClassGB = (vramTotalMB: number | null) => (vramTotalMB === null ? null : Math.round(vramTotalMB / 1024));

// Huella estable: clase de RAM + GPU + clase de VRAM. No incluye valores que varían (RAM/VRAM libre, carga).
export function hardwareFingerprint(snapshot: MemorySnapshot): string {
  return `ram:${snapshot.ramInstalledNominalGB ?? "?"}|gpu:${snapshot.gpuName?.trim().toLowerCase() ?? "ninguna"}|vram:${vramClassGB(snapshot.vramTotalMB) ?? "?"}`;
}

export function hardwareChanges(prev: MemorySnapshot, next: MemorySnapshot): string[] {
  const reasons: string[] = [];
  if (prev.ramInstalledNominalGB !== next.ramInstalledNominalGB) reasons.push(`La RAM instalada cambió de ${prev.ramInstalledNominalGB ?? "?"} GB a ${next.ramInstalledNominalGB ?? "?"} GB.`);
  if ((prev.gpuName?.trim().toLowerCase() ?? null) !== (next.gpuName?.trim().toLowerCase() ?? null)) reasons.push(`La GPU cambió de ${prev.gpuName ?? "ninguna"} a ${next.gpuName ?? "ninguna"}.`);
  if (vramClassGB(prev.vramTotalMB) !== vramClassGB(next.vramTotalMB)) reasons.push(`La VRAM dedicada cambió de ${vramClassGB(prev.vramTotalMB) ?? "?"} GB a ${vramClassGB(next.vramTotalMB) ?? "?"} GB.`);
  return reasons;
}

export const hardwareChanged = (prev: MemorySnapshot, next: MemorySnapshot) => hardwareChanges(prev, next).length > 0;
