// Carpetas vigiladas — la ENTRADA que el vigilante entrega a un trabajo: validación, tipo de medio y resolución SEGURA a un archivo real.
// Qué hace: (1) `normalizarEntradaCarpeta` valida el objeto `entrada` (solo lo rellena el vigilante; ids sin rutas); (2) `tipoMedioDe` decide si es
// vídeo/imagen/audio; (3) `resolverRutaEntrada` devuelve la ruta REAL del archivo copiado: o la subida del dueño (`subidaId`, comprobando dueño) o
// `<datos>/carpetas-vigiladas/entradas/<dueño>/<archivoId>.<ext>` con realpath DENTRO del área del dueño, sin enlaces, y COMPRUEBA el sha256
// registrado (la copia no cambió desde que se detectó). Nunca se usa una ruta que venga del cliente: solo ids.
// (4) `ADMITE_ENTRADA`: qué tipos de trabajo existentes aceptan el archivo de entrada y de qué medio (la pantalla de reglas lo usa para no
// dejar elegir los demás).
// Sin verificar: Windows (realpath de unidades de red); discos con nombres cortos 8.3.
import { lstat, realpath } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { estaDentroDe } from "../importador/rutas.ts";
import { sha256Archivo } from "../modelos/hash.ts";

export type TipoMedio = "video" | "imagen" | "audio";
/** Archivo que una carpeta vigilada entrega al trabajo (lo rellena el vigilante, nunca el usuario). */
export type EntradaCarpeta = { origen: string; reglaId: string; nombre: string; ext: string; bytes: number; sha256: string; subidaId?: string; archivoId?: string; tipo?: string };
const ID_ARCHIVO = /^[\w-]{1,80}$/;

/** Valida `entrada` (viene del vigilante): campos de texto acotados e ids sin rutas (ni absolutas ni `..`). Lanza en español si no es válida. */
export function normalizarEntradaCarpeta(crudo: unknown): EntradaCarpeta {
  const e = crudo as Record<string, unknown> | null;
  if (!e || typeof e !== "object" || Array.isArray(e)) throw new Error("La entrada del flujo no es válida.");
  const texto = (k: string, max: number) => { const v = e[k]; if (typeof v !== "string" || !v || v.length > max || /[\u0000-\u001f]/.test(v)) throw new Error(`La entrada del flujo no es válida (${k}).`); return v; };
  const id = (k: "subidaId" | "archivoId") => {
    const v = e[k];
    if (v === undefined) return undefined;
    if (typeof v !== "string" || !ID_ARCHIVO.test(v) || v.includes("..") || isAbsolute(v)) throw new Error(`La entrada del flujo no es válida (${k}: ruta no permitida).`);
    return v;
  };
  const bytes = e.bytes;
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) throw new Error("La entrada del flujo no es válida (bytes).");
  const sha256 = texto("sha256", 64);
  if (!/^[0-9a-f]{64}$/i.test(sha256)) throw new Error("La entrada del flujo no es válida (sha256).");
  const subidaId = id("subidaId"), archivoId = id("archivoId");
  if (!subidaId && !archivoId) throw new Error("La entrada del flujo debe indicar subidaId o archivoId.");
  const ext = typeof e.ext === "string" ? e.ext : "";
  if (!/^[a-z0-9]{0,10}$/i.test(ext)) throw new Error("La entrada del flujo no es válida (ext).");
  return {
    origen: texto("origen", 40), reglaId: texto("reglaId", 80), nombre: texto("nombre", 120).replace(/^.*[\\/]/, ""), ext, bytes, sha256: sha256.toLowerCase(),
    ...(subidaId ? { subidaId } : {}), ...(archivoId ? { archivoId } : {}), ...(typeof e.tipo === "string" && /^[\w-]{1,20}$/.test(e.tipo) ? { tipo: e.tipo } : {}),
  };
}

export const EXTENSIONES_MEDIO: Record<TipoMedio, readonly string[]> = {
  video: ["mp4", "mov", "webm", "mkv", "avi", "m4v"],
  imagen: ["png", "jpg", "jpeg", "webp", "bmp", "gif"],
  audio: ["mp3", "wav", "m4a", "ogg", "flac", "aac", "opus"],
};
export const ETIQUETA_MEDIO: Record<TipoMedio, string> = { video: "un vídeo", imagen: "una imagen", audio: "un audio" };

/** Tipo de medio de la entrada: el que registró la subida (por firma) o, si no, el de la extensión. null = no es vídeo/imagen/audio. */
export function tipoMedioDe(e: Pick<EntradaCarpeta, "tipo" | "ext">): TipoMedio | null {
  if (e.tipo === "video" || e.tipo === "imagen" || e.tipo === "audio") return e.tipo;
  const x = e.ext.toLowerCase();
  for (const t of ["video", "imagen", "audio"] as const) if (EXTENSIONES_MEDIO[t].includes(x)) return t;
  return null;
}
export const extensionEsMedio = (ext: string, t: TipoMedio): boolean => EXTENSIONES_MEDIO[t].includes(ext.toLowerCase().replace(/^\./, ""));

/** Tipos de trabajo existentes que aceptan el archivo de entrada (`null` = cualquier medio). El resto de los ejecutores del núcleo NO lo usan. */
export const ADMITE_ENTRADA: Readonly<Record<string, readonly TipoMedio[] | null>> = { "editar-video": ["video"], "motion-flujo": null };
/** Tipos de trabajo del núcleo que no leen ningún archivo de entrada: una regla no puede elegirlos (el archivo se descartaría sin usarse). */
export const SIN_ENTRADA: readonly string[] = ["motion-historias", "motion-publicidad", "motion-creativa", "editar-imagen", "crear-imagen", "editar-imagen-ia", "crear-video", "regenerar-fragmentos", "editar-video-ia", "genjutsu"];
export const admiteEntrada = (tipoTrabajo: string): boolean => !SIN_ENTRADA.includes(tipoTrabajo);

export const dirEntradasDe = (datos: string, ownerId: string): string => join(datos, "carpetas-vigiladas", "entradas", ownerId.replace(/[^a-z0-9_-]/gi, "_"));

/**
 * Ruta REAL del archivo de entrada del dueño, verificada: subida del dueño (`rutaSubida` comprueba dueño) o copia en su área de entradas
 * (realpath dentro del área, archivo regular, sin enlace). Comprueba tamaño y sha256 registrados. Lanza en español si algo no cuadra.
 */
export async function resolverRutaEntrada(
  datos: string, ownerId: string, e: EntradaCarpeta, rutaSubida: (ownerId: string, id: string) => Promise<string>, opciones: { verificarHash?: boolean } = {},
): Promise<string> {
  let ruta: string;
  if (e.subidaId) {
    ruta = await rutaSubida(ownerId, e.subidaId);
  } else if (e.archivoId) {
    const area = dirEntradasDe(datos, ownerId);
    let areaReal: string;
    try { areaReal = await realpath(area); } catch { throw new Error("El archivo de entrada ya no está disponible."); }
    const candidata = join(areaReal, `${e.archivoId}.${e.ext}`);
    const st = await lstat(candidata).catch(() => null);
    if (!st) throw new Error("El archivo de entrada ya no está disponible.");
    if (st.isSymbolicLink() || !st.isFile()) throw new Error("El archivo de entrada no es válido.");
    ruta = await realpath(candidata);
    if (!estaDentroDe(areaReal, ruta, process.platform)) throw new Error("El archivo de entrada no es válido.");
  } else throw new Error("La entrada no indica ningún archivo.");
  const st = await lstat(ruta).catch(() => null);
  if (!st || !st.isFile()) throw new Error("El archivo de entrada ya no está disponible.");
  if (st.size !== e.bytes) throw new Error("El archivo de entrada no coincide con el que se detectó (tamaño distinto).");
  if (opciones.verificarHash !== false && (await sha256Archivo(ruta)) !== e.sha256) throw new Error("El archivo de entrada no coincide con el que se detectó (sha256 distinto).");
  return ruta;
}
