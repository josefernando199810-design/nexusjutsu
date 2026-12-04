// Funciones del asistente local (Prioridad 7): mejorar/traducir un prompt, proponer parámetros y explicar un error o un
// informe de calidad en lenguaje sencillo. El asistente SOLO PROPONE texto: no ejecuta nada, no encola, no toca archivos.
// Seguridad: lo que devuelve el modelo es TEXTO NO CONFIABLE. Se limpia (sin caracteres de control, longitud acotada) y se
// marca `noConfiable: true`; la interfaz debe mostrarlo escapado. Los parámetros propuestos se parsean como JSON, solo se
// aceptan campos conocidos, no se admiten rutas en campos que no son texto libre y se VALIDAN con el validador existente
// (inyectado: validarParamsCrear de ejecutores/imagen.ts, validarCrear de ejecutores/video.ts…). Si no pasan, `aplicable` es
// false y se muestran los errores: nunca se ofrecen como sugerencia aplicable. Los datos del usuario se envuelven entre
// marcadores y se neutralizan los marcadores que contengan. Sin registros globales: no se escribe ningún prompt en logs.
// Sin Ollama: lanza LocalModelError «Asistente no disponible: …» (ollama.ts); no hay respuestas simuladas.
// Sin verificar: calidad del español y obediencia del formato con un modelo real (pruebas con Ollama falso).
import type { ChatMessage } from "../prompts/adaptador.ts";
import { SISTEMA_ES } from "./ollama.ts";

export type ModeloTexto = { completar(mensajes: ChatMessage[], op?: { signal?: AbortSignal; temperatura?: number }): Promise<string> };
export type Destino = "imagen" | "video";
export type Sugerencia = { texto: string; noConfiable: true };

const MAX_SALIDA = 8000;
const MAX_ENTRADA = 8000;

/** Quita caracteres de control (menos salto de línea y tab), recorta y acota. Es texto para MOSTRAR, nunca para ejecutar. */
export function limpiarSalida(t: string, max = MAX_SALIDA): string {
  return t.replace(/<think>[\s\S]*?<\/think>/gi, "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
}
const datos = (t: string) => `<<<DATOS\n${String(t ?? "").replace(/<<<DATOS|DATOS>>>/g, "").slice(0, MAX_ENTRADA)}\nDATOS>>>`;
const sistema = (extra: string): ChatMessage => ({ role: "system", content: `${SISTEMA_ES}\n${extra}` });

async function pedir(m: ModeloTexto, extra: string, usuario: string, signal?: AbortSignal): Promise<string> {
  return m.completar([sistema(extra), { role: "user", content: usuario }], { signal, temperatura: 0.4 });
}

/** Mejora un prompt de imagen o vídeo conservando la intención. Devuelve solo el prompt mejorado (texto). */
export async function mejorarPrompt(m: ModeloTexto, prompt: string, destino: Destino, signal?: AbortSignal): Promise<Sugerencia> {
  const que = destino === "video" ? "un vídeo (describe sujeto, acción, cámara, luz y estilo)" : "una imagen (describe sujeto, entorno, luz, composición y estilo)";
  const t = await pedir(m, `Mejora el prompt para generar ${que}. Conserva la intención, no inventes personas reales. Devuelve SOLO el prompt mejorado, en español salvo que el prompt esté en otro idioma.`, datos(prompt), signal);
  return { texto: limpiarSalida(t), noConfiable: true };
}

export async function traducirPrompt(m: ModeloTexto, prompt: string, idioma: "es" | "en", signal?: AbortSignal): Promise<Sugerencia> {
  const t = await pedir(m, `Traduce el prompt al ${idioma === "es" ? "español" : "inglés"} sin añadir ni quitar contenido. Devuelve SOLO la traducción.`, datos(prompt), signal);
  return { texto: limpiarSalida(t), noConfiable: true };
}

export async function explicarError(m: ModeloTexto, error: { tipo?: string; mensaje: string }, signal?: AbortSignal): Promise<Sugerencia> {
  const t = await pedir(m, "Explica en lenguaje sencillo (máximo 5 frases) qué pudo fallar en este trabajo de la cola y qué puede hacer el usuario. No inventes datos que no estén en el error.", datos(`${error.tipo ?? ""}\n${error.mensaje}`), signal);
  return { texto: limpiarSalida(t, 2000), noConfiable: true };
}

export async function explicarInforme(m: ModeloTexto, informe: unknown, signal?: AbortSignal): Promise<Sugerencia> {
  const t = await pedir(m, "Explica en lenguaje sencillo (máximo 6 frases) este informe de calidad: qué salió bien, qué no y qué probar. No inventes cifras.", datos(typeof informe === "string" ? informe : JSON.stringify(informe) ?? ""), signal);
  return { texto: limpiarSalida(t, 3000), noConfiable: true };
}

export type PropuestaParametros<T> =
  | { aplicable: true; parametros: T; explicacion: string; noConfiable: true }
  | { aplicable: false; errores: string[]; texto: string; noConfiable: true };

const TEXTO_LIBRE = ["prompt", "negativo", "escenas"];
// Sin «..» (subir de carpeta) ni «letra:» al principio (unidad de Windows, «C:foo»): un identificador nunca debe poder leerse
// como ruta. «:» se admite en medio porque hay valores legítimos como el aspecto «16:9».
const ID_SEGURO = /^(?!.*\.\.)(?![\p{L}]:)[\p{L}\p{N}_ .:@-]{1,128}$/u;
const CLAVES_PROHIBIDAS = ["__proto__", "constructor", "prototype"];

function extraerJson(t: string): unknown {
  const m = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  return JSON.parse((m ? m[1] : t).trim());
}
/** Recorre el JSON: sin claves peligrosas ni rutas en campos que no son texto libre. Devuelve errores. */
function revisarEstructura(v: unknown, clave = "", profundidad = 0): string[] {
  if (profundidad > 6) return ["La propuesta está demasiado anidada."];
  if (typeof v === "string") {
    if (TEXTO_LIBRE.includes(clave)) return [];
    return ID_SEGURO.test(v) || v === "" ? [] : [`El valor de «${clave}» no es un identificador seguro (no se admiten rutas ni símbolos).`];
  }
  if (Array.isArray(v)) return v.flatMap((x) => revisarEstructura(x, clave, profundidad + 1));
  if (v && typeof v === "object") {
    return Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => CLAVES_PROHIBIDAS.includes(k) ? [`Clave no permitida: ${k}.`] : revisarEstructura(x, k, profundidad + 1));
  }
  return [];
}

/**
 * Propone parámetros para una tarea. `validar` es el validador existente de la tarea (lanza Error en español si no vale).
 * `base` son los parámetros actuales del usuario: la propuesta del modelo se superpone a ellos antes de validar.
 */
export async function proponerParametros<T>(m: ModeloTexto, opts: { peticion: string; base: Record<string, unknown>; campos: readonly string[]; validar: (x: unknown) => T; perfil?: string; signal?: AbortSignal }): Promise<PropuestaParametros<T>> {
  const t = await pedir(m,
    `Propón parámetros para la tarea. Responde SOLO con un objeto JSON con estos campos como máximo: ${opts.campos.join(", ")}. Perfil de recursos: ${opts.perfil ?? "automatico"}; elige valores moderados que quepan en ese perfil. Puedes añadir un campo "explicacion" (texto breve).`,
    datos(opts.peticion), opts.signal);
  const texto = limpiarSalida(t);
  let crudo: unknown;
  try { crudo = extraerJson(texto); } catch { return { aplicable: false, errores: ["La propuesta del asistente no es JSON válido."], texto, noConfiable: true }; }
  if (!crudo || typeof crudo !== "object" || Array.isArray(crudo)) return { aplicable: false, errores: ["La propuesta del asistente no es un objeto."], texto, noConfiable: true };
  const { explicacion, ...resto } = crudo as Record<string, unknown>;
  const errores: string[] = [];
  const ajenos = Object.keys(resto).filter((k) => !opts.campos.includes(k));
  if (ajenos.length) errores.push(`Campos no permitidos: ${ajenos.join(", ")}.`);
  errores.push(...revisarEstructura(resto));
  if (errores.length) return { aplicable: false, errores, texto, noConfiable: true };
  try {
    const parametros = opts.validar({ ...opts.base, ...resto });
    return { aplicable: true, parametros, explicacion: typeof explicacion === "string" ? limpiarSalida(explicacion, 500) : "", noConfiable: true };
  } catch (e) { return { aplicable: false, errores: [(e as Error).message], texto, noConfiable: true }; }
}
