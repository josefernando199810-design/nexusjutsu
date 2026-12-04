/*
 * Genjutsu Control: modelo de datos multipersonaje (origen -> destino).
 *
 * Qué hace: define los personajes del vídeo de origen (pista, intervalos visibles, ocluido, cajas/máscaras por
 * fotograma como REFERENCIAS a archivos, nunca datos incrustados), los personajes de destino (imágenes de
 * referencia, anatomía, estilo) y la asignación 1:1. Valida que no se añadan ni se eliminen personajes sin
 * petición explícita, que cada origen tenga un único destino y que no se pidan "animales humanoides" cuando el
 * destino no es humanoide. Detecta intercambios de identidad entre fragmentos comparando asignaciones por pista.
 *
 * Al integrarse: sustituye/alimenta la "Identity"/"Assignment" de lib/lab/edicion/genjutsu-control.ts (no se
 * modifica aquí). Las pistas vienen de seguimiento.ts. Módulo puro, solo tipos propios, sin dependencias.
 * Sin verificar: nada de esto se ha probado con vídeo real ni con modelos (solo datos simulados).
 */

export type Anatomia = "humanoide" | "cuadrupedo" | "ave" | "serpentiforme" | "otro";
export const ANATOMIAS: readonly Anatomia[] = ["humanoide", "cuadrupedo", "ave", "serpentiforme", "otro"];

/** Intervalo de fotogramas [desde, hasta) (índices globales del vídeo de origen). */
export interface Intervalo { desde: number; hasta: number }

export interface PersonajeOrigen {
  id: string;
  /** Id de la pista del seguimiento (seguimiento.ts). */
  pistaId: string;
  /** Fotogramas en los que el personaje es visible. */
  intervalosVisibles: Intervalo[];
  /** Fotogramas en los que sigue en escena pero tapado (oclusión): la identidad se mantiene. */
  intervalosOcluidos: Intervalo[];
  /** Archivo (ruta relativa al trabajo) con una caja por fotograma. */
  archivoCajas: string | null;
  /** Archivo (ruta relativa al trabajo) con una máscara por fotograma. */
  archivoMascaras: string | null;
  /** Anatomía detectada del origen (por defecto se asume humanoide). */
  anatomia?: Anatomia;
}

export interface PersonajeDestino {
  id: string;
  /** Imágenes de referencia del destino (ids o rutas); al menos una. */
  referencias: string[];
  anatomia: Anatomia;
  estilo?: string;
  /** true si se pide un destino no humano con cuerpo/pose humanos ("gato bípedo"). Se rechaza salvo anatomía humanoide. */
  antropomorfo?: boolean;
}

export interface Asignacion { origenId: string; destinoId: string }

export interface OpcionesAsignacion {
  /** Petición explícita de añadir personajes que no están en el origen (destinos sin origen). */
  permitirAnadir?: boolean;
  /** Petición explícita de eliminar personajes del origen (orígenes sin destino). */
  permitirEliminar?: boolean;
}

export interface ResultadoValidacion { ok: boolean; errores: string[]; avisos: string[] }

/** Ordena, valida y fusiona intervalos que se tocan o solapan. */
export function normalizarIntervalos(intervalos: Intervalo[]): Intervalo[] {
  for (const i of intervalos) {
    if (!Number.isInteger(i.desde) || !Number.isInteger(i.hasta) || i.desde < 0 || i.hasta <= i.desde) {
      throw new RangeError(`Intervalo de fotogramas no válido: [${i.desde}, ${i.hasta}).`);
    }
  }
  const orden = [...intervalos].sort((a, b) => a.desde - b.desde);
  const out: Intervalo[] = [];
  for (const i of orden) {
    const ultimo = out[out.length - 1];
    if (ultimo && i.desde <= ultimo.hasta) ultimo.hasta = Math.max(ultimo.hasta, i.hasta);
    else out.push({ desde: i.desde, hasta: i.hasta });
  }
  return out;
}

export function longitudIntervalos(intervalos: Intervalo[]): number {
  return normalizarIntervalos(intervalos).reduce((n, i) => n + (i.hasta - i.desde), 0);
}

export function visibleEn(origen: PersonajeOrigen, fotograma: number): boolean {
  return origen.intervalosVisibles.some((i) => fotograma >= i.desde && fotograma < i.hasta);
}

export function ocluidoEn(origen: PersonajeOrigen, fotograma: number): boolean {
  return origen.intervalosOcluidos.some((i) => fotograma >= i.desde && fotograma < i.hasta);
}

/** ¿Aparece el personaje (visible u ocluido) en algún fotograma de [desde, hasta)? */
export function presenteEn(origen: PersonajeOrigen, desde: number, hasta: number): boolean {
  const solapa = (i: Intervalo) => i.desde < hasta && i.hasta > desde;
  return origen.intervalosVisibles.some(solapa) || origen.intervalosOcluidos.some(solapa);
}

function duplicados(ids: string[]): string[] {
  const visto = new Set<string>();
  const dup = new Set<string>();
  for (const id of ids) { if (visto.has(id)) dup.add(id); visto.add(id); }
  return [...dup];
}

/** Valida los personajes de origen y destino por sí solos (ids únicos, intervalos, referencias, anatomía). */
export function validarPersonajes(origenes: PersonajeOrigen[], destinos: PersonajeDestino[]): string[] {
  const errores: string[] = [];
  for (const id of duplicados(origenes.map((o) => o.id))) errores.push(`Hay dos personajes de origen con el mismo id: ${id}.`);
  for (const id of duplicados(origenes.map((o) => o.pistaId))) errores.push(`Dos personajes de origen comparten la pista ${id}: una pista es un único personaje.`);
  for (const id of duplicados(destinos.map((d) => d.id))) errores.push(`Hay dos personajes de destino con el mismo id: ${id}.`);
  for (const o of origenes) {
    try { normalizarIntervalos(o.intervalosVisibles); normalizarIntervalos(o.intervalosOcluidos); }
    catch (e) { errores.push(`Personaje de origen ${o.id}: ${(e as Error).message}`); }
    if (o.intervalosVisibles.length === 0) errores.push(`El personaje de origen ${o.id} no es visible en ningún fotograma.`);
  }
  for (const d of destinos) {
    if (!ANATOMIAS.includes(d.anatomia)) errores.push(`El destino ${d.id} tiene una anatomía desconocida: ${String(d.anatomia)}.`);
    if (!Array.isArray(d.referencias) || d.referencias.length === 0 || d.referencias.some((r) => typeof r !== "string" || !r.trim())) {
      errores.push(`El destino ${d.id} necesita al menos una imagen de referencia.`);
    }
    if (d.antropomorfo && d.anatomia !== "humanoide") {
      errores.push(`El destino ${d.id} pide un ${d.anatomia} con cuerpo humanoide: no se permiten animales humanoides; el movimiento se adapta a su anatomía real.`);
    }
  }
  return errores;
}

/**
 * Valida la asignación origen -> destino. Reglas: 1:1 (un origen, un destino; un destino, un origen), sin
 * personajes añadidos (destino sin origen) ni eliminados (origen sin destino) salvo petición explícita.
 */
export function validarAsignaciones(origenes: PersonajeOrigen[], destinos: PersonajeDestino[], asignaciones: Asignacion[], opciones: OpcionesAsignacion = {}): ResultadoValidacion {
  const errores = validarPersonajes(origenes, destinos);
  const avisos: string[] = [];
  const idsO = new Set(origenes.map((o) => o.id));
  const idsD = new Set(destinos.map((d) => d.id));
  for (const a of asignaciones) {
    if (!idsO.has(a.origenId)) errores.push(`La asignación apunta a un personaje de origen que no existe: ${a.origenId}.`);
    if (!idsD.has(a.destinoId)) errores.push(`La asignación apunta a un destino que no existe: ${a.destinoId}.`);
  }
  for (const id of duplicados(asignaciones.map((a) => a.origenId))) errores.push(`El personaje de origen ${id} tiene más de un destino: cada origen debe tener un único destino.`);
  for (const id of duplicados(asignaciones.map((a) => a.destinoId))) errores.push(`El destino ${id} está asignado a más de un origen: la asignación debe ser 1:1 para no mezclar identidades.`);
  const origenAsignado = new Set(asignaciones.map((a) => a.origenId));
  const destinoAsignado = new Set(asignaciones.map((a) => a.destinoId));
  for (const o of origenes) {
    if (origenAsignado.has(o.id)) continue;
    const msg = `El personaje de origen ${o.id} no tiene destino: se eliminaría del vídeo.`;
    if (opciones.permitirEliminar) avisos.push(`${msg} (permitido por petición explícita)`); else errores.push(`${msg} Asígnale un destino o pide expresamente eliminarlo.`);
  }
  for (const d of destinos) {
    if (destinoAsignado.has(d.id)) continue;
    const msg = `El destino ${d.id} no corresponde a ningún personaje del vídeo: se añadiría un personaje nuevo.`;
    if (opciones.permitirAnadir) avisos.push(`${msg} (permitido por petición explícita)`); else errores.push(`${msg} Quítalo o pide expresamente añadir personajes.`);
  }
  return { ok: errores.length === 0, errores, avisos };
}

/** Asignaciones de un fragmento: pista -> destino. */
export interface AsignacionFragmento { fragmentoId: string; asignacion: Record<string, string> }

export interface IntercambioIdentidad {
  tipo: "cambio" | "intercambio";
  pistaId: string;
  fragmentoAnterior: string;
  fragmentoActual: string;
  destinoAnterior: string;
  destinoActual: string;
  /** Solo en "intercambio": la otra pista que tomó el destino anterior de esta. */
  conPistaId?: string;
  mensaje: string;
}

/**
 * Compara, fragmento a fragmento, qué destino recibe cada pista. Una pista que cambia de destino es un "cambio"
 * de identidad; dos pistas que se cruzan los destinos son un "intercambio". Las pistas que solo están en uno de los
 * fragmentos se ignoran (no hay con qué comparar).
 */
export function detectarIntercambios(fragmentos: AsignacionFragmento[]): IntercambioIdentidad[] {
  const out: IntercambioIdentidad[] = [];
  for (let i = 1; i < fragmentos.length; i++) {
    const prev = fragmentos[i - 1];
    const act = fragmentos[i];
    const cambios = Object.keys(act.asignacion).filter((p) => prev.asignacion[p] !== undefined && prev.asignacion[p] !== act.asignacion[p]);
    for (const p of cambios) {
      const otra = cambios.find((q) => q !== p && prev.asignacion[q] === act.asignacion[p] && act.asignacion[q] === prev.asignacion[p]);
      const base = { pistaId: p, fragmentoAnterior: prev.fragmentoId, fragmentoActual: act.fragmentoId, destinoAnterior: prev.asignacion[p], destinoActual: act.asignacion[p] };
      if (otra) {
        if (p > otra) continue; // se informa una sola vez por pareja
        out.push({ ...base, tipo: "intercambio", conPistaId: otra, mensaje: `Las pistas ${p} y ${otra} han intercambiado sus destinos entre ${prev.fragmentoId} y ${act.fragmentoId}: posible intercambio de identidad.` });
      } else {
        out.push({ ...base, tipo: "cambio", mensaje: `La pista ${p} pasa del destino ${base.destinoAnterior} al ${base.destinoActual} entre ${prev.fragmentoId} y ${act.fragmentoId}: la identidad ha cambiado.` });
      }
    }
  }
  return out;
}
