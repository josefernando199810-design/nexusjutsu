/*
 * Genjutsu Control · anatomía: topologías de AVE, SERPENTIFORME y OTRO como datos.
 *
 * Qué hace: describe cada estructura corporal con sus puntos, huesos, simetrías, límites articulares razonables, los
 * controles del vídeo de referencia que admite y el detector que haría falta. Nada de esto usa un esqueleto humano:
 *  - AVE (22 puntos): pico, cabeza, cuello, pecho, cola (base y punta), alas (hombro/codo/muñeca/punta por lado) y
 *    patas (cadera/rodilla/tobillo/dedos por lado). Árbol con raíz en el pecho.
 *  - SERPENTIFORME: cadena de N puntos cabeza -> cola (col_0 ... col_{N-1}), sin extremidades; N se adapta a la
 *    longitud del cuerpo y la cadena se re-muestrea por una curva (Catmull-Rom) para pasar de M a N puntos.
 *  - OTRO: sin esqueleto fijo. Grafo de partes definido por el usuario (validado aquí) o, si no hay grafo,
 *    máscaras por regiones + flujo de movimiento.
 * Puro: sin modelos ni dependencias. Los detectores reales (puntos de aves, de serpientes) NO existen en este repo:
 * se declaran «pendiente de modelo» y sin nombre inventado.
 *
 * Al integrarse: esqueletos.ts usa `ANATOMIAS_SIN_ESQUELETO_HUMANO` para el plan por defecto; transferencia.ts valida
 * mapeos explícitos; plan-etapas.ts declara el detector. Sin verificar: los límites articulares son valores de
 * diseño razonables, no medidos; la calidad visual de cualquier transferencia requiere GPU y modelos.
 */
import type { Anatomia } from "../personajes.ts";
import type { Punto, Pose } from "../esqueletos.ts";

export type ControlReferencia = "pose" | "mascara" | "profundidad" | "flujo_optico";
export type MetodoMovimiento = "esqueleto" | "mascaras_flujo";

export interface LimiteArticular {
  /** Punto que hace de articulación: el ángulo se mide entre sus dos huesos. */
  punto: string;
  minGrados: number;
  maxGrados: number;
  nota: string;
}

export interface DetectorDeclarado {
  nombre: string;
  estado: "pendiente de modelo" | "sin verificar";
  verificado: false;
  nota: string;
}

export interface DefinicionAnatomica {
  id: string;
  nombre: string;
  clase: Anatomia;
  puntos: string[];
  huesos: Array<[string, string]>;
  /** Pares izquierda/derecha. */
  simetrias: Array<[string, string]>;
  /** Puntos sobre el eje de simetría. */
  eje: string[];
  limites: LimiteArticular[];
  controles: ControlReferencia[];
  metodo: MetodoMovimiento;
  detector: DetectorDeclarado;
  nota: string;
}

/** Pares izquierda/derecha deducidos de los sufijos _izq/_der. */
export function simetriasPorNombre(puntos: string[]): Array<[string, string]> {
  const set = new Set(puntos);
  return puntos.filter((p) => p.endsWith("_izq") && set.has(p.slice(0, -4) + "_der")).map((p) => [p, p.slice(0, -4) + "_der"] as [string, string]);
}

/* ------------------------------ AVE ------------------------------ */

const LADOS = ["izq", "der"] as const;
const lado = (base: string) => LADOS.map((l) => `${base}_${l}`);

export const PUNTOS_AVE: string[] = [
  "pico", "cabeza", "cuello", "pecho", "cola_base", "cola_punta",
  ...lado("ala_hombro"), ...lado("ala_codo"), ...lado("ala_muneca"), ...lado("ala_punta"),
  ...lado("cadera"), ...lado("rodilla"), ...lado("tobillo"), ...lado("dedos"),
];

const HUESOS_AVE: Array<[string, string]> = [
  ["pico", "cabeza"], ["cabeza", "cuello"], ["cuello", "pecho"], ["pecho", "cola_base"], ["cola_base", "cola_punta"],
  ...LADOS.flatMap((l): Array<[string, string]> => [
    ["pecho", `ala_hombro_${l}`], [`ala_hombro_${l}`, `ala_codo_${l}`], [`ala_codo_${l}`, `ala_muneca_${l}`], [`ala_muneca_${l}`, `ala_punta_${l}`],
    ["pecho", `cadera_${l}`], [`cadera_${l}`, `rodilla_${l}`], [`rodilla_${l}`, `tobillo_${l}`], [`tobillo_${l}`, `dedos_${l}`],
  ]),
];

const LIMITES_AVE: LimiteArticular[] = LADOS.flatMap((l): LimiteArticular[] => [
  { punto: `ala_codo_${l}`, minGrados: 15, maxGrados: 175, nota: "Codo del ala: plegado casi total a casi extendido." },
  { punto: `ala_muneca_${l}`, minGrados: 25, maxGrados: 180, nota: "Muñeca del ala." },
  { punto: `rodilla_${l}`, minGrados: 30, maxGrados: 170, nota: "Rodilla (visualmente pegada al cuerpo en la mayoría de aves)." },
  { punto: `tobillo_${l}`, minGrados: 40, maxGrados: 180, nota: "Tobillo (la «rodilla invertida» visible de las aves)." },
]).concat([{ punto: "cuello", minGrados: 60, maxGrados: 180, nota: "Cuello: flexible, curva en S." }]);

export const ANATOMIA_AVE: DefinicionAnatomica = {
  id: "ave22", nombre: "Ave (22 puntos)", clase: "ave",
  puntos: PUNTOS_AVE, huesos: HUESOS_AVE, simetrias: simetriasPorNombre(PUNTOS_AVE),
  eje: ["pico", "cabeza", "cuello", "pecho", "cola_base", "cola_punta"],
  limites: LIMITES_AVE,
  controles: ["pose", "mascara", "profundidad", "flujo_optico"],
  metodo: "esqueleto",
  detector: { nombre: "detector de puntos de aves (por determinar)", estado: "pendiente de modelo", verificado: false, nota: "No hay en este repositorio ningún modelo de puntos de aves verificado. Hasta elegir y probar uno en el PC, se usa máscara + flujo o un mapeo explícito." },
  nota: "Topología de diseño propia (no es un estándar publicado): hombro/codo/muñeca/punta del ala, cadera/rodilla/tobillo/dedos de la pata.",
};

/* ------------------------------ SERPENTIFORME ------------------------------ */

export const N_MIN_SERPIENTE = 3;
export const N_MAX_SERPIENTE = 64;
export const N_POR_DEFECTO_SERPIENTE = 12;

export function puntoColumna(i: number): string { return `col_${i}`; }

/** Giro máximo razonable entre dos huesos consecutivos: con pocos puntos puede ser grande; con muchos, pequeño (2 vueltas y media de espiral). */
export function giroMaxPorArticulacion(n: number): number {
  return Math.min(60, Math.round(900 / Math.max(1, n - 2)));
}

/** N recomendado para una razón largo/ancho del cuerpo: un segmento ≈ 2 anchos; acotado a [5, 48]. */
export function puntosParaLongitud(razonLargoAncho: number): number {
  if (!Number.isFinite(razonLargoAncho) || razonLargoAncho <= 0) throw new RangeError("La razón largo/ancho debe ser un número mayor que 0.");
  return Math.min(48, Math.max(5, Math.round(razonLargoAncho / 2) + 1));
}

export function cadenaSerpentiforme(n: number = N_POR_DEFECTO_SERPIENTE): DefinicionAnatomica {
  if (!Number.isInteger(n) || n < N_MIN_SERPIENTE || n > N_MAX_SERPIENTE) throw new RangeError(`La cadena serpentiforme admite de ${N_MIN_SERPIENTE} a ${N_MAX_SERPIENTE} puntos (recibido: ${String(n)}).`);
  const puntos = Array.from({ length: n }, (_, i) => puntoColumna(i));
  const giro = giroMaxPorArticulacion(n);
  return {
    id: "serpiente", nombre: `Serpentiforme (cadena de ${n} puntos)`, clase: "serpentiforme",
    puntos, huesos: puntos.slice(1).map((p, i) => [puntos[i], p] as [string, string]), simetrias: [], eje: puntos,
    limites: puntos.slice(1, -1).map((p) => ({ punto: p, minGrados: 180 - giro, maxGrados: 180, nota: `Giro máximo de ${giro}° entre segmentos consecutivos.` })),
    controles: ["pose", "mascara", "profundidad", "flujo_optico"],
    metodo: "esqueleto",
    detector: { nombre: "detector de puntos de cuerpos alargados (por determinar)", estado: "pendiente de modelo", verificado: false, nota: "No hay un modelo de puntos de serpientes verificado. Alternativa: obtener la línea media de la máscara (esqueletización) y muestrearla en N puntos." },
    nota: "col_0 es la cabeza y col_{N-1} la punta de la cola. Sin extremidades ni simetría lateral.",
  };
}

const catmull = (p0: Punto, p1: Punto, p2: Punto, p3: Punto, t: number): { x: number; y: number } => {
  const t2 = t * t, t3 = t2 * t;
  const f = (a: number, b: number, c: number, d: number) => 0.5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
  return { x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) };
};

/**
 * Re-muestrea una cadena de puntos (cabeza -> cola) a `n` puntos equidistantes en longitud de arco, interpolando por una
 * curva de Catmull-Rom (pasa por los puntos originales). La confianza de cada punto nuevo es la mínima de los dos
 * puntos originales que lo rodean. Necesita al menos 2 puntos.
 */
export function remuestrearCadena(cadena: Punto[], n: number): Punto[] {
  if (!Number.isInteger(n) || n < 2 || n > N_MAX_SERPIENTE) throw new RangeError(`El número de puntos de destino debe ser un entero de 2 a ${N_MAX_SERPIENTE}.`);
  if (cadena.length < 2) throw new RangeError("Hacen falta al menos 2 puntos para interpolar una cadena.");
  const PASOS = 16;
  const densos: Array<{ x: number; y: number; seg: number }> = [];
  for (let i = 0; i < cadena.length - 1; i++) {
    const p0 = cadena[Math.max(0, i - 1)], p1 = cadena[i], p2 = cadena[i + 1], p3 = cadena[Math.min(cadena.length - 1, i + 2)];
    for (let k = 0; k < PASOS; k++) densos.push({ ...catmull(p0, p1, p2, p3, k / PASOS), seg: i });
  }
  const ultimo = cadena[cadena.length - 1];
  densos.push({ x: ultimo.x, y: ultimo.y, seg: cadena.length - 2 });
  const acum = [0];
  for (let i = 1; i < densos.length; i++) acum.push(acum[i - 1] + Math.hypot(densos[i].x - densos[i - 1].x, densos[i].y - densos[i - 1].y));
  const total = acum[acum.length - 1];
  const out: Punto[] = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const objetivo = total === 0 ? 0 : (total * k) / (n - 1);
    while (j < densos.length - 2 && acum[j + 1] < objetivo) j++;
    const a = densos[j], b = densos[j + 1];
    const span = acum[j + 1] - acum[j];
    const u = span === 0 ? 0 : Math.min(1, Math.max(0, (objetivo - acum[j]) / span));
    const seg = Math.min(a.seg, cadena.length - 2);
    out.push({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, c: Math.min(cadena[seg].c, cadena[seg + 1].c) });
  }
  return out;
}

/** Pose nombrada (col_0 ...) -> cadena; un hueco corta la cadena (se devuelve null, no se inventan puntos). */
export function cadenaDePose(pose: Pose, n: number, umbral = 0.2): Punto[] | null {
  const cadena: Punto[] = [];
  for (let i = 0; i < n; i++) {
    const p = pose[puntoColumna(i)];
    if (!p || p.c < umbral) return null;
    cadena.push(p);
  }
  return cadena;
}

/* ------------------------------ OTRO ------------------------------ */

export interface GrafoPartes {
  partes: string[];
  huesos: Array<[string, string]>;
}
export const MAX_PARTES_OTRO = 64;
const NOMBRE_PARTE = /^[a-z][a-z0-9_]{0,31}$/;

/** Valida un grafo de partes del usuario: nombres, sin duplicados, huesos entre partes existentes, sin partes colgantes y conexo. Devuelve los errores. */
export function validarGrafoPartes(g: GrafoPartes): string[] {
  const errores: string[] = [];
  if (!g || !Array.isArray(g.partes) || !Array.isArray(g.huesos)) return ["El grafo de partes debe tener «partes» y «huesos»."];
  if (g.partes.length === 0) return ["El grafo no tiene ninguna parte."];
  if (g.partes.length > MAX_PARTES_OTRO) errores.push(`Demasiadas partes (${g.partes.length}): el máximo es ${MAX_PARTES_OTRO}.`);
  const set = new Set<string>();
  for (const p of g.partes) {
    if (typeof p !== "string" || !NOMBRE_PARTE.test(p)) { errores.push(`Nombre de parte no válido: «${String(p)}» (minúsculas, números y «_», máximo 32 caracteres).`); continue; }
    if (set.has(p)) errores.push(`Parte repetida: ${p}.`);
    set.add(p);
  }
  const vistos = new Set<string>();
  const vecinos = new Map<string, string[]>([...set].map((p) => [p, []]));
  for (const h of g.huesos) {
    if (!Array.isArray(h) || h.length !== 2) { errores.push("Un hueso debe ser un par de partes."); continue; }
    const [a, b] = h;
    if (!set.has(a) || !set.has(b)) { errores.push(`El hueso ${String(a)}–${String(b)} usa una parte que no existe.`); continue; }
    if (a === b) { errores.push(`El hueso ${a}–${b} une una parte consigo misma.`); continue; }
    const k = [a, b].sort().join("|");
    if (vistos.has(k)) { errores.push(`Hueso repetido: ${a}–${b}.`); continue; }
    vistos.add(k);
    vecinos.get(a)!.push(b); vecinos.get(b)!.push(a);
  }
  if (errores.length === 0 && set.size > 1) {
    for (const [p, v] of vecinos) if (v.length === 0) errores.push(`La parte ${p} está colgando: no pertenece a ningún hueso.`);
    const visitados = new Set<string>();
    const pila = [[...set][0]];
    while (pila.length) { const p = pila.pop()!; if (visitados.has(p)) continue; visitados.add(p); pila.push(...vecinos.get(p)!); }
    if (visitados.size !== set.size && errores.length === 0) errores.push("El grafo no es conexo: hay partes aisladas del resto.");
  }
  return errores;
}

const DETECTOR_OTRO: DetectorDeclarado = { nombre: "segmentador de regiones por máscara (SAM 2, sugerencia sin verificar) + flujo de movimiento", estado: "sin verificar", verificado: false, nota: "No hay esqueleto: el movimiento se toma del flujo óptico dentro de las máscaras. Ningún modelo se ha instalado ni ejecutado aquí." };

/** «Otro» sin grafo: sin puntos; el movimiento sale de máscaras por regiones y flujo. Con grafo validado: esqueleto propio del usuario. */
export function definicionOtro(grafo?: GrafoPartes): DefinicionAnatomica {
  if (!grafo) {
    return { id: "otro", nombre: "Otro (sin esqueleto: máscaras + flujo)", clase: "otro", puntos: [], huesos: [], simetrias: [], eje: [], limites: [], controles: ["mascara", "profundidad", "flujo_optico"], metodo: "mascaras_flujo", detector: DETECTOR_OTRO, nota: "Sin esqueleto fijo. Se usan máscaras por regiones y el flujo de movimiento del vídeo de referencia." };
  }
  const errores = validarGrafoPartes(grafo);
  if (errores.length) throw new Error(`Grafo de partes no válido: ${errores.join(" ")}`);
  return {
    id: "otro", nombre: `Otro (grafo de ${grafo.partes.length} partes)`, clase: "otro",
    puntos: [...grafo.partes], huesos: grafo.huesos.map(([a, b]) => [a, b] as [string, string]), simetrias: simetriasPorNombre(grafo.partes), eje: [], limites: [],
    controles: ["pose", "mascara", "profundidad", "flujo_optico"], metodo: "esqueleto",
    detector: { nombre: "detector de puntos para un grafo propio (por determinar)", estado: "pendiente de modelo", verificado: false, nota: "Un grafo definido por el usuario no tiene detector preentrenado: se anotaría a mano o se usarían máscaras por parte." },
    nota: "Grafo de partes definido por el usuario; sin límites articulares (el usuario no los ha dado).",
  };
}

/** Anatomías que NO admiten el esqueleto humano (todas salvo humanoide y cuadrúpedo, que ya tienen mapa propio). */
export const ANATOMIAS_SIN_ESQUELETO_HUMANO: readonly Anatomia[] = ["ave", "serpentiforme", "otro"];

/** Definición por defecto de cada anatomía nueva (serpentiforme con N por defecto; otro sin grafo). */
export function definicionPorAnatomia(anatomia: Anatomia, n?: number): DefinicionAnatomica | undefined {
  if (anatomia === "ave") return ANATOMIA_AVE;
  if (anatomia === "serpentiforme") return cadenaSerpentiforme(n);
  if (anatomia === "otro") return definicionOtro();
  return undefined;
}

/** Comprobación estructural de una definición (devuelve los problemas; vacío = bien formada). */
export function comprobarDefinicion(d: DefinicionAnatomica): string[] {
  const e: string[] = [];
  const set = new Set(d.puntos);
  if (set.size !== d.puntos.length) e.push("Hay puntos repetidos.");
  const enHueso = new Set<string>();
  const claves = new Set<string>();
  for (const [a, b] of d.huesos) {
    if (!set.has(a) || !set.has(b)) e.push(`El hueso ${a}–${b} usa un punto inexistente.`);
    if (a === b) e.push(`El hueso ${a}–${b} es degenerado.`);
    const k = [a, b].sort().join("|");
    if (claves.has(k)) e.push(`Hueso repetido ${a}–${b}.`);
    claves.add(k); enHueso.add(a); enHueso.add(b);
  }
  if (d.puntos.length > 1) for (const p of d.puntos) if (!enHueso.has(p)) e.push(`El punto ${p} cuelga sin ningún hueso.`);
  for (const [a, b] of d.simetrias) if (!set.has(a) || !set.has(b)) e.push(`Simetría con punto inexistente: ${a}↔${b}.`);
  for (const p of d.eje) if (!set.has(p)) e.push(`Punto de eje inexistente: ${p}.`);
  for (const l of d.limites) {
    if (!set.has(l.punto)) e.push(`Límite sobre un punto inexistente: ${l.punto}.`);
    if (!(l.minGrados >= 0 && l.maxGrados <= 180 && l.minGrados < l.maxGrados)) e.push(`Límite incoherente en ${l.punto}.`);
    const grado = d.huesos.filter(([a, b]) => a === l.punto || b === l.punto).length;
    if (grado !== 2) e.push(`El límite en ${l.punto} necesita una articulación de dos huesos (tiene ${grado}).`);
  }
  if (d.puntos.length > 1) {
    const vecinos = new Map(d.puntos.map((p) => [p, [] as string[]]));
    for (const [a, b] of d.huesos) { vecinos.get(a)?.push(b); vecinos.get(b)?.push(a); }
    const vis = new Set<string>(); const pila = [d.puntos[0]];
    while (pila.length) { const p = pila.pop()!; if (vis.has(p)) continue; vis.add(p); pila.push(...(vecinos.get(p) ?? [])); }
    if (vis.size !== d.puntos.length) e.push("El esqueleto no es conexo.");
  }
  return e;
}
