import type { EngineStatus, ResourceUsage } from "../contracts.ts";
import { getEngineStatus } from "../engine/status.ts";
import { diskOf, numberColumn, nvidiaSmi } from "./commands.ts";
import { systemDeps, type HardwareDeps } from "./hardware.ts";

export const USAGE_QUERY = ["--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu", "--format=csv,noheader,nounits"];
const USAGE_TIMEOUT_MS = 3000;

export function parseNvidiaUsage(csv: string | null): NonNullable<ResourceUsage["gpu"]> | null {
  const fields = csv?.split(/\r?\n/).find((line) => line.trim())?.split(",");
  if (!fields || fields.length < 4) return null;
  return { utilPct: numberColumn(fields[0]), vramUsedMB: numberColumn(fields[1]), vramTotalMB: numberColumn(fields[2]), tempC: numberColumn(fields[3]) };
}

export type UsageDeps = HardwareDeps & { engine?: () => Promise<EngineStatus>; timeoutMs?: number };

const STOPPED: EngineStatus = { state: "stopped", message: null, version: null, url: null };

// Sin caché, y con tiempo límite global: una lectura lenta no puede colgar la petición.
export async function collectUsage(deps: UsageDeps): Promise<ResourceUsage> {
  const timeoutMs = deps.timeoutMs ?? USAGE_TIMEOUT_MS;
  const within = async <T>(task: Promise<T>, fallback: T) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([task.catch(() => fallback), new Promise<T>((resolve) => { timer = setTimeout(resolve, timeoutMs, fallback); })]);
    } finally {
      clearTimeout(timer);
    }
  };
  const [csv, disk, engine] = await Promise.all([
    within(nvidiaSmi(deps.exec, deps.platform, USAGE_QUERY, timeoutMs), null),
    within(diskOf(deps.statfs, deps.modelsDir), null),
    within((deps.engine ?? getEngineStatus)(), STOPPED),
  ]);
  const totalMB = Math.round(deps.totalmem / 1024 ** 2);
  return {
    at: new Date().toISOString(),
    gpu: parseNvidiaUsage(csv),
    ram: { usedMB: totalMB - Math.round(deps.freemem / 1024 ** 2), totalMB },
    disk,
    engine,
  };
}

export async function getUsage(): Promise<ResourceUsage> {
  return collectUsage(await systemDeps());
}
