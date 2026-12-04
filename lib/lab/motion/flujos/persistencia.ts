/*
 * Flujos de nodos de Motion Graphics — guardar, cargar (validación estricta), duplicar y biblioteca por usuario.
 * Qué hace: `guardarFlujo` serializa a JSON versionado ({formato, version, flujo}); `cargarFlujo` NO confía en el archivo:
 * límite de tamaño, JSON.parse, rechazo de claves peligrosas (__proto__, constructor, prototype) a cualquier profundidad,
 * lista cerrada de campos y reconstrucción nodo a nodo con las mismas reglas que el grafo (tipos de puerto, ciclos,
 * parámetros). `duplicarFlujo` copia con id/nombre nuevos (sirve de plantilla). `crearBiblioteca` guarda por usuario
 * marcas, proyectos, estilos y referencias (solo datos) sobre un almacén INYECTADO {leer, escribir}.
 * Integración: la pantalla inyecta un almacén que usa `escribirAtomico` de lib/lab/app/nucleo/almacen.ts (temporal + fsync +
 * rename); este módulo no toca el disco. Para Codex: sustituir por lib/store.
 * Sin verificar: concurrencia real entre procesos (la biblioteca serializa sus escrituras en memoria) y archivos enormes.
 */
import { ErrorFlujo, ID_FLUJO, ID_VALIDO, LIMITES_FLUJO, agregarConexion, agregarNodo, crearFlujo, type Flujo } from "./grafo.ts";
import type { Parametros } from "./tipos.ts";

export const FORMATO_FLUJO = "nexusjutsu-flujo" as const;
export const VERSION_FLUJO = 1 as const;
const CLAVES_PELIGROSAS = new Set(["__proto__", "constructor", "prototype"]);
const HERRAMIENTAS = ["historias", "publicidad", "creativa"];

/** `revision` (opcional, entero ≥ 1): versión del flujo guardado en el editor en el momento de exportarlo. Es informativa: al importar no se confía en ella. */
export function guardarFlujo(f: Flujo, o: { revision?: number } = {}): string {
  const rev = o.revision !== undefined && Number.isInteger(o.revision) && o.revision >= 1 && o.revision <= 1_000_000 ? { revision: o.revision } : {};
  return JSON.stringify({ formato: FORMATO_FLUJO, version: VERSION_FLUJO, ...rev, flujo: f }, null, 2);
}

function sinClavesPeligrosas(v: unknown, prof = 0): void {
  if (prof > 12) throw new ErrorFlujo("El archivo del flujo está demasiado anidado.");
  if (Array.isArray(v)) { for (const x of v) sinClavesPeligrosas(x, prof + 1); return; }
  if (v !== null && typeof v === "object") {
    for (const k of Object.getOwnPropertyNames(v)) {
      if (CLAVES_PELIGROSAS.has(k)) throw new ErrorFlujo(`El archivo contiene la clave no permitida «${k}».`);
      sinClavesPeligrosas((v as Record<string, unknown>)[k], prof + 1);
    }
  }
}
const objeto = (v: unknown, que: string): Record<string, unknown> => {
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new ErrorFlujo(`${que} no es válido.`);
  return v as Record<string, unknown>;
};
function soloClaves(o: Record<string, unknown>, permitidas: string[], que: string) {
  for (const k of Object.keys(o)) if (!permitidas.includes(k)) throw new ErrorFlujo(`${que}: campo desconocido «${k}».`);
}
const cadena = (v: unknown, que: string, max = 200): string => {
  if (typeof v !== "string" || v.length === 0 || v.length > max) throw new ErrorFlujo(`${que} no es válido.`);
  return v;
};

/** Valida y reconstruye un flujo desde un texto no confiable. Lanza ErrorFlujo (español) ante cualquier irregularidad. */
export function cargarFlujo(texto: unknown): Flujo {
  if (typeof texto !== "string") throw new ErrorFlujo("El archivo del flujo debe ser texto.");
  if (texto.length > LIMITES_FLUJO.bytes) throw new ErrorFlujo("El archivo del flujo es demasiado grande.");
  let crudo: unknown;
  try { crudo = JSON.parse(texto); } catch { throw new ErrorFlujo("El archivo no es un JSON válido."); }
  sinClavesPeligrosas(crudo);
  const raiz = objeto(crudo, "El archivo");
  soloClaves(raiz, ["formato", "version", "revision", "flujo"], "Archivo");
  if (raiz.formato !== FORMATO_FLUJO) throw new ErrorFlujo("El archivo no es un flujo de Nexusjutsu.");
  if (raiz.version !== VERSION_FLUJO) throw new ErrorFlujo(`Versión de flujo no soportada (${String(raiz.version).slice(0, 20)}).`);
  if (raiz.revision !== undefined && (typeof raiz.revision !== "number" || !Number.isInteger(raiz.revision) || raiz.revision < 1 || raiz.revision > 1_000_000)) throw new ErrorFlujo("La revisión del archivo no es válida.");
  const o = objeto(raiz.flujo, "El flujo");
  soloClaves(o, ["id", "nombre", "herramienta", "plantilla", "creadoEn", "nodos", "conexiones"], "Flujo");
  const id = cadena(o.id, "El identificador del flujo", 60);
  if (!ID_FLUJO.test(id)) throw new ErrorFlujo("El identificador del flujo no es válido.");
  if (o.herramienta !== undefined && !HERRAMIENTAS.includes(String(o.herramienta))) throw new ErrorFlujo("La herramienta del flujo no es válida.");
  if (typeof o.plantilla !== "boolean") throw new ErrorFlujo("El campo «plantilla» debe ser sí/no.");
  let f = crearFlujo({ id, nombre: cadena(o.nombre, "El nombre del flujo", LIMITES_FLUJO.nombre), creadoEn: cadena(o.creadoEn, "La fecha de creación", 40), plantilla: o.plantilla, herramienta: o.herramienta as Flujo["herramienta"] });
  if (!Array.isArray(o.nodos) || o.nodos.length > LIMITES_FLUJO.nodos) throw new ErrorFlujo("La lista de nodos no es válida.");
  if (!Array.isArray(o.conexiones) || o.conexiones.length > LIMITES_FLUJO.conexiones) throw new ErrorFlujo("La lista de conexiones no es válida.");
  for (const n0 of o.nodos) {
    const n = objeto(n0, "Un nodo");
    soloClaves(n, ["id", "tipo", "x", "y", "parametros"], "Nodo");
    const nid = cadena(n.id, "El identificador de un nodo", 40);
    if (!ID_VALIDO.test(nid)) throw new ErrorFlujo(`Identificador de nodo no válido: «${nid.slice(0, 40)}».`);
    const p = objeto(n.parametros, "Los parámetros de un nodo");
    const parametros: Parametros = {};
    for (const [k, v] of Object.entries(p)) {
      if (typeof v !== "string" && typeof v !== "number" && typeof v !== "boolean") throw new ErrorFlujo(`Parámetro «${k.slice(0, 40)}» con valor no permitido.`);
      parametros[k] = v;
    }
    if (typeof n.x !== "number" || typeof n.y !== "number" || !Number.isFinite(n.x) || !Number.isFinite(n.y)) throw new ErrorFlujo("Posición de nodo no válida.");
    f = agregarNodo(f, { id: nid, tipo: cadena(n.tipo, "El tipo de nodo", 40), x: n.x, y: n.y, parametros });
  }
  for (const c0 of o.conexiones) {
    const c = objeto(c0, "Una conexión");
    soloClaves(c, ["desde", "puertoSalida", "hasta", "puertoEntrada"], "Conexión");
    f = agregarConexion(f, { desde: cadena(c.desde, "Origen de conexión", 40), puertoSalida: cadena(c.puertoSalida, "Puerto de salida", 40), hasta: cadena(c.hasta, "Destino de conexión", 40), puertoEntrada: cadena(c.puertoEntrada, "Puerto de entrada", 40) });
  }
  return f;
}

/** Revisión anotada en un archivo exportado (null si no la trae). Llamar solo con un texto que `cargarFlujo` ya aceptó. */
export function revisionDeArchivo(texto: string): number | null {
  try { const r = (JSON.parse(texto) as { revision?: unknown }).revision; return typeof r === "number" && Number.isInteger(r) ? r : null; } catch { return null; }
}

/** Copia independiente con id y nombre nuevos (los ids de nodo se conservan: son locales al flujo). `plantilla` se pone a `comoPlantilla`. */
export function duplicarFlujo(f: Flujo, o: { id: string; nombre?: string; creadoEn: string; comoPlantilla?: boolean }): Flujo {
  const copia = cargarFlujo(guardarFlujo(f)); // pasa por la validación: una copia siempre es un flujo válido y sin referencias compartidas
  const nombre = (o.nombre ?? `${f.nombre} (copia)`).trim().slice(0, LIMITES_FLUJO.nombre);
  if (!ID_FLUJO.test(o.id)) throw new ErrorFlujo("Identificador de flujo no válido.");
  if (nombre === "") throw new ErrorFlujo("El nombre del flujo no puede estar vacío.");
  return { ...copia, id: o.id, nombre, creadoEn: o.creadoEn, plantilla: o.comoPlantilla ?? false };
}

/* ---------------- biblioteca por usuario ---------------- */
export type CategoriaBiblioteca = "marcas" | "proyectos" | "estilos" | "referencias";
export const CATEGORIAS: CategoriaBiblioteca[] = ["marcas", "proyectos", "estilos", "referencias"];
export interface EntradaBiblioteca { id: string; nombre: string; datos: Record<string, string | number | boolean> }
export type DatosBiblioteca = Record<CategoriaBiblioteca, EntradaBiblioteca[]> & { version: 1 };
export interface AlmacenTexto { leer(): Promise<string | null>; escribir(texto: string): Promise<void> }
export const MAX_ENTRADAS_BIBLIOTECA = 200;

const vacia = (): DatosBiblioteca => ({ version: 1, marcas: [], proyectos: [], estilos: [], referencias: [] });

function validarBiblioteca(texto: string): DatosBiblioteca {
  let crudo: unknown;
  try { crudo = JSON.parse(texto); } catch { throw new ErrorFlujo("La biblioteca guardada está dañada."); }
  sinClavesPeligrosas(crudo);
  const r = objeto(crudo, "La biblioteca");
  soloClaves(r, ["version", ...CATEGORIAS], "Biblioteca");
  if (r.version !== 1) throw new ErrorFlujo("Versión de biblioteca no soportada.");
  const d = vacia();
  for (const cat of CATEGORIAS) {
    const lista = r[cat];
    if (!Array.isArray(lista) || lista.length > MAX_ENTRADAS_BIBLIOTECA) throw new ErrorFlujo(`La lista «${cat}» no es válida.`);
    for (const e0 of lista) d[cat].push(entradaValida(e0));
  }
  return d;
}
function entradaValida(e0: unknown): EntradaBiblioteca {
  const e = objeto(e0, "Una entrada de la biblioteca");
  soloClaves(e, ["id", "nombre", "datos"], "Entrada");
  const id = cadena(e.id, "El id de la entrada", 60);
  if (!ID_FLUJO.test(id)) throw new ErrorFlujo("El id de la entrada no es válido.");
  const nombre = cadena(e.nombre, "El nombre de la entrada", 120);
  const dd = objeto(e.datos, "Los datos de la entrada");
  const datos: EntradaBiblioteca["datos"] = {};
  const claves = Object.keys(dd);
  if (claves.length > 30) throw new ErrorFlujo("Demasiados datos en una entrada (máximo 30).");
  for (const k of claves) {
    const v = dd[k];
    if (typeof v === "string" ? v.length > 2000 : typeof v !== "number" && typeof v !== "boolean") throw new ErrorFlujo(`Dato «${k.slice(0, 40)}» no válido.`);
    datos[k] = v as string | number | boolean;
  }
  return { id, nombre, datos };
}

export function crearBiblioteca(almacen: AlmacenTexto) {
  let cola: Promise<unknown> = Promise.resolve();
  const serie = <T>(fn: () => Promise<T>): Promise<T> => { const p = cola.then(fn, fn); cola = p.catch(() => {}); return p; };
  const leer = async (): Promise<DatosBiblioteca> => { const t = await almacen.leer(); return t === null ? vacia() : validarBiblioteca(t); };
  return {
    leer,
    agregar: (cat: CategoriaBiblioteca, e: EntradaBiblioteca) => serie(async () => {
      if (!CATEGORIAS.includes(cat)) throw new ErrorFlujo("Categoría de biblioteca desconocida.");
      const entrada = entradaValida(e);
      const d = await leer();
      if (d[cat].some((x) => x.id === entrada.id)) throw new ErrorFlujo(`Ya existe «${entrada.id}» en ${cat}.`);
      if (d[cat].length >= MAX_ENTRADAS_BIBLIOTECA) throw new ErrorFlujo(`La lista «${cat}» está llena.`);
      d[cat].push(entrada);
      await almacen.escribir(JSON.stringify(d, null, 2));
      return entrada;
    }),
    quitar: (cat: CategoriaBiblioteca, id: string) => serie(async () => {
      if (!CATEGORIAS.includes(cat)) throw new ErrorFlujo("Categoría de biblioteca desconocida.");
      const d = await leer();
      const n = d[cat].length;
      d[cat] = d[cat].filter((x) => x.id !== id);
      if (d[cat].length === n) return false;
      await almacen.escribir(JSON.stringify(d, null, 2));
      return true;
    }),
  };
}
