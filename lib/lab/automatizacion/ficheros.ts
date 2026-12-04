// Carpetas vigiladas — operaciones de disco seguras: qué ignorar, copiar con sha256 y mover SIN sobrescribir ni borrar.
// Nunca se ejecuta ni se interpreta un archivo de la carpeta; solo se lee como bytes. Los enlaces simbólicos no se siguen.
import { createHash } from "node:crypto";
import { link, lstat, mkdir, open, rename, rm, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import { abrirArchivoRegular } from "../importador/rutas.ts";

const SUFIJOS_TEMPORALES = [".part", ".crdownload", ".tmp", ".temp", ".partial", ".download", ".filepart", ".swp", ".lock", ".lnk"];
const NOMBRES_SISTEMA = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);

/** Motivo (español) por el que un nombre se ignora siempre (temporal, oculto, de sistema), o null si puede ser candidato. */
export function motivoIgnorado(nombre: string): string | null {
  const n = nombre.toLowerCase();
  if (nombre.startsWith(".")) return "archivo oculto";
  if (nombre.startsWith("~$")) return "temporal de Office";
  if (nombre.endsWith("~")) return "copia temporal";
  if (NOMBRES_SISTEMA.has(n)) return "archivo de sistema";
  if (SUFIJOS_TEMPORALES.some((s) => n.endsWith(s))) return "descarga o copia en curso";
  return null;
}
export const extensionDe = (nombre: string): string => extname(nombre).toLowerCase();

export class ErrorArchivoInestable extends Error {
  constructor(m: string) { super(m); this.name = "ErrorArchivoInestable"; }
}
const BLOQUEO = new Set(["EBUSY", "EPERM", "EACCES", "ETXTBSY", "EAGAIN"]);

/**
 * Copia `origen` a `destino` (se crea nuevo: flag «wx») calculando el sha256 y devuelve también la cabecera (16 bytes).
 * Solo archivos regulares; si el archivo crece por encima de `maxBytes` o cambia de tamaño mientras se lee, se borra la copia.
 * Un archivo bloqueado por otro programa (típico en Windows mientras se escribe) lanza ErrorArchivoInestable.
 */
export async function copiarConHash(origen: string, destino: string, maxBytes: number): Promise<{ sha256: string; bytes: number; cabecera: Uint8Array }> {
  let fh;
  try { fh = await abrirArchivoRegular(origen); } catch (e) {
    if (BLOQUEO.has((e as NodeJS.ErrnoException).code ?? "")) throw new ErrorArchivoInestable("El archivo está en uso por otro programa.");
    throw e;
  }
  const hash = createHash("sha256");
  let out;
  let total = 0;
  let cabecera = new Uint8Array(0);
  try {
    const antes = await fh.stat();
    out = await open(destino, "wx");
    const buf = Buffer.alloc(1 << 20);
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > maxBytes) throw new Error("El archivo supera el tamaño máximo de la regla.");
      if (cabecera.length < 16) cabecera = Uint8Array.from([...cabecera, ...buf.subarray(0, Math.min(16 - cabecera.length, bytesRead))]);
      hash.update(buf.subarray(0, bytesRead));
      await out.write(buf, 0, bytesRead);
    }
    const despues = await fh.stat();
    if (despues.size !== total || despues.size !== antes.size) throw new ErrorArchivoInestable("El archivo cambió mientras se copiaba.");
    await out.sync();
  } catch (e) {
    await out?.close().catch(() => undefined); out = undefined;
    await rm(destino, { force: true });
    throw e;
  } finally {
    await out?.close().catch(() => undefined);
    await fh.close().catch(() => undefined);
  }
  return { sha256: hash.digest("hex"), bytes: total, cabecera };
}

/**
 * Mueve `origen` a la subcarpeta `sub` de su carpeta SIN sobrescribir nada (si el nombre existe añade «-1», «-2»…). La subcarpeta no puede
 * ser un enlace. Intenta un enlace duro + desvincular (atómico y sin pisar); si el sistema de archivos no lo admite, comprueba y renombra.
 * Devuelve el nombre final. Nunca borra contenido: el archivo siempre queda en origen o en destino.
 */
export async function moverSinSobrescribir(origen: string, carpeta: string, sub: string): Promise<string> {
  const dir = join(carpeta, sub);
  const st = await lstat(dir).catch(() => null);
  if (st && (st.isSymbolicLink() || !st.isDirectory())) throw new Error(`«${sub}» no es una carpeta normal: no se mueve el archivo.`);
  if (!st) await mkdir(dir, { recursive: true });
  const nombre = origen.slice(carpeta.length + 1);
  const ext = extensionDe(nombre);
  const base = nombre.slice(0, nombre.length - ext.length);
  for (let i = 0; i < 200; i++) {
    const final = i === 0 ? nombre : `${base}-${i}${ext}`;
    const destino = join(dir, final);
    try {
      await link(origen, destino);
      await unlink(origen);
      return final;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === "EEXIST") continue;
      if (code === "ENOENT") throw e;
      // Sin enlaces duros (FAT, red…): comprobar que no existe y renombrar.
      if (await lstat(destino).then(() => true, () => false)) continue;
      await rename(origen, destino);
      return final;
    }
  }
  throw new Error("No se encontró un nombre libre en la carpeta de destino.");
}
