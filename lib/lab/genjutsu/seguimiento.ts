/*
 * Genjutsu Control: seguimiento de personajes (asociación de pistas entre fotogramas).
 *
 * Qué hace: a partir de detecciones por fotograma (caja + embedding de apariencia opcional + confianza) mantiene
 * pistas con identidad estable.
 *  - Asociación: coste = (1 - peso) * (1 - IoU) + peso * (1 - similitud coseno del embedding); sin embedding solo IoU.
 *    Resolución óptima con el ALGORITMO HÚNGARO (Kuhn-Munkres, O(n^3)); se descartan los pares fuera de puerta.
 *  - Puerta: un par es válido si IoU >= iouMin, o si ambos tienen embedding y la similitud >= simReaparicion
 *    (reaparición tras una oclusión: la caja pudo moverse).
 *  - Oclusión: una pista sin detección pasa a "ocluida" y conserva su identidad hasta `maxOclusion` fotogramas
 *    seguidos; superado el límite pasa a "perdida" y NO se reutiliza (un recién llegado será otra pista).
 *  - Prudencia: una reaparición solo por apariencia (IoU bajo) se rechaza si otra pista ocluida compite dentro de
 *    `margenAmbiguedad`; se avisa en vez de arriesgar un intercambio. Además se avisa de "posible intercambio"
 *    cuando cruzar dos asignaciones apenas cuesta más que la elegida.
 *
 * Las detecciones VIENEN DE FUERA: aquí no hay modelos. Las alimentarían (sugerencia de investigación, sin
 * verificar): un detector de personas/animales (p. ej. YOLO o el detector de DWPose), SAM 2 (cajas y máscaras
 * propagadas por vídeo) y un extractor de apariencia (re-identificación / embeddings de imagen). Todo eso queda
 * "Pendiente de GPU": este módulo solo está probado con detecciones simuladas.
 *
 * Al integrarse: la salida (pistas con intervalos visibles/ocluidos) se convierte en PersonajeOrigen con
 * `aPersonajesOrigen`; la etapa "seguimiento" de etapas.ts guarda las cajas/máscaras como archivos.
 * Sin verificar: ruido real de detectores, vídeos reales, rendimiento con muchas pistas (el húngaro es cúbico).
 */
import type { Intervalo, PersonajeOrigen } from "./personajes.ts";

export interface Caja { x: number; y: number; w: number; h: number }
export interface Deteccion { caja: Caja; confianza?: number; embedding?: number[] }
export interface DeteccionesFotograma { fotograma: number; detecciones: Deteccion[] }

export interface ParametrosSeguimiento {
  /** IoU mínimo para asociar por posición. */
  iouMin: number;
  /** Peso de la apariencia en el coste (0..1); solo si ambos tienen embedding. */
  pesoApariencia: number;
  /** Similitud coseno mínima para aceptar una reaparición con IoU bajo. */
  simReaparicion: number;
  /** Coste máximo aceptable de un par. */
  costeMax: number;
  /** Máximo de fotogramas seguidos sin detección antes de dar la pista por perdida. */
  maxOclusion: number;
  /** Peso del embedding anterior en la media móvil (0..1). */
  alfaEmbedding: number;
  /** Diferencia de coste por debajo de la cual dos opciones se consideran ambiguas. */
  margenAmbiguedad: number;
  /** Detecciones con confianza menor se ignoran. */
  confianzaMin: number;
}

export const PARAMETROS_POR_DEFECTO: ParametrosSeguimiento = {
  iouMin: 0.25, pesoApariencia: 0.5, simReaparicion: 0.85, costeMax: 0.8, maxOclusion: 30, alfaEmbedding: 0.7, margenAmbiguedad: 0.15, confianzaMin: 0.3,
};

export type EstadoPista = "activa" | "ocluida" | "perdida";

export interface Pista {
  id: string;
  estado: EstadoPista;
  /** Última caja observada (también sirve de predicción durante la oclusión). */
  caja: Caja;
  embedding?: number[];
  primerFotograma: number;
  ultimoFotograma: number;
  /** Fotogramas seguidos sin detección. */
  sinDeteccion: number;
  /** Fotogramas con detección, fusionados en intervalos. */
  visibles: Intervalo[];
  /** Huecos sin detección entre apariciones (o hasta el final) en los que la pista seguía viva. */
  ocluidos: Intervalo[];
  /** Inicio del hueco abierto, si lo hay. */
  huecoDesde: number | null;
}

export type TipoAviso = "posible_intercambio" | "reaparicion_ambigua" | "pista_perdida";
export interface AvisoSeguimiento { tipo: TipoAviso; fotograma: number; pistas: string[]; mensaje: string }
export interface AsignacionDeteccion { fotograma: number; indice: number; pistaId: string }

export interface EstadoSeguimiento {
  params: ParametrosSeguimiento;
  pistas: Pista[];
  siguiente: number;
  /** Último fotograma procesado (-1 si ninguno). */
  ultimoProcesado: number;
  asignaciones: AsignacionDeteccion[];
  avisos: AvisoSeguimiento[];
}

export function iou(a: Caja, b: Caja): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union <= 0 ? 0 : inter / union;
}

export function similitudCoseno(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) throw new RangeError("Los embeddings deben tener la misma longitud (no vacía).");
  let ab = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { ab += a[i] * b[i]; aa += a[i] * a[i]; bb += b[i] * b[i]; }
  return aa === 0 || bb === 0 ? 0 : ab / Math.sqrt(aa * bb);
}

const GRANDE = 1e9;

/**
 * Algoritmo húngaro (Kuhn-Munkres con potenciales, O(k^3)) sobre una matriz rectangular. Devuelve, por fila, la
 * columna asignada o -1. Las celdas con coste >= GRANDE (Infinity) se tratan como prohibidas y nunca se devuelven.
 */
export function asignacionHungara(coste: number[][]): number[] {
  const n = coste.length;
  const m = n === 0 ? 0 : coste[0].length;
  const k = Math.max(n, m);
  if (k === 0) return [];
  const a: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(k + 1).fill(GRANDE));
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) a[i + 1][j + 1] = Math.min(coste[i][j], GRANDE);
  const u = new Array<number>(k + 1).fill(0), v = new Array<number>(k + 1).fill(0);
  const p = new Array<number>(k + 1).fill(0), way = new Array<number>(k + 1).fill(0);
  for (let i = 1; i <= k; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(k + 1).fill(Infinity);
    const usado = new Array<boolean>(k + 1).fill(false);
    do {
      usado[j0] = true;
      const i0 = p[j0];
      let delta = Infinity, j1 = 0;
      for (let j = 1; j <= k; j++) {
        if (usado[j]) continue;
        const cur = a[i0][j] - u[i0] - v[j];
        if (cur < minv[j]) { minv[j] = cur; way[j] = j0; }
        if (minv[j] < delta) { delta = minv[j]; j1 = j; }
      }
      for (let j = 0; j <= k; j++) {
        if (usado[j]) { u[p[j]] += delta; v[j] -= delta; } else minv[j] -= delta;
      }
      j0 = j1;
    } while (p[j0] !== 0);
    do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0 !== 0);
  }
  const out = new Array<number>(n).fill(-1);
  for (let j = 1; j <= k; j++) {
    const i = p[j] - 1, c = j - 1;
    if (i >= 0 && i < n && c < m && coste[i][c] < GRANDE) out[i] = c;
  }
  return out;
}

export function crearSeguimiento(params: Partial<ParametrosSeguimiento> = {}): EstadoSeguimiento {
  const p = { ...PARAMETROS_POR_DEFECTO, ...params };
  if (!Number.isInteger(p.maxOclusion) || p.maxOclusion < 0) throw new RangeError("El máximo de fotogramas de oclusión debe ser un entero >= 0.");
  for (const [k, v] of Object.entries(p)) if (!Number.isFinite(v)) throw new RangeError(`Parámetro de seguimiento no válido: ${k}.`);
  return { params: p, pistas: [], siguiente: 1, ultimoProcesado: -1, asignaciones: [], avisos: [] };
}

function costePar(pista: Pista, d: Deteccion, p: ParametrosSeguimiento): number {
  const solape = iou(pista.caja, d.caja);
  const sim = pista.embedding && d.embedding ? similitudCoseno(pista.embedding, d.embedding) : undefined;
  if (!(solape >= p.iouMin || (sim !== undefined && sim >= p.simReaparicion))) return Infinity;
  const c = sim === undefined ? 1 - solape : (1 - p.pesoApariencia) * (1 - solape) + p.pesoApariencia * (1 - sim);
  return c > p.costeMax ? Infinity : c;
}

function sumarFotograma(intervalos: Intervalo[], f: number) {
  const ultimo = intervalos[intervalos.length - 1];
  if (ultimo && ultimo.hasta === f) ultimo.hasta = f + 1; else intervalos.push({ desde: f, hasta: f + 1 });
}

/** Procesa un fotograma. Los fotogramas deben llegar en orden creciente. Devuelve un estado nuevo (no muta el anterior). */
export function avanzar(estado: EstadoSeguimiento, fotograma: number, detecciones: Deteccion[]): EstadoSeguimiento {
  if (!Number.isInteger(fotograma) || fotograma < 0) throw new RangeError(`Número de fotograma no válido: ${fotograma}.`);
  const p = estado.params;
  const pistas: Pista[] = estado.pistas.map((t) => ({ ...t, visibles: t.visibles.map((i) => ({ ...i })), ocluidos: t.ocluidos.map((i) => ({ ...i })) }));
  const avisos = [...estado.avisos];
  const asignaciones = [...estado.asignaciones];
  let siguiente = estado.siguiente;
  if (fotograma <= estado.ultimoProcesado) throw new RangeError(`Los fotogramas deben llegar en orden creciente (se recibió ${fotograma} tras ${estado.ultimoProcesado}).`);

  const indices = detecciones.map((_, i) => i).filter((i) => (detecciones[i].confianza ?? 1) >= p.confianzaMin);
  const vivas = pistas.filter((t) => t.estado !== "perdida");
  const coste = vivas.map((t) => indices.map((i) => costePar(t, detecciones[i], p)));
  const sol = asignacionHungara(coste);

  const par = new Map<number, number>(); // índice en vivas -> índice en `indices`
  sol.forEach((j, i) => { if (j >= 0) par.set(i, j); });

  // Prudencia 1: reaparición solo por apariencia con competidora cercana -> se rechaza.
  for (const [i, j] of [...par]) {
    const t = vivas[i], d = detecciones[indices[j]];
    if (iou(t.caja, d.caja) >= p.iouMin) continue;
    const rival = vivas.findIndex((r, ri) => ri !== i && coste[ri][j] < Infinity && coste[ri][j] - coste[i][j] < p.margenAmbiguedad);
    if (rival >= 0) {
      par.delete(i);
      avisos.push({ tipo: "reaparicion_ambigua", fotograma, pistas: [t.id, vivas[rival].id], mensaje: `En el fotograma ${fotograma} una reaparición podría ser de ${t.id} o de ${vivas[rival].id}: no se reasigna la identidad (se crea una pista nueva).` });
    }
  }
  // Prudencia 2: aviso de posible intercambio si cruzar dos asignaciones cuesta casi lo mismo.
  const pares = [...par];
  for (let x = 0; x < pares.length; x++) for (let y = x + 1; y < pares.length; y++) {
    const [i1, j1] = pares[x], [i2, j2] = pares[y];
    const cruzado = coste[i1][j2] + coste[i2][j1];
    if (Number.isFinite(cruzado) && cruzado - (coste[i1][j1] + coste[i2][j2]) < p.margenAmbiguedad) {
      avisos.push({ tipo: "posible_intercambio", fotograma, pistas: [vivas[i1].id, vivas[i2].id], mensaje: `En el fotograma ${fotograma} ${vivas[i1].id} y ${vivas[i2].id} son difíciles de distinguir: posible intercambio de identidad.` });
    }
  }

  const asignada = new Set<number>();
  vivas.forEach((t, i) => {
    const j = par.get(i);
    if (j === undefined) return;
    const idx = indices[j];
    const d = detecciones[idx];
    asignada.add(idx);
    if (t.huecoDesde !== null) { t.ocluidos.push({ desde: t.huecoDesde, hasta: fotograma }); t.huecoDesde = null; }
    sumarFotograma(t.visibles, fotograma);
    t.caja = d.caja;
    if (d.embedding) t.embedding = t.embedding && t.embedding.length === d.embedding.length ? t.embedding.map((v, k) => p.alfaEmbedding * v + (1 - p.alfaEmbedding) * d.embedding![k]) : [...d.embedding];
    t.estado = "activa";
    t.sinDeteccion = 0;
    t.ultimoFotograma = fotograma;
    asignaciones.push({ fotograma, indice: idx, pistaId: t.id });
  });

  vivas.forEach((t, i) => {
    if (par.has(i)) return;
    if (t.huecoDesde === null) t.huecoDesde = fotograma;
    t.sinDeteccion += 1;
    t.ultimoFotograma = fotograma;
    if (t.sinDeteccion > p.maxOclusion) {
      t.estado = "perdida";
      t.huecoDesde = null; // el hueco no cuenta como oclusión: se perdió la pista
      avisos.push({ tipo: "pista_perdida", fotograma, pistas: [t.id], mensaje: `La pista ${t.id} lleva más de ${p.maxOclusion} fotogramas sin detección: se da por perdida y no se reasignará.` });
    } else t.estado = "ocluida";
  });

  for (const idx of indices) {
    if (asignada.has(idx)) continue;
    const d = detecciones[idx];
    const id = `pista-${String(siguiente++).padStart(2, "0")}`;
    pistas.push({ id, estado: "activa", caja: d.caja, embedding: d.embedding ? [...d.embedding] : undefined, primerFotograma: fotograma, ultimoFotograma: fotograma, sinDeteccion: 0, visibles: [{ desde: fotograma, hasta: fotograma + 1 }], ocluidos: [], huecoDesde: null });
    asignaciones.push({ fotograma, indice: idx, pistaId: id });
  }
  return { params: p, pistas, siguiente, ultimoProcesado: fotograma, asignaciones, avisos };
}

/** Cierra el seguimiento: los huecos abiertos de pistas aún vivas hasta `ultimoFotograma + 1` cuentan como oclusión. */
export function finalizar(estado: EstadoSeguimiento): EstadoSeguimiento {
  const pistas = estado.pistas.map((t) => {
    const c: Pista = { ...t, visibles: t.visibles.map((i) => ({ ...i })), ocluidos: t.ocluidos.map((i) => ({ ...i })) };
    if (c.huecoDesde !== null && c.estado !== "perdida") { c.ocluidos.push({ desde: c.huecoDesde, hasta: c.ultimoFotograma + 1 }); c.huecoDesde = null; }
    return c;
  });
  return { ...estado, pistas };
}

export interface ResultadoSeguimiento { pistas: Pista[]; asignaciones: AsignacionDeteccion[]; avisos: AvisoSeguimiento[] }

/** Atajo: procesa todos los fotogramas en orden y finaliza. */
export function seguir(frames: DeteccionesFotograma[], params: Partial<ParametrosSeguimiento> = {}): ResultadoSeguimiento {
  let e = crearSeguimiento(params);
  for (const f of [...frames].sort((a, b) => a.fotograma - b.fotograma)) e = avanzar(e, f.fotograma, f.detecciones);
  e = finalizar(e);
  return { pistas: e.pistas, asignaciones: e.asignaciones, avisos: e.avisos };
}

/** Convierte pistas en PersonajeOrigen (los archivos de cajas/máscaras los escribe la etapa de seguimiento). */
export function aPersonajesOrigen(pistas: Pista[], archivos: (pista: Pista) => { cajas: string | null; mascaras: string | null } = () => ({ cajas: null, mascaras: null })): PersonajeOrigen[] {
  return pistas.map((t, i) => {
    const a = archivos(t);
    return { id: `origen-${String(i + 1).padStart(2, "0")}`, pistaId: t.id, intervalosVisibles: t.visibles.map((v) => ({ ...v })), intervalosOcluidos: t.ocluidos.map((v) => ({ ...v })), archivoCajas: a.cajas, archivoMascaras: a.mascaras };
  });
}
