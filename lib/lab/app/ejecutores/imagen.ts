// Aplicación de laboratorio — ejecutores de la cola para imagen.
// "editar-imagen": operaciones REALES con ffmpeg (recortar, redimensionar, girar, voltear, ajustar color, ampliar lienzo con
//   color o espejo, difuminar, pixelar; las tres últimas de ajuste admiten máscara para actuar solo en la zona pintada).
// "crear-imagen" y "editar-imagen-ia": construyen un grafo ComfyUI en formato API con nodos del núcleo y lo ejecutan con
//   clienteComfy (ver comfy.ts). Sin ComfyUI o sin checkpoint en la tabla «recursos», disponible() devuelve el motivo y la
//   cola deja el trabajo «pendiente de validación»: nunca se simula un resultado.
// Seguridad: los parámetros nunca contienen rutas; las versiones se localizan en <datos>/imagen-edicion/<dueño>/<historial>/
//   con nombres validados por expresión regular, y las máscaras salen de las subidas del propio dueño.
// Referencias @n: técnica elegida según el /object_info real (tecnicas.ts; hoy IP-Adapter); las no instaladas se explican en
//   «referencias-no-usadas.txt» y no entran en el grafo.
// Sin verificar: la ejecución con ComfyUI/GPU real y los nombres de checkpoint/LoRA tal como los espera ComfyUI (aquí se usa
//   el nombre del archivo del recurso).
import { execFile } from "node:child_process";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import { crearAlmacenArchivo } from "../nucleo/almacen.ts";
import type { ArchivoSalida, Ejecutor } from "../nucleo/trabajos.ts";
import type { Resource } from "../../biblioteca/recurso.ts";
import { encodePNG } from "../../edicion/mascaras.ts";
import { planificarOutpaint } from "../../edicion/imagen-editar.ts";
import { PERFILES, esArquitecturaSeparada, normalizarArquitectura, parametrosPorCalidad, refinarArquitectura, resolucionParaAspecto, varianteDeArquitectura, type Arquitectura } from "../../edicion/imagen-arquitectura.ts";
import { mapearReferencias, type ReferenciaMapeada } from "../../edicion/imagen-crear.ts";
import { aplicarReferencias, catalogoDesdeEsquema } from "./tecnicas.ts";
import { planificarSeleccion, type PlanSeleccion } from "../../seleccion/planificador.ts";
import { compatibilidadLoraImagen, resolverComponentes } from "../../seleccion/componentes-imagen.ts";
import { plantillaImagen, type ComponentesSeparados } from "../../workflows/plantillas-imagen.ts";
import { validarGrafoAntesDeEnviar } from "../../motores/validar-workflow.ts";
import { clienteComfy, type ClienteComfy } from "./comfy.ts";
import type { ContextoEjecutores } from "./index.ts";
import { recolectorEstrategia } from "./video.ts";

export const DIR_EDICION = "imagen-edicion";
export const MAX_LADO = 16384;
export const MAX_PIXELES = 100_000_000;
const ARCHIVO_BASE = /^(original\.(png|jpg|webp)|versiones\/v\d{3}-[0-9a-f]{12}\.png)$/;
const ID_SIMPLE = /^[\w-]{1,64}$/;
const COLOR = /^#[0-9a-fA-F]{6}$/;

// ---------------------------------------------------------------- validación numérica
function entero(v: unknown, nombre: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) throw new Error(`«${nombre}» debe ser un número entero entre ${min} y ${max}.`);
  return v;
}
function real(v: unknown, nombre: string, min: number, max: number): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v < min || v > max) throw new Error(`«${nombre}» debe ser un número entre ${min} y ${max}.`);
  return v;
}
const objeto = (v: unknown, que: string): Record<string, unknown> => {
  if (!v || typeof v !== "object" || Array.isArray(v)) throw new Error(`${que} no es válido.`);
  return v as Record<string, unknown>;
};
const texto = (v: unknown, nombre: string, max: number, obligatorio = false): string => {
  const s = typeof v === "string" ? v.trim() : "";
  if (obligatorio && !s) throw new Error(`Falta «${nombre}».`);
  if (s.length > max) throw new Error(`«${nombre}» es demasiado largo (máximo ${max} caracteres).`);
  return s;
};

// ---------------------------------------------------------------- operaciones de edición (ffmpeg)
export type OpImagen =
  | { op: "recortar"; x: number; y: number; ancho: number; alto: number }
  | { op: "redimensionar"; ancho: number; alto: number }
  | { op: "girar"; grados: 90 | 180 | 270 }
  | { op: "voltear"; eje: "horizontal" | "vertical" }
  | { op: "ajustar"; brillo: number; contraste: number; saturacion: number; temperatura: number }
  | { op: "ampliar-lienzo"; izquierda: number; arriba: number; derecha: number; abajo: number; relleno: "color" | "espejo"; color: string }
  | { op: "difuminar"; radio: number }
  | { op: "pixelar"; tamano: number };
export const OPERACIONES_CON_MASCARA = ["ajustar", "difuminar", "pixelar"];

export function validarOperacion(x: unknown): OpImagen {
  const o = objeto(x, "La operación");
  switch (o.op) {
    case "recortar": return { op: "recortar", x: entero(o.x, "x", 0, MAX_LADO), y: entero(o.y, "y", 0, MAX_LADO), ancho: entero(o.ancho, "ancho", 1, MAX_LADO), alto: entero(o.alto, "alto", 1, MAX_LADO) };
    case "redimensionar": {
      const ancho = entero(o.ancho, "ancho", 1, MAX_LADO), alto = entero(o.alto, "alto", 1, MAX_LADO);
      if (ancho * alto > MAX_PIXELES) throw new Error("La imagen resultante sería demasiado grande (máximo 100 megapíxeles).");
      return { op: "redimensionar", ancho, alto };
    }
    case "girar": if (o.grados !== 90 && o.grados !== 180 && o.grados !== 270) throw new Error("Los grados deben ser 90, 180 o 270."); return { op: "girar", grados: o.grados };
    case "voltear": if (o.eje !== "horizontal" && o.eje !== "vertical") throw new Error("El eje debe ser horizontal o vertical."); return { op: "voltear", eje: o.eje };
    case "ajustar": return { op: "ajustar", brillo: real(o.brillo, "brillo", -1, 1), contraste: real(o.contraste, "contraste", 0, 3), saturacion: real(o.saturacion, "saturación", 0, 3), temperatura: real(o.temperatura, "temperatura", -100, 100) };
    case "ampliar-lienzo": {
      const r = { izquierda: entero(o.izquierda, "izquierda", 0, MAX_LADO), arriba: entero(o.arriba, "arriba", 0, MAX_LADO), derecha: entero(o.derecha, "derecha", 0, MAX_LADO), abajo: entero(o.abajo, "abajo", 0, MAX_LADO) };
      if (r.izquierda + r.arriba + r.derecha + r.abajo === 0) throw new Error("Indica al menos un borde que ampliar.");
      if (o.relleno !== "color" && o.relleno !== "espejo") throw new Error("El relleno debe ser «color» o «espejo».");
      const color = typeof o.color === "string" && COLOR.test(o.color) ? o.color : "#000000";
      if (typeof o.color === "string" && o.color !== "" && !COLOR.test(o.color)) throw new Error("El color debe tener la forma #RRGGBB.");
      return { op: "ampliar-lienzo", ...r, relleno: o.relleno, color };
    }
    case "difuminar": return { op: "difuminar", radio: real(o.radio, "radio", 0.5, 100) };
    case "pixelar": return { op: "pixelar", tamano: entero(o.tamano, "tamaño de bloque", 2, 256) };
    default: throw new Error("Operación de edición desconocida.");
  }
}

type Dim = { w: number; h: number };
/** Argumentos de ffmpeg (sin ejecutar) para una operación sobre una imagen de `d` píxeles. Lanza Error si no cabe. */
export function argsOperacion(op: OpImagen, entrada: string, mascara: string | null, salida: string, d: Dim): { args: string[]; salida: Dim } {
  let filtro = "", out: Dim = d, complejo: string | null = null;
  const f2 = (n: number) => n.toFixed(4);
  switch (op.op) {
    case "recortar":
      if (op.x + op.ancho > d.w || op.y + op.alto > d.h) throw new Error(`El recorte se sale de la imagen (${d.w}×${d.h}).`);
      filtro = `crop=${op.ancho}:${op.alto}:${op.x}:${op.y}`; out = { w: op.ancho, h: op.alto }; break;
    case "redimensionar": filtro = `scale=${op.ancho}:${op.alto}:flags=lanczos`; out = { w: op.ancho, h: op.alto }; break;
    case "girar":
      filtro = op.grados === 90 ? "transpose=1" : op.grados === 270 ? "transpose=2" : "hflip,vflip";
      if (op.grados !== 180) out = { w: d.h, h: d.w };
      break;
    case "voltear": filtro = op.eje === "horizontal" ? "hflip" : "vflip"; break;
    case "ajustar": {
      const t = op.temperatura / 200; // -0.5..0.5: cálido sube rojo y baja azul
      filtro = `eq=brightness=${f2(op.brillo)}:contrast=${f2(op.contraste)}:saturation=${f2(op.saturacion)}`;
      if (t !== 0) filtro += `,colorbalance=rs=${f2(t)}:rm=${f2(t)}:rh=${f2(t)}:bs=${f2(-t)}:bm=${f2(-t)}:bh=${f2(-t)}`;
      break;
    }
    case "difuminar": filtro = `gblur=sigma=${f2(op.radio)}`; break;
    case "pixelar": filtro = `scale=${Math.max(1, Math.floor(d.w / op.tamano))}:${Math.max(1, Math.floor(d.h / op.tamano))}:flags=area,scale=${d.w}:${d.h}:flags=neighbor`; break;
    case "ampliar-lienzo": {
      if (op.relleno === "color") {
        out = { w: d.w + op.izquierda + op.derecha, h: d.h + op.arriba + op.abajo };
        filtro = `pad=${out.w}:${out.h}:${op.izquierda}:${op.arriba}:color=0x${op.color.slice(1)}`;
      } else {
        if (op.izquierda > d.w || op.derecha > d.w || op.arriba > d.h + 0 || op.abajo > d.h) throw new Error("Con relleno espejo, cada borde puede ampliarse como mucho el tamaño de la imagen.");
        const partes: string[] = []; let cur = "0:v", n = 0, w = d.w, h = d.h;
        const paso = (cond: number, hor: boolean, inicio: boolean) => {
          if (!cond) return;
          const a = `a${n}`, b = `b${n}`, c = `c${n}`, t = `t${n}`; n++;
          const recorte = hor ? `crop=${cond}:${h}:${inicio ? 0 : w - cond}:0,hflip` : `crop=${w}:${cond}:0:${inicio ? 0 : h - cond},vflip`;
          partes.push(`[${cur}]split[${a}][${b}]`, `[${b}]${recorte}[${c}]`, `[${inicio ? c : a}][${inicio ? a : c}]${hor ? "hstack" : "vstack"}[${t}]`);
          cur = t; if (hor) w += cond; else h += cond;
        };
        paso(op.izquierda, true, true); paso(op.derecha, true, false); paso(op.arriba, false, true); paso(op.abajo, false, false);
        out = { w, h };
        complejo = `${partes.join(";")};[${cur}]format=rgb24[out]`;
      }
      break;
    }
  }
  if (out.w * out.h > MAX_PIXELES || out.w > MAX_LADO || out.h > MAX_LADO) throw new Error("La imagen resultante sería demasiado grande (máximo 100 megapíxeles).");
  const base = ["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", `file:${entrada}`];
  if (mascara) {
    if (!OPERACIONES_CON_MASCARA.includes(op.op)) throw new Error("Esta operación no admite máscara.");
    const fc = `[0:v]format=gbrp,split[o][b];[b]${filtro},format=gbrp[f];[1:v]scale=${d.w}:${d.h},format=gray,format=gbrp[m];[o][f][m]maskedmerge,format=rgb24[out]`;
    return { args: [...base, "-i", `file:${mascara}`, "-filter_complex", fc, "-map", "[out]", "-frames:v", "1", "-an", `file:${salida}`], salida: out };
  }
  if (complejo) return { args: [...base, "-filter_complex", complejo, "-map", "[out]", "-frames:v", "1", "-an", `file:${salida}`], salida: out };
  return { args: [...base, "-vf", `${filtro},format=rgb24`, "-frames:v", "1", "-an", `file:${salida}`], salida: out };
}

function correr(cmd: string, args: string[], senal?: AbortSignal, tiempoMs = 120_000): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((ok) => {
    execFile(cmd, args, { signal: senal, timeout: tiempoMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      ok({ code, stdout: String(stdout), stderr: String(stderr) });
    });
  });
}
/** Dimensiones reales (ffprobe). Rechaza imágenes de más de 100 MP. */
export async function dimensiones(ruta: string, senal?: AbortSignal): Promise<Dim> {
  const r = await correr("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", `file:${ruta}`], senal, 30_000);
  const [w, h] = r.stdout.trim().split(",").map(Number);
  if (r.code !== 0 || !Number.isInteger(w) || !Number.isInteger(h) || w < 1 || h < 1) throw new Error("No se pudo leer el tamaño de la imagen (¿ffprobe instalado y archivo válido?).");
  if (w * h > MAX_PIXELES) throw new Error("La imagen supera los 100 megapíxeles y no se procesa.");
  return { w, h };
}
async function ffmpeg(args: string[], senal: AbortSignal) {
  const r = await correr("ffmpeg", args, senal);
  if (r.code !== 0) throw new Error(`ffmpeg falló: ${r.stderr.trim().split("\n").slice(-2).join(" ").slice(0, 300) || "error desconocido"}`);
}

/** Ruta de un archivo de un historial, comprobando que queda dentro de su carpeta. */
export function rutaVersion(datos: string, dueno: string, historialId: string, archivo: string): string {
  if (!ID_SIMPLE.test(dueno) || !ID_SIMPLE.test(historialId) || !ARCHIVO_BASE.test(archivo)) throw new Error("Versión base no válida.");
  const raiz = resolve(datos, DIR_EDICION, dueno, historialId);
  const r = resolve(raiz, archivo);
  if (!r.startsWith(raiz + sep)) throw new Error("Versión base no válida.");
  return r;
}

type ParamsBase = { historialId: string; baseId: string; archivo: string };
function validarBase(o: Record<string, unknown>): ParamsBase {
  const historialId = texto(o.historialId, "historial", 64, true), archivo = texto(o.archivo, "archivo", 80, true), baseId = texto(o.baseId, "versión base", 64, true);
  if (!ID_SIMPLE.test(historialId) || !ID_SIMPLE.test(baseId) || !ARCHIVO_BASE.test(archivo)) throw new Error("Versión base no válida.");
  return { historialId, baseId, archivo };
}
export type ParamsEditar = ParamsBase & { operacion: OpImagen; mascaraId: string | null };
export function validarParamsEditar(x: unknown): ParamsEditar {
  const o = objeto(x, "Los parámetros");
  const operacion = validarOperacion(o.operacion);
  const mascaraId = o.mascaraId === null || o.mascaraId === undefined || o.mascaraId === "" ? null : texto(o.mascaraId, "máscara", 64);
  if (mascaraId !== null && !ID_SIMPLE.test(mascaraId)) throw new Error("Máscara no válida.");
  if (mascaraId && !OPERACIONES_CON_MASCARA.includes(operacion.op)) throw new Error("Esta operación no admite máscara.");
  return { ...validarBase(o), operacion, mascaraId };
}

// ---------------------------------------------------------------- recursos y grafo ComfyUI
export async function leerRecursos(datos: string): Promise<Resource[]> {
  // crearAlmacenArchivo devuelve la instancia compartida del proceso: ve al momento lo que escribe Modelos.
  return (await crearAlmacenArchivo<Resource & { id: string }>(join(resolve(datos), "tablas"), "recursos").list()) as Resource[];
}
const instalado = (r: Resource) => r.inventory === "instalado" || r.inventory === "verificado";
const esModeloImagen = (r: Resource) => (r.kind === "checkpoint" || r.kind === "diffusion-image") && instalado(r);
const nombreComfy = (r: Resource) => basename(r.physicalPath ?? r.name);

export type ParamsGrafo = {
  modo: "texto" | "inpaint" | "editar";
  checkpoint: string;
  loras: { nombre: string; peso: number }[];
  prompt: string; negativo: string;
  semilla: number; pasos: number; cfg: number; sampler?: string; scheduler?: string; denoise: number;
  ancho: number; alto: number;
  imagen?: string; mascara?: string; crecerMascara?: number;
  prefijo: string;
  /** Referencias @n ya mapeadas a técnicas instaladas (tecnicas.ts) y el nombre con que se suben a ComfyUI. */
  referencias?: { mapeadas: ReferenciaMapeada[]; imagenes: string[]; esquema: Record<string, unknown> | undefined };
  /**
   * Bloque I (aditivo): arquitecturas con UNET + text encoder(s) + VAE separados (Z-Image, FLUX.1/2, Qwen-Image…). Si se indican
   * `arquitectura` y `componentes`, la topología la elige plantillas-imagen.ts; si no hay plantilla verificada se LANZA un Error con el
   * motivo «arquitectura sin plantilla verificada…». Sin estos campos el grafo es el de siempre (CheckpointLoaderSimple + KSampler).
   */
  arquitectura?: Arquitectura;
  variante?: string | null;
  componentes?: ComponentesSeparados;
  editor?: "plus" | "clasico";
};
export type GrafoApi = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
/** Variante de construirGrafoImagen que devuelve también los avisos de la plantilla. Lanza Error si no hay plantilla verificada. */
export function construirGrafoImagenConAvisos(p: ParamsGrafo): { grafo: GrafoApi; avisos: string[] } {
  if (p.arquitectura && p.componentes) {
    if (p.modo === "inpaint") throw new Error(`arquitectura sin plantilla verificada: el inpaint con máscara solo está implementado para checkpoints SD1.5/SDXL, no para ${PERFILES[p.arquitectura].nombre}.`);
    if (p.referencias?.mapeadas.some((r) => r.estado === "disponible")) throw new Error(`arquitectura sin plantilla verificada: las referencias @n (IP-Adapter) solo funcionan con SD1.5/SDXL, no con ${PERFILES[p.arquitectura].nombre}.`);
    const r = plantillaImagen({ arquitectura: p.arquitectura, variante: p.variante ?? null, modo: p.modo === "editar" ? "editar" : "texto", componentes: p.componentes, loras: p.loras, prompt: p.prompt, negativo: p.negativo, semilla: p.semilla, pasos: p.pasos, cfg: p.cfg, ancho: p.ancho, alto: p.alto, imagen: p.imagen, editor: p.editor, prefijo: p.prefijo });
    if (!r.ok) throw new Error(r.motivo);
    return { grafo: r.grafo, avisos: r.avisos };
  }
  if (p.modo === "editar") throw new Error("arquitectura sin plantilla verificada: la edición por instrucción necesita una arquitectura con cargadores separados (Qwen-Image Edit).");
  return { grafo: construirGrafoCheckpoint(p), avisos: [] };
}
/** Grafo ComfyUI en formato API con nodos del núcleo. Puro: no habla con ComfyUI. */
export function construirGrafoImagen(p: ParamsGrafo): GrafoApi {
  return construirGrafoImagenConAvisos(p).grafo;
}
function construirGrafoCheckpoint(p: ParamsGrafo): GrafoApi {
  const g: GrafoApi = {};
  g.ckpt = { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: p.checkpoint } };
  let modelo: [string, number] = ["ckpt", 0], clip: [string, number] = ["ckpt", 1];
  p.loras.forEach((l, i) => {
    const id = `lora${i + 1}`;
    g[id] = { class_type: "LoraLoader", inputs: { model: modelo, clip, lora_name: l.nombre, strength_model: l.peso, strength_clip: l.peso } };
    modelo = [id, 0]; clip = [id, 1];
  });
  if (p.referencias) modelo = aplicarReferencias(g, modelo, p.referencias.mapeadas, p.referencias.imagenes, p.referencias.esquema);
  g.pos = { class_type: "CLIPTextEncode", inputs: { text: p.prompt, clip } };
  g.neg = { class_type: "CLIPTextEncode", inputs: { text: p.negativo, clip } };
  if (p.modo === "inpaint") {
    g.img = { class_type: "LoadImage", inputs: { image: p.imagen } };
    g.msk = { class_type: "LoadImageMask", inputs: { image: p.mascara, channel: "red" } };
    g.latente = { class_type: "VAEEncodeForInpaint", inputs: { pixels: ["img", 0], vae: ["ckpt", 2], mask: ["msk", 0], grow_mask_by: p.crecerMascara ?? 6 } };
  } else {
    g.latente = { class_type: "EmptyLatentImage", inputs: { width: p.ancho, height: p.alto, batch_size: 1 } };
  }
  g.ks = { class_type: "KSampler", inputs: { model: modelo, seed: p.semilla, steps: p.pasos, cfg: p.cfg, sampler_name: p.sampler ?? "euler", scheduler: p.scheduler ?? "normal", positive: ["pos", 0], negative: ["neg", 0], latent_image: ["latente", 0], denoise: p.denoise } };
  g.dec = { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: ["ckpt", 2] } };
  g.salida = { class_type: "SaveImage", inputs: { images: ["dec", 0], filename_prefix: p.prefijo } };
  return g;
}

const ESTILOS = ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"];
const CALIDADES = ["Normal", "Medio", "Ultra"];
export type ParamsCrear = {
  prompt: string; negativo: string; estilo: string; calidad: string; aspecto: string;
  ancho: number | null; alto: number | null; semillas: number[]; pasos: number; cfg: number;
  modeloId: string | null; loras: { id: string; peso: number }[]; referencias: { indice: number; id: string; rol: string }[];
};
export function validarParamsCrear(x: unknown): ParamsCrear {
  const o = objeto(x, "Los parámetros");
  const semillas = o.semillas;
  if (!Array.isArray(semillas) || semillas.length < 1 || semillas.length > 16) throw new Error("Indica entre 1 y 16 variantes.");
  const sem = semillas.map((s) => entero(s, "semilla", 0, 2 ** 48 - 1));
  const dims = o.ancho === null || o.ancho === undefined ? null : [entero(o.ancho, "ancho", 64, 4096), entero(o.alto, "alto", 64, 4096)];
  if (dims && (dims[0] % 8 || dims[1] % 8)) throw new Error("El ancho y el alto deben ser múltiplos de 8.");
  const estilo = texto(o.estilo, "estilo", 20, true), calidad = texto(o.calidad, "calidad", 10, true);
  if (!ESTILOS.includes(estilo)) throw new Error("Estilo no válido.");
  if (!CALIDADES.includes(calidad)) throw new Error("Calidad no válida.");
  const modeloId = o.modeloId === null || o.modeloId === undefined ? null : texto(o.modeloId, "modelo", 128, true);
  const lorasEnt = Array.isArray(o.loras) ? o.loras : [];
  if (lorasEnt.length > 5) throw new Error("Máximo 5 LoRA.");
  const refsEnt = Array.isArray(o.referencias) ? o.referencias : [];
  if (refsEnt.length > 10) throw new Error("Máximo 10 referencias.");
  return {
    prompt: texto(o.prompt, "descripción", 4000, true), negativo: texto(o.negativo, "negativo", 2000), estilo, calidad,
    aspecto: texto(o.aspecto ?? "1:1", "aspecto", 12) || "1:1",
    ancho: dims ? dims[0] : null, alto: dims ? dims[1] : null, semillas: sem,
    pasos: entero(o.pasos ?? 25, "pasos", 1, 150), cfg: real(o.cfg ?? 7, "cfg", 1, 30), modeloId,
    loras: lorasEnt.map((l) => { const e = objeto(l, "El LoRA"); return { id: texto(e.id, "LoRA", 128, true), peso: real(e.peso, "peso del LoRA", 0, 2) }; }),
    referencias: refsEnt.map((r) => { const e = objeto(r, "La referencia"); return { indice: entero(e.indice, "referencia", 1, 10), id: texto(e.id, "referencia", 64, true), rol: texto(e.rol, "papel", 20, true) }; }),
  };
}

export type ParamsIA = ParamsBase & {
  modo: "inpaint" | "outpaint"; prompt: string; negativo: string; semilla: number; pasos: number; cfg: number; fuerza: number;
  mascaraId: string | null; ampliacion: { izquierda: number; arriba: number; derecha: number; abajo: number } | null;
  modeloId: string | null; loras: { id: string; peso: number }[];
};
export function validarParamsIA(x: unknown): ParamsIA {
  const o = objeto(x, "Los parámetros");
  if (o.modo !== "inpaint" && o.modo !== "outpaint") throw new Error("El modo debe ser inpaint u outpaint.");
  const mascaraId = o.mascaraId === null || o.mascaraId === undefined || o.mascaraId === "" ? null : texto(o.mascaraId, "máscara", 64);
  if (mascaraId !== null && !ID_SIMPLE.test(mascaraId)) throw new Error("Máscara no válida.");
  let ampliacion: ParamsIA["ampliacion"] = null;
  if (o.modo === "inpaint") { if (!mascaraId) throw new Error("Para el inpaint pinta y sube primero la zona a editar (máscara)."); }
  else {
    const a = objeto(o.ampliacion, "La ampliación");
    ampliacion = { izquierda: entero(a.izquierda, "izquierda", 0, 4096), arriba: entero(a.arriba, "arriba", 0, 4096), derecha: entero(a.derecha, "derecha", 0, 4096), abajo: entero(a.abajo, "abajo", 0, 4096) };
    if (ampliacion.izquierda + ampliacion.arriba + ampliacion.derecha + ampliacion.abajo === 0) throw new Error("Indica al menos un borde que ampliar.");
  }
  const lorasEnt = Array.isArray(o.loras) ? o.loras : [];
  if (lorasEnt.length > 5) throw new Error("Máximo 5 LoRA.");
  return {
    ...validarBase(o), modo: o.modo, prompt: texto(o.prompt, "descripción", 4000, true), negativo: texto(o.negativo, "negativo", 2000),
    semilla: entero(o.semilla, "semilla", 0, 2 ** 48 - 1), pasos: entero(o.pasos ?? 25, "pasos", 1, 150), cfg: real(o.cfg ?? 7, "cfg", 1, 30), fuerza: real(o.fuerza ?? 1, "fuerza", 0.05, 1),
    mascaraId, ampliacion, modeloId: o.modeloId === null || o.modeloId === undefined ? null : texto(o.modeloId, "modelo", 128, true),
    loras: lorasEnt.map((l) => { const e = objeto(l, "El LoRA"); return { id: texto(e.id, "LoRA", 128, true), peso: real(e.peso, "peso del LoRA", 0, 2) }; }),
  };
}

/** Memoria y entorno que se pasan al planificador de selección (compartido por páginas y ejecutores). */
export function peticionSeleccion(recursos: Resource[], tarea: Parameters<typeof planificarSeleccion>[0]["tarea"], vramLibreMB: number | null, descargaParcial: boolean): PlanSeleccion {
  return planificarSeleccion({
    tarea, recursos, workflows: [],
    memoria: { vramLibreMB, ramLibreMB: null, permitirDescargaParcial: descargaParcial },
    entorno: { acceptedFormats: ["safetensors", "gguf"], installedNodes: {}, installedResourceIds: recursos.map((r) => r.id), license: { region: null, purpose: "personal", authorizations: [], now: new Date() } },
  });
}

async function motivoComfy(c: ContextoEjecutores): Promise<string | null> {
  const e = await c.motor().estado();
  if (!e.comfy.ok) return `Necesita ComfyUI en marcha: ${e.comfy.motivo}`;
  if (!(await leerRecursos(c.datos)).some(esModeloImagen)) return "No hay ningún modelo de imagen (checkpoint) instalado en la biblioteca de Modelos.";
  return null;
}
async function vramLibre(c: ContextoEjecutores): Promise<number | null> {
  const e = await c.motor().estado();
  if (e.comfy.ok) { const v = e.comfy.dispositivos.map((d) => d.vramLibreMB).find((x): x is number => typeof x === "number"); if (v !== undefined) return v; }
  return Array.isArray(e.gpu) && e.gpu.length ? e.gpu[0].vramLibreMB : null;
}
/** Arquitectura de un modelo de la biblioteca (por la familia detectada y, para Qwen-Image Edit, el nombre del archivo). */
export function arquitecturaDeModelo(m: Resource): Arquitectura | null {
  return refinarArquitectura(normalizarArquitectura(m.architecture), m.name, m.physicalPath ? basename(m.physicalPath) : null);
}
/** Los LoRA de otra arquitectura NO se mezclan: se rechazan con motivo (el archivo se conserva). Desconocida = se permite con aviso. */
function comprobarLoras(modelo: Resource, loras: { r: Resource; peso: number }[]): { nombre: string; peso: number; aviso?: string }[] {
  const arq = arquitecturaDeModelo(modelo);
  return loras.map(({ r, peso }) => {
    if (!arq) return { nombre: nombreComfy(r), peso };
    const c = compatibilidadLoraImagen(r, arq);
    if (c.estado === "incompatible") throw new Error(`LoRA incompatible: ${c.motivo}`);
    return { nombre: nombreComfy(r), peso, ...(c.estado === "desconocida" ? { aviso: c.motivo } : {}) };
  });
}
function resolverModelo(recursos: Resource[], modeloId: string | null, loras: { id: string; peso: number }[], tarea: Parameters<typeof planificarSeleccion>[0]["tarea"], vram: number | null) {
  if (modeloId) {
    const m = recursos.find((r) => r.id === modeloId);
    if (!m || !esModeloImagen(m)) throw new Error("El modelo elegido ya no está instalado en la biblioteca.");
    const ls = comprobarLoras(m, loras.map((l) => { const r = recursos.find((x) => x.id === l.id && x.kind === "lora" && instalado(x)); if (!r) throw new Error("Un LoRA elegido ya no está instalado."); return { r, peso: l.peso }; }));
    return { modelo: m, loras: ls };
  }
  const plan = peticionSeleccion(recursos, tarea, vram, true);
  if (!plan.ok || !plan.modelo) throw new Error(`No hay modelo utilizable: ${plan.bloqueos.join(" ") || "ninguno instalado y compatible."}`);
  return { modelo: plan.modelo.resource, loras: comprobarLoras(plan.modelo.resource, plan.loras.map((l) => ({ r: l.resource, peso: l.weight }))) };
}
const PASOS_POR_DEFECTO = 25, CFG_POR_DEFECTO = 7;
/**
 * Para arquitecturas con perfil por variante (Z-Image, FLUX, Qwen-Image…): pasos/cfg de la calidad pedida salvo que el usuario haya
 * escrito valores distintos de los genéricos (25/7), que se respetan y se avisa. Devuelve avisos (p. ej. «sin verificar»).
 */
export function parametrosDeMuestreo(arq: Arquitectura | null, variante: string | null, calidad: string, pasos: number, cfg: number): { pasos: number; cfg: number; avisos: string[] } {
  const perfil = arq ? parametrosPorCalidad(arq, variante, calidad) : null;
  if (!perfil) return { pasos, cfg, avisos: [] };
  const avisos: string[] = [];
  if (!perfil.verificado) avisos.push(`Calidad ${calidad}: ${perfil.pasos} pasos y cfg ${perfil.cfg} SIN verificar en el código de ComfyUI (${perfil.fuente}).`);
  if (pasos !== PASOS_POR_DEFECTO || cfg !== CFG_POR_DEFECTO) {
    avisos.push(`Se usan tus valores (${pasos} pasos, cfg ${cfg}) en lugar de los recomendados para ${calidad} (${perfil.pasos} pasos, cfg ${perfil.cfg}).`);
    return { pasos, cfg, avisos };
  }
  return { pasos: perfil.pasos, cfg: perfil.cfg, avisos };
}
/** Componentes (text encoder, VAE) de un modelo con cargadores separados, o bloqueo con el motivo exacto. */
export function prepararSeparados(recursos: Resource[], modelo: Resource): { arq: Arquitectura; variante: string | null; componentes: ComponentesSeparados; avisos: string[] } | null {
  const arq = arquitecturaDeModelo(modelo);
  if (!arq) return null;
  const separado = esArquitecturaSeparada(arq) || (arq === "flux" && modelo.kind === "diffusion-image");
  if (!separado) return null;
  if (modelo.kind === "checkpoint" && arq !== "flux") throw new Error(`arquitectura sin plantilla verificada: ${PERFILES[arq].nombre} solo tiene plantilla con UNET + text encoder + VAE separados, y «${modelo.name}» es un checkpoint todo en uno.`);
  if (modelo.kind === "checkpoint") return null; // FLUX.1 todo en uno: se mantiene el camino de siempre
  const variante = varianteDeArquitectura(arq, modelo.name, modelo.physicalPath ? basename(modelo.physicalPath) : null);
  const r = resolverComponentes(recursos, modelo, arq, variante);
  if (!r.ok) throw new Error(`Tarea bloqueada: ${r.motivos.join(" ")}`);
  return { arq, variante, componentes: r.componentes, avisos: r.avisos };
}
/** Valida el grafo contra el /object_info del motor (si hay) antes de enviarlo; lanza Error con los motivos. `refrescar` vuelve a leer el esquema. */
async function validarAntesDeEnviar(c: ContextoEjecutores, grafo: GrafoApi, refrescar: boolean): Promise<void> {
  const motor = c.motor();
  if (refrescar) await motor.estado(true);
  const esquema = typeof motor.esquema === "function" ? motor.esquema() : undefined;
  if (!esquema) return; // sin /object_info no se puede comparar con los nodos instalados (la estructura la comprueba ComfyUI al encolar)
  const v = validarGrafoAntesDeEnviar(grafo, esquema);
  if (!v.ok) throw new Error(`El grafo no es válido para tu ComfyUI y no se envía: ${v.errores.slice(0, 5).join(" ")}`);
}
const extMime = (mime: string) => (mime === "image/jpeg" ? "jpg" : mime === "image/webp" ? "webp" : "png");

export function ejecutoresImagen(c: ContextoEjecutores, deps: { cliente?: (url: string) => ClienteComfy } = {}): Record<string, Ejecutor> {
  const cliente = deps.cliente ?? ((u: string) => clienteComfy(u));

  const editar: Ejecutor = {
    async disponible() {
      const e = await c.motor().estado();
      return e.ffmpeg.ok ? null : `Necesita ffmpeg: ${e.ffmpeg.motivo}`;
    },
    validar: validarParamsEditar,
    async ejecutar(t, ctx) {
      const p = validarParamsEditar(t.parametros);
      const entrada = rutaVersion(c.datos, t.ownerId, p.historialId, p.archivo);
      if (!(await stat(entrada).catch(() => null))?.isFile()) throw new Error("La versión base ya no existe en el disco.");
      const mascara = p.mascaraId ? await c.rutaSubida(t.ownerId, p.mascaraId) : null;
      ctx.progreso(0.1, "Leyendo la imagen");
      const d = await dimensiones(entrada, ctx.senal);
      const salida = join(ctx.dir, "resultado.png");
      const { args, salida: esperado } = argsOperacion(p.operacion, entrada, mascara, salida, d);
      ctx.progreso(0.3, "Aplicando la operación con ffmpeg");
      await ffmpeg(args, ctx.senal);
      const real2 = await dimensiones(salida, ctx.senal);
      if (real2.w !== esperado.w || real2.h !== esperado.h) throw new Error(`La salida mide ${real2.w}×${real2.h} y se esperaba ${esperado.w}×${esperado.h}.`);
      ctx.progreso(1, "Terminado");
      return [{ nombre: "resultado.png", mime: "image/png", bytes: (await stat(salida)).size }];
    },
  };

  const crear: Ejecutor = {
    disponible: () => motivoComfy(c),
    validar: validarParamsCrear,
    async ejecutar(t, ctx) {
      const p = validarParamsCrear(t.parametros);
      const a = await c.ajustes();
      const recursos = await leerRecursos(c.datos);
      const tarea = { tipo: "imagen" as const, capacidades: [], estilo: p.estilo as "Auto", etapa: "base" as const, texto: p.prompt };
      const { modelo, loras } = resolverModelo(recursos, p.modeloId, p.loras, tarea, await vramLibre(c));
      let ancho = p.ancho, alto = p.alto;
      if (ancho === null || alto === null) {
        const arq = arquitecturaDeModelo(modelo);
        if (!arq) throw new Error(`No se reconoce la arquitectura del modelo (${modelo.architecture ?? "sin dato"}); indica ancho y alto.`);
        const r = resolucionParaAspecto(arq, p.aspecto);
        if ("error" in r) throw new Error(r.error);
        ancho = r.width; alto = r.height;
      }
      const arq: Arquitectura | null = arquitecturaDeModelo(modelo);
      // Bloque I: arquitecturas con UNET + text encoder(s) + VAE separados. Si falta un componente la tarea se BLOQUEA con el motivo.
      const sep = prepararSeparados(recursos, modelo);
      const muestreo = sep ? parametrosDeMuestreo(sep.arq, sep.variante, p.calidad, p.pasos, p.cfg) : { pasos: p.pasos, cfg: p.cfg, avisos: [] as string[] };
      const avisosModelo = [...(sep?.avisos ?? []), ...muestreo.avisos, ...loras.flatMap((l) => ("aviso" in l && l.aviso ? [l.aviso] : []))];
      const perfilVariante = arq && sep?.variante ? PERFILES[arq].variantes?.[sep.variante] : undefined;
      const usaNegativo = perfilVariante ? perfilVariante.usaNegativo : arq ? PERFILES[arq].usaNegativo : true;
      const negativo = arq && !usaNegativo ? "" : p.negativo || (perfilVariante ? perfilVariante.negativoPorDefecto : arq ? PERFILES[arq].negativoPorDefecto : "");
      const salidas: ArchivoSalida[] = [];
      const memoria = recolectorEstrategia(ctx); // estrategia de memoria del reintento tras OOM (solo si la hubo)
      const api = cliente(a.comfyUrl);
      // Referencias @n: técnica según lo que ComfyUI tiene REALMENTE instalado (esquema /object_info); lo que no, se informa.
      const entradas: { nombre: string; ruta: string }[] = [];
      let referencias: ParamsGrafo["referencias"];
      const avisos: string[] = [];
      if (p.referencias.length) {
        const motor = c.motor();
        await motor.estado(true);
        const esquema = motor.esquema();
        const mapeadas = arq
          ? mapearReferencias(p.referencias.map((r) => ({ index: r.indice, source: "subida", id: r.id, role: r.rol as never })), arq, catalogoDesdeEsquema(esquema))
          : p.referencias.map((r) => ({ indice: r.indice, rol: r.rol as never, rolCapacidad: "objeto" as const, tecnica: null, estado: "no disponible" as const, motivo: `@${r.indice}: no se reconoce la arquitectura del modelo; la referencia no se usará.` }));
        const imagenes: string[] = [];
        for (const [k, r] of p.referencias.entries()) {
          imagenes.push("");
          if (mapeadas[k].estado !== "disponible") { avisos.push(mapeadas[k].motivo); continue; } // la que no se usa no se abre
          const ruta = await c.rutaSubida(t.ownerId, r.id);
          const ext = /\.(png|jpg|webp)$/.exec(ruta)?.[1];
          if (!ext) throw new Error(`La referencia @${r.indice} no es una imagen (PNG, JPEG o WebP).`);
          imagenes[k] = `referencia-${k + 1}.${ext}`;
          entradas.push({ nombre: imagenes[k], ruta });
        }
        referencias = { mapeadas, imagenes, esquema };
        if (avisos.length) ctx.progreso(0, avisos.join(" "));
      }
      // Las menciones @n no son texto para el modelo de lenguaje del prompt: se quitan.
      const prompt = p.prompt.replace(/@\d{1,2}\b/g, "").replace(/\s{2,}/g, " ").trim();
      for (const [i, semilla] of p.semillas.entries()) {
        if (ctx.senal.aborted) throw new Error("cancelado");
        const grafo = construirGrafoImagen({ modo: "texto", checkpoint: nombreComfy(modelo), loras, prompt, negativo, semilla, pasos: muestreo.pasos, cfg: muestreo.cfg, denoise: 1, ancho, alto, prefijo: `nexus-lab/variante-${i + 1}`, referencias, ...(sep ? { arquitectura: sep.arq, variante: sep.variante, componentes: sep.componentes } : {}) });
        await validarAntesDeEnviar(c, grafo, !!sep);
        const res = await api.ejecutar(grafo, memoria.opciones({ senal: ctx.senal, entradas, progreso: (f, etapa) => ctx.progreso(f === null ? null : (i + f) / p.semillas.length, etapa ? `Variante ${i + 1}/${p.semillas.length}: ${etapa}` : `Variante ${i + 1}/${p.semillas.length}`) }));
        const imagenes = res.filter((r) => r.mime.startsWith("image/"));
        if (!imagenes.length) throw new Error("ComfyUI no devolvió ninguna imagen.");
        for (const [k, im] of imagenes.entries()) {
          const nombre = `variante-${String(i + 1).padStart(2, "0")}${imagenes.length > 1 ? `-${k + 1}` : ""}.${extMime(im.mime)}`;
          await writeFile(join(ctx.dir, nombre), im.datos);
          salidas.push({ nombre, mime: im.mime, bytes: im.datos.byteLength });
        }
      }
      if (avisos.length) {
        const nombre = "referencias-no-usadas.txt";
        const texto = avisos.join("\n") + "\n";
        await writeFile(join(ctx.dir, nombre), texto);
        salidas.push({ nombre, mime: "text/plain", bytes: Buffer.byteLength(texto) });
      }
      if (avisosModelo.length) {
        const nombre = "avisos-modelo.txt";
        const texto = avisosModelo.join("\n") + "\n";
        await writeFile(join(ctx.dir, nombre), texto);
        salidas.push({ nombre, mime: "text/plain", bytes: Buffer.byteLength(texto) });
      }
      salidas.push(...(await memoria.salidas(ctx.dir)));
      ctx.progreso(1, "Terminado");
      return salidas;
    },
  };

  const ia: Ejecutor = {
    disponible: () => motivoComfy(c),
    validar: validarParamsIA,
    async ejecutar(t, ctx) {
      const p = validarParamsIA(t.parametros);
      const a = await c.ajustes();
      const recursos = await leerRecursos(c.datos);
      const tarea = { tipo: "edicion" as const, capacidades: [], estilo: "Auto" as const, etapa: "base" as const, texto: p.prompt };
      const { modelo, loras } = resolverModelo(recursos, p.modeloId, p.loras, tarea, await vramLibre(c));
      const base = rutaVersion(c.datos, t.ownerId, p.historialId, p.archivo);
      if (!(await stat(base).catch(() => null))?.isFile()) throw new Error("La versión base ya no existe en el disco.");
      const d = await dimensiones(base, ctx.senal);
      await mkdir(ctx.dir, { recursive: true });
      let lienzo = join(ctx.dir, "entrada.png"), mascara = join(ctx.dir, "mascara.png"), dl = d;
      if (p.modo === "inpaint") {
        const origen = await c.rutaSubida(t.ownerId, p.mascaraId!);
        await ffmpeg(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", `file:${base}`, "-frames:v", "1", `file:${lienzo}`], ctx.senal);
        await ffmpeg(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", `file:${origen}`, "-vf", `scale=${d.w}:${d.h},format=gray`, "-frames:v", "1", `file:${mascara}`], ctx.senal);
      } else {
        const arq = arquitecturaDeModelo(modelo);
        if (!arq) throw new Error(`No se reconoce la arquitectura del modelo (${modelo.architecture ?? "sin dato"}).`);
        const plan = planificarOutpaint(d.w, d.h, p.ampliacion!, arq);
        if ("error" in plan) throw new Error(plan.error);
        dl = { w: plan.lienzo.w, h: plan.lienzo.h };
        await ffmpeg(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", `file:${base}`, "-vf", `pad=${dl.w}:${dl.h}:${plan.origen.x}:${plan.origen.y}:color=gray,format=rgb24`, "-frames:v", "1", `file:${lienzo}`], ctx.senal);
        await writeFile(mascara, encodePNG(plan.mascara));
      }
      const arq = arquitecturaDeModelo(modelo);
      if (prepararSeparados(recursos, modelo)) throw new Error(`arquitectura sin plantilla verificada: el inpaint/outpaint con máscara solo está implementado para checkpoints SD1.5/SDXL, no para ${PERFILES[arq!].nombre}.`);
      const negativo = arq && !PERFILES[arq].usaNegativo ? "" : p.negativo || (arq ? PERFILES[arq].negativoPorDefecto : "");
      const grafo = construirGrafoImagen({ modo: "inpaint", checkpoint: nombreComfy(modelo), loras, prompt: p.prompt, negativo, semilla: p.semilla, pasos: p.pasos, cfg: p.cfg, denoise: p.fuerza, ancho: dl.w, alto: dl.h, imagen: "entrada.png", mascara: "mascara.png", prefijo: `nexus-lab/${p.modo}` });
      const memoria = recolectorEstrategia(ctx);
      await validarAntesDeEnviar(c, grafo, false);
      const res = await cliente(a.comfyUrl).ejecutar(grafo, memoria.opciones({
        senal: ctx.senal, progreso: (f, etapa) => ctx.progreso(f === null ? null : 0.1 + f * 0.8, etapa),
        entradas: [{ nombre: "entrada.png", ruta: lienzo }, { nombre: "mascara.png", ruta: mascara }],
      }));
      const im = res.find((r) => r.mime.startsWith("image/"));
      if (!im) throw new Error("ComfyUI no devolvió ninguna imagen.");
      const bruto = join(ctx.dir, `ia-bruto.${extMime(im.mime)}`);
      await writeFile(bruto, im.datos);
      // Pegado: solo cambia la zona de la máscara (suavizada); el resto queda idéntico a la versión base.
      const salida = join(ctx.dir, "resultado.png");
      const fc = `[0:v]format=gbrp[o];[1:v]scale=${dl.w}:${dl.h}:flags=lanczos,format=gbrp[e];[2:v]scale=${dl.w}:${dl.h},format=gray,gblur=sigma=3,format=gbrp[m];[o][e][m]maskedmerge,format=rgb24[out]`;
      await ffmpeg(["-hide_banner", "-loglevel", "error", "-nostdin", "-y", "-i", `file:${lienzo}`, "-i", `file:${bruto}`, "-i", `file:${mascara}`, "-filter_complex", fc, "-map", "[out]", "-frames:v", "1", `file:${salida}`], ctx.senal);
      ctx.progreso(1, "Terminado");
      return [{ nombre: "resultado.png", mime: "image/png", bytes: (await stat(salida)).size }, ...(await memoria.salidas(ctx.dir))];
    },
  };

  return { "editar-imagen": editar, "crear-imagen": crear, "editar-imagen-ia": ia };
}
