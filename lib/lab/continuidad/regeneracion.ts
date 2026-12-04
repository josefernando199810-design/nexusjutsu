/*
 * Regeneración selectiva de fragmentos de vídeo conservando las partes aprobadas.
 *
 * Qué hace: un trabajo de «Crear video» guarda `fragmentos-manifiesto.json` (id, rango en el vídeo final, parámetros, archivo, sha256
 * y estado de cada fragmento: aprobado · pendiente · rechazado · regenerando · bloqueado). La persona (dueña del trabajo) aprueba o
 * rechaza fragmentos y pide «Regenerar los seleccionados» (opcionalmente con prompt/semilla nuevos). Solo se rehacen los
 * seleccionados que NO están aprobados; los aprobados no se tocan (se comprueba su sha256 antes y después) y se vuelve a unir con
 * la etapa 13 (union-completa.ts). Cada regeneración escribe un archivo NUEVO (`<id>.v<n>.mp4`); el anterior queda en el historial.
 * Reutiliza el mecanismo de manifiesto/invalidación de etapas/reanudar.ts (`planResume`, con `origin`): cada fragmento es una «etapa»
 * y la unión depende de todas; solo se repiten las que cambian y la unión explica de cuál depende.
 * El generador real de un fragmento es el motor (ComfyUI/GPU): aquí es un gancho inyectable. Sin motor el fragmento queda «bloqueado»
 * con motivo honesto (`GeneradorNoDisponible`); nunca se simula. Un fragmento aprobado dañado NO se regenera solo: se avisa.
 * Propuesta de calidad: `marcarPorPropuesta` convierte el plan de reintento (tramos en segundos) en fragmentos «rechazados» para
 * regenerar; NUNCA regenera: lo hace la persona con «Regenerar los seleccionados».
 * Falta verificar: generación real con ComfyUI/Wan (pendiente del PC con GPU); continuidad visual entre un fragmento regenerado y el
 * siguiente aprobado (se MIDE en la costura de union.json, no se corrige).
 */
import { readFile, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { sha256Archivo } from "../modelos/hash.ts";
import { MANIFEST_SCHEMA_VERSION, hashParams, newManifest, upsertEntry, writeFileAtomic } from "../etapas/manifiesto.ts";
import { planResume, type PlanStage } from "../etapas/reanudar.ts";
import { unirFragmentos, type InformeUnion, type OpcionesUnion } from "./union-completa.ts";
import type { Transicion } from "./union.ts";

export const ARCHIVO_FRAGMENTOS = "fragmentos-manifiesto.json";
export const ESTADOS_FRAGMENTO = ["aprobado", "pendiente", "rechazado", "regenerando", "bloqueado"] as const;
export type EstadoFragmento = (typeof ESTADOS_FRAGMENTO)[number];
export const ETIQUETA_ESTADO: Record<EstadoFragmento, string> = { aprobado: "Aprobado", pendiente: "Pendiente de revisar", rechazado: "Rechazado", regenerando: "Regenerando", bloqueado: "Bloqueado" };

const ID = /^[\w-]{1,64}$/;
const NOMBRE = /^[\w][\w.-]{0,99}$/;
const SHA = /^[0-9a-f]{64}$/;

export interface FragmentoManifiesto {
  id: string;
  indice: number;
  /** Rango que ocupa en el vídeo final (fotogramas y segundos). */
  rango: { inicioFotograma: number; finFotograma: number; inicioSeg: number; finSeg: number };
  /** Parámetros con los que se generó (prompt, semilla, frames, fps, ancho, alto, modo…): su hash decide si hay que repetirlo. */
  parametros: Record<string, unknown>;
  frames: number;
  usefulFrames: number;
  overlapFrames: number;
  continuesScene: boolean;
  transicion: Transicion;
  archivo: string;
  sha256: string;
  bytes: number;
  version: number;
  estado: EstadoFragmento;
  /** Motivo del rechazo o del bloqueo (texto para la persona). */
  motivo?: string;
  /** Cambios pedidos para la próxima regeneración. */
  solicitud?: { prompt?: string; semilla?: number; trabajoId?: string; origen?: "persona" | "propuesta-calidad" };
  historial: Array<{ version: number; archivo: string; sha256: string; motivo: string }>;
}
export interface ManifiestoFragmentos {
  version: 1;
  trabajoId: string;
  ownerId: string;
  fps: number;
  fragmentos: FragmentoManifiesto[];
  union: { archivo: string; sha256: string; generadoEn: string; desactualizada: boolean } | null;
  actualizado: string;
}

export class GeneradorNoDisponible extends Error {
  readonly bloqueada = true;
  constructor(motivo: string) { super(motivo); this.name = "GeneradorNoDisponible"; }
}
const esBloqueo = (e: unknown): e is GeneradorNoDisponible => typeof e === "object" && e !== null && (e as { bloqueada?: unknown }).bloqueada === true;

export type ContextoGenerador = {
  dir: string;
  senal?: AbortSignal;
  /** Ruta ABSOLUTA donde debe escribir el vídeo nuevo (nunca sobrescribe uno existente). */
  archivoSalida: string;
  /** Ruta absoluta del archivo ACTUAL de otro fragmento (p. ej. el anterior, para continuar su último fotograma). */
  rutaDe(id: string): string;
};
export type GeneradorFragmento = (f: FragmentoManifiesto, params: Record<string, unknown>, ctx: ContextoGenerador) => Promise<void>;

const ahoraIso = () => new Date().toISOString();
const redond = (n: number) => Math.round(n * 1000) / 1000;

// ---------- creación y lectura ----------
export interface BaseFragmento {
  id: string; archivo: string; frames: number; usefulFrames: number; overlapFrames: number; continuesScene: boolean; transicion: Transicion; parametros: Record<string, unknown>;
}
/** Rangos de cada fragmento en el vídeo unido (misma cuenta que union.ts: suma de útiles menos solapes de fundido). */
export function rangosDeSalida(fr: Array<Pick<BaseFragmento, "usefulFrames" | "overlapFrames" | "transicion">>, fps: number) {
  let acc = 0;
  return fr.map((f, i) => {
    const ov = i === 0 ? 0 : f.overlapFrames;
    const ini = acc - (i > 0 && f.transicion === "fundido" ? ov : 0);
    const fin = ini + f.usefulFrames - (i > 0 && f.transicion !== "fundido" ? ov : 0);
    acc += f.usefulFrames - ov;
    return { inicioFotograma: ini, finFotograma: fin, inicioSeg: redond(ini / fps), finSeg: redond(fin / fps) };
  });
}

export async function crearManifiestoFragmentos(dir: string, base: { trabajoId: string; ownerId: string; fps: number; fragmentos: BaseFragmento[] }): Promise<ManifiestoFragmentos> {
  if (!ID.test(base.trabajoId) || !ID.test(base.ownerId)) throw new Error("Identificador de trabajo o dueño no válido.");
  const rangos = rangosDeSalida(base.fragmentos, base.fps);
  const fragmentos: FragmentoManifiesto[] = [];
  for (const [i, f] of base.fragmentos.entries()) {
    if (!ID.test(f.id) || !NOMBRE.test(f.archivo)) throw new Error("Identificador o archivo de fragmento no válido.");
    const ruta = join(dir, f.archivo);
    fragmentos.push({ ...f, indice: i, rango: rangos[i], archivo: f.archivo, sha256: await sha256Archivo(ruta), bytes: (await stat(ruta)).size, version: 1, estado: "pendiente", historial: [] });
  }
  const m: ManifiestoFragmentos = { version: 1, trabajoId: base.trabajoId, ownerId: base.ownerId, fps: base.fps, fragmentos, union: null, actualizado: ahoraIso() };
  await guardarManifiestoFragmentos(dir, m);
  return m;
}

function valido(m: unknown): m is ManifiestoFragmentos {
  const o = m as ManifiestoFragmentos;
  if (!o || typeof o !== "object" || o.version !== 1 || !ID.test(String(o.trabajoId)) || !ID.test(String(o.ownerId)) || !Number.isFinite(o.fps) || !Array.isArray(o.fragmentos)) return false;
  return o.fragmentos.length <= 200 && o.fragmentos.every((f) => f && ID.test(String(f.id)) && NOMBRE.test(String(f.archivo)) && SHA.test(String(f.sha256)) && ESTADOS_FRAGMENTO.includes(f.estado)
    && Number.isInteger(f.indice) && Number.isInteger(f.frames) && Number.isInteger(f.usefulFrames) && Number.isInteger(f.overlapFrames) && Number.isInteger(f.version) && Array.isArray(f.historial)
    && f.parametros && typeof f.parametros === "object" && f.rango && Number.isFinite(f.rango.inicioSeg) && Number.isFinite(f.rango.finSeg));
}
/** Lee el manifiesto; undefined si no existe; error en español si está dañado. */
export async function leerManifiestoFragmentos(dir: string): Promise<ManifiestoFragmentos | undefined> {
  let texto: string;
  try { texto = await readFile(join(dir, ARCHIVO_FRAGMENTOS), "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return undefined; throw e; }
  let d: unknown;
  try { d = JSON.parse(texto); } catch { throw new Error("El manifiesto de fragmentos está dañado (JSON no válido)."); }
  if (!valido(d)) throw new Error("El manifiesto de fragmentos no es válido.");
  return d;
}
export async function guardarManifiestoFragmentos(dir: string, m: ManifiestoFragmentos): Promise<void> {
  await writeFileAtomic(join(dir, ARCHIVO_FRAGMENTOS), JSON.stringify({ ...m, actualizado: ahoraIso() }, null, 1));
}

const buscar = (m: ManifiestoFragmentos, id: string) => {
  const f = m.fragmentos.find((x) => x.id === id);
  if (!f) throw new Error(`No existe el fragmento «${String(id).slice(0, 40)}».`);
  return f;
};

/** Fragmentos cuyo archivo ya no coincide con su sha256 (ausente o dañado). */
export async function fragmentosDañados(dir: string, m: ManifiestoFragmentos): Promise<string[]> {
  const malos: string[] = [];
  for (const f of m.fragmentos) {
    const sha = await sha256Archivo(join(dir, f.archivo)).catch(() => undefined);
    if (sha !== f.sha256) malos.push(f.id);
  }
  return malos;
}

// ---------- acciones de la persona ----------
export async function marcarFragmentos(dir: string, ids: string[], accion: "aprobar" | "rechazar", motivo?: string): Promise<ManifiestoFragmentos> {
  const m = await leerManifiestoFragmentos(dir);
  if (!m) throw new Error("Este trabajo no tiene fragmentos que revisar.");
  if (ids.length === 0) throw new Error("Elige al menos un fragmento.");
  const malos = accion === "aprobar" ? new Set(await fragmentosDañados(dir, m)) : new Set<string>();
  for (const id of ids) {
    const f = buscar(m, id);
    if (f.estado === "regenerando") throw new Error(`El fragmento «${id}» se está regenerando: espera a que termine.`);
    if (accion === "aprobar") {
      if (malos.has(id)) throw new Error(`El archivo del fragmento «${id}» falta o está dañado: no se puede aprobar.`);
      f.estado = "aprobado"; delete f.motivo; delete f.solicitud;
    } else {
      f.estado = "rechazado"; f.motivo = (motivo ?? "Rechazado por ti.").slice(0, 300);
    }
  }
  await guardarManifiestoFragmentos(dir, m);
  return m;
}

export type CambioFragmento = { prompt?: string; semilla?: number };
function validarCambio(c: CambioFragmento): CambioFragmento {
  const out: CambioFragmento = {};
  if (c.prompt !== undefined && c.prompt !== "") { if (typeof c.prompt !== "string" || c.prompt.length > 2000) throw new Error("El prompt nuevo es demasiado largo (máx. 2000 caracteres)."); out.prompt = c.prompt.trim(); }
  if (c.semilla !== undefined) { if (!Number.isInteger(c.semilla) || c.semilla < 0 || c.semilla > 2 ** 31) throw new Error("La semilla nueva debe ser un entero entre 0 y 2147483648."); out.semilla = c.semilla; }
  return out;
}
/** Semilla determinista distinta de la anterior (para regenerar sin cambios pedidos). */
export function semillaNueva(anterior: unknown, version: number): number {
  const base = typeof anterior === "number" && Number.isFinite(anterior) ? anterior : 104729;
  return ((Math.imul(Math.floor(base) | 0, 1103515245) + 12345 + version * 7919) & 0x7fffffff) >>> 0;
}
/** Parámetros efectivos de la próxima regeneración de `f` (cambios pedidos, o semilla nueva derivada). */
export function parametrosNuevos(f: FragmentoManifiesto): Record<string, unknown> {
  const s = f.solicitud;
  const prompt = s?.prompt ?? f.parametros.prompt;
  const semilla = s?.semilla ?? semillaNueva(f.parametros.semilla, f.version);
  return { ...f.parametros, ...(prompt !== undefined ? { prompt } : {}), semilla };
}

/** Guarda prompt/semilla nuevos por fragmento (no regenera). Un fragmento aprobado no admite cambios. */
export async function solicitarCambios(dir: string, cambios: Record<string, CambioFragmento>): Promise<ManifiestoFragmentos> {
  const m = await leerManifiestoFragmentos(dir);
  if (!m) throw new Error("Este trabajo no tiene fragmentos que revisar.");
  for (const [id, c] of Object.entries(cambios)) {
    const f = buscar(m, id);
    const v = validarCambio(c);
    if (v.prompt === undefined && v.semilla === undefined) continue;
    if (f.estado === "aprobado") throw new Error(`El fragmento «${id}» está aprobado: recházalo antes de pedir cambios.`);
    f.solicitud = { ...f.solicitud, ...v, origen: "persona" };
  }
  await guardarManifiestoFragmentos(dir, m);
  return m;
}

// ---------- propuesta de calidad ----------
export type PropuestaReintento = { alcance: "tramo" | "etapa-completa"; tramos: Array<{ desde: number; hasta: number; tipos: string[] }>; semilla: number };
/** Fragmentos (no aprobados) cuyo rango toca alguno de los tramos propuestos; con «etapa-completa», todos los no aprobados. */
export function fragmentosDePropuesta(m: ManifiestoFragmentos, p: PropuestaReintento): { marcar: string[]; aprobadosAfectados: string[] } {
  const toca = (f: FragmentoManifiesto) => p.alcance === "etapa-completa" || p.tramos.some((t) => t.desde < f.rango.finSeg && t.hasta > f.rango.inicioSeg);
  const afectados = m.fragmentos.filter(toca);
  return { marcar: afectados.filter((f) => f.estado !== "aprobado" && f.estado !== "regenerando").map((f) => f.id), aprobadosAfectados: afectados.filter((f) => f.estado === "aprobado").map((f) => f.id) };
}
/** «Aceptar propuesta»: marca esos fragmentos como rechazados, con la semilla propuesta. NO regenera nada. */
export async function marcarPorPropuesta(dir: string, p: PropuestaReintento): Promise<{ manifiesto: ManifiestoFragmentos; marcados: string[]; aprobadosAfectados: string[] }> {
  const m = await leerManifiestoFragmentos(dir);
  if (!m) throw new Error("Este trabajo no tiene fragmentos que revisar.");
  const { marcar, aprobadosAfectados } = fragmentosDePropuesta(m, p);
  for (const id of marcar) {
    const f = buscar(m, id);
    f.estado = "rechazado"; f.motivo = "Propuesta de calidad aceptada: se regenerará solo si pulsas «Regenerar los seleccionados».";
    f.solicitud = { ...f.solicitud, semilla: (p.semilla + f.indice) % (2 ** 31), origen: "propuesta-calidad" };
  }
  await guardarManifiestoFragmentos(dir, m);
  return { manifiesto: m, marcados: marcar, aprobadosAfectados };
}

// ---------- regeneración ----------
export interface InvalidacionFragmento { etapa: string; accion: string; motivo: string; origen?: string }
/** Qué se repite y por qué, con el mecanismo de reanudación (planResume): fragmentos seleccionados (parámetros nuevos) + unión. */
export async function planDeInvalidacion(dir: string, m: ManifiestoFragmentos, ids: string[]): Promise<InvalidacionFragmento[]> {
  let mf = newManifest("trabajo", "dueno");
  const stages: PlanStage[] = [];
  const archivos = new Map<string, string>();
  for (const f of m.fragmentos) {
    const stageId = `f${f.indice}`;
    const path = `${stageId}/${f.archivo}`;
    archivos.set(path, f.archivo);
    mf = upsertEntry(mf, { stageId, index: f.indice, ownerId: "dueno", jobId: "trabajo", schemaVersion: MANIFEST_SCHEMA_VERSION, engineVersion: "fragmentos", paramsHash: hashParams(f.parametros), dependencies: [], files: [{ path, sha256: f.sha256, bytes: f.bytes }], status: "done", attempts: f.version, createdAt: m.actualizado, updatedAt: m.actualizado });
    stages.push({ stageId, dependsOn: [], params: ids.includes(f.id) ? parametrosNuevos(f) : f.parametros });
  }
  stages.push({ stageId: "union", dependsOn: stages.map((s) => s.stageId), params: { fragmentos: m.fragmentos.length }, noFiles: true });
  const r = await planResume(stages, mf, async (rel) => { const real = archivos.get(rel); return real ? sha256Archivo(join(dir, real)) : undefined; }, { engineVersion: "fragmentos" });
  return r.decisions.map((d) => ({ etapa: d.stageId === "union" ? "union" : (m.fragmentos[Number(d.stageId.slice(1))]?.id ?? d.stageId), accion: d.action, motivo: d.reason, ...(d.origin ? { origen: m.fragmentos[Number(d.origin.slice(1))]?.id ?? d.origin } : {}) }));
}

export type UnirManifiesto = (dir: string, m: ManifiestoFragmentos) => Promise<{ informe: InformeUnion; salida: string } | null>;
export interface OpcionesRegeneracion {
  dir: string;
  ids: string[];
  generador: GeneradorFragmento;
  /** Vuelve a unir (por defecto `unirDesdeManifiesto`). */
  unir?: UnirManifiesto;
  cambios?: Record<string, CambioFragmento>;
  /** Trabajo que ejecuta la regeneración (permite reanudar fragmentos que quedaron «regenerando» por él). */
  trabajoId?: string;
  senal?: AbortSignal;
  progreso?: (fraccion: number, texto: string) => void;
}
export interface InformeRegeneracion {
  regenerados: Array<{ id: string; versionAnterior: number; versionNueva: number; sha256Anterior: string; sha256Nuevo: string; semilla: unknown }>;
  conservados: Array<{ id: string; estado: EstadoFragmento; sha256Antes: string; sha256Despues: string; identico: boolean }>;
  invalidacion: InvalidacionFragmento[];
  bloqueados: Array<{ id: string; motivo: string }>;
  union: InformeUnion | null;
  avisos: string[];
}

export async function regenerarFragmentos(o: OpcionesRegeneracion): Promise<InformeRegeneracion> {
  const m0 = await leerManifiestoFragmentos(o.dir);
  if (!m0) throw new Error("Este trabajo no tiene fragmentos que regenerar.");
  const ids = [...new Set(o.ids)];
  if (ids.length === 0) throw new Error("Elige al menos un fragmento para regenerar.");
  if (o.cambios) for (const [id, c] of Object.entries(o.cambios)) { const f = buscar(m0, id); const v = validarCambio(c); if (v.prompt !== undefined || v.semilla !== undefined) f.solicitud = { ...f.solicitud, ...v, origen: "persona" }; }
  for (const id of ids) {
    const f = buscar(m0, id);
    if (f.estado === "aprobado") throw new Error(`El fragmento «${id}» está aprobado: no se regenera. Recházalo primero si quieres rehacerlo.`);
    if (f.estado === "regenerando" && !(o.trabajoId && f.solicitud?.trabajoId === o.trabajoId)) throw new Error(`El fragmento «${id}» ya se está regenerando.`);
    const nuevos = parametrosNuevos(f);
    if (hashParams(nuevos) === hashParams(f.parametros)) throw new Error(`Regenerar «${id}» con los mismos parámetros daría el mismo resultado: cambia el prompt o la semilla (o deja la semilla vacía para una nueva).`);
  }
  const dañados = await fragmentosDañados(o.dir, m0);
  const dañadosAprobados = dañados.filter((id) => buscar(m0, id).estado === "aprobado");
  if (dañadosAprobados.length) throw new Error(`Un fragmento aprobado falta o está dañado (${dañadosAprobados.join(", ")}): no se regenera nada hasta que lo revises.`);
  const conservadosIds = m0.fragmentos.filter((f) => !ids.includes(f.id)).map((f) => f.id);
  const antes = new Map(m0.fragmentos.map((f) => [f.id, f.sha256]));
  const invalidacion = await planDeInvalidacion(o.dir, m0, ids);

  // Marcar «regenerando» antes de empezar (si el proceso muere, `liberarRegeneraciones` lo deshace).
  for (const id of ids) { const f = buscar(m0, id); f.estado = "regenerando"; f.solicitud = { ...f.solicitud, trabajoId: o.trabajoId }; delete f.motivo; }
  await guardarManifiestoFragmentos(o.dir, m0);

  const informe: InformeRegeneracion = { regenerados: [], conservados: [], invalidacion, bloqueados: [], union: null, avisos: [] };
  const ordenados = ids.map((id) => buscar(m0, id)).sort((a, b) => a.indice - b.indice);
  const restaurar = async (f: FragmentoManifiesto, estado: EstadoFragmento, motivo: string) => { f.estado = estado; f.motivo = motivo; await guardarManifiestoFragmentos(o.dir, m0); };
  try {
    for (const [k, f] of ordenados.entries()) {
      if (o.senal?.aborted) throw new Error("cancelado");
      o.progreso?.(k / ordenados.length, `Regenerando ${f.id} (${k + 1} de ${ordenados.length})`);
      const params = parametrosNuevos(f);
      const version = f.version + 1;
      const archivo = `${f.id}.v${version}.mp4`;
      try {
        await o.generador(f, params, { dir: o.dir, senal: o.senal, archivoSalida: join(o.dir, archivo), rutaDe: (id) => join(o.dir, buscar(m0, id).archivo) });
        const bytes = (await stat(join(o.dir, archivo)).catch(() => null))?.size;
        if (!bytes) throw new Error("El generador no produjo el archivo del fragmento.");
        const sha = await sha256Archivo(join(o.dir, archivo));
        informe.regenerados.push({ id: f.id, versionAnterior: f.version, versionNueva: version, sha256Anterior: f.sha256, sha256Nuevo: sha, semilla: params.semilla });
        f.historial.push({ version: f.version, archivo: f.archivo, sha256: f.sha256, motivo: f.motivo ?? "Sustituido por una regeneración." });
        Object.assign(f, { archivo, sha256: sha, bytes, version, parametros: params, estado: "pendiente" as EstadoFragmento });
        delete f.solicitud; delete f.motivo;
        if (m0.union) m0.union.desactualizada = true;
        await guardarManifiestoFragmentos(o.dir, m0);
      } catch (e) {
        if (o.senal?.aborted) throw e;
        const motivo = (e as Error).message.slice(0, 300);
        if (esBloqueo(e)) informe.bloqueados.push({ id: f.id, motivo });
        await restaurar(f, esBloqueo(e) ? "bloqueado" : "rechazado", esBloqueo(e) ? `Bloqueado: ${motivo}` : `La regeneración falló: ${motivo}`);
        // Los siguientes seleccionados no se intentan: vuelven a su estado previo (rechazado) sin perder su solicitud.
        for (const resto of ordenados.slice(k + 1)) if (resto.estado === "regenerando") await restaurar(resto, esBloqueo(e) ? "bloqueado" : "rechazado", esBloqueo(e) ? `Bloqueado: ${motivo}` : "No se intentó: falló un fragmento anterior.");
        informe.avisos.push(`La regeneración se detuvo en «${f.id}»: ${motivo}`);
        break;
      }
    }
  } catch (e) {
    for (const f of ordenados) if (f.estado === "regenerando") f.estado = "rechazado", f.motivo = "Regeneración cancelada: se conserva el fragmento anterior.";
    await guardarManifiestoFragmentos(o.dir, m0);
    throw e;
  }
  // Los aprobados no se tocan: se comprueba byte a byte (sha256).
  for (const id of conservadosIds) {
    const f = buscar(m0, id);
    const despues = await sha256Archivo(join(o.dir, f.archivo)).catch(() => "");
    informe.conservados.push({ id, estado: f.estado, sha256Antes: antes.get(id) as string, sha256Despues: despues, identico: despues === antes.get(id) });
  }
  if (informe.conservados.some((c) => !c.identico)) throw new Error("Un fragmento conservado cambió durante la regeneración: se aborta sin unir.");
  if (informe.regenerados.length > 0) {
    o.progreso?.(0.9, "Uniendo fragmentos");
    try {
      const u = await (o.unir ?? unirDesdeManifiesto)(o.dir, m0);
      if (u) {
        m0.union = { archivo: u.salida, sha256: await sha256Archivo(join(o.dir, u.salida)), generadoEn: ahoraIso(), desactualizada: false };
        informe.union = u.informe;
      }
    } catch (e) { informe.avisos.push(`No se pudo volver a unir: ${(e as Error).message.slice(0, 300)}. Los fragmentos nuevos están guardados; la unión anterior queda marcada como desactualizada.`); if (m0.union) m0.union.desactualizada = true; }
    await guardarManifiestoFragmentos(o.dir, m0);
  }
  return informe;
}

/** Deshace los «regenerando» que dejó un proceso interrumpido (de ese trabajo, o todos si no se indica). */
export async function liberarRegeneraciones(dir: string, trabajoId?: string): Promise<number> {
  const m = await leerManifiestoFragmentos(dir);
  if (!m) return 0;
  let n = 0;
  for (const f of m.fragmentos) if (f.estado === "regenerando" && (!trabajoId || f.solicitud?.trabajoId === trabajoId)) { f.estado = "rechazado"; f.motivo = "Regeneración interrumpida: se conserva el fragmento anterior."; n++; }
  if (n) await guardarManifiestoFragmentos(dir, m);
  return n;
}

// ---------- unión desde el manifiesto ----------
export type OpcionesUnirManifiesto = Partial<Pick<OpcionesUnion, "ancho" | "alto" | "duracionTransicionSeg" | "metodoFpsBajo" | "audio" | "igualarColor" | "medirCosturas" | "exec" | "ffmpeg" | "ffprobe">>;
/** Une los fragmentos ACTUALES del manifiesto en `salida.mp4` (sustitución atómica) y deja `union.json` sin rutas. */
export function unirDesdeManifiestoCon(opc: OpcionesUnirManifiesto): UnirManifiesto {
  return async (dir, m) => {
    const nuevo = join(dir, "salida.nuevo.mp4");
    try {
      const r = await unirFragmentos({
        ...opc, fragmentos: m.fragmentos.map((f) => ({ id: f.id, path: join(dir, f.archivo), usefulFrames: f.usefulFrames, overlapFrames: f.overlapFrames, continuesScene: f.continuesScene, transicion: f.transicion })),
        salida: nuevo, tmpDir: join(dir, "tmp-union"), fps: m.fps,
      });
      await rename(nuevo, join(dir, "salida.mp4"));
      await writeFileAtomic(join(dir, "union.json"), JSON.stringify(r.informe, null, 1));
      return { informe: r.informe, salida: "salida.mp4" };
    } finally { await rm(nuevo, { force: true }).catch(() => undefined); }
  };
}
export const unirDesdeManifiesto: UnirManifiesto = unirDesdeManifiestoCon({});

// ---------- ayudas para la pantalla ----------
/** Pone en «bloqueado» (con el motivo) los fragmentos elegidos que no estén aprobados ni regenerándose. Conserva su solicitud. */
export async function bloquearFragmentos(dir: string, ids: string[], motivo: string): Promise<ManifiestoFragmentos> {
  const m = await leerManifiestoFragmentos(dir);
  if (!m) throw new Error("Este trabajo no tiene fragmentos que revisar.");
  for (const id of ids) { const f = buscar(m, id); if (f.estado !== "aprobado" && f.estado !== "regenerando") { f.estado = "bloqueado"; f.motivo = `Bloqueado: ${motivo}`.slice(0, 300); } }
  await guardarManifiestoFragmentos(dir, m);
  return m;
}
/** Anota el trabajo que regenerará estos fragmentos (para no encolarlos dos veces). */
export async function asignarTrabajo(dir: string, ids: string[], trabajoId: string): Promise<void> {
  const m = await leerManifiestoFragmentos(dir);
  if (!m) return;
  for (const id of ids) { const f = buscar(m, id); f.solicitud = { ...f.solicitud, trabajoId }; }
  await guardarManifiestoFragmentos(dir, m);
}
/** Valida un trabajo de la lista de selección para regenerar (nada se escribe): lanza el error en español si alguno no puede. */
export function validarSeleccionRegenerar(m: ManifiestoFragmentos, ids: string[]): void {
  if (ids.length === 0) throw new Error("Elige al menos un fragmento para regenerar.");
  for (const id of ids) {
    const f = buscar(m, id);
    if (f.estado === "aprobado") throw new Error(`El fragmento «${id}» está aprobado: no se regenera. Recházalo primero si quieres rehacerlo.`);
    if (f.estado === "regenerando") throw new Error(`El fragmento «${id}» ya se está regenerando.`);
  }
}
