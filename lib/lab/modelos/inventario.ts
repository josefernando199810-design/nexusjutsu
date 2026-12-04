// Inventario de modelos: escanea raíces permitidas (lista inyectada), lee la CABECERA de cada archivo de modelo, lo
// clasifica (clasificar.ts), agrupa duplicados y devuelve un PLAN de biblioteca "registrar en sitio".
// Solo lectura: NUNCA mueve, borra, sobrescribe ni copia archivos, y nunca propone hacerlo; los duplicados solo se
// informan para que decida el usuario. Los enlaces simbólicos solo se siguen si su destino real queda dentro de una raíz.
// Reutiliza del importador: estaDentroDe (rutas.ts) y, vía cabeceras.ts, los lectores safetensors/GGUF. Lo propio: plan
// "registrar en sitio" (el importador también ofrece copiar/mover; aquí nunca), dedupe parcial+completo y clasificación nueva.
// Integración: el plan alimentaría la biblioteca central (lib/lab/biblioteca/recurso.ts: IdentifiedResource/Resource con
// physicalPath = ruta existente). Las raíces vendrían de ajustes (ver carpetas-conocidas.ts, plantillas sin verificar).
// Por verificar: comportamiento con junctions/enlaces de Windows y rutas UNC; rendimiento con miles de archivos.
//
// Estados: "verificado" = cabecera legible Y tipo identificado con confianza media/alta (NO implica hash comparado
// con una fuente externa); "pendiente" = no verificable; "inseguro" = formato pickle (no se abre).
import { lstat, readdir, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, join, resolve } from "node:path";
import { estaDentroDe } from "../importador/rutas.ts";
import { leerCabecera } from "./cabeceras.ts";
import type { LecturaCabecera } from "./cabeceras.ts";
import { clasificar } from "./clasificar.ts";
import type { Confianza, Familia, ResultadoClasificacion, TipoModelo } from "./clasificar.ts";
import { pistaTipoPorCarpeta } from "./carpetas-conocidas.ts";
import { autoV2, hashParcial, sha256Archivo } from "./hash.ts";

/**
 * POLÍTICA DE CONSERVACIÓN (regla del usuario, 2026-12-04): este inventario NUNCA propone borrar, mover ni «limpiar» nada. En
 * particular, TODOS los LoRA de imágenes y sus modelos base compatibles se conservan; los duplicados solo se informan. Lo único
 * que se avisa es la falta de una base para un LoRA (ver lora-base.ts). El plan solo tiene la acción «registrar-en-sitio».
 */
export const POLITICA_CONSERVACION = "Nada se propone para borrar: se conservan todos los LoRA de imágenes y sus bases compatibles; los duplicados solo se informan." as const;

/** Carpetas que NUNCA se recorren (minúsculas): la de apartados de la auditoría (Bloque M; ver lib/lab/auditoria-modelos/no-util.ts). */
export const CARPETAS_EXCLUIDAS_DEL_ESCANEO: readonly string[] = ["no_util_nexusjutsu"];

export const EXTENSIONES_MODELO = [".safetensors", ".sft", ".gguf", ".ckpt", ".pt", ".pth", ".bin"] as const;
export type ModoHash = "ninguno" | "parcial" | "completo";
export type EstadoModelo = "verificado" | "pendiente" | "inseguro";

export type OpcionesInventario = {
  raices: string[];
  extensiones?: string[];
  profundidadMax?: number; // por defecto 8
  maxArchivos?: number; // por defecto 5000
  hash?: ModoHash; // por defecto "parcial"
  bytesParcial?: number;
  signal?: AbortSignal;
  /** Límite de tiempo del escaneo (ms): al agotarse se detiene con lo ya visto y `tiempoAgotado = true`. */
  tiempoMaxMs?: number;
  /**
   * Archivos de otra clase (p. ej. workflows .json) que se visitan con el MISMO recorrido seguro (enlaces, profundidad,
   * límites), pero no se leen como modelos. `procesar` recibe la ruta real ya validada dentro de una raíz.
   */
  procesadorExtra?: { extensiones: string[]; procesar: (info: { real: string; alias: string; tamano: number; mtimeMs: number; raiz: string }) => Promise<void> };
  /** Gancho por archivo con la cabecera ya leída (que luego se descarta): su resultado queda en `EntradaInventario.extra`. */
  enriquecer?: (info: { ruta: string; lectura: LecturaCabecera; clasificacion: ResultadoClasificacion }) => unknown;
  onProgreso?: (evento: { fase: "escaneo" | "hash"; ruta: string; archivos: number }) => void;
  /** Inyectable para pruebas o para reutilizar un hash ya conocido. */
  calcularSha256?: (ruta: string, signal?: AbortSignal) => Promise<string>;
};

export type EntradaInventario = {
  ruta: string; // ruta real (tras resolver enlaces)
  rutasAlternativas: string[]; // otros enlaces dentro de las raíces que apuntan al mismo archivo
  raiz: string;
  tamano: number;
  mtimeMs: number; // con el tamaño, sirve de clave de caché del hash (si cambian, el hash anterior ya no vale)
  formato: LecturaCabecera["formato"];
  clasificacion: ResultadoClasificacion;
  estado: EstadoModelo;
  sha256: string | null;
  autoV2: string | null;
  hashParcial: string | null;
  pistaCarpeta: TipoModelo | null;
  avisos: string[];
  extra: unknown; // resultado de `enriquecer` (undefined si no se pidió)
};

export type GrupoDuplicados = {
  criterio: "sha256" | "hash-parcial";
  certeza: "confirmado" | "posible-duplicado";
  huella: string;
  rutas: string[];
  tamano: number;
  nota: string;
};

export type ItemPlan = {
  accion: "registrar-en-sitio"; // única acción posible: referencia a la ruta existente, sin copiar
  ruta: string;
  tipo: TipoModelo | "pendiente";
  familia: Familia | "pendiente";
  confianza: Confianza;
  estado: EstadoModelo;
  duplicadoCon: string[]; // informativo; la decisión es del usuario
  avisos: string[];
};

export type ResultadoInventario = {
  entradas: EntradaInventario[];
  duplicados: GrupoDuplicados[];
  plan: ItemPlan[];
  omitidos: { ruta: string; motivo: string }[];
  avisos: string[];
  truncado: boolean;
  cancelado: boolean;
  tiempoAgotado: boolean;
};

const ORDEN_CONF: Confianza[] = ["baja", "media", "alta"];
const minConf = (a: Confianza, b: Confianza): Confianza => (ORDEN_CONF.indexOf(a) <= ORDEN_CONF.indexOf(b) ? a : b);

/** Comprobación con rutas ya resueltas (realpath), delegada en estaDentroDe del importador (insensible a mayúsculas en win32). */
export function dentroDeRaiz(ruta: string, raiz: string): boolean {
  return estaDentroDe(raiz, ruta, process.platform);
}

function decidirEstado(l: LecturaCabecera, c: ResultadoClasificacion): EstadoModelo {
  if (l.formato === "formato-inseguro") return "inseguro";
  if (l.formato === "invalido" || l.formato === "desconocido") return "pendiente";
  return c.tipo.valor !== "pendiente" && c.tipo.valor !== "desconocido" && c.tipo.confianza !== "baja" ? "verificado" : "pendiente";
}

export async function escanearInventario(opciones: OpcionesInventario): Promise<ResultadoInventario> {
  const exts = new Set((opciones.extensiones ?? EXTENSIONES_MODELO).map((e) => e.toLowerCase()));
  const profMax = opciones.profundidadMax ?? 8;
  const maxArchivos = opciones.maxArchivos ?? 5000;
  const modoHash = opciones.hash ?? "parcial";
  const sha = opciones.calcularSha256 ?? ((r: string, s?: AbortSignal) => sha256Archivo(r, { signal: s }));
  const res: ResultadoInventario = { entradas: [], duplicados: [], plan: [], omitidos: [], avisos: [], truncado: false, cancelado: false, tiempoAgotado: false };

  const raicesReales: string[] = [];
  for (const r of opciones.raices) {
    if (!isAbsolute(r)) { res.avisos.push(`Raíz ignorada (no es absoluta): ${r}`); continue; }
    try {
      const real = await realpath(resolve(r));
      if (!(await stat(real)).isDirectory()) { res.avisos.push(`Raíz ignorada (no es una carpeta): ${r}`); continue; }
      if (!raicesReales.includes(real)) raicesReales.push(real);
    } catch {
      res.avisos.push(`Raíz no accesible o inexistente: ${r}`);
    }
  }
  const porRealpath = new Map<string, EntradaInventario>();
  const dirsVistos = new Set<string>();
  const inicio = Date.now();
  const cancelado = (): boolean => {
    if (opciones.signal?.aborted === true) return true;
    if (opciones.tiempoMaxMs !== undefined && Date.now() - inicio > opciones.tiempoMaxMs) { res.tiempoAgotado = true; return true; }
    return false;
  };
  const extraExts = new Set((opciones.procesadorExtra?.extensiones ?? []).map((e) => e.toLowerCase()));
  let extrasVistos = 0;

  const procesarArchivo = async (real: string, tamano: number, mtimeMs: number, raiz: string, alias: string): Promise<void> => {
    const previa = porRealpath.get(real);
    if (previa) { if (alias !== real && !previa.rutasAlternativas.includes(alias)) previa.rutasAlternativas.push(alias); return; }
    if (res.entradas.length >= maxArchivos) { res.truncado = true; return; }
    opciones.onProgreso?.({ fase: "escaneo", ruta: real, archivos: res.entradas.length });
    const lectura = await leerCabecera(real);
    const clasificacion = clasificar(lectura);
    const avisos = [...clasificacion.avisos];
    let extra: unknown;
    if (opciones.enriquecer) {
      try { extra = opciones.enriquecer({ ruta: real, lectura, clasificacion }); } catch (e) { avisos.push(`No se pudo ampliar la clasificación: ${(e as Error).message}`); }
    }
    let sha256: string | null = null;
    let parcial: string | null = null;
    if (lectura.formato !== "formato-inseguro" || modoHash !== "ninguno") {
      try {
        if (modoHash === "completo") {
          opciones.onProgreso?.({ fase: "hash", ruta: real, archivos: res.entradas.length });
          sha256 = await sha(real, opciones.signal);
        } else if (modoHash === "parcial") parcial = (await hashParcial(real, opciones.bytesParcial)).huella;
      } catch (e) {
        if (cancelado()) { res.cancelado = true; return; }
        avisos.push(`No se pudo calcular el hash: ${(e as Error).message}`);
      }
    }
    const pista = pistaTipoPorCarpeta(real);
    const tipo = clasificacion.tipo.valor;
    if (pista && tipo !== "pendiente" && tipo !== "desconocido" && pista !== tipo) {
      const par = (pista === "modelo-base" && tipo === "modelo-base") || (pista === "lora" && tipo === "lycoris");
      if (!par) avisos.push(`La carpeta sugiere "${pista}" pero la cabecera indica "${tipo}"; manda la cabecera.`);
    }
    const entrada: EntradaInventario = {
      ruta: real, rutasAlternativas: alias !== real ? [alias] : [], raiz, tamano, mtimeMs, formato: lectura.formato, clasificacion,
      estado: decidirEstado(lectura, clasificacion), sha256, autoV2: sha256 ? autoV2(sha256) : null, hashParcial: parcial,
      pistaCarpeta: pista, avisos, extra,
    };
    porRealpath.set(real, entrada);
    res.entradas.push(entrada);
  };

  const recorrer = async (dir: string, profundidad: number, raiz: string): Promise<void> => {
    if (cancelado()) { res.cancelado = true; return; }
    if (dirsVistos.has(dir)) return;
    dirsVistos.add(dir);
    let nombres: string[];
    try { nombres = (await readdir(dir)).sort(); } catch { res.omitidos.push({ ruta: dir, motivo: "No se pudo leer la carpeta." }); return; }
    for (const nombre of nombres) {
      if (cancelado()) { res.cancelado = true; return; }
      if (res.truncado) return;
      const ruta = join(dir, nombre);
      let real = ruta;
      let st;
      try {
        const l = await lstat(ruta);
        if (l.isSymbolicLink()) {
          real = await realpath(ruta);
          // El destino debe quedar dentro de la MISMA ubicación que se recorre (no basta con que caiga en otra raíz: una unidad
          // externa no debe poder «colar» archivos de otra mediante un enlace).
          if (!dentroDeRaiz(real, raiz)) { res.omitidos.push({ ruta, motivo: "Enlace simbólico cuyo destino queda fuera de las raíces permitidas; no se sigue." }); continue; }
          st = await stat(real);
        } else st = l;
      } catch { res.omitidos.push({ ruta, motivo: "Enlace roto o no accesible." }); continue; }
      if (st.isDirectory()) {
        if (CARPETAS_EXCLUIDAS_DEL_ESCANEO.includes(nombre.toLowerCase())) continue;
        if (profundidad >= profMax) { res.omitidos.push({ ruta, motivo: `Supera la profundidad máxima (${profMax}).` }); continue; }
        await recorrer(real, profundidad + 1, raiz);
      } else if (st.isFile() && exts.has(extname(nombre).toLowerCase())) {
        await procesarArchivo(real, st.size, st.mtimeMs, raiz, ruta);
      } else if (st.isFile() && opciones.procesadorExtra && extraExts.has(extname(nombre).toLowerCase())) {
        if (res.entradas.length + extrasVistos >= maxArchivos) { res.truncado = true; return; }
        extrasVistos++;
        await opciones.procesadorExtra.procesar({ real, alias: ruta, tamano: st.size, mtimeMs: st.mtimeMs, raiz });
      }
    }
  };

  for (const raiz of raicesReales) {
    if (cancelado()) { res.cancelado = true; break; }
    await recorrer(raiz, 0, raiz);
    if (res.truncado) { res.avisos.push(`Escaneo truncado: se alcanzó el límite de ${maxArchivos} archivos.`); break; }
  }

  if (res.cancelado && res.tiempoAgotado) res.avisos.push(`Escaneo detenido: se agotó el tiempo máximo (${Math.round((opciones.tiempoMaxMs ?? 0) / 1000)} s). Lo visto hasta ahora se conserva.`);
  // Duplicados: SHA-256 completo = confirmado; hash parcial (solo entre los que no tienen completo) = posible.
  const porSha = new Map<string, EntradaInventario[]>();
  for (const e of res.entradas) if (e.sha256) porSha.set(e.sha256, [...(porSha.get(e.sha256) ?? []), e]);
  for (const [h, g] of porSha) {
    if (g.length > 1) res.duplicados.push({ criterio: "sha256", certeza: "confirmado", huella: h, rutas: g.map((e) => e.ruta), tamano: g[0].tamano, nota: "Contenido idéntico (SHA-256 completo). Decide tú qué hacer; no se toca nada." });
  }
  const porParcial = new Map<string, EntradaInventario[]>();
  for (const e of res.entradas) if (!e.sha256 && e.hashParcial) porParcial.set(e.hashParcial, [...(porParcial.get(e.hashParcial) ?? []), e]);
  for (const [h, g] of porParcial) {
    if (g.length > 1) res.duplicados.push({ criterio: "hash-parcial", certeza: "posible-duplicado", huella: h, rutas: g.map((e) => e.ruta), tamano: g[0].tamano, nota: "Posible duplicado (hash parcial: tamaño + extremos). Calcula el SHA-256 completo para confirmarlo." });
  }
  const dupDe = new Map<string, string[]>();
  for (const g of res.duplicados) for (const r of g.rutas) dupDe.set(r, [...new Set([...(dupDe.get(r) ?? []), ...g.rutas.filter((x) => x !== r)])]);

  res.plan = res.entradas.map((e) => {
    const c = e.clasificacion;
    const confFam = c.familia.valor === "pendiente" ? c.tipo.confianza : c.familia.confianza;
    return {
      accion: "registrar-en-sitio" as const, ruta: e.ruta, tipo: c.tipo.valor, familia: c.familia.valor,
      confianza: minConf(c.tipo.confianza, confFam), estado: e.estado, duplicadoCon: dupDe.get(e.ruta) ?? [], avisos: e.avisos,
    };
  });
  return res;
}
