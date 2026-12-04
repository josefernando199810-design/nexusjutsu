// Pantalla «Modelos y LoRA» (/modelos, solo administración) y registro de la biblioteca de workflows (workflows-lab.ts).
// Catálogo REAL en la tabla «recursos» (<datos>/tablas/recursos.json; este módulo es su único escritor): escanea la carpeta de
// modelos de los ajustes leyendo SOLO cabeceras safetensors/GGUF, calcula SHA-256 en segundo plano con progreso, clasifica,
// detecta duplicados por hash y rechaza formatos inseguros (.ckpt/.pt/pickle: nunca se abren). Nada se descarga de internet.
// Al integrarse en Codex: la tabla pasa a lib/store; el resto (importador, biblioteca/*) se conserva tal cual.
// La ficha añade el «Análisis detallado» de lib/lab/modelos/clasificar.ts (familia Wan 2.1/2.2 14B/5B T2V/I2V, FLUX.2,
// Qwen-Image, Z-Image, HiDream, HunyuanVideo, codificadores; precisión fp8/int8/nvfp4/GGUF) leyendo de nuevo SOLO la cabecera.
// Sin verificar: archivos de varios GB, Windows, y que ComfyUI use los modelos (eso depende de GPU/motor).
// VARIAS RAÍCES: la lista de carpetas autorizadas = `carpetaModelos` de los ajustes (clave antigua, siempre la primera) +
// las adicionales de la tabla propia «raices-modelos» (solo las edita la administración, desde Configuración). El escaneo usa
// lib/lab/modelos/inventario.ts (solo «registrar en sitio»; límites de profundidad, nº de archivos y tiempo; cancelable) y
// añade a cada recurso la clase universal, familia/variantes con su tipo de evidencia y la cuantización (lib/lab/modelos/universal.ts).
// Las firmas del usuario se leen de `<datos>/firmas-modelos.json` (validación estricta, ver lib/lab/modelos/firmas.ts).
// «Instalado» (el archivo existe) NO es «verificado» (SHA-256 igual al publicado), y una firma sin verificar no prueba compatibilidad.
import { createHash } from "node:crypto";
import { access, stat, statfs } from "node:fs/promises";
import { basename, extname, join, relative, resolve } from "node:path";
import { checkCompatibility, checkLicense, type CompatTarget } from "../../biblioteca/compatibilidad.ts";
import { USAGE_STATES, transition, type UsageState } from "../../biblioteca/estados.ts";
import { RESOURCE_KINDS, deriveInventory, effectiveMemoryMB, fromIdentified, type Resource, type ResourceFormat, type ResourceKind } from "../../biblioteca/recurso.ts";
import { clasificarArchivo, ETIQUETAS_ARQUITECTURA, type Clasificacion, type ArquitecturaId } from "../../importador/clasificar.ts";
import { obtenerNucleoGlobal } from "../../../descargas/global.ts";
import { calcularSha256 } from "../../importador/escanear.ts";
import { validarRutaServidor } from "../../importador/rutas.ts";
import { leerCabecera } from "../../modelos/cabeceras.ts";
import { clasificar, type ResultadoClasificacion } from "../../modelos/clasificar.ts";
import { CLASES_MODELO, ETIQUETA_CLASE, cargarFirmasUsuario, type ClaseModelo, type Firma } from "../../modelos/firmas.ts";
import { escanearInventario, POLITICA_CONSERVACION, type EntradaInventario } from "../../modelos/inventario.ts";
import { FORGE_NEO_VERIFICACION, NOMBRE_YAML_COMFY, escribirExtraModelPaths, generarArgumentosForge, generarYamlComfy, planCompartir, textoWebuiUser } from "../../modelos/compartir-motores.ts";
import { ETIQUETA_ESTADO_MODELO, estadoDeRegistro, type EstadoModelo, type ResolucionModelo, type VistaEstado } from "../../modelos/estado-modelo.ts";
import { ETIQUETA_TIPO, MARCADOR, TIPOS_UBICACION, type EstadoUbicacion, type UbicacionFila } from "../../modelos/ubicaciones.ts";
import { plantillasCarpetas, type ConfiguracionCarpetas, type PlantillaCarpeta } from "../../modelos/carpetas-conocidas.ts";
import { combinarRaices, validarListaRaices, validarRaiz } from "../../modelos/raices.ts";
import { CARPETA_POR_TIPO, ETIQUETA_ESTADO_DESCARGA, crearGestorDescargas, formatearBytes, type DepsGestorDescargas, type GestorDescargas, type VistaDescarga } from "../../modelos/gestor-descargas.ts";
import { clasificarUniversal, type ClasificacionUniversal } from "../../modelos/universal.ts";
import { leerWorkflow, type InfoWorkflow } from "../../modelos/workflows.ts";
import { crearAlmacenArchivo, type Almacen } from "../nucleo/almacen.ts";
import { binario, ErrorHttp, esc, json, type Peticion, type Respuesta } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Servicios } from "../servicios.ts";
import { registrarWorkflows } from "./workflows-lab.ts";

type Region = "US" | "EU" | "UK" | "KR" | "OTHER";
const REGIONES: Region[] = ["US", "EU", "UK", "KR", "OTHER"];

export type Recurso = Resource & {
  nombreArchivo: string; rutaRelativa: string; mtimeMs: number;
  confianza: string; motivos: string[]; detalle: string | null; aviso: string | null; requiereRevision: boolean;
  lora: { rango: number | null; alfa: number | null; variante: string | null } | null; cuantizacion: string | null;
  rechazado: string | null; sha256Calculado: string | null; hashEn: string | null; errorHash: string | null;
  inventarioMotivo: string; escaneadoEn: string;
  // Biblioteca universal (opcionales: los recursos de versiones anteriores no los traen hasta el próximo escaneo).
  raiz?: string; clase?: ClaseModelo; evidenciaClase?: string; familiaId?: string | null; familiaEtiqueta?: string; evidenciaFamilia?: string | null;
  familiaVerificada?: boolean; variantes?: ClasificacionUniversal["variantes"]; cuantizacionEtiqueta?: string; dependenciasTexto?: string[];
  soloPistaDebil?: boolean; avisosUniversal?: string[]; workflow?: Omit<InfoWorkflow, "avisos"> | null;
  // Multidisco (modelos/ubicaciones.ts): ubicación del archivo (con `rutaRelativa` forman la referencia relativa), daño detectado por una
  // verificación profunda y marca de «inventario puesto en faltante porque el disco no está» (se restaura al reconectar).
  ubicacionId?: string | null; danado?: string | null; desconectado?: boolean; inventarioAntes?: string | null;
};

/** Tamaño máximo para calcular el SHA-256 automáticamente tras escanear; los archivos mayores solo bajo demanda. */
export const LIMITE_HASH_AUTOMATICO = 512 * 2 ** 20;
const MAX_TIEMPO_ESCANEO_MS = 5 * 60_000;

const tablas = new WeakMap<Servicios, Almacen<Recurso>>();
export function tablaRecursos(s: Servicios): Almacen<Recurso> {
  let t = tablas.get(s);
  if (!t) { t = crearAlmacenArchivo<Recurso>(join(s.datos, "tablas"), "recursos"); tablas.set(s, t); }
  return t;
}

// ---------- Hash en segundo plano ----------
type EstadoHash = { activo: boolean; cola: string[]; actual: { id: string; nombre: string; leidos: number; total: number } | null; hechos: number; errores: number };
const trabajos = new WeakMap<Servicios, EstadoHash>();
const estadoHash = (s: Servicios): EstadoHash => { let e = trabajos.get(s); if (!e) { e = { activo: false, cola: [], actual: null, hechos: 0, errores: 0 }; trabajos.set(s, e); } return e; };

function lanzarHash(s: Servicios, ids: string[]) {
  const e = estadoHash(s);
  for (const id of ids) if (!e.cola.includes(id) && e.actual?.id !== id) e.cola.push(id);
  if (e.activo || !e.cola.length) return;
  e.activo = true; e.hechos = 0; e.errores = 0;
  const t = tablaRecursos(s);
  void (async () => {
    try {
      while (e.cola.length) {
        const id = e.cola.shift()!;
        const r = await t.get(id).catch(() => null);
        if (!r || r.rechazado || !r.physicalPath) continue;
        e.actual = { id, nombre: r.name, leidos: 0, total: r.sizeBytes };
        try {
          const h = await calcularSha256(r.physicalPath, (l, tot) => { if (e.actual) { e.actual.leidos = l; e.actual.total = tot; } });
          const inv = deriveInventory(r.sha256, { pathExists: true, everSeen: true, computedSha256: h });
          await t.update(id, { sha256Calculado: h, hashEn: new Date().toISOString(), errorHash: null, inventory: inv.state, inventarioMotivo: inv.reason });
          e.hechos++;
        } catch (err) {
          e.errores++;
          await t.update(id, { errorHash: (err as Error).message.slice(0, 300) }).catch(() => null);
        }
      }
    } finally { e.actual = null; e.activo = false; }
  })();
}

// ---------- Utilidades ----------
const tam = (b: number) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(2)} GB` : b >= 2 ** 20 ? `${(b / 2 ** 20).toFixed(1)} MB` : b >= 1024 ? `${(b / 1024).toFixed(1)} KB` : `${b} B`);
const USO: Record<UsageState, [string, "ok" | "aviso" | "error" | "info"]> = {
  "activado-automatico": ["Automático", "ok"], "solo-manual": ["Solo manual", "info"], "en-evaluacion": ["En evaluación", "aviso"], desactivado: ["Desactivado", "info"], incompatible: ["Incompatible", "error"],
};
const INV: Record<string, [string, "ok" | "aviso" | "error" | "info"]> = { instalado: ["Instalado", "info"], verificado: ["Verificado", "ok"], faltante: ["Faltante", "error"], desconocido: ["Sin comprobar", "aviso"] };
const KIND_ES: Record<string, string> = { checkpoint: "Checkpoint", "diffusion-image": "Difusión (imagen)", "diffusion-video": "Difusión (vídeo)", audio: "Audio", lora: "LoRA", vae: "VAE", "text-encoder": "Codificador de texto", controlnet: "ControlNet", upscaler: "Ampliador", "clip-vision": "CLIP visión", "custom-node": "Nodo personalizado", workflow: "Workflow" };
const idDe = (ruta: string) => `rec-${createHash("sha1").update(ruta).digest("hex").slice(0, 16)}`;

/** No-administración (o invitado) = «no encontrado», también en POST (devuelve 404 directo, no redirección). */
function noEncontrado(c: Ctx, p: Peticion): Respuesta {
  if (p.ruta.startsWith("/api/")) return json({ error: "No encontrado." }, 404);
  return pagina(c.v, { titulo: "No encontrado", activa: "", cuerpo: `<p>Esta página no existe. <a href="/">Volver al inicio</a>.</p>`, estado: 404 });
}
const esAdmin = (c: Ctx) => c.v.usuario?.rol === "admin";

function kindDe(cl: Clasificacion): ResourceKind {
  switch (cl.tipo) {
    case "lora": return "lora"; case "vae": return "vae"; case "text_encoder": return "text-encoder"; case "controlnet": return "controlnet";
    case "upscaler": return "upscaler"; case "clip_vision": return "clip-vision";
    case "diffusion_model": return cl.arquitectura === "wan" ? "diffusion-video" : "diffusion-image";
    default: return "checkpoint";
  }
}
function formatoDe(ext: string, cl: Clasificacion): ResourceFormat {
  if (ext === ".safetensors") return "safetensors"; if (ext === ".gguf") return "gguf"; if (ext === ".ckpt") return "ckpt"; if (ext === ".pt" || ext === ".pth") return "pt";
  return cl.formato === "pickle" ? "pickle" : "otro";
}

// ---------- Raíces autorizadas (varias carpetas) ----------
type FilaRaices = { id: string; rutas: string[]; ultimo: ResumenEscaneo | null; actualizadoEn: string };
type ResumenEscaneo = {
  en: string; nuevos: number; actualizados: number; rechazados: number; faltantes: number; omitidos: number; workflows: number; truncado: boolean;
  cancelado: boolean; tiempoAgotado: boolean; archivos: number; duracionMs: number; avisos: string[]; porRaiz: Record<string, number>;
};
const tablaRaices = (s: Servicios): Almacen<FilaRaices> => crearAlmacenArchivo<FilaRaices>(join(s.datos, "tablas"), "raices-modelos");
const ARCHIVO_FIRMAS = "firmas-modelos.json";

async function filaRaices(s: Servicios): Promise<FilaRaices> {
  return (await tablaRaices(s).get("general")) ?? { id: "general", rutas: [], ultimo: null, actualizadoEn: "" };
}
async function guardarFilaRaices(s: Servicios, cambios: Partial<Omit<FilaRaices, "id">>): Promise<void> {
  const t = tablaRaices(s);
  const nueva = { ...(await filaRaices(s)), ...cambios, actualizadoEn: new Date().toISOString() };
  if (await t.get("general")) await t.update("general", nueva); else await t.insert(nueva);
}
/** Carpetas adicionales guardadas (sin la clave antigua `carpetaModelos`). */
export async function raicesAdicionales(s: Servicios): Promise<string[]> { return (await filaRaices(s)).rutas; }
/** Lista efectiva de raíces: `carpetaModelos` primero (compatibilidad) + las adicionales, sin repetidas. */
export async function raicesEfectivas(s: Servicios): Promise<string[]> {
  // Las ubicaciones registradas y CONECTADAS (multidisco) se suman al final; las desconectadas se omiten sin error (ver escanear).
  const g = s.modelosMultidisco.gestor;
  const deUbicaciones: string[] = [];
  for (const u of await g.listar()) if ((await g.sondear(u)).estado === "conectada") deUbicaciones.push(u.ruta);
  return combinarRaices((await s.ajustes()).carpetaModelos, [...(await raicesAdicionales(s)), ...deUbicaciones]);
}
/** Guarda las raíces adicionales (una por línea). Cada una se valida (absoluta, existente, carpeta, sin UNC ni «C:foo», realpath). */
export async function guardarRaicesAdicionales(s: Servicios, texto: string): Promise<{ guardadas: number; errores: string[] }> {
  const { validas, errores } = await validarListaRaices(texto);
  if (errores.length && !validas.length && texto.trim()) return { guardadas: 0, errores };
  const principal = (await s.ajustes()).carpetaModelos?.trim();
  await guardarFilaRaices(s, { rutas: validas.filter((r) => r !== principal) });
  return { guardadas: validas.length, errores };
}

// ---------- Escaneo (límites, cancelable) ----------
type EstadoEscaneo = { activo: boolean; ctrl: AbortController | null; archivos: number; ruta: string; desde: number };
const escaneos = new WeakMap<Servicios, EstadoEscaneo>();
const estadoEscaneo = (s: Servicios): EstadoEscaneo => { let e = escaneos.get(s); if (!e) { e = { activo: false, ctrl: null, archivos: 0, ruta: "", desde: 0 }; escaneos.set(s, e); } return e; };

const KIND_POR_CLASE: Partial<Record<ClaseModelo, ResourceKind>> = { audio: "audio", restaurador: "upscaler", workflow: "workflow", "asistente-local": "text-encoder", "modelo-video": "diffusion-video" };
const kindFinal = (base: ResourceKind, u: ClasificacionUniversal | null): ResourceKind => (u && KIND_POR_CLASE[u.clase]) || base;
const camposUniversales = (u: ClasificacionUniversal, raiz: string, rutaRelativa: string) => ({
  raiz, rutaRelativa, clase: u.clase, evidenciaClase: u.evidenciaClase, familiaId: u.familia.id, familiaEtiqueta: u.familia.etiqueta, evidenciaFamilia: u.familia.evidencia,
  familiaVerificada: u.familia.verificado, variantes: u.variantes, cuantizacionEtiqueta: u.cuantizacion.etiqueta, dependenciasTexto: u.dependencias,
  soloPistaDebil: u.soloPistaDebil, avisosUniversal: u.avisos.slice(0, 12), workflow: null as Recurso["workflow"],
});

async function escanear(c: Ctx): Promise<ResumenEscaneo> {
  const est = estadoEscaneo(c.s);
  if (est.activo) throw new ErrorHttp(409, "Ya hay un escaneo en marcha. Espera a que termine o cancélalo.");
  const comprobacion = await c.s.modelosMultidisco.vigilante.tick(); // reasocia discos que cambiaron de letra y sincroniza el inventario
  const configuradas = await raicesEfectivas(c.s);
  const ubicacionesTodas = await c.s.ubicaciones.listar();
  if (!configuradas.length && !ubicacionesTodas.length) throw new ErrorHttp(400, "No hay carpeta de modelos configurada. Indícala en Configuración.");
  const raices: string[] = []; const avisos: string[] = [...(comprobacion?.avisos ?? [])];
  for (const u of ubicacionesTodas) {
    const e = c.s.ubicaciones.ultimoEstado(u.id);
    if (e && e.estado !== "conectada") avisos.push(`La ubicación «${u.etiqueta}» no está conectada (${e.estado === "sin-permiso" ? "sin permiso" : "desconectada"}): no se escanea y sus modelos quedan como desconectados; no se borra nada.`);
  }
  for (const r of configuradas) {
    const v = await validarRaiz(r);
    if (v.ok) raices.push(v.real); else avisos.push(`Raíz ignorada «${r.slice(0, 60)}»: ${v.motivo}`);
  }
  if (!raices.length && ubicacionesTodas.length && !configuradas.length) { await guardarFilaRaices(c.s, { ultimo: null }); throw new ErrorHttp(409, `Ninguna ubicación está conectada. ${avisos[0] ?? ""}`.trim()); }
  if (!raices.length) throw new ErrorHttp(400, avisos[0] ?? "Ninguna carpeta de modelos es válida.");
  est.activo = true; est.ctrl = new AbortController(); est.archivos = 0; est.ruta = ""; est.desde = Date.now();
  try {
    const firmas = await cargarFirmasUsuario(join(c.s.datos, ARCHIVO_FIRMAS));
    if (firmas.errores.length) avisos.push(`Firmas del usuario ignoradas: ${firmas.errores[0]}`);
    const workflows = new Map<string, { real: string; tamano: number; mtimeMs: number; raiz: string; info: InfoWorkflow }>();
    let jsonLeidos = 0;
    const inv = await escanearInventario({
      raices, hash: "ninguno", profundidadMax: 8, maxArchivos: 5000, tiempoMaxMs: MAX_TIEMPO_ESCANEO_MS, signal: est.ctrl.signal,
      onProgreso: (e) => { est.archivos = e.archivos; est.ruta = e.ruta; },
      enriquecer: ({ ruta, lectura, clasificacion }) => clasificarUniversal(lectura, clasificacion, { ruta, firmasUsuario: firmas.firmas as Firma[] }),
      procesadorExtra: {
        extensiones: [".json"],
        procesar: async (i) => {
          if (jsonLeidos++ >= 3000 || workflows.has(i.real)) return;
          const info = await leerWorkflow(i.real);
          if (info && info.formato !== "no-workflow") workflows.set(i.real, { real: i.real, tamano: i.tamano, mtimeMs: i.mtimeMs, raiz: i.raiz, info });
        },
      },
    });
    avisos.push(...inv.avisos.slice(0, 6));
    const t = tablaRecursos(c.s);
    const ahora = new Date().toISOString();
    const previos = new Map((await t.list()).map((r) => [r.id, r]));
    const vistos = new Set<string>();
    const out: ResumenEscaneo = { en: ahora, nuevos: 0, actualizados: 0, rechazados: 0, faltantes: 0, omitidos: inv.omitidos.length, workflows: workflows.size, truncado: inv.truncado,
      cancelado: inv.cancelado && !inv.tiempoAgotado, tiempoAgotado: inv.tiempoAgotado, archivos: inv.entradas.length, duracionMs: 0, avisos, porRaiz: {} };
    const parahash: string[] = [];
    const encolar = (id: string, tamano: number) => { if (tamano <= LIMITE_HASH_AUTOMATICO) parahash.push(id); };

    for (const e of inv.entradas) {
      const id = idDe(e.ruta);
      if (vistos.has(id)) continue;
      vistos.add(id);
      out.porRaiz[e.raiz] = (out.porRaiz[e.raiz] ?? 0) + 1;
      const rutaRelativa = relative(e.raiz, e.ruta);
      const uni = (e.extra as ClasificacionUniversal | undefined) ?? null;
      const prev = previos.get(id);
      if (prev && prev.mtimeMs === e.mtimeMs && prev.sizeBytes === e.tamano) {
        if (prev.inventory === "faltante") await t.update(id, { inventory: "instalado", inventarioMotivo: "El archivo volvió a aparecer en la carpeta." });
        if (uni) {
          // Mismo contenido: solo se refresca la clasificación universal (las firmas pudieron cambiar) si hay diferencias.
          const nuevo = camposUniversales(uni, e.raiz, rutaRelativa);
          const kind = kindFinal(prev.kind, uni);
          if (JSON.stringify([nuevo, kind]) !== JSON.stringify([{ raiz: prev.raiz, rutaRelativa: prev.rutaRelativa, clase: prev.clase, evidenciaClase: prev.evidenciaClase, familiaId: prev.familiaId, familiaEtiqueta: prev.familiaEtiqueta, evidenciaFamilia: prev.evidenciaFamilia, familiaVerificada: prev.familiaVerificada, variantes: prev.variantes, cuantizacionEtiqueta: prev.cuantizacionEtiqueta, dependenciasTexto: prev.dependenciasTexto, soloPistaDebil: prev.soloPistaDebil, avisosUniversal: prev.avisosUniversal, workflow: prev.workflow ?? null }, prev.kind])) {
            await t.update(id, { ...nuevo, kind });
          }
        }
        if (!prev.rechazado && !prev.sha256Calculado) encolar(id, e.tamano);
        continue;
      }
      const cl = await clasificarArchivo(e.ruta);
      const ext = extname(e.ruta).toLowerCase();
      const rechazado = !cl.seguro ? (cl.formato === "pickle" ? `Formato inseguro (${ext}): puede ejecutar código al cargarse; no se abre. Convierte el modelo a safetensors desde una fuente de confianza.` : `Cabecera no válida: ${cl.aviso ?? "no se puede leer"}`) : null;
      const memoria = rechazado ? null : Math.ceil(e.tamano / 2 ** 20);
      const extras = {
        nombreArchivo: basename(e.ruta), rutaRelativa, mtimeMs: e.mtimeMs, confianza: cl.confianza, motivos: cl.motivos, detalle: cl.detalle, aviso: cl.aviso,
        requiereRevision: cl.requiereRevision || cl.tipo === "desconocido", lora: cl.lora, cuantizacion: cl.cuantizacion, rechazado,
        sha256Calculado: null, hashEn: null, errorHash: null, inventarioMotivo: "El archivo existe; el hash aún no se ha calculado.", escaneadoEn: ahora,
        ...(uni ? camposUniversales(uni, e.raiz, rutaRelativa) : { raiz: e.raiz }),
      };
      const kind = kindFinal(kindDe(cl), uni);
      if (prev) {
        // Contenido cambiado: se reclasifica, se invalida el hash (tamaño+mtime son la clave de la caché) y lo activado vuelve a evaluación.
        await t.update(id, { ...extras, kind, architecture: cl.arquitectura === "desconocida" ? null : cl.arquitectura, format: formatoDe(ext, cl), sizeBytes: e.tamano,
          memory: { estimatedMB: memoria, measuredMB: null }, inventory: "instalado", usage: rechazado ? "incompatible" : prev.usage === "activado-automatico" ? "en-evaluacion" : prev.usage });
        out.actualizados++;
      } else {
        const base0 = fromIdentified({ kind, architecture: cl.arquitectura === "desconocida" ? null : cl.arquitectura, baseModel: null, format: formatoDe(ext, cl), sha256: null, sizeBytes: e.tamano, paths: [e.ruta], confidence: cl.confianza === "alto" ? 0.9 : cl.confianza === "medio" ? 0.6 : 0.3 },
          { id, name: basename(e.ruta, extname(e.ruta)), version: "1", source: { origin: "carpeta-local", url: null, retrievedAt: ahora }, license: null });
        await t.insert({ ...base0, ...extras, memory: { estimatedMB: memoria, measuredMB: null }, inventory: "instalado", usage: rechazado ? "incompatible" : "en-evaluacion" });
        out.nuevos++;
      }
      if (rechazado) out.rechazados++; else encolar(id, e.tamano);
    }

    // Workflows JSON (formato UI o API detectado sin ejecutar nada).
    for (const w of workflows.values()) {
      const id = idDe(w.real);
      vistos.add(id);
      out.porRaiz[w.raiz] = (out.porRaiz[w.raiz] ?? 0) + 1;
      const prev = previos.get(id);
      const detalleWf = { formato: w.info.formato, nNodos: w.info.nNodos, tiposNodos: w.info.tiposNodos, modelosReferenciados: w.info.modelosReferenciados };
      const extras = {
        nombreArchivo: basename(w.real), rutaRelativa: relative(w.raiz, w.real), mtimeMs: w.mtimeMs, confianza: "alto", motivos: [`JSON de workflow de ComfyUI (formato ${w.info.formato === "ui" ? "interfaz" : "API"}), ${w.info.nNodos} nodos`], detalle: null, aviso: null,
        requiereRevision: false, lora: null, cuantizacion: null, rechazado: null, sha256Calculado: null, hashEn: null, errorHash: null,
        inventarioMotivo: "El archivo existe; el hash aún no se ha calculado.", escaneadoEn: ahora, raiz: w.raiz, clase: "workflow" as ClaseModelo,
        evidenciaClase: "estructura del JSON (nodes / class_type)", familiaId: null, familiaEtiqueta: `Workflow ${w.info.formato === "ui" ? "(interfaz)" : "(API)"}`, evidenciaFamilia: null as string | null,
        familiaVerificada: false, variantes: [], cuantizacionEtiqueta: "—", dependenciasTexto: [...w.info.modelosReferenciados.map((m) => `Modelo: ${m}`), ...w.info.tiposNodos.slice(0, 40).map((n) => `Nodo: ${n}`)], soloPistaDebil: false,
        avisosUniversal: w.info.avisos, workflow: detalleWf,
      };
      if (prev && prev.mtimeMs === w.mtimeMs && prev.sizeBytes === w.tamano) {
        if (prev.inventory === "faltante") await t.update(id, { inventory: "instalado", inventarioMotivo: "El archivo volvió a aparecer en la carpeta." });
        if (!prev.sha256Calculado) parahash.push(id);
        continue;
      }
      if (prev) { await t.update(id, { ...extras, kind: "workflow", sizeBytes: w.tamano, inventory: "instalado" }); out.actualizados++; } else {
        const base0 = fromIdentified({ kind: "workflow", architecture: null, baseModel: null, format: "json", sha256: null, sizeBytes: w.tamano, paths: [w.real], confidence: 0.9 },
          { id, name: basename(w.real, extname(w.real)), version: "1", source: { origin: "carpeta-local", url: null, retrievedAt: ahora }, license: null });
        await t.insert({ ...base0, ...extras, memory: { estimatedMB: null, measuredMB: null }, inventory: "instalado", usage: "en-evaluacion" });
        out.nuevos++;
      }
      parahash.push(id);
    }

    // Faltantes: se comprueba la existencia REAL del archivo (un escaneo cancelado o truncado no marca como faltante lo que sigue en disco).
    for (const r of previos.values()) {
      if (vistos.has(r.id) || !r.physicalPath) continue;
      // Si TODA su carpeta raíz no es accesible (disco desconectado), no es un archivo borrado: se deja como está (el estado «desconectado»
      // lo da la ubicación) y no se marca «faltante» ni se desactiva nada.
      if (r.raiz && !(await access(r.raiz).then(() => true, () => false))) continue;
      const existe = await access(r.physicalPath).then(() => true, () => false);
      if (!existe && r.inventory !== "faltante") {
        const inv2 = deriveInventory(r.sha256, { pathExists: false, everSeen: true, computedSha256: null });
        await t.update(r.id, { inventory: inv2.state, inventarioMotivo: inv2.reason, usage: r.usage === "activado-automatico" ? "desactivado" : r.usage });
        out.faltantes++;
      }
    }
    // Multidisco: cada recurso queda ligado a su ubicación (id + ruta relativa, no solo la ruta absoluta).
    const ubicRaiz = new Map<string, string>();
    for (const u of ubicacionesTodas) { const v = await validarRaiz(u.ruta); if (v.ok) ubicRaiz.set(v.real, u.id); }
    if (ubicRaiz.size) for (const r of await t.list()) if (r.raiz && ubicRaiz.has(r.raiz) && r.ubicacionId !== ubicRaiz.get(r.raiz)) await t.update(r.id, { ubicacionId: ubicRaiz.get(r.raiz)! });
    await c.s.modelosMultidisco.sincronizarInventario();
    out.duracionMs = Date.now() - est.desde;
    await guardarFilaRaices(c.s, { ultimo: out });
    lanzarHash(c.s, parahash);
    return out;
  } finally { est.activo = false; est.ctrl = null; }
}

function duplicados(rows: Recurso[]): Map<string, Recurso[]> {
  const m = new Map<string, Recurso[]>();
  for (const r of rows) if (r.sha256Calculado && !r.rechazado) m.set(r.sha256Calculado, [...(m.get(r.sha256Calculado) ?? []), r]);
  for (const [k, v] of m) if (v.length < 2) m.delete(k);
  return m;
}
const gruposDe = (r: Recurso, d: Map<string, Recurso[]>) => (r.sha256Calculado ? (d.get(r.sha256Calculado) ?? []).filter((x) => x.id !== r.id) : []);

function motivoNoActivar(r: Recurso, a: UsageState): string | null {
  if (a !== "activado-automatico" && a !== "solo-manual") return null;
  if (r.rechazado) return `No se puede activar: ${r.rechazado}`;
  if (r.inventory === "faltante") return "El archivo ya no está en disco.";
  if (r.requiereRevision) return "El tipo no se identificó con seguridad: revisa y fija el tipo en «Datos» antes de activarlo.";
  if (a === "activado-automatico") {
    if (!r.sha256Calculado) return "Falta calcular el hash SHA-256 (se hace en segundo plano tras escanear o con «Calcular hash»).";
    if (!r.license) return "Registra primero la licencia: la selección automática no usa recursos sin licencia conocida.";
    const lic = checkLicense(r, { region: null, purpose: "personal", authorizations: [], now: new Date() });
    if (lic.verdict === "incompatible") return "La licencia registrada no permite el uso personal.";
  }
  return null;
}

const guardarYVolver = (ruta: string, texto: string) => volver(ruta, "ok", texto);
async function cargarRecurso(c: Ctx, p: Peticion): Promise<Recurso | null> { return tablaRecursos(c.s).get(p.params.id); }

function celdaEstado(r: Recurso, dup: boolean, multi?: VistaEstado) {
  const [u, tu] = USO[r.usage]; const [i, ti] = INV[r.inventory] ?? INV.desconocido;
  const disco = multi && r.ubicacionId && multi.estado !== "disponible" ? ` ${insignia(ETIQUETA_ESTADO_MODELO[multi.estado], ESTADO_MOD[multi.estado])}` : multi?.estado === "disponible" && r.ubicacionId ? ` ${insignia("Disponible", "ok")}` : "";
  return `${insignia(u, tu)} ${insignia(i, ti)}${disco}${r.rechazado ? " " + insignia("Rechazado", "error") : ""}${dup ? " " + insignia("Duplicado", "aviso") : ""}${r.requiereRevision && !r.rechazado ? " " + insignia("Revisar tipo", "aviso") : ""}`;
}

const dupSize = (rows: Recurso[], confirmados: Map<string, Recurso[]>): Recurso[][] => {
  const porTam = new Map<number, Recurso[]>();
  for (const r of rows) if (!r.rechazado && r.sizeBytes >= 1024 * 1024 && r.inventory !== "faltante") porTam.set(r.sizeBytes, [...(porTam.get(r.sizeBytes) ?? []), r]);
  return [...porTam.values()].filter((g) => g.length > 1 && g.some((r) => !r.sha256Calculado) && !g.every((r) => r.sha256Calculado && (confirmados.get(r.sha256Calculado)?.length ?? 0) > 1));
};
const sel = (v: string, actual: string, etiqueta: string) => `<option value="${esc(v)}"${v === actual ? " selected" : ""}>${esc(etiqueta)}</option>`;

async function tarjetaRaices(c: Ctx, rows: Recurso[]): Promise<string> {
  const raices = await raicesEfectivas(c.s);
  const est = estadoEscaneo(c.s);
  const fila = await filaRaices(c.s);
  const firmas = await cargarFirmasUsuario(join(c.s.datos, ARCHIVO_FIRMAS));
  const filas: string[] = [];
  for (const [i, r] of raices.entries()) {
    const v = await validarRaiz(r);
    const n = v.ok ? rows.filter((x) => x.raiz === v.real).length : 0;
    filas.push(`<tr><td><code>${esc(r)}</code>${i === 0 ? ` <span class="nx-pequeno">(clave «carpeta de modelos» de Configuración)</span>` : ""}</td><td>${v.ok ? insignia("Accesible", "ok") : insignia("No válida", "error") + `<div class="nx-pequeno">${esc(v.motivo)}</div>`}</td><td>${n}</td></tr>`);
  }
  const u = fila.ultimo;
  const ultimo = u ? `<p class="nx-pequeno">Último escaneo ${esc(fecha(u.en))}: ${u.archivos} archivos de modelo, ${u.workflows} workflows, ${u.nuevos} nuevos, ${u.actualizados} actualizados, ${u.rechazados} rechazados, ${u.faltantes} faltantes, ${u.omitidos} omitidos en ${(u.duracionMs / 1000).toFixed(1)} s${u.truncado ? " · TRUNCADO por el límite de archivos" : ""}${u.cancelado ? " · CANCELADO" : ""}${u.tiempoAgotado ? " · detenido por tiempo máximo" : ""}.</p>${u.avisos.length ? `<ul class="nx-pequeno">${u.avisos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}` : `<p class="nx-pequeno">Todavía no se ha escaneado.</p>`;
  const acciones = raices.length
    ? est.activo
      ? `<p role="status">${insignia("Escaneo en marcha", "aviso")} ${est.archivos} archivos vistos; ahora: <code>${esc(est.ruta.slice(-120))}</code></p>${botonAccion(c.v, "/modelos/escanear/cancelar", "Cancelar escaneo", { clase: "nx-boton--peligro" })}`
      : formulario(c.v, "/modelos/escanear", `<button class="nx-boton nx-boton--primario" type="submit">Volver a escanear</button>`)
    : `<p>No hay carpetas de modelos configuradas. Indícalas en <a href="/configuracion">Configuración</a> y vuelve aquí.</p>`;
  return tarjeta("Carpetas de modelos autorizadas", `${raices.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Carpeta</th><th>Estado</th><th>Recursos</th></tr></thead><tbody>${filas.join("")}</tbody></table></div>` : ""}
${acciones}${ultimo}
<p class="nx-pequeno">Solo registra los archivos donde están (no copia, mueve ni borra nada). Lee solo cabeceras; los formatos .ckpt/.pt/.pth/.bin (pickle) no se abren. Límites: 8 niveles de carpetas, 5000 archivos y ${MAX_TIEMPO_ESCANEO_MS / 60000} minutos por escaneo. Las carpetas se editan en <a href="/configuracion">Configuración</a>.</p>
<p class="nx-pequeno">Firmas propias (<code>${ARCHIVO_FIRMAS}</code> en la carpeta de datos): ${firmas.existe ? (firmas.errores.length ? `${insignia("Archivo rechazado", "error")} ${esc(firmas.errores[0])}` : `${firmas.firmas.length} cargadas`) : "ninguna (el archivo no existe; se puede crear sin reconstruir el programa)"}.</p>`);
}

async function paginaLista(c: Ctx, p: Peticion): Promise<Respuesta> {
  const rows = (await tablaRecursos(c.s).list()).sort((x, y) => x.name.localeCompare(y.name));
  const dup = duplicados(rows);
  const q = (p.query.get("q") ?? "").trim().toLowerCase().slice(0, 80);
  const tipo = p.query.get("tipo") ?? "";
  const clase = CLASES_MODELO.find((k) => k === p.query.get("clase")) ?? "";
  const inv = ["instalado", "verificado", "faltante"].find((k) => k === p.query.get("inv")) ?? "";
  const soloDup = p.query.get("dup") === "1";
  const raices = await raicesEfectivas(c.s);
  const raizSel = p.query.get("raiz") ?? "";
  const raizReal = raizSel !== "" && /^\d{1,2}$/.test(raizSel) && raices[Number(raizSel)] ? (await validarRaiz(raices[Number(raizSel)]))  : null;
  const filtradas = rows.filter((r) => (!q || r.name.toLowerCase().includes(q) || r.rutaRelativa.toLowerCase().includes(q)) && (!tipo || r.kind === tipo) && (!clase || r.clase === clase)
    && (!inv || r.inventory === inv) && (!soloDup || gruposDe(r, dup).length > 0) && (raizSel === "" || (raizReal?.ok === true && r.raiz === raizReal.real)));
  const e = estadoHash(c.s);
  const motor = await c.s.motor.estado().catch(() => null);
  const pend = !motor || !motor.comfy.ok ? pendiente("ComfyUI no está disponible: aquí solo se cataloga y verifica lo que hay en disco.", "Que ComfyUI cargue estos modelos y que las pruebas de generación funcionen queda pendiente de validación en el PC con GPU.") : "";
  const estMod = await estadoPorRegistro(c.s);
  const fila = (r: Recurso) => `<tr><td><a href="/modelos/${esc(r.id)}">${esc(r.name)}</a><div class="nx-pequeno">${esc(r.rutaRelativa)}</div></td><td>${esc(r.clase ? ETIQUETA_CLASE[r.clase] : KIND_ES[r.kind] ?? r.kind)}</td><td>${esc(r.familiaEtiqueta && r.familiaId ? r.familiaEtiqueta : r.architecture ? ETIQUETAS_ARQUITECTURA[r.architecture as ArquitecturaId] ?? r.architecture : "—")}${r.familiaId && r.evidenciaFamilia ? `<div class="nx-pequeno">${esc(r.evidenciaFamilia)} · sin verificar con archivo real</div>` : ""}${r.variantes?.length ? `<div class="nx-pequeno">${esc(r.variantes.map((v) => `${v.etiqueta}${v.evidencia.startsWith("solo nombre") ? " (débil)" : ""}`).join(", "))}</div>` : ""}</td><td>${esc(r.format)}${r.cuantizacionEtiqueta && r.cuantizacionEtiqueta !== "—" ? `<div class="nx-pequeno">${esc(r.cuantizacionEtiqueta)}</div>` : ""}</td><td>${tam(r.sizeBytes)}</td><td>${celdaEstado(r, gruposDe(r, dup).length > 0, estMod(r))}</td></tr>`;
  // Agrupado por raíz y, dentro, por clase.
  const porRaiz = new Map<string, Recurso[]>();
  for (const r of filtradas) porRaiz.set(r.raiz ?? "", [...(porRaiz.get(r.raiz ?? "") ?? []), r]);
  const claseOrden = (k: string | undefined) => { const i = CLASES_MODELO.indexOf((k ?? "desconocido") as ClaseModelo); return i < 0 ? 99 : i; };
  const secciones = [...porRaiz.entries()].map(([raiz, lista]) => {
    const porClase = new Map<string, Recurso[]>();
    for (const r of lista) porClase.set(r.clase ?? "desconocido", [...(porClase.get(r.clase ?? "desconocido") ?? []), r]);
    const cuerpoClases = [...porClase.entries()].sort((a, b) => claseOrden(a[0]) - claseOrden(b[0])).map(([k, l]) => `<tr class="nx-grupo"><th colspan="6" scope="colgroup">${esc(ETIQUETA_CLASE[k as ClaseModelo] ?? k)} (${l.length})</th></tr>${l.map(fila).join("")}`).join("");
    return `<h3>${raiz ? `<code>${esc(raiz)}</code>` : "Sin carpeta registrada (vuelve a escanear)"} <span class="nx-pequeno">(${lista.length})</span></h3><div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Nombre</th><th>Clase</th><th>Familia (evidencia)</th><th>Formato / cuantización</th><th>Tamaño</th><th>Estado</th></tr></thead><tbody>${cuerpoClases}</tbody></table></div>`;
  }).join("");
  const grupos = [...dup.values()];
  const candidatos = dupSize(rows, dup);
  const tarjetaDup = (grupos.length || candidatos.length)
    ? tarjeta(`Duplicados (${grupos.length} confirmados, ${candidatos.length} posibles)`, `${grupos.map((g) => `<p><strong>Mismo SHA-256</strong> ${tam(g[0].sizeBytes)}: ${g.map((x) => `<a href="/modelos/${esc(x.id)}">${esc(x.rutaRelativa)}</a>`).join(", ")}</p>`).join("")}
${candidatos.map((g) => `<p>${insignia("Posible", "aviso")} Mismo tamaño (${tam(g[0].sizeBytes)}): ${g.map((x) => `<a href="/modelos/${esc(x.id)}">${esc(x.rutaRelativa)}</a>${x.sha256Calculado ? "" : " (sin hash)"}`).join(", ")}</p>`).join("")}
${candidatos.length ? botonAccion(c.v, "/modelos/hash-candidatos", "Calcular SHA-256 de los posibles duplicados") : ""}<p class="nx-pequeno">Nunca se borra ni se mueve nada: decide tú qué copia conservar. Mismo tamaño no prueba que sean iguales; el SHA-256 sí.</p>`)
    : "";
  const cuerpo = `<link rel="stylesheet" href="/estatico/modelos.css"><script src="/estatico/modelos.js" defer></script>
${pend}
<p><a href="/modelos/descargas">Descargas de modelos</a> · <a href="/modelos/ubicaciones">Ubicaciones</a></p>
${await tarjetaRaices(c, rows)}
${tarjetaResumenUbicaciones(c, (await filasUbicaciones(c, false)).filas)}
<section class="nx-tarjeta" id="hash-panel" data-hash-panel ${e.activo ? 'data-activo="1"' : ""}><h2>Cálculo de hash (SHA-256)</h2><p data-hash-texto role="status">${e.activo ? "Calculando…" : "Sin cálculos en curso."}</p><progress data-hash-barra max="100" value="0" aria-label="Progreso del hash"></progress><p class="nx-pequeno">Se calcula solo para archivos de hasta ${LIMITE_HASH_AUTOMATICO / 2 ** 20} MB; los mayores, bajo demanda desde su ficha. Una caché por tamaño y fecha evita recalcular lo que no cambió.</p></section>
${tarjeta("Instalado no es verificado", `<p class="nx-pequeno">${insignia("Instalado", "info")} el archivo existe en una carpeta autorizada. ${insignia("Verificado", "ok")} su SHA-256 coincide con el publicado por el autor (lo pegas tú). Además, ninguna familia detectada está verificada con un archivo real: «nombres de tensores» y «metadatos» son indicios; «solo nombre de archivo (débil)» es una pista y no demuestra compatibilidad.</p>`)}
${tarjeta(`Catálogo (${filtradas.length} de ${rows.length})`, `<form method="get" action="/modelos" class="nx-fila"><label>Buscar <input name="q" value="${esc(q)}" maxlength="80"></label>
<label>Clase <select name="clase"><option value="">Todas</option>${CLASES_MODELO.map((k) => sel(k, clase, ETIQUETA_CLASE[k])).join("")}</select></label>
<label>Carpeta <select name="raiz"><option value="">Todas</option>${raices.map((r, i) => sel(String(i), raizSel, r.slice(-60))).join("")}</select></label>
<label>Estado <select name="inv"><option value="">Cualquiera</option>${sel("instalado", inv, "Instalado")}${sel("verificado", inv, "Verificado")}${sel("faltante", inv, "Faltante")}</select></label>
<label>Tipo (catálogo) <select name="tipo"><option value="">Todos</option>${RESOURCE_KINDS.map((k) => sel(k, tipo, KIND_ES[k])).join("")}</select></label>
<label class="nx-casilla"><input type="checkbox" name="dup" value="1"${soloDup ? " checked" : ""}> Solo duplicados</label><div class="nx-acciones"><button class="nx-boton" type="submit">Filtrar</button></div></form>
${filtradas.length ? secciones : `<div class="nx-vacio-grande">${rows.length ? "Ningún recurso coincide con el filtro." : "Todavía no hay recursos en el catálogo. Escanea las carpetas de modelos para importarlos."}</div>`}`)}
${tarjetaDup}`;
  return pagina(c.v, { titulo: "Modelos y LoRA", activa: "modelos", cuerpo });
}

const CONF: Record<string, "ok" | "aviso"> = { alta: "ok", media: "aviso", baja: "aviso" };
/** Relee la cabecera del archivo (dentro de alguna raíz autorizada) y la clasifica con lib/lab/modelos. Nunca abre pickle. */
async function analisisDetallado(c: Ctx, rec: Recurso): Promise<string | null> {
  const raices = await raicesEfectivas(c.s);
  if (!raices.length || !rec.physicalPath) return null;
  let r: ResultadoClasificacion;
  try {
    const ruta = await validarRutaServidor(rec.physicalPath, { raices });
    r = clasificar(await leerCabecera(ruta));
  } catch (e) {
    return `<p class="nx-texto-2">No se pudo releer la cabecera: ${esc((e as Error).message)}</p>`;
  }
  const fila = (t: string, v: string, conf: string, ev: string[], cand?: string[]) => `<dt>${esc(t)}</dt><dd>${esc(v === "pendiente" ? "pendiente (sin evidencia suficiente)" : v)} ${insignia(`confianza ${conf}`, CONF[conf] ?? "aviso")}${cand?.length ? `<div class="nx-pequeno">Candidatas: ${esc(cand.join(", "))}</div>` : ""}${ev.length ? `<div class="nx-pequeno">${esc(ev.slice(0, 4).join("; "))}</div>` : ""}</dd>`;
  return `<dl class="nx-datos">${fila("Tipo", r.tipo.valor, r.tipo.confianza, r.tipo.evidencia, r.tipo.candidatas)}${fila("Familia", r.familia.valor, r.familia.confianza, r.familia.evidencia, r.familia.candidatas)}${fila("Precisión", r.precision.etiqueta, r.precision.confianza, r.precision.evidencia)}
<dt>Parámetros</dt><dd>${r.parametros.valor === null ? "sin estimar" : `${(r.parametros.valor / 1e9).toFixed(2)} miles de millones`} <span class="nx-pequeno">(${esc(r.parametros.nota)})</span></dd></dl>${r.avisos.length ? `<ul class="nx-pequeno">${r.avisos.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}<p class="nx-pequeno">Firmas heurísticas por nombres y formas de tensores: verificadas solo con cabeceras sintéticas, no con modelos reales.</p>`;
}

const lista = (xs: string[]) => (xs.length ? `<ul class="nx-pequeno">${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "");
function fichaUniversal(r: Recurso): string {
  if (!r.clase) return "";
  const v = r.variantes ?? [];
  const wf = r.workflow;
  const cuerpo = `<dl class="nx-datos"><dt>Clase</dt><dd>${esc(ETIQUETA_CLASE[r.clase])} <span class="nx-pequeno">· evidencia: ${esc(r.evidenciaClase ?? "—")}</span></dd>
<dt>Familia</dt><dd>${esc(r.familiaEtiqueta ?? "sin determinar")} ${r.familiaId ? insignia(r.evidenciaFamilia ?? "sin evidencia", r.evidenciaFamilia === "nombres de tensores" ? "info" : "aviso") : ""} ${insignia(r.familiaVerificada ? "Verificada con archivo real" : "Sin verificar con archivo real", r.familiaVerificada ? "ok" : "aviso")}</dd>
${v.length ? `<dt>Variantes</dt><dd>${v.map((x) => `${esc(x.etiqueta)} ${insignia(x.evidencia, x.evidencia.startsWith("solo nombre") ? "aviso" : "info")}${x.origen === "usuario" ? " " + insignia("firma propia", "info") : ""}${x.nota ? `<div class="nx-pequeno">${esc(x.nota)}</div>` : ""}`).join("<br>")}</dd>` : ""}
<dt>Cuantización</dt><dd>${esc(r.cuantizacionEtiqueta ?? "—")}</dd>
<dt>Dependencias</dt><dd>${r.dependenciasTexto?.length ? lista(r.dependenciasTexto.slice(0, 60)) : "Ninguna conocida."}</dd>
${wf ? `<dt>Workflow</dt><dd>Formato ${wf.formato === "ui" ? "interfaz (UI)" : "API"}, ${wf.nNodos} nodos. No se ejecuta nada: solo se lee la estructura.</dd>` : ""}</dl>${r.soloPistaDebil ? `<p class="nx-pequeno">${insignia("Pista débil", "aviso")} La clasificación descansa en el nombre o la carpeta, no en el contenido: revísala a mano.</p>` : ""}${lista((r.avisosUniversal ?? []).slice(0, 8))}`;
  return tarjeta("Clasificación universal", cuerpo);
}

async function paginaFicha(c: Ctx, p: Peticion): Promise<Respuesta> {
  const r = await cargarRecurso(c, p);
  if (!r) return noEncontrado(c, p);
  const todas = await tablaRecursos(c.s).list();
  const dup = gruposDe(r, duplicados(todas));
  const id = esc(r.id); const ruta = `/modelos/${r.id}`;
  const arqSel = (p.query.get("arq") ?? r.architecture ?? "sdxl");
  const regionSel = (REGIONES.includes(p.query.get("region") as Region) ? p.query.get("region") : null) as Region | null;
  const uso = p.query.get("uso") === "commercial" ? "commercial" : "personal";
  const motor = await c.s.motor.estado().catch(() => null);
  const vram = motor && Array.isArray(motor.gpu) ? (motor.gpu[0]?.vramLibreMB ?? null) : null;
  const target: CompatTarget = { architecture: arqSel, baseModel: null, acceptedFormats: [], installedNodes: {}, installedResourceIds: todas.map((x) => x.id), availableMemoryMB: vram, license: { region: regionSel, purpose: uso, authorizations: [], now: new Date() } };
  const comp = checkCompatibility(r, target);
  const compHtml = `<p>${insignia(comp.verdict === "compatible" ? "Compatible" : comp.verdict === "incompatible" ? "Incompatible" : "No verificable", comp.verdict === "compatible" ? "ok" : comp.verdict === "incompatible" ? "error" : "aviso")}</p>
${comp.explanations.length ? `<ul>${comp.explanations.map((x) => `<li><strong>${esc(x.motivo)}</strong> ${esc(x.remedio)}</li>`).join("")}</ul>` : ""}${comp.warnings.length ? `<ul class="nx-pequeno">${comp.warnings.map((w) => `<li>${esc(w)}</li>`).join("")}</ul>` : ""}${vram === null ? `<p class="nx-pequeno">Sin GPU detectada: la memoria disponible no se ha comprobado (pendiente de validación en el PC).</p>` : ""}`;
  const l = r.license;
  const conflictos = todas.filter((x) => r.conflictsWith.includes(x.id) || x.conflictsWith.includes(r.id));
  const otros = todas.filter((x) => x.id !== r.id && !conflictos.some((y) => y.id === x.id));
  const mem = effectiveMemoryMB(r);
  const btnUso = (a: UsageState, t: string) => r.usage === a ? "" : botonAccion(c.v, `${ruta}/uso`, t, { campos: { destino: a } });
  const datos = `<dl class="nx-datos"><dt>Archivo</dt><dd><code>${esc(r.rutaRelativa)}</code></dd><dt>Tamaño</dt><dd>${tam(r.sizeBytes)}</dd><dt>Formato</dt><dd>${esc(r.format)}${r.cuantizacion ? ` · ${esc(r.cuantizacion)}` : ""}</dd>
<dt>Arquitectura</dt><dd>${esc(r.architecture ? ETIQUETAS_ARQUITECTURA[r.architecture as ArquitecturaId] ?? r.architecture : "desconocida")} (confianza ${esc(r.confianza)})</dd>
${r.lora ? `<dt>LoRA</dt><dd>rango ${esc(r.lora.rango ?? "?")}, alfa ${esc(r.lora.alfa ?? "?")}${r.lora.variante ? ` · ${esc(r.lora.variante)}` : ""}</dd>` : ""}
<dt>Por qué esta clasificación</dt><dd>${esc(r.motivos.join("; ") || "—")}</dd>
<dt>Inventario</dt><dd>${celdaEstado(r, dup.length > 0, (await estadoPorRegistro(c.s))(r))}<div class="nx-pequeno">${esc(r.inventarioMotivo)}</div></dd>
<dt>SHA-256</dt><dd><code class="nx-hash">${esc(r.sha256Calculado ?? "sin calcular")}</code>${r.errorHash ? `<div class="nx-pequeno">Error: ${esc(r.errorHash)}</div>` : ""}</dd>
<dt>Memoria</dt><dd>${mem === null ? "sin estimación" : `${mem} MB (${r.memory.measuredMB !== null ? "medida" : "estimada por el tamaño del archivo; no medida"})`}</dd></dl>`;
  const analisis = r.rechazado || r.clase === "workflow" ? null : await analisisDetallado(c, r);
  const rech = r.rechazado ? `<div class="nx-flash nx-flash--error" role="alert">${esc(r.rechazado)}</div>` : "";
  const dupHtml = dup.length ? `<div class="nx-flash nx-flash--aviso" role="status">Mismo contenido (hash) que: ${dup.map((x) => `<a href="/modelos/${esc(x.id)}">${esc(x.rutaRelativa)}</a>`).join(", ")}. Conviene conservar una sola copia física.</div>` : "";
  const cuerpo = `<link rel="stylesheet" href="/estatico/modelos.css"><script src="/estatico/modelos.js" defer></script>
<p><a href="/modelos">← Volver al catálogo</a></p>${rech}${dupHtml}
${tarjeta("Ficha", datos + `<div class="nx-acciones">${botonAccion(c.v, `${ruta}/hash`, "Calcular hash", { desactivado: r.rechazado ? "No se hashea un formato rechazado." : null })}${botonAccion(c.v, `${ruta}/quitar`, "Quitar del catálogo", { clase: "nx-boton--peligro", confirmar: "¿Quitar del catálogo? El archivo en disco no se borra." })}</div>`)}
${tarjetaDisponibilidad(c, r, (await estadoPorRegistro(c.s))(r), r.ubicacionId ? await c.s.modelosMultidisco.resolverModelo(r.id) : null)}
${fichaUniversal(r)}
${analisis ? tarjeta("Análisis detallado (cabecera)", analisis) : ""}
${tarjeta("Uso en la selección automática", `<p>${insignia(USO[r.usage][0], USO[r.usage][1])}</p><div class="nx-acciones">${btnUso("activado-automatico", "Activar (automático)")}${btnUso("solo-manual", "Solo manual")}${btnUso("en-evaluacion", "En evaluación")}${btnUso("desactivado", "Desactivar")}</div><p class="nx-pequeno">Automático exige: hash calculado, licencia registrada, archivo presente y tipo identificado.</p>`)}
${tarjeta("Datos", formulario(c.v, `${ruta}/datos`, `<div class="nx-form"><label>Nombre <input name="nombre" value="${esc(r.name)}" maxlength="120" required></label><label>Versión <input name="version" value="${esc(r.version)}" maxlength="40"></label>
<label>Tipo <select name="kind">${RESOURCE_KINDS.map((k) => `<option value="${k}"${k === r.kind ? " selected" : ""}>${esc(KIND_ES[k])}</option>`).join("")}</select></label>
<label>Capacidades / etiquetas (separadas por comas) <input name="capacidades" value="${esc(r.capabilities.join(", "))}" maxlength="400"></label>
<label>Memoria medida (MB, opcional) <input name="memoria" type="number" min="1" max="1000000" value="${esc(r.memory.measuredMB ?? "")}"></label>
<button class="nx-boton nx-boton--primario" type="submit">Guardar datos</button></div>`))}
${tarjeta("Licencia", `${l ? `<p><strong>${esc(l.name)}</strong> · ${l.personalUse ? "uso personal sí" : "uso personal no"} · comercial: ${esc(l.commercialUse)}${l.commercialNote ? ` (${esc(l.commercialNote)})` : ""}${l.excludedRegions.length ? ` · excluye: ${esc(l.excludedRegions.join(", "))}` : ""}${/^https?:\/\//.test(l.url) ? ` · <a href="${esc(l.url)}" rel="noreferrer noopener">texto</a>` : ""}</p><p class="nx-pequeno">Registrada a mano el ${esc(fecha(l.verifiedAt))}; Nexusjutsu no verifica el texto oficial.</p>` : `<p>${insignia("Sin licencia registrada", "aviso")}</p>`}
${formulario(c.v, `${ruta}/licencia`, `<div class="nx-form"><label>Nombre de la licencia <input name="nombre" value="${esc(l?.name ?? "")}" maxlength="120" required></label><label>Enlace al texto oficial (http/https, opcional) <input name="url" value="${esc(l?.url ?? "")}" maxlength="400"></label>
<label>Clase <select name="clase">${["open", "community", "non-commercial", "proprietary"].map((k) => `<option${l?.kind === k ? " selected" : ""}>${k}</option>`).join("")}</select></label>
<label><input type="checkbox" name="personal" value="1"${!l || l.personalUse ? " checked" : ""}> Permite uso personal</label>
<label>Uso comercial <select name="comercial">${["yes", "conditional", "no"].map((k) => `<option${l?.commercialUse === k ? " selected" : ""}>${k}</option>`).join("")}</select></label>
<label>Nota comercial <input name="nota" value="${esc(l?.commercialNote ?? "")}" maxlength="300"></label>
<fieldset><legend>Regiones excluidas</legend>${REGIONES.map((g) => `<label><input type="checkbox" name="excluida" value="${g}"${l?.excludedRegions.includes(g) ? " checked" : ""}> ${g}</label>`).join(" ")}</fieldset>
<button class="nx-boton nx-boton--primario" type="submit">Guardar licencia</button></div>`)}`)}
${tarjeta("Compatibilidad y licencia por región", `<form method="get" action="${ruta}" class="nx-fila"><label>Modelo base (arquitectura) <select name="arq">${(Object.keys(ETIQUETAS_ARQUITECTURA) as ArquitecturaId[]).filter((k) => k !== "desconocida").map((k) => `<option value="${k}"${k === arqSel ? " selected" : ""}>${esc(ETIQUETAS_ARQUITECTURA[k])}</option>`).join("")}</select></label>
<label>Región de uso <select name="region"><option value="">Sin configurar</option>${REGIONES.map((g) => `<option${g === regionSel ? " selected" : ""}>${g}</option>`).join("")}</select></label>
<label>Uso <select name="uso"><option value="personal"${uso === "personal" ? " selected" : ""}>Personal</option><option value="commercial"${uso === "commercial" ? " selected" : ""}>Comercial</option></select></label><div><button class="nx-boton" type="submit">Comprobar</button></div></form>${compHtml}`)}
${tarjeta("Conflictos", `${conflictos.length ? `<ul>${conflictos.map((x) => `<li><a href="/modelos/${esc(x.id)}">${esc(x.name)}</a> ${r.conflictsWith.includes(x.id) ? botonAccion(c.v, `${ruta}/conflicto`, "Quitar", { campos: { otro: x.id, accion: "quitar" }, clase: "nx-boton--pequeno" }) : '<span class="nx-pequeno">(lo declara el otro recurso)</span>'}</li>`).join("")}</ul>` : "<p>Sin conflictos declarados.</p>"}
${otros.length ? formulario(c.v, `${ruta}/conflicto`, `<input type="hidden" name="accion" value="añadir"><div class="nx-fila"><label>No combinar con <select name="otro">${otros.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select></label><div><button class="nx-boton" type="submit">Declarar conflicto</button></div></div>`) : ""}`)}
${tarjeta("Pruebas y valoraciones (registro manual)", `${r.tests.length ? `<ul>${r.tests.map((t) => `<li>${esc(fecha(t.at))} · ${esc(t.kind)} · ${t.passed ? "superada" : "fallida"}${t.rating ? ` · ${t.rating}/5` : ""}${t.weight !== undefined ? ` · peso ${t.weight}` : ""}${t.note ? ` · ${esc(t.note)}` : ""}</li>`).join("")}</ul>` : "<p>Sin pruebas registradas.</p>"}
<p class="nx-pequeno">Son anotaciones tuyas; este equipo no ejecuta generaciones de prueba sin ComfyUI y GPU.</p>
${formulario(c.v, `${ruta}/prueba`, `<div class="nx-form"><label>Resultado <select name="paso"><option value="1">Superada</option><option value="0">Fallida</option></select></label><label>Valoración (1–5, opcional) <input name="valoracion" type="number" min="1" max="5"></label><label>Peso probado (0–2, opcional) <input name="peso" type="number" min="0" max="2" step="0.05"></label><label>Nota <input name="nota" maxlength="300"></label><button class="nx-boton" type="submit">Registrar prueba</button></div>`)}`)}
${tarjeta("Hash esperado (verificación)", `<p class="nx-pequeno">Pega el SHA-256 publicado por el autor para comprobar que el archivo es el original.</p>${formulario(c.v, `${ruta}/esperado`, `<div class="nx-fila"><label>SHA-256 esperado <input name="sha" value="${esc(r.sha256 ?? "")}" maxlength="64" pattern="[0-9a-fA-F]{64}" required></label><div><button class="nx-boton" type="submit">Verificar</button></div></div>`)}`)}`;
  return pagina(c.v, { titulo: r.name, activa: "modelos", cuerpo });
}

// ---------- Ubicaciones (multidisco): configuración, disponibilidad y biblioteca compartida con ComfyUI / Forge Neo ----------
const ESTADO_UBIC: Record<string, [string, "ok" | "aviso" | "error"]> = { conectada: ["Conectada", "ok"], desconectada: ["Desconectada", "error"], "sin-permiso": ["Sin permiso", "aviso"] };
const ESTADO_MOD: Record<EstadoModelo, "ok" | "aviso" | "error" | "info"> = { disponible: "ok", desconectado: "error", "pendiente-de-verificar": "aviso", danado: "error", faltante: "error" };
const GIB = 2 ** 30;
const gib = (b: number) => `${(b / GIB).toFixed(2).replace(".", ",")} GiB`;
const marcadoOn = (v: string | null) => v === "1" || v === "on";

/** Estado de un registro del catálogo según su ubicación (sin tocar el disco). */
async function estadoPorRegistro(s: Servicios): Promise<(r: Recurso) => VistaEstado> {
  const g = s.modelosMultidisco.gestor;
  const ub = new Map((await g.listar()).map((u) => [u.id, u]));
  const es = g.estados();
  return (r) => estadoDeRegistro(r, r.ubicacionId ? ub.get(r.ubicacionId) : undefined, r.ubicacionId ? (es.get(r.ubicacionId) ?? undefined) : undefined);
}
const insigniaModelo = (v: VistaEstado) => `${insignia(ETIQUETA_ESTADO_MODELO[v.estado], ESTADO_MOD[v.estado])}${v.motivo && v.estado !== "disponible" ? `<div class="nx-pequeno">${esc(v.motivo)}</div>` : ""}`;

type FilaUbic = { u: UbicacionFila; est: EstadoUbicacion | null; espacio: { total: number; libre: number; volumenClave: string } | null; n: number; bytes: number };
async function filasUbicaciones(c: Ctx, refrescar = true): Promise<{ filas: FilaUbic[]; avisos: string[] }> {
  const sm = c.s.modelosMultidisco;
  const avisos: string[] = [];
  if (refrescar) { const r = await sm.vigilante.tick(); if (r) avisos.push(...r.avisos); }
  const rows = await tablaRecursos(c.s).list();
  const filas: FilaUbic[] = [];
  for (const u of await sm.gestor.listar()) {
    const est = sm.gestor.ultimoEstado(u.id);
    const propios = rows.filter((x) => x.ubicacionId === u.id);
    filas.push({ u, est, espacio: est?.estado === "conectada" ? await sm.gestor.espacio(u) : null, n: propios.length, bytes: propios.reduce((a, x) => a + (x.sizeBytes || 0), 0) });
  }
  return { filas, avisos };
}

function tablaUbicaciones(c: Ctx, filas: FilaUbic[], acciones: boolean): string {
  if (!filas.length) return `<p>Todavía no hay ubicaciones registradas. Añade una abajo (o migra las «otras carpetas» heredadas).</p>`;
  const vistos = new Set<string>();
  let total = 0, libre = 0, bytes = 0, n = 0;
  for (const f of filas) { bytes += f.bytes; n += f.n; if (f.espacio && !vistos.has(f.espacio.volumenClave)) { vistos.add(f.espacio.volumenClave); total += f.espacio.total; libre += f.espacio.libre; } }
  const cuerpo = filas.map(({ u, est, espacio, n: nm, bytes: b }) => {
    const [t, tono] = ESTADO_UBIC[est?.estado ?? "desconectada"] ?? ESTADO_UBIC.desconectada;
    const reas = u.reasociada ? `<div class="nx-pequeno">${insignia("Reasociada", "info")} ${esc(fecha(u.reasociada.en))}: de <code>${esc(u.reasociada.de)}</code> a <code>${esc(u.reasociada.a)}</code></div>` : "";
    const ident = u.uuid ? `marcador <code>${esc(u.uuid.slice(0, 8))}…</code>` : `sin marcador (${u.soloLectura ? "solo lectura" : "no confirmado"}) · volumen ${esc(u.volumen?.origen ?? "ninguna")}${u.volumen?.debil ? " (débil)" : ""}`;
    const sp = espacio ? `${gib(espacio.libre)} libres de ${gib(espacio.total)}<br>${gib(Math.max(0, espacio.total - espacio.libre))} usados` : "—";
    const extra = acciones ? `<td>${editorUbicacion(c, u)}</td>` : "";
    return `<tr><td><strong>${esc(u.etiqueta)}</strong><div class="nx-pequeno"><code>${esc(u.ruta)}</code></div>${reas}</td><td>${esc(ETIQUETA_TIPO[u.tipo])}${u.soloLectura ? ` ${insignia("Solo lectura", "info")}` : ""}<div class="nx-pequeno">prioridad ${u.prioridad}</div></td>`
      + `<td>${insignia(t, tono)}${est?.motivo ? `<div class="nx-pequeno">${esc(est.motivo)}</div>` : ""}${(est?.avisos ?? []).map((a) => `<div class="nx-pequeno">${esc(a)}</div>`).join("")}</td><td class="nx-pequeno">${ident}</td><td>${nm} · ${tam(b)}</td><td class="nx-pequeno">${sp}</td>${extra}</tr>`;
  }).join("");
  return `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Ubicación</th><th>Tipo</th><th>Estado</th><th>Identidad</th><th>Modelos</th><th>Espacio del volumen</th>${acciones ? "<th>Acciones</th>" : ""}</tr></thead><tbody>${cuerpo}</tbody></table></div>
<p class="nx-pequeno">Total de volúmenes conectados (sin contar dos veces un mismo disco): ${gib(total - libre)} usados, ${gib(libre)} libres de ${gib(total)} · ${n} modelos catalogados (${tam(bytes)}).</p>`;
}

function editorUbicacion(c: Ctx, u: UbicacionFila): string {
  const base = `/modelos/ubicaciones/${encodeURIComponent(u.id)}`;
  const tipos = TIPOS_UBICACION.map((t) => sel(t, u.tipo, ETIQUETA_TIPO[t])).join("");
  return `<details><summary>Editar</summary>${formulario(c.v, `${base}/editar`, `<div class="nx-form"><label>Etiqueta <input name="etiqueta" value="${esc(u.etiqueta)}" maxlength="80" required></label>
<label>Tipo <select name="tipo">${tipos}</select></label><label>Prioridad (menor = primero) <input name="prioridad" type="number" min="0" max="999" value="${u.prioridad}"></label>
<label class="nx-casilla"><input type="checkbox" name="soloLectura" value="1"${u.soloLectura ? " checked" : ""}> Solo lectura (no se escribe nada en ella)</label><button class="nx-boton" type="submit">Guardar</button></div>`)}
${!u.uuid && !u.soloLectura ? formulario(c.v, `${base}/marcador`, `<label class="nx-casilla"><input type="checkbox" name="confirmo" value="1" required> Confirmo que Nexusjutsu escriba <code>${MARCADOR}</code> en esta carpeta</label> <button class="nx-boton" type="submit">Crear marcador</button>`) : ""}
${formulario(c.v, `${base}/reasociar`, `<label>Nueva ruta de esta ubicación <input name="ruta" maxlength="300" required placeholder="F:\\Modelos"></label>${u.uuid ? "" : `<label class="nx-casilla"><input type="checkbox" name="forzar" value="1"> Confirmo que es el mismo disco (no hay marcador que lo demuestre)</label>`}<button class="nx-boton" type="submit">Reasociar</button>`)}
${botonAccion(c.v, `${base}/quitar`, "Quitar del registro", { clase: "nx-boton--peligro", confirmar: "¿Quitar esta ubicación del registro? No se borra ningún archivo ni el marcador; sus modelos quedarán como desconectados." })}</details>`;
}

function tarjetaResumenUbicaciones(c: Ctx, filas: FilaUbic[]): string {
  if (!filas.length) return tarjeta("Ubicaciones de modelos (multidisco)", `<p class="nx-pequeno">Sin ubicaciones registradas: se usan las carpetas de Configuración. Para trabajar con varios discos (interno, SSD externo, modelos en evaluación) configura las <a href="/modelos/ubicaciones">ubicaciones</a>.</p>`);
  return tarjeta("Ubicaciones de modelos (multidisco)", `${tablaUbicaciones(c, filas, false)}<p><a href="/modelos/ubicaciones">Configurar ubicaciones, biblioteca compartida con ComfyUI/Forge y vista LoRA ↔ base</a></p>`);
}

/** Datos para el plan de compartir: ubicaciones con su último estado + registros con clase/familia. */
async function planActual(c: Ctx, incluirEvaluacion: boolean) {
  const g = c.s.modelosMultidisco.gestor;
  const ubic = await g.listar();
  const plan = planCompartir(ubic.map((u) => ({ ubicacion: u, estado: g.ultimoEstado(u.id) })), await tablaRecursos(c.s).list(), { incluirEvaluacion });
  return { plan, yaml: generarYamlComfy(plan), forge: generarArgumentosForge(plan) };
}

// ---------- Carpetas conocidas (D2) ----------
// Plantillas de carpetas típicas (carpetas-conocidas.ts) que EXISTEN en disco y aún no están registradas como ubicación.
// La configuración (rutas y plataforma) es inyectable para las pruebas; por defecto son las plantillas reales del PC.
let configCarpetasConocidas: ConfiguracionCarpetas = {};
/** Solo para pruebas: sustituye la configuración de carpetas conocidas (sin argumento, vuelve a la de por defecto). */
export function fijarCarpetasConocidas(config: ConfiguracionCarpetas = {}): void { configCarpetasConocidas = config; }
const normalizaRuta = (r: string) => r.replace(/[\\/]+$/, "").replace(/\\/g, "/").toLowerCase();

export type CarpetaConocida = PlantillaCarpeta & { registrada: boolean };
/** Plantillas sin comodín cuya carpeta existe en disco (solo directorios), con marca de si ya está registrada. */
export async function carpetasConocidasExistentes(c: Ctx): Promise<CarpetaConocida[]> {
  const registradas = new Set((await c.s.ubicaciones.listar()).map((u) => normalizaRuta(u.ruta)));
  const vistas = new Set<string>(); const salida: CarpetaConocida[] = [];
  for (const pl of plantillasCarpetas(configCarpetasConocidas)) {
    if (pl.ruta.includes("*")) continue;
    const clave = normalizaRuta(pl.ruta);
    if (vistas.has(clave)) continue;
    const st = await stat(pl.ruta).catch(() => null);
    if (!st?.isDirectory()) continue;
    vistas.add(clave);
    salida.push({ ...pl, registrada: registradas.has(clave) });
  }
  return salida;
}

async function paginaUbicaciones(c: Ctx, p: Peticion): Promise<Respuesta> {
  const sm = c.s.modelosMultidisco;
  const incluirEval = p.query.get("evaluacion") === "1";
  const { filas, avisos } = await filasUbicaciones(c);
  const { plan, yaml, forge } = await planActual(c, incluirEval);
  const tipos = TIPOS_UBICACION.map((t) => sel(t, "interna", ETIQUETA_TIPO[t])).join("");
  const heredadas = (await raicesAdicionales(c.s));
  const avisosHtml = avisos.map((a) => `<div class="nx-flash nx-flash--aviso" role="status">${esc(a)}</div>`).join("");
  const alta = formulario(c.v, "/modelos/ubicaciones/anadir", `<div class="nx-form"><label>Carpeta de modelos (ruta absoluta existente; sin rutas de red) <input name="ruta" maxlength="300" required placeholder="E:\\Modelos"></label>
<label>Etiqueta (cómo la verás) <input name="etiqueta" maxlength="80" required placeholder="SSD externo"></label><label>Tipo <select name="tipo">${tipos}</select></label>
<label>Prioridad (menor = primero; vacío = según el tipo) <input name="prioridad" type="number" min="0" max="999"></label>
<label class="nx-casilla"><input type="checkbox" name="soloLectura" value="1"> Solo lectura (nunca se escribe nada en ella; se identifica por el volumen)</label>
<label class="nx-casilla"><input type="checkbox" name="marcador" value="1"> Confirmo que Nexusjutsu escriba <code>${MARCADOR}</code> (UUID, etiqueta, fecha) en esa carpeta para reconocer el disco si cambia de letra</label>
<button class="nx-boton nx-boton--primario" type="submit">Añadir ubicación</button></div>`);
  const conocidas = (await carpetasConocidasExistentes(c)).filter((k) => !k.registrada);
  const conocidasHtml = conocidas.length ? tarjeta("Carpetas conocidas encontradas", `<p class="nx-pequeno">Estas carpetas habituales existen en el equipo pero no están registradas como ubicación. Registrarlas no escribe ni mueve nada (sin marcador); puedes editar etiqueta, tipo y prioridad después.</p><div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Carpeta</th><th>Ruta</th><th></th></tr></thead><tbody>${conocidas.map((k) => `<tr><td>${esc(k.etiqueta)}</td><td><code>${esc(k.ruta)}</code></td><td>${formulario(c.v, "/modelos/ubicaciones/conocida", `<input type="hidden" name="id" value="${esc(k.id)}"><button class="nx-boton" type="submit">Registrar</button>`)}</td></tr>`).join("")}</tbody></table></div>`) : "";
  const migrar = heredadas.length ? tarjeta("Carpetas heredadas de Configuración", `<p>«Otras carpetas de modelos» tiene ${heredadas.length} ruta(s): ${heredadas.map((r) => `<code>${esc(r)}</code>`).join(", ")}.</p>${formulario(c.v, "/modelos/ubicaciones/migrar", `<label>Tipo para todas <select name="tipo">${tipos}</select></label> <button class="nx-boton" type="submit">Migrar a ubicaciones</button>`)}<p class="nx-pequeno">Se registran sin marcador (no se escribe nada) y se quitan de ese campo; la «Carpeta de modelos» principal de Configuración sigue funcionando igual.</p>`) : "";
  const filasLora = await sm.loraBase();
  const tonoLB: Record<string, "ok" | "aviso" | "error"> = { "con-base": "ok", "base-solo-desconectada": "aviso", "base-parcial": "aviso", "sin-base": "error", "familia-desconocida": "aviso" };
  const txtLB: Record<string, string> = { "con-base": "Con base", "base-solo-desconectada": "Base desconectada", "base-parcial": "Base parcial", "sin-base": "Sin base", "familia-desconocida": "Familia desconocida" };
  const lora = filasLora.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>LoRA</th><th>Familia</th><th>Estado</th><th>Bases compatibles</th></tr></thead><tbody>${filasLora.map((f) => `<tr><td><a href="/modelos/${esc(f.lora.id)}">${esc(f.lora.nombre)}</a><div class="nx-pequeno">${esc(f.lora.ubicacion ?? "carpeta heredada")}</div></td><td>${esc(f.lora.familiaEtiqueta ?? "—")}</td><td>${insignia(txtLB[f.estado], tonoLB[f.estado])}${f.aviso ? `<div class="nx-pequeno">${esc(f.aviso)}</div>` : ""}</td><td class="nx-pequeno">${f.bases.length ? f.bases.map((b) => `${esc(b.nombre)} (${esc(b.ubicacion)}${b.ubicacionConectada ? "" : ", desconectada"}${b.parcial ? ", parcial" : ""})`).join("; ") : "ninguna"}</td></tr>`).join("")}</tbody></table></div>` : `<p class="nx-pequeno">No hay LoRA catalogados todavía.</p>`;
  const omit = plan.omitidas.length ? `<ul class="nx-pequeno">${plan.omitidas.map((o) => `<li>Omitida «${esc(o.etiqueta)}»: ${esc(o.motivo)}.</li>`).join("")}</ul>` : "";
  const comfy = tarjeta("Biblioteca compartida con ComfyUI (extra_model_paths.yaml)", `<p class="nx-pequeno">Sin enlaces simbólicos: ComfyUI lee las carpetas de las ubicaciones <strong>conectadas</strong> por tipo. Es una vista previa; no se escribe nada hasta que lo confirmes. ComfyUI solo lo relee al arrancar.</p>
<form method="get" action="/modelos/ubicaciones" class="nx-fila"><label class="nx-casilla"><input type="checkbox" name="evaluacion" value="1"${incluirEval ? " checked" : ""}> Incluir ubicaciones «en evaluación»</label><button class="nx-boton" type="submit">Actualizar vista previa</button></form>${omit}
${plan.avisos.map((a) => `<div class="nx-flash nx-flash--aviso">${esc(a)}</div>`).join("")}<pre class="nx-codigo" tabindex="0">${esc(yaml)}</pre>
<p><a href="/modelos/ubicaciones/extra_model_paths.yaml${incluirEval ? "?evaluacion=1" : ""}">Descargar extra_model_paths.yaml</a></p>
${formulario(c.v, "/modelos/ubicaciones/comfy/escribir", `<div class="nx-form"><label>Carpeta de ComfyUI (la que contiene <code>main.py</code>) <input name="carpeta" maxlength="300" required placeholder="C:\\ComfyUI"></label>${incluirEval ? `<input type="hidden" name="evaluacion" value="1">` : ""}
<label class="nx-casilla"><input type="checkbox" name="confirmo" value="1" required> Confirmo escribir <code>${NOMBRE_YAML_COMFY}</code> ahí; si ya existe, se guarda antes una copia <code>.bak</code> y no se sobrescribe sin ella</label>
<label class="nx-casilla"><input type="checkbox" name="otra" value="1"> La carpeta no es una instalación estándar (sin <code>main.py</code>)</label><button class="nx-boton nx-boton--primario" type="submit">Escribir archivo</button></div>`)}`);
  const argsForge = forge.argumentos.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Argumento</th><th>Tipo</th><th>Carpetas</th><th>Verificación</th></tr></thead><tbody>${forge.argumentos.map((a) => `<tr><td><code>${esc(a.opcion)}</code></td><td>${esc(a.tipo)}</td><td class="nx-pequeno">${a.valores.map((v) => `<code>${esc(v)}</code>`).join("<br>")}</td><td>${insignia(a.verificado ? "Verificado en el código" : "Sin verificar", a.verificado ? "ok" : "aviso")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="nx-pequeno">Nada que pasar a Forge Neo todavía.</p>`;
  const sinArg = forge.sinArgumento.length ? `<ul class="nx-pequeno">${forge.sinArgumento.map((x) => `<li>${insignia("Sin verificar", "aviso")} ${esc(x.tipo)}: ${esc(x.nota)}</li>`).join("")}</ul>` : "";
  const forgeHtml = tarjeta("Forge Neo (argumentos equivalentes)", `${argsForge}${sinArg}${forge.avisos.map((a) => `<div class="nx-flash nx-flash--aviso">${esc(a)}</div>`).join("")}<p class="nx-pequeno">${esc(FORGE_NEO_VERIFICACION)} Cópialos en <code>COMMANDLINE_ARGS</code> de <code>webui-user.bat</code>; no se escribe ningún archivo de Forge.</p><p><a href="/modelos/ubicaciones/forge-neo.txt${incluirEval ? "?evaluacion=1" : ""}">Descargar fragmento para webui-user.bat</a></p>`);
  const consulta = p.query.get("dnombre") ? await sm.comprobarAntesDeDescargar({ nombre: (p.query.get("dnombre") ?? "").slice(0, 300), tamano: Number(p.query.get("dtamano") ?? "0"), sha256: (p.query.get("dsha") ?? "").trim() || null }) : null;
  const descargas = tarjeta("Antes de descargar (duplicados en todas las ubicaciones)", `<form method="get" action="/modelos/ubicaciones" class="nx-fila"><label>Nombre del archivo <input name="dnombre" maxlength="300" value="${esc(p.query.get("dnombre") ?? "")}"></label><label>Tamaño (bytes) <input name="dtamano" type="number" min="0" value="${esc(p.query.get("dtamano") ?? "")}"></label><label>SHA-256 (opcional) <input name="dsha" maxlength="64" value="${esc(p.query.get("dsha") ?? "")}"></label><button class="nx-boton" type="submit">Comprobar</button></form>
${consulta ? `<p>${insignia(consulta.accion === "descargar" ? "Se puede descargar" : consulta.accion === "ya-existe" ? "Ya existe" : consulta.accion === "posible-duplicado" ? "Posible duplicado" : "Descarga en curso", consulta.accion === "descargar" ? "ok" : "aviso")} ${esc(consulta.mensaje)}</p>${consulta.avisos.map((a) => `<div class="nx-pequeno">${esc(a)}</div>`).join("")}` : ""}
<p class="nx-pequeno">Esta comprobación solo informa. Las descargas reales (con tu confirmación, duplicados ya comprobados y bloqueo de descargas simultáneas) se gestionan en <a href="/modelos/descargas">Modelos y LoRA → Descargas</a>.</p>`);
  const cuerpo = `<link rel="stylesheet" href="/estatico/modelos.css">
<p><a href="/modelos">← Volver al catálogo</a></p>${avisosHtml}
${tarjeta("Ubicaciones de modelos", `${tablaUbicaciones(c, filas, true)}${formulario(c.v, "/modelos/ubicaciones/comprobar", `<button class="nx-boton" type="submit">Comprobar conexión ahora</button>`)}<p class="nx-pequeno">Se comprueba solo cada pocos segundos, al escanear y antes de lanzar un trabajo. Si un disco aparece con otra letra, se reasocia solo (por su marcador o por el volumen) y se avisa. Quitar una ubicación solo la saca del registro: nunca se borra ni se mueve ningún archivo.</p>`)}
${tarjeta("Añadir una ubicación", alta)}${conocidasHtml}${migrar}
${comfy}${forgeHtml}${descargas}
${tarjeta("LoRA ↔ base compatible", `<p class="nx-pequeno">${esc(POLITICA_CONSERVACION)} La compatibilidad se deduce de la familia detectada (sin verificar con archivos reales).</p>${lora}`)}`;
  return pagina(c.v, { titulo: "Ubicaciones de modelos", activa: "modelos", cuerpo });
}

function tarjetaDisponibilidad(c: Ctx, r: Recurso, v: VistaEstado, res: ResolucionModelo | null): string {
  const ruta = `/modelos/${r.id}`;
  const rs = res === null ? "" : res.ok ? `<p class="nx-pequeno">Se usaría: <code>${esc(res.rutaAbsoluta)}</code>${res.esCopia ? " (copia idéntica)" : ""}.</p>${res.avisos.map((a) => `<div class="nx-pequeno">${esc(a)}</div>`).join("")}` : `<p class="nx-pequeno">No hay copia utilizable: ${esc(res.motivo)}</p>`;
  return tarjeta("Disponibilidad (multidisco)", `<p>${insigniaModelo(v)}</p>${rs}<div class="nx-acciones">${r.ubicacionId ? botonAccion(c.v, `${ruta}/verificar`, "Verificar archivo (cabecera y tamaño)") + botonAccion(c.v, `${ruta}/verificar`, "Verificar con SHA-256 (lento)", { campos: { hash: "1" } }) : ""}</div><p class="nx-pequeno">Nunca se borra ni se mueve nada: si el archivo está dañado, decide tú. Un error de lectura por desconexión no marca el modelo como dañado.</p>`);
}


// ---------- Descargas de modelos (gestor: lib/lab/modelos/gestor-descargas.ts) ----------
const gestoresDescargas = new WeakMap<Servicios, GestorDescargas>();
const opcionesDescargas = new WeakMap<Servicios, Partial<DepsGestorDescargas>>();
/** Sustituye opciones del gestor (hosts permitidos, concurrencia, `permitirLocalPrueba` SOLO en pruebas...). Debe llamarse antes del primer uso. */
export function configurarDescargas(s: Servicios, o: Partial<DepsGestorDescargas>): void { opcionesDescargas.set(s, o); gestoresDescargas.delete(s); }
/** Gestor de descargas de la aplicación; el buscador de recursos usa `gestorDescargas(s).solicitarDescarga` (tipo `SolicitarDescarga`). */
export function gestorDescargas(s: Servicios): GestorDescargas {
  let g = gestoresDescargas.get(s);
  if (g) return g;
  const sm = s.modelosMultidisco;
  const hostsEnv = (process.env.NEXUSJUTSU_DESCARGAS_HOSTS ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const propias = opcionesDescargas.get(s);
  // Producción: el núcleo ÚNICO del proceso (la misma cola y límite que el administrador de modelos del catálogo; sección propia por carpeta
  // de datos). Si la prueba o la instalación configura opciones (`configurarDescargas`), el gestor usa un núcleo propio y aislado.
  g = crearGestorDescargas({
    archivoEstado: join(s.datos, "descargas-modelos.json"),
    ...(propias ? {} : { nucleo: obtenerNucleoGlobal(), seccion: `laboratorio-${createHash("sha1").update(resolve(s.datos)).digest("hex").slice(0, 8)}` }),
    alTerminar: () => escanearTrasDescarga(s),
    destinos: async () => {
      const e = await sm.entorno();
      return e.ubicaciones.map((u) => ({ id: u.id, etiqueta: u.etiqueta, ruta: u.ruta, soloLectura: u.soloLectura, conectada: e.estados.get(u.id)?.estado === "conectada" }));
    },
    entorno: () => sm.entorno(),
    espacioLibre: async (ruta) => { try { const e = await statfs(ruta); return Number(e.bavail) * Number(e.bsize); } catch { return null; } },
    bloqueo: sm.bloqueoDescargas,
    ...(hostsEnv.length ? { hostsPermitidos: hostsEnv } : {}),
    ...(opcionesDescargas.get(s) ?? {}),
  });
  gestoresDescargas.set(s, g);
  void g.iniciar();
  return g;
}

/** Gancho `alTerminar`: un archivo recién descargado entra en la tabla «recursos» de la biblioteca lanzando un escaneo (si hay otro en marcha, espera y repite). */
const escaneoTrasDescarga = new WeakMap<Servicios, { corriendo: boolean; otra: boolean }>();
function escanearTrasDescarga(s: Servicios): void {
  let st = escaneoTrasDescarga.get(s);
  if (!st) { st = { corriendo: false, otra: false }; escaneoTrasDescarga.set(s, st); }
  if (st.corriendo) { st.otra = true; return; }
  const e = st;
  e.corriendo = true;
  void (async () => {
    try {
      do {
        e.otra = false;
        for (let intento = 0; intento < 40; intento++) {
          try { await escanear({ s } as Ctx); break; }
          catch (err) { if (err instanceof ErrorHttp && err.estado === 409) { await new Promise((r) => setTimeout(r, 1500)); continue; } break; } // 409 = ya hay un escaneo en marcha
        }
      } while (e.otra);
    } finally { e.corriendo = false; }
  })();
}

const tamTexto = (n: number | null) => (n === null ? "tamaño desconocido" : formatearBytes(n));
const etaTexto = (n: number | null) => (n === null ? "—" : n < 90 ? `${n} s` : `${Math.round(n / 60)} min`);
function filaDescarga(c: Ctx, d: VistaDescarga): string {
  const acc = (a: string, t: string, extra: { confirmar?: string; clase?: string } = {}) => botonAccion(c.v, `/modelos/descargas/${d.id}/${a}`, t, extra);
  const act: string[] = [];
  if (d.estado === "esperando-consentimiento") act.push(acc("confirmar", "Confirmar y descargar", { clase: "nx-boton" }), acc("cancelar", "Rechazar"));
  if (d.estado === "descargando" || d.estado === "en-cola" || d.estado === "esperando-dependencias") act.push(acc("pausar", "Pausar"));
  if (d.estado === "pausada" || d.estado === "fallida") act.push(acc("reanudar", "Reanudar"));
  if (!["completada", "pendiente-verificar", "cancelada", "cuarentena"].includes(d.estado) && d.estado !== "esperando-consentimiento") act.push(acc("cancelar", "Cancelar", { confirmar: "Se borrará lo descargado hasta ahora de este archivo. ¿Cancelar la descarga?" }));
  if (["completada", "pendiente-verificar", "cancelada", "cuarentena", "fallida"].includes(d.estado)) act.push(acc("olvidar", "Quitar de la lista"));
  const tipoIns = d.estado === "completada" ? "ok" : d.estado === "fallida" || d.estado === "cuarentena" ? "error" : d.estado === "pendiente-verificar" || d.estado === "pausada" || d.estado === "esperando-consentimiento" ? "aviso" : "info";
  const consent = d.estado === "esperando-consentimiento"
    ? `<dl class="nx-datos"><dt>Origen</dt><dd>${esc(d.origen)} (<code>${esc(d.resumen.host)}</code>)</dd><dt>Dirección</dt><dd><code>${esc(d.urlVisible)}</code></dd><dt>Licencia</dt><dd>${esc(d.licencia ?? "No indicada: revísala en la página de origen antes de confirmar")}</dd><dt>Tamaño</dt><dd>${esc(tamTexto(d.total))}</dd><dt>Destino</dt><dd>${esc(d.destino.etiqueta)} · <code>${esc(d.resumen.destinoRuta)}</code></dd><dt>Verificación</dt><dd>${d.resumen.sha256Conocido ? "SHA-256 publicado: se comprobará" : "Sin SHA-256 publicado: quedará pendiente de verificar"}</dd></dl>${d.dependeDe.length ? `<p class="nx-pequeno">Incluye ${d.dependeDe.length} dependencia(s) que se descargarán antes (se confirman juntas).</p>` : ""}` : "";
  const avisos = d.avisos.map((a) => `<div class="nx-pequeno">${esc(a)}</div>`).join("");
  const ver = d.estado === "pendiente-verificar" && d.sha256Calculado
    ? `<div class="nx-pequeno">SHA-256 calculado: <code class="nx-hash">${esc(d.sha256Calculado)}</code></div>${formulario(c.v, `/modelos/descargas/${d.id}/verificar`, `<label>Contrastar con el SHA-256 publicado <input name="sha256" maxlength="64" required></label> <button class="nx-boton" type="submit">Verificar</button>`, 'class="nx-fila"')}` : "";
  const info = d.error ? `<div class="nx-flash nx-flash--error">${esc(d.error)}</div>` : d.nota ? `<div class="nx-pequeno">${esc(d.nota)}</div>` : "";
  const pct = d.porcentaje ?? 0;
  const cuarentena = d.rutaCuarentena ? `<div class="nx-pequeno">Archivo en cuarentena (no se usa ni se registra): <code>${esc(d.rutaCuarentena)}</code></div>` : "";
  return `<tr data-descarga="${esc(d.id)}"><td><strong>${esc(d.nombre)}</strong><div class="nx-pequeno">${esc(CARPETA_POR_TIPO[d.tipo] ?? d.tipo)} · ${esc(d.destino.etiqueta)}</div>${d.noSeCargara ? '<div class="nx-pequeno">Formato pickle: no se cargará.</div>' : ""}${consent}${avisos}${info}${cuarentena}${ver}</td>
<td><span data-d-estado="${esc(d.id)}">${insignia(d.estadoEtiqueta, tipoIns)}</span>${d.esperaA.length ? `<div class="nx-pequeno">Espera a ${d.esperaA.length} dependencia(s)</div>` : ""}</td>
<td><progress max="100" value="${pct}" data-d-barra="${esc(d.id)}" aria-label="Progreso de ${esc(d.nombre)}"></progress><div class="nx-pequeno" data-d-texto="${esc(d.id)}">${esc(`${formatearBytes(d.bytes)} de ${tamTexto(d.total)}${d.porcentaje !== null ? ` (${d.porcentaje} %)` : ""}${d.bytesPorSegundo ? ` · ${formatearBytes(d.bytesPorSegundo)}/s · quedan ${etaTexto(d.etaSegundos)}` : ""}`)}</div></td>
<td class="nx-acciones">${act.join(" ")}</td></tr>`;
}

async function paginaDescargas(c: Ctx, p: Peticion): Promise<Respuesta> {
  const g = gestorDescargas(c.s);
  const lista = await g.listar();
  const e = await c.s.modelosMultidisco.entorno();
  const destinos = e.ubicaciones.filter((u) => !u.soloLectura && e.estados.get(u.id)?.estado === "conectada");
  const opciones = `<option value="">Automático (la ubicación «descargas» si existe)</option>${destinos.map((u) => `<option value="${esc(u.id)}">${esc(u.etiqueta)} · ${esc(u.ruta)}</option>`).join("")}`;
  const tipos = Object.keys(CARPETA_POR_TIPO).map((t) => `<option value="${esc(t)}">${esc(t)} → ${esc(CARPETA_POR_TIPO[t])}</option>`).join("");
  const alta = formulario(c.v, "/modelos/descargas/solicitar", `<div class="nx-form"><label>Dirección del archivo (HTTPS, de un origen permitido) <input name="url" maxlength="2000" required placeholder="https://huggingface.co/…/resolve/main/modelo.safetensors"></label>
<label>Nombre del archivo <input name="nombre" maxlength="200" required placeholder="modelo.safetensors"></label>
<label>Clase <select name="tipo">${tipos}</select></label>
<label>Origen (de dónde viene) <input name="origen" maxlength="200" required placeholder="Hugging Face · autor/repositorio"></label>
<label>Licencia (si la conoces) <input name="licencia" maxlength="200"></label>
<label>SHA-256 publicado (opcional) <input name="sha256" maxlength="64"></label>
<label>Destino <select name="destino">${opciones}</select></label>
<label class="nx-casilla"><input type="checkbox" name="decision" value="1"> Descargar aunque ya exista una copia posible o en un disco desconectado</label>
<button class="nx-boton" type="submit">Preparar descarga</button></div><p class="nx-pequeno">No se descarga nada hasta que confirmes en la lista (origen, licencia, tamaño y destino). Solo se admiten orígenes HTTPS de la lista permitida; los formatos pickle (.ckpt, .pt, .pth, .bin) se rechazan.</p>`);
  const tabla = lista.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Archivo</th><th>Estado</th><th>Progreso</th><th>Acciones</th></tr></thead><tbody>${lista.map((d) => filaDescarga(c, d)).join("")}</tbody></table></div>` : `<p class="nx-pequeno">No hay descargas todavía.</p>`;
  // Descargas de OTRAS vías que comparten el mismo núcleo (administrador de modelos del catálogo): solo lectura, para ver la cola completa.
  const ajenas = g.nucleo.listar().filter((t) => t.propietario !== "laboratorio");
  const filasAjenas = ajenas.map((t) => `<tr><td><strong>${esc(t.nombre)}</strong><div class="nx-pequeno">Catálogo de modelos</div></td><td>${esc(t.estado === "en-cola" ? "En cola" : t.estado === "descargando" ? "Descargando" : t.estado === "verificando" ? "Verificando" : t.estado === "pausada" ? "Pausada" : t.estado)}</td><td>${esc(`${formatearBytes(t.bytes)} de ${tamTexto(t.total)}`)}</td></tr>`).join("");
  const bloqueAjenas = ajenas.length ? `<section class="nx-tarjeta"><h2>Descargas del catálogo de modelos</h2><div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Archivo</th><th>Estado</th><th>Progreso</th></tr></thead><tbody>${filasAjenas}</tbody></table></div><p class="nx-pequeno">Comparten la misma cola y el mismo límite de descargas simultáneas; se gestionan desde el catálogo.</p></section>` : "";
  const cuerpo = `<link rel="stylesheet" href="/estatico/modelos.css"><script src="/estatico/modelos.js" defer></script>
<p><a href="/modelos">← Volver al catálogo</a> · <a href="/modelos/ubicaciones">Ubicaciones</a></p>
${tarjeta("Pedir una descarga", alta)}${bloqueAjenas}
<section class="nx-tarjeta" data-descargas data-concurrentes="${g.maxConcurrentes}"><h2>Descargas</h2>${tabla}<p class="nx-pequeno">Máximo ${g.maxConcurrentes} descargas a la vez; el resto espera en cola. Las pausadas o interrumpidas por un reinicio siguen aquí: pulsa «Reanudar» para continuar donde se quedaron (si el servidor lo admite). Un archivo cuyo SHA-256 no coincide va a cuarentena y nunca se registra ni se usa.</p></section>`;
  void p;
  return pagina(c.v, { titulo: "Descargas de modelos", activa: "modelos", cuerpo });
}

function registrarDescargas(r: Rutas) {
  const ir = (tipo: "ok" | "aviso" | "error", texto: string) => volver("/modelos/descargas", tipo, texto.slice(0, 480));
  const actor = (c: Ctx) => ({ id: c.v.usuario?.id ?? "", rol: c.v.usuario?.rol ?? "" });
  r.get("/modelos/descargas", (p, c) => (esAdmin(c) ? paginaDescargas(c, p) : noEncontrado(c, p)));
  r.get("/api/modelos/descargas", async (p, c) => (esAdmin(c) ? json({ descargas: await gestorDescargas(c.s).listar() }) : noEncontrado(c, p)));
  r.post("/modelos/descargas/solicitar", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const f = await p.formulario();
    const res = await gestorDescargas(c.s).solicitarDescarga({
      url: (f.get("url") ?? "").trim(), nombre: (f.get("nombre") ?? "").trim(), tipo: f.get("tipo") ?? "", origen: (f.get("origen") ?? "").trim(),
      licencia: (f.get("licencia") ?? "").trim() || null, sha256: (f.get("sha256") ?? "").trim() || null, destino: f.get("destino") || null,
      solicitante: actor(c), ...(marcadoOn(f.get("decision")) ? { decision: "descargar-igualmente" as const } : {}),
    });
    return res.ok ? ir("aviso", `Descarga preparada: revisa los datos y confirma para empezar.${res.omitidas.length ? ` Omitidas por ya existir: ${res.omitidas.map((o) => o.nombre).join(", ")}.` : ""}`) : ir("error", res.mensaje);
  });
  const sobre = (accion: string, f: (g: GestorDescargas, id: string, a: ReturnType<typeof actor>, form: URLSearchParams) => Promise<{ ok: true } | { ok: false; mensaje: string }>, textoOk: string) =>
    r.post(`/modelos/descargas/:id/${accion}`, async (p, c) => {
      if (!esAdmin(c)) return noEncontrado(c, p);
      const res = await f(gestorDescargas(c.s), p.params.id, actor(c), await p.formulario());
      return res.ok ? ir("ok", textoOk) : ir("error", res.mensaje);
    });
  sobre("confirmar", (g, id, a) => g.confirmar(id, a), "Confirmada: la descarga empieza (o espera en cola).");
  sobre("pausar", (g, id, a) => g.pausar(id, a), "Descarga pausada; lo descargado se conserva.");
  sobre("reanudar", (g, id, a) => g.reanudar(id, a), "Descarga reanudada.");
  sobre("cancelar", (g, id, a) => g.cancelar(id, a), "Descarga cancelada y archivos parciales borrados.");
  sobre("olvidar", (g, id, a) => g.olvidar(id, a), "Quitada de la lista (el archivo descargado no se toca).");
  sobre("verificar", (g, id, a, f) => g.verificarContra(id, f.get("sha256") ?? "", a), "Verificación terminada.");
}

/** Registra las rutas de ubicaciones (solo administración). Va ANTES de `/modelos/:id` porque el enrutador usa la primera coincidencia. */
function registrarUbicaciones(r: Rutas) {
  const admin = (c: Ctx, p: Peticion): Respuesta | null => (esAdmin(c) ? null : noEncontrado(c, p));
  const ir = (tipo: "ok" | "aviso" | "error", texto: string) => volver("/modelos/ubicaciones", tipo, texto.slice(0, 480));
  r.get("/modelos/ubicaciones", (p, c) => admin(c, p) ?? paginaUbicaciones(c, p));
  r.get("/modelos/ubicaciones/extra_model_paths.yaml", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    await c.s.modelosMultidisco.vigilante.tick();
    const { yaml } = await planActual(c, p.query.get("evaluacion") === "1");
    return binario(Buffer.from(yaml, "utf8"), "text/yaml; charset=utf-8", { "content-disposition": `attachment; filename="${NOMBRE_YAML_COMFY}"`, "cache-control": "no-store" });
  });
  r.get("/modelos/ubicaciones/forge-neo.txt", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    await c.s.modelosMultidisco.vigilante.tick();
    const { forge } = await planActual(c, p.query.get("evaluacion") === "1");
    return binario(Buffer.from(textoWebuiUser(forge), "utf8"), "text/plain; charset=utf-8", { "content-disposition": 'attachment; filename="forge-neo-argumentos.txt"', "cache-control": "no-store" });
  });
  r.post("/modelos/ubicaciones/anadir", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    const f = await p.formulario();
    const res = await c.s.ubicaciones.registrar({ ruta: f.get("ruta") ?? "", tipo: f.get("tipo") ?? "", etiqueta: f.get("etiqueta") ?? "", prioridad: f.get("prioridad") ?? "", soloLectura: marcadoOn(f.get("soloLectura")), escribirMarcador: marcadoOn(f.get("marcador")) });
    if (!res.ok) return ir("error", res.motivo);
    await c.s.modelosMultidisco.vigilante.tick();
    return ir(res.avisos.length ? "aviso" : "ok", `Ubicación «${res.ubicacion.etiqueta}» añadida${res.marcadorEscrito ? " (marcador escrito)" : ""}. Vuelve a escanear para catalogar sus modelos. ${res.avisos.join(" ")}`);
  });
  r.post("/modelos/ubicaciones/conocida", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    const f = await p.formulario();
    // Solo se acepta el id de una plantilla conocida que exista ahora mismo: nunca una ruta enviada por el cliente.
    const k = (await carpetasConocidasExistentes(c)).find((x) => x.id === (f.get("id") ?? ""));
    if (!k) return ir("error", "Esa carpeta conocida no existe en el equipo.");
    if (k.registrada) return ir("aviso", "Esa carpeta ya está registrada.");
    const res = await c.s.ubicaciones.registrar({ ruta: k.ruta, tipo: "interna", etiqueta: k.etiqueta.slice(0, 80), escribirMarcador: false });
    if (!res.ok) return ir("error", res.motivo);
    await c.s.modelosMultidisco.vigilante.tick();
    return ir(res.avisos.length ? "aviso" : "ok", `Ubicación «${res.ubicacion.etiqueta}» registrada (sin marcador). Vuelve a escanear para catalogar sus modelos. ${res.avisos.join(" ")}`);
  });
  r.post("/modelos/ubicaciones/comprobar", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    const res = await c.s.modelosMultidisco.gestor.comprobar({ profundo: true });
    await c.s.modelosMultidisco.sincronizarInventario();
    const mal = res.estados.filter((e) => e.estado !== "conectada").length;
    return ir(mal || res.avisos.length ? "aviso" : "ok", `Comprobadas ${res.estados.length} ubicaciones: ${mal} no conectadas. ${res.avisos.join(" ")}`);
  });
  r.post("/modelos/ubicaciones/migrar", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    const f = await p.formulario();
    const tipo = f.get("tipo") ?? "";
    const rutas = await raicesAdicionales(c.s);
    if (!rutas.length) return ir("aviso", "No hay carpetas heredadas que migrar.");
    const quedan: string[] = []; const errores: string[] = []; let hechas = 0;
    for (const ruta of rutas) {
      const etiqueta = ruta.split(/[\\/]+/).filter(Boolean).pop() ?? ruta;
      const res = await c.s.ubicaciones.registrar({ ruta, tipo, etiqueta, escribirMarcador: false });
      if (res.ok) hechas++; else if (/ya está registrada/.test(res.motivo)) { /* ya migrada: se quita del campo heredado */ } else { quedan.push(ruta); errores.push(`«${ruta.slice(0, 60)}»: ${res.motivo}`); }
    }
    await guardarFilaRaices(c.s, { rutas: quedan });
    await c.s.modelosMultidisco.vigilante.tick();
    return ir(errores.length ? "aviso" : "ok", `Migradas ${hechas} carpetas a ubicaciones (sin marcador).${errores.length ? ` Quedan sin migrar: ${errores.slice(0, 2).join(" · ")}` : ""}`);
  });
  r.post("/modelos/ubicaciones/comfy/escribir", async (p, c) => {
    const no = admin(c, p); if (no) return no;
    const f = await p.formulario();
    await c.s.modelosMultidisco.vigilante.tick();
    const { yaml } = await planActual(c, f.get("evaluacion") === "1");
    const res = await escribirExtraModelPaths({ carpetaComfy: f.get("carpeta") ?? "", contenido: yaml, confirmado: marcadoOn(f.get("confirmo")), exigirComfy: !marcadoOn(f.get("otra")) });
    if (!res.ok) return ir("error", res.motivo);
    return ir("ok", res.sinCambios ? `${NOMBRE_YAML_COMFY} ya estaba al día en esa carpeta.` : `${NOMBRE_YAML_COMFY} ${res.creado ? "creado" : "actualizado"} en ${res.ruta}.${res.copia ? ` Copia anterior: ${res.copia}.` : ""} Reinicia ComfyUI para que lo relea.`);
  });
  const sobre = (sufijo: string, f: (c: Ctx, id: string, form: URLSearchParams) => Promise<Respuesta>) => r.post(`/modelos/ubicaciones/:uid/${sufijo}`, async (p, c) => {
    const no = admin(c, p); if (no) return no;
    if (!(await c.s.ubicaciones.obtener(p.params.uid))) return ir("error", "Ubicación no encontrada.");
    return f(c, p.params.uid, await p.formulario());
  });
  sobre("editar", async (c, id, f) => {
    const res = await c.s.ubicaciones.editar(id, { etiqueta: f.get("etiqueta") ?? "", tipo: f.get("tipo") ?? "", prioridad: f.get("prioridad") ?? "", soloLectura: marcadoOn(f.get("soloLectura")) });
    return res.ok ? ir("ok", "Ubicación actualizada.") : ir("error", res.motivo);
  });
  sobre("marcador", async (c, id, f) => {
    const res = await c.s.ubicaciones.crearMarcador(id, marcadoOn(f.get("confirmo")));
    return res.ok ? ir("ok", "Marcador escrito.") : ir("error", res.motivo);
  });
  sobre("reasociar", async (c, id, f) => {
    const res = await c.s.ubicaciones.reasociar(id, f.get("ruta") ?? "", { forzar: marcadoOn(f.get("forzar")) });
    if (!res.ok) return ir("error", res.motivo);
    await c.s.modelosMultidisco.vigilante.tick();
    return ir("ok", `Ubicación reasociada a ${res.ubicacion.ruta}. Vuelve a escanear si cambió el contenido.`);
  });
  sobre("quitar", async (c, id) => {
    await c.s.ubicaciones.quitar(id);
    await c.s.modelosMultidisco.sincronizarInventario();
    return ir("ok", "Ubicación quitada del registro (no se borró ningún archivo; sus modelos quedan como desconectados).");
  });
}

type Form = URLSearchParams;
function accionRecurso(r: Rutas, sufijo: string, f: (c: Ctx, rec: Recurso, form: Form) => Promise<string>) {
  r.post(`/modelos/:id/${sufijo}`, async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const rec = await cargarRecurso(c, p);
    if (!rec) return noEncontrado(c, p);
    const texto = await f(c, rec, await p.formulario());
    return guardarYVolver(`/modelos/${rec.id}`, texto);
  });
}

export function registrar(r: Rutas) {
  registrarWorkflows(r);
  registrarDescargas(r); // antes de «/modelos/:id»
  registrarUbicaciones(r); // antes de «/modelos/:id»: el enrutador usa la primera coincidencia
  r.get("/modelos", (p, c) => (esAdmin(c) ? paginaLista(c, p) : noEncontrado(c, p)));
  r.get("/modelos/:id", (p, c) => (esAdmin(c) ? paginaFicha(c, p) : noEncontrado(c, p)));
  r.get("/api/modelos/estado", (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const e = estadoHash(c.s);
    const x = estadoEscaneo(c.s);
    return json({ activo: e.activo, pendientes: e.cola.length, hechos: e.hechos, errores: e.errores, actual: e.actual, escaneo: { activo: x.activo, archivos: x.archivos } });
  });
  r.post("/modelos/escanear", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const o = await escanear(c);
    const limite = o.cancelado ? " (CANCELADO: lista incompleta)" : o.tiempoAgotado ? " (detenido por tiempo máximo: lista incompleta)" : o.truncado ? " (listado truncado por límite)" : "";
    const aviso = o.rechazados || o.truncado || o.cancelado || o.tiempoAgotado || o.avisos.length;
    return volver("/modelos", aviso ? "aviso" : "ok", `Escaneo terminado: ${o.nuevos} nuevos, ${o.actualizados} actualizados, ${o.rechazados} rechazados, ${o.faltantes} faltantes, ${o.omitidos} omitidos${limite}. El hash se calcula en segundo plano.`);
  });
  r.post("/modelos/escanear/cancelar", (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const x = estadoEscaneo(c.s);
    if (!x.activo || !x.ctrl) return volver("/modelos", "aviso", "No hay ningún escaneo en marcha.");
    x.ctrl.abort();
    return volver("/modelos", "ok", "Cancelación pedida: el escaneo se detiene en cuanto termine el archivo actual.");
  });
  r.post("/modelos/hash-candidatos", async (p, c) => {
    if (!esAdmin(c)) return noEncontrado(c, p);
    const rows = await tablaRecursos(c.s).list();
    const ids = dupSize(rows, duplicados(rows)).flat().filter((x) => !x.sha256Calculado && !x.rechazado).map((x) => x.id);
    if (!ids.length) return volver("/modelos", "aviso", "No hay posibles duplicados pendientes de hash.");
    lanzarHash(c.s, ids);
    return volver("/modelos", "ok", `Calculando el SHA-256 de ${ids.length} archivos candidatos en segundo plano.`);
  });
  accionRecurso(r, "verificar", async (c, rec, f) => {
    // Verificación profunda: cabecera/truncado y, si se pide, SHA-256. Guarda el resultado en el registro; no toca el archivo.
    const v = await c.s.modelosMultidisco.verificar(rec.id, { conHash: f.get("hash") === "1" });
    if (!v) throw new ErrorHttp(409, "Este modelo no está ligado a una ubicación registrada: escanea de nuevo.");
    const { resultado: x } = v;
    if (x.desconexion) return `${x.motivo ?? "Error de disco."}`;
    const parche: Partial<Recurso> = { danado: x.parche.danado };
    if (x.parche.sizeBytes !== undefined) parche.sizeBytes = x.parche.sizeBytes;
    if (x.parche.mtimeMs !== undefined) parche.mtimeMs = x.parche.mtimeMs;
    if (x.parche.sha256Calculado) { parche.sha256Calculado = x.parche.sha256Calculado; parche.hashEn = new Date().toISOString(); parche.errorHash = null; }
    // D1: si el archivo cambió de tamaño (o de fecha) y no se recalculó el hash, el SHA-256 guardado ya no le corresponde:
    // se descarta (no puede quedar «disponible» con un hash antiguo) y se vuelve a calcular en segundo plano.
    const hashObsoleto = x.estado === "pendiente-de-verificar" && !x.parche.sha256Calculado && !!rec.sha256Calculado
      && ((x.parche.sizeBytes !== undefined && x.parche.sizeBytes !== rec.sizeBytes) || (x.parche.mtimeMs !== undefined && x.parche.mtimeMs !== rec.mtimeMs));
    if (hashObsoleto) { parche.sha256Calculado = null; parche.hashEn = null; parche.errorHash = null; }
    await tablaRecursos(c.s).update(rec.id, parche);
    if (hashObsoleto) lanzarHash(c.s, [rec.id]);
    return `${ETIQUETA_ESTADO_MODELO[x.estado]}${x.motivo ? `: ${x.motivo}` : "."}`;
  });
  accionRecurso(r, "hash", async (c, rec) => {
    if (rec.rechazado) throw new ErrorHttp(409, "No se hashea un formato rechazado.");
    lanzarHash(c.s, [rec.id]);
    return "Cálculo de hash en marcha en segundo plano.";
  });
  r.post("/modelos/:id/quitar", async (p, c) => {
    // Tras quitar, la ficha ya no existe: se vuelve a la lista (este registro tiene prioridad por ir después).
    if (!esAdmin(c)) return noEncontrado(c, p);
    const rec = await cargarRecurso(c, p);
    if (!rec) return noEncontrado(c, p);
    await tablaRecursos(c.s).remove(rec.id);
    return volver("/modelos", "ok", "Quitado del catálogo (el archivo sigue en disco).");
  });
  accionRecurso(r, "uso", async (c, rec, f) => {
    const a = f.get("destino") as UsageState;
    if (!USAGE_STATES.includes(a) || a === "incompatible") throw new ErrorHttp(400, "Estado no válido.");
    const t = transition(rec.usage, a);
    if (!t.ok) throw new ErrorHttp(409, t.error);
    const m = motivoNoActivar(rec, a);
    if (m) throw new ErrorHttp(409, m);
    await tablaRecursos(c.s).update(rec.id, { usage: a });
    return `Estado: ${USO[a][0]}.`;
  });
  accionRecurso(r, "datos", async (c, rec, f) => {
    const nombre = (f.get("nombre") ?? "").trim();
    if (!nombre || nombre.length > 120) throw new ErrorHttp(400, "El nombre es obligatorio (máximo 120 caracteres).");
    const kind = f.get("kind") as ResourceKind;
    if (!RESOURCE_KINDS.includes(kind)) throw new ErrorHttp(400, "Tipo no válido.");
    const memTxt = (f.get("memoria") ?? "").trim();
    const mem = memTxt === "" ? null : Number(memTxt);
    if (mem !== null && (!Number.isFinite(mem) || mem < 1 || mem > 1_000_000)) throw new ErrorHttp(400, "Memoria no válida.");
    const caps = [...new Set((f.get("capacidades") ?? "").split(",").map((x) => x.trim().toLowerCase()).filter((x) => x && x.length <= 60))].slice(0, 40);
    await tablaRecursos(c.s).update(rec.id, { name: nombre, version: (f.get("version") ?? "1").trim().slice(0, 40) || "1", kind, capabilities: caps, memory: { estimatedMB: rec.memory.estimatedMB, measuredMB: mem === null ? null : Math.round(mem) }, requiereRevision: false });
    return "Datos guardados.";
  });
  accionRecurso(r, "licencia", async (c, rec, f) => {
    const nombre = (f.get("nombre") ?? "").trim();
    if (!nombre || nombre.length > 120) throw new ErrorHttp(400, "El nombre de la licencia es obligatorio.");
    const url = (f.get("url") ?? "").trim();
    if (url && !/^https?:\/\/[^\s<>"']{1,380}$/.test(url)) throw new ErrorHttp(400, "El enlace debe empezar por http:// o https://.");
    const clase = f.get("clase") as "open" | "community" | "non-commercial" | "proprietary";
    const com = f.get("comercial") as "yes" | "conditional" | "no";
    if (!["open", "community", "non-commercial", "proprietary"].includes(clase) || !["yes", "conditional", "no"].includes(com)) throw new ErrorHttp(400, "Datos de licencia no válidos.");
    const excl = f.getAll("excluida").filter((x): x is Region => REGIONES.includes(x as Region));
    await tablaRecursos(c.s).update(rec.id, { license: { name: nombre, url, kind: clase, personalUse: f.get("personal") === "1", commercialUse: com, commercialNote: (f.get("nota") ?? "").trim().slice(0, 300) || null, excludedRegions: [...new Set(excl)], verifiedAt: new Date().toISOString() } });
    return "Licencia registrada.";
  });
  accionRecurso(r, "conflicto", async (c, rec, f) => {
    const otro = f.get("otro") ?? "";
    if (otro === rec.id || !(await tablaRecursos(c.s).get(otro))) throw new ErrorHttp(404, "Recurso no encontrado.");
    const lista = f.get("accion") === "quitar" ? rec.conflictsWith.filter((x) => x !== otro) : [...new Set([...rec.conflictsWith, otro])];
    await tablaRecursos(c.s).update(rec.id, { conflictsWith: lista });
    return "Conflictos actualizados.";
  });
  accionRecurso(r, "prueba", async (c, rec, f) => {
    const val = (f.get("valoracion") ?? "").trim(); const peso = (f.get("peso") ?? "").trim();
    const rating = val === "" ? undefined : Number(val); const weight = peso === "" ? undefined : Number(peso);
    if (rating !== undefined && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw new ErrorHttp(400, "La valoración debe ser de 1 a 5.");
    if (weight !== undefined && !(Number.isFinite(weight) && weight >= 0 && weight <= 2)) throw new ErrorHttp(400, "El peso debe estar entre 0 y 2.");
    const nota = (f.get("nota") ?? "").trim().slice(0, 300);
    const t = { at: new Date().toISOString(), kind: (rating !== undefined ? "valoracion" : "prueba") as "valoracion" | "prueba", passed: f.get("paso") === "1", ...(rating !== undefined ? { rating } : {}), ...(weight !== undefined ? { weight } : {}), ...(nota ? { note: nota } : {}) };
    await tablaRecursos(c.s).update(rec.id, { tests: [...rec.tests, t].slice(-100) });
    return "Prueba registrada.";
  });
  accionRecurso(r, "esperado", async (c, rec, f) => {
    const sha = (f.get("sha") ?? "").trim().toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(sha)) throw new ErrorHttp(400, "El SHA-256 debe tener 64 caracteres hexadecimales.");
    if (!rec.sha256Calculado) { await tablaRecursos(c.s).update(rec.id, { sha256: sha }); lanzarHash(c.s, [rec.id]); return "Hash esperado guardado; se verificará al terminar el cálculo."; }
    const inv = deriveInventory(sha, { pathExists: true, everSeen: true, computedSha256: rec.sha256Calculado });
    await tablaRecursos(c.s).update(rec.id, { sha256: sha, inventory: inv.state, inventarioMotivo: inv.reason });
    return inv.reason;
  });
}
