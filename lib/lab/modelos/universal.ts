// Clasificación UNIVERSAL de un archivo de modelo: añade a clasificar.ts (tensores/metadatos) la CLASE de biblioteca
// (checkpoint, imagen, vídeo, LoRA, VAE, ControlNet, codificador de texto, audio, restaurador, asistente local, workflow,
// desconocido), la cuantización legible (fp16/bf16/fp8/int8/nvfp4/GGUF Qx), las variantes por firmas (integradas + JSON del
// usuario, ver firmas.ts), las dependencias y la evidencia de cada conclusión.
// Reglas: (1) los formatos pickle (.ckpt/.pt/.pth/.bin) NO se abren: solo nombre, carpeta y tamaño (pista débil);
// (2) la evidencia de tensores manda; un nombre de archivo solo rellena lo que los tensores no pudieron decir y se etiqueta
// «solo nombre de archivo (débil)»; (3) `verificado` es false salvo firmas del usuario con sha256Prueba.
// Dependencias: ./clasificar.ts, ./cabeceras.ts (tipos), ./firmas.ts. Sin E/S: funciones puras sobre la cabecera ya leída.
// Las dependencias por familia salen de docs/lab/investigacion/PLAN_DESCARGAS.md (NO verificadas en el PC).
import type { LecturaCabecera } from "./cabeceras.ts";
import type { ResultadoClasificacion } from "./clasificar.ts";
import { FIRMAS_INTEGRADAS, evaluarFirmas, type ClaseModelo, type Firma, type TipoEvidencia } from "./firmas.ts";

export const ETIQUETA_FAMILIA: Readonly<Record<string, string>> = {
  sd15: "SD 1.5", sdxl: "SDXL", "sdxl-pony": "SDXL (Pony)", "sdxl-illustrious": "SDXL (Illustrious/NoobAI)", flux1: "FLUX.1", flux2: "FLUX.2",
  "qwen-image": "Qwen-Image (incluye Edit: misma arquitectura)", "z-image": "Z-Image", hidream: "HiDream", "wan2.1": "Wan 2.1", "wan2.2": "Wan 2.2",
  wan: "Wan 2.1 / 2.2 (no distinguibles)", hunyuanvideo: "HunyuanVideo", t5xxl: "T5-XXL", "umt5-xxl": "umT5-XXL", "clip-l": "CLIP-L", "clip-g": "CLIP-G",
  "qwen2.5-vl": "Qwen2.5-VL", qwen3: "Qwen3", llama: "Llama", "clip-vision-h": "CLIP visión H", "clip-vision-bigg": "CLIP visión bigG",
  "clip-vision-l": "CLIP visión L", siglip: "SigLIP", esrgan: "ESRGAN / Real-ESRGAN", swinir: "SwinIR / HAT",
};

/** Dependencias típicas por familia (texto; «según PLAN_DESCARGAS, sin verificar en el PC»). */
const DEPENDENCIAS: Readonly<Record<string, readonly string[]>> = {
  "wan2.1": ["Codificador de texto umT5-XXL", "VAE de Wan 2.1 (16 canales)", "CLIP visión H (solo I2V de Wan 2.1)"],
  "wan2.2": ["Codificador de texto umT5-XXL", "VAE de Wan 2.1 (A14B) o VAE de Wan 2.2 de 48 canales (solo TI2V-5B)"],
  wan: ["Codificador de texto umT5-XXL", "VAE de Wan (según la variante)"],
  "qwen-image": ["Codificador Qwen2.5-VL 7B", "VAE de Qwen-Image"],
  "z-image": ["Codificador Qwen3 4B", "VAE tipo FLUX (ae)"],
  flux1: ["Codificadores T5-XXL y CLIP-L", "VAE de FLUX (ae)"],
  flux2: ["Codificador de texto de FLUX.2 (LLM grande)", "VAE de FLUX.2"],
  hidream: ["Cuatro codificadores: CLIP-L, CLIP-G, T5-XXL y un Llama", "VAE tipo FLUX"],
  hunyuanvideo: ["Codificadores de texto de HunyuanVideo", "VAE de HunyuanVideo"],
};

export type Cuantizacion = { etiqueta: string; detalle: string };
export type FamiliaUniversal = { id: string | null; etiqueta: string; evidencia: TipoEvidencia | null; evidencias: string[]; confianza: "alta" | "media" | "baja"; verificado: boolean; candidatas: string[] };
export type VarianteAplicada = { id: string; etiqueta: string; evidencia: TipoEvidencia; verificado: boolean; origen: "integrada" | "usuario"; nota: string | null };
export type ClasificacionUniversal = {
  clase: ClaseModelo;
  evidenciaClase: TipoEvidencia | "formato inseguro: no se abre";
  familia: FamiliaUniversal;
  variantes: VarianteAplicada[];
  cuantizacion: Cuantizacion;
  dependencias: string[];
  /** true si TODA la identificación descansa en nombre/carpeta (débil) o el archivo no se pudo abrir. */
  soloPistaDebil: boolean;
  avisos: string[];
};

const RE_COMPLETO = /^(?:first_stage_model\.|cond_stage_model\.|conditioner\.embedders\.|vae\.|text_encoders?\.|model\.first_stage_model\.)/;
const FAMILIAS_VIDEO = new Set(["wan2.1", "wan2.2", "wan", "hunyuanvideo"]);

function evidenciaFamilia(c: ResultadoClasificacion): TipoEvidencia {
  const fam = c.familia.valor;
  if (fam === "sdxl-pony" || fam === "sdxl-illustrious") return "metadatos de cabecera";
  const ev = c.familia.evidencia.join(" ");
  if (/general\.architecture|Solo por metadatos|metadatos de arquitectura/.test(ev) && !/claves|bloques|capa|dimensi/i.test(ev)) return "metadatos de cabecera";
  return "nombres de tensores";
}

export function describirCuantizacion(c: ResultadoClasificacion): Cuantizacion {
  const p = c.precision;
  const q = c.detalle.cuantizacion_gguf;
  if (q) return { etiqueta: `GGUF ${q}`, detalle: `Cuantización declarada por el archivo (${q}). ${p.evidencia.join("; ")}` };
  switch (p.etiqueta) {
    case "cuantizado-gguf": return { etiqueta: `GGUF ${p.dominante ?? "?"}`, detalle: `Tipo de tensor dominante ${p.dominante ?? "?"}. ${p.evidencia.join("; ")}` };
    case "fp8": return { etiqueta: c.avisos.some((a) => /scaled_fp8|comfy_quant/.test(a)) ? "fp8 (con escalas)" : "fp8", detalle: p.evidencia.join("; ") };
    case "nvfp4-probable": return { etiqueta: "nvfp4 (probable)", detalle: p.evidencia.join("; ") };
    case "mixta": return { etiqueta: `mixta (${p.dominante ?? "?"} domina)`, detalle: p.evidencia.join("; ") };
    case "desconocida": return { etiqueta: "desconocida", detalle: p.evidencia.join("; ") || "Sin tensores que medir." };
    default: return { etiqueta: p.etiqueta, detalle: p.evidencia.join("; ") };
  }
}

function claseProvisional(lectura: LecturaCabecera, c: ResultadoClasificacion, nombres: readonly string[]): { clase: ClaseModelo; evidencia: TipoEvidencia } {
  const t = c.tipo.valor;
  const fam = c.familia.valor;
  switch (t) {
    case "lora": case "lycoris": return { clase: "lora", evidencia: "nombres de tensores" };
    case "vae": return { clase: "vae", evidencia: "nombres de tensores" };
    case "controlnet": case "ipadapter": return { clase: "controlnet", evidencia: "nombres de tensores" };
    case "codificador-texto": case "clip-vision": return { clase: "codificador-texto", evidencia: "nombres de tensores" };
    case "upscaler": return { clase: "restaurador", evidencia: "nombres de tensores" };
    case "modelo-base": {
      const ev: TipoEvidencia = c.tipo.evidencia.some((e) => /general\.architecture/.test(e)) ? "metadatos de cabecera" : "nombres de tensores";
      if (nombres.some((n) => RE_COMPLETO.test(n))) return { clase: "checkpoint", evidencia: ev };
      if (FAMILIAS_VIDEO.has(fam)) return { clase: "modelo-video", evidencia: ev };
      return { clase: "modelo-imagen", evidencia: ev };
    }
    default: break;
  }
  if (lectura.formato === "gguf" && nombres.some((n) => n === "token_embd.weight") && nombres.some((n) => /^blk\.\d+\.attn_(?:q|qkv)\./.test(n)) && !nombres.some((n) => /^enc\.blk\./.test(n))) {
    return { clase: "asistente-local", evidencia: "nombres de tensores" };
  }
  return { clase: "desconocido", evidencia: "solo nombre de archivo (débil)" };
}

export type OpcionesUniversal = { ruta: string; firmasUsuario?: readonly Firma[] };

export function clasificarUniversal(lectura: LecturaCabecera, c: ResultadoClasificacion, o: OpcionesUniversal): ClasificacionUniversal {
  const ruta = o.ruta.replace(/\\/g, "/");
  const partes = ruta.split("/").filter(Boolean);
  const nombre = (partes[partes.length - 1] ?? "").toLowerCase();
  const segmentosCarpeta = partes.slice(0, -1).map((s) => s.toLowerCase());
  const avisos: string[] = [...c.avisos];
  const abierto = lectura.formato === "safetensors" || lectura.formato === "gguf";
  const nombresTensor: string[] = lectura.formato === "safetensors" ? lectura.tensores.map((t) => t.nombre) : lectura.formato === "gguf" ? lectura.tensores.map((t) => t.nombre) : [];

  let { clase, evidencia: evClase } = abierto ? claseProvisional(lectura, c, nombresTensor) : { clase: "desconocido" as ClaseModelo, evidencia: "solo nombre de archivo (débil)" as TipoEvidencia };
  const famId = c.familia.valor === "pendiente" ? null : c.familia.valor;
  const fam: FamiliaUniversal = famId
    ? { id: famId, etiqueta: ETIQUETA_FAMILIA[famId] ?? famId, evidencia: evidenciaFamilia(c), evidencias: c.familia.evidencia, confianza: c.familia.confianza, verificado: false, candidatas: c.familia.candidatas ?? [] }
    : { id: null, etiqueta: "sin determinar", evidencia: null, evidencias: c.familia.evidencia, confianza: "baja", verificado: false, candidatas: c.familia.candidatas ?? [] };
  if (lectura.formato === "gguf" && clase === "asistente-local") {
    fam.etiqueta = `LLM GGUF${lectura.arquitectura ? ` (arquitectura ${lectura.arquitectura})` : ""}`;
    fam.evidencia = "nombres de tensores"; fam.evidencias = ["token_embd + blk.N.attn_* (estructura de LLM en GGUF)", ...(lectura.arquitectura ? [`general.architecture = ${lectura.arquitectura}`] : [])]; fam.confianza = "media";
  }

  const firmas = [...FIRMAS_INTEGRADAS, ...(o.firmasUsuario ?? [])];
  const aplicadas = evaluarFirmas(firmas, { nombre, segmentosCarpeta, tensores: nombresTensor, claseBase: clase, familiaBase: fam.id });
  let soloDebil = !abierto || clase === "desconocido";
  // Una firma "familia" que fija clase rellena la clase de un archivo que los tensores no pudieron clasificar.
  const fijaClase = aplicadas.find((f) => f.rol === "familia" && f.clase && clase === "desconocido") ?? aplicadas.find((f) => f.clase && !f.soloFamilias && clase === "desconocido");
  if (fijaClase?.clase) {
    clase = fijaClase.clase; evEstablece(fijaClase);
    if (fam.id === null) { fam.etiqueta = fijaClase.etiqueta; fam.evidencia = fijaClase.evidencia; fam.evidencias = [`firma «${fijaClase.id}» (${fijaClase.origen})`]; fam.confianza = "baja"; fam.verificado = fijaClase.verificado; }
  }
  function evEstablece(f: Firma): void { evClase = f.evidencia; soloDebil = f.evidencia === "solo nombre de archivo (débil)"; }
  const variantes: VarianteAplicada[] = aplicadas.map((f) => ({ id: f.id, etiqueta: f.etiqueta, evidencia: f.evidencia, verificado: f.verificado, origen: f.origen, nota: f.nota ?? null }));

  if (fam.id === "sdxl-illustrious" && !variantes.some((v) => v.id === "illustrious")) {
    variantes.push({ id: "illustrious", etiqueta: "IllustriousXL / NoobAI (SDXL)", evidencia: "metadatos de cabecera", verificado: false, origen: "integrada", nota: "Los metadatos del archivo (modelspec/ss_*) lo mencionan; no se comprobó con un archivo real." });
  }
  if (lectura.formato === "formato-inseguro") avisos.unshift("No se abre: formato inseguro (pickle). La clasificación usa solo nombre, carpeta y tamaño y es una pista débil.");
  if ((lectura.formato === "invalido" || lectura.formato === "desconocido") && !avisos.length) avisos.push(lectura.error);
  if (variantes.some((v) => v.evidencia === "solo nombre de archivo (débil)")) avisos.push("Hay etiquetas deducidas solo del nombre de archivo (débiles): no demuestran compatibilidad.");

  const dependencias: string[] = [];
  if (clase === "lora" && fam.id) dependencias.push(`Modelo base de la familia ${fam.etiqueta} (el LoRA no sirve para otra familia sin comprobarlo)`);
  if ((clase === "modelo-imagen" || clase === "modelo-video") && fam.id) for (const d of DEPENDENCIAS[fam.id] ?? []) dependencias.push(d);
  if (clase === "checkpoint") dependencias.push("Normalmente ninguna: incluye codificadores y VAE (no verificado)");
  for (const f of aplicadas) for (const d of f.dependencias ?? []) dependencias.push(`${f.etiqueta}: ${d}`);
  if (dependencias.length) dependencias.push("Dependencias según la documentación pública (PLAN_DESCARGAS): no verificadas en el PC.");

  return {
    clase, evidenciaClase: lectura.formato === "formato-inseguro" && clase === "desconocido" ? "formato inseguro: no se abre" : evClase,
    familia: fam, variantes, cuantizacion: abierto ? describirCuantizacion(c) : { etiqueta: "no se abre", detalle: "Formato no inspeccionable; solo tamaño." }, dependencias,
    soloPistaDebil: soloDebil, avisos,
  };
}
