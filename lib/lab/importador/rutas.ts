/**
 * Importador de modelos (Fase 6.3): validación de rutas recibidas por el servidor.
 *
 * - Raíces permitidas configurables; `realpath` (resuelve enlaces simbólicos) + comprobación de prefijo.
 * - Con plataforma "win32" usa `path.win32` (funciona también desde Linux para pruebas) y rechaza
 *   rutas UNC, prefijos de dispositivo (`\\?\`, `\\.\`), nombres reservados (CON, NUL, COM1...),
 *   flujos alternativos (`archivo:flujo`) y segmentos con punto/espacio final.
 * - Longitud máxima y rechazo de `..` y bytes nulos.
 * Integración: debería sustituir/complementar la validación de rutas existente en Codex.
 * Sin verificar: comportamiento real en Windows (realpath, mayúsculas/minúsculas, uniones NTFS).
 */
import { constants as fsConstants } from "node:fs";
import { open, realpath as fsRealpath } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import path from "node:path";
import { ImportadorError } from "./errores.ts";

export type Plataforma = NodeJS.Platform;
export type FnRealpath = (p: string) => Promise<string>;

export const MAX_LONGITUD_RUTA = 1024;

const RESERVADOS_WIN = /^(con|prn|aux|nul|conin\$|conout\$|clock\$|com[0-9\u00b9\u00b2\u00b3]|lpt[0-9\u00b9\u00b2\u00b3])$/i;

function modulo(plataforma: Plataforma): typeof path.posix {
  return plataforma === "win32" ? path.win32 : path.posix;
}

/** Devuelve el motivo de rechazo (en español) o null si la sintaxis de la ruta es aceptable. */
export function motivoRutaInsegura(ruta: string, plataforma: Plataforma, maxLongitud = MAX_LONGITUD_RUTA): string | null {
  if (typeof ruta !== "string" || ruta.length === 0) return "La ruta está vacía.";
  if (ruta.length > maxLongitud) return `La ruta es demasiado larga (máximo ${maxLongitud} caracteres).`;
  if (ruta.includes("\0")) return "La ruta contiene caracteres nulos.";
  const m = modulo(plataforma);
  if (plataforma === "win32") {
    if (/^[\\/]{2}/.test(ruta)) return "Las rutas UNC, de red o de dispositivo (\\\\, \\\\?\\, \\\\.\\) no están permitidas.";
    if (!m.isAbsolute(ruta) || !/^[A-Za-z]:[\\/]/.test(ruta)) return "La ruta debe ser absoluta con letra de unidad (por ejemplo C:\\Modelos).";
    const resto = ruta.slice(2);
    if (resto.includes(":")) return "La ruta contiene «:» fuera de la letra de unidad (flujos alternativos no permitidos).";
    if (/[<>"|?*\u0000-\u001f]/.test(resto)) return "La ruta contiene caracteres no válidos en Windows.";
    for (const seg of resto.split(/[\\/]+/).filter(Boolean)) {
      if (seg === "..") return "La ruta contiene «..».";
      if (/[. ]$/.test(seg) && seg !== ".") return "La ruta contiene un segmento que termina en punto o espacio.";
      const sinExt = seg.split(".")[0].trimEnd();
      if (RESERVADOS_WIN.test(sinExt)) return `La ruta contiene un nombre reservado de Windows (${seg}).`;
    }
    return null;
  }
  if (!m.isAbsolute(ruta)) return "La ruta debe ser absoluta.";
  if (ruta.split("/").includes("..")) return "La ruta contiene «..».";
  return null;
}

function normaliza(p: string, plataforma: Plataforma): string {
  const m = modulo(plataforma);
  const r = m.resolve(p);
  return plataforma === "win32" ? r.toLowerCase() : r;
}

/** ¿`candidata` es igual a `raiz` o está dentro de ella? (comparación léxica; insensible a mayúsculas en win32). */
export function estaDentroDe(raiz: string, candidata: string, plataforma: Plataforma): boolean {
  const m = modulo(plataforma);
  const rel = m.relative(normaliza(raiz, plataforma), normaliza(candidata, plataforma));
  if (rel === "") return true;
  if (rel === ".." || rel.startsWith(".." + m.sep) || m.isAbsolute(rel)) return false;
  return true;
}

export interface OpcionesRutas {
  raices: string[];
  plataforma?: Plataforma;
  maxLongitud?: number;
  /** Inyectable para pruebas; por defecto `fs.promises.realpath`. */
  realpath?: FnRealpath;
}

/** Resuelve las raíces permitidas a su ruta real (descarta las inexistentes). */
export async function resolverRaices(opciones: OpcionesRutas): Promise<string[]> {
  const plataforma = opciones.plataforma ?? process.platform;
  const rp = opciones.realpath ?? fsRealpath;
  const out: string[] = [];
  for (const r of opciones.raices) {
    if (motivoRutaInsegura(r, plataforma, opciones.maxLongitud) !== null) continue;
    try {
      out.push(await rp(r));
    } catch {
      /* raíz inexistente: se ignora */
    }
  }
  if (out.length === 0) {
    throw new ImportadorError("fuera_de_raices", "No hay ninguna carpeta raíz permitida válida y existente.");
  }
  return out;
}

/**
 * Valida una ruta y devuelve su ruta real (sin enlaces simbólicos) dentro de las raíces permitidas.
 * Lanza ImportadorError si es insegura, no existe o escapa de las raíces (incluso mediante enlaces).
 */
export async function validarRutaServidor(ruta: string, opciones: OpcionesRutas): Promise<string> {
  const plataforma = opciones.plataforma ?? process.platform;
  const motivo = motivoRutaInsegura(ruta, plataforma, opciones.maxLongitud);
  if (motivo) throw new ImportadorError("ruta_invalida", motivo);
  const rp = opciones.realpath ?? fsRealpath;
  const raices = await resolverRaices(opciones);
  let real: string;
  try {
    real = await rp(ruta);
  } catch {
    throw new ImportadorError("ruta_invalida", "La ruta no existe o no se puede resolver.");
  }
  const motivoReal = motivoRutaInsegura(real, plataforma, (opciones.maxLongitud ?? MAX_LONGITUD_RUTA) * 4);
  if (motivoReal) throw new ImportadorError("ruta_invalida", `La ruta real resuelta no es válida: ${motivoReal}`);
  if (!raices.some((r) => estaDentroDe(r, real, plataforma))) {
    throw new ImportadorError("fuera_de_raices", "La ruta (o el enlace simbólico al que apunta) queda fuera de las carpetas permitidas.");
  }
  return real;
}

/**
 * Abre SOLO archivos regulares para lectura. Con O_NONBLOCK (POSIX; en Windows no existe y vale 0) abrir una tubería (FIFO)
 * no se queda colgado, y se comprueba el tipo sobre el descriptor ya abierto (sin carrera entre comprobar y leer): tuberías,
 * dispositivos y carpetas se rechazan. Un enlace simbólico se sigue: quien llama valida antes que su destino es permitido.
 */
export async function abrirArchivoRegular(ruta: string): Promise<FileHandle> {
  const fh = await open(ruta, fsConstants.O_RDONLY | (fsConstants.O_NONBLOCK ?? 0));
  try {
    if (!(await fh.stat()).isFile()) {
      throw new ImportadorError("ruta_invalida", "Solo se leen archivos regulares (no tuberías, dispositivos ni carpetas).");
    }
    return fh;
  } catch (e) {
    await fh.close().catch(() => undefined);
    throw e;
  }
}
