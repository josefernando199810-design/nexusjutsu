// Ejecutor de etapas con manifiesto (Prioridad 4): recorre un plan de etapas (p. ej. las 16 de GENJUTSU) de verdad.
// Qué hace: por cada etapa decide con planResume (reanudar.ts) si REUTILIZA (su artefacto sigue íntegro: sha256 igual) o REPITE,
// llama al manejador registrado para esa etapa y guarda sus intermedios con sha256 en el manifiesto (manifiesto.ts, atómico).
// Estados por etapa: pendiente · en-curso · completada · fallida · bloqueada (con motivo) · cancelada. Una etapa sin manejador
// (necesita GPU/modelo y no hay motor) queda BLOQUEADA con su motivo y, por defecto, la canalización se detiene ahí: las demás
// quedan «pendiente» (nunca se simulan). Cancelación: la señal se pasa al manejador; la etapa interrumpida queda sin artefactos
// en el manifiesto y se repite al reanudar. Un error de un manejador NO se propaga: queda como etapa «fallida».
// `ctx.conservar` anota archivos parciales de una etapa (p. ej. fragmentos ya generados) en el manifiesto aunque falle: la reanudación del manejador los verifica por sha256.
// Escribe además `estado-etapas.json` (estado legible por etapa) tras cada cambio.
// Al integrarse: ejecutores/genjutsu-etapas.ts (`ejecutarEtapasGenjutsu`) y recursos/recuperacion.ts (`registrarPuntoProgreso`, vía
// lib/lab/app/servicios.ts). Reanudación: nucleo/trabajos.ts (`prepararCarpetaTrabajo`) conserva la carpeta si tiene un manifiesto
// válido de ESE trabajo y dueño (borrando solo lo que el manifiesto no respalda) y empieza limpia si no; aquí se decide por sha256.
// Sin verificar: motores reales con GPU; solo manejadores simulados y ffmpeg real.
import { mkdir, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  MANIFEST_SCHEMA_VERSION, hashFile, hashParams, idempotencyKey, newManifest, readManifest, resolveInsideReal, upsertEntry, writeFileAtomic,
  writeIntermediate, writeManifest, filePathFor, assertFileName,
  type Manifest, type ManifestEntry, type ManifestFile,
} from "./manifiesto.ts";
import { planResume, type PlanStage } from "./reanudar.ts";

export type EstadoEtapa = "pendiente" | "en-curso" | "completada" | "fallida" | "bloqueada" | "cancelada";
export type EtapaEjecutable = PlanStage & { numero?: number; titulo?: string; intermedios?: { nombre: string }[]; motor?: string };

/** Lanzar desde un manejador cuando la etapa no puede ejecutarse (falta motor, nodo o modelo): queda «bloqueada» con el motivo. */
export class EtapaBloqueada extends Error {
  readonly bloqueada = true;
  constructor(motivo: string) { super(motivo); this.name = "EtapaBloqueada"; }
}
const esBloqueada = (e: unknown): e is EtapaBloqueada => typeof e === "object" && e !== null && (e as { bloqueada?: unknown }).bloqueada === true;

export type ArchivoEtapa = { nombre: string; /** Sin `datos`, el archivo ya está escrito en `ctx.rutaSalida(nombre)`. */ datos?: string | Uint8Array };
export type ResultadoManejador = { archivos: ArchivoEtapa[]; promptId?: string };
export type ContextoEtapa = {
  etapa: EtapaEjecutable;
  /** Carpeta raíz del trabajo. */
  dir: string;
  senal: AbortSignal;
  /** Nº de intento de esta etapa (1 = primero). */
  intento: number;
  /** Ruta absoluta (segura, dentro del trabajo) donde escribir un archivo de ESTA etapa. */
  rutaSalida(nombre: string): Promise<string>;
  /** Archivos íntegros de una etapa de la que depende. */
  archivosDe(stageId: string): ManifestFile[];
  /** Ruta absoluta de un archivo de una etapa de la que depende. */
  rutaDe(stageId: string, nombre: string): Promise<string>;
  progreso(texto: string): void;
  /**
   * Recuperación a mitad de etapa: anota en el manifiesto (con sha256, atómico) los archivos de ESTA etapa ya hechos (p. ej. los
   * fragmentos terminados). Si la etapa falla, se bloquea o se cancela, quedan anotados (la carpeta del trabajo los conserva al
   * reanudar) y el manejador puede reutilizarlos tras comprobar su sha256. Cada llamada sustituye la lista anterior.
   */
  conservar(nombres: string[]): Promise<void>;
};
export type Manejador = (ctx: ContextoEtapa) => Promise<ResultadoManejador>;

export type InformeEtapa = {
  stageId: string; numero?: number; titulo?: string; estado: EstadoEtapa; motivo?: string;
  /** true si no se ejecutó porque su artefacto previo sigue íntegro. */
  reutilizada?: boolean;
  /** Si tenía un resultado previo que dejó de valer: por qué se repite («depende de X, que cambió»); `origen` = etapa raíz del cambio. Persiste en estado-etapas.json aunque la canalización se detenga antes. */
  invalidacion?: { motivo: string; origen?: string };
  archivos: ManifestFile[]; intentos: number;
};
export type ResultadoEtapas = {
  estado: "completada" | "bloqueada" | "fallida" | "cancelada";
  etapas: InformeEtapa[];
  /** Primera etapa que impidió seguir (bloqueada/fallida/cancelada). */
  detenidaEn?: string;
  motivo?: string;
};
export type OpcionesEtapas = {
  plan: EtapaEjecutable[];
  dir: string;
  jobId: string;
  ownerId: string;
  /** Manejador por stageId. Una etapa sin manejador queda bloqueada. */
  manejadores: Record<string, Manejador>;
  senal?: AbortSignal;
  engineVersion?: string;
  /** Por defecto false: la canalización se detiene en la primera etapa bloqueada/fallida. Con true se ejecutan las que no dependen de ella. */
  continuarIndependientes?: boolean;
  alCambiar?: (etapas: readonly InformeEtapa[]) => void;
  ahora?: () => Date;
};

export const ESTADO_ETAPAS_FILE = "estado-etapas.json";
export const PUNTO_PROGRESO_FILE = "punto-progreso.json";

export async function ejecutarEtapas(o: OpcionesEtapas): Promise<ResultadoEtapas> {
  const ahora = () => (o.ahora ?? (() => new Date()))().toISOString();
  const senal = o.senal ?? new AbortController().signal;
  const plan = o.plan;
  let manifest: Manifest = (await readManifest(o.dir)) ?? newManifest(o.jobId, o.ownerId);
  if (manifest.jobId !== o.jobId || manifest.ownerId !== o.ownerId) manifest = newManifest(o.jobId, o.ownerId); // de otro trabajo: no se reutiliza
  const reanudacion = await planResume(plan, manifest, (rel) => hashFile(o.dir, rel), { engineVersion: o.engineVersion });
  const decisiones = new Map(reanudacion.decisions.map((d) => [d.stageId, d]));
  const claves = new Map<string, string>();
  for (const s of plan) claves.set(s.stageId, decisiones.get(s.stageId)!.key);

  const informes: InformeEtapa[] = plan.map((s) => ({ stageId: s.stageId, numero: s.numero, titulo: s.titulo, estado: "pendiente", archivos: [], intentos: manifest.entries[s.stageId]?.attempts ?? 0 }));
  for (const inf of informes) {
    const d = decisiones.get(inf.stageId)!;
    if (d.action === "repeat" && manifest.entries[inf.stageId]) inf.invalidacion = { motivo: d.reason, ...(d.origin ? { origen: d.origin } : {}) };
  }
  const cacheHash = new Map<string, { bytes: number; mtimeMs: number; sha256: string }>();
  const informe = (id: string) => informes.find((i) => i.stageId === id)!;
  const publicar = async () => {
    o.alCambiar?.(informes);
    await writeFileAtomic(join(o.dir, ESTADO_ETAPAS_FILE), JSON.stringify({ trabajo: o.jobId, actualizado: ahora(), etapas: informes }, null, 1));
  };
  const guardar = async (e: ManifestEntry) => { manifest = upsertEntry(manifest, e); await writeManifest(o.dir, manifest); };
  await publicar();

  let detenida: { id: string; estado: EstadoEtapa; motivo: string } | null = null;
  const parar = (id: string, estado: EstadoEtapa, motivo: string) => { detenida ??= { id, estado, motivo }; };

  for (let index = 0; index < plan.length; index++) {
    const etapa = plan[index];
    const inf = informe(etapa.stageId);
    if (senal.aborted) { parar(etapa.stageId, "cancelada", "Cancelado por el usuario."); break; }
    if (detenida && !o.continuarIndependientes) { inf.motivo = `No se ejecutó: la canalización se detuvo en «${(detenida as { id: string }).id}».`; continue; }
    const previa = etapa.dependsOn.find((d) => informe(d).estado !== "completada");
    if (previa) {
      inf.estado = "bloqueada"; inf.motivo = `Depende de «${previa}», que no está completada (${informe(previa).estado}).`;
      parar(etapa.stageId, "bloqueada", inf.motivo);
      await publicar();
      continue;
    }
    const decision = decisiones.get(etapa.stageId)!;
    const entradaPrevia = manifest.entries[etapa.stageId];
    if (decision.action === "reuse" && entradaPrevia) {
      inf.estado = "completada"; inf.reutilizada = true; inf.archivos = entradaPrevia.files; inf.motivo = "Reutilizada: su resultado sigue íntegro (sha256 verificado).";
      await publicar();
      continue;
    }
    const manejador = o.manejadores[etapa.stageId];
    if (!manejador) {
      inf.estado = "bloqueada";
      inf.motivo = `No hay motor disponible para esta etapa${etapa.motor ? ` (necesita: ${etapa.motor})` : ""}; no se simula.`;
      parar(etapa.stageId, "bloqueada", inf.motivo);
      await publicar();
      continue;
    }

    const intento = (entradaPrevia?.attempts ?? 0) + 1;
    const base = {
      stageId: etapa.stageId, index, ownerId: o.ownerId, jobId: o.jobId, schemaVersion: MANIFEST_SCHEMA_VERSION, engineVersion: o.engineVersion ?? "sin-definir",
      paramsHash: hashParams(etapa.params), dependencies: etapa.dependsOn.map((d) => ({ stageId: d, key: claves.get(d) as string })), attempts: intento, createdAt: entradaPrevia?.createdAt ?? ahora(),
    };
    let parciales: ManifestFile[] = [];
    inf.estado = "en-curso"; inf.motivo = decision.action === "reuse" ? undefined : decision.reason; inf.intentos = intento; inf.archivos = [];
    await guardar({ ...base, files: [], status: "running", updatedAt: ahora() });
    await publicar();
    try {
      const ctx: ContextoEtapa = {
        etapa, dir: o.dir, senal, intento,
        rutaSalida: async (nombre) => { const ruta = await resolveInsideReal(o.dir, filePathFor(etapa.stageId, nombre)); await mkdir(dirname(ruta), { recursive: true }); return ruta; },
        archivosDe: (id) => (manifest.entries[id]?.files ?? []),
        rutaDe: (id, nombre) => resolveInsideReal(o.dir, filePathFor(id, nombre)),
        progreso: () => undefined,
        conservar: async (nombres) => {
          const lista: ManifestFile[] = [];
          for (const nombre of nombres) {
            const rel = filePathFor(etapa.stageId, assertFileName(nombre));
            const st = await stat(await resolveInsideReal(o.dir, rel)).catch(() => null);
            if (!st) continue;
            // Un archivo ya anotado con el mismo tamaño y fecha no se vuelve a leer (evita O(n²) con muchos fragmentos grandes).
            const c = cacheHash.get(rel);
            if (c && c.bytes === st.size && c.mtimeMs === st.mtimeMs) { lista.push({ path: rel, sha256: c.sha256, bytes: st.size }); continue; }
            const sha = await hashFile(o.dir, rel);
            if (!sha) continue;
            cacheHash.set(rel, { bytes: st.size, mtimeMs: st.mtimeMs, sha256: sha });
            lista.push({ path: rel, sha256: sha, bytes: st.size });
          }
          parciales = lista;
          await guardar({ ...base, files: parciales, status: "running", updatedAt: ahora() });
        },
      };
      const r = await manejador(ctx);
      if (senal.aborted) throw new Error("cancelada");
      const archivos: ManifestFile[] = [];
      for (const a of r.archivos) {
        assertFileName(a.nombre);
        if (a.datos !== undefined) { archivos.push(await writeIntermediate(o.dir, etapa.stageId, a.nombre, a.datos)); continue; }
        const rel = filePathFor(etapa.stageId, a.nombre);
        const sha = await hashFile(o.dir, rel);
        const st = await stat(await resolveInsideReal(o.dir, rel)).catch(() => null);
        if (!sha || !st) throw new Error(`El manejador no produjo el archivo «${a.nombre}».`);
        archivos.push({ path: rel, sha256: sha, bytes: st.size });
      }
      const declarados = (etapa.intermedios ?? []).map((i) => i.nombre);
      const faltan = declarados.filter((n) => !archivos.some((f) => f.path === filePathFor(etapa.stageId, n)));
      if (faltan.length > 0) throw new Error(`Faltan intermedios de la etapa: ${faltan.join(", ")}.`);
      if (archivos.length === 0 && !etapa.noFiles) throw new Error("La etapa terminó sin producir ningún archivo.");
      await guardar({ ...base, files: archivos, status: "done", ...(r.promptId ? { promptId: r.promptId } : {}), updatedAt: ahora() });
      inf.estado = "completada"; inf.archivos = archivos; inf.motivo = undefined;
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e);
      if (senal.aborted) {
        await guardar({ ...base, files: parciales, status: "failed", error: "cancelada", updatedAt: ahora() });
        inf.estado = "cancelada"; inf.motivo = "Cancelada por el usuario; se repetirá al reanudar.";
        parar(etapa.stageId, "cancelada", inf.motivo);
      } else if (esBloqueada(e)) {
        await guardar({ ...base, files: parciales, status: "failed", error: `bloqueada: ${mensaje}`.slice(0, 500), updatedAt: ahora() });
        inf.estado = "bloqueada"; inf.motivo = mensaje;
        parar(etapa.stageId, "bloqueada", mensaje);
      } else {
        await guardar({ ...base, files: parciales, status: "failed", error: mensaje.slice(0, 500), updatedAt: ahora() });
        inf.estado = "fallida"; inf.motivo = mensaje;
        parar(etapa.stageId, "fallida", mensaje);
      }
    }
    await publicar();
    if (inf.estado === "cancelada") break;
  }
  await publicar();
  const d = detenida as { id: string; estado: EstadoEtapa; motivo: string } | null;
  if (!d) return { estado: "completada", etapas: informes };
  const estado: ResultadoEtapas["estado"] = d.estado === "cancelada" ? "cancelada" : d.estado === "fallida" ? "fallida" : "bloqueada";
  return { estado, etapas: informes, detenidaEn: d.id, motivo: d.motivo };
}

/**
 * Gancho `recuperacion.guardarProgreso` (recursos/recuperacion.ts): deja el punto de progreso del trabajo junto al manifiesto.
 * Crea el manifiesto vacío si aún no existe (sin tocar uno existente). Lo hecho por etapa ya está en el manifiesto (cada etapa
 * escribe «running»/«done» al empezar y al terminar), así que reanudar no repite etapas completadas con artefacto íntegro.
 */
export async function registrarPuntoProgreso(dir: string, jobId: string, ownerId: string, punto: { trabajoId: string; etapa: string; detalle?: Record<string, unknown> }, ahora: () => Date = () => new Date()): Promise<void> {
  let hayManifiesto = true; // uno dañado tampoco se sobrescribe: se conserva para diagnóstico
  try { hayManifiesto = (await readManifest(dir)) !== undefined; } catch { hayManifiesto = true; }
  if (!hayManifiesto) await writeManifest(dir, newManifest(jobId, ownerId));
  await writeFileAtomic(join(dir, PUNTO_PROGRESO_FILE), JSON.stringify({ ...punto, guardadoEn: ahora().toISOString() }, null, 1));
}
