/*
 * Flujos de nodos de Motion Graphics — carpetas vigiladas: SOLO diseño, contrato y validación.
 * ESTADO: «implementado sin validación real». Este módulo NO vigila el disco, no lee archivos y no crea watchers
 * (no importa node:fs). Define la configuración que un futuro vigilante deberá respetar:
 *  - desactivada por defecto; para activarla hace falta confirmación explícita del usuario y el permiso «leer»;
 *  - la ruta debe ser absoluta, normalizada y estar DENTRO de una raíz autorizada (lista cerrada inyectada);
 *  - permisos explícitos (leer / escribirSalida); «borrar» no existe: el vigilante jamás borra archivos del usuario;
 *  - acción acotada: importar a la biblioteca o proponer un flujo (nunca publicar ni enviar nada fuera).
 * Integración: un vigilante real (fs.watch / chokidar, ver docs) llamaría a `validarConfigCarpeta` al arrancar y a
 * `rutaPermitida` con cada archivo detectado. Resolver enlaces simbólicos (realpath) queda para ese vigilante.
 * Sin verificar: comportamiento en Windows (rutas con unidad, mayúsculas) y enlaces simbólicos; no hay vigilancia real.
 * ACTUALIZACIÓN 2026-12-04: la vigilancia real vive en lib/lab/automatizacion/ (vigilante.ts, servicio.ts) y la pantalla en
 * app/paginas/carpetas-vigiladas.ts; este archivo sigue siendo SOLO el contrato (aquí solo se amplía la lista de extensiones que
 * una regla puede elegir). Estado de aquel módulo: verificado con disco real en Linux; Windows (discos de red/extraíbles) sin verificar.
 */
import { isAbsolute, normalize, relative, resolve, sep } from "node:path";

export const ESTADO_CARPETAS_VIGILADAS = "implementado-sin-validacion-real" as const;
export type AccionCarpeta = "importar-a-biblioteca" | "proponer-flujo";
export interface ConfigCarpeta {
  id: string; ruta: string; activa: boolean; confirmadaPorUsuario: boolean;
  permisos: { leer: boolean; escribirSalida: boolean }; accion: AccionCarpeta; extensiones: string[];
}
export interface ResultadoConfig { ok: boolean; errores: string[]; config?: ConfigCarpeta }

export const EXTENSIONES_PERMITIDAS = [".txt", ".md", ".srt", ".png", ".jpg", ".jpeg", ".webp", ".mp3", ".wav", ".mp4", ".json", ".mov", ".webm", ".m4a", ".ogg", ".csv"];

export function crearConfigCarpeta(id: string, ruta: string): ConfigCarpeta {
  return { id, ruta, activa: false, confirmadaPorUsuario: false, permisos: { leer: false, escribirSalida: false }, accion: "importar-a-biblioteca", extensiones: [".txt", ".md"] };
}

/** ¿`ruta` está dentro (o es igual a) alguna raíz autorizada? Sin tocar el disco. */
export function rutaPermitida(ruta: string, raices: string[]): boolean {
  if (typeof ruta !== "string" || ruta.includes("\0") || !isAbsolute(ruta)) return false;
  if (ruta.split(/[\\/]/).includes("..")) return false;
  const r = resolve(normalize(ruta));
  return raices.some((raiz) => {
    const rel = relative(resolve(raiz), r);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel) && !rel.startsWith(`..${sep}`));
  });
}

export function validarConfigCarpeta(c: unknown, raices: string[]): ResultadoConfig {
  const errores: string[] = [];
  if (c === null || typeof c !== "object" || Array.isArray(c)) return { ok: false, errores: ["La configuración de la carpeta no es válida."] };
  const o = c as Record<string, unknown>;
  const permitidas = ["id", "ruta", "activa", "confirmadaPorUsuario", "permisos", "accion", "extensiones"];
  for (const k of Object.keys(o)) if (!permitidas.includes(k)) errores.push(`Campo desconocido «${k}».`);
  if (typeof o.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(o.id)) errores.push("Identificador de carpeta no válido.");
  if (raices.length === 0) errores.push("No hay raíces autorizadas: no se puede vigilar ninguna carpeta.");
  if (typeof o.ruta !== "string" || !rutaPermitida(o.ruta, raices)) errores.push("La ruta debe ser absoluta y estar dentro de una raíz autorizada.");
  const p = o.permisos as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || typeof p.leer !== "boolean" || typeof p.escribirSalida !== "boolean" || Object.keys(p).some((k) => k !== "leer" && k !== "escribirSalida")) errores.push("Los permisos deben indicarse de forma explícita (leer, escribirSalida); «borrar» no existe.");
  if (o.accion !== "importar-a-biblioteca" && o.accion !== "proponer-flujo") errores.push("Acción no permitida (solo importar a la biblioteca o proponer un flujo).");
  if (!Array.isArray(o.extensiones) || o.extensiones.length === 0 || o.extensiones.some((e) => typeof e !== "string" || !EXTENSIONES_PERMITIDAS.includes(e))) errores.push("Extensiones no permitidas.");
  if (typeof o.activa !== "boolean" || typeof o.confirmadaPorUsuario !== "boolean") errores.push("Los campos «activa» y «confirmadaPorUsuario» deben ser sí/no.");
  else if (o.activa && (!o.confirmadaPorUsuario || !p || p.leer !== true)) errores.push("Para activar una carpeta hace falta confirmación explícita del usuario y el permiso de lectura.");
  if (errores.length) return { ok: false, errores };
  return { ok: true, errores: [], config: o as unknown as ConfigCarpeta };
}
