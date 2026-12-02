import { execFile } from "node:child_process";
import { statfs as nodeStatfs } from "node:fs/promises";
import { dirname } from "node:path";

// Ejecuta un programa con tiempo límite; null si no existe, falla o no responde.
export type Exec = (file: string, args: string[], timeoutMs: number) => Promise<string | null>;
export type StatFs = (path: string) => Promise<{ bsize: number; blocks: number; bavail: number }>;

export const run: Exec = (file, args, timeoutMs) =>
  new Promise((resolve) => {
    try {
      execFile(file, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : String(stdout)));
    } catch {
      resolve(null);
    }
  });

const SYSTEM_ROOT = process.env.SystemRoot || "C:\\Windows";
export const WINDOWS_NVIDIA_SMI = `${SYSTEM_ROOT}\\System32\\nvidia-smi.exe`;
// Controladores antiguos lo instalan aquí en vez de en System32.
export const WINDOWS_NVIDIA_SMI_LEGACY = `${process.env.ProgramW6432 || process.env.ProgramFiles || "C:\\Program Files"}\\NVIDIA Corporation\\NVSMI\\nvidia-smi.exe`;
export const NVIDIA_QUERY = ["--query-gpu=name,memory.total,memory.used,utilization.gpu,temperature.gpu,driver_version,compute_cap", "--format=csv,noheader,nounits"];
export const COMMAND_TIMEOUT_MS = 5000;

// En Windows, solo por ruta absoluta (System32 y la carpeta NVSMI de controladores antiguos): un nombre suelto se busca
// también en la carpeta actual y en el PATH, donde otro programa podría dejar su propio nvidia-smi.exe. En Linux, del PATH.
export async function nvidiaSmi(exec: Exec, platform: NodeJS.Platform, args: string[], timeoutMs = COMMAND_TIMEOUT_MS) {
  if (platform !== "win32") return exec("nvidia-smi", args, timeoutMs);
  const output = await exec(WINDOWS_NVIDIA_SMI, args, timeoutMs);
  return output !== null ? output : exec(WINDOWS_NVIDIA_SMI_LEGACY, args, timeoutMs);
}

// statfs sobre la carpeta o, si aún no existe, sobre su ancestro más cercano que sí exista.
export const statfs: StatFs = async (path) => {
  let current = path;
  for (;;) {
    try {
      const { bsize, blocks, bavail } = await nodeStatfs(current);
      return { bsize: Number(bsize), blocks: Number(blocks), bavail: Number(bavail) };
    } catch (error) {
      const parent = dirname(current);
      if (parent === current) throw error;
      current = parent;
    }
  }
};

export async function diskOf(stat: StatFs, path: string) {
  try {
    const { bsize, blocks, bavail } = await stat(path);
    return { path, freeMB: Math.floor((bavail * bsize) / 1024 ** 2), totalMB: Math.floor((blocks * bsize) / 1024 ** 2) };
  } catch {
    return null;
  }
}

// Una columna de nvidia-smi: "[N/A]" o vacío significan que no se pudo leer.
export function column(value: string | undefined) {
  const text = value?.trim();
  return !text || /^\[?(n\/a|not supported|unknown error)\]?$/i.test(text) ? null : text;
}

export function numberColumn(value: string | undefined) {
  const text = column(value);
  const number = text === null ? NaN : Number(text);
  return Number.isFinite(number) ? number : null;
}
