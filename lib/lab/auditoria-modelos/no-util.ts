// NO_UTIL_NEXUSJUTSU: apartado SEGURO de lo prescindible. Crea `<unidad>\NO_UTIL_NEXUSJUTSU\{01_Duplicados,02_Redundantes,03_Incompatibles,
// 04_Sin_utilidad,05_Incompletos}` en la MISMA unidad del archivo: mover = rename en ese volumen; NUNCA se copia entre unidades y NUNCA se
// borra (un EXDEV es un fallo, no una copia). La carpeta queda excluida del escaneo de modelos (lib/lab/modelos/inventario.ts y
// lib/lab/importador/escanear.ts). Antes de mover se comprueba que nada activo lo usa. Nunca mueve LoRA de imagen ni sus bases ni nada
// de una ubicación de solo lectura o desconectada. Cada movimiento queda en un manifiesto (ruta original, nueva, tamaño, SHA-256,
// motivo, dependencias, comando de restauración) con scripts de restauración (PowerShell y Node). Plan primero; ejecución solo con
// confirmación explícita.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { CacheHash } from "./cache-hash.ts";
import type { ClasificacionModelo } from "./clasificacion.ts";
import { claveUnidad, raizUnidadDe } from "./configuracion.ts";
import type { VistaDependencias } from "./dependencias.ts";
import { mkdir, writeFile } from "node:fs/promises";
import { comandoPowerShell, guardarManifiesto, ioMoverReal, type IoMover, type Manifiesto, type Movimiento } from "./manifiesto.ts";
import { SCRIPT_NODE, SCRIPT_POWERSHELL } from "./restaurar.ts";
import { CARPETA_POR_CATEGORIA, CARPETAS_NO_UTIL, NOMBRE_NO_UTIL, type Elemento, type UbicacionAuditoria } from "./tipos.ts";
import { estaDentroDe } from "../importador/rutas.ts";

export type ContextoNoUtil = {
  elementos: readonly Elemento[];
  clasificaciones: readonly ClasificacionModelo[];
  ubicaciones: readonly UbicacionAuditoria[];
  desconectadas: ReadonlySet<string>;
  dependencias: ReadonlyMap<string, VistaDependencias>;
  protegidos: ReadonlyMap<string, string>;
  /** nombre de archivo (minúsculas) → quién lo usa (motores, presets, workflows). */
  referencias: ReadonlyMap<string, string[]>;
  plataforma?: NodeJS.Platform;
  /** Reloj inyectable (ms). */
  ahora?: () => number;
  /** Un «Incompleto» modificado hace menos de estos minutos puede ser una descarga en curso: no se mueve (defecto 30). */
  minutosDescargaReciente?: number;
  /** Comprobación síncrona de existencia (acompañante `.aria2`); inyectable para pruebas. */
  existeSync?: (ruta: string) => boolean;
};
export type PlanNoUtil = {
  movimientos: Movimiento[];
  bloqueados: { id: string; ruta: string; categoria: string; motivos: string[] }[];
  carpetas: { raizUnidad: string; carpeta: string }[];
  bytes: number;
};
const MOVIBLES = new Set(["Duplicado", "Redundante", "Incompatible", "Sin utilidad", "Incompleto"]);
export const MINUTOS_DESCARGA_RECIENTE = 30;
/** Extensiones y temporales típicos de una descarga a medias: jamás se mueven. */
export const RE_TEMPORAL_DESCARGA = /\.(part|tmp|crdownload|download|aria2|nexus-tmp)$/i;
export const MOTIVO_DESCARGA = "posible descarga en curso: no se mueve";

export const carpetaNoUtil = (raizUnidad: string, plataforma: NodeJS.Platform = process.platform): string => (plataforma === "win32" ? `${raizUnidad.replace(/[\\/]+$/, "")}\\${NOMBRE_NO_UTIL}` : join(raizUnidad, NOMBRE_NO_UTIL));
const unir = (plataforma: NodeJS.Platform, ...p: string[]): string => (plataforma === "win32" ? p.join("\\").replace(/\\{2,}/g, "\\") : join(...p));

export function planificarNoUtil(c: ContextoNoUtil): PlanNoUtil {
  const plataforma = c.plataforma ?? process.platform;
  const ahora = c.ahora ?? Date.now, ventanaMs = (c.minutosDescargaReciente ?? MINUTOS_DESCARGA_RECIENTE) * 60_000, existeSync = c.existeSync ?? existsSync;
  const ubic = new Map(c.ubicaciones.map((u) => [u.id, u]));
  const porId = new Map(c.elementos.map((e) => [e.id, e]));
  const candidatas = c.clasificaciones.filter((x) => MOVIBLES.has(x.categoria));
  const enMovimiento = new Set<string>();
  const bloqueos = new Map<string, string[]>();
  const bloquear = (id: string, m: string): void => { bloqueos.set(id, [...(bloqueos.get(id) ?? []), m]); };
  const clasPor = new Map(c.clasificaciones.map((x) => [x.id, x]));

  // 1) Bloqueos absolutos.
  for (const k of candidatas) {
    const e = porId.get(k.id)!; const u = ubic.get(e.ubicacionId);
    if (k.protegido) bloquear(k.id, `Protegido: ${k.protegido}`);
    if (c.protegidos.has(k.id)) bloquear(k.id, `Protegido: ${c.protegidos.get(k.id)}`);
    if (e.clase === "lora") bloquear(k.id, "Los LoRA nunca se mueven.");
    if (RE_TEMPORAL_DESCARGA.test(e.ruta) || existeSync(`${e.ruta}.aria2`)) bloquear(k.id, `${MOTIVO_DESCARGA} (archivo temporal de descarga o acompañante .aria2).`);
    else if (k.categoria === "Incompleto" && ahora() - e.mtimeMs < ventanaMs) bloquear(k.id, `${MOTIVO_DESCARGA} (modificado hace menos de ${ventanaMs / 60_000} min).`);
    if (!u) bloquear(k.id, "Ubicación desconocida.");
    else {
      if (u.soloLectura) bloquear(k.id, "La ubicación es de solo lectura.");
      if (c.desconectadas.has(u.id)) bloquear(k.id, "La ubicación está desconectada.");
      if (!estaDentroDe(raizUnidadDe(u, plataforma), e.ruta, plataforma)) bloquear(k.id, "El archivo no está dentro de la raíz de su unidad.");
    }
    if (k.categoria === "Duplicado") {
      const keeper = k.duplicadoDe ? clasPor.get(k.duplicadoDe) : undefined;
      if (!keeper || keeper.categoria === "Incompleto") bloquear(k.id, "No hay una copia completa que se quede: no se aparta el duplicado.");
    }
    if (!bloqueos.has(k.id)) enMovimiento.add(k.id);
  }
  // 2) Bloqueos por dependencia y uso activo (hasta punto fijo: un movimiento bloqueado puede bloquear a otro).
  let cambio = true;
  while (cambio) {
    cambio = false;
    for (const id of [...enMovimiento]) {
      const e = porId.get(id)!; const k = clasPor.get(id)!;
      const motivos: string[] = [];
      const queda = (x: Elemento): boolean => x.id !== id && !enMovimiento.has(x.id) && x.integridad === "completo" && !c.desconectadas.has(x.ubicacionId);
      const copias = c.elementos.filter((x) => x.nombre.toLowerCase() === e.nombre.toLowerCase() && queda(x));
      const usos = c.referencias.get(e.nombre.toLowerCase()) ?? [];
      if (usos.length && !copias.length) motivos.push(`En uso activo por ${usos.join(", ")} y no queda otra copia con el mismo nombre.`);
      if (k.categoria !== "Duplicado") {
        for (const cons of c.dependencias.get(id)?.requeridoPor ?? []) {
          const x = porId.get(cons);
          if (x && !enMovimiento.has(cons) && x.integridad === "completo") { motivos.push(`Lo necesita «${x.nombre}» (dependencia activa).`); break; }
        }
      } else if (k.duplicadoDe && enMovimiento.has(k.duplicadoDe)) motivos.push("La copia que se quedaba también se aparta: se conserva esta.");
      if (motivos.length) { enMovimiento.delete(id); bloqueos.set(id, [...(bloqueos.get(id) ?? []), ...motivos]); cambio = true; }
    }
  }
  const movimientos: Movimiento[] = []; const usados = new Set<string>();
  for (const id of enMovimiento) {
    const e = porId.get(id)!; const k = clasPor.get(id)!; const u = ubic.get(e.ubicacionId)!;
    const raiz = raizUnidadDe(u, plataforma);
    const carpeta = CARPETA_POR_CATEGORIA[k.categoria as keyof typeof CARPETA_POR_CATEGORIA]!;
    const rel = relative(raiz, e.ruta).replace(/\//g, plataforma === "win32" ? "\\" : "/");
    let nueva = unir(plataforma, carpetaNoUtil(raiz, plataforma), carpeta, rel);
    if (usados.has(nueva.toLowerCase())) nueva = `${nueva}.${e.id.length}-${randomUUID().slice(0, 6)}`;
    usados.add(nueva.toLowerCase());
    const dep = c.dependencias.get(id);
    movimientos.push({
      id: randomUUID().slice(0, 8), tipo: "no-util", categoria: k.categoria, carpeta, ubicacionId: u.id, raizUnidad: raiz, rutaOriginal: e.ruta, rutaNueva: nueva, tamano: e.tamano, mtimeMs: e.mtimeMs, sha256: e.sha256,
      motivo: k.razones.join(" "), dependencias: { requiere: (dep?.requiere ?? []).map((d) => porId.get(d.id)?.ruta ?? d.id), requeridoPor: (dep?.requeridoPor ?? []).map((d) => porId.get(d)?.ruta ?? d) },
      copiaEn: null, estado: "pendiente", error: null, comandoRestaurar: { powershell: comandoPowerShell(nueva, e.ruta), node: `node restaurar.mjs <manifiesto> --id <id>` },
    });
    // Id estable ligado al origen (para citarlo en scripts): se usa el id del movimiento.
  }
  movimientos.sort((a, b) => a.rutaOriginal.localeCompare(b.rutaOriginal));
  for (const m of movimientos) m.comandoRestaurar.node = `node restaurar.mjs <manifiesto> --id ${m.id}`;
  const carpetas: PlanNoUtil["carpetas"] = [];
  for (const raiz of new Set(movimientos.map((m) => m.raizUnidad))) for (const f of CARPETAS_NO_UTIL) carpetas.push({ raizUnidad: raiz, carpeta: unir(plataforma, carpetaNoUtil(raiz, plataforma), f) });
  return {
    movimientos, carpetas, bytes: movimientos.reduce((a, m) => a + m.tamano, 0),
    bloqueados: [...bloqueos].filter(([id]) => !enMovimiento.has(id)).map(([id, motivos]) => ({ id, ruta: porId.get(id)!.ruta, categoria: clasPor.get(id)!.categoria, motivos })),
  };
}

export type ResultadoNoUtil = { manifiesto: string; scripts: { powershell: string; node: string }; movidos: number; fallos: { id: string; ruta: string; motivo: string }[] };

/** Ejecuta el plan. Exige `confirmado === true`. Cada movimiento: verifica que el archivo no cambió, calcula su SHA-256 (caché), y hace rename. */
export async function aplicarNoUtil(plan: PlanNoUtil, o: { salida: string; confirmado: boolean; cache: CacheHash; io?: IoMover; plataforma?: NodeJS.Platform; ahora?: () => Date; id?: string; minutosDescargaReciente?: number }): Promise<ResultadoNoUtil> {
  if (o.confirmado !== true) throw new Error("Falta la confirmación explícita: no se mueve nada.");
  const io = o.io ?? ioMoverReal; const plataforma = o.plataforma ?? process.platform;
  const ahora = (o.ahora ?? (() => new Date()))();
  const id = o.id ?? `${ahora.toISOString().replace(/[-:.TZ]/g, "").slice(0, 14)}-${randomUUID().slice(0, 4)}`;
  const carpeta = join(o.salida, "no-util");
  const rutaM = join(carpeta, `${id}.manifiesto.json`);
  const scripts = { powershell: join(carpeta, `${id}.restaurar.ps1`), node: join(carpeta, `${id}.restaurar.mjs`) };
  const m: Manifiesto = { version: 1, id, tipo: "no-util", creado: ahora.toISOString(), aplicado: null, movimientos: plan.movimientos.map((x) => ({ ...x, comandoRestaurar: { powershell: x.comandoRestaurar.powershell, node: `node ${basename(scripts.node)} ${basename(rutaM)} --id ${x.id}` } })), observaciones: [], scripts };
  await mkdir(carpeta, { recursive: true });
  await writeFile(scripts.node, SCRIPT_NODE); await writeFile(scripts.powershell, SCRIPT_POWERSHELL);
  await guardarManifiesto(rutaM, m); // antes de mover nada
  for (const c of plan.carpetas) await io.mkdirp(c.carpeta);
  const fallos: ResultadoNoUtil["fallos"] = [];
  for (const x of m.movimientos) {
    try {
      const st = await io.stat(x.rutaOriginal);
      if (!st) throw new Error("El archivo ya no está.");
      if (st.size !== x.tamano || st.mtimeMs !== x.mtimeMs) throw new Error("El archivo cambió desde el plan (tamaño o fecha): vuelve a planificar.");
      if (RE_TEMPORAL_DESCARGA.test(x.rutaOriginal) || (x.categoria === "Incompleto" && Date.now() - st.mtimeMs < (o.minutosDescargaReciente ?? MINUTOS_DESCARGA_RECIENTE) * 60_000)) throw new Error(`${MOTIVO_DESCARGA}.`);
      x.sha256 = x.sha256 ?? (await o.cache.sha256(x.rutaOriginal, st.size, st.mtimeMs));
      await io.mkdirp(dirname(x.rutaNueva));
      if (await io.existe(x.rutaNueva)) throw new Error("El destino ya existe: no se sobrescribe.");
      // «moviendo» se guarda ANTES del rename: un corte deja un estado reconciliable con el disco (restaurar/scripts lo resuelven).
      x.estado = "moviendo"; await guardarManifiesto(rutaM, m);
      await io.rename(x.rutaOriginal, x.rutaNueva); // link atómico + unlink: no pisa un destino que aparezca tras el chequeo
      x.estado = "movido"; x.error = null;
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      x.estado = "fallo"; x.error = err.code === "EXDEV" ? "Cambio de unidad (EXDEV): no se copia entre unidades; el archivo sigue en su sitio." : err.message;
      fallos.push({ id: x.id, ruta: x.rutaOriginal, motivo: x.error });
    }
    await guardarManifiesto(rutaM, m);
  }
  m.aplicado = (o.ahora ?? (() => new Date()))().toISOString();
  await guardarManifiesto(rutaM, m);
  // Copia del manifiesto y de los scripts en cada unidad (para poder restaurar aunque se pierda la carpeta de salida).
  for (const raiz of new Set(m.movimientos.filter((x) => x.estado === "movido").map((x) => x.raizUnidad))) {
    try { const d = unir(plataforma, carpetaNoUtil(raiz, plataforma), "manifiestos"); await io.mkdirp(d); await writeFile(join(d, basename(rutaM)), JSON.stringify(m, null, 2)); await writeFile(join(d, basename(scripts.node)), SCRIPT_NODE); await writeFile(join(d, basename(scripts.powershell)), SCRIPT_POWERSHELL); } catch { /* la copia en la unidad es un extra */ }
  }
  return { manifiesto: rutaM, scripts, movidos: m.movimientos.filter((x) => x.estado === "movido").length, fallos };
}
