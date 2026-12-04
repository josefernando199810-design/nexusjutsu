/**
 * Importador de modelos (Fase 6.1-6.2): clasificación por metadatos y patrones de claves de tensores.
 *
 * No se basa solo en el nombre del archivo. Cada resultado lleva nivel de confianza y los motivos
 * que lo justifican; ante datos insuficientes devuelve "desconocido"/"desconocida" o confianza baja.
 * Los formatos pickle (.ckpt/.pt/.pth/.bin) NO se abren nunca: se clasifican como desconocido/requiere revisión.
 * Integración: la capa de catálogo de Codex debería usar `clasificarArchivo` y mapear `tipo` a sus carpetas.
 * Sin verificar: las heurísticas se probaron con cabeceras sintéticas representativas, no con
 * modelos reales; Z-Image y la distinción Wan 2.1/2.2 son orientativas.
 */
import { extname, basename } from "node:path";
import { leerCabeceraSafetensors } from "./safetensors.ts";
import type { CabeceraSafetensors } from "./safetensors.ts";
import { leerCabeceraGguf } from "./gguf.ts";
import type { CabeceraGguf } from "./gguf.ts";
import { ImportadorError } from "./errores.ts";

export type TipoModelo =
  | "checkpoint"
  | "diffusion_model"
  | "lora"
  | "vae"
  | "text_encoder"
  | "controlnet"
  | "upscaler"
  | "clip_vision"
  | "desconocido";

export type ArquitecturaId = "sd15" | "sdxl" | "flux" | "wan" | "qwen_image" | "zimage" | "desconocida";
export type Confianza = "alto" | "medio" | "bajo";
export type FormatoArchivo = "safetensors" | "gguf" | "pickle" | "otro";

export const ETIQUETAS_ARQUITECTURA: Record<ArquitecturaId, string> = {
  sd15: "SD 1.5",
  sdxl: "SDXL",
  flux: "FLUX",
  wan: "Wan 2.1/2.2",
  qwen_image: "Qwen-Image",
  zimage: "Z-Image",
  desconocida: "desconocida",
};

export const EXTENSIONES_PICKLE = [".ckpt", ".pt", ".pth", ".bin", ".pkl", ".pickle"];

export interface InfoLora {
  rango: number | null;
  alfa: number | null;
  variante: string | null;
}

export interface Clasificacion {
  formato: FormatoArchivo;
  tipo: TipoModelo;
  arquitectura: ArquitecturaId;
  etiquetaArquitectura: string;
  confianza: Confianza;
  motivos: string[];
  detalle: string | null;
  seguro: boolean;
  requiereRevision: boolean;
  aviso: string | null;
  lora: InfoLora | null;
  cuantizacion: string | null;
}

export interface EntradaClasificacion {
  nombreArchivo: string;
  safetensors?: CabeceraSafetensors;
  gguf?: CabeceraGguf;
}

interface Hallazgo {
  arq: ArquitecturaId;
  conf: Confianza;
  motivo: string;
}

function hacer(
  formato: FormatoArchivo,
  tipo: TipoModelo,
  arq: ArquitecturaId,
  confianza: Confianza,
  motivos: string[],
  extra: Partial<Clasificacion> = {},
): Clasificacion {
  return {
    formato,
    tipo,
    arquitectura: arq,
    etiquetaArquitectura: ETIQUETAS_ARQUITECTURA[arq],
    confianza,
    motivos,
    detalle: null,
    seguro: true,
    requiereRevision: tipo === "desconocido",
    aviso: null,
    lora: null,
    cuantizacion: null,
    ...extra,
  };
}

function subir(c: Confianza): Confianza {
  return c === "bajo" ? "medio" : "alto";
}

/** Arquitectura declarada en los metadatos (editable por cualquiera: nunca da confianza alta por sí sola). */
function arqDeMetadatos(meta: Record<string, string>): Hallazgo | null {
  const campos: Array<[string, string | undefined]> = [
    ["ss_base_model_version", meta["ss_base_model_version"]],
    ["modelspec.architecture", meta["modelspec.architecture"]],
  ];
  for (const [campo, v] of campos) {
    if (!v) continue;
    const s = v.toLowerCase();
    let arq: ArquitecturaId | null = null;
    if (s.includes("xl")) arq = "sdxl";
    else if (s.includes("flux")) arq = "flux";
    else if (s.includes("wan")) arq = "wan";
    else if (s.includes("qwen")) arq = "qwen_image";
    else if (s.includes("z-image") || s.includes("zimage") || s.includes("z_image")) arq = "zimage";
    else if (s.includes("sd_v1") || s.includes("stable-diffusion-v1") || s.includes("sd1")) arq = "sd15";
    if (arq) return { arq, conf: "medio", motivo: `metadatos declaran ${campo}=${v}` };
  }
  return null;
}

function combinar(claves: Hallazgo | null, meta: Hallazgo | null): { arq: ArquitecturaId; conf: Confianza; motivos: string[] } {
  if (claves && meta) {
    if (claves.arq === meta.arq) {
      return { arq: claves.arq, conf: subir(claves.conf), motivos: [claves.motivo, meta.motivo] };
    }
    return {
      arq: claves.arq,
      conf: "bajo",
      motivos: [claves.motivo, meta.motivo, "los metadatos contradicen las claves de tensores; se prioriza lo observado en las claves"],
    };
  }
  if (claves) return { arq: claves.arq, conf: claves.conf, motivos: [claves.motivo] };
  if (meta) return { arq: meta.arq, conf: "medio", motivos: [meta.motivo, "solo declarado por metadatos, no verificado con las claves"] };
  return { arq: "desconocida", conf: "bajo", motivos: ["no hay patrones de claves ni metadatos que indiquen la arquitectura"] };
}

function numero(v: string | undefined): number | null {
  if (v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/* ---------------------------- LoRA ---------------------------- */

function esLora(claves: string[]): boolean {
  return claves.some(
    (k) =>
      k.includes("lora_down") ||
      k.includes("lora_up") ||
      k.includes(".lora_A") ||
      k.includes(".lora_B") ||
      k.startsWith("lora_unet_") ||
      k.startsWith("lora_te") ||
      k.includes(".hada_w") ||
      k.includes(".lokr_w") ||
      k.includes(".lora.down") ||
      k.includes(".lora.up"),
  );
}

function infoLora(tensores: CabeceraSafetensors["tensores"], meta: Record<string, string>): InfoLora {
  const conteo = new Map<number, number>();
  for (const t of tensores) {
    let r: number | undefined;
    if (/lora_down\.weight$|\.lora_A(\.[A-Za-z0-9_]+)?\.weight$|\.lora\.down\.weight$/.test(t.nombre)) r = t.shape[0];
    else if (/lora_up\.weight$|\.lora_B(\.[A-Za-z0-9_]+)?\.weight$|\.lora\.up\.weight$/.test(t.nombre)) r = t.shape[1];
    if (r !== undefined && r > 0) conteo.set(r, (conteo.get(r) ?? 0) + 1);
  }
  let rango: number | null = null;
  let mejor = 0;
  for (const [r, n] of conteo) {
    if (n > mejor) {
      mejor = n;
      rango = r;
    }
  }
  if (rango === null) rango = numero(meta["ss_network_dim"]);
  const claves = tensores.map((t) => t.nombre);
  let variante: string | null = null;
  if (claves.some((k) => k.includes(".hada_w"))) variante = "LyCORIS LoHa";
  else if (claves.some((k) => k.includes(".lokr_w"))) variante = "LyCORIS LoKr";
  else if (meta["ss_network_module"]?.includes("lycoris")) variante = "LyCORIS";
  return { rango, alfa: numero(meta["ss_network_alpha"]), variante };
}

function arqLora(claves: string[]): Hallazgo | null {
  const algun = (s: string) => claves.some((k) => k.includes(s));
  if (algun("double_blocks") || algun("single_blocks") || algun("single_transformer_blocks")) {
    return { arq: "flux", conf: "alto", motivo: "claves con double_blocks/single_blocks (bloques propios de FLUX)" };
  }
  if (algun("transformer_blocks") && (algun("img_mlp") || algun("txt_mlp") || algun("img_mod") || algun("txt_mod"))) {
    return { arq: "qwen_image", conf: "medio", motivo: "claves transformer_blocks con img_mlp/txt_mlp/img_mod (patrón de Qwen-Image)" };
  }
  if (algun("ff_context")) {
    return { arq: "flux", conf: "medio", motivo: "claves ff_context (patrón MMDiT de estilo FLUX)" };
  }
  if (algun("self_attn") && algun("cross_attn") && algun("blocks")) {
    return { arq: "wan", conf: "medio", motivo: "claves blocks con self_attn y cross_attn (patrón de Wan)" };
  }
  if (algun("noise_refiner") || algun("context_refiner") || algun("cap_embedder")) {
    return { arq: "zimage", conf: "bajo", motivo: "claves noise_refiner/context_refiner (patrón también presente en Lumina 2; no concluyente)" };
  }
  if (algun("lora_te1_") || algun("lora_te2_") || algun("text_encoder_2") || algun("label_emb") || algun("add_embedding")) {
    return { arq: "sdxl", conf: "alto", motivo: "dos codificadores de texto (te1/te2) o label_emb: propio de SDXL" };
  }
  if (claves.some((k) => /transformer_blocks[_.]([1-9])\b/.test(k))) {
    return { arq: "sdxl", conf: "medio", motivo: "bloques transformer profundos (índice >= 1) en el UNet, típico de SDXL" };
  }
  if (algun("lora_te_") && algun("lora_unet_")) {
    return { arq: "sd15", conf: "medio", motivo: "un único codificador de texto (lora_te_) + UNet: típico de SD 1.x (SD 2.x no se descarta)" };
  }
  if (algun("lora_unet_") || algun("unet.")) {
    return { arq: "sd15", conf: "bajo", motivo: "solo claves de UNet con bloques poco profundos: probable SD 1.x, no concluyente" };
  }
  return null;
}

/* ------------------------ Modelos base ------------------------ */

function contextoUnet(tensores: CabeceraSafetensors["tensores"]): number | null {
  const t = tensores.find((x) => /attn2\.to_k\.weight$/.test(x.nombre) && x.shape.length === 2);
  return t ? t.shape[1] : null;
}

function arqModelo(tensores: CabeceraSafetensors["tensores"], claves: string[]): Hallazgo | null {
  const algun = (s: string) => claves.some((k) => k.includes(s));
  if (algun("double_blocks") && algun("single_blocks") && (algun("img_attn") || algun("img_in"))) {
    return { arq: "flux", conf: "alto", motivo: "double_blocks + single_blocks con img_attn (arquitectura FLUX)" };
  }
  if (algun("img_mod") && algun("txt_mlp") && algun("transformer_blocks")) {
    const fuerte = algun("txt_norm") || algun("pos_embed");
    return { arq: "qwen_image", conf: fuerte ? "alto" : "medio", motivo: "transformer_blocks con img_mod/txt_mlp (arquitectura Qwen-Image)" };
  }
  if (algun("cross_attn") && algun("self_attn") && (algun("patch_embedding") || algun("head.head"))) {
    const pe = tensores.find((t) => t.nombre.endsWith("patch_embedding.weight"));
    const hecho = algun("patch_embedding") && algun("text_embedding");
    return {
      arq: "wan",
      conf: hecho ? "alto" : "medio",
      motivo: `bloques self_attn/cross_attn con patch_embedding (familia Wan${pe && pe.shape[1] === 48 ? "; 48 canales de entrada sugiere Wan 2.2 TI2V" : "; la versión 2.1/2.2 no se distingue por las claves"})`,
    };
  }
  if (algun("noise_refiner") && (algun("cap_embedder") || algun("context_refiner"))) {
    return { arq: "zimage", conf: "bajo", motivo: "noise_refiner/cap_embedder (patrón compartido con Lumina 2; no concluyente para Z-Image)" };
  }
  const unet = algun("input_blocks.") && algun("middle_block.");
  const unetDiff = algun("down_blocks.") && algun("mid_block.") && algun("up_blocks.") && algun("conv_in") && algun("time_embedding");
  if (unet || unetDiff) {
    const ctx = contextoUnet(tensores);
    const sdxlClave = algun("conditioner.embedders.1") || algun("label_emb") || algun("add_embedding");
    if (sdxlClave || ctx === 2048) {
      return { arq: "sdxl", conf: sdxlClave && ctx === 2048 ? "alto" : "medio", motivo: "UNet con label_emb/embedders 1 o contexto de 2048: SDXL" };
    }
    if (ctx === 768) {
      const clipL = algun("cond_stage_model.transformer.text_model") || algun("text_encoder.text_model");
      return { arq: "sd15", conf: clipL ? "alto" : "medio", motivo: "UNet con contexto de atención de 768 sin label_emb: SD 1.x" };
    }
    if (ctx === 1024) {
      return { arq: "desconocida", conf: "bajo", motivo: "UNet con contexto de 1024: probablemente SD 2.x, no soportado como base" };
    }
    return { arq: "desconocida", conf: "bajo", motivo: "UNet de tipo SD, pero sin dimensión de contexto reconocible" };
  }
  return null;
}

function canalesVae(tensores: CabeceraSafetensors["tensores"]): number | null {
  const t = tensores.find((x) => /(^|\.)decoder\.conv_in\.weight$/.test(x.nombre) && x.shape.length === 4);
  return t ? t.shape[1] : null;
}

/* ------------------------ Clasificación ------------------------ */

export function clasificarSafetensors(tensores: CabeceraSafetensors["tensores"], meta: Record<string, string>): Clasificacion {
  const claves = tensores.map((t) => t.nombre);
  const algun = (s: string) => claves.some((k) => k.includes(s));
  const metaArq = arqDeMetadatos(meta);
  const f = "safetensors" as const;

  if (claves.length === 0) {
    return hacer(f, "desconocido", "desconocida", "bajo", ["el archivo no contiene tensores"]);
  }

  // LoRA
  if (esLora(claves)) {
    const h = combinar(arqLora(claves), metaArq);
    const lora = infoLora(tensores, meta);
    return hacer(f, "lora", h.arq, h.conf, ["claves tipo lora_down/lora_up o lora_A/lora_B", ...h.motivos], { lora });
  }

  // ControlNet
  if (
    algun("controlnet_cond_embedding") || algun("input_hint_block") || algun("controlnet_blocks") ||
    algun("controlnet_x_embedder") || algun("zero_convs") || algun("control_model.")
  ) {
    const h = combinar(arqModelo(tensores, claves), metaArq);
    return hacer(f, "controlnet", h.arq, h.conf === "alto" ? "medio" : h.conf, ["claves de ControlNet (hint block / zero_convs / controlnet_blocks)", ...h.motivos]);
  }

  // Ampliadores (ESRGAN/RealESRGAN y similares)
  if (
    algun("RRDB_trunk") || algun("conv_up1") || algun("model.1.sub.") ||
    (algun("conv_first") && (algun("body.") || algun("conv_hr"))) || algun("residual_group.blocks")
  ) {
    return hacer(f, "upscaler", "desconocida", "medio", ["claves de red de super-resolución (RRDB/conv_first/conv_up)"], {
      detalle: "Ampliador de imagen; la arquitectura base no aplica.",
    });
  }

  // Difusión / checkpoint
  const hallazgoArq = arqModelo(tensores, claves);
  const prefijoDifusion = algun("diffusion_model.");
  const esDifusion = hallazgoArq !== null || prefijoDifusion;
  const hasVae = claves.some((k) => k.startsWith("first_stage_model.") || k.startsWith("vae.") || k.includes(".first_stage_model."));
  const hasTe = algun("cond_stage_model.") || algun("conditioner.embedders") || algun("text_encoders.");
  const hasCabezaVisual = algun("vision_model.") || algun("visual.");
  if (esDifusion && !(hasCabezaVisual && !hallazgoArq && !prefijoDifusion)) {
    const h = combinar(hallazgoArq, metaArq);
    const completo = hasVae || hasTe;
    return hacer(f, completo ? "checkpoint" : "diffusion_model", h.arq, h.conf, [
      completo
        ? "contiene el modelo de difusión junto con VAE y/o codificador de texto"
        : "contiene solo el modelo de difusión (sin VAE ni codificador de texto)",
      ...h.motivos,
    ]);
  }

  // Codificadores de texto / visión
  const tieneTexto = algun("text_model.encoder.layers") || algun("transformer.resblocks") || algun("text_model.embeddings");
  const tieneVision = algun("vision_model.encoder.layers") || algun("visual.transformer.resblocks") || algun("vision_model.embeddings");
  const esLlm = algun("model.layers.") && algun("embed_tokens");
  const esT5 = algun("encoder.block.") && (algun("shared.weight") || algun("SelfAttention"));
  if (tieneVision && !esLlm) {
    return hacer(f, "clip_vision", "desconocida", tieneTexto ? "bajo" : "medio", [
      tieneTexto ? "contiene torre de visión y de texto (CLIP completo)" : "solo torre de visión CLIP (vision_model)",
    ], { requiereRevision: tieneTexto });
  }
  if (esLlm) {
    return hacer(f, "text_encoder", "desconocida", "medio", ["claves tipo LLM (model.layers + embed_tokens)"], {
      detalle: algun("visual.") ? "LLM con torre visual (tipo Qwen-VL)" : "LLM como codificador de texto (Qwen/Gemma/Llama u otro)",
    });
  }
  if (esT5) {
    return hacer(f, "text_encoder", "desconocida", "medio", ["claves encoder.block + SelfAttention (T5/UMT5)"], { detalle: "T5 o UMT5" });
  }
  if (tieneTexto) {
    return hacer(f, "text_encoder", "desconocida", "medio", ["claves de torre de texto CLIP"], { detalle: "CLIP (L/G u OpenCLIP)" });
  }

  // VAE
  const vaeSd = algun("encoder.down") && algun("decoder.up");
  const vaeSd2 = hasVae && !prefijoDifusion;
  const vaeWan = algun("downsamples") && algun("upsamples");
  if (vaeSd || vaeSd2 || vaeWan || (algun("encoder.conv_in") && algun("decoder.conv_in"))) {
    if (vaeWan) {
      return hacer(f, "vae", "wan", "medio", ["VAE con downsamples/upsamples 3D (VAE de Wan)"], {
        detalle: "El mismo VAE se usa también con Qwen-Image.",
      });
    }
    const ch = canalesVae(tensores);
    if (ch === 16) {
      return hacer(f, "vae", "flux", "bajo", ["VAE de 16 canales latentes (FLUX/SD3 comparten esta forma)"], {
        detalle: "VAE de 16 canales: FLUX u otros modelos de 16 canales.",
      });
    }
    return hacer(f, "vae", "desconocida", "medio", [
      ch === 4 ? "VAE de 4 canales latentes (SD 1.5/SDXL no se distinguen por las claves)" : "claves de VAE (encoder/decoder)",
    ], { detalle: ch === 4 ? "Compatible con la familia SD 1.5/SDXL; verificar la base." : null });
  }

  return hacer(f, "desconocido", metaArq?.arq ?? "desconocida", "bajo", ["patrones de claves no reconocidos", ...(metaArq ? [metaArq.motivo] : [])]);
}

const ARQ_GGUF_DIFUSION: Record<string, ArquitecturaId> = {
  flux: "flux", sdxl: "sdxl", sd1: "sd15", wan: "wan", qwen_image: "qwen_image", qwenimage: "qwen_image",
};
const ARQ_GGUF_TEXTO = ["t5", "t5encoder", "umt5", "clip", "llama", "qwen2", "qwen2vl", "qwen3", "gemma", "gemma2", "gemma3", "mistral"];

export function clasificarGguf(g: CabeceraGguf): Clasificacion {
  const arq = g.arquitectura?.toLowerCase() ?? null;
  const extra = { cuantizacion: g.cuantizacion };
  const f = "gguf" as const;
  if (!arq) return hacer(f, "desconocido", "desconocida", "bajo", ["GGUF sin general.architecture"], extra);
  const tipoGeneral = g.metadatos["general.type"];
  if (tipoGeneral === "adapter") {
    return hacer(f, "lora", ARQ_GGUF_DIFUSION[arq] ?? "desconocida", "bajo", ["general.type=adapter"], extra);
  }
  if (ARQ_GGUF_DIFUSION[arq]) {
    return hacer(f, "diffusion_model", ARQ_GGUF_DIFUSION[arq], "alto", [`general.architecture=${arq}`], extra);
  }
  if (ARQ_GGUF_TEXTO.includes(arq)) {
    return hacer(f, "text_encoder", "desconocida", "medio", [`general.architecture=${arq}`], {
      ...extra,
      detalle: `Codificador/LLM GGUF (${arq})`,
    });
  }
  return hacer(f, "desconocido", "desconocida", "bajo", [`arquitectura GGUF no reconocida: ${arq}`], extra);
}

export function clasificarEntrada(entrada: EntradaClasificacion): Clasificacion {
  if (entrada.safetensors) return clasificarSafetensors(entrada.safetensors.tensores, entrada.safetensors.metadatos);
  if (entrada.gguf) return clasificarGguf(entrada.gguf);
  return hacer("otro", "desconocido", "desconocida", "bajo", ["sin cabecera que analizar"]);
}

/** Clasifica un archivo leyendo solo su cabecera. Nunca abre formatos pickle. */
export async function clasificarArchivo(ruta: string): Promise<Clasificacion> {
  const ext = extname(ruta).toLowerCase();
  if (EXTENSIONES_PICKLE.includes(ext)) {
    return hacer("pickle", "desconocido", "desconocida", "bajo", ["formato inseguro: no se abre"], {
      seguro: false,
      requiereRevision: true,
      aviso: "formato inseguro: no se abre",
      detalle: `${basename(ruta)}: desconocido / requiere revisión. No se deserializa nunca; convertir a safetensors desde una fuente de confianza.`,
    });
  }
  try {
    if (ext === ".safetensors") {
      return clasificarEntrada({ nombreArchivo: basename(ruta), safetensors: await leerCabeceraSafetensors(ruta) });
    }
    if (ext === ".gguf") {
      return clasificarEntrada({ nombreArchivo: basename(ruta), gguf: await leerCabeceraGguf(ruta) });
    }
  } catch (e) {
    if (e instanceof ImportadorError) {
      return hacer(ext === ".gguf" ? "gguf" : "safetensors", "desconocido", "desconocida", "bajo", [e.message], {
        seguro: false,
        requiereRevision: true,
        aviso: e.message,
      });
    }
    throw e;
  }
  return hacer("otro", "desconocido", "desconocida", "bajo", [`extensión no soportada: ${ext || "(ninguna)"}`], { requiereRevision: true });
}
