/*
 * Flujos de nodos de Motion Graphics — soporte del EDITOR VISUAL (lienzo): catálogo para el cliente, validación en el SERVIDOR
 * de un grafo enviado por el editor y estado por nodo para pintarlo.
 * Qué hace: `catalogoEditor` entrega los TIPOS_NODO en forma serializable (puertos tipados, parámetros, motor). `validarGrafoEditor`
 * recibe el TEXTO JSON del editor (no confiable: tamaño, claves peligrosas, lista cerrada de campos) y devuelve TODOS los problemas
 * de golpe, cada uno asociado a un nodo o a una conexión para mostrarlo junto a él. Dos gravedades: «error» (el grafo es inválido
 * y NO se guarda: nodo/tipo/puerto desconocido, tipos de puerto incompatibles, ciclo, entrada ocupada dos veces, parámetro inválido,
 * límites) e «incompleto» (falta una entrada obligatoria o un parámetro requerido: se puede guardar como borrador pero `listo` es
 * false y el nodo queda bloqueado en el plan). Si no hay errores, `flujo` es un Flujo reconstruido con las reglas de grafo.ts.
 * `estadosEditor` combina plan + último trabajo para dar a cada nodo: ejecutado / pendiente de motor / error / bloqueado / listo…
 * Integración: lo usan las rutas /api/motion/flujos/:id/* de paginas/motion-automatizacion.ts; lógica pura, sin E/S. La validación
 * del cliente (estatico/nodos.js) es solo ayuda: esta es la que manda.
 * Sin verificar: grafos de decenas de miles de elementos (el tope es 100 nodos / 300 conexiones).
 */
import { ErrorFlujo, ID_VALIDO, LIMITES_FLUJO, agregarConexion, agregarNodo, planificar, type Conexion, type Flujo, type PlanFlujo } from "./grafo.ts";
import { TIPOS_NODO, puertosCompatibles, tipoNodo, validarParametros, type Parametros } from "./tipos.ts";
import type { EstadoPaso, PasoFlujo } from "./ejecucion.ts";

export const LIMITE_COORDENADA = 50_000;
const PELIGROSAS = new Set(["__proto__", "constructor", "prototype"]);

export interface CatalogoNodo {
  id: string; etiqueta: string; descripcion: string; ejecutable: boolean; motor: string; motivoNoEjecutable?: string;
  /** Grupo de la paleta: «Motion Graphics» o «Secuencia». */
  categoria: string;
  entradas: { id: string; tipo: string; etiqueta: string; requerido: boolean }[];
  salidas: { id: string; tipo: string; etiqueta: string }[];
  parametros: { id: string; etiqueta: string; tipo: string; requerido: boolean; max?: number; min?: number; maxNumero?: number; opciones?: string[]; porDefecto?: string | number | boolean }[];
}
export function catalogoEditor(): CatalogoNodo[] {
  return TIPOS_NODO.map((t) => ({
    id: t.id, etiqueta: t.etiqueta, descripcion: t.descripcion, ejecutable: t.ejecutable, motor: t.motor, categoria: t.categoria ?? "Motion Graphics",
    ...(t.motivoNoEjecutable ? { motivoNoEjecutable: t.motivoNoEjecutable } : {}),
    entradas: t.entradas.map((p) => ({ id: p.id, tipo: p.tipo, etiqueta: p.etiqueta, requerido: p.requerido })),
    salidas: t.salidas.map((p) => ({ id: p.id, tipo: p.tipo, etiqueta: p.etiqueta })),
    parametros: t.parametros.map((p) => ({ id: p.id, etiqueta: p.etiqueta, tipo: p.tipo, requerido: !!p.requerido, ...(p.max !== undefined ? { max: p.max } : {}), ...(p.min !== undefined ? { min: p.min } : {}), ...(p.maxNumero !== undefined ? { maxNumero: p.maxNumero } : {}), ...(p.opciones ? { opciones: p.opciones } : {}), ...(p.porDefecto !== undefined ? { porDefecto: p.porDefecto } : {}) })),
  }));
}

/** Para cada tipo de puerto de SALIDA, los tipos de ENTRADA que acepta (misma regla que el servidor: `puertosCompatibles`). */
export function compatibilidadPuertos(): Record<string, string[]> {
  const tipos = [...new Set(TIPOS_NODO.flatMap((t) => [...t.entradas, ...t.salidas].map((p) => p.tipo)))];
  return Object.fromEntries(tipos.map((s) => [s, tipos.filter((e) => puertosCompatibles(s, e))]));
}

export type Gravedad = "error" | "incompleto";
export interface ProblemaEditor { gravedad: Gravedad; mensaje: string; nodo?: string; conexion?: number }
export interface ResultadoEditor {
  /** true si no hay ningún problema de gravedad «error» (se puede guardar). */
  valido: boolean;
  /** true solo si además no falta nada (ningún «incompleto») y el plan no tiene nodos bloqueados por entradas/parámetros. */
  listo: boolean;
  problemas: ProblemaEditor[];
  /** Solo si `valido`. */
  flujo?: Flujo;
  plan?: PlanFlujo;
  version?: number;
}

function sinPeligrosas(v: unknown, prof = 0): string | null {
  if (prof > 8) return "El grafo está demasiado anidado.";
  if (Array.isArray(v)) { for (const x of v) { const e = sinPeligrosas(x, prof + 1); if (e) return e; } return null; }
  if (v !== null && typeof v === "object") {
    for (const k of Object.getOwnPropertyNames(v)) {
      if (PELIGROSAS.has(k)) return `El grafo contiene la clave no permitida «${k}».`;
      const e = sinPeligrosas((v as Record<string, unknown>)[k], prof + 1);
      if (e) return e;
    }
  }
  return null;
}
const esObjeto = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const corto = (s: unknown, n = 40) => String(s).slice(0, n);

/**
 * Valida el grafo del editor. `base` aporta los datos del flujo que el editor no cambia (id, herramienta, plantilla, creadoEn, nombre).
 * Nunca lanza por un grafo malo: devuelve `valido:false` con los problemas.
 */
export function validarGrafoEditor(texto: unknown, base: Pick<Flujo, "id" | "nombre" | "herramienta" | "plantilla" | "creadoEn">): ResultadoEditor {
  const problemas: ProblemaEditor[] = [];
  const fallo = (mensaje: string, o: { nodo?: string; conexion?: number } = {}) => problemas.push({ gravedad: "error", mensaje, ...o });
  const falla = (): ResultadoEditor => ({ valido: false, listo: false, problemas });
  if (typeof texto !== "string") { fallo("El grafo debe enviarse como texto JSON."); return falla(); }
  if (texto.length > LIMITES_FLUJO.bytes) { fallo(`El grafo es demasiado grande (máximo ${Math.round(LIMITES_FLUJO.bytes / 1024)} KB).`); return falla(); }
  let crudo: unknown;
  try { crudo = JSON.parse(texto); } catch { fallo("El grafo no es un JSON válido."); return falla(); }
  const peligro = sinPeligrosas(crudo);
  if (peligro) { fallo(peligro); return falla(); }
  if (!esObjeto(crudo)) { fallo("El grafo no es válido."); return falla(); }
  for (const k of Object.keys(crudo)) if (!["version", "nombre", "nodos", "conexiones"].includes(k)) fallo(`Campo desconocido «${corto(k)}» en el grafo.`);
  let nombre = base.nombre;
  if (crudo.nombre !== undefined) {
    if (typeof crudo.nombre !== "string" || crudo.nombre.trim() === "" || crudo.nombre.trim().length > LIMITES_FLUJO.nombre) fallo(`El nombre debe tener entre 1 y ${LIMITES_FLUJO.nombre} caracteres.`);
    else nombre = crudo.nombre.trim();
  }
  if (!Array.isArray(crudo.nodos)) { fallo("La lista de nodos no es válida."); return falla(); }
  if (!Array.isArray(crudo.conexiones)) { fallo("La lista de conexiones no es válida."); return falla(); }
  if (crudo.nodos.length > LIMITES_FLUJO.nodos) fallo(`Un flujo admite como máximo ${LIMITES_FLUJO.nodos} nodos.`);
  if (crudo.conexiones.length > LIMITES_FLUJO.conexiones) fallo(`Un flujo admite como máximo ${LIMITES_FLUJO.conexiones} conexiones.`);
  if (problemas.length) return falla();

  // --- nodos ---
  const nodos: { id: string; tipo: string; x: number; y: number; parametros: Parametros }[] = [];
  const vistos = new Set<string>();
  for (const n of crudo.nodos) {
    if (!esObjeto(n)) { fallo("Un nodo no es válido."); continue; }
    for (const k of Object.keys(n)) if (!["id", "tipo", "x", "y", "parametros"].includes(k)) fallo(`Nodo: campo desconocido «${corto(k)}».`, { nodo: typeof n.id === "string" ? corto(n.id) : undefined });
    const id = typeof n.id === "string" ? n.id : "";
    if (!ID_VALIDO.test(id)) { fallo(`Identificador de nodo no válido: «${corto(n.id)}».`); continue; }
    if (vistos.has(id)) { fallo(`Hay dos nodos con el identificador «${id}».`, { nodo: id }); continue; }
    vistos.add(id);
    const def = typeof n.tipo === "string" ? tipoNodo(n.tipo) : undefined;
    if (!def) { fallo(`Tipo de nodo desconocido: «${corto(n.tipo)}».`, { nodo: id }); continue; }
    if (typeof n.x !== "number" || typeof n.y !== "number" || !Number.isFinite(n.x) || !Number.isFinite(n.y)) { fallo("Posición de nodo no válida.", { nodo: id }); continue; }
    if (Math.abs(n.x) > LIMITE_COORDENADA || Math.abs(n.y) > LIMITE_COORDENADA) { fallo(`La posición del nodo debe estar entre -${LIMITE_COORDENADA} y ${LIMITE_COORDENADA}.`, { nodo: id }); continue; }
    if (!esObjeto(n.parametros)) { fallo("Los parámetros del nodo no son válidos.", { nodo: id }); continue; }
    const parametros: Parametros = {};
    let okP = true;
    for (const [k, v] of Object.entries(n.parametros)) {
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") { fallo(`Parámetro «${corto(k)}» con valor no permitido.`, { nodo: id }); okP = false; break; }
      parametros[k] = v;
    }
    if (!okP) continue;
    for (const e of validarParametros(def, parametros)) problemas.push({ gravedad: e.startsWith("Falta ") ? "incompleto" : "error", mensaje: e, nodo: id });
    nodos.push({ id, tipo: def.id, x: Math.round(n.x), y: Math.round(n.y), parametros });
  }

  // --- conexiones ---
  const porId = new Map(nodos.map((n) => [n.id, n]));
  const conexiones: Conexion[] = [];
  const ocupadas = new Set<string>();
  crudo.conexiones.forEach((c, i) => {
    if (!esObjeto(c)) { fallo("Una conexión no es válida.", { conexion: i }); return; }
    for (const k of Object.keys(c)) if (!["desde", "puertoSalida", "hasta", "puertoEntrada"].includes(k)) fallo(`Conexión: campo desconocido «${corto(k)}».`, { conexion: i });
    const [desde, ps, hasta, pe] = [c.desde, c.puertoSalida, c.hasta, c.puertoEntrada];
    if (typeof desde !== "string" || typeof ps !== "string" || typeof hasta !== "string" || typeof pe !== "string") { fallo("Una conexión no es válida.", { conexion: i }); return; }
    const a = porId.get(desde), b = porId.get(hasta);
    if (!a || !b) { fallo("La conexión apunta a un nodo que no existe.", { conexion: i, nodo: b ? hasta : a ? desde : undefined }); return; }
    if (a.id === b.id) { fallo("Un nodo no puede conectarse consigo mismo.", { conexion: i, nodo: a.id }); return; }
    const salida = tipoNodo(a.tipo)!.salidas.find((p) => p.id === ps);
    const entrada = tipoNodo(b.tipo)!.entradas.find((p) => p.id === pe);
    if (!salida) { fallo(`El nodo «${a.id}» no tiene la salida «${corto(ps)}».`, { conexion: i, nodo: a.id }); return; }
    if (!entrada) { fallo(`El nodo «${b.id}» no tiene la entrada «${corto(pe)}».`, { conexion: i, nodo: b.id }); return; }
    if (!puertosCompatibles(salida.tipo, entrada.tipo)) { fallo(`No se puede conectar «${salida.etiqueta}» (${salida.tipo}) con «${entrada.etiqueta}» (${entrada.tipo}).`, { conexion: i, nodo: b.id }); return; }
    const clave = `${hasta}\u0000${pe}`;
    if (ocupadas.has(clave)) { fallo(`La entrada «${entrada.etiqueta}» de «${b.id}» ya está conectada.`, { conexion: i, nodo: b.id }); return; }
    ocupadas.add(clave);
    conexiones.push({ desde, puertoSalida: ps, hasta, puertoEntrada: pe });
  });

  // --- ciclos (Kahn sobre las conexiones ya válidas) ---
  if (!problemas.some((p) => p.gravedad === "error")) {
    const grado = new Map(nodos.map((n) => [n.id, 0]));
    for (const c of conexiones) grado.set(c.hasta, (grado.get(c.hasta) ?? 0) + 1);
    const cola = nodos.filter((n) => grado.get(n.id) === 0).map((n) => n.id);
    let n = 0;
    while (cola.length) {
      const id = cola.shift()!; n++;
      for (const c of conexiones) if (c.desde === id) { const g = (grado.get(c.hasta) ?? 0) - 1; grado.set(c.hasta, g); if (g === 0) cola.push(c.hasta); }
    }
    if (n !== nodos.length) for (const [id, g] of grado) if (g > 0) fallo("Este nodo forma parte de un ciclo; el flujo debe avanzar siempre hacia delante.", { nodo: id });
  }

  // --- entradas obligatorias sin conectar (borrador, no error) ---
  for (const n of nodos) for (const p of tipoNodo(n.tipo)!.entradas) {
    if (p.requerido && !ocupadas.has(`${n.id}\u0000${p.id}`)) problemas.push({ gravedad: "incompleto", mensaje: `Falta conectar la entrada «${p.etiqueta}».`, nodo: n.id });
  }

  if (problemas.some((p) => p.gravedad === "error")) return falla();
  // Reconstrucción con las reglas del grafo (defensa en profundidad: aquí no debería lanzar).
  let flujo: Flujo = { id: base.id, nombre, ...(base.herramienta ? { herramienta: base.herramienta } : {}), plantilla: base.plantilla, creadoEn: base.creadoEn, nodos: [], conexiones: [] };
  try {
    for (const n of nodos) flujo = agregarNodo(flujo, n);
    for (const c of conexiones) flujo = agregarConexion(flujo, c);
  } catch (x) {
    if (x instanceof ErrorFlujo) { fallo(x.message); return falla(); }
    throw x;
  }
  const plan = planificar(flujo);
  const version = typeof crudo.version === "number" && Number.isInteger(crudo.version) ? crudo.version : undefined;
  return { valido: true, listo: !problemas.some((p) => p.gravedad === "incompleto"), problemas, flujo, plan, ...(version !== undefined ? { version } : {}) };
}

/* ---------------- estado por nodo para pintar el lienzo ---------------- */
export type EstadoVisual = "ejecutado" | "pendiente-motor" | "error" | "bloqueado" | "listo" | "en-curso" | "contexto" | "omitido";
export interface EstadoNodoVisual { estado: EstadoVisual; detalle: string }
export interface UltimoTrabajo { estado: string; mensaje?: string | null; pasos?: Pick<PasoFlujo, "id" | "estado" | "detalle">[] | null }

/** Estado de cada nodo del plan, combinado con el último trabajo del flujo (si lo hay). Nunca marca «ejecutado» sin informe real. */
export function estadosEditor(plan: PlanFlujo, trabajo: UltimoTrabajo | null): Record<string, EstadoNodoVisual> {
  const salida: Record<string, EstadoNodoVisual> = {};
  const pasos = new Map((trabajo?.pasos ?? []).map((p) => [p.id, p]));
  for (const n of plan.nodos) {
    const motorAusente = n.motor === "local-no-disponible";
    const base: EstadoNodoVisual = n.estado === "listo" ? { estado: "listo", detalle: "Listo para ejecutar." } : { estado: motorAusente ? "pendiente-motor" : "bloqueado", detalle: n.motivos[0] ?? "Bloqueado." };
    if (!trabajo) { salida[n.id] = base; continue; }
    if (trabajo.estado === "en-cola" || trabajo.estado === "ejecutando") { salida[n.id] = n.estado === "listo" ? { estado: "en-curso", detalle: trabajo.estado === "en-cola" ? "En cola." : "Ejecutándose." } : base; continue; }
    if (trabajo.estado === "fallido" || trabajo.estado === "cancelado") { salida[n.id] = n.estado === "listo" ? { estado: "error", detalle: (trabajo.mensaje || (trabajo.estado === "cancelado" ? "El trabajo se canceló." : "El trabajo falló.")).slice(0, 400) } : base; continue; }
    if (trabajo.estado === "completado") {
      const p = pasos.get(n.id);
      if (!p) { salida[n.id] = n.estado === "listo" ? { estado: "omitido", detalle: "El informe no menciona este nodo (el flujo cambió después de ejecutarse)." } : base; continue; }
      const m: Record<EstadoPaso, EstadoVisual> = { ejecutado: "ejecutado", contexto: "contexto", omitido: "omitido", bloqueado: motorAusente ? "pendiente-motor" : "bloqueado" };
      salida[n.id] = { estado: m[p.estado] ?? "bloqueado", detalle: (p.detalle || base.detalle).slice(0, 400) };
      continue;
    }
    salida[n.id] = base;
  }
  return salida;
}
