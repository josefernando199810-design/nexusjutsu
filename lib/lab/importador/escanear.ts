/**
 * Importador de modelos (Fase 6.3): escaneo de carpetas, detección de bibliotecas ComfyUI/Pinokio,
 * hash SHA-256 en streaming, deduplicación, plan de importación y aplicación segura del plan.
 *
 * - El escaneo no sale de las raíces permitidas (los enlaces simbólicos se resuelven y se comprueban),
 *   con límites de profundidad y de nº de archivos.
 * - `extra_model_paths.yaml` solo se lee como texto con un parser mínimo de claves simples; no se ejecuta nada.
 * - `crearPlanImportacion` NO toca el disco. Modos: "compartir" (por defecto, referencia en sitio),
 *   "copiar" y "mover" (solo con `authorizedMove === true`). `applyImportPlan` copia a un temporal,
 *   verifica el SHA-256 y renombra; "mover" solo borra el original tras verificar la copia.
 * Integración: el catálogo de Codex (lib/models) debería consumir el plan y registrar rutas/hash;
 * `onProgreso` puede conectarse a la cola/SSE existente.
 * Sin verificar: rendimiento con bibliotecas de cientos de GB, rutas reales de Windows/Pinokio,
 * copias entre unidades distintas.
 */
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { constants as fsConstants } from "node:fs";
import { copyFile, link, lstat, mkdir, readdir, readFile, realpath as fsRealpath, stat, unlink } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { ImportadorError } from "./errores.ts";
import { abrirArchivoRegular, estaDentroDe, resolverRaices, validarRutaServidor } from "./rutas.ts";
import type { FileHandle } from "node:fs/promises";
import type { FnRealpath, OpcionesRutas, Plataforma } from "./rutas.ts";
import type { Clasificacion, TipoModelo } from "./clasificar.ts";

export const EXTENSIONES_MODELO = [".safetensors", ".gguf", ".ckpt", ".pt", ".pth", ".bin", ".pkl", ".pickle"];
export const SUBCARPETAS_COMFYUI = [
  "checkpoints", "loras", "vae", "diffusion_models", "unet", "text_encoders", "clip", "clip_vision",
  "controlnet", "upscale_models", "embeddings", "vae_approx", "configs", "style_models", "gligen", "hypernetworks",
];
const IGNORAR_DIRS = new Set(["node_modules", ".git", "__pycache__", "venv", ".venv", "site-packages", "$recycle.bin", "system volume information", "no_util_nexusjutsu"]);

export interface OpcionesEscaneo {
  raices: string[];
  plataforma?: Plataforma;
  maxProfundidad?: number;
  maxArchivos?: number;
  extensiones?: string[];
  realpath?: FnRealpath;
}

export interface ArchivoEscaneado {
  /** Ruta tal como se encontró (puede ser un enlace). */
  ruta: string;
  /** Ruta real, sin enlaces. */
  rutaReal: string;
  tamano: number;
  extension: string;
}

export interface ResultadoEscaneo {
  archivos: ArchivoEscaneado[];
  omitidos: Array<{ ruta: string; motivo: string }>;
  truncado: boolean;
}

export async function escanearCarpeta(inicio: string, opciones: OpcionesEscaneo): Promise<ResultadoEscaneo> {
  const plataforma = opciones.plataforma ?? process.platform;
  const rp = opciones.realpath ?? fsRealpath;
  const maxProf = opciones.maxProfundidad ?? 8;
  const maxArch = opciones.maxArchivos ?? 5000;
  const exts = (opciones.extensiones ?? EXTENSIONES_MODELO).map((e) => e.toLowerCase());
  const raices = await resolverRaices(opciones);
  const base = await validarRutaServidor(inicio, opciones);

  const archivos: ArchivoEscaneado[] = [];
  const omitidos: Array<{ ruta: string; motivo: string }> = [];
  const visitados = new Set<string>();
  let truncado = false;
  const pila: Array<{ dir: string; prof: number }> = [{ dir: base, prof: 0 }];

  while (pila.length > 0 && !truncado) {
    const { dir, prof } = pila.pop()!;
    if (visitados.has(dir)) continue;
    visitados.add(dir);
    let entradas;
    try {
      entradas = await readdir(dir, { withFileTypes: true });
    } catch {
      omitidos.push({ ruta: dir, motivo: "no se puede leer la carpeta" });
      continue;
    }
    entradas.sort((a, b) => (a.name < b.name ? -1 : 1));
    const subdirs: string[] = [];
    for (const e of entradas) {
      const ruta = path.join(dir, e.name);
      let real = ruta;
      let esDir = e.isDirectory();
      let esArchivo = e.isFile();
      if (e.isSymbolicLink()) {
        try {
          real = await rp(ruta);
        } catch {
          omitidos.push({ ruta, motivo: "enlace simbólico roto" });
          continue;
        }
        if (!raices.some((r) => estaDentroDe(r, real, plataforma))) {
          omitidos.push({ ruta, motivo: "enlace simbólico que sale de las carpetas permitidas" });
          continue;
        }
        const st = await stat(real).catch(() => null);
        if (!st) {
          omitidos.push({ ruta, motivo: "enlace simbólico roto" });
          continue;
        }
        esDir = st.isDirectory();
        esArchivo = st.isFile();
      }
      if (esDir) {
        if (IGNORAR_DIRS.has(e.name.toLowerCase())) continue;
        if (prof + 1 > maxProf) {
          omitidos.push({ ruta, motivo: "profundidad máxima superada" });
          continue;
        }
        subdirs.push(real);
      } else if (esArchivo) {
        const ext = path.extname(e.name).toLowerCase();
        if (!exts.includes(ext)) continue;
        if (archivos.length >= maxArch) {
          truncado = true;
          break;
        }
        const st = await stat(real);
        archivos.push({ ruta, rutaReal: real, tamano: st.size, extension: ext });
      }
    }
    for (let i = subdirs.length - 1; i >= 0; i--) pila.push({ dir: subdirs[i], prof: prof + 1 });
  }
  return { archivos, omitidos, truncado };
}

/* ------------------------- ComfyUI / Pinokio ------------------------- */

export interface BibliotecaComfyUI {
  /** Carpeta que contiene `models/` (raíz de ComfyUI). */
  raiz: string;
  modelsDir: string;
  subcarpetas: string[];
  extraModelPaths: string | null;
}

async function listarSubdirs(dir: string): Promise<string[]> {
  try {
    const es = await readdir(dir, { withFileTypes: true });
    return es.filter((e) => e.isDirectory() && !e.isSymbolicLink()).map((e) => e.name).sort();
  } catch {
    return [];
  }
}

/** Busca carpetas `models/` con subcarpetas típicas de ComfyUI (sin seguir enlaces simbólicos). */
export async function detectarBibliotecasComfyUI(
  inicio: string,
  opciones: OpcionesEscaneo & { maxDirs?: number },
): Promise<BibliotecaComfyUI[]> {
  const base = await validarRutaServidor(inicio, opciones);
  const maxProf = opciones.maxProfundidad ?? 4;
  const maxDirs = opciones.maxDirs ?? 5000;
  const out: BibliotecaComfyUI[] = [];
  const cola: Array<{ dir: string; prof: number }> = [{ dir: base, prof: 0 }];
  let visitados = 0;
  while (cola.length > 0 && visitados < maxDirs) {
    const { dir, prof } = cola.shift()!;
    visitados++;
    const subs = await listarSubdirs(dir);
    if (path.basename(dir).toLowerCase() === "models") {
      const conocidas = subs.filter((s) => SUBCARPETAS_COMFYUI.includes(s.toLowerCase()));
      if (conocidas.length > 0) {
        const raiz = path.dirname(dir);
        const yaml = path.join(raiz, "extra_model_paths.yaml");
        // La raíz (padre de models) debe estar dentro de las raíces permitidas; si no, no se lee su YAML.
        const raicesOk = await resolverRaices(opciones);
        const raizOk = raicesOk.some((r) => estaDentroDe(r, raiz, opciones.plataforma ?? process.platform));
        out.push({ raiz, modelsDir: dir, subcarpetas: conocidas, extraModelPaths: raizOk && (await esArchivoRegular(yaml)) ? yaml : null });
        continue;
      }
    }
    if (prof >= maxProf) continue;
    for (const s of subs) {
      if (IGNORAR_DIRS.has(s.toLowerCase())) continue;
      cola.push({ dir: path.join(dir, s), prof: prof + 1 });
    }
  }
  return out;
}

export interface InstalacionPinokio {
  app: string;
  appDir: string;
  bibliotecas: BibliotecaComfyUI[];
}

/** Detecta `pinokio/api/<app>/...` con una biblioteca ComfyUI dentro (p. ej. app/models). */
export async function detectarPinokio(inicio: string, opciones: OpcionesEscaneo): Promise<InstalacionPinokio[]> {
  const base = await validarRutaServidor(inicio, opciones);
  const candidatos = [path.join(base, "api"), path.join(base, "pinokio", "api")];
  if (path.basename(base).toLowerCase() === "api") candidatos.unshift(base);
  const out: InstalacionPinokio[] = [];
  const vistos = new Set<string>();
  for (const apiDir of candidatos) {
    if (vistos.has(apiDir)) continue;
    vistos.add(apiDir);
    const apps = await listarSubdirs(apiDir);
    for (const app of apps) {
      const appDir = path.join(apiDir, app);
      let bibliotecas: BibliotecaComfyUI[] = [];
      try {
        bibliotecas = await detectarBibliotecasComfyUI(appDir, { ...opciones, maxProfundidad: 3 });
      } catch {
        continue;
      }
      if (bibliotecas.length > 0) out.push({ app, appDir, bibliotecas });
    }
  }
  return out;
}

export type SeccionesYaml = Record<string, Record<string, string[]>>;

const MAX_YAML = 1024 * 1024;

/**
 * Parser mínimo: secciones de primer nivel y `clave: valor` simples o bloques `|`. Sin anclas,
 * etiquetas ni expresiones: nada se evalúa. Las líneas no reconocidas se ignoran.
 */
export function parsearExtraModelPaths(texto: string): SeccionesYaml {
  const res: SeccionesYaml = {};
  const lineas = texto.slice(0, MAX_YAML).split(/\r?\n/).slice(0, 5000);
  let seccion: string | null = null;
  const sinComentario = (s: string) => s.replace(/\s+#.*$/, "").trim();
  const quitarComillas = (s: string) => s.replace(/^(["'])(.*)\1$/, "$2");
  for (let i = 0; i < lineas.length; i++) {
    const cruda = lineas[i];
    if (cruda.trim() === "" || cruda.trim().startsWith("#")) continue;
    const indent = cruda.length - cruda.trimStart().length;
    const m = /^([A-Za-z0-9_.\-]+):\s*(.*)$/.exec(cruda.trim());
    if (!m) continue;
    if (indent === 0) {
      if (m[2].trim() === "" || m[2].trim().startsWith("#")) {
        if (!Object.hasOwn(res, m[1]) && m[1] !== "__proto__") res[m[1]] = {};
        seccion = m[1];
      } else seccion = null;
      continue;
    }
    if (!seccion) continue;
    const clave = m[1];
    const resto = sinComentario(m[2]);
    if (/^[|>][+-]?$/.test(resto)) {
      const valores: string[] = [];
      while (i + 1 < lineas.length) {
        const sig = lineas[i + 1];
        const ind = sig.length - sig.trimStart().length;
        if (sig.trim() !== "" && ind <= indent) break;
        i++;
        const v = sig.trim();
        if (v !== "" && !v.startsWith("#")) valores.push(quitarComillas(v));
      }
      res[seccion][clave] = valores;
    } else if (resto !== "" && !/^[&*!]/.test(resto)) {
      res[seccion][clave] = [quitarComillas(resto)];
    }
  }
  return res;
}

export interface RutaExtra {
  seccion: string;
  categoria: string;
  ruta: string;
}

/** Rutas candidatas derivadas del YAML (sin tocar el disco; hay que validarlas antes de escanear). */
export function rutasDeExtraModelPaths(yaml: SeccionesYaml, dirYaml: string, plataforma: Plataforma = process.platform): RutaExtra[] {
  const m = plataforma === "win32" ? path.win32 : path.posix;
  const out: RutaExtra[] = [];
  for (const [seccion, claves] of Object.entries(yaml)) {
    const base = claves["base_path"]?.[0];
    for (const [categoria, valores] of Object.entries(claves)) {
      if (categoria === "base_path" || categoria === "is_default") continue;
      for (const v of valores) {
        const raiz = base ? (m.isAbsolute(base) ? base : m.resolve(dirYaml, base)) : dirYaml;
        out.push({ seccion, categoria, ruta: m.isAbsolute(v) ? m.normalize(v) : m.resolve(raiz, v) });
      }
    }
  }
  return out;
}

/** True solo si la ruta es un archivo regular (lstat: un enlace simbólico NO cuenta). */
async function esArchivoRegular(p: string): Promise<boolean> {
  try {
    return (await lstat(p)).isFile();
  } catch {
    return false;
  }
}

/**
 * Lee el YAML solo si está dentro de las raíces permitidas (`opciones.raices`), es un archivo regular
 * (no enlace simbólico) y no supera el tamaño máximo.
 */
export async function leerExtraModelPaths(rutaYaml: string, opciones: OpcionesRutas): Promise<SeccionesYaml> {
  const real = await validarRutaServidor(rutaYaml, opciones);
  const st = await lstat(rutaYaml);
  if (st.isSymbolicLink() || !st.isFile()) {
    throw new ImportadorError("ruta_invalida", "extra_model_paths.yaml debe ser un archivo regular (no un enlace simbólico).");
  }
  if (st.size > MAX_YAML) throw new ImportadorError("limite_superado", "extra_model_paths.yaml es demasiado grande.");
  return parsearExtraModelPaths((await readFile(real, "utf8")).slice(0, MAX_YAML));
}

/* ------------------------------ Hash ------------------------------ */

export type FnProgreso = (leidos: number, total: number) => void;

/**
 * Abre `ruta` solo si ES (lstat) un archivo regular y el descriptor abierto es ese MISMO archivo (dev+ino): si entre la
 * comprobación y la apertura alguien lo cambia por un enlace, una tubería u otro archivo, se rechaza (TOCTOU).
 */
async function abrirMismoArchivo(ruta: string): Promise<{ fh: FileHandle; size: number }> {
  const ls = await lstat(ruta);
  if (!ls.isFile()) throw new ImportadorError("ruta_invalida", "Solo se pueden leer archivos regulares (no enlaces, tuberías ni dispositivos).");
  const fh = await abrirArchivoRegular(ruta);
  const st = await fh.stat().catch(async (e) => { await fh.close(); throw e; });
  if (st.ino !== ls.ino || st.dev !== ls.dev) {
    await fh.close();
    throw new ImportadorError("ruta_invalida", "El archivo cambió mientras se abría; se rechaza por seguridad.");
  }
  return { fh, size: st.size };
}

export async function calcularSha256(ruta: string, onProgreso?: FnProgreso): Promise<string> {
  const { fh, size: total } = await abrirMismoArchivo(ruta);
  const h = createHash("sha256");
  let leidos = 0;
  for await (const trozo of fh.createReadStream({ highWaterMark: 1024 * 1024, start: 0 })) {
    h.update(trozo as Buffer);
    leidos += (trozo as Buffer).length;
    onProgreso?.(leidos, total);
  }
  return h.digest("hex");
}

export interface ArchivoHasheado extends ArchivoEscaneado {
  sha256: string;
}

/** Hashea una vez por archivo real (los enlaces dentro de las raíces comparten hash). */
export async function hashearArchivos(
  archivos: ArchivoEscaneado[],
  opciones: { onProgreso?: (archivo: ArchivoEscaneado, leidos: number, total: number) => void } = {},
): Promise<ArchivoHasheado[]> {
  const cache = new Map<string, string>();
  const out: ArchivoHasheado[] = [];
  for (const a of archivos) {
    let h = cache.get(a.rutaReal);
    if (!h) {
      h = await calcularSha256(a.rutaReal, opciones.onProgreso ? (l, t) => opciones.onProgreso!(a, l, t) : undefined);
      cache.set(a.rutaReal, h);
    }
    out.push({ ...a, sha256: h });
  }
  return out;
}

export interface GrupoArchivo {
  sha256: string;
  tamano: number;
  extension: string;
  /** Archivo real que se usará como origen. */
  principal: string;
  /** Todas las rutas vistas (copias físicas distintas y enlaces) con el mismo contenido. */
  rutas: string[];
}

export function deduplicarPorHash(archivos: ArchivoHasheado[]): GrupoArchivo[] {
  const mapa = new Map<string, GrupoArchivo>();
  for (const a of archivos) {
    const g = mapa.get(a.sha256);
    if (!g) {
      mapa.set(a.sha256, { sha256: a.sha256, tamano: a.tamano, extension: a.extension, principal: a.rutaReal, rutas: [a.ruta] });
    } else {
      if (!g.rutas.includes(a.ruta)) g.rutas.push(a.ruta);
      if (a.rutaReal < g.principal) g.principal = a.rutaReal;
    }
  }
  return [...mapa.values()];
}

/* ------------------------------ Plan ------------------------------ */

export type ModoImportacion = "compartir" | "copiar" | "mover";
export type AccionPlan = "referenciar" | "copiar" | "mover" | "revisar";

export const CARPETA_POR_TIPO: Record<TipoModelo, string> = {
  checkpoint: "checkpoints",
  diffusion_model: "diffusion_models",
  lora: "loras",
  vae: "vae",
  text_encoder: "text_encoders",
  controlnet: "controlnet",
  upscaler: "upscale_models",
  clip_vision: "clip_vision",
  desconocido: "_revision",
};

export interface AccionImportacion {
  sha256: string;
  tamano: number;
  nombre: string;
  tipo: TipoModelo;
  accion: AccionPlan;
  origen: string;
  rutasAlternativas: string[];
  destino: string | null;
  motivo: string;
}

export interface PlanImportacion {
  modoSolicitado: ModoImportacion;
  modo: ModoImportacion;
  authorizedMove: boolean;
  destinoRaiz: string | null;
  acciones: AccionImportacion[];
  advertencias: string[];
}

export interface OpcionesPlan {
  modo?: ModoImportacion;
  authorizedMove?: boolean;
  /** Raíz de destino para copiar/mover (p. ej. la carpeta models/ de Nexusjutsu). */
  destinoRaiz?: string;
  plataforma?: Plataforma;
}

function nombreSeguro(nombre: string): string {
  const base = path.basename(nombre).replace(/[<>:"|?*\u0000-\u001f\\/]/g, "_").replace(/^\.+/, "_");
  return base === "" ? "modelo" : base;
}

/** Crea el plan; no modifica el disco. Nunca borra originales. */
export function crearPlanImportacion(
  grupos: GrupoArchivo[],
  clasificaciones: Map<string, Clasificacion>,
  opciones: OpcionesPlan = {},
): PlanImportacion {
  const plataforma = opciones.plataforma ?? process.platform;
  const m = plataforma === "win32" ? path.win32 : path.posix;
  const solicitado: ModoImportacion = opciones.modo ?? "compartir";
  const autorizado = opciones.authorizedMove === true;
  const advertencias: string[] = [];
  let modo = solicitado;
  if (solicitado === "mover" && !autorizado) {
    modo = "compartir";
    advertencias.push("Mover requiere autorización explícita (authorizedMove); se usa «compartir ruta» y no se mueve ni borra nada.");
  }
  if ((modo === "copiar" || modo === "mover") && !opciones.destinoRaiz) {
    throw new ImportadorError("plan_invalido", "Para copiar o mover hay que indicar la carpeta de destino.");
  }
  const usados = new Set<string>();
  const acciones: AccionImportacion[] = [];
  for (const g of grupos) {
    const c = clasificaciones.get(g.sha256);
    const nombre = nombreSeguro(path.basename(g.principal.replace(/\\/g, "/")));
    const base = {
      sha256: g.sha256,
      tamano: g.tamano,
      nombre,
      tipo: (c?.tipo ?? "desconocido") as TipoModelo,
      origen: g.principal,
      rutasAlternativas: g.rutas.filter((r) => r !== g.principal),
    };
    if (!c || c.tipo === "desconocido" || !c.seguro) {
      acciones.push({ ...base, accion: "revisar", destino: null, motivo: c?.aviso ?? "desconocido / requiere revisión: no se importa automáticamente" });
      continue;
    }
    if (modo === "compartir") {
      acciones.push({ ...base, accion: "referenciar", destino: null, motivo: "se referencia en su ruta original (sin copiar)" });
      continue;
    }
    const carpeta = CARPETA_POR_TIPO[c.tipo];
    let destino = m.join(opciones.destinoRaiz!, carpeta, nombre);
    if (usados.has(destino.toLowerCase())) {
      const ext = m.extname(nombre);
      destino = m.join(opciones.destinoRaiz!, carpeta, `${nombre.slice(0, nombre.length - ext.length)}-${g.sha256.slice(0, 8)}${ext}`);
    }
    usados.add(destino.toLowerCase());
    if (!estaDentroDe(opciones.destinoRaiz!, destino, plataforma)) {
      throw new ImportadorError("plan_invalido", "El destino calculado queda fuera de la carpeta de destino.");
    }
    acciones.push({
      ...base,
      accion: modo === "copiar" ? "copiar" : "mover",
      destino,
      motivo: modo === "copiar" ? "copia verificada por hash; el original se conserva" : "movimiento autorizado: copia verificada y después se retira el original",
    });
  }
  return { modoSolicitado: solicitado, modo, authorizedMove: autorizado, destinoRaiz: opciones.destinoRaiz ?? null, acciones, advertencias };
}

/* --------------------------- Aplicar plan --------------------------- */

export interface ResultadoAccion {
  origen: string;
  destino: string | null;
  accion: AccionPlan;
  estado: "ok" | "ya_existia" | "omitido" | "error";
  mensaje: string;
}

export interface OpcionesAplicar {
  /** Raíces permitidas para los orígenes. */
  raices: string[];
  /**
   * Carpeta de destino, decidida por el servidor (no se confía en la del plan). Obligatoria si el plan copia o mueve;
   * el plan debe coincidir exactamente.
   */
  destinoRaiz?: string;
  /** Raíces permitidas para el destino (servidor). `destinoRaiz` debe quedar dentro de alguna. */
  raicesDestino?: string[];
  /** Autorización de mover decidida por el servidor; el `authorizedMove` del plan debe coincidir. */
  authorizedMove?: boolean;
  plataforma?: Plataforma;
  realpath?: FnRealpath;
  onProgreso?: (accion: AccionImportacion, leidos: number, total: number) => void;
}

async function existe(p: string): Promise<boolean> {
  try {
    await lstat(p);
    return true;
  } catch {
    return false;
  }
}

export async function applyImportPlan(plan: PlanImportacion, opciones: OpcionesAplicar): Promise<ResultadoAccion[]> {
  const plataforma = opciones.plataforma ?? process.platform;
  const resultados: ResultadoAccion[] = [];
  let destinoReal: string | null = null;
  const autorizadoServidor = opciones.authorizedMove === true;
  if ((plan.authorizedMove === true) !== autorizadoServidor) {
    throw new ImportadorError("plan_invalido", "El plan no coincide con la autorización de mover del servidor; se rechaza.");
  }
  if (plan.modo === "mover" && !autorizadoServidor) {
    throw new ImportadorError("plan_invalido", "Mover no está autorizado por el servidor; se rechaza el plan.");
  }
  if (plan.acciones.some((a) => a.accion === "copiar" || a.accion === "mover")) {
    if (!opciones.destinoRaiz || !opciones.raicesDestino || opciones.raicesDestino.length === 0) {
      throw new ImportadorError("plan_invalido", "El servidor no indicó carpeta de destino ni raíces de destino permitidas.");
    }
    if (!plan.destinoRaiz) throw new ImportadorError("plan_invalido", "El plan no indica carpeta de destino.");
    const m = plataforma === "win32" ? path.win32 : path.posix;
    if (m.resolve(plan.destinoRaiz) !== m.resolve(opciones.destinoRaiz)) {
      throw new ImportadorError("plan_invalido", "La carpeta de destino del plan no coincide con la del servidor; se rechaza.");
    }
    const rp = opciones.realpath ?? fsRealpath;
    const permitidas = await resolverRaices({ raices: opciones.raicesDestino, plataforma, realpath: rp });
    const solicitada = m.resolve(opciones.destinoRaiz);
    if (!permitidas.some((r) => estaDentroDe(r, solicitada, plataforma))) {
      throw new ImportadorError("fuera_de_raices", "La carpeta de destino queda fuera de las raíces de destino permitidas.");
    }
    await mkdir(solicitada, { recursive: true });
    destinoReal = await validarRutaServidor(solicitada, { raices: opciones.raicesDestino, plataforma, realpath: rp });
  }
  for (const a of plan.acciones) {
    const r = (estado: ResultadoAccion["estado"], mensaje: string): void => {
      resultados.push({ origen: a.origen, destino: a.destino, accion: a.accion, estado, mensaje });
    };
    if (a.accion === "referenciar" || a.accion === "revisar") {
      r("omitido", a.accion === "referenciar" ? "referenciado sin copiar" : "requiere revisión; no se importa");
      continue;
    }
    if (a.accion === "mover" && !(autorizadoServidor && plan.modo === "mover")) {
      r("error", "Mover no está autorizado en este plan; no se hace nada.");
      continue;
    }
    let tmp: string | null = null;
    try {
      const origenReal = await validarRutaServidor(a.origen, opciones);
      if (!(await esArchivoRegular(origenReal))) throw new ImportadorError("ruta_invalida", "El origen no es un archivo regular.");
      if (!a.destino || !opciones.destinoRaiz || !estaDentroDe(opciones.destinoRaiz, a.destino, plataforma)) {
        throw new ImportadorError("plan_invalido", "El destino queda fuera de la carpeta de destino.");
      }
      const dirDestino = path.dirname(a.destino);
      await mkdir(dirDestino, { recursive: true });
      const dirReal = await (opciones.realpath ?? fsRealpath)(dirDestino);
      if (!destinoReal || !estaDentroDe(destinoReal, dirReal, plataforma)) {
        throw new ImportadorError("fuera_de_raices", "El destino resuelve fuera de la carpeta de destino (enlace simbólico).");
      }
      if (await existe(a.destino)) {
        const h = await calcularSha256(a.destino);
        if (h === a.sha256) {
          r("ya_existia", "ya existe en destino con el mismo contenido; no se toca el original");
          continue;
        }
        throw new ImportadorError("conflicto_destino", "Ya existe un archivo distinto en el destino; no se sobrescribe.");
      }
      tmp = `${a.destino}.${randomUUID()}.part`;
      const abierto = await abrirMismoArchivo(origenReal);
      const total = abierto.size;
      let leidos = 0;
      const origen = abierto.fh.createReadStream({ highWaterMark: 1024 * 1024, start: 0 });
      origen.on("data", (t) => {
        leidos += (t as Buffer).length;
        opciones.onProgreso?.(a, leidos, total);
      });
      await pipeline(origen, createWriteStream(tmp, { flags: "wx" }));
      const hCopia = await calcularSha256(tmp);
      if (hCopia !== a.sha256) {
        throw new ImportadorError("verificacion_fallida", "La copia no coincide con el hash esperado (el origen cambió o la copia falló); se descarta.");
      }
      // Publicación sin sobrescribir nunca: link() falla con EEXIST si el destino apareció (sin carrera).
      try {
        await link(tmp, a.destino);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "EEXIST") {
          throw new ImportadorError("conflicto_destino", "El destino apareció durante la copia; no se sobrescribe.");
        }
        try {
          await copyFile(tmp, a.destino, fsConstants.COPYFILE_EXCL);
        } catch (err2) {
          if ((err2 as NodeJS.ErrnoException).code === "EEXIST") {
            throw new ImportadorError("conflicto_destino", "El destino apareció durante la copia; no se sobrescribe.");
          }
          throw err2;
        }
      }
      await unlink(tmp).catch(() => undefined);
      tmp = null;
      if (a.accion === "mover") {
        await unlink(origenReal);
        r("ok", "movido: copia verificada y original retirado");
      } else {
        r("ok", "copiado y verificado; el original se conserva");
      }
    } catch (e) {
      if (tmp) await unlink(tmp).catch(() => undefined);
      r("error", e instanceof Error ? e.message : "Error desconocido al importar.");
    }
  }
  return resultados;
}
