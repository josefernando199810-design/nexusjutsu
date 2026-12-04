// UBICACIONES de modelos (multidisco): amplían las «raíces» de T8 (raices.ts) con id estable, tipo (interna / externa / en
// evaluación), etiqueta, prioridad y solo lectura, y reconocen el DISCO aunque Windows le cambie la letra.
// Identidad de una ubicación (de más a menos fiable):
//  1. MARCADOR `.nexusjutsu-ubicacion.json` {version, uuid, etiqueta, creado} dentro de la carpeta. Se escribe SOLO cuando la
//     administración registra la ubicación y lo confirma (`escribirMarcador: true`), con creación exclusiva (nunca sobrescribe) y
//     NUNCA en una ubicación de solo lectura. Quitar la ubicación del registro no borra el marcador (no se borra nada).
//  2. Identificador de volumen (volumenes.ts: número de serie / GUID en Windows con comando fijo; `stat().dev` débil en Linux),
//     usado cuando no hay marcador (solo lectura) o para confirmar un disco al que le falta el marcador.
// Si una ubicación conocida no está en su ruta pero aparece en otra unidad (mismo marcador, o mismo volumen fuerte en las de solo
// lectura), se REASOCIA sola y se avisa. Las rutas de los modelos se guardan RELATIVAS a la ubicación (id + ruta relativa).
// Estados de ubicación: conectada / desconectada / sin-permiso. Una ruta que existe pero tiene OTRO marcador cuenta como
// desconectada (otro disco ocupa esa letra). Nada de aquí borra, mueve ni escribe fuera del marcador.
// Todo el disco, la plataforma, el reloj, los ids y los procesos son inyectables (SistemaArchivos, DepsGestor): Windows se simula
// con rutas `D:\`/`E:\` y un sistema de archivos falso. Dependencias: ./raices.ts, ./volumenes.ts, ../importador/rutas.ts.
// Integración: la persistencia (tabla «ubicaciones-modelos») y la pantalla viven en lib/lab/app/paginas/modelos.ts y servicios.ts.
// Por verificar en el PC real: unidades extraíbles de Windows, junctions y discos de red (UNC rechazados por validarRaiz).
import { randomUUID } from "node:crypto";
import { constants, type StatsFs } from "node:fs";
import { access, lstat, open, realpath, stat, statfs, writeFile } from "node:fs/promises";
import path from "node:path";
import { estaDentroDe } from "../importador/rutas.ts";
import { validarRaiz, type IoRaiz } from "./raices.ts";
import { obtenerIdVolumen, SIN_HUELLA, type DepsVolumen, type HuellaVolumen } from "./volumenes.ts";

export const MARCADOR = ".nexusjutsu-ubicacion.json";
export const MAX_BYTES_MARCADOR = 4096;
export const MAX_UBICACIONES = 30;
export const TIPOS_UBICACION = ["interna", "externa", "evaluacion"] as const;
export type TipoUbicacion = (typeof TIPOS_UBICACION)[number];
export const ETIQUETA_TIPO: Readonly<Record<TipoUbicacion, string>> = { interna: "Interna", externa: "Externa", evaluacion: "En evaluación" };
export const PRIORIDAD_POR_TIPO: Readonly<Record<TipoUbicacion, number>> = { interna: 10, externa: 20, evaluacion: 30 };
export const ORDEN_TIPO: Readonly<Record<TipoUbicacion, number>> = { interna: 0, externa: 1, evaluacion: 2 };

export type Marcador = { version: 1; uuid: string; etiqueta: string; creado: string };
export type UbicacionFila = {
  id: string;
  ruta: string;
  tipo: TipoUbicacion;
  etiqueta: string;
  /** Menor = primero (resolverModelo elige la copia disponible de menor prioridad; a igualdad, interna antes que externa). */
  prioridad: number;
  soloLectura: boolean;
  /** UUID del marcador; null si no hay marcador (solo lectura o no confirmado). */
  uuid: string | null;
  volumen: HuellaVolumen | null;
  /** «dev:ino» de la carpeta: huella alternativa DÉBIL (cambia entre arranques en algunos sistemas); solo orienta. */
  firmaCarpeta: string | null;
  creadoEn: string;
  reasociada: { en: string; de: string; a: string } | null;
  [clave: string]: unknown;
};

export type EstadoConexion = "conectada" | "desconectada" | "sin-permiso";
export type EstadoUbicacion = { id: string; estado: EstadoConexion; motivo: string | null; ruta: string; avisos: string[]; comprobadaEn: string };

/** Subconjunto de Almacen (nucleo/almacen.ts) que necesita este módulo; así no importa nada de lib/lab/app. */
export type AlmacenMin<T extends { id: string }> = {
  list(): Promise<T[]>;
  get(id: string): Promise<T | null>;
  insert(item: Omit<T, "id"> & { id?: string }): Promise<T>;
  update(id: string, patch: Partial<Omit<T, "id">>): Promise<T | null>;
  remove(id: string): Promise<boolean>;
};

export type EstadoDirectorio = "ok" | "ausente" | "permiso" | "no-directorio";
export type SistemaArchivos = {
  estadoDir(ruta: string): Promise<EstadoDirectorio>;
  /** Texto de un archivo regular (no enlace) ≤ max bytes; null si no existe. Lanza si es un enlace, no regular o demasiado grande. */
  leerTexto(ruta: string, max: number): Promise<string | null>;
  /** Crea el archivo SOLO si no existe (flag wx). Lanza EEXIST si ya existe: nunca sobrescribe. */
  crearNuevo(ruta: string, texto: string): Promise<void>;
  realpath(ruta: string): Promise<string>;
  esDirectorio(real: string): Promise<boolean>;
  identidad(ruta: string): Promise<{ dev: number; ino: number } | null>;
  espacio(ruta: string): Promise<{ total: number; libre: number } | null>;
};

const codigoDe = (e: unknown): string => (e as NodeJS.ErrnoException | null)?.code ?? "";

export function sistemaArchivosReal(): SistemaArchivos {
  return {
    async estadoDir(ruta) {
      try {
        if (!(await stat(ruta)).isDirectory()) return "no-directorio";
        await access(ruta, constants.R_OK);
        return "ok";
      } catch (e) { return ["EACCES", "EPERM"].includes(codigoDe(e)) ? "permiso" : "ausente"; }
    },
    async leerTexto(ruta, max) {
      let l;
      try { l = await lstat(ruta); } catch (e) { if (["ENOENT", "ENOTDIR"].includes(codigoDe(e))) return null; throw e; }
      if (l.isSymbolicLink()) throw new Error("El marcador no puede ser un enlace simbólico.");
      if (!l.isFile()) throw new Error("El marcador no es un archivo regular.");
      if (l.size > max) throw new Error("El marcador es demasiado grande.");
      // Tras el lstat, otro proceso pudo cambiar el archivo por un enlace: se abre sin seguir enlaces (donde exista O_NOFOLLOW), se
      // vuelve a comprobar el tipo y el tamaño sobre el descriptor abierto y se lee como mucho `max + 1` bytes (nunca el archivo entero).
      const fh = await open(ruta, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0));
      try {
        const s2 = await fh.stat();
        if (!s2.isFile()) throw new Error("El marcador no es un archivo regular.");
        if (s2.size > max) throw new Error("El marcador es demasiado grande.");
        const buf = Buffer.alloc(max + 1);
        const { bytesRead } = await fh.read(buf, 0, max + 1, 0);
        if (bytesRead > max) throw new Error("El marcador es demasiado grande.");
        return buf.subarray(0, bytesRead).toString("utf8");
      } finally { await fh.close().catch(() => undefined); }
    },
    async crearNuevo(ruta, texto) { await writeFile(ruta, texto, { flag: "wx", mode: 0o644 }); },
    realpath: (ruta) => realpath(ruta),
    esDirectorio: async (real) => (await stat(real)).isDirectory(),
    async identidad(ruta) { try { const s = await stat(ruta); return { dev: s.dev, ino: s.ino }; } catch { return null; } },
    async espacio(ruta) {
      try {
        const f: StatsFs = await statfs(ruta);
        return { total: Number(f.blocks) * Number(f.bsize), libre: Number(f.bavail) * Number(f.bsize) };
      } catch { return null; }
    },
  };
}

// ---------- Marcador ----------
const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const sinControl = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);

/** Interpreta el texto de un marcador; null si no es válido (JSON roto, uuid mal formado, campos fuera de rango…). */
export function parsearMarcador(texto: string | null): Marcador | null {
  if (texto === null || texto.length > MAX_BYTES_MARCADOR) return null;
  let o: unknown;
  try { o = JSON.parse(texto); } catch { return null; }
  if (typeof o !== "object" || o === null || Array.isArray(o)) return null;
  const r = o as Record<string, unknown>;
  if (r.version !== 1 || typeof r.uuid !== "string" || !RE_UUID.test(r.uuid)) return null;
  if (typeof r.etiqueta !== "string" || r.etiqueta.length > 80 || !sinControl(r.etiqueta)) return null;
  if (typeof r.creado !== "string" || r.creado.length > 40 || !sinControl(r.creado)) return null;
  return { version: 1, uuid: r.uuid, etiqueta: r.etiqueta, creado: r.creado };
}
export const textoMarcador = (m: Marcador): string => `${JSON.stringify(m, null, 2)}\n`;

// ---------- Rutas ----------
export const moduloRuta = (p: NodeJS.Platform): typeof path.posix => (p === "win32" ? path.win32 : path.posix);
const claveRuta = (r: string, p: NodeJS.Platform): string => { const x = moduloRuta(p).resolve(r); return p === "win32" ? x.toLowerCase() : x; };
/** ¿Una ruta contiene a la otra (o son la misma)? Comparación insensible a mayúsculas en estilo Windows. */
export function rutasSolapadas(a: string, b: string, p: NodeJS.Platform): boolean {
  const sep = moduloRuta(p).sep;
  const fin = (x: string) => (x.endsWith(sep) ? x : x + sep);
  const ka = fin(claveRuta(a, p)), kb = fin(claveRuta(b, p));
  return ka.startsWith(kb) || kb.startsWith(ka);
}

/** Ruta relativa a una ubicación: sin absolutas, unidades, UNC, «..», nulos ni controles. Devuelve la ruta normalizada o null. */
export function rutaRelativaSegura(rel: unknown, plataforma: NodeJS.Platform = process.platform): string | null {
  if (typeof rel !== "string" || !rel || rel.length > 1024 || !sinControl(rel)) return null;
  if (/^[\\/]/.test(rel) || /^[A-Za-z]:/.test(rel)) return null;
  const partes = rel.split(/[\\/]+/).filter((x) => x && x !== ".");
  if (!partes.length || partes.includes("..")) return null;
  return moduloRuta(plataforma).join(...partes);
}

export type ResolucionRuta = { ok: true; absoluta: string; real: string } | { ok: false; motivo: string };
/**
 * Ruta absoluta de «ubicación + ruta relativa», comprobando que ni la sintaxis ni los enlaces simbólicos sacan de la ubicación:
 * el realpath del destino debe quedar dentro del realpath de la ubicación (no se siguen enlaces hacia fuera).
 */
export async function resolverDentroDeUbicacion(ubicacion: Pick<UbicacionFila, "ruta">, rel: string, fs: Pick<SistemaArchivos, "realpath">, plataforma: NodeJS.Platform = process.platform): Promise<ResolucionRuta> {
  const limpia = rutaRelativaSegura(rel, plataforma);
  if (!limpia) return { ok: false, motivo: "La ruta relativa del modelo no es válida." };
  const absoluta = moduloRuta(plataforma).join(ubicacion.ruta, limpia);
  if (!estaDentroDe(ubicacion.ruta, absoluta, plataforma)) return { ok: false, motivo: "La ruta sale de la ubicación." };
  let real: string, raiz: string;
  try { raiz = await fs.realpath(ubicacion.ruta); } catch { return { ok: false, motivo: "La ubicación no está accesible." }; }
  try { real = await fs.realpath(absoluta); } catch { return { ok: false, motivo: "El archivo no existe o no se puede abrir." }; }
  if (!estaDentroDe(raiz, real, plataforma)) return { ok: false, motivo: "El archivo es un enlace que apunta fuera de la ubicación; no se sigue." };
  return { ok: true, absoluta, real };
}

// ---------- Gestor ----------
export type ResultadoComprobacion = {
  estados: EstadoUbicacion[];
  cambios: { id: string; antes: EstadoConexion | null; ahora: EstadoConexion; aviso: string | null }[];
  avisos: string[];
};

export type DepsGestor = {
  almacen: AlmacenMin<UbicacionFila>;
  fs?: SistemaArchivos;
  plataforma?: NodeJS.Platform;
  volumen?: (ruta: string) => Promise<HuellaVolumen>;
  volumenDeps?: DepsVolumen;
  ahora?: () => Date;
  uuid?: () => string;
  nuevoId?: () => string;
  /** Rutas candidatas (otras unidades) donde puede haber reaparecido la ubicación. Por defecto: otras letras de Windows. */
  candidatas?: (u: UbicacionFila) => Promise<string[]>;
  /** Unidades de Windows presentes (p. ej. ["D:", "F:"]); por defecto se sondean C..Z. */
  unidades?: () => Promise<string[]>;
};

export type EntradaRegistro = { ruta: unknown; tipo?: unknown; etiqueta?: unknown; prioridad?: unknown; soloLectura?: unknown; escribirMarcador?: unknown };
export type ResultadoRegistro = { ok: true; ubicacion: UbicacionFila; avisos: string[]; marcadorEscrito: boolean } | { ok: false; motivo: string };

export function validarEtiqueta(e: unknown): string | null {
  if (typeof e !== "string") return null;
  const t = e.trim();
  return t.length >= 1 && t.length <= 80 && sinControl(t) ? t : null;
}
const prioridadValida = (p: unknown): number | null => (typeof p === "number" && Number.isInteger(p) && p >= 0 && p <= 999 ? p : typeof p === "string" && /^\d{1,3}$/.test(p.trim()) ? Number(p) : null);

export function crearGestorUbicaciones(deps: DepsGestor) {
  const fs = deps.fs ?? sistemaArchivosReal();
  const plataforma = deps.plataforma ?? process.platform;
  const m = moduloRuta(plataforma);
  const ahora = deps.ahora ?? (() => new Date());
  const nuevoUuid = deps.uuid ?? randomUUID;
  const nuevoId = deps.nuevoId ?? (() => `ubi-${randomUUID().slice(0, 8)}`);
  const volumen = deps.volumen ?? ((ruta: string) => obtenerIdVolumen(ruta, { plataforma, ...(deps.volumenDeps ?? {}) }));
  const io: IoRaiz = { realpath: (r) => fs.realpath(r), esDirectorio: (r) => fs.esDirectorio(r) };
  const ultimos = new Map<string, EstadoUbicacion>();

  const leerMarcadorEn = async (carpeta: string): Promise<{ marcador: Marcador | null; ilegible: boolean }> => {
    try {
      const t = await fs.leerTexto(m.join(carpeta, MARCADOR), MAX_BYTES_MARCADOR);
      if (t === null) return { marcador: null, ilegible: false };
      const mk = parsearMarcador(t);
      return { marcador: mk, ilegible: mk === null };
    } catch { return { marcador: null, ilegible: true }; }
  };
  const firmaDe = async (ruta: string): Promise<string | null> => { const i = await fs.identidad(ruta); return i ? `${i.dev}:${i.ino}` : null; };
  const iguales = (a: string, b: string) => claveRuta(a, plataforma) === claveRuta(b, plataforma);

  async function listar(): Promise<UbicacionFila[]> {
    return (await deps.almacen.list()).sort((a, b) => a.prioridad - b.prioridad || ORDEN_TIPO[a.tipo] - ORDEN_TIPO[b.tipo] || a.etiqueta.localeCompare(b.etiqueta));
  }

  /** Registra una ubicación. El marcador solo se escribe si `escribirMarcador === true` (confirmación de la administración) y no es de solo lectura. */
  async function registrar(e: EntradaRegistro): Promise<ResultadoRegistro> {
    const etiqueta = validarEtiqueta(e.etiqueta);
    if (!etiqueta) return { ok: false, motivo: "La etiqueta debe tener entre 1 y 80 caracteres, sin caracteres de control." };
    const tipo = TIPOS_UBICACION.find((t) => t === e.tipo) ?? null;
    if (!tipo) return { ok: false, motivo: "El tipo debe ser interna, externa o en evaluación." };
    const prioridad = e.prioridad === undefined || e.prioridad === "" ? PRIORIDAD_POR_TIPO[tipo] : prioridadValida(e.prioridad);
    if (prioridad === null) return { ok: false, motivo: "La prioridad debe ser un entero entre 0 y 999 (menor = primero)." };
    const soloLectura = e.soloLectura === true || e.soloLectura === "1" || e.soloLectura === "on";
    const confirmar = e.escribirMarcador === true || e.escribirMarcador === "1" || e.escribirMarcador === "on";
    const existentes = await deps.almacen.list();
    if (existentes.length >= MAX_UBICACIONES) return { ok: false, motivo: `Hay demasiadas ubicaciones (máximo ${MAX_UBICACIONES}).` };
    const v = await validarRaiz(e.ruta, plataforma, io);
    if (!v.ok) return { ok: false, motivo: v.motivo };
    if (v.real.startsWith("\\\\")) return { ok: false, motivo: "La carpeta real resuelve a una ruta de red (UNC): no se admite." };
    if (existentes.some((u) => iguales(u.ruta, v.ruta) || iguales(u.ruta, v.real))) return { ok: false, motivo: "Esa carpeta ya está registrada como ubicación." };
    const anidada = existentes.find((u) => rutasSolapadas(u.ruta, v.ruta, plataforma) || rutasSolapadas(u.ruta, v.real, plataforma));
    if (anidada) return { ok: false, motivo: `Esa carpeta está dentro de la ubicación «${anidada.etiqueta}» o la contiene: las ubicaciones no pueden anidarse (los archivos de una se verían por la otra, p. ej. una «en evaluación» dentro de una interna).` };
    const avisos: string[] = [];
    const previo = await leerMarcadorEn(v.real);
    let uuid: string | null = null;
    let marcadorEscrito = false;
    if (previo.marcador) {
      if (existentes.some((u) => u.uuid === previo.marcador!.uuid)) return { ok: false, motivo: "Esa carpeta lleva el marcador de otra ubicación ya registrada (¿disco clonado o ya registrado en otra letra?). Usa «Reasociar» sobre la existente." };
      uuid = previo.marcador.uuid;
      avisos.push(`La carpeta ya tenía marcador (${previo.marcador.etiqueta}); se reutiliza su identificador.`);
    } else if (previo.ilegible) {
      avisos.push(`Existe un «${MARCADOR}» que no es un marcador válido; no se toca ni se sobrescribe. Se usará la huella del volumen.`);
    } else if (soloLectura) {
      avisos.push("Solo lectura: no se escribe ningún marcador en esta ubicación; se identifica por la huella del volumen.");
    } else if (confirmar) {
      const mk: Marcador = { version: 1, uuid: nuevoUuid(), etiqueta, creado: ahora().toISOString() };
      try { await fs.crearNuevo(m.join(v.real, MARCADOR), textoMarcador(mk)); uuid = mk.uuid; marcadorEscrito = true; }
      catch (err) { avisos.push(`No se pudo escribir el marcador (${codigoDe(err) || (err as Error).message}); se usará la huella del volumen.`); }
    } else {
      avisos.push("Sin marcador (no se confirmó su escritura): se identifica por la huella del volumen y, si cambia la letra, habrá que reasociarla a mano.");
    }
    const huella = await volumen(v.real).catch(() => SIN_HUELLA);
    if (huella.debil) avisos.push("La huella del volumen es débil en este sistema; sin marcador la ubicación solo se reconoce por su ruta.");
    const fila = await deps.almacen.insert({
      ruta: v.ruta, tipo, etiqueta, prioridad, soloLectura, uuid, volumen: huella, firmaCarpeta: await firmaDe(v.real), creadoEn: ahora().toISOString(), reasociada: null,
    });
    return { ok: true, ubicacion: fila, avisos, marcadorEscrito };
  }

  /** Crea el marcador de una ubicación ya registrada (confirmación explícita; nunca en solo lectura; nunca sobrescribe). */
  async function crearMarcador(id: string, confirmado: boolean): Promise<{ ok: true } | { ok: false; motivo: string }> {
    const u = await deps.almacen.get(id);
    if (!u) return { ok: false, motivo: "Ubicación no encontrada." };
    if (u.soloLectura) return { ok: false, motivo: "La ubicación es de solo lectura: no se escribe ningún marcador." };
    if (!confirmado) return { ok: false, motivo: "Falta la confirmación para escribir el marcador." };
    if (u.uuid) return { ok: false, motivo: "La ubicación ya tiene marcador." };
    // Si la ruta ahora es OTRO disco (cambió la letra), no se escribe nada ahí: con volumen fuerte debe seguir siendo el mismo.
    if (u.volumen && !u.volumen.debil) {
      const actual = await volumen(u.ruta).catch(() => SIN_HUELLA);
      if (!actual.id || actual.id !== u.volumen.id) return { ok: false, motivo: "El volumen de esa carpeta no coincide con el registrado (¿otro disco ocupa la ruta?): no se escribe el marcador. Reasocia la ubicación si el disco cambió." };
    }
    const mk: Marcador = { version: 1, uuid: nuevoUuid(), etiqueta: u.etiqueta, creado: ahora().toISOString() };
    try { await fs.crearNuevo(m.join(u.ruta, MARCADOR), textoMarcador(mk)); } catch (err) {
      return { ok: false, motivo: codigoDe(err) === "EEXIST" ? `Ya existe un «${MARCADOR}» en la carpeta; no se sobrescribe.` : `No se pudo escribir el marcador (${codigoDe(err) || (err as Error).message}).` };
    }
    await deps.almacen.update(id, { uuid: mk.uuid });
    return { ok: true };
  }

  async function editar(id: string, c: { etiqueta?: unknown; tipo?: unknown; prioridad?: unknown; soloLectura?: unknown }): Promise<{ ok: true; ubicacion: UbicacionFila } | { ok: false; motivo: string }> {
    const u = await deps.almacen.get(id);
    if (!u) return { ok: false, motivo: "Ubicación no encontrada." };
    const patch: Partial<UbicacionFila> = {};
    if (c.etiqueta !== undefined) { const t = validarEtiqueta(c.etiqueta); if (!t) return { ok: false, motivo: "La etiqueta no es válida." }; patch.etiqueta = t; }
    if (c.tipo !== undefined) { const t = TIPOS_UBICACION.find((x) => x === c.tipo); if (!t) return { ok: false, motivo: "El tipo no es válido." }; patch.tipo = t; }
    if (c.prioridad !== undefined) { const p = prioridadValida(c.prioridad); if (p === null) return { ok: false, motivo: "La prioridad debe ser un entero entre 0 y 999." }; patch.prioridad = p; }
    if (c.soloLectura !== undefined) patch.soloLectura = c.soloLectura === true || c.soloLectura === "1" || c.soloLectura === "on";
    const n = await deps.almacen.update(id, patch);
    return n ? { ok: true, ubicacion: n } : { ok: false, motivo: "Ubicación no encontrada." };
  }

  /** Quita del REGISTRO. No borra archivos ni el marcador; los modelos de esa ubicación pasan a «desconectado». */
  async function quitar(id: string): Promise<boolean> { ultimos.delete(id); return deps.almacen.remove(id); }

  const estado = (u: UbicacionFila, e: EstadoConexion, motivo: string | null, avisos: string[] = [], ruta = u.ruta): EstadoUbicacion => ({ id: u.id, estado: e, motivo, ruta, avisos, comprobadaEn: ahora().toISOString() });

  /** Sondeo de UNA ubicación en su ruta actual. `profundo` permite consultar el volumen cuando falta el marcador (más lento). */
  async function sondear(u: UbicacionFila, profundo = false, ruta = u.ruta): Promise<EstadoUbicacion> {
    const d = await fs.estadoDir(ruta);
    if (d === "permiso") return estado(u, "sin-permiso", `Sin permiso para leer «${ruta}».`, [], ruta);
    if (d !== "ok") return estado(u, "desconectada", `El disco «${u.etiqueta}» no está conectado (no se encuentra ${ruta}).`, [], ruta);
    const avisos: string[] = [];
    if (u.uuid) {
      const { marcador } = await leerMarcadorEn(ruta);
      if (marcador && marcador.uuid === u.uuid) return estado(u, "conectada", null, avisos, ruta);
      if (marcador) return estado(u, "desconectada", `En ${ruta} hay otra ubicación («${marcador.etiqueta}»): el disco «${u.etiqueta}» no está conectado o cambió de letra.`, [], ruta);
      // Sin marcador legible: solo se confirma por un volumen fuerte (consulta costosa → solo en el sondeo profundo).
      if (u.volumen && !u.volumen.debil) {
        if (!profundo) return estado(u, "conectada", null, ["Falta el marcador; identidad sin confirmar en este sondeo rápido."], ruta);
        const v = await volumen(ruta).catch(() => SIN_HUELLA);
        if (v.id && v.id === u.volumen.id) return estado(u, "conectada", null, ["Falta el marcador de la ubicación; el disco se reconoce por el número de serie del volumen."], ruta);
        if (v.id) return estado(u, "desconectada", `En ${ruta} hay otro disco (el volumen no coincide con «${u.etiqueta}»).`, [], ruta);
      }
      return estado(u, "conectada", null, ["Falta el marcador de la ubicación: identidad no confirmada."], ruta);
    }
    if (profundo && u.volumen && !u.volumen.debil) {
      const v = await volumen(ruta).catch(() => SIN_HUELLA);
      if (v.id && v.id !== u.volumen.id) return estado(u, "desconectada", `En ${ruta} hay otro disco (el volumen no coincide con «${u.etiqueta}»).`, [], ruta);
    }
    return estado(u, "conectada", null, avisos, ruta);
  }

  async function unidades(): Promise<string[]> {
    if (deps.unidades) return deps.unidades();
    const out: string[] = [];
    for (let c = 67; c <= 90; c++) { const l = `${String.fromCharCode(c)}:`; if ((await fs.estadoDir(`${l}\\`)) === "ok") out.push(l); }
    return out;
  }
  async function candidatasDe(u: UbicacionFila): Promise<string[]> {
    if (deps.candidatas) return deps.candidatas(u);
    if (plataforma !== "win32") return [];
    const letra = /^([A-Za-z]):/.exec(u.ruta);
    if (!letra) return [];
    const resto = u.ruta.slice(2);
    return (await unidades()).filter((x) => x.toUpperCase() !== `${letra[1].toUpperCase()}:`).map((x) => `${x}${resto}`);
  }

  /** Busca la ubicación desaparecida en otra unidad: mismo marcador (UUID) o, sin marcador, mismo volumen FUERTE. */
  async function buscarEnOtraUnidad(u: UbicacionFila, ocupadas: string[]): Promise<string | null> {
    if (!u.uuid && (!u.volumen || u.volumen.debil)) return null; // sin identidad fiable no se adivina
    for (const c of await candidatasDe(u)) {
      if (ocupadas.some((o) => iguales(o, c))) continue;
      if ((await fs.estadoDir(c)) !== "ok") continue;
      if (u.uuid) { const { marcador } = await leerMarcadorEn(c); if (marcador?.uuid === u.uuid) return c; }
      else { const v = await volumen(c).catch(() => SIN_HUELLA); if (v.id && v.id === u.volumen!.id) return c; }
    }
    return null;
  }

  /** Comprueba todas las ubicaciones (con reasociación automática por marcador/volumen) y devuelve estados, cambios y avisos. */
  async function comprobar(o: { profundo?: boolean } = {}): Promise<ResultadoComprobacion> {
    const filas = await deps.almacen.list();
    const res: ResultadoComprobacion = { estados: [], cambios: [], avisos: [] };
    for (const u0 of filas) {
      let u = u0;
      let e = await sondear(u, o.profundo === true);
      if (e.estado === "desconectada") {
        const nueva = await buscarEnOtraUnidad(u, filas.filter((x) => x.id !== u.id).map((x) => x.ruta)).catch(() => null);
        // Un marcador igual en otro disco puede ser una COPIA/clon: con volumen fuerte registrado, también debe coincidir el volumen.
        const vNueva = nueva && u.volumen && !u.volumen.debil && u.uuid ? await volumen(nueva).catch(() => SIN_HUELLA) : null;
        if (nueva && vNueva && vNueva.id !== u.volumen!.id) {
          res.avisos.push(`Se encontró una carpeta con el marcador de «${u.etiqueta}» en ${nueva}, pero el volumen no coincide: posible copia del disco; reasócialo a mano.`);
        } else if (nueva) {
          const nuevoEstado = await sondear(u, true, nueva);
          if (nuevoEstado.estado === "conectada") {
            const v = await volumen(nueva).catch(() => SIN_HUELLA);
            const upd = await deps.almacen.update(u.id, { ruta: nueva, reasociada: { en: ahora().toISOString(), de: u.ruta, a: nueva }, ...(v.id ? { volumen: v } : {}) });
            if (upd) {
              const aviso = `La ubicación «${u.etiqueta}» ahora está en ${nueva} (antes ${u.ruta}): se reasoció sola por su ${u.uuid ? "marcador" : "volumen"}.`;
              res.avisos.push(aviso);
              u = upd; e = { ...nuevoEstado, avisos: [aviso, ...nuevoEstado.avisos] };
            }
          }
        }
      }
      const antes = ultimos.get(u.id)?.estado ?? null;
      ultimos.set(u.id, e);
      res.estados.push(e);
      if (antes !== e.estado) res.cambios.push({ id: u.id, antes, ahora: e.estado, aviso: e.estado === "conectada" ? (antes === null ? null : `El disco «${u.etiqueta}» volvió a conectarse.`) : e.motivo });
    }
    for (const id of [...ultimos.keys()]) if (!filas.some((f) => f.id === id)) ultimos.delete(id);
    return res;
  }

  /** Reasociación manual a una carpeta nueva. Con marcador: el UUID debe coincidir. Sin marcador: exige `forzar` (confirmación). */
  async function reasociar(id: string, rutaNueva: unknown, o: { forzar?: boolean } = {}): Promise<{ ok: true; ubicacion: UbicacionFila } | { ok: false; motivo: string }> {
    const u = await deps.almacen.get(id);
    if (!u) return { ok: false, motivo: "Ubicación no encontrada." };
    const v = await validarRaiz(rutaNueva, plataforma, io);
    if (!v.ok) return { ok: false, motivo: v.motivo };
    if (v.real.startsWith("\\\\")) return { ok: false, motivo: "La carpeta real resuelve a una ruta de red (UNC): no se admite." };
    const otras = (await deps.almacen.list()).filter((x) => x.id !== id);
    if (otras.some((x) => iguales(x.ruta, v.ruta) || iguales(x.ruta, v.real))) return { ok: false, motivo: "Esa carpeta ya pertenece a otra ubicación." };
    const anidada = otras.find((x) => rutasSolapadas(x.ruta, v.ruta, plataforma) || rutasSolapadas(x.ruta, v.real, plataforma));
    if (anidada) return { ok: false, motivo: `Esa carpeta está dentro de la ubicación «${anidada.etiqueta}» o la contiene: las ubicaciones no pueden anidarse.` };
    const { marcador } = await leerMarcadorEn(v.real);
    if (u.uuid) {
      if (!marcador || marcador.uuid !== u.uuid) return { ok: false, motivo: "La carpeta no lleva el marcador de esta ubicación: no es el mismo disco." };
    } else {
      const huella = await volumen(v.real).catch(() => SIN_HUELLA);
      const fuerte = u.volumen && !u.volumen.debil && huella.id === u.volumen.id;
      if (!fuerte && !o.forzar) return { ok: false, motivo: "No se puede confirmar que sea el mismo disco (sin marcador y volumen distinto o desconocido). Confírmalo para forzar la reasociación." };
    }
    const huella = await volumen(v.real).catch(() => SIN_HUELLA);
    const upd = await deps.almacen.update(id, { ruta: v.ruta, reasociada: { en: ahora().toISOString(), de: u.ruta, a: v.ruta }, ...(huella.id ? { volumen: huella } : {}) });
    ultimos.delete(id);
    return upd ? { ok: true, ubicacion: upd } : { ok: false, motivo: "Ubicación no encontrada." };
  }

  /** Espacio del volumen de la ubicación (total y libre en bytes) y su identidad (para no sumar dos veces el mismo disco). */
  async function espacio(u: UbicacionFila): Promise<{ total: number; libre: number; volumenClave: string } | null> {
    const e = await fs.espacio(u.ruta);
    if (!e) return null;
    const i = await fs.identidad(u.ruta);
    return { ...e, volumenClave: i ? `dev:${i.dev}` : `ruta:${u.id}` };
  }

  return {
    listar, registrar, crearMarcador, editar, quitar, comprobar, reasociar, espacio,
    obtener: (id: string) => deps.almacen.get(id),
    sondear, fs, plataforma,
    /** Último estado conocido (sin tocar el disco). */
    ultimoEstado: (id: string) => ultimos.get(id) ?? null,
    estados: () => new Map(ultimos),
  };
}
export type GestorUbicaciones = ReturnType<typeof crearGestorUbicaciones>;

// ---------- Vigilancia periódica ----------
export type DepsVigilante = {
  comprobar: () => Promise<ResultadoComprobacion>;
  intervaloMs?: number;
  /** Programa `f` cada `ms`; devuelve la función que cancela. Por defecto setInterval con unref (no mantiene vivo el proceso). */
  programar?: (f: () => void, ms: number) => () => void;
  ahora?: () => number;
  alCambiar?: (r: ResultadoComprobacion) => void | Promise<void>;
};
export const INTERVALO_VIGILANTE_MS = 15_000;

export function crearVigilante(d: DepsVigilante) {
  const intervalo = d.intervaloMs ?? INTERVALO_VIGILANTE_MS;
  const ahora = d.ahora ?? Date.now;
  const programar = d.programar ?? ((f, ms) => { const h = setInterval(f, ms); h.unref?.(); return () => clearInterval(h); });
  let cancelar: (() => void) | null = null;
  let enCurso: Promise<ResultadoComprobacion | null> | null = null;
  let ultima: { en: number; resultado: ResultadoComprobacion } | null = null;
  let errores = 0;

  /** Una comprobación (sin solaparse con otra en curso). Avisa solo si hubo cambios de estado. */
  function tick(): Promise<ResultadoComprobacion | null> {
    if (enCurso) return enCurso;
    enCurso = (async () => {
      try {
        const r = await d.comprobar();
        ultima = { en: ahora(), resultado: r };
        if (r.cambios.length) await d.alCambiar?.(r);
        return r;
      } catch { errores++; return null; } finally { enCurso = null; }
    })();
    return enCurso;
  }
  return {
    iniciar(): void { if (!cancelar) cancelar = programar(() => { void tick(); }, intervalo); },
    detener(): void { cancelar?.(); cancelar = null; },
    tick,
    /** Comprueba solo si el último sondeo es más viejo que `maxEdadMs` (al escanear y antes de usar un modelo). */
    async asegurarFresco(maxEdadMs = 5000): Promise<ResultadoComprobacion | null> {
      if (ultima && ahora() - ultima.en <= maxEdadMs) return ultima.resultado;
      return tick();
    },
    get activo(): boolean { return cancelar !== null; },
    get ultima() { return ultima; },
    get errores(): number { return errores; },
    intervaloMs: intervalo,
  };
}
export type Vigilante = ReturnType<typeof crearVigilante>;
