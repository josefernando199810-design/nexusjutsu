// Carpetas vigiladas — tipos y validación PURA de las reglas (sin tocar el disco).
// Una regla es de su dueño: lo ajeno es «no encontrado». Destino: un flujo del dueño (`flujoId`) O un tipo de trabajo
// (`tipoTrabajo` + `parametros`), nunca los dos. Nada aquí publica, borra ni ejecuta archivos: solo se encolan trabajos.
import { EXTENSIONES_PERMITIDAS } from "../motion/flujos/carpetas.ts";

export type EstadoRegla = "vigilando" | "desconectada" | "pausada" | "error";
export type ReglaCarpeta = {
  id: string; ownerId: string; nombre: string;
  /** Ruta REAL (sin enlaces) de la carpeta vigilada, validada al guardar y revalidada en cada comprobación. */
  carpeta: string;
  extensiones: string[];
  flujoId: string | null; tipoTrabajo: string | null; parametros: Record<string, unknown>;
  activa: boolean; moverProcesados: boolean; moverErrores: boolean;
  maxBytes: number; maxPorMinuto: number; creadaEn: string; actualizadaEn: string;
};
export type TipoEvento = "encolado" | "completado" | "fallido" | "omitido" | "duplicado" | "estado" | "error" | "movido";
export type EventoCarpeta = { id: string; reglaId: string; ownerId: string; en: string; tipo: TipoEvento; archivo: string; mensaje: string; trabajoId: string | null };
export type EstadoProcesado = "encolado" | "completado" | "fallido" | "error" | "duplicado" | "omitido";
/** Registro de lo ya visto: evita duplicados tras reiniciar (ruta+tamaño+fecha y/o sha256). */
export type ProcesadoCarpeta = { id: string; reglaId: string; ownerId: string; ruta: string; bytes: number; mtimeMs: number; sha256: string | null; estado: EstadoProcesado; trabajoId: string | null; en: string };

export const MAX_REGLAS_POR_USUARIO = 20;
export const MAX_BYTES_MAXIMO = 2 * 1024 * 1024 * 1024;
export const MAX_BYTES_POR_DEFECTO = 200 * 1024 * 1024;
export const MAX_POR_MINUTO_MAXIMO = 60;
export const MAX_POR_MINUTO_POR_DEFECTO = 10;
export const MAX_PARAMETROS_TEXTO = 4000;
export const EXTENSIONES_VIGILABLES: readonly string[] = EXTENSIONES_PERMITIDAS;
const TIPO_TRABAJO = /^[a-z][a-z0-9-]{1,40}$/;

export type ValoresRegla = Pick<ReglaCarpeta, "nombre" | "extensiones" | "flujoId" | "tipoTrabajo" | "parametros" | "activa" | "moverProcesados" | "moverErrores" | "maxBytes" | "maxPorMinuto"> & { carpeta: string };
export type ResultadoValores = { ok: true; valores: ValoresRegla } | { ok: false; errores: string[] };

const marcado = (f: URLSearchParams, k: string) => ["1", "on", "true", "si"].includes(String(f.get(k) ?? "").toLowerCase());

/** Lee y valida los campos del formulario (la carpeta se comprueba aparte: necesita el disco y los permisos del usuario). */
export function leerValoresRegla(f: URLSearchParams, tiposConocidos: readonly string[] | null = null): ResultadoValores {
  const errores: string[] = [];
  const nombre = String(f.get("nombre") ?? "").trim();
  if (nombre.length < 1 || nombre.length > 80) errores.push("El nombre debe tener entre 1 y 80 caracteres.");
  const carpeta = String(f.get("carpeta") ?? "").trim();
  if (!carpeta) errores.push("Indica la carpeta que quieres vigilar.");
  const pedidas = [...new Set(f.getAll("extension").flatMap((e) => String(e).split(/[\s,;]+/)).map((e) => e.trim().toLowerCase()).filter(Boolean).map((e) => (e.startsWith(".") ? e : `.${e}`)))];
  const extensiones = pedidas.filter((e) => EXTENSIONES_VIGILABLES.includes(e));
  if (pedidas.length === 0) errores.push("Elige al menos un tipo de archivo (extensión).");
  else if (extensiones.length !== pedidas.length) errores.push(`Extensión no permitida: ${pedidas.filter((e) => !EXTENSIONES_VIGILABLES.includes(e)).join(", ").slice(0, 80)}.`);
  const destino = String(f.get("destino") ?? "flujo");
  let flujoId: string | null = null; let tipoTrabajo: string | null = null;
  if (destino === "flujo") {
    flujoId = String(f.get("flujoId") ?? "").trim();
    if (!/^[A-Za-z0-9-]{1,80}$/.test(flujoId)) { errores.push("Elige el flujo que se ejecutará con cada archivo."); flujoId = null; }
  } else if (destino === "trabajo") {
    tipoTrabajo = String(f.get("tipoTrabajo") ?? "").trim();
    if (!TIPO_TRABAJO.test(tipoTrabajo)) { errores.push("El tipo de trabajo no es válido."); tipoTrabajo = null; }
    else if (tiposConocidos && !tiposConocidos.includes(tipoTrabajo)) { errores.push(`No existe el tipo de trabajo «${tipoTrabajo}».`); tipoTrabajo = null; }
  } else errores.push("Elige si se ejecuta un flujo o un tipo de trabajo.");
  let parametros: Record<string, unknown> = {};
  const texto = String(f.get("parametros") ?? "").trim();
  if (texto) {
    if (texto.length > MAX_PARAMETROS_TEXTO) errores.push(`Los parámetros son demasiado largos (máximo ${MAX_PARAMETROS_TEXTO} caracteres).`);
    else if (texto.includes("__proto__")) errores.push("Los parámetros contienen una clave no permitida.");
    else {
      try {
        const o = JSON.parse(texto) as unknown;
        if (!o || typeof o !== "object" || Array.isArray(o)) errores.push("Los parámetros deben ser un objeto JSON, p. ej. {\"calidad\":\"alta\"}.");
        else if ("entrada" in o) errores.push("«entrada» es una clave reservada: la rellena la regla con el archivo detectado.");
        else parametros = o as Record<string, unknown>;
      } catch { errores.push("Los parámetros no son un JSON válido."); }
    }
  }
  const mb = Number(String(f.get("maxMb") ?? "").trim() || MAX_BYTES_POR_DEFECTO / 1048576);
  if (!Number.isFinite(mb) || mb < 1 || mb * 1048576 > MAX_BYTES_MAXIMO) errores.push(`El tamaño máximo debe estar entre 1 y ${MAX_BYTES_MAXIMO / 1048576} MB.`);
  const porMin = Number(String(f.get("maxPorMinuto") ?? "").trim() || MAX_POR_MINUTO_POR_DEFECTO);
  if (!Number.isInteger(porMin) || porMin < 1 || porMin > MAX_POR_MINUTO_MAXIMO) errores.push(`El límite por minuto debe ser un entero entre 1 y ${MAX_POR_MINUTO_MAXIMO}.`);
  if (errores.length) return { ok: false, errores };
  return { ok: true, valores: { nombre, carpeta, extensiones, flujoId, tipoTrabajo, parametros, activa: marcado(f, "activa"), moverProcesados: marcado(f, "moverProcesados"), moverErrores: marcado(f, "moverErrores"), maxBytes: Math.round(mb * 1048576), maxPorMinuto: porMin } };
}
