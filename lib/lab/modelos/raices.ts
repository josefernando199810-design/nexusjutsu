// Raíces de modelos autorizadas por la administración (varias carpetas, no una): validación estricta y mezcla con la clave
// antigua `carpetaModelos` de los ajustes (que sigue funcionando como PRIMERA raíz).
// Validación de cada raíz: cadena sin bytes nulos ni controles, ≤ 300 caracteres, ruta ABSOLUTA, sin UNC/dispositivo
// (\\servidor, \\?\, \\.\), sin «C:foo» (relativa a la unidad), sin «..», existente, directorio, realpath (enlaces) y que no
// sea la raíz de un disco (demasiado amplia). La sintaxis la comprueba motivoRutaInsegura() del importador.
// No toca los ajustes: recibe y devuelve datos (la persistencia la hace la pantalla Modelos, ver paginas/modelos.ts).
// Por verificar: junctions de Windows y discos de red en el PC real.
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { motivoRutaInsegura } from "../importador/rutas.ts";

export const MAX_RAICES = 30;
export const MAX_LONGITUD_RAIZ = 300;

export type ValidacionRaiz = { ok: true; ruta: string; real: string } | { ok: false; ruta: string; motivo: string };

/** E/S de la validación (inyectable: las pruebas simulan unidades de Windows como D:\\ desde Linux). Por defecto, el disco real. */
export type IoRaiz = { realpath: (ruta: string) => Promise<string>; esDirectorio: (real: string) => Promise<boolean> };
const IO_REAL: IoRaiz = { realpath, esDirectorio: async (real) => (await stat(real)).isDirectory() };

export async function validarRaiz(entrada: unknown, plataforma: NodeJS.Platform = process.platform, io: IoRaiz = IO_REAL): Promise<ValidacionRaiz> {
  const ruta = typeof entrada === "string" ? entrada.trim() : "";
  const no = (motivo: string): ValidacionRaiz => ({ ok: false, ruta: ruta.slice(0, 80), motivo });
  if (!ruta) return no("La ruta está vacía.");
  if (ruta.length > MAX_LONGITUD_RAIZ) return no(`La ruta es demasiado larga (máximo ${MAX_LONGITUD_RAIZ} caracteres).`);
  if (/[\u0000-\u001f]/.test(ruta)) return no("La ruta contiene caracteres de control.");
  if (/^[\\/]{2}/.test(ruta)) return no("Las rutas UNC, de red o de dispositivo (\\\\servidor, \\\\?\\, \\\\.\\) no están permitidas.");
  if (/^[A-Za-z]:(?![\\/])/.test(ruta)) return no("«C:carpeta» es relativa a la unidad: escribe la ruta completa, p. ej. C:\\Modelos.");
  const sintaxis = motivoRutaInsegura(ruta, plataforma, MAX_LONGITUD_RAIZ);
  if (sintaxis) return no(sintaxis);
  let real: string;
  try { real = await io.realpath(ruta); } catch { return no("La carpeta no existe o no se puede abrir."); }
  try { if (!(await io.esDirectorio(real))) return no("La ruta existe pero no es una carpeta."); } catch { return no("La carpeta no se puede leer."); }
  const m = plataforma === "win32" ? path.win32 : path.posix;
  if (m.dirname(real) === real) return no("Es la raíz de un disco: demasiado amplia. Indica la carpeta concreta de modelos.");
  return { ok: true, ruta, real };
}

/** Raíces efectivas: la clave antigua primero, luego las adicionales; sin vacías ni repetidas (comparación literal). */
export function combinarRaices(carpetaModelos: string | null | undefined, adicionales: readonly string[]): string[] {
  const out: string[] = [];
  for (const r of [carpetaModelos ?? "", ...adicionales]) {
    const t = typeof r === "string" ? r.trim() : "";
    if (t && !out.includes(t)) out.push(t);
  }
  return out.slice(0, MAX_RAICES);
}

/** Trocea el texto del formulario (una ruta por línea, ≤ 8 KB) y valida cada línea. Las repetidas por realpath se descartan. */
export async function validarListaRaices(texto: string): Promise<{ validas: string[]; errores: string[] }> {
  const validas: string[] = [];
  const errores: string[] = [];
  const reales = new Set<string>();
  const lineas = texto.slice(0, 8192).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lineas.length > MAX_RAICES) errores.push(`Hay demasiadas carpetas (máximo ${MAX_RAICES}); se ignoran las sobrantes.`);
  for (const l of lineas.slice(0, MAX_RAICES)) {
    const v = await validarRaiz(l);
    if (!v.ok) { errores.push(`«${v.ruta}»: ${v.motivo}`); continue; }
    if (reales.has(v.real)) continue;
    reales.add(v.real);
    validas.push(v.ruta);
  }
  return { validas, errores };
}
