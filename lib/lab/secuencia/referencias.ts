// Secuencia cinematográfica — condicionamiento REAL de cada escena a partir de la guía: modelo y LoRA, referencias (personaje, estilo,
// ambiente, escenas aprobadas, escenas de referencia) y grafo ComfyUI. REUTILIZA sin modificar: construirGrafoImagen y leerRecursos
// (ejecutores/imagen.ts), mapearReferencias (edicion/imagen-crear.ts), catalogoDesdeEsquema (ejecutores/tecnicas.ts: IP-Adapter solo
// si /object_info trae IPAdapterUnifiedLoader + IPAdapter + modelos CLIP Vision/ipadapter) y los perfiles de arquitectura.
// Regla de honestidad: si una técnica no está instalada, la referencia NO se usa y el motivo queda en `avisos` (que el ejecutor guarda
// en las notas de la versión): nada se omite en silencio. Redux/PuLID/InstantID entran solo cuando tecnicas.ts los detecte.
// Transformar una imagen existente (img2img): se parte del grafo de texto de imagen.ts y se sustituye el latente vacío por
//   LoadImage → ImageScale (core, «image, upscale_method, width, height, crop») → VAEEncode (core, «pixels, vae»), con `denoise` < 1.
//   Nombres de nodo verificados en el código fuente oficial de ComfyUI (nodes.py) el 2026-12-04.
// Sin verificar: ejecución real con ComfyUI/GPU.
import { basename } from "node:path";
import type { Resource } from "../biblioteca/recurso.ts";
import type { ImageReference, ReferenceRole } from "../edicion/imagen.ts";
import { mapearReferencias, type ReferenciaMapeada } from "../edicion/imagen-crear.ts";
import { normalizarArquitectura, PERFILES, resolucionParaAspecto, type Arquitectura } from "../edicion/imagen-arquitectura.ts";
import { construirGrafoImagen, peticionSeleccion, type ParamsGrafo } from "../app/ejecutores/imagen.ts";
import { catalogoDesdeEsquema } from "../app/ejecutores/tecnicas.ts";
import { MAX_REFERENCIAS_ESCENA, type Escena, type Guia, type RolReferencia, type Secuencia } from "./tipos.ts";
import { versionDeEscena, rutaArchivo } from "./almacen.ts";

/** Máximo de referencias que entran en UN grafo (cada una añade un IP-Adapter encadenado: coste de VRAM y tiempo). */
export const MAX_REFERENCIAS_USO = 4;
export const PASOS_BASE = 25;
export const CFG_BASE = 7;

export class ErrorBloqueo extends Error {
  bloqueo = true as const;
  constructor(m: string) { super(m); this.name = "ErrorBloqueo"; }
}

const instalado = (r: Resource) => r.inventory === "instalado" || r.inventory === "verificado";
const esModeloImagen = (r: Resource) => (r.kind === "checkpoint" || r.kind === "diffusion-image") && instalado(r);
export const nombreComfy = (r: Resource) => basename(r.physicalPath ?? r.name);

export type ModeloResuelto = { modelo: Resource; loras: { nombre: string; peso: number }[]; automatico: boolean };
/**
 * Modelo y LoRA de la secuencia. Con `guia.modeloId` se usa ese; si no, la selección del laboratorio (peticionSeleccion) con un texto
 * ESTABLE (el prompt general), no el de cada escena, para que todas las escenas usen el mismo modelo. Los LoRA de la guía se añaden
 * siempre; si uno ya no está instalado la escena queda «bloqueada» (no se omite en silencio).
 */
export function resolverModeloSecuencia(recursos: Resource[], guia: Guia, textoEstable: string, estilo: string, vramLibreMB: number | null): ModeloResuelto {
  const lorasGuia = guia.loras.map((l) => {
    const r = recursos.find((x) => x.id === l.id && x.kind === "lora" && instalado(x));
    if (!r) throw new ErrorBloqueo(`Un LoRA de la guía visual ya no está instalado en la biblioteca de Modelos (${l.id}). Reinstálalo o quítalo de la guía.`);
    return { nombre: nombreComfy(r), peso: l.peso };
  });
  if (guia.modeloId) {
    const m = recursos.find((r) => r.id === guia.modeloId);
    if (!m || !esModeloImagen(m)) throw new ErrorBloqueo("El modelo elegido en la guía visual ya no está instalado en la biblioteca de Modelos.");
    return { modelo: m, loras: lorasGuia, automatico: false };
  }
  const tarea = { tipo: "imagen" as const, capacidades: [], estilo: (estilo || "Auto") as "Auto", etapa: "base" as const, texto: textoEstable };
  const plan = peticionSeleccion(recursos, tarea, vramLibreMB, true);
  if (!plan.ok || !plan.modelo) throw new ErrorBloqueo(`No hay modelo de imagen utilizable: ${plan.bloqueos.join(" ") || "ninguno instalado y compatible."}`);
  const auto = plan.loras.map((l) => ({ nombre: nombreComfy(l.resource), peso: l.weight })).filter((l) => !lorasGuia.some((g) => g.nombre === l.nombre));
  return { modelo: plan.modelo.resource, loras: [...lorasGuia, ...auto], automatico: true };
}

export type RefUso = { ruta: string; rol: ReferenceRole; etiqueta: string };
export type ContextoRefs = { datos: string; rutaSubida: (ownerId: string, id: string) => Promise<string> };
const rolGrafo = (r: RolReferencia): ReferenceRole => (r === "ambiente" ? "fondo" : r);

/**
 * Reúne las referencias de una escena por orden de prioridad (escena → personajes de la guía → escenas APROBADAS vecinas → estilo → ambiente),
 * sin duplicados, hasta MAX_REFERENCIAS_USO. Devuelve también lo que se omitió o no existe.
 */
export async function reunirReferencias(cx: ContextoRefs, s: Secuencia, e: Escena): Promise<{ usar: RefUso[]; avisos: string[] }> {
  const usar: RefUso[] = [], avisos: string[] = [], vistas = new Set<string>();
  const poner = (ruta: string, rol: ReferenceRole, etiqueta: string) => { if (!vistas.has(ruta)) { vistas.add(ruta); usar.push({ ruta, rol, etiqueta }); } };
  const identidad = s.guia.bloqueos.some((b) => ["identidad", "rostro", "vestimenta", "proporciones"].includes(b));
  const subida = async (id: string, rol: ReferenceRole, etiqueta: string) => {
    try { poner(await cx.rutaSubida(s.ownerId, id), rol, etiqueta); } catch {
      // Con la identidad bloqueada, generar sin la referencia del personaje rompería lo que la persona pidió mantener: la escena se bloquea.
      if (identidad && rol === "personaje") throw new ErrorBloqueo(`${etiqueta}: la imagen ya no existe (o no es tuya) y la guía bloquea la identidad; no se genera sin ella. Vuelve a subirla o quita el bloqueo.`);
      avisos.push(`${etiqueta}: la imagen ya no existe y no se usará.`);
    }
  };
  for (const r of e.referencias.slice(0, MAX_REFERENCIAS_ESCENA)) {
    if (r.tipo === "subida") await subida(r.id, rolGrafo(r.rol), `Referencia de la escena (${r.rol})`);
    else {
      const o = s.escenas.find((x) => x.id === r.id), v = o ? versionDeEscena(o) : null;
      if (o && v && o.id !== e.id) poner(rutaArchivo(cx.datos, s.ownerId, s.id, v.archivo), rolGrafo(r.rol), `Escena ${o.orden} como referencia (${r.rol})`);
      else avisos.push("Una escena usada como referencia ya no existe o aún no tiene imagen; no se usará.");
    }
  }
  const g = s.guia;
  for (const p of g.personajesInfo) for (const id of p.subidas.slice(0, 2)) await subida(id, "personaje", `Personaje «${p.nombre}»`);
  for (const r of g.referencias.filter((x) => x.rol === "personaje")) await subida(r.subidaId, "personaje", `Referencia de personaje${r.nombre ? ` «${r.nombre}»` : ""}`);
  // Escenas aprobadas como referencia de continuidad (las más cercanas en orden); nunca la propia.
  if (g.bloqueos.includes("continuidad") || identidad) {
    const aprobadas = s.escenas.filter((x) => x.estado === "aprobada" && x.id !== e.id && versionDeEscena(x)).sort((a, b) => Math.abs(a.orden - e.orden) - Math.abs(b.orden - e.orden)).slice(0, 2);
    for (const a of aprobadas) poner(rutaArchivo(cx.datos, s.ownerId, s.id, versionDeEscena(a)!.archivo), identidad ? "personaje" : "estilo", `Escena aprobada ${a.orden} (continuidad)`);
  }
  for (const r of g.referencias.filter((x) => x.rol === "estilo")) await subida(r.subidaId, "estilo", `Referencia de estilo${r.nombre ? ` «${r.nombre}»` : ""}`);
  for (const r of g.referencias.filter((x) => x.rol === "ambiente")) await subida(r.subidaId, "fondo", `Referencia de ambiente${r.nombre ? ` «${r.nombre}»` : ""}`);
  if (usar.length > MAX_REFERENCIAS_USO) {
    avisos.push(`Se usan ${MAX_REFERENCIAS_USO} referencias como máximo por imagen; se omitieron: ${usar.slice(MAX_REFERENCIAS_USO).map((u) => u.etiqueta).join(", ")}.`);
    usar.length = MAX_REFERENCIAS_USO;
  }
  return { usar, avisos };
}

export type Condicionamiento = { referencias: ParamsGrafo["referencias"]; entradas: { nombre: string; ruta: string }[]; avisos: string[]; aplicadas: string[] };
/** Referencias → técnica realmente instalada (esquema /object_info). Lo que no se puede aplicar queda en `avisos` con su motivo. */
export function condicionarReferencias(usar: RefUso[], arq: Arquitectura | null, esquema: Record<string, unknown> | undefined): Condicionamiento {
  if (!usar.length) return { referencias: undefined, entradas: [], avisos: [], aplicadas: [] };
  const refs: ImageReference[] = usar.map((u, i) => ({ index: i + 1, source: "subida", id: `ref${i + 1}`, role: u.rol }));
  const mapeadas: ReferenciaMapeada[] = arq
    ? mapearReferencias(refs, arq, catalogoDesdeEsquema(esquema))
    : usar.map((u, i) => ({ indice: i + 1, rol: u.rol, rolCapacidad: "objeto" as const, tecnica: null, estado: "no disponible" as const, motivo: `@${i + 1}: no se reconoce la arquitectura del modelo; la referencia no se usará.` }));
  const entradas: { nombre: string; ruta: string }[] = [], imagenes: string[] = [], avisos: string[] = [], aplicadas: string[] = [];
  usar.forEach((u, k) => {
    imagenes.push("");
    if (mapeadas[k].estado !== "disponible") { avisos.push(`${u.etiqueta}: ${mapeadas[k].motivo}`); return; }
    const ext = /\.(png|jpg|webp)$/.exec(u.ruta)?.[1];
    if (!ext) { avisos.push(`${u.etiqueta}: no es una imagen PNG, JPEG o WebP; no se usará.`); return; }
    imagenes[k] = `referencia-${k + 1}.${ext}`;
    entradas.push({ nombre: imagenes[k], ruta: u.ruta });
    aplicadas.push(`${u.etiqueta} → ${mapeadas[k].tecnica}`);
  });
  return { referencias: { mapeadas, imagenes, esquema }, entradas, avisos, aplicadas };
}

export type OpcionesGrafoEscena = {
  modelo: Resource; loras: { nombre: string; peso: number }[]; prompt: string; negativo: string; semilla: number; ancho: number; alto: number;
  referencias?: ParamsGrafo["referencias"]; base?: { nombre: string; denoise: number }; prefijo: string;
};
/** Grafo de UNA escena: texto→imagen (imagen.ts) o, con `base`, imagen→imagen con denoise < 1 conservando el resto del condicionamiento. */
export function construirGrafoEscena(o: OpcionesGrafoEscena) {
  const g = construirGrafoImagen({
    modo: "texto", checkpoint: nombreComfy(o.modelo), loras: o.loras, prompt: o.prompt, negativo: o.negativo, semilla: o.semilla, pasos: PASOS_BASE, cfg: CFG_BASE,
    denoise: o.base ? o.base.denoise : 1, ancho: o.ancho, alto: o.alto, prefijo: o.prefijo, ...(o.referencias ? { referencias: o.referencias } : {}),
  });
  if (o.base) {
    g.imgBase = { class_type: "LoadImage", inputs: { image: o.base.nombre } };
    g.imgEscala = { class_type: "ImageScale", inputs: { image: ["imgBase", 0], upscale_method: "lanczos", width: o.ancho, height: o.alto, crop: "center" } };
    g.latente = { class_type: "VAEEncode", inputs: { pixels: ["imgEscala", 0], vae: ["ckpt", 2] } };
  }
  return g;
}
export const arquitecturaDe = (m: Resource) => normalizarArquitectura(m.architecture);
export function resolucionEscena(arq: Arquitectura | null, aspecto: string, m: Resource): { ancho: number; alto: number; avisos: string[] } {
  if (!arq) throw new ErrorBloqueo(`No se reconoce la arquitectura del modelo (${m.architecture ?? "sin dato"}); no se puede calcular la resolución.`);
  const r = resolucionParaAspecto(arq, aspecto);
  if ("error" in r) throw new ErrorBloqueo(r.error);
  return { ancho: r.width, alto: r.height, avisos: r.avisos };
}
export const negativoPara = (arq: Arquitectura | null, guia: Guia): string => (arq && !PERFILES[arq].usaNegativo ? "" : guia.negativo?.trim() || (arq ? PERFILES[arq].negativoPorDefecto : ""));
