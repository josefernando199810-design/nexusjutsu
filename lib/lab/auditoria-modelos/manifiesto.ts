// Manifiesto de movimientos (NO_UTIL y consolidación) y E/S de movimiento inyectable. El manifiesto se escribe ANTES de mover (estado
// «pendiente») y se actualiza tras cada movimiento (JSON atómico), de modo que un corte a mitad deja todo recuperable.
import { link, lstat, mkdir, rename, stat, unlink } from "node:fs/promises";
import { escribirJsonAtomico } from "./fsutil.ts";

/** «moviendo»: el manifiesto ya se guardó pero el rename aún no se confirmó (si hay un corte, se reconcilia mirando el disco).
 *  «restaurado-hash-distinto»: el archivo volvió a su sitio pero su SHA-256 no coincide con el del manifiesto (no es un «restaurado» limpio). */
export type EstadoMovimiento = "pendiente" | "moviendo" | "movido" | "fallo" | "restaurado" | "restaurado-hash-distinto" | "conflicto";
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
export type Manifiesto = {
  version: 1; id: string; tipo: "no-util" | "consolidacion"; creado: string; aplicado: string | null; movimientos: Movimiento[]; observaciones: string[]; scripts: { powershell: string; node: string } | null;
  /** Consolidación: copias verificadas en el destino (los originales NO se apartan salvo opción explícita). */
  copias?: { de: string; a: string; sha256: string; originalConservado: boolean; motivo: string | null }[];
};

export type IoMover = {
  stat(ruta: string): Promise<{ size: number; mtimeMs: number } | null>;
  existe(ruta: string): Promise<boolean>;
  mkdirp(ruta: string): Promise<void>;
  /** Mueve en el MISMO volumen SIN sobrescribir (link atómico + unlink; si no hay enlaces, rename). Nunca copia: un EXDEV se propaga como error. */
  rename(de: string, a: string): Promise<void>;
};
export const ioMoverReal: IoMover = {
  async stat(r) { try { const s = await stat(r); return s.isFile() ? { size: s.size, mtimeMs: s.mtimeMs } : null; } catch { return null; } },
  async existe(r) { try { await lstat(r); return true; } catch { return false; } },
  async mkdirp(r) { await mkdir(r, { recursive: true }); },
  rename: (a, b) => moverSinSobrescribir(a, b),
};

export type FsMover = { link(de: string, a: string): Promise<void>; unlink(r: string): Promise<void>; rename(de: string, a: string): Promise<void>; stat(r: string): Promise<{ ino: number; size: number }> };
const fsMoverReal: FsMover = { link, unlink, rename, stat: async (r) => { const s = await stat(r); return { ino: s.ino, size: s.size }; } };
const SIN_ENLACES = new Set(["EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"]);
/**
 * Cierra el TOCTOU «existe → rename»: `link(origen, destino)` es atómico y FALLA si el destino existe (nunca pisa nada). Después se quita el
 * nombre antiguo con `unlink` solo si ambos nombres son el mismo archivo (inode y tamaño); si no, se retira únicamente el enlace nuevo y se
 * conserva el origen. Sin soporte de enlaces (FAT/exFAT: EPERM/ENOTSUP) se cae a `rename` (riesgo aceptado y documentado: ventana mínima
 * entre la comprobación previa y el rename). Jamás copia + borra.
 */
export async function moverSinSobrescribir(de: string, a: string, fs: FsMover = fsMoverReal): Promise<void> {
  try { await fs.link(de, a); }
  catch (e) {
    const c = (e as NodeJS.ErrnoException).code;
    if (c && SIN_ENLACES.has(c)) { await fs.rename(de, a); return; }
    throw e; // EEXIST (destino ocupado), EXDEV (otra unidad), ENOENT…: nada se tocó
  }
  const [o, n] = await Promise.all([fs.stat(de), fs.stat(a)]);
  if (o.ino !== n.ino || o.size !== n.size) { await fs.unlink(a).catch(() => undefined); throw new Error("El enlace creado no coincide con el origen (inode/tamaño): se conserva el origen y se retira solo el enlace nuevo."); }
  await fs.unlink(de);
}

/**
 * Reconcilia estados «pendiente»/«moviendo» con lo que hay realmente en el disco tras un corte entre el rename y el guardado del manifiesto:
 * existe rutaNueva y no rutaOriginal → «movido»; existe rutaOriginal y no rutaNueva → «pendiente»; existen ambos → se deja «moviendo» (el
 * archivo está a salvo en los dos sitios; no se toca nada). Devuelve los ids cambiados. No mueve ningún archivo.
 */
export async function reconciliarManifiesto(m: Manifiesto, io: Pick<IoMover, "existe">): Promise<{ id: string; de: EstadoMovimiento; a: EstadoMovimiento }[]> {
  const cambios: { id: string; de: EstadoMovimiento; a: EstadoMovimiento }[] = [];
  for (const x of m.movimientos) {
    if (x.estado !== "pendiente" && x.estado !== "moviendo") continue;
    const [nueva, orig] = await Promise.all([io.existe(x.rutaNueva), io.existe(x.rutaOriginal)]);
    const a: EstadoMovimiento | null = nueva && !orig ? "movido" : orig && !nueva ? "pendiente" : null;
    if (a && a !== x.estado) { cambios.push({ id: x.id, de: x.estado, a }); x.estado = a; if (a === "movido") x.error = null; }
    else if (!a && nueva && orig) x.error = "Existen la ruta original y la nueva (corte a mitad de un movimiento): no se toca nada.";
  }
  return cambios;
}
export const guardarManifiesto = (ruta: string, m: Manifiesto): Promise<void> => escribirJsonAtomico(ruta, m);

const q = (s: string): string => `'${s.replace(/'/g, "''")}'`;
export const comandoPowerShell = (nueva: string, original: string): string => `New-Item -ItemType Directory -Force -Path (Split-Path -Parent ${q(original)}) | Out-Null; Move-Item -LiteralPath ${q(nueva)} -Destination ${q(original)}`;
