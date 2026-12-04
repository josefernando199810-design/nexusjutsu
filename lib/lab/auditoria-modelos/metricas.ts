// Muestreo de recursos durante un caso, cada 500 ms: VRAM y temperatura de GPU (nvidia-smi, con argumentos FIJOS y sin shell) y memoria
// del proceso del motor (RSS por PID: /proc en Linux; PowerShell Get-Process en Windows) o, sin PID, memoria libre del sistema.
// Sin sensor → null (nunca se inventa un valor). Todo inyectable: las pruebas usan sensores falsos; nvidia-smi y PowerShell reales
// quedan «pendiente de Windows/GPU».
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import os from "node:os";

export type MuestraRecursos = { vramMB: number | null; tempGpuC: number | null; ramProcesoMB: number | null; ramSistemaUsadaMB: number | null };
export type Sensor = () => Promise<Partial<MuestraRecursos>>;
export type ResumenRecursos = { muestras: number; vramMaxMB: number | null; tempGpuMaxC: number | null; ramProcesoMaxMB: number | null; ramSistemaMaxMB: number | null; sensores: { gpu: boolean; ramProceso: boolean } };

const ejecutarFijo = (prog: string, args: string[], timeoutMs = 3000): Promise<string | null> => new Promise((ok) => {
  try { execFile(prog, args, { timeout: timeoutMs, windowsHide: true, shell: false, encoding: "utf8", maxBuffer: 64 * 1024 }, (e, out) => ok(e ? null : String(out))); } catch { ok(null); }
});

/** nvidia-smi: «memory.used [MiB], temperature.gpu» de la GPU 0 (el motor usa una sola). Sin nvidia-smi → {} . */
export const sensorNvidiaSmi: Sensor = async () => {
  const out = await ejecutarFijo("nvidia-smi", ["--query-gpu=memory.used,temperature.gpu", "--format=csv,noheader,nounits"]);
  const m = out ? /^\s*(\d+)\s*,\s*(\d+)/.exec(out) : null;
  return m ? { vramMB: Number(m[1]), tempGpuC: Number(m[2]) } : {};
};
export const sensorMemoriaSistema: Sensor = async () => ({ ramSistemaUsadaMB: Math.round((os.totalmem() - os.freemem()) / 1048576) });
export function sensorMemoriaProceso(pid: number): Sensor {
  if (!Number.isInteger(pid) || pid <= 0) return async () => ({});
  return async () => {
    if (process.platform === "linux") {
      try { const m = /VmRSS:\s+(\d+) kB/.exec(await readFile(`/proc/${pid}/status`, "utf8")); return m ? { ramProcesoMB: Math.round(Number(m[1]) / 1024) } : {}; } catch { return {}; }
    }
    if (process.platform === "win32") {
      const out = await ejecutarFijo("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Process -Id ${pid}).WorkingSet64`]);
      const n = out ? Number(out.trim()) : NaN;
      return Number.isFinite(n) ? { ramProcesoMB: Math.round(n / 1048576) } : {};
    }
    return {};
  };
}

export class Muestreador {
  private muestras: MuestraRecursos[] = [];
  private t: ReturnType<typeof setInterval> | null = null;
  private enCurso = false;
  private sensores: Sensor[];
  private cadaMs: number;
  constructor(sensores: Sensor[], cadaMs = 500) { this.sensores = sensores; this.cadaMs = cadaMs; }
  private async tomar(): Promise<void> {
    if (this.enCurso) return;
    this.enCurso = true;
    try {
      const m: MuestraRecursos = { vramMB: null, tempGpuC: null, ramProcesoMB: null, ramSistemaUsadaMB: null };
      for (const s of this.sensores) { try { Object.assign(m, await s()); } catch { /* sensor roto: queda null */ } }
      this.muestras.push(m);
    } finally { this.enCurso = false; }
  }
  iniciar(): void { void this.tomar(); this.t = setInterval(() => void this.tomar(), this.cadaMs); }
  async detener(): Promise<ResumenRecursos> {
    if (this.t) clearInterval(this.t);
    this.t = null;
    await this.tomar();
    const max = (k: keyof MuestraRecursos): number | null => { const v = this.muestras.map((m) => m[k]).filter((x): x is number => typeof x === "number"); return v.length ? Math.max(...v) : null; };
    return {
      muestras: this.muestras.length, vramMaxMB: max("vramMB"), tempGpuMaxC: max("tempGpuC"), ramProcesoMaxMB: max("ramProcesoMB"), ramSistemaMaxMB: max("ramSistemaUsadaMB"),
      sensores: { gpu: this.muestras.some((m) => m.vramMB !== null), ramProceso: this.muestras.some((m) => m.ramProcesoMB !== null) },
    };
  }
}
