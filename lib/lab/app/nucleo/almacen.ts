// Aplicación de laboratorio — persistencia REAL en disco (sustituye a los dobles en memoria del laboratorio).
// Qué hace: una colección JSON por archivo (`<datos>/<nombre>.json`) con la forma de lib/store (list/get/insert/update/remove).
// Escritura atómica: archivo temporal único + fsync + rename (+ fsync del directorio), serializada por colección. Si el
// proceso muere a mitad, queda el archivo anterior entero; los temporales huérfanos se borran al abrir.
// Al integrarse en la versión de Codex: sustituir por lib/store (misma interfaz). Sin verificar: Windows (rename sobre
// archivo abierto por antivirus) y varios procesos a la vez (el cerrojo es de este proceso).
import { randomUUID } from "node:crypto";
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

export type Fila = { id: string; [clave: string]: unknown };
export type Almacen<T extends Fila> = {
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  insert(item: Omit<T, "id"> & { id?: string }): Promise<T>;
  update(id: string, patch: Partial<Omit<T, "id">>): Promise<T | null>;
  remove(id: string): Promise<boolean>;
};

const NOMBRE = /^[a-z][a-z0-9-]{0,40}$/;
export const MAX_COLECCION_BYTES = 64 * 1024 * 1024;

/** Escribe `texto` en `ruta` de forma atómica (temporal + fsync + rename + fsync del directorio). */
export async function escribirAtomico(ruta: string, texto: string | Uint8Array): Promise<void> {
  const dir = resolve(ruta, "..");
  const tmp = `${ruta}.${randomUUID()}.tmp`;
  const fh = await open(tmp, "wx");
  try {
    await fh.writeFile(texto);
    await fh.sync();
  } finally {
    await fh.close();
  }
  try {
    await rename(tmp, ruta);
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
  try { const d = await open(dir, "r"); try { await d.sync(); } finally { await d.close(); } } catch { /* algunos sistemas no permiten fsync de directorios */ }
}

/** Borra temporales huérfanos de escrituras interrumpidas. Devuelve cuántos borró. */
export async function limpiarTemporales(dir: string): Promise<number> {
  let n = 0;
  for (const f of await readdir(dir).catch(() => [] as string[])) {
    if (/\.[0-9a-f-]{36}\.tmp$/.test(f)) { await rm(join(dir, f), { force: true }); n++; }
  }
  return n;
}

// Una sola instancia por archivo en este proceso: si dos módulos abren la misma tabla (p. ej. «recursos», que escribe Modelos
// y leen Prompts e Imagen), comparten caché y cola de escrituras y nunca ven datos atrasados ni se pisan.
const ABIERTOS = new Map<string, Almacen<Fila>>();

export function crearAlmacenArchivo<T extends Fila>(dir: string, nombre: string, opciones: { nuevoId?: () => string } = {}): Almacen<T> {
  if (!NOMBRE.test(nombre)) throw new Error(`Nombre de colección no válido: ${nombre}`);
  const ruta = join(resolve(dir), `${nombre}.json`);
  const abierto = ABIERTOS.get(ruta);
  if (abierto) return abierto as unknown as Almacen<T>;
  const nuevo = abrirAlmacen<T>(dir, nombre, ruta, opciones);
  ABIERTOS.set(ruta, nuevo as unknown as Almacen<Fila>);
  return nuevo;
}
/** Olvida las instancias abiertas bajo `dir` (o todas): crearServicios lo hace al empezar, como un proceso nuevo. */
export function olvidarAlmacenesAbiertos(dir?: string): void {
  const base = dir ? resolve(dir) : null;
  for (const k of [...ABIERTOS.keys()]) if (!base || k.startsWith(base + "/") || k.startsWith(base + "\\")) ABIERTOS.delete(k);
}

function abrirAlmacen<T extends Fila>(dir: string, nombre: string, ruta: string, opciones: { nuevoId?: () => string }): Almacen<T> {
  const nuevoId = opciones.nuevoId ?? (() => randomUUID());
  let cache: T[] | null = null;
  let cola: Promise<unknown> = Promise.resolve();

  async function cargar(): Promise<T[]> {
    if (cache) return cache;
    await mkdir(dir, { recursive: true });
    let texto: string;
    try {
      texto = await readFile(ruta, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") { cache = []; return cache; }
      throw e;
    }
    const datos = JSON.parse(texto) as unknown;
    if (!Array.isArray(datos) || datos.some((f) => !f || typeof f !== "object" || typeof (f as Fila).id !== "string")) {
      throw new Error(`La colección «${nombre}» está dañada: revisa ${ruta}.`);
    }
    cache = datos as T[];
    return cache;
  }
  async function guardar(filas: T[]) {
    const texto = JSON.stringify(filas);
    if (texto.length > MAX_COLECCION_BYTES) throw new Error(`La colección «${nombre}» supera el tamaño máximo.`);
    await escribirAtomico(ruta, texto);
    cache = filas; // solo tras escribir: si falla, la memoria sigue igual que el disco
  }
  /** Serializa las escrituras de esta colección. */
  function enSerie<R>(f: () => Promise<R>): Promise<R> {
    const p = cola.then(f, f);
    cola = p.catch(() => {});
    return p;
  }
  const copia = <X>(x: X): X => structuredClone(x);

  return {
    async list() { return copia(await cargar()); },
    async get(id) { const f = (await cargar()).find((x) => x.id === id); return f ? copia(f) : null; },
    insert(item) {
      return enSerie(async () => {
        const filas = await cargar();
        const id = typeof item.id === "string" && item.id ? item.id : nuevoId();
        if (filas.some((f) => f.id === id)) throw new Error("Ya existe un registro con ese id.");
        const fila = { ...copia(item), id } as T;
        await guardar([...filas, fila]);
        return copia(fila);
      });
    },
    update(id, patch) {
      return enSerie(async () => {
        const filas = await cargar();
        const i = filas.findIndex((f) => f.id === id);
        if (i === -1) return null;
        const fila = { ...filas[i], ...copia(patch), id } as T;
        await guardar(filas.map((f, k) => (k === i ? fila : f)));
        return copia(fila);
      });
    },
    remove(id) {
      return enSerie(async () => {
        const filas = await cargar();
        if (!filas.some((f) => f.id === id)) return false;
        await guardar(filas.filter((f) => f.id !== id));
        return true;
      });
    },
  };
}
