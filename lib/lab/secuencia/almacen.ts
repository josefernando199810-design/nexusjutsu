// Secuencia cinematográfica — almacén en disco, aislado por usuario: <datos>/secuencias/<ownerId>/<secuenciaId>/
//   secuencia.json                      estado completo (escritura atómica; `version` sube en cada cambio)
//   escenas/<escenaId>/v<n>.<ext>       versiones de imagen; una versión NUNCA se sobrescribe (flag «wx»)
// Seguridad: ids validados por expresión regular, rutas comprobadas dentro de la carpeta de la secuencia, nada de rutas del cliente.
// Concurrencia: `modificar` serializa por secuencia dentro del proceso (el ejecutor de la cola y las páginas escriben a la vez); la
//   generación larga NO ocurre dentro del cerrojo. Eliminar una escena solo la quita de secuencia.json: sus archivos se conservan hasta
//   que el usuario borra la secuencia entera (`eliminarSecuencia`).
// Sin verificar: concurrencia entre PROCESOS distintos (un solo proceso sirve la app).
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { escribirAtomico } from "../app/nucleo/almacen.ts";
import { guiaVacia, ID_SIMPLE, type Calidad, type Escena, type Guia, type OrigenVersion, type Secuencia, type Version } from "./tipos.ts";

export const DIR_SECUENCIAS = "secuencias";
const ARCHIVO_VERSION = /^escenas\/[\w-]{1,64}\/v\d{1,5}\.(png|jpg|webp)$/;
export const MIME_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

const cerrojos = new Map<string, Promise<unknown>>();
function enSerie<T>(clave: string, f: () => Promise<T>): Promise<T> {
  const previo = cerrojos.get(clave) ?? Promise.resolve();
  const p = previo.then(f, f);
  const cola = p.then(() => {}, () => {});
  cerrojos.set(clave, cola);
  // Sin fugas: cuando termina y sigue siendo la última de la cola, la entrada se borra (si llegó otra detrás, esa la limpiará).
  void cola.then(() => { if (cerrojos.get(clave) === cola) cerrojos.delete(clave); });
  return p;
}
/** Solo para pruebas: entradas vivas del mapa de cerrojos. */
export const cerrojosActivos = (): number => cerrojos.size;

/** El `secuencia.json` existe pero no se puede interpretar. NUNCA se borra ni se reescribe: la persona debe revisarlo o eliminar la secuencia. */
export class ErrorSecuenciaDanada extends Error {
  danada = true as const;
  secuenciaId: string;
  constructor(secuenciaId: string) { super("La secuencia está dañada: su archivo secuencia.json no se puede leer. No se ha tocado; restáurala desde un respaldo o elimínala."); this.name = "ErrorSecuenciaDanada"; this.secuenciaId = secuenciaId; }
}

function comprobarId(id: string, que: string) { if (!ID_SIMPLE.test(id)) throw new Error(`${que} no válido.`); }
export function dirSecuencia(datos: string, ownerId: string, id: string): string {
  comprobarId(ownerId, "Dueño"); comprobarId(id, "Secuencia");
  return resolve(datos, DIR_SECUENCIAS, ownerId, id);
}
/** Ruta absoluta de un archivo de versión, comprobando formato y que queda dentro de la carpeta de la secuencia. */
export function rutaArchivo(datos: string, ownerId: string, id: string, archivo: string): string {
  if (!ARCHIVO_VERSION.test(archivo)) throw new Error("Archivo de versión no válido.");
  const raiz = dirSecuencia(datos, ownerId, id);
  const r = resolve(raiz, archivo);
  if (!r.startsWith(raiz + sep)) throw new Error("Archivo de versión no válido.");
  return r;
}
const rutaJson = (datos: string, ownerId: string, id: string) => join(dirSecuencia(datos, ownerId, id), "secuencia.json");

/** null si no existe (o es de otro dueño); lanza `ErrorSecuenciaDanada` si el archivo existe pero no es JSON/estructura válida. */
export async function leer(datos: string, ownerId: string, id: string): Promise<Secuencia | null> {
  if (!ID_SIMPLE.test(ownerId) || !ID_SIMPLE.test(id)) return null;
  let texto: string;
  try { texto = await readFile(rutaJson(datos, ownerId, id), "utf8"); } catch { return null; } // sin archivo (ENOENT) = no existe
  let s: Secuencia;
  try { s = JSON.parse(texto) as Secuencia; } catch { throw new ErrorSecuenciaDanada(id); }
  if (!s || typeof s !== "object" || Array.isArray(s) || !Array.isArray(s.escenas)) throw new ErrorSecuenciaDanada(id);
  // Defensa: el archivo debe ser de este dueño y de esta carpeta (nunca se confía en el contenido para el aislamiento).
  return s.id === id && s.ownerId === ownerId ? s : null;
}
export async function listar(datos: string, ownerId: string): Promise<Secuencia[]> {
  if (!ID_SIMPLE.test(ownerId)) return [];
  const raiz = resolve(datos, DIR_SECUENCIAS, ownerId);
  const nombres = await readdir(raiz).catch(() => [] as string[]);
  // Una secuencia dañada no impide listar las demás (se omite; su archivo no se toca).
  const todas = (await Promise.all(nombres.filter((n) => ID_SIMPLE.test(n)).map((n) => leer(datos, ownerId, n).catch(() => null)))).filter((s): s is Secuencia => s !== null);
  return todas.sort((a, b) => b.actualizada.localeCompare(a.actualizada));
}

export type DatosNuevaSecuencia = Partial<Pick<Secuencia, "titulo" | "promptGeneral" | "aspecto" | "estiloVisual" | "guia" | "continuaDe">> & { escenas?: Escena[] };
export async function crear(datos: string, ownerId: string, d: DatosNuevaSecuencia = {}): Promise<Secuencia> {
  const id = randomUUID();
  const ahora = new Date().toISOString();
  const s: Secuencia = {
    id, ownerId, titulo: (d.titulo ?? "").trim().slice(0, 120) || "Secuencia sin título", promptGeneral: (d.promptGeneral ?? "").slice(0, 4000), aspecto: d.aspecto ?? "16:9", estiloVisual: d.estiloVisual ?? "Auto",
    guia: d.guia ?? guiaVacia(Math.floor(Math.random() * 2 ** 32)), escenas: d.escenas ?? [], creada: ahora, actualizada: ahora, version: 1, continuaDe: d.continuaDe ?? null,
  };
  await mkdir(dirSecuencia(datos, ownerId, id), { recursive: true });
  await escribirAtomico(rutaJson(datos, ownerId, id), JSON.stringify(s, null, 1));
  return s;
}

/**
 * Lee-modifica-escribe de forma atómica y serializada. `f` recibe una COPIA y puede devolver un valor; si lanza, no se escribe nada.
 * Devuelve null si la secuencia no existe (p. ej. se borró mientras el trabajo corría).
 */
export function modificar<T>(datos: string, ownerId: string, id: string, f: (s: Secuencia) => T | Promise<T>): Promise<{ secuencia: Secuencia; resultado: T } | null> {
  return enSerie(`${ownerId}/${id}`, async () => {
    const actual = await leer(datos, ownerId, id);
    if (!actual) return null;
    const copia = structuredClone(actual);
    const resultado = await f(copia);
    copia.actualizada = new Date().toISOString();
    copia.version = (actual.version ?? 0) + 1;
    await escribirAtomico(rutaJson(datos, ownerId, id), JSON.stringify(copia, null, 1));
    return { secuencia: copia, resultado };
  });
}

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export function extensionImagen(b: Uint8Array): "png" | "jpg" | "webp" | null {
  if (b.length < 12) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpg";
  if (String.fromCharCode(...b.slice(0, 4)) === "RIFF" && String.fromCharCode(...b.slice(8, 12)) === "WEBP") return "webp";
  return null;
}

export type MetaVersion = { calidad: Calidad; origen: OrigenVersion; semilla: number; modelo: string | null; loras: string[]; notas?: string[]; trabajoId?: string | null; ancho?: number | null; alto?: number | null };
/**
 * Guarda los bytes como NUEVA versión de la escena (archivo nuevo, jamás se sobrescribe) y, dentro del mismo cerrojo, ejecuta `alAnadir`
 * para fijar estado/versión actual. Si la escena ya no existe (la eliminaron mientras se generaba) no se guarda nada y devuelve null.
 */
export async function agregarVersion(datos: string, ownerId: string, id: string, escenaId: string, bytes: Uint8Array, meta: MetaVersion, alAnadir?: (e: Escena, v: Version) => void): Promise<Version | null> {
  const ext = extensionImagen(bytes);
  if (!ext) throw new Error("La imagen no es un PNG, JPEG o WebP válido.");
  const r = await modificar(datos, ownerId, id, async (s) => {
    const e = s.escenas.find((x) => x.id === escenaId);
    if (!e) return null;
    const n = e.versiones.reduce((m, v) => Math.max(m, v.n), 0) + 1;
    const archivo = `escenas/${escenaId}/v${n}.${ext}`;
    const ruta = rutaArchivo(datos, ownerId, id, archivo);
    await mkdir(join(ruta, ".."), { recursive: true });
    await writeFile(ruta, bytes, { flag: "wx" });
    const v: Version = { n, archivo, calidad: meta.calidad, origen: meta.origen, semilla: meta.semilla, modelo: meta.modelo, loras: meta.loras, sha256: sha(bytes), creada: new Date().toISOString(), ancho: meta.ancho ?? null, alto: meta.alto ?? null, notas: meta.notas ?? [], trabajoId: meta.trabajoId ?? null };
    e.versiones.push(v);
    e.versionActual = n;
    if (alAnadir) alAnadir(e, v);
    return v;
  });
  return r?.resultado ?? null;
}
export async function leerVersion(datos: string, ownerId: string, id: string, escena: Escena, n: number): Promise<{ bytes: Uint8Array; mime: string; ext: string; version: Version } | null> {
  const v = escena.versiones.find((x) => x.n === n);
  if (!v) return null;
  try {
    const bytes = new Uint8Array(await readFile(rutaArchivo(datos, ownerId, id, v.archivo)));
    const ext = v.archivo.split(".").pop()!;
    return { bytes, mime: MIME_EXT[ext], ext, version: v };
  } catch { return null; }
}
/** Borra la secuencia entera (JSON y todas las versiones de todas las escenas, incluidas las de escenas ya quitadas). */
export async function eliminarSecuencia(datos: string, ownerId: string, id: string): Promise<boolean> {
  return enSerie(`${ownerId}/${id}`, async () => {
    // Borrar es una orden expresa de la persona: también vale para una secuencia dañada (si no, quedaría para siempre).
    try { if (!(await leer(datos, ownerId, id))) return false; } catch (e) { if (!(e instanceof ErrorSecuenciaDanada)) throw e; }
    await rm(dirSecuencia(datos, ownerId, id), { recursive: true, force: true });
    return true;
  });
}
export const versionDeEscena = (e: Escena): Version | null => e.versiones.find((v) => v.n === e.versionActual) ?? null;
export type GuiaYEscenas = { guia: Guia; escenas: Escena[] };
