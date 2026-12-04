// Limpieza de temporales, cachés y residuos (panel /recursos y /configuracion).
// Qué hace: planifica (vista previa con tamaños) y, solo con la confirmación del plan visto, borra ÚNICAMENTE:
//   · en la carpeta de datos de Nexusjutsu: `*.tmp` de `tablas/` y `workflows/`, el contenido de `cache/` (regenerable) y las
//     carpetas de trabajos FALLIDOS o CANCELADOS (`salidas/<dueño>/<trabajo>`) que no llegaron a «Mis generaciones»;
//   · en cada ubicación de modelos CONECTADA: `.part` huérfanos (sin descarga viva ni reanudable) y `*.tmp`.
//   Todo con antigüedad mínima configurable (mínimo 1 h para no pisar escrituras en curso). NUNCA borra modelos, LoRA, personajes,
//   proyectos, generaciones aprobadas, archivos personales, memoria del asistente, adjuntos de chats, subidas, entradas de carpetas
//   vigiladas ni nada fuera de esas raíces: no recorre esas carpetas. No sigue enlaces simbólicos ni uniones (los omite). Una
//   ubicación desconectada se omite sin error y sin tocarla. La ejecución recalcula el plan y exige que su huella coincida con la
//   de la vista previa; cada elemento se revalida (no es enlace, sigue dentro de su raíz, sigue siendo antiguo) justo antes de borrar.
// Al integrarse: la pantalla /recursos lo usa con las raíces de datos y ubicaciones y los trabajos de la cola.
// Falta verificar: comportamiento con uniones/OneDrive/antivirus en Windows y discos externos reales (aquí, árbol real en Linux).

import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export type RaizLimpieza = { id: string; etiqueta: string; ruta: string; tipo: "datos" | "ubicacion"; conectada: boolean | null };
export type TrabajoDescartable = { id: string; ownerId: string; estado: string; terminadoEn: string | null; elementoId: string | null };
export type TipoCandidato = "temporal" | "parcial-huerfano" | "cache" | "trabajo-fallido";
export type Candidato = { ruta: string; relativa: string; raizId: string; tipo: TipoCandidato; bytes: number; modificadoEn: number; esDirectorio: boolean; motivo: string };
export type ConfigLimpieza = { activada: boolean; antiguedadMinHoras: number };
export const CONFIG_LIMPIEZA_POR_DEFECTO: Readonly<ConfigLimpieza> = Object.freeze({ activada: false, antiguedadMinHoras: 24 });
export const MIN_HORAS = 1, MAX_HORAS = 24 * 365;

export type PlanLimpieza = {
  generadoEn: number; antiguedadMinHoras: number; candidatos: Candidato[]; totalBytes: number; huella: string;
  omitidas: { raizId: string; etiqueta: string; motivo: string }[]; avisos: string[];
};
export type DepsLimpieza = {
  config: ConfigLimpieza; raices: RaizLimpieza[];
  /** Rutas absolutas de `.part` que NO son huérfanos: descargas vivas, pausadas o reanudables. Con «*» se protegen TODOS los `.part` (no se pudo saber cuáles son). */
  partesProtegidas: () => Promise<string[]> | string[];
  trabajos: () => Promise<TrabajoDescartable[]> | TrabajoDescartable[];
  ahora?: () => number; plataforma?: NodeJS.Platform;
};

const MAX_ENTRADAS = 200_000, MAX_PROFUNDIDAD = 8;
const MARCADORES = new Set([".nexusjutsu-ubicacion.json"]);
/** Extensiones de datos del usuario: defensa en profundidad, jamás candidatas aunque un patrón las alcanzara. */
const EXT_PROTEGIDAS = /\.(safetensors|ckpt|gguf|pt|pth|bin|onnx|lora|mp4|mov|mkv|webm|png|jpe?g|webp|json|txt|md|docx?|xlsx?|pdf|sqlite|db)$/i;

export function validarConfigLimpieza(e: { activada?: unknown; antiguedadMinHoras?: unknown } | null | undefined): { ok: boolean; config: ConfigLimpieza; errores: string[] } {
  const errores: string[] = [];
  const config: ConfigLimpieza = { ...CONFIG_LIMPIEZA_POR_DEFECTO };
  if (e?.activada !== undefined) config.activada = e.activada === true || e.activada === "1" || e.activada === "on" || e.activada === "true";
  if (e?.antiguedadMinHoras !== undefined && e.antiguedadMinHoras !== "") {
    const n = Number(e.antiguedadMinHoras);
    if (!Number.isInteger(n) || n < MIN_HORAS || n > MAX_HORAS) errores.push(`La antigüedad mínima debe ser un número entero de horas entre ${MIN_HORAS} y ${MAX_HORAS}; se usa ${config.antiguedadMinHoras}.`);
    else config.antiguedadMinHoras = n;
  }
  return { ok: errores.length === 0, config, errores };
}

// Siempre en minúsculas: el núcleo de descargas guarda sus claves así (claveDestino) y proteger de más es seguro.
const clave = (p: string, _plat?: NodeJS.Platform) => resolve(p).toLowerCase();

const FIN_REGISTRO = ["completada", "cancelada", "cuarentena", "pendiente-verificar"], FIN_TRABAJO = ["done", "canceled"];
/**
 * `.part` que NO son huérfanos según el/los almacén(es) de descargas: el unificado (`<datos>/db/descargas.json`, secciones «modelos» y
 * «laboratorio», con sus ETag por destino) y, por compatibilidad, los antiguos (`descargas-modelos.json`, `downloads.json`). Solo lee
 * archivos (no crea el núcleo ni inicia nada). Archivo ausente = nada que proteger; existente pero ilegible o con trabajos del
 * administrador de modelos sin ruta (que no se pueden situar) = «*» (se protegen TODOS los `.part`).
 */
export async function leerPartesProtegidas(archivos: string[]): Promise<string[]> {
  const out = new Set<string>();
  for (const f of archivos) {
    let texto: string;
    try { texto = await readFile(f, "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT" || (e as NodeJS.ErrnoException).code === "ENOTDIR") continue; return ["*"]; }
    let datos: unknown;
    try { datos = JSON.parse(texto); } catch { return ["*"]; }
    let todo = false;
    const rec = (n: unknown, prof: number) => {
      if (prof > 8 || !n || typeof n !== "object") return;
      if (Array.isArray(n)) { for (const x of n) rec(x, prof + 1); return; }
      const o = n as Record<string, unknown>;
      for (const k of ["rutaFinal", "destino"]) if (typeof o[k] === "string" && !(typeof o.estado === "string" && FIN_REGISTRO.includes(o.estado))) out.add(`${o[k]}.part`);
      if (Array.isArray(o.jobs) && o.jobs.some((j) => !(j && typeof j === "object" && FIN_TRABAJO.includes(String((j as { state?: unknown }).state))))) todo = true;
      if (o.etags && typeof o.etags === "object" && !Array.isArray(o.etags)) for (const k of Object.keys(o.etags)) out.add(`${k}.part`);
      for (const v of Object.values(o)) rec(v, prof + 1);
    };
    rec(datos, 0);
    if (todo) return ["*"];
  }
  return [...out];
}
const dentro = (raiz: string, ruta: string) => { const r = relative(raiz, ruta); return r !== "" && r !== ".." && !r.startsWith(".." + sep) && !isAbsolute(r); };

type Visita = { ruta: string; nombre: string; esDir: boolean; esEnlace: boolean };
async function listar(dir: string): Promise<Visita[]> {
  const ents = await readdir(dir, { withFileTypes: true });
  return ents.map((d) => ({ ruta: join(dir, d.name), nombre: d.name, esDir: d.isDirectory(), esEnlace: d.isSymbolicLink() }));
}

/** Tamaño total y fecha de modificación más reciente de un árbol, sin seguir enlaces (un enlace cuenta como archivo de 0 bytes). */
async function medirArbol(ruta: string, tope = { n: 0 }): Promise<{ bytes: number; nuevoMs: number } | null> {
  const st = await lstat(ruta).catch(() => null);
  if (!st) return null;
  if (!st.isDirectory() || st.isSymbolicLink()) return { bytes: st.isSymbolicLink() ? 0 : st.size, nuevoMs: st.mtimeMs };
  // En una carpeta cuenta la fecha de lo que contiene (la de la carpeta cambia al crear o borrar entradas); vacía, la suya.
  let bytes = 0, nuevo = -Infinity;
  for (const h of await listar(ruta).catch(() => [] as Visita[])) {
    if (++tope.n > MAX_ENTRADAS) break;
    const m = await medirArbol(h.ruta, tope);
    if (m) { bytes += m.bytes; nuevo = Math.max(nuevo, m.nuevoMs); }
  }
  return { bytes, nuevoMs: nuevo === -Infinity ? st.mtimeMs : nuevo };
}

async function archivosPorExtension(raizReal: string, inicio: string, exts: RegExp, maxProf: number, avisos: string[], etiqueta: string): Promise<{ ruta: string; nombre: string }[]> {
  const salida: { ruta: string; nombre: string }[] = [];
  let n = 0;
  const rec = async (dir: string, prof: number): Promise<void> => {
    let hijos: Visita[];
    try { hijos = await listar(dir); } catch { return; }
    for (const h of hijos) {
      if (++n > MAX_ENTRADAS) { if (n === MAX_ENTRADAS + 1) avisos.push(`«${etiqueta}» tiene demasiadas entradas: el recorrido se cortó (se limpiará en otra pasada).`); return; }
      if (h.esEnlace) continue; // jamás se siguen enlaces ni uniones
      if (h.esDir) { if (prof < maxProf) await rec(h.ruta, prof + 1); continue; }
      if (exts.test(h.nombre) && !MARCADORES.has(h.nombre) && dentro(raizReal, h.ruta)) salida.push({ ruta: h.ruta, nombre: h.nombre });
    }
  };
  await rec(inicio, 0);
  return salida;
}

export async function planificarLimpieza(d: DepsLimpieza): Promise<PlanLimpieza> {
  const ahora = (d.ahora ?? Date.now)(), plat = d.plataforma ?? process.platform;
  const pedidas = Number(d.config.antiguedadMinHoras);
  const horas = Number.isFinite(pedidas) ? Math.min(MAX_HORAS, Math.max(MIN_HORAS, Math.floor(pedidas))) : CONFIG_LIMPIEZA_POR_DEFECTO.antiguedadMinHoras;
  const corte = ahora - horas * 3_600_000;
  const listaProtegidas = await d.partesProtegidas();
  const todasProtegidas = listaProtegidas.includes("*");
  const protegidas = new Set(listaProtegidas.filter((p) => p !== "*").map((p) => clave(p, plat)));
  const avisosIniciales = todasProtegidas ? ["No se pudo leer el registro de descargas: por seguridad no se toca ningún .part."] : [];
  const trabajos = await d.trabajos();
  const candidatos: Candidato[] = [], omitidas: PlanLimpieza["omitidas"] = [], avisos: string[] = [...avisosIniciales];
  const vistos = new Set<string>();

  const anadir = async (raiz: RaizLimpieza, raizReal: string, ruta: string, tipo: TipoCandidato, motivo: string) => {
    const k = clave(ruta, plat);
    if (vistos.has(k) || !dentro(raizReal, ruta)) return;
    const nombre = basename(ruta);
    if (MARCADORES.has(nombre)) return;
    const st = await lstat(ruta).catch(() => null);
    if (!st || st.isSymbolicLink()) return;
    if (!st.isDirectory() && tipo !== "parcial-huerfano" && tipo !== "temporal" && EXT_PROTEGIDAS.test(nombre)) return;
    const m = await medirArbol(ruta);
    if (!m || m.nuevoMs > corte) return; // demasiado reciente: puede estar en uso
    vistos.add(k);
    candidatos.push({ ruta, relativa: relative(raizReal, ruta).split(sep).join("/"), raizId: raiz.id, tipo, bytes: m.bytes, modificadoEn: Math.round(m.nuevoMs), esDirectorio: st.isDirectory(), motivo });
  };

  for (const raiz of d.raices) {
    if (raiz.conectada === false) { omitidas.push({ raizId: raiz.id, etiqueta: raiz.etiqueta, motivo: "desconectada: no se consulta ni se toca" }); continue; }
    let real: string;
    try { real = await realpath(raiz.ruta); } catch { omitidas.push({ raizId: raiz.id, etiqueta: raiz.etiqueta, motivo: "no accesible ahora: se omite sin tocar nada" }); continue; }
    if (dirname(real) === real) { omitidas.push({ raizId: raiz.id, etiqueta: raiz.etiqueta, motivo: "es la raíz de un disco: por seguridad no se limpia" }); continue; }
    const rst = await lstat(real).catch(() => null);
    if (!rst?.isDirectory()) { omitidas.push({ raizId: raiz.id, etiqueta: raiz.etiqueta, motivo: "no es una carpeta accesible: se omite" }); continue; }

    if (raiz.tipo === "datos") {
      for (const sub of ["tablas", "workflows"]) {
        const base = join(real, sub);
        for (const f of await archivosPorExtension(real, base, /\.tmp$/i, 3, avisos, raiz.etiqueta)) await anadir(raiz, real, f.ruta, "temporal", "Escritura interrumpida (.tmp) sin terminar");
      }
      const cache = join(real, "cache");
      const cst = await lstat(cache).catch(() => null);
      if (cst?.isDirectory() && !cst.isSymbolicLink()) for (const h of await listar(cache).catch(() => [] as Visita[])) if (!h.esEnlace) await anadir(raiz, real, h.ruta, "cache", "Caché regenerable");
      for (const t of trabajos) {
        if (t.estado !== "fallido" && t.estado !== "cancelado") continue;
        if (t.elementoId || !t.terminadoEn || Date.parse(t.terminadoEn) > corte) continue;
        if (!/^[\w.-]{1,128}$/.test(t.id) || !/^[\w.-]{1,128}$/.test(t.ownerId) || t.id === "." || t.id === ".." || t.ownerId === "." || t.ownerId === "..") continue;
        await anadir(raiz, real, join(real, "salidas", t.ownerId, t.id), "trabajo-fallido", `Residuos de un trabajo ${t.estado}`);
      }
    } else {
      for (const f of await archivosPorExtension(real, real, /\.(part|tmp)$/i, MAX_PROFUNDIDAD, avisos, raiz.etiqueta)) {
        if (/\.part$/i.test(f.nombre)) {
          if (todasProtegidas || protegidas.has(clave(f.ruta, plat))) continue; // descarga viva o reanudable
          if (await lstat(f.ruta.replace(/\.part$/i, ".lock")).then(() => true, () => false)) continue; // cerrojo de otra descarga en curso
          await anadir(raiz, real, f.ruta, "parcial-huerfano", "Descarga parcial (.part) sin descarga que la reanude");
        } else await anadir(raiz, real, f.ruta, "temporal", "Archivo temporal (.tmp)");
      }
    }
  }
  candidatos.sort((a, b) => a.ruta.localeCompare(b.ruta));
  const totalBytes = candidatos.reduce((s, c) => s + c.bytes, 0);
  const huella = createHash("sha256").update(`${horas}\n${candidatos.map((c) => `${c.ruta}|${c.bytes}|${c.modificadoEn}`).join("\n")}`).digest("hex");
  return { generadoEn: ahora, antiguedadMinHoras: horas, candidatos, totalBytes, huella, omitidas, avisos };
}

export type ResultadoLimpieza =
  | { ok: false; motivo: string }
  | { ok: true; borrados: number; bytesLiberados: number; omitidos: { ruta: string; motivo: string }[] };

/** Borra lo que el plan vio y confirmó. Recalcula el plan y exige la misma huella; revalida cada elemento antes de borrarlo. */
export async function ejecutarLimpieza(d: DepsLimpieza, huellaConfirmada: string): Promise<ResultadoLimpieza> {
  if (!d.config.activada) return { ok: false, motivo: "La limpieza está desactivada: actívala en Configuración para poder borrar." };
  if (!/^[0-9a-f]{64}$/.test(huellaConfirmada)) return { ok: false, motivo: "Falta la confirmación de la vista previa." };
  const plan = await planificarLimpieza(d);
  if (plan.huella !== huellaConfirmada) return { ok: false, motivo: "Lo que se borraría cambió desde la vista previa: no se ha borrado nada. Revisa la nueva vista previa y confirma de nuevo." };
  const ahora = (d.ahora ?? Date.now)();
  const corte = ahora - plan.antiguedadMinHoras * 3_600_000;
  const raices = new Map<string, string>();
  for (const r of d.raices) { if (r.conectada === false) continue; try { raices.set(r.id, await realpath(r.ruta)); } catch { /* omitida */ } }
  let borrados = 0, bytesLiberados = 0;
  const omitidos: { ruta: string; motivo: string }[] = [];
  for (const c of plan.candidatos) {
    const raiz = raices.get(c.raizId);
    if (!raiz || !dentro(raiz, c.ruta)) { omitidos.push({ ruta: c.ruta, motivo: "fuera de su raíz o raíz no disponible" }); continue; }
    const st = await lstat(c.ruta).catch(() => null);
    if (!st) { omitidos.push({ ruta: c.ruta, motivo: "ya no existe" }); continue; }
    if (st.isSymbolicLink()) { omitidos.push({ ruta: c.ruta, motivo: "es un enlace: no se sigue" }); continue; }
    const padre = await realpath(dirname(c.ruta)).catch(() => null);
    if (!padre || !dentro(raiz, join(padre, basename(c.ruta)))) { omitidos.push({ ruta: c.ruta, motivo: "su carpeta ya no está dentro de la raíz" }); continue; }
    const m = await medirArbol(c.ruta);
    if (!m || m.nuevoMs > corte) { omitidos.push({ ruta: c.ruta, motivo: "se modificó hace poco" }); continue; }
    try { await rm(c.ruta, { recursive: st.isDirectory(), force: false }); borrados++; bytesLiberados += m.bytes; }
    catch (e) { omitidos.push({ ruta: c.ruta, motivo: `no se pudo borrar: ${(e as Error).message}`.slice(0, 200) }); }
  }
  return { ok: true, borrados, bytesLiberados, omitidos };
}
