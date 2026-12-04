// Manifiesto de movimientos (NO_UTIL y consolidación) y E/S de movimiento inyectable. El manifiesto se escribe ANTES de mover (estado
// «pendiente») y se actualiza tras cada movimiento (JSON atómico), de modo que un corte a mitad deja todo recuperable.
import { lstat, mkdir, rename, stat } from "node:fs/promises";
import { escribirJsonAtomico } from "./fsutil.ts";

export type EstadoMovimiento = "pendiente" | "movido" | "fallo" | "restaurado" | "conflicto";
export type Movimiento = {
  id: string;
  tipo: "no-util" | "consolidacion";
  categoria: string;
  carpeta: string;
  ubicacionId: string;
  raizUnidad: string;
  rutaOriginal: string;
  rutaNueva: string;
  tamano: number;
  mtimeMs: number;
  sha256: string | null;
  motivo: string;
  dependencias: { requiere: string[]; requeridoPor: string[] };
  /** Consolidación: ruta de la copia verificada en el destino. */
  copiaEn: string | null;
  estado: EstadoMovimiento;
  error: string | null;
  comandoRestaurar: { powershell: string; node: string };
};
export type Manifiesto = { version: 1; id: string; tipo: "no-util" | "consolidacion"; creado: string; aplicado: string | null; movimientos: Movimiento[]; observaciones: string[]; scripts: { powershell: string; node: string } | null };

export type IoMover = {
  stat(ruta: string): Promise<{ size: number; mtimeMs: number } | null>;
  existe(ruta: string): Promise<boolean>;
  mkdirp(ruta: string): Promise<void>;
  /** rename en el MISMO volumen. Nunca copia: un EXDEV se propaga como error. */
  rename(de: string, a: string): Promise<void>;
};
export const ioMoverReal: IoMover = {
  async stat(r) { try { const s = await stat(r); return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null; } catch { return null; } },
  async existe(r) { try { await lstat(r); return true; } catch { return false; } },
  async mkdirp(r) { await mkdir(r, { recursive: true }); },
  rename: (a, b) => rename(a, b),
};
export const guardarManifiesto = (ruta: string, m: Manifiesto): Promise<void> => escribirJsonAtomico(ruta, m);

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
export const comandoPowerShell = (nueva: string, original: string): string => `New-Item -ItemType Directory -Force -Path (Split-Path -Parent ${q(original)}) | Out-Null; Move-Item -LiteralPath ${q(nueva)} -Destination ${q(original)}`;
