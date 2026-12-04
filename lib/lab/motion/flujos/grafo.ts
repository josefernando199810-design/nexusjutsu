/*
 * Flujos de nodos de Motion Graphics — grafo: nodos, conexiones, validación de tipos, ciclos, orden topológico y plan.
 * Qué hace: operaciones PURAS e inmutables (devuelven un flujo nuevo o lanzan ErrorFlujo con mensaje en español) para
 * añadir/quitar nodos y conexiones; `ordenTopologico` (Kahn, estable); `planificar` marca por nodo si puede ejecutarse HOY
 * o está bloqueado y por qué (tipo sin motor local, entrada requerida sin conectar, parámetros inválidos o un nodo
 * anterior bloqueado). Un nodo bloqueado nunca se da por hecho.
 * Integración: lo usan persistencia.ts, modo-sencillo.ts y la pantalla; un ejecutor futuro recorrerá `plan.orden` y
 * lanzará solo los nodos «listo» con las herramientas de lib/lab/motion/herramientas (hoy NO ejecuta nada).
 * Sin verificar: ejecución de extremo a extremo de un flujo; solo está probada la planificación (simulada, sin ffmpeg).
 */
import { puertosCompatibles, tipoNodo, validarParametros, type Parametros } from "./tipos.ts";

export class ErrorFlujo extends Error {
  constructor(mensaje: string) { super(mensaje); this.name = "ErrorFlujo"; }
}

export const LIMITES_FLUJO = { nodos: 100, conexiones: 300, bytes: 512 * 1024, nombre: 120 } as const;
export const ID_VALIDO = /^[a-z][a-z0-9-]{0,39}$/;
export const ID_FLUJO = /^[a-z0-9][a-z0-9-]{0,59}$/;

export interface NodoFlujo { id: string; tipo: string; x: number; y: number; parametros: Parametros }
export interface Conexion { desde: string; puertoSalida: string; hasta: string; puertoEntrada: string }
export interface Flujo {
  id: string; nombre: string; herramienta?: "historias" | "publicidad" | "creativa"; plantilla: boolean;
  creadoEn: string; nodos: NodoFlujo[]; conexiones: Conexion[];
}

export function crearFlujo(o: { id: string; nombre: string; herramienta?: Flujo["herramienta"]; plantilla?: boolean; creadoEn: string }): Flujo {
  const nombre = o.nombre.trim();
  if (!ID_FLUJO.test(o.id)) throw new ErrorFlujo("Identificador de flujo no válido.");
  if (nombre === "" || nombre.length > LIMITES_FLUJO.nombre) throw new ErrorFlujo(`El nombre del flujo debe tener entre 1 y ${LIMITES_FLUJO.nombre} caracteres.`);
  return { id: o.id, nombre, ...(o.herramienta ? { herramienta: o.herramienta } : {}), plantilla: o.plantilla ?? false, creadoEn: o.creadoEn, nodos: [], conexiones: [] };
}

const buscar = (f: Flujo, id: string) => f.nodos.find((n) => n.id === id);

export function agregarNodo(f: Flujo, n: { id: string; tipo: string; x?: number; y?: number; parametros?: Parametros }): Flujo {
  const def = tipoNodo(n.tipo);
  if (!def) throw new ErrorFlujo(`Tipo de nodo desconocido: «${n.tipo}».`);
  if (!ID_VALIDO.test(n.id)) throw new ErrorFlujo(`Identificador de nodo no válido: «${n.id}».`);
  if (buscar(f, n.id)) throw new ErrorFlujo(`Ya existe un nodo «${n.id}».`);
  if (f.nodos.length >= LIMITES_FLUJO.nodos) throw new ErrorFlujo(`Un flujo admite como máximo ${LIMITES_FLUJO.nodos} nodos.`);
  const parametros: Parametros = { ...(n.parametros ?? {}) };
  const errores = validarParametros(def, parametros).filter((e) => !e.startsWith("Falta ")); // «falta» se informa en el plan, no impide crear el nodo
  if (errores.length) throw new ErrorFlujo(errores[0]);
  const x = Number.isFinite(n.x) ? Number(n.x) : 0, y = Number.isFinite(n.y) ? Number(n.y) : 0;
  return { ...f, nodos: [...f.nodos, { id: n.id, tipo: n.tipo, x, y, parametros }] };
}

export function quitarNodo(f: Flujo, id: string): Flujo {
  if (!buscar(f, id)) throw new ErrorFlujo(`No existe el nodo «${id}».`);
  return { ...f, nodos: f.nodos.filter((n) => n.id !== id), conexiones: f.conexiones.filter((c) => c.desde !== id && c.hasta !== id) };
}

export function actualizarParametros(f: Flujo, id: string, parametros: Parametros): Flujo {
  const n = buscar(f, id);
  if (!n) throw new ErrorFlujo(`No existe el nodo «${id}».`);
  const errores = validarParametros(tipoNodo(n.tipo)!, parametros).filter((e) => !e.startsWith("Falta "));
  if (errores.length) throw new ErrorFlujo(errores[0]);
  return { ...f, nodos: f.nodos.map((x) => (x.id === id ? { ...x, parametros: { ...parametros } } : x)) };
}

/** ¿Hay camino de `origen` a `destino` siguiendo las conexiones? */
function alcanza(conexiones: Conexion[], origen: string, destino: string): boolean {
  const visto = new Set<string>(), pila = [origen];
  while (pila.length) {
    const a = pila.pop()!;
    if (a === destino) return true;
    if (visto.has(a)) continue;
    visto.add(a);
    for (const c of conexiones) if (c.desde === a) pila.push(c.hasta);
  }
  return false;
}

export function agregarConexion(f: Flujo, c: Conexion): Flujo {
  const a = buscar(f, c.desde), b = buscar(f, c.hasta);
  if (!a || !b) throw new ErrorFlujo("La conexión apunta a un nodo que no existe.");
  if (a.id === b.id) throw new ErrorFlujo("Un nodo no puede conectarse consigo mismo.");
  const salida = tipoNodo(a.tipo)!.salidas.find((p) => p.id === c.puertoSalida);
  const entrada = tipoNodo(b.tipo)!.entradas.find((p) => p.id === c.puertoEntrada);
  if (!salida) throw new ErrorFlujo(`El nodo «${a.id}» no tiene la salida «${c.puertoSalida}».`);
  if (!entrada) throw new ErrorFlujo(`El nodo «${b.id}» no tiene la entrada «${c.puertoEntrada}».`);
  if (!puertosCompatibles(salida.tipo, entrada.tipo)) throw new ErrorFlujo(`No se puede conectar «${salida.etiqueta}» (${salida.tipo}) con «${entrada.etiqueta}» (${entrada.tipo}).`);
  if (f.conexiones.some((x) => x.hasta === c.hasta && x.puertoEntrada === c.puertoEntrada)) throw new ErrorFlujo(`La entrada «${entrada.etiqueta}» de «${b.id}» ya está conectada.`);
  if (f.conexiones.length >= LIMITES_FLUJO.conexiones) throw new ErrorFlujo(`Un flujo admite como máximo ${LIMITES_FLUJO.conexiones} conexiones.`);
  if (alcanza(f.conexiones, b.id, a.id)) throw new ErrorFlujo("Esa conexión crearía un ciclo; el flujo debe avanzar siempre hacia delante.");
  return { ...f, conexiones: [...f.conexiones, { desde: c.desde, puertoSalida: c.puertoSalida, hasta: c.hasta, puertoEntrada: c.puertoEntrada }] };
}

export function quitarConexion(f: Flujo, c: Conexion): Flujo {
  const resto = f.conexiones.filter((x) => !(x.desde === c.desde && x.puertoSalida === c.puertoSalida && x.hasta === c.hasta && x.puertoEntrada === c.puertoEntrada));
  if (resto.length === f.conexiones.length) throw new ErrorFlujo("Esa conexión no existe.");
  return { ...f, conexiones: resto };
}

/** Orden topológico estable (Kahn; empates por orden de inserción). Lanza si hay un ciclo (p. ej. en un archivo cargado). */
export function ordenTopologico(f: Flujo): string[] {
  const grado = new Map(f.nodos.map((n) => [n.id, 0]));
  for (const c of f.conexiones) grado.set(c.hasta, (grado.get(c.hasta) ?? 0) + 1);
  const cola = f.nodos.filter((n) => grado.get(n.id) === 0).map((n) => n.id);
  const orden: string[] = [];
  while (cola.length) {
    const id = cola.shift()!;
    orden.push(id);
    for (const c of f.conexiones) if (c.desde === id) {
      const g = (grado.get(c.hasta) ?? 0) - 1;
      grado.set(c.hasta, g);
      if (g === 0) cola.push(c.hasta);
    }
  }
  if (orden.length !== f.nodos.length) throw new ErrorFlujo("El flujo contiene un ciclo.");
  return orden;
}

export function tieneCiclo(f: Flujo): boolean {
  try { ordenTopologico(f); return false; } catch { return true; }
}

export interface EstadoNodo { id: string; tipo: string; etiqueta: string; estado: "listo" | "bloqueado"; motivos: string[]; motor: string }
export interface PlanFlujo { orden: string[]; nodos: EstadoNodo[]; listos: number; bloqueados: number; avisos: string[] }

export function planificar(f: Flujo): PlanFlujo {
  const orden = ordenTopologico(f);
  const estado = new Map<string, EstadoNodo>();
  for (const id of orden) {
    const n = buscar(f, id)!, def = tipoNodo(n.tipo)!;
    const motivos: string[] = [];
    if (!def.ejecutable) motivos.push(def.motivoNoEjecutable ?? "No ejecutable en este entorno.");
    for (const e of validarParametros(def, n.parametros)) motivos.push(e);
    for (const p of def.entradas) {
      const con = f.conexiones.find((c) => c.hasta === n.id && c.puertoEntrada === p.id);
      if (!con) { if (p.requerido) motivos.push(`Falta conectar la entrada «${p.etiqueta}».`); continue; }
      const previo = estado.get(con.desde)!;
      if (previo.estado === "bloqueado") motivos.push(`Depende de «${previo.etiqueta}» (${con.desde}), que está bloqueado.`);
    }
    estado.set(id, { id, tipo: n.tipo, etiqueta: def.etiqueta, estado: motivos.length ? "bloqueado" : "listo", motivos, motor: def.motor });
  }
  const nodos = orden.map((id) => estado.get(id)!);
  const listos = nodos.filter((x) => x.estado === "listo").length;
  const avisos: string[] = [];
  if (nodos.some((x) => x.motor === "local-no-disponible")) avisos.push("Hay nodos que necesitan un motor local (IA/voz/3D) que no está disponible aquí: quedan bloqueados, no se simulan.");
  if (f.nodos.length === 0) avisos.push("El flujo está vacío.");
  return { orden, nodos, listos, bloqueados: nodos.length - listos, avisos };
}
