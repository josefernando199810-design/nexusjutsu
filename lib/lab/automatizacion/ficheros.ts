// Carpetas vigiladas — operaciones de disco seguras: qué ignorar, copiar con sha256 y mover SIN sobrescribir ni borrar.
// Nunca se ejecuta ni se interpreta un archivo de la carpeta; solo se lee como bytes. Los enlaces simbólicos no se siguen.
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { link, lstat, mkdir, open, rename, rm, unlink } from "node:fs/promises";
import { extname, join } from "node:path";
import { abrirArchivoRegular } from "../importador/rutas.ts";
import { EXTENSIONES_MEDIO } from "./entradas.ts";

/** Sufijos de archivos temporales de descarga/copia (navegadores, gestores, torrents, Office...). Su presencia JUNTO al archivo = aún se está escribiendo. */
const SUFIJOS_TEMPORALES = [".part", ".crdownload", ".tmp", ".temp", ".partial", ".download", ".filepart", ".swp", ".lock", ".lnk", ".!ut", ".!qb", ".opdownload", ".aria2"];
/** Compañeros temporales que hacen que `nombre` NO se procese todavía (`nombre.part`, `nombre.crdownload`, `~$nombre`, `nombre.!ut`, `base.tmp`...). */
export function tieneCompaneroTemporal(nombre: string, existentes: ReadonlySet<string>): boolean {
  const n = nombre.toLowerCase();
  const ext = extensionDe(nombre);
  const base = ext ? n.slice(0, n.length - ext.length) : n;
  for (const suf of SUFIJOS_TEMPORALES) if (existentes.has(n + suf) || (base !== n && existentes.has(base + suf))) return true;
  return existentes.has(`~$${n}`);
}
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
 * Comprobación previa a copiar: el archivo se puede abrir para LEER y, si el sistema lo distingue (Windows: violación de uso compartido = EBUSY),
 * también para ESCRIBIR (otro programa que aún lo escribe lo impide). Lanza ErrorArchivoInestable si está en uso o desapareció.
 * En Linux/macOS no hay bloqueo obligatorio: allí solo cuentan la estabilidad de tamaño+fecha y los compañeros temporales.
 */
export async function comprobarAperturaExclusiva(ruta: string): Promise<void> {
  try { const fh = await abrirArchivoRegular(ruta); await fh.close(); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (BLOQUEO.has(code)) throw new ErrorArchivoInestable("El archivo está en uso por otro programa.");
    if (code === "ENOENT") throw new ErrorArchivoInestable("El archivo desapareció mientras se comprobaba.");
    throw e;
  }
  try { const w = await open(ruta, "r+"); await w.close(); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code === "EBUSY" || code === "ETXTBSY") throw new ErrorArchivoInestable("El archivo está abierto por otro programa que aún lo escribe.");
    // EACCES/EPERM/EROFS: archivo de solo lectura legítimo; no es una señal de copia en curso.
  }
}

export type ResultadoContenedor = { ok: true; duracionSeg: number | null } | { ok: false; motivo: string };
export const EXTENSIONES_CON_CONTENEDOR: readonly string[] = [...EXTENSIONES_MEDIO.video, ...EXTENSIONES_MEDIO.audio].map((e) => `.${e}`);
/**
 * Vídeo/audio: ffprobe debe poder leer el contenedor (un mp4 a medio copiar suele no tener «moov»). Otras extensiones: siempre ok.
 * Sin ffprobe instalado (ENOENT) no se puede validar: ok (la estabilidad de tamaño+fecha sigue vigente).
 */
export function validarContenedorMedio(ruta: string, nombre: string, timeoutMs = 30_000): Promise<ResultadoContenedor> {
  if (!EXTENSIONES_CON_CONTENEDOR.includes(extensionDe(nombre))) return Promise.resolve({ ok: true, duracionSeg: null });
  return new Promise((ok) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", ruta], { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 }, (e, out, err) => {
      if (e && (e as NodeJS.ErrnoException).code === "ENOENT") return ok({ ok: true, duracionSeg: null }); // sin ffprobe: no se puede validar
      if (e) return ok({ ok: false, motivo: `ffprobe no puede leer el contenedor (${String(err).trim().split("\n").pop()?.slice(0, 160) || "sin detalle"}).` });
      try {
        const d = JSON.parse(String(out)) as { streams?: { codec_type?: string }[]; format?: { duration?: string } };
        const dur = Number(d.format?.duration);
        if (!d.streams?.length) return ok({ ok: false, motivo: "El archivo no contiene ninguna pista de audio o vídeo legible." });
        return ok({ ok: true, duracionSeg: Number.isFinite(dur) && dur > 0 ? dur : null });
      } catch { return ok({ ok: false, motivo: "La respuesta de ffprobe no es válida." }); }
    });
  });
}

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
