// Fase 9 (prioridad 5) — Historial de ediciones NO destructivo: cada edición es una versión con el hash (sha256) de su
// intermedio; deshacer/rehacer solo mueven un puntero; el original (versión 0) y las versiones descartadas nunca se
// borran ni se sobrescriben. Estructura inmutable y PURA (el reloj y los bytes llegan por parámetro).
// Depende al integrarse de: lib/lab/etapas/manifiesto.ts (writeIntermediate para guardar los bytes con su hash) y del
// almacén JSON atómico existente para persistir el historial.
// Falta verificar: persistencia real en disco y concurrencia entre pestañas.
import { createHash } from "node:crypto";

export type OperacionEdicion = "original" | "inpaint" | "outpaint" | "correccion" | "filtro" | "otra";
export type VersionImagen = {
  id: string; // v000-<hash12>
  numero: number;
  padreId: string | null;
  hash: string; // sha256 hex del archivo de la versión
  operacion: OperacionEdicion;
  parametrosHash: string; // sha256 de los parámetros (prompt, máscara, semilla…)
  /** Ruta relativa propia de la versión: nunca coincide con la de otra, así nada se sobrescribe. */
  archivo: string;
  creada: string; // ISO, inyectada
  nota?: string;
};
export type Historial = {
  imagenId: string;
  versiones: VersionImagen[]; // solo se añaden, nunca se quitan
  actualId: string;
  rehacer: string[]; // pila de ids para rehacer
};

export const sha256 = (d: string | Uint8Array): string => createHash("sha256").update(d).digest("hex");
const nombreArchivo = (numero: number, hash: string, ext: string) => `versiones/v${String(numero).padStart(3, "0")}-${hash.slice(0, 12)}.${ext}`;

export function crearHistorial(imagenId: string, hashOriginal: string, archivoOriginal: string, creada: string): Historial {
  if (!/^[0-9a-f]{64}$/.test(hashOriginal)) throw new Error("El hash del original no es un sha256 válido.");
  const v: VersionImagen = { id: `v000-${hashOriginal.slice(0, 12)}`, numero: 0, padreId: null, hash: hashOriginal, operacion: "original", parametrosHash: sha256("original"), archivo: archivoOriginal, creada };
  return { imagenId, versiones: [v], actualId: v.id, rehacer: [] };
}
export const versionActual = (h: Historial): VersionImagen => h.versiones.find((v) => v.id === h.actualId)!;

/** Añade una edición como hija de la versión actual. Invalida «rehacer» pero conserva las versiones antiguas. */
export function agregarVersion(h: Historial, e: { hash: string; operacion: OperacionEdicion; parametros: unknown; creada: string; ext?: string; nota?: string }): Historial | { error: string } {
  if (!/^[0-9a-f]{64}$/.test(e.hash)) return { error: "El hash de la edición no es un sha256 válido." };
  if (e.operacion === "original") return { error: "Una edición no puede ser de tipo «original»." };
  const numero = h.versiones.length;
  const ext = (e.ext ?? "png").replace(/[^a-z0-9]/gi, "");
  const archivo = nombreArchivo(numero, e.hash, ext || "png");
  if (h.versiones.some((v) => v.archivo === archivo)) return { error: "Ya existe una versión con ese archivo; no se sobrescribe." };
  const v: VersionImagen = {
    id: `v${String(numero).padStart(3, "0")}-${e.hash.slice(0, 12)}`, numero, padreId: h.actualId, hash: e.hash, operacion: e.operacion,
    parametrosHash: sha256(JSON.stringify(e.parametros ?? null)), archivo, creada: e.creada, ...(e.nota ? { nota: e.nota } : {}),
  };
  return { ...h, versiones: [...h.versiones, v], actualId: v.id, rehacer: [] };
}
export const puedeDeshacer = (h: Historial): boolean => versionActual(h).padreId !== null;
export const puedeRehacer = (h: Historial): boolean => h.rehacer.length > 0;

export function deshacer(h: Historial): Historial | { error: string } {
  const a = versionActual(h);
  if (a.padreId === null) return { error: "No hay nada que deshacer: ya estás en la imagen original." };
  return { ...h, actualId: a.padreId, rehacer: [...h.rehacer, a.id] };
}
export function rehacer(h: Historial): Historial | { error: string } {
  if (!h.rehacer.length) return { error: "No hay nada que rehacer." };
  return { ...h, actualId: h.rehacer[h.rehacer.length - 1], rehacer: h.rehacer.slice(0, -1) };
}
/** Cadena desde el original hasta la versión actual. */
export function rutaActual(h: Historial): VersionImagen[] {
  const out: VersionImagen[] = [];
  let v: VersionImagen | undefined = versionActual(h);
  while (v) { out.unshift(v); v = v.padreId ? h.versiones.find((x) => x.id === v!.padreId) : undefined; }
  return out;
}
/** Comprueba que los archivos guardados siguen siendo los de cada versión (hash por ruta). */
export function verificarIntegridad(h: Historial, hashDe: (archivo: string) => string | undefined): string[] {
  const errores: string[] = [];
  for (const v of h.versiones) {
    const real = hashDe(v.archivo);
    if (real === undefined) errores.push(`Falta el archivo de la versión ${v.numero} (${v.archivo}).`);
    else if (real !== v.hash) errores.push(`La versión ${v.numero} (${v.archivo}) ha cambiado respecto a lo registrado.`);
  }
  return errores;
}
