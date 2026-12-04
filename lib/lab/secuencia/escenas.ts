// Secuencia cinematográfica — operaciones PURAS sobre las escenas de una secuencia (orden, aprobar, prompt, insertar, eliminar…).
// Se llaman dentro de `modificar` (almacen.ts), que ya serializa y escribe de forma atómica. «Eliminar» solo quita la escena de la
// secuencia: sus archivos de versiones NO se borran aquí (se conservan hasta que el usuario borra la secuencia).
// Una escena APROBADA no se regenera ni se modifica por regenerar otras: `objetivosGenerar` nunca la devuelve.
import { randomUUID } from "node:crypto";
import { MAX_ESCENAS, MAX_REFERENCIAS_ESCENA, type Escena, type EstadoEscena, type RefEscena, type Secuencia } from "./tipos.ts";

export class ErrorEscena extends Error {
  codigo: "no_encontrado" | "invalido" | "estado";
  constructor(codigo: ErrorEscena["codigo"], mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorEscena"; }
}
export const promptEfectivo = (e: Escena): string => (e.promptEditado ?? e.prompt).trim();

export function escenaNueva(prompt: string, extra: Partial<Pick<Escena, "referencias" | "base" | "duracionS">> = {}): Escena {
  return { id: randomUUID(), orden: 0, prompt: prompt.trim().slice(0, 4000), referencias: extra.referencias ?? [], ...(extra.base ? { base: extra.base } : {}), estado: "pendiente", versiones: [], versionActual: null, intentos: 0, ...(extra.duracionS ? { duracionS: extra.duracionS } : {}) };
}
export function renumerar(s: Secuencia): void { s.escenas.forEach((e, i) => { e.orden = i + 1; }); }
export function buscar(s: Secuencia, id: string): Escena {
  const e = s.escenas.find((x) => x.id === id);
  if (!e) throw new ErrorEscena("no_encontrado", "Escena no encontrada.");
  return e;
}
function haySitio(s: Secuencia) { if (s.escenas.length >= MAX_ESCENAS) throw new ErrorEscena("invalido", `Una secuencia admite como máximo ${MAX_ESCENAS} escenas.`); }

/** Inserta tras la escena `despuesDe` (null = al principio, undefined = al final). */
export function insertar(s: Secuencia, prompt: string, despuesDe?: string | null, extra: Partial<Pick<Escena, "referencias" | "base">> = {}): Escena {
  haySitio(s);
  if (!prompt.trim()) throw new ErrorEscena("invalido", "Escribe el prompt de la escena.");
  const e = escenaNueva(prompt, extra);
  let pos = s.escenas.length;
  if (despuesDe === null) pos = 0;
  else if (typeof despuesDe === "string") pos = s.escenas.findIndex((x) => x.id === despuesDe) + 1 || s.escenas.length;
  s.escenas.splice(pos, 0, e); renumerar(s);
  return e;
}
export function eliminar(s: Secuencia, id: string): void {
  const i = s.escenas.findIndex((x) => x.id === id);
  if (i < 0) throw new ErrorEscena("no_encontrado", "Escena no encontrada.");
  s.escenas.splice(i, 1); renumerar(s);
}
/** `destino`: «arriba», «abajo» o una posición 1..n. */
export function mover(s: Secuencia, id: string, destino: "arriba" | "abajo" | number): void {
  const i = s.escenas.findIndex((x) => x.id === id);
  if (i < 0) throw new ErrorEscena("no_encontrado", "Escena no encontrada.");
  const j = destino === "arriba" ? i - 1 : destino === "abajo" ? i + 1 : destino - 1;
  if (!Number.isInteger(j) || j < 0 || j >= s.escenas.length) throw new ErrorEscena("invalido", "No se puede mover más allá del principio o del final.");
  const [e] = s.escenas.splice(i, 1);
  s.escenas.splice(j, 0, e); renumerar(s);
}
export function aprobar(s: Secuencia, id: string, aprobada: boolean): void {
  const e = buscar(s, id);
  if (aprobada) {
    if (e.versionActual === null || !["lista", "aprobada"].includes(e.estado)) throw new ErrorEscena("estado", "Solo se puede aprobar una escena que ya tenga imagen lista.");
    e.estado = "aprobada";
  } else if (e.estado === "aprobada") e.estado = "lista";
}
export function fijarPrompt(s: Secuencia, id: string, prompt: string): void {
  const e = buscar(s, id);
  const p = prompt.trim();
  if (!p) throw new ErrorEscena("invalido", "El prompt no puede quedar vacío.");
  if (p.length > 4000) throw new ErrorEscena("invalido", "El prompt es demasiado largo (máximo 4000 caracteres).");
  if (e.estado === "aprobada") throw new ErrorEscena("estado", "La escena está aprobada: quita la aprobación antes de cambiar su prompt.");
  if (p === e.prompt.trim()) delete e.promptEditado; else e.promptEditado = p;
}
export function fijarReferencias(s: Secuencia, id: string, refs: RefEscena[]): void {
  const e = buscar(s, id);
  if (refs.length > MAX_REFERENCIAS_ESCENA) throw new ErrorEscena("invalido", `Máximo ${MAX_REFERENCIAS_ESCENA} referencias por escena.`);
  e.referencias = refs;
}

/**
 * Escenas que debe generar un trabajo. Con `ids`: solo esas (excepto las aprobadas, que nunca se tocan aquí; quien pide regenerar una
 * aprobada debe quitarle antes la aprobación = autorización explícita). Sin `ids`: las no hechas (pendiente, error, bloqueada o
 * «generando» huérfana). Las ya listas NO se regeneran salvo que se pidan por id.
 */
export function objetivosGenerar(s: Secuencia, ids?: string[]): Escena[] {
  const base = ids ? s.escenas.filter((e) => ids.includes(e.id)) : s.escenas.filter((e) => ["pendiente", "error", "bloqueada", "generando"].includes(e.estado) || (e.versionActual === null && e.estado !== "aprobada"));
  return base.filter((e) => e.estado !== "aprobada");
}
/** Marca como pendientes las escenas «generando» cuando ya no hay ningún trabajo vivo que las genere (corte, cancelación). */
export function reconciliar(s: Secuencia, hayTrabajoVivo: boolean): boolean {
  if (hayTrabajoVivo) return false;
  let cambio = false;
  for (const e of s.escenas) if (e.estado === "generando") { e.estado = e.versionActual !== null ? "lista" : "pendiente"; e.motivo = "Interrumpida: se generará de nuevo al reanudar."; cambio = true; }
  return cambio;
}
export function fijarEstado(e: Escena, estado: EstadoEscena, motivo?: string): void {
  e.estado = estado;
  if (motivo) e.motivo = motivo; else delete e.motivo;
}
export function resumen(s: Secuencia) {
  const c: Record<EstadoEscena, number> = { pendiente: 0, generando: 0, lista: 0, aprobada: 0, bloqueada: 0, error: 0 };
  for (const e of s.escenas) c[e.estado]++;
  return { total: s.escenas.length, ...c, conImagen: s.escenas.filter((e) => e.versionActual !== null).length };
}

/**
 * Aplica una planificación (lista de prompts) SIN tocar las escenas aprobadas: cada hueco ocupado por una aprobada se conserva tal cual;
 * el resto recibe el prompt nuevo (queda «pendiente»; sus versiones anteriores se conservan en disco). Si sobran escenas no aprobadas se
 * quitan de la secuencia (sus archivos no se borran). Devuelve cuántas escenas cambiaron de prompt.
 */
export function aplicarPlan(s: Secuencia, prompts: string[], extras: Partial<Pick<Escena, "base">>[] = []): number {
  if (prompts.length > MAX_ESCENAS) throw new ErrorEscena("invalido", `Una secuencia admite como máximo ${MAX_ESCENAS} escenas.`);
  let cambiadas = 0;
  const resultado: Escena[] = [];
  const aprobadas = s.escenas.filter((e) => e.estado === "aprobada");
  const libres = s.escenas.filter((e) => e.estado !== "aprobada");
  let k = 0;
  for (let i = 0; i < prompts.length; i++) {
    const actual = s.escenas[i];
    if (actual && actual.estado === "aprobada") { resultado.push(actual); continue; }
    const reutil = libres[k++];
    if (reutil) {
      reutil.prompt = prompts[i].trim().slice(0, 4000); delete reutil.promptEditado; delete reutil.motivo;
      if (extras[i]?.base) reutil.base = extras[i].base;
      if (reutil.estado !== "pendiente") reutil.estado = "pendiente";
      resultado.push(reutil); cambiadas++;
    } else { resultado.push(escenaNueva(prompts[i], extras[i] ?? {})); cambiadas++; }
  }
  // Las aprobadas que quedaron fuera del rango se conservan al final (nunca se pierde una aprobada).
  for (const a of aprobadas) if (!resultado.includes(a)) resultado.push(a);
  if (resultado.length > MAX_ESCENAS) throw new ErrorEscena("invalido", `Con las escenas aprobadas se superaría el máximo de ${MAX_ESCENAS} escenas.`);
  s.escenas = resultado; renumerar(s);
  return cambiadas;
}
