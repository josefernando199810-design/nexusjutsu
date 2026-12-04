// CONSOLIDACIÓN en D: (u otra unidad destino configurable). Plan y ejecución local con confirmación:
//  - espacio disponible (con reserva) antes de cada copia; lo que no cabe SE QUEDA en su sitio;
//  - integridad: SHA-256 del original antes y de la copia después (si no coinciden, se descarta la copia temporal y no se toca nada);
//  - lo que ya está en la unidad destino no se mueve; solo se consolida lo de OTRAS unidades;
//  - tras copiar y verificar, el original SE QUEDA en su sitio (defecto) y se lista en el informe como «original conservado». Apartarlo
//    (rename a NO_UTIL_NEXUSJUTSU\01_Duplicados de SU unidad, sin borrar) exige la opción explícita `apartarOriginales` + confirmación
//    aparte; aun así NUNCA se aparta un LoRA ni un modelo con referencias activas (workflows/presets/motores) salvo que extra_model_paths
//    ya apunte al destino. Manifiesto + scripts de restauración (el original vuelve; la copia de D: se deja y se avisa);
//  - idempotente: un destino ya existente con el mismo SHA-256 cuenta como ya consolidado; el movimiento se registra «moviendo» ANTES del rename;
//  - se informan los workflows afectados y si siguen resolviendo sus modelos tras el cambio (por nombre de archivo).
// Esta es la ÚNICA operación que copia entre unidades (el usuario la pidió expresamente); nunca borra modelos.
import { randomUUID } from "node:crypto";
import { copyFile, rm, statfs } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, extname, join, posix, win32 } from "node:path";
import { estaDentroDe } from "../importador/rutas.ts";
import type { CacheHash } from "./cache-hash.ts";
import type { ClasificacionModelo } from "./clasificacion.ts";
import { claveUnidad, raizUnidadDe } from "./configuracion.ts";
import type { VistaDependencias } from "./dependencias.ts";
import { guardarManifiesto, ioMoverReal, comandoPowerShell, type IoMover, type Manifiesto, type Movimiento } from "./manifiesto.ts";
import { carpetaNoUtil } from "./no-util.ts";
import { SCRIPT_NODE, SCRIPT_POWERSHELL, sha256Ruta } from "./restaurar.ts";
import { tipoComfyDe } from "../modelos/compartir-motores.ts";
import { mkdir, writeFile } from "node:fs/promises";
import type { Elemento, ReferenciaWorkflow, UbicacionAuditoria } from "./tipos.ts";

export type DestinoConsolidacion = { ruta: string; raizUnidad?: string };
export type ItemConsolidacion = {
  id: string; origen: string; destino: string; tamano: number; categoria: string; unidadOrigen: string; dependencias: string[]; ubicacionId: string;
  esLora: boolean;
  /** ¿Se podría apartar el original con la opción explícita? (nunca LoRA ni con referencias activas, salvo que el yaml ya apunte al destino). */
  apartable: boolean; motivoConservado: string | null;
};
export type PlanConsolidacion = {
  destino: DestinoConsolidacion;
  espacio: { libreBytes: number | null; reservaBytes: number; necesarioBytes: number; suficienteParaTodo: boolean };
  mover: ItemConsolidacion[];
  seQuedan: { id: string; ruta: string; motivo: string }[];
  yaEnDestino: string[];
  workflowsAfectados: { ruta: string; modelos: string[] }[];
  avisos: string[];
};
export type EntradaConsolidacion = {
  elementos: readonly Elemento[]; clasificaciones: readonly ClasificacionModelo[]; ubicaciones: readonly UbicacionAuditoria[]; desconectadas: ReadonlySet<string>;
  dependencias: ReadonlyMap<string, VistaDependencias>; workflows: readonly ReferenciaWorkflow[]; destino: DestinoConsolidacion;
  reservaBytes?: number; espacioLibre?: (ruta: string) => Promise<number | null>; plataforma?: NodeJS.Platform;
  /** nombre de archivo (minúsculas) → quién lo usa (motores, presets, workflows). */
  referencias?: ReadonlyMap<string, string[]>;
  /** ¿El extra_model_paths.yaml ya apunta al destino? Entonces los modelos referenciados siguen resolviendo tras apartar el original. */
  destinoEnRutas?: boolean;
};

/** Bytes libres del volumen que contiene `ruta` (sube hasta una carpeta existente); null si no se puede saber. */
export async function espacioLibreReal(ruta: string): Promise<number | null> {
  let r = ruta;
  for (let i = 0; i < 40; i++) {
    try { const f = await statfs(r); return Number(f.bavail) * Number(f.bsize); } catch { const p = dirname(r); if (p === r) return null; r = p; }
  }
  return null;
}

const ORDEN: Record<string, number> = { Principal: 0, "Calidad superior": 1, Complementario: 2, "Pendiente de evaluación": 3 };
const CONSOLIDABLES = new Set(Object.keys(ORDEN));

export async function planificarConsolidacion(c: EntradaConsolidacion): Promise<PlanConsolidacion> {
  const plataforma = c.plataforma ?? process.platform;
  const unidadDestino = claveUnidad(c.destino.raizUnidad ?? raizUnidadDe({ id: "d", ruta: c.destino.ruta, etiqueta: "d", prioridad: 0 }, plataforma), plataforma);
  const ubic = new Map(c.ubicaciones.map((u) => [u.id, u]));
  const clas = new Map(c.clasificaciones.map((k) => [k.id, k]));
  const porId = new Map(c.elementos.map((e) => [e.id, e]));
  const libre = await (c.espacioLibre ?? espacioLibreReal)(c.destino.ruta);
  const reserva = c.reservaBytes ?? Math.max(10 * 1024 ** 3, 0);
  const plan: PlanConsolidacion = { destino: c.destino, espacio: { libreBytes: libre, reservaBytes: reserva, necesarioBytes: 0, suficienteParaTodo: true }, mover: [], seQuedan: [], yaEnDestino: [], workflowsAfectados: [], avisos: [] };
  if (libre === null) plan.avisos.push("No se pudo medir el espacio libre del destino: no se consolida nada (se queda todo en su sitio).");
  const candidatos: Elemento[] = [];
  for (const e of c.elementos) {
    const u = ubic.get(e.ubicacionId); const k = clas.get(e.id);
    if (!u || !k) continue;
    if (claveUnidad(raizUnidadDe(u, plataforma), plataforma) === unidadDestino) { plan.yaEnDestino.push(e.ruta); continue; }
    if (e.integridad !== "completo") continue;
    const esLora = e.clase === "lora";
    if (!esLora && !CONSOLIDABLES.has(k.categoria) && !k.protegido) { continue; }
    if (u.soloLectura) { plan.seQuedan.push({ id: e.id, ruta: e.ruta, motivo: "La ubicación es de solo lectura: no se aparta el original." }); continue; }
    if (c.desconectadas.has(u.id)) continue;
    candidatos.push(e);
  }
  candidatos.sort((a, b) => ((clas.get(a.id)!.protegido ? -1 : 0) - (clas.get(b.id)!.protegido ? -1 : 0)) || ((ORDEN[clas.get(a.id)!.categoria] ?? 9) - (ORDEN[clas.get(b.id)!.categoria] ?? 9)) || a.tamano - b.tamano);
  let acumulado = 0; const nombres = new Set<string>();
  const m = plataforma === "win32" ? (...p: string[]) => p.join("\\") : join;
  for (const e of candidatos) {
    if (libre === null) { plan.seQuedan.push({ id: e.id, ruta: e.ruta, motivo: "Espacio del destino desconocido." }); continue; }
    if (acumulado + e.tamano > libre - reserva) { plan.seQuedan.push({ id: e.id, ruta: e.ruta, motivo: `No cabe en el destino (libre ${libre} B, reserva ${reserva} B, ya planificado ${acumulado} B): se queda en su sitio.` }); plan.espacio.suficienteParaTodo = false; continue; }
    const carpeta = tipoComfyDe({ clase: e.clase, familiaId: e.familia }) ?? "otros";
    let nombre = e.nombre;
    if (nombres.has(`${carpeta}/${nombre}`.toLowerCase())) nombre = `${basename(nombre, extname(nombre))}.${randomUUID().slice(0, 6)}${extname(nombre)}`;
    nombres.add(`${carpeta}/${nombre}`.toLowerCase());
    acumulado += e.tamano;
    const u = ubic.get(e.ubicacionId)!;
    const usos = [...(c.referencias?.get(e.nombre.toLowerCase()) ?? []), ...c.workflows.filter((w) => w.modelos.some((x) => basename(x.replace(/\\/g, "/")).toLowerCase() === e.nombre.toLowerCase())).map((w) => `workflow:${basename(w.ruta)}`)];
    const motivoConservado = e.clase === "lora" ? "LoRA: nunca se aparta el original." : usos.length && !c.destinoEnRutas ? `Referencias activas (${usos.join(", ")}) y extra_model_paths aún no apunta al destino.` : null;
    plan.mover.push({ esLora: e.clase === "lora", apartable: motivoConservado === null, motivoConservado, id: e.id, origen: e.ruta, destino: m(c.destino.ruta, carpeta, nombre), tamano: e.tamano, categoria: clas.get(e.id)!.categoria, unidadOrigen: raizUnidadDe(u, plataforma), ubicacionId: u.id,
      dependencias: (c.dependencias.get(e.id)?.requiere ?? []).map((d) => porId.get(d.id)?.ruta ?? d.id) });
  }
  plan.espacio.necesarioBytes = acumulado;
  const nom = new Set(plan.mover.map((x) => basename(x.origen).toLowerCase()));
  for (const w of c.workflows) { const afect = w.modelos.filter((x) => nom.has(basename(x.replace(/\\/g, "/")).toLowerCase())); if (afect.length) plan.workflowsAfectados.push({ ruta: w.ruta, modelos: afect }); }
  if (plan.seQuedan.some((x) => /No cabe/.test(x.motivo))) plan.avisos.push("Hay modelos que no caben en el destino: se quedan donde están (funcionan mediante extra_model_paths).");
  return plan;
}

export type ResultadoConsolidacion = {
  manifiesto: string; movidos: number; seQuedan: { id: string; motivo: string }[]; fallos: { id: string; motivo: string }[]; cambios: { de: string; a: string; sha256: string }[];
  /** Destino ya existente con el mismo SHA-256: no se copió de nuevo (idempotente). */
  yaConsolidados: number;
  /** Originales apartados a NO_UTIL (solo con `apartarOriginales`). */
  apartados: number;
  /** Originales que se quedan en su sitio, con el motivo/instrucción. */
  conservados: { id: string; origen: string; motivo: string }[];
};
export const COMANDO_APARTAR = "consolidar --aplicar --apartar-originales";
export type IoConsolidar = IoMover & { copiar(de: string, a: string): Promise<void>; quitarTemporal(ruta: string): Promise<void>; sha256(ruta: string): Promise<string>; espacioLibre(ruta: string): Promise<number | null> };
export const ioConsolidarReal: IoConsolidar = { ...ioMoverReal, copiar: (a, b) => copyFile(a, b, constants.COPYFILE_EXCL), quitarTemporal: (r) => rm(r, { force: true }), sha256: sha256Ruta, espacioLibre: espacioLibreReal };

export async function aplicarConsolidacion(plan: PlanConsolidacion, o: { salida: string; confirmado: boolean; cache: CacheHash; io?: IoConsolidar; plataforma?: NodeJS.Platform; ahora?: () => Date; id?: string; apartarOriginales?: boolean; confirmadoApartar?: boolean }): Promise<ResultadoConsolidacion> {
  if (o.confirmado !== true) throw new Error("Falta la confirmación explícita: no se copia ni se mueve nada.");
  if (o.apartarOriginales && o.confirmadoApartar !== true) throw new Error("Apartar originales exige una confirmación explícita aparte: no se hace nada.");
  const io = o.io ?? ioConsolidarReal; const plataforma = o.plataforma ?? process.platform;
  const ahora = (o.ahora ?? (() => new Date()))();
  const id = o.id ?? `${ahora.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-cons-${randomUUID().slice(0, 4)}`;
  const carpeta = join(o.salida, "no-util"); await mkdir(carpeta, { recursive: true });
  const rutaM = join(carpeta, `${id}.manifiesto.json`);
  const scripts = { powershell: join(carpeta, `${id}.restaurar.ps1`), node: join(carpeta, `${id}.restaurar.mjs`) };
  await writeFile(scripts.node, SCRIPT_NODE); await writeFile(scripts.powershell, SCRIPT_POWERSHELL);
  const m: Manifiesto = { version: 1, id, tipo: "consolidacion", creado: ahora.toISOString(), aplicado: null, movimientos: [], observaciones: [`Consolidado en ${plan.destino.ruta}`], scripts };
  await guardarManifiesto(rutaM, m);
  const res: ResultadoConsolidacion = { manifiesto: rutaM, movidos: 0, seQuedan: [], fallos: [], cambios: [], yaConsolidados: 0, apartados: 0, conservados: [] };
  m.copias = [];
  const P = plataforma === "win32" ? win32 : posix;
  for (const it of plan.mover) {
    const tmp = `${it.destino}.nexus-tmp`;
    let copiaCreada = false; let mov: Movimiento | null = null;
    try {
      const st = await io.stat(it.origen);
      if (!st || st.size !== it.tamano) throw new Error("El original cambió o ya no está.");
      const antes = await o.cache.sha256(it.origen, st.size, st.mtimeMs);
      if (await io.existe(it.destino)) {
        // Idempotencia: un corte tras la copia no debe dejar el caso atascado. Mismo SHA-256 = ya consolidado; distinto = no se pisa.
        const ya = await io.sha256(it.destino);
        if (ya !== antes) throw new Error("Ya existe en el destino un archivo DISTINTO con ese nombre (SHA-256 diferente): no se sobrescribe.");
        res.yaConsolidados++;
      } else {
        const libre = await io.espacioLibre(plan.destino.ruta);
        if (libre === null || libre - plan.espacio.reservaBytes < it.tamano) { res.seQuedan.push({ id: it.id, motivo: "Sin espacio suficiente en el momento de copiar: se queda en su sitio." }); continue; }
        await io.mkdirp(dirname(it.destino));
        if (await io.existe(tmp)) await io.quitarTemporal(tmp); // temporal propio de un corte anterior
        await io.copiar(it.origen, tmp); copiaCreada = true;
        const despues = await io.sha256(tmp);
        if (despues !== antes) throw new Error(`Integridad: SHA-256 de la copia distinto (${despues.slice(0, 12)}… ≠ ${antes.slice(0, 12)}…). No se toca el original.`);
        await io.rename(tmp, it.destino); copiaCreada = false; // sin sobrescribir
        res.movidos++;
      }
      res.cambios.push({ de: it.origen, a: it.destino, sha256: antes });
      // ¿Se aparta el original? Solo con la opción explícita y si es apartable (nunca LoRA ni con referencias activas).
      let motivoConserva: string | null = null;
      if (!o.apartarOriginales) motivoConserva = `original conservado; puede apartarse con «${COMANDO_APARTAR}»`;
      else if (!it.apartable) motivoConserva = `original conservado: ${it.motivoConservado ?? "no apartable"}`;
      else if (!estaDentroDe(it.unidadOrigen, it.origen, plataforma)) motivoConserva = "original conservado: no está dentro de la raíz de su unidad.";
      if (motivoConserva) { res.conservados.push({ id: it.id, origen: it.origen, motivo: motivoConserva }); m.copias.push({ de: it.origen, a: it.destino, sha256: antes, originalConservado: true, motivo: motivoConserva }); await guardarManifiesto(rutaM, m); continue; }
      const nueva = P.join(carpetaNoUtil(it.unidadOrigen, plataforma), "01_Duplicados", P.relative(it.unidadOrigen, it.origen));
      mov = {
        id: it.id.slice(0, 8) + "-" + randomUUID().slice(0, 4), tipo: "consolidacion", categoria: it.categoria, carpeta: "01_Duplicados", ubicacionId: it.ubicacionId, raizUnidad: it.unidadOrigen, rutaOriginal: it.origen, rutaNueva: nueva, tamano: it.tamano, mtimeMs: st.mtimeMs,
        sha256: antes, motivo: `Consolidado en ${plan.destino.ruta} (copia verificada por SHA-256); original apartado por petición explícita.`, dependencias: { requiere: it.dependencias, requeridoPor: [] }, copiaEn: it.destino, estado: "moviendo", error: null,
        comandoRestaurar: { powershell: comandoPowerShell(nueva, it.origen), node: "" },
      };
      mov.comandoRestaurar.node = `node ${basename(scripts.node)} ${basename(rutaM)} --id ${mov.id}`;
      m.movimientos.push(mov); m.copias.push({ de: it.origen, a: it.destino, sha256: antes, originalConservado: false, motivo: null });
      await guardarManifiesto(rutaM, m); // ANTES del rename: un corte deja «moviendo», reconciliable con el disco
      await io.mkdirp(dirname(nueva));
      if (await io.existe(nueva)) throw new Error("El destino en NO_UTIL ya existe.");
      await io.rename(it.origen, nueva); // misma unidad que el original: nunca copia; no pisa
      mov.estado = "movido"; await guardarManifiesto(rutaM, m);
      res.apartados++;
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      if (copiaCreada) await io.quitarTemporal(tmp).catch(() => undefined); // solo nuestra copia temporal sin verificar; jamás un modelo
      if (mov && mov.estado === "moviendo") { mov.estado = "fallo"; mov.error = err.message; await guardarManifiesto(rutaM, m).catch(() => undefined); }
      res.fallos.push({ id: it.id, motivo: err.code === "EXDEV" ? "Cambio de unidad (EXDEV) al apartar el original." : err.message });
    }
  }
  m.aplicado = (o.ahora ?? (() => new Date()))().toISOString();
  await guardarManifiesto(rutaM, m);
  return res;
}

/** ¿Siguen resolviendo sus modelos los workflows afectados? Compara por nombre de archivo contra el inventario nuevo (solo conectados y completos). */
export function revalidarWorkflows(workflows: readonly ReferenciaWorkflow[], elementos: readonly Elemento[]): { ruta: string; resueltos: string[]; rotos: string[] }[] {
  const nombres = new Set(elementos.filter((e) => e.integridad === "completo").map((e) => e.nombre.toLowerCase()));
  return workflows.map((w) => {
    const nm = w.modelos.map((x) => basename(x.replace(/\\/g, "/")));
    return { ruta: w.ruta, resueltos: nm.filter((n) => nombres.has(n.toLowerCase())), rotos: nm.filter((n) => !nombres.has(n.toLowerCase())) };
  });
}
