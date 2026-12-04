// Identificador de VOLUMEN (disco/partición) para reconocer una unidad aunque Windows le cambie la letra.
// Windows: número de serie del volumen con un comando FIJO, sin shell y sin texto del usuario: `cmd.exe /d /c vol X:` (la letra se
// valida con /^[A-Za-z]$/ antes de componer el argumento) y, si falla, el GUID con PowerShell
// (`(Get-Volume -DriveLetter X).UniqueId`, también con letra validada). La salida se interpreta con expresiones que no dependen
// del idioma. Linux/nube/mac: `stat().dev` (huella DÉBIL: puede cambiar entre arranques; solo orienta, nunca decide sola).
// Todo es inyectable (`ejecutar`, `statDev`, `plataforma`) y se prueba con simulación: no se ejecuta ningún comando real en las pruebas.
// Dependencias: solo node:*. Por verificar en el PC real: salida de `vol` en otros idiomas y de Get-Volume en unidades extraíbles.
import { execFile } from "node:child_process";
import { stat } from "node:fs/promises";

export type HuellaVolumen = {
  origen: "windows-serie" | "windows-guid" | "dev" | "ninguna";
  /** Valor del identificador (null si no se pudo obtener). */
  id: string | null;
  /** true = huella débil (no basta para reconocer un disco). */
  debil: boolean;
};
export const SIN_HUELLA: HuellaVolumen = { origen: "ninguna", id: null, debil: true };

export type SalidaComando = { stdout: string; codigo: number };
/** Ejecuta un programa FIJO con argumentos fijos (sin shell). Nunca recibe texto libre del usuario. */
export type EjecutarFijo = (programa: string, args: readonly string[], opciones: { timeoutMs: number }) => Promise<SalidaComando>;

export type DepsVolumen = {
  plataforma?: NodeJS.Platform;
  ejecutar?: EjecutarFijo;
  statDev?: (ruta: string) => Promise<number | null>;
  timeoutMs?: number;
};

/** Ruta absoluta de los programas del sistema (`%SystemRoot%\System32`), para que Windows no busque antes un `cmd.exe` o
 * `powershell.exe` en la carpeta de trabajo. Sin `SystemRoot` válido (o fuera de Windows) se deja el nombre tal cual. */
export function rutaProgramaSistema(programa: string, systemRoot = process.env.SystemRoot): string {
  if (!systemRoot || !/^[A-Za-z]:\\[^"%!<>|?*]*$/.test(systemRoot)) return programa;
  const base = systemRoot.replace(/\\+$/, "") + "\\System32\\";
  if (programa === "cmd.exe") return base + "cmd.exe";
  if (programa === "powershell.exe") return base + "WindowsPowerShell\\v1.0\\powershell.exe";
  return programa;
}
const ejecutarReal: EjecutarFijo = (programa, args, { timeoutMs }) => new Promise((resolver) => {
  execFile(process.platform === "win32" ? rutaProgramaSistema(programa) : programa, [...args], { timeout: timeoutMs, windowsHide: true, shell: false, encoding: "utf8", maxBuffer: 64 * 1024 }, (err, stdout) => {
    const codigo = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
    resolver({ stdout: String(stdout ?? ""), codigo });
  });
});
const statDevReal = async (ruta: string): Promise<number | null> => { try { return (await stat(ruta)).dev; } catch { return null; } };

/** Letra de unidad de una ruta de Windows («E:\Modelos» → «E»), o null. Solo A-Z. */
export function letraDeUnidad(ruta: string): string | null {
  const m = /^([A-Za-z]):(?:[\\/]|$)/.exec(ruta);
  return m ? m[1].toUpperCase() : null;
}

/** «Volume Serial Number is 1A2B-3C4D» (o su traducción): el patrón XXXX-XXXX no depende del idioma. */
export function analizarSalidaVol(stdout: string): string | null {
  const m = /\b([0-9A-F]{4}-[0-9A-F]{4})\b/i.exec(stdout);
  return m ? m[1].toUpperCase() : null;
}
/** UniqueId de Get-Volume: \\?\Volume{GUID}\ */
export function analizarSalidaGuid(stdout: string): string | null {
  const m = /Volume\{([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\}/i.exec(stdout);
  return m ? m[1].toLowerCase() : null;
}

export async function obtenerIdVolumen(ruta: string, deps: DepsVolumen = {}): Promise<HuellaVolumen> {
  const plataforma = deps.plataforma ?? process.platform;
  const timeoutMs = deps.timeoutMs ?? 5000;
  if (plataforma === "win32") {
    const letra = letraDeUnidad(ruta);
    if (!letra) return SIN_HUELLA; // UNC, dispositivo o ruta relativa: no se ejecuta nada
    const ejecutar = deps.ejecutar ?? ejecutarReal;
    try {
      const r = await ejecutar("cmd.exe", ["/d", "/c", "vol", `${letra}:`], { timeoutMs });
      const serie = r.codigo === 0 ? analizarSalidaVol(r.stdout) : null;
      if (serie) return { origen: "windows-serie", id: serie, debil: false };
    } catch { /* se prueba PowerShell */ }
    try {
      const r = await ejecutar("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-Volume -DriveLetter ${letra}).UniqueId`], { timeoutMs });
      const guid = r.codigo === 0 ? analizarSalidaGuid(r.stdout) : null;
      if (guid) return { origen: "windows-guid", id: guid, debil: false };
    } catch { /* sin identificador */ }
    return SIN_HUELLA;
  }
  const dev = await (deps.statDev ?? statDevReal)(ruta);
  return dev === null ? SIN_HUELLA : { origen: "dev", id: String(dev), debil: true };
}
