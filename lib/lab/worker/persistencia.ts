// Persistencia atómica del estado de Nexus Worker (Fase 17).
// Qué hace: almacén de texto inyectable (StateStore) con implementación en archivo bajo una raíz validada: escribe a un
// temporal (modo 0600, fsync) y lo renombra sobre el destino, de modo que tras un corte queda el estado viejo o el nuevo
// completo, nunca uno a medias. Incluye un guardador con coalescencia (varias peticiones de guardado seguidas = una
// escritura) y utilidades para scheduler y caché de nonces con caducidad.
// Seguridad de rutas: la raíz debe ser absoluta (y estar dentro de `allowedRoots` si se indica); el nombre es un único
// componente simple (sin separadores, sin "..", sin empezar por punto); se rechaza un destino que sea enlace simbólico.
// Al integrarse: sustituir por lib/store/index.ts (JSON atómico existente) implementando StateStore con él; los archivos de
// nonces y de registro contienen material sensible (verificadores): permisos restringidos.
// Sin verificar: semántica de rename/fsync en Windows (NTFS) y en discos de red; no se probó con cortes de energía reales.
import { randomBytes } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { parseSchedulerSnapshot, type Scheduler, type SchedulerSnapshot } from "./asignacion.ts";

export type StateStore = {
  /** Texto guardado, o undefined si aún no existe. Lanza Error en español si no se puede leer. */
  load(): Promise<string | undefined>;
  save(text: string): Promise<void>;
};

export const MAX_STATE_BYTES = 32 * 1024 * 1024;
const NAME_FORMAT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** Resuelve y valida `root/name`. Lanza Error en español si la raíz o el nombre no son seguros. */
export function resolveStatePath(root: string, name: string, allowedRoots?: readonly string[]): string {
  if (typeof root !== "string" || !isAbsolute(root) || root.includes("\0")) throw new Error("La raíz de persistencia debe ser una ruta absoluta válida.");
  const r = resolve(root);
  if (allowedRoots) {
    const ok = allowedRoots.some((a) => { const rel = relative(resolve(a), r); return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)); });
    if (!ok) throw new Error("La raíz de persistencia no está dentro de los directorios permitidos.");
  }
  if (typeof name !== "string" || !NAME_FORMAT.test(name) || name.includes("..") || name.toLowerCase().endsWith(".tmp")) throw new Error("Nombre de archivo de estado no válido.");
  const full = resolve(r, name);
  if (!full.startsWith(r + sep)) throw new Error("El archivo de estado queda fuera de la raíz permitida.");
  return full;
}

/** realpath del ancestro existente más cercano + el resto sin resolver (la ruta aún puede no existir). */
async function realpathParcial(p: string): Promise<string> {
  let actual = resolve(p);
  const resto: string[] = [];
  for (;;) {
    try { return resolve(await realpath(actual), ...resto.reverse()); }
    catch {
      const padre = dirname(actual);
      if (padre === actual) return resolve(p);
      resto.push(actual.slice(padre.length).replace(/^[\\/]+/, ""));
      actual = padre;
    }
  }
}
const dentro = (base: string, ruta: string) => { const rel = relative(base, ruta); return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel)); };
/** Comprueba, con enlaces resueltos, que la raíz real queda dentro de alguna raíz permitida real. */
async function exigirRaizReal(root: string, allowedRoots?: readonly string[]): Promise<string> {
  const real = await realpathParcial(root);
  if (allowedRoots) {
    const permitidas = await Promise.all(allowedRoots.map((a) => realpathParcial(a)));
    if (!permitidas.some((a) => dentro(a, real))) throw new Error("La raíz de persistencia (tras resolver enlaces) no está dentro de los directorios permitidos.");
  }
  return real;
}

export function createFileStateStore(opts: { root: string; name: string; allowedRoots?: readonly string[] }): StateStore {
  resolveStatePath(opts.root, opts.name, opts.allowedRoots); // validación léxica inicial
  const dir = resolve(opts.root);
  let file = join(dir, opts.name);
  const refuseLink = async () => {
    const st = await lstat(file).catch(() => undefined);
    if (st && !st.isFile()) throw new Error("El archivo de estado no es un archivo normal (enlace o directorio): se rechaza.");
    return st;
  };
  return {
    async load() {
      file = join(await exigirRaizReal(dir, opts.allowedRoots), opts.name);
      const st = await refuseLink();
      if (!st) return undefined;
      if (st.size > MAX_STATE_BYTES) throw new Error("El archivo de estado es demasiado grande.");
      return readFile(file, "utf8");
    },
    async save(text) {
      if (Buffer.byteLength(text) > MAX_STATE_BYTES) throw new Error("El estado a guardar es demasiado grande.");
      await exigirRaizReal(dir, opts.allowedRoots); // antes de crear nada
      await mkdir(dir, { recursive: true, mode: 0o700 });
      const realDir = await exigirRaizReal(dir, opts.allowedRoots); // y de nuevo con la carpeta ya creada
      file = join(realDir, opts.name);
      await refuseLink();
      const tmp = join(realDir, `${opts.name}.${randomBytes(6).toString("hex")}.tmp`);
      try {
        const fh = await open(tmp, "wx", 0o600);
        try { await fh.writeFile(text, "utf8"); await fh.sync(); } finally { await fh.close(); }
        await rename(tmp, file);
      } catch (e) {
        await unlink(tmp).catch(() => undefined);
        throw e;
      }
    },
  };
}

/** Almacén en memoria (pruebas / sin persistencia). */
export function createMemoryStateStore(initial?: string): StateStore & { text(): string | undefined } {
  let t = initial;
  return { load: async () => t, save: async (x) => { t = x; }, text: () => t };
}

/** Coalescencia: `request()` marca pendiente; nunca hay dos escrituras a la vez; `flush()` espera a que no quede nada pendiente. */
export function createCoalescedSaver(write: () => Promise<void>, onError?: (e: unknown) => void) {
  let running: Promise<void> | undefined;
  let dirty = false;
  let failure: { error: unknown } | undefined; // fallo de la última escritura (se borra al lograr una)
  const run = async () => {
    while (dirty) {
      dirty = false;
      try { await write(); failure = undefined; } catch (e) { failure = { error: e }; onError?.(e); }
    }
    running = undefined;
  };
  return {
    request() { dirty = true; running ??= run(); },
    /** Rechaza si la última escritura falló (el estado NO quedó en disco). */
    async flush() {
      dirty = true; running ??= run(); await running;
      if (failure) throw failure.error instanceof Error ? failure.error : new Error("No se pudo guardar el estado.");
    },
  };
}

// ---- Scheduler ----
export async function loadSchedulerSnapshot(store: StateStore): Promise<{ ok: true; snapshot: SchedulerSnapshot | undefined } | { ok: false; message: string }> {
  let text: string | undefined;
  try { text = await store.load(); } catch (e) { return { ok: false, message: e instanceof Error ? e.message : "No se pudo leer el estado del scheduler." }; }
  if (text === undefined) return { ok: true, snapshot: undefined };
  const r = parseSchedulerSnapshot(text);
  return r.ok ? { ok: true, snapshot: r.snapshot } : r;
}
export const saveSchedulerSnapshot = (store: StateStore, s: Scheduler) => store.save(JSON.stringify(s.snapshot()));

// ---- Nonces anti-replay ----
export const NONCE_SCHEMA_VERSION = 1;
export type NonceEntry = { k: string; exp: number };
export async function saveNonces(store: StateStore, entries: readonly NonceEntry[]) {
  await store.save(JSON.stringify({ schemaVersion: NONCE_SCHEMA_VERSION, entries }));
}
/** Lee nonces guardados. Entradas inválidas se ignoran; un archivo corrupto equivale a vacío (el verificador además usa `notBefore`). */
export async function loadNonces(store: StateStore): Promise<NonceEntry[]> {
  try {
    const t = await store.load();
    if (t === undefined) return [];
    const x = JSON.parse(t) as { schemaVersion?: unknown; entries?: unknown };
    if (x?.schemaVersion !== NONCE_SCHEMA_VERSION || !Array.isArray(x.entries)) return [];
    return x.entries.filter((e): e is NonceEntry => typeof e?.k === "string" && typeof e?.exp === "number");
  } catch { return []; }
}
