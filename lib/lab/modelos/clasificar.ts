// Clasificación de modelos por NOMBRES/FORMAS de tensores y METADATOS de la cabecera (nunca por nombre de archivo).
// Cada conclusión lleva confianza ("alta"|"media"|"baja") y la evidencia que la justifica; sin evidencia suficiente
// el valor es "pendiente" (insuficiente para inspeccionar) o "desconocido" (se inspeccionó y nada encaja).
//
// AVISO: las firmas son HEURÍSTICAS escritas de memoria sobre las arquitecturas publicadas (SD1.5, SDXL, FLUX.1/2,
// Qwen-Image, Z-Image, HiDream, Wan 2.1/2.2, HunyuanVideo, T5/umT5, CLIP, Qwen2.5-VL...). NO se han contrastado con
// archivos reales del PC del usuario: hay que verificarlas con ellos antes de fiarse (sobre todo FLUX.2, Z-Image,
// Wan 2.2 y las variantes cuantizadas nvfp4/int8). Las pruebas usan cabeceras SINTÉTICAS.
//
// Para un LoRA/LyCORIS, `familia` es la familia del modelo BASE al que apunta. Para un GGUF las dimensiones vienen en
// orden inverso (ggml) y se invierten aquí para obtener shapes estilo PyTorch.
// Integración: alimentaría IdentifiedResource de lib/lab/biblioteca/recurso.ts (kind/architecture/baseModel/confidence).
// Solo funciones puras sobre las cabeceras ya leídas (ver cabeceras.ts); sin E/S.
import type { LecturaCabecera } from "./cabeceras.ts";
import { BYTES_DTYPE_SAFETENSORS } from "./cabeceras.ts";

export const TIPOS_MODELO = [
  "modelo-base", "lora", "lycoris", "vae", "codificador-texto", "clip-vision", "controlnet", "upscaler", "ipadapter", "desconocido",
] as const;
export type TipoModelo = (typeof TIPOS_MODELO)[number];

export type Familia =
  | "sd15" | "sdxl" | "sdxl-pony" | "sdxl-illustrious" | "flux1" | "flux2" | "qwen-image" | "z-image" | "hidream"
  | "wan2.1" | "wan2.2" | "wan" | "hunyuanvideo"
  | "t5xxl" | "umt5-xxl" | "clip-l" | "clip-g" | "qwen2.5-vl" | "qwen3" | "llama"
  | "clip-vision-h" | "clip-vision-bigg" | "clip-vision-l" | "siglip" | "esrgan" | "swinir";

export type Confianza = "alta" | "media" | "baja";
export type Conclusion<T extends string> = {
  valor: T | "pendiente";
  confianza: Confianza;
  evidencia: string[];
  candidatas?: string[];
};

export type TensorPlano = { nombre: string; dtype: string; shape: number[] };
export type EntradaClasificacion = {
  formato: "safetensors" | "gguf";
  tensores: TensorPlano[];
  metadata: Record<string, string>;
};

export type EtiquetaPrecision = "fp32" | "bf16" | "fp16" | "fp8" | "int8" | "nvfp4-probable" | "cuantizado-gguf" | "mixta" | "desconocida";
export type Precision = {
  dominante: string | null; // dtype (safetensors) o tipo ggml con más bytes
  etiqueta: EtiquetaPrecision;
  confianza: Confianza;
  bytesPorDtype: Record<string, number>;
  evidencia: string[];
};
export type ResultadoClasificacion = {
  tipo: Conclusion<TipoModelo>;
  familia: Conclusion<Familia>;
  precision: Precision;
  parametros: { valor: number | null; confianza: Confianza; nota: string };
  detalle: Record<string, string>;
  avisos: string[];
};

// ---------- utilidades ----------

const numel = (s: number[]): number => s.reduce((a, b) => a * b, 1);

const BITS_GGML: Record<string, number> = {
  F32: 32, F16: 16, BF16: 16, F64: 64, Q4_0: 4.5, Q4_1: 5, Q5_0: 5.5, Q5_1: 6, Q8_0: 8.5, Q8_1: 9, Q2_K: 2.625, Q3_K: 3.44,
  Q4_K: 4.5, Q5_K: 5.5, Q6_K: 6.56, Q8_K: 9.1, I8: 8, I16: 16, I32: 32, I64: 64, MXFP4: 4.25,
};

type Ctx = {
  t: TensorPlano[];
  esLora: boolean;
  meta: Record<string, string>;
  hay(re: RegExp): boolean;
  buscar(re: RegExp): TensorPlano | undefined;
  contar(re: RegExp): number;
  /** Mayor índice + 1 de los números capturados en el primer grupo de `re` (nº de bloques). */
  bloques(re: RegExp): number;
  /** Nº de entradas de la primera coincidencia del peso (base: `.weight`; LoRA: lora_down/lora_A). */
  dimIn(base: RegExp): number | null;
  dimOut(base: RegExp): number | null;
  forma(re: RegExp): number[] | null;
};

const SUF_PESO = /[._]weight$/;
const SUF_LORA = /[._]lora_(?:down|A)(?:[._][\w-]+)?[._]weight$/;
const RE_LORA_CLAVE = /[._](?:lora_down|lora_up|lora_A|lora_B)(?:[._][\w-]+)?[._]weight$/;
const RE_LYCORIS = /[._](?:hada_[\w]+|lokr_[\w]+|oft_[\w]+|boft_[\w]+|glora_[\w]+|lora_mid)(?:[._]weight)?$/;

function crearCtx(e: EntradaClasificacion, esLora: boolean): Ctx {
  const t = e.tensores;
  const buscar = (re: RegExp): TensorPlano | undefined => t.find((x) => re.test(x.nombre));
  const conSufijo = (base: RegExp): RegExp => new RegExp(base.source + (esLora ? SUF_LORA.source : SUF_PESO.source), base.flags);
  return {
    t, esLora, meta: e.metadata, buscar,
    hay: (re) => buscar(re) !== undefined,
    contar: (re) => t.reduce((n, x) => n + (re.test(x.nombre) ? 1 : 0), 0),
    bloques: (re) => {
      let max = -1;
      for (const x of t) { const m = re.exec(x.nombre); if (m && m[1] !== undefined) max = Math.max(max, Number(m[1])); }
      return max + 1;
    },
    dimIn: (base) => buscar(conSufijo(base))?.shape[1] ?? null,
    dimOut: (base) => (esLora ? null : buscar(conSufijo(base))?.shape[0] ?? null),
    forma: (re) => buscar(re)?.shape ?? null,
  };
}

const conc = <T extends string>(valor: T | "pendiente", confianza: Confianza, evidencia: string[], candidatas?: string[]): Conclusion<T> =>
  candidatas ? { valor, confianza, evidencia, candidatas } : { valor, confianza, evidencia };

const pendiente = <T extends string>(evidencia: string[], candidatas?: string[]): Conclusion<T> => conc<T>("pendiente", "baja", evidencia, candidatas);

const meta = (m: Record<string, string>, ...claves: string[]): string => claves.map((k) => m[k] ?? "").join(" ").toLowerCase();

// ---------- familia desde metadatos ----------

/** Familia sugerida por metadatos (modelspec.*, ss_*). Pony/Illustrious SOLO si los metadatos lo dicen. */
export function familiaDesdeMetadatos(m: Record<string, string>): { familia: Familia; evidencia: string } | null {
  const arq = meta(m, "modelspec.architecture", "ss_base_model_version");
  const nombre = meta(m, "modelspec.title", "ss_sd_model_name", "modelspec.description", "ss_output_name");
  const f = (familia: Familia, ev: string) => ({ familia, evidencia: ev });
  if (/sdxl|stable-diffusion-xl/.test(arq)) {
    if (/pony|autism/.test(nombre + arq)) return f("sdxl-pony", "metadatos mencionan Pony (arquitectura SDXL)");
    if (/illustrious|noobai|noob-ai/.test(nombre + arq)) return f("sdxl-illustrious", "metadatos mencionan Illustrious/NoobAI (arquitectura SDXL)");
    return f("sdxl", `metadatos de arquitectura: ${arq.trim()}`);
  }
  if (/sd_v1|stable-diffusion-v1|sd1\.5|sd15/.test(arq)) return f("sd15", `metadatos de arquitectura: ${arq.trim()}`);
  if (/flux[-_. ]?2/.test(arq)) return f("flux2", `metadatos de arquitectura: ${arq.trim()}`);
  if (/flux/.test(arq)) return f("flux1", `metadatos de arquitectura: ${arq.trim()}`);
  if (/qwen[-_]?image/.test(arq)) return f("qwen-image", `metadatos de arquitectura: ${arq.trim()}`);
  if (/z[-_]?image/.test(arq)) return f("z-image", `metadatos de arquitectura: ${arq.trim()}`);
  if (/hidream/.test(arq)) return f("hidream", `metadatos de arquitectura: ${arq.trim()}`);
  if (/hunyuan/.test(arq)) return f("hunyuanvideo", `metadatos de arquitectura: ${arq.trim()}`);
  if (/wan[-_ ]?2[._]2/.test(arq)) return f("wan2.2", `metadatos de arquitectura: ${arq.trim()}`);
  if (/wan[-_ ]?2[._]1/.test(arq)) return f("wan2.1", `metadatos de arquitectura: ${arq.trim()}`);
  return null;
}

// ---------- detección de arquitectura de difusión ----------

type DetDit = { familia: Conclusion<Familia>; detalle: Record<string, string> };

function detectarWan(c: Ctx): DetDit | null {
  if (!(c.hay(/(?:^|[._])blocks[._]\d+[._]self[._]attn[._](?:q|k|v|o)[._]/) && c.hay(/(?:^|[._])blocks[._]\d+[._]cross[._]attn[._]/))) return null;
  const ev: string[] = ["claves blocks.N.self_attn / cross_attn (estructura Wan)"];
  const detalle: Record<string, string> = {};
  const dim = c.dimIn(/(?:^|[._])blocks[._]\d+[._]self[._]attn[._]q/);
  const escala = dim === 5120 ? "14B" : dim === 3072 ? "5B" : dim === 1536 ? "1.3B" : null;
  if (dim !== null) ev.push(`dimensión del modelo ${dim}`);
  if (escala) detalle.escala = escala;
  const kImg = c.hay(/cross[._]attn[._]k[._]img/) || c.hay(/(?:^|[._])img[._]emb[._]/);
  const entrada = c.esLora ? null : c.forma(/(?:^|[._])patch[._]embedding[._]weight$/)?.[1] ?? null;
  if (entrada !== null) { ev.push(`patch_embedding con ${entrada} canales de entrada`); detalle.canalesEntrada = String(entrada); }
  let modo: string | null = null;
  if (kImg) { modo = "i2v"; ev.push("capas img_emb/k_img presentes (condicionado por imagen CLIP)"); }
  else if (entrada === 36) { modo = "i2v"; ev.push("36 canales de entrada y sin k_img"); }
  else if (entrada === 48) modo = "ti2v";
  else if (entrada === 16) modo = "t2v";
  if (modo) detalle.modo = modo;
  const estructuraBase = !c.esLora && c.hay(/(?:^|[._])(?:text_embedding|head)[._]/);
  const confBase: Confianza = estructuraBase || escala ? "alta" : "media";
  if (escala === "1.3B") return { familia: conc("wan2.1", "alta", [...ev, "solo Wan 2.1 tiene la variante 1.3B"]), detalle };
  if (escala === "5B" || entrada === 48) return { familia: conc("wan2.2", escala === "5B" && entrada === 48 ? "alta" : "media", [...ev, "5B/48 canales: variante TI2V-5B de Wan 2.2"]), detalle: { ...detalle, escala: "5B" } };
  if (kImg) return { familia: conc("wan2.1", "media", [...ev, "Wan 2.2 A14B no incluye las capas CLIP de imagen"]), detalle };
  if (entrada === 36) return { familia: conc("wan2.2", "media", [...ev, "I2V sin capas CLIP: coincide con Wan 2.2 A14B"]), detalle };
  if (escala === "14B") return { familia: conc("wan", confBase === "alta" ? "media" : "baja", [...ev, "T2V 14B de Wan 2.1 y 2.2 son indistinguibles por tensores"], ["wan2.1", "wan2.2"]), detalle };
  return { familia: conc("wan", "baja", ev, ["wan2.1", "wan2.2"]), detalle };
}

function detectarFlux(c: Ctx): DetDit | null {
  const orig = c.hay(/(?:^|[._])double[._]blocks[._]\d+[._]img[._]attn[._]qkv/) && c.hay(/(?:^|[._])single[._]blocks[._]\d+[._]linear1/);
  const orig2 = c.hay(/(?:^|[._])double[._]blocks[._]\d+[._]img[._]attn[._]qkv/) && c.hay(/(?:^|[._])single[._]blocks[._]\d+/);
  const difus = c.hay(/(?:^|[._])single[._]transformer[._]blocks[._]\d+/) && c.hay(/(?:^|[._])transformer[._]blocks[._]\d+[._]attn[._]add[._]q[._]proj/);
  if (!(c.esLora ? orig2 || difus : orig || difus)) return null;
  const detalle: Record<string, string> = {};
  // En el original (no LoRA) img_in.weight = [hidden, in]; en difusores x_embedder.weight.
  const hidden = c.esLora
    ? c.dimIn(/(?:^|[._])double[._]blocks[._]\d+[._]img[._]attn[._]qkv/) ?? c.dimIn(/(?:^|[._])transformer[._]blocks[._]\d+[._]attn[._]to[._]q/)
    : c.dimOut(/(?:^|[._])img[._]in/) ?? c.dimOut(/(?:^|[._])x[._]embedder/);
  const ev = [difus ? "claves single_transformer_blocks/add_q_proj (formato diffusers tipo FLUX)" : "claves double_blocks.N.img_attn.qkv + single_blocks (estructura FLUX)"];
  if (hidden !== null) { ev.push(`dimensión oculta ${hidden}`); detalle.dimension = String(hidden); }
  if (!c.esLora) detalle.guidance = c.hay(/(?:^|[._])guidance[._]in[._]/) ? "con guidance_in (tipo dev)" : "sin guidance_in (tipo schnell u otra variante)";
  if (c.hay(/double[._]stream[._]modulation[._](?:img|txt)/)) return { familia: conc("flux2", "media", [...ev, "módulos double_stream_modulation propios de FLUX.2"]), detalle };
  if (hidden === 6144) return { familia: conc("flux2", "media", [...ev, "dimensión 6144 distinta de FLUX.1 (3072); firma de FLUX.2 inferida"]), detalle };
  if (hidden === 3072) {
    // Kohya: HunyuanVideo comparte nombres; los módulos "mod.linear" lo delatan.
    if (c.esLora && c.hay(/(?:mod|modulation)[._]linear[._]/)) return null;
    return { familia: conc("flux1", "alta", ev), detalle };
  }
  return { familia: conc("flux1", "baja", ev, ["flux1", "flux2"]), detalle };
}

function detectarHunyuan(c: Ctx): DetDit | null {
  const refiner = c.hay(/(?:^|[._])txt[._]in[._]individual[._]token[._]refiner/);
  const qkvPlano = !c.esLora && c.hay(/(?:^|[._])double_blocks\.\d+\.img_attn_qkv/);
  const modLinear = c.esLora && c.hay(/(?:^|[._])(?:double|single)[._]blocks[._]\d+[._].*(?:mod|modulation)[._]linear[._]/);
  if (!(refiner || qkvPlano || modLinear)) return null;
  const ev = [refiner ? "txt_in.individual_token_refiner (propio de HunyuanVideo)" : qkvPlano ? "double_blocks.N.img_attn_qkv plano (HunyuanVideo)" : "módulos mod.linear de HunyuanVideo en el LoRA"];
  return { familia: conc("hunyuanvideo", refiner || qkvPlano ? "alta" : "media", ev), detalle: {} };
}

function detectarQwenImage(c: Ctx): DetDit | null {
  if (!c.hay(/(?:^|[._])transformer[._]blocks[._]\d+[._](?:img|txt)[._]mod[._]1/)) return null;
  const n = c.bloques(/(?:^|[._])transformer[._]blocks[._](\d+)[._]/);
  const ev = ["claves transformer_blocks.N.img_mod/txt_mod (MMDiT de Qwen-Image, sin single_transformer_blocks)"];
  if (c.hay(/(?:^|[._])txt[._]norm[._]weight$/)) ev.push("capa txt_norm");
  if (n) ev.push(`${n} bloques`);
  return { familia: conc("qwen-image", n === 60 || c.hay(/(?:^|[._])txt[._]norm/) ? "alta" : "media", ev), detalle: { bloques: String(n), nota: "Qwen-Image-Edit comparte arquitectura y no se distingue" } };
}

function detectarHiDream(c: Ctx): DetDit | null {
  if (!c.hay(/(?:^|[._])double[._]stream[._]blocks[._]\d+/)) return null;
  const completo = c.hay(/(?:^|[._])single[._]stream[._]blocks[._]\d+/) || c.hay(/caption[._]projection/);
  return { familia: conc("hidream", completo ? "alta" : "media", ["claves double_stream_blocks / single_stream_blocks / caption_projection (HiDream)"]), detalle: {} };
}

function detectarZImage(c: Ctx): DetDit | null {
  const lumina = c.hay(/(?:^|[._])(?:noise|context)[._]refiner[._]\d+/) || (c.hay(/(?:^|[._])cap[._]embedder/) && c.hay(/adaLN[._]modulation/));
  if (!lumina || !c.hay(/(?:^|[._])layers[._]\d+[._]attention[._]/)) return null;
  const dim = c.dimIn(/(?:^|[._])layers[._]\d+[._]attention[._]qkv/);
  const ev = ["claves noise_refiner/context_refiner/cap_embedder + layers.N.attention (S3-DiT tipo Lumina2)"];
  if (dim !== null) ev.push(`dimensión ${dim}`);
  if (dim === 3840) return { familia: conc("z-image", "media", [...ev, "3840 coincide con Z-Image (Lumina2 usa 2304)"]), detalle: { dimension: "3840" } };
  if (dim === 2304) return { familia: pendiente(["Estructura Lumina2 con dimensión 2304: no es Z-Image", ...ev], ["lumina-image-2"]), detalle: { dimension: "2304" } };
  return { familia: pendiente(ev, ["z-image", "lumina-image-2"]), detalle: {} };
}

function detectarUnet(c: Ctx): DetDit | null {
  const abajo = c.hay(/(?:^|[._])(?:input[._]blocks|down[._]blocks)[._]\d+/);
  const arriba = c.hay(/(?:^|[._])(?:output[._]blocks|up[._]blocks)[._]\d+/);
  const medio = c.hay(/(?:^|[._])(?:middle[._]block|mid[._]block)/);
  if (!(abajo && (arriba || medio))) return null;
  const ev = ["bloques de U-Net (input/down_blocks + output/up_blocks)"];
  const ctxDim = c.dimIn(/attn2[._]to[._]k/);
  const sdxlMarcas = c.hay(/(?:^|[._])(?:label_emb|add_embedding)[._]/) || c.hay(/conditioner[._]embedders[._]1/) || c.hay(/lora_te2|text_encoder_2/);
  const detalle: Record<string, string> = {};
  if (ctxDim === 2048) {
    const lbl = c.forma(/(?:^|[._])label_emb[._]0[._]0[._]weight$/)?.[1];
    if (lbl === 2560) detalle.variante = "refiner (label_emb 2560)";
    return { familia: conc("sdxl", "alta", [...ev, "atención cruzada con contexto 2048 (CLIP-L+G)", ...(lbl ? [`label_emb entrada ${lbl}`] : [])]), detalle };
  }
  if (ctxDim === 768) return { familia: conc("sd15", "alta", [...ev, "atención cruzada con contexto 768 (CLIP-L)"]), detalle };
  if (ctxDim === 1024) return { familia: pendiente([...ev, "contexto 1024: SD 2.x u otra"], ["sd2.x"]), detalle };
  if (sdxlMarcas) return { familia: conc("sdxl", "media", [...ev, "marcas SDXL (label_emb/add_embedding/segundo codificador)"]), detalle };
  if (c.hay(/cond_stage_model|lora_te_|lora_te[._]|text_encoder[._]/)) return { familia: conc("sd15", "baja", [...ev, "un solo codificador de texto; sin dimensiones para confirmar"]), detalle };
  return { familia: pendiente(ev, ["sd15", "sdxl"]), detalle };
}

function detectarDit(c: Ctx): DetDit | null {
  return (
    detectarWan(c) ?? detectarQwenImage(c) ?? detectarHiDream(c) ?? detectarZImage(c) ?? detectarHunyuan(c) ?? detectarFlux(c) ??
    (c.hay(/(?:^|[._])joint[._]blocks[._]\d+[._]context[._]block/) ? { familia: pendiente<Familia>(["joint_blocks.N.context_block (MMDiT tipo SD3, fuera de la lista soportada)"], ["sd3"]), detalle: {} } : null)
  );
}

// ---------- otros tipos ----------

function detectarControlNet(c: Ctx): { familia: Conclusion<Familia>; evidencia: string[] } | null {
  const marcas = [/(?:^|[._])control_model[._]/, /controlnet_cond_embedding/, /(?:^|[._])input_hint_block/, /(?:^|[._])zero_convs[._]/, /(?:^|[._])controlnet_blocks[._]\d+/, /(?:^|[._])controlnet_x_embedder/];
  const hit = marcas.filter((r) => c.hay(r));
  if (!hit.length) return null;
  const evidencia = [`claves de ControlNet (${hit.length} marcas: control_model/hint_block/zero_convs/controlnet_blocks)`];
  const dim = c.dimIn(/attn2[._]to[._]k/) ?? c.dimIn(/(?:^|[._])transformer[._]blocks[._]\d+[._]attn2?[._]to[._]k/);
  if (dim === 768) return { familia: conc("sd15", "alta", ["contexto de atención 768"]), evidencia };
  if (dim === 2048) return { familia: conc("sdxl", "alta", ["contexto de atención 2048"]), evidencia };
  if (c.hay(/(?:^|[._])double[._]blocks[._]\d+|transformer[._]blocks[._]\d+[._]attn[._]add[._]q[._]proj/) || c.hay(/controlnet_x_embedder/)) {
    return { familia: conc("flux1", "baja", ["bloques doble/MMDiT con controlnet_blocks; puede ser FLUX u otra familia MMDiT"], ["flux1", "qwen-image", "sd3"]), evidencia };
  }
  return { familia: pendiente(["sin dimensiones de atención cruzada para decidir la familia"]), evidencia };
}

function detectarIpAdapter(c: Ctx): { familia: Conclusion<Familia>; evidencia: string[] } | null {
  const marcas = c.hay(/to_k_ip|to_v_ip/) || c.hay(/(?:^|[._])image_proj[._]/) || c.hay(/(?:^|[._])ip_adapter[._]\d+[._]/);
  if (!marcas) return null;
  const evidencia = ["claves image_proj / ip_adapter / to_k_ip"];
  if (c.hay(/ip_adapter_double_stream/)) return { familia: conc("flux1", "media", ["ip_adapter_double_stream (IP-Adapter de FLUX)"]), evidencia };
  const dim = c.buscar(/to_k_ip[._]weight$/)?.shape[1] ?? null;
  if (dim === 768) return { familia: conc("sd15", "media", ["to_k_ip con entrada 768"]), evidencia };
  if (dim === 2048) return { familia: conc("sdxl", "media", ["to_k_ip con entrada 2048"]), evidencia };
  return { familia: pendiente(["sin to_k_ip para deducir la familia"]), evidencia };
}

function detectarVae(c: Ctx): { familia: Conclusion<Familia>; evidencia: string[] } | null {
  const enc = c.hay(/(?:^|[._])encoder[._](?:conv_in|conv1|down|down_blocks)/);
  const dec = c.hay(/(?:^|[._])decoder[._](?:conv_in|conv1|up|up_blocks)/);
  if (!(enc && dec) && !(dec && c.hay(/post_quant_conv/))) return null;
  const evidencia = ["claves encoder/decoder de autoencoder"];
  const wan = c.buscar(/(?:^|[._])decoder[._]conv1[._]weight$/);
  if (wan && wan.shape.length === 5) {
    const z = wan.shape[1];
    evidencia.push(`decoder.conv1 3D con ${z} canales latentes`);
    if (z === 48) return { familia: conc("wan2.2", "media", ["VAE 3D de 48 canales (VAE de Wan 2.2 5B)"]), evidencia };
    return { familia: pendiente(["VAE 3D de 16 canales: lo usan Wan 2.1, Wan 2.2 14B y Qwen-Image"], ["wan2.1", "wan2.2", "qwen-image"]), evidencia };
  }
  const hy = c.buscar(/(?:^|[._])decoder[._]conv_in[._]conv[._]weight$/);
  if (hy && hy.shape.length === 5) return { familia: conc("hunyuanvideo", "media", ["conv_in causal 3D (VAE de HunyuanVideo)"]), evidencia };
  const canales = c.forma(/(?:^|[._])decoder[._]conv_in[._]weight$/)?.[1] ?? null;
  if (canales === null) return { familia: pendiente(["sin decoder.conv_in para contar canales latentes"]), evidencia };
  evidencia.push(`${canales} canales latentes`);
  if (canales === 4) return { familia: pendiente(["VAE de 4 canales: arquitectura idéntica en SD1.5 y SDXL"], ["sd15", "sdxl"]), evidencia };
  if (canales === 16) return { familia: pendiente(["VAE de 16 canales: lo comparten FLUX.1, HiDream y Z-Image"], ["flux1", "hidream", "z-image"]), evidencia };
  if (canales === 32) return { familia: conc("flux2", "baja", ["VAE de 32 canales: compatible con FLUX.2"], ["flux2"]), evidencia };
  return { familia: pendiente([`${canales} canales latentes sin familia conocida`]), evidencia };
}

function detectarUpscaler(c: Ctx): { familia: Conclusion<Familia>; evidencia: string[] } | null {
  if (c.hay(/residual_group[._]blocks|conv_after_body/)) return { familia: conc("swinir", "media", ["residual_group.blocks / conv_after_body (SwinIR/HAT)"]), evidencia: ["capas de transformer de super-resolución"] };
  if (c.hay(/RRDB_trunk|RDB1[._]conv1|(?:^|[._])body[._]\d+[._]rdb1|conv_up1|conv_hr/i)) return { familia: conc("esrgan", "media", ["RRDB/RDB/conv_up1 (ESRGAN/Real-ESRGAN)"]), evidencia: ["capas RRDB de super-resolución"] };
  return null;
}

function detectarCodificadorTexto(c: Ctx): { tipo: TipoModelo; familia: Conclusion<Familia>; evidencia: string[] } | null {
  // T5 / umT5 (HF y llama.cpp "enc.blk")
  if (c.hay(/(?:^|[._])encoder[._]block[._]\d+[._]layer[._]0[._]SelfAttention[._]q[._]weight$/) || c.hay(/^enc\.blk\.\d+\.attn_q\.weight$/)) {
    const emb = c.buscar(/(?:^|[._])shared[._]weight$/) ?? c.buscar(/(?:^|[._])encoder[._]embed_tokens[._]weight$/) ?? c.buscar(/^token_embd\.weight$/);
    const vocab = emb?.shape[0] ?? null;
    const d = emb?.shape[1] ?? c.buscar(/SelfAttention[._]q[._]weight$/)?.shape[0] ?? null;
    const sesgos = c.contar(/SelfAttention[._]relative_attention_bias/) + c.contar(/^enc\.blk\.\d+\.attn_rel_b/);
    const evidencia = ["bloques de encoder T5 (SelfAttention.q)"];
    if (vocab) evidencia.push(`vocabulario ${vocab}`);
    if (d) evidencia.push(`d_model ${d}`);
    if (sesgos > 1) evidencia.push("sesgo de posición relativa en cada bloque (umT5)");
    if (d !== 4096) return { tipo: "codificador-texto", familia: pendiente([...evidencia, "d_model distinto de 4096: no es XXL"], ["t5"]), evidencia };
    if (vocab === 256384 || sesgos > 1) return { tipo: "codificador-texto", familia: conc("umt5-xxl", vocab === 256384 ? "alta" : "media", evidencia), evidencia };
    if (vocab === 32128) return { tipo: "codificador-texto", familia: conc("t5xxl", "alta", evidencia), evidencia };
    return { tipo: "codificador-texto", familia: pendiente(evidencia, ["t5xxl", "umt5-xxl"]), evidencia };
  }
  // CLIP visión
  const vision = c.hay(/(?:^|[._])vision_model[._]encoder[._]layers[._]\d+/) || c.hay(/(?:^|[._])visual[._]transformer[._]resblocks[._]\d+/);
  const texto = c.hay(/(?:^|[._])text_model[._]encoder[._]layers[._]\d+/) || (c.hay(/(?:^|[._])transformer[._]resblocks[._]\d+[._]attn[._]in_proj_weight/) && c.hay(/token_embedding[._]weight$/));
  if (vision && !texto) {
    const evidencia = ["torre de visión CLIP/SigLIP (vision_model.encoder.layers)"];
    const hidden = c.buscar(/vision_model[._]embeddings[._]patch_embedding[._]weight$/)?.shape[0] ?? c.buscar(/vision_model[._]embeddings[._]class_embedding$/)?.shape[0] ?? null;
    if (hidden) evidencia.push(`dimensión ${hidden}`);
    if (c.hay(/vision_model[._]head[._]probe/)) return { tipo: "clip-vision", familia: conc("siglip", "media", [...evidencia, "cabeza de sondeo (SigLIP)"]), evidencia };
    if (hidden === 1280) return { tipo: "clip-vision", familia: conc("clip-vision-h", "alta", evidencia), evidencia };
    if (hidden === 1664) return { tipo: "clip-vision", familia: conc("clip-vision-bigg", "alta", evidencia), evidencia };
    if (hidden === 1024) return { tipo: "clip-vision", familia: conc("clip-vision-l", "media", evidencia), evidencia };
    return { tipo: "clip-vision", familia: pendiente(evidencia), evidencia };
  }
  if (vision && texto) {
    const evidencia = ["contiene torres de visión y de texto (CLIP completo)"];
    return { tipo: "clip-vision", familia: pendiente(evidencia), evidencia };
  }
  if (texto) {
    const evidencia = ["bloques de texto CLIP"];
    const hidden = c.forma(/(?:^|[._])token_embedding[._]weight$/)?.[1] ?? null;
    if (hidden) evidencia.push(`token_embedding de ${hidden} dimensiones`);
    if (hidden === 768) return { tipo: "codificador-texto", familia: conc("clip-l", "alta", evidencia), evidencia };
    if (hidden === 1280) return { tipo: "codificador-texto", familia: conc("clip-g", "alta", evidencia), evidencia };
    return { tipo: "codificador-texto", familia: pendiente(evidencia, hidden === 1024 ? ["clip-h"] : undefined), evidencia };
  }
  // LLM (Qwen2.5-VL, Qwen3, Llama...)
  const emb = c.buscar(/(?:^|[._])embed_tokens[._]weight$/);
  if (emb && c.hay(/(?:^|[._])layers[._]\d+[._]self_attn[._]q_proj[._]weight$/)) {
    const [vocab, hidden] = emb.shape;
    const n = c.bloques(/(?:^|[._])layers[._](\d+)[._]self_attn/);
    const evidencia = [`LLM tipo transformer: vocabulario ${vocab}, dimensión ${hidden}, ${n} capas`];
    const visual = c.hay(/(?:^|[._])visual[._](?:blocks|merger)/);
    if (visual) {
      evidencia.push("torre visual (visual.blocks/merger)");
      return { tipo: "codificador-texto", familia: vocab === 152064 && hidden === 3584 ? conc("qwen2.5-vl", "alta", evidencia) : conc("qwen2.5-vl", "media", evidencia), evidencia };
    }
    if (c.hay(/self_attn[._]q_norm/) && hidden === 2560) return { tipo: "codificador-texto", familia: conc("qwen3", "media", [...evidencia, "q_norm/k_norm y dimensión 2560 (Qwen3-4B)"]), evidencia };
    if (vocab === 128256 && hidden === 4096) return { tipo: "codificador-texto", familia: conc("llama", "baja", [...evidencia, "vocabulario 128256 y dimensión 4096 (tipo Llama 3 8B)"]), evidencia };
    return { tipo: "codificador-texto", familia: pendiente(evidencia, ["qwen2.5-vl", "qwen3", "llama"]), evidencia };
  }
  return null;
}

// ---------- precisión y parámetros ----------

function calcularPrecision(e: EntradaClasificacion, nvfp4: boolean): Precision {
  const bytes: Record<string, number> = {};
  for (const t of e.tensores) {
    const n = numel(t.shape);
    const b = e.formato === "gguf" ? (n * (BITS_GGML[t.dtype] ?? 8)) / 8 : n * (BYTES_DTYPE_SAFETENSORS[t.dtype] ?? 1);
    bytes[t.dtype] = (bytes[t.dtype] ?? 0) + b;
  }
  const total = Object.values(bytes).reduce((a, b) => a + b, 0);
  const orden = Object.entries(bytes).sort((a, b) => b[1] - a[1]);
  if (!Number.isFinite(total)) return { dominante: null, etiqueta: "desconocida", confianza: "baja", bytesPorDtype: {}, evidencia: ["la cabecera declara tamaños de tensor imposibles"] };
  if (!orden.length || total === 0) return { dominante: null, etiqueta: "desconocida", confianza: "baja", bytesPorDtype: bytes, evidencia: ["sin tensores"] };
  const [dom, domBytes] = orden[0];
  const ev = [`${dom} ocupa ${Math.round((domBytes / total) * 100)}% de los bytes`];
  if (e.formato === "gguf") {
    const base: Record<string, EtiquetaPrecision> = { F32: "fp32", F16: "fp16", BF16: "bf16" };
    return { dominante: dom, etiqueta: base[dom] ?? "cuantizado-gguf", confianza: "alta", bytesPorDtype: bytes, evidencia: ev };
  }
  if (nvfp4 && (dom === "U8" || dom === "I8")) {
    return { dominante: dom, etiqueta: "nvfp4-probable", confianza: "media", bytesPorDtype: bytes, evidencia: [...ev, "pesos empaquetados en U8 con escalas weight_scale/weight_scale_2 (patrón NVFP4); verificar con archivo real"] };
  }
  const etiquetas: Record<string, EtiquetaPrecision> = { F32: "fp32", F64: "fp32", BF16: "bf16", F16: "fp16", F8_E4M3: "fp8", F8_E5M2: "fp8", I8: "int8", U8: "int8" };
  let etiqueta = etiquetas[dom] ?? "desconocida";
  let confianza: Confianza = "alta";
  if (dom === "I8" || dom === "U8") { confianza = "media"; ev.push("I8/U8 dominante sin patrón NVFP4: se interpreta como int8"); }
  if (domBytes / total < 0.6) { etiqueta = "mixta"; confianza = "media"; ev.push("ningún dtype supera el 60% de los bytes"); }
  return { dominante: dom, etiqueta, confianza, bytesPorDtype: bytes, evidencia: ev };
}

function estimarParametros(e: EntradaClasificacion, nvfp4: boolean): ResultadoClasificacion["parametros"] {
  if (!e.tensores.length) return { valor: null, confianza: "baja", nota: "Sin tensores." };
  let total = 0;
  for (const t of e.tensores) {
    const n = numel(t.shape);
    total += nvfp4 && t.dtype === "U8" && t.shape.length >= 2 ? n * 2 : n;
  }
  if (!Number.isFinite(total) || total > Number.MAX_SAFE_INTEGER) return { valor: null, confianza: "baja", nota: "La cabecera declara tamaños de tensor imposibles; no se estima." };
  if (nvfp4) return { valor: total, confianza: "baja", nota: "Estimación: los pesos U8 se cuentan x2 (4 bits empaquetados)." };
  if (e.formato === "gguf") return { valor: total, confianza: "media", nota: "Suma de elementos de los tensores GGUF." };
  return { valor: total, confianza: "alta", nota: "Suma de elementos de todos los tensores de la cabecera." };
}

// ---------- clasificación principal ----------

const GGUF_ARQ: Record<string, Familia> = { flux: "flux1", sdxl: "sdxl", sd1: "sd15", hyvid: "hunyuanvideo" };

export function clasificarEntrada(e: EntradaClasificacion, nombreArquitecturaGguf?: string | null): ResultadoClasificacion {
  const avisos: string[] = [];
  const nombres = e.tensores.map((t) => t.nombre);
  const nLora = nombres.filter((n) => RE_LORA_CLAVE.test(n) || RE_LYCORIS.test(n)).length;
  const esLora = nLora > 0 && nLora >= e.tensores.length * 0.4;
  const c = crearCtx(e, esLora);
  const nvfp4 = e.tensores.some((t) => /\.weight_scale_2$/.test(t.nombre)) && e.tensores.some((t) => t.dtype === "U8");
  if (e.tensores.some((t) => /(?:^|\.)scale_weight$|^scaled_fp8$|\.comfy_quant$/.test(t.nombre))) avisos.push("Contiene escalas de cuantización (scaled_fp8/comfy_quant): necesita carga compatible.");
  const base = (tipo: Conclusion<TipoModelo>, familia: Conclusion<Familia>, detalle: Record<string, string> = {}): ResultadoClasificacion => ({
    tipo, familia, precision: calcularPrecision(e, nvfp4), parametros: estimarParametros(e, nvfp4), detalle, avisos,
  });
  const desdeMeta = familiaDesdeMetadatos(e.metadata);

  if (!e.tensores.length) return base(pendiente(["Cabecera sin tensores."]), pendiente([]));

  // 1. LoRA / LyCORIS
  if (esLora) {
    const lyco = e.tensores.some((t) => RE_LYCORIS.test(t.nombre) && !/lora_mid/.test(t.nombre)) || /lycoris/i.test(e.metadata["ss_network_module"] ?? "");
    const locon = e.tensores.some((t) => /lora_mid/.test(t.nombre));
    const evT = [`${nLora} de ${e.tensores.length} tensores son de adaptador (${lyco ? "hada/lokr/oft..." : "lora_down/up o lora_A/B"})`];
    const tipo = lyco ? conc<TipoModelo>("lycoris", "alta", evT) : locon ? conc<TipoModelo>("lycoris", "media", [...evT, "lora_mid: LoCon/conv, variante LyCORIS"]) : conc<TipoModelo>("lora", "alta", evT);
    const detalle: Record<string, string> = {};
    const r = c.buscar(RE_LORA_CLAVE)?.shape;
    if (r && /lora_(down|A)/.test(c.buscar(RE_LORA_CLAVE)!.nombre)) detalle.rank = String(r[0]);
    else if (e.metadata["ss_network_dim"]) detalle.rank = e.metadata["ss_network_dim"];
    const prefijo = nombres.find((n) => /^(?:lora_unet_|lora_te|diffusion_model\.|transformer\.|base_model\.model\.)/.exec(n));
    if (prefijo) detalle.prefijo = /^(?:lora_unet_|lora_te\d?_|diffusion_model\.|transformer\.|base_model\.model\.)/.exec(prefijo)?.[0] ?? "";
    const ssBase = e.metadata["ss_base_model_version"];
    if (ssBase) detalle.ss_base_model_version = ssBase;
    const estructura = detectarDit(c) ?? detectarUnet(c);
    let familia: Conclusion<Familia>;
    if (estructura) {
      familia = estructura.familia;
      Object.assign(detalle, estructura.detalle);
      if (desdeMeta && familia.valor !== "pendiente") {
        const refinada = (familia.valor === "sdxl" && (desdeMeta.familia === "sdxl-pony" || desdeMeta.familia === "sdxl-illustrious"));
        if (refinada) familia = conc(desdeMeta.familia, "media", [...familia.evidencia, desdeMeta.evidencia]);
        else if (desdeMeta.familia === familia.valor && familia.confianza !== "alta") familia = conc(familia.valor, "alta", [...familia.evidencia, desdeMeta.evidencia]);
        else if (desdeMeta.familia !== familia.valor && !(familia.valor === "sdxl" && desdeMeta.familia.startsWith("sdxl"))) avisos.push(`Los metadatos indican ${desdeMeta.familia} pero las claves apuntan a ${familia.valor}.`);
      } else if (desdeMeta && familia.valor === "pendiente" && desdeMeta.familia !== undefined) {
        familia = conc(desdeMeta.familia, "baja", [...familia.evidencia, desdeMeta.evidencia]);
      }
    } else if (desdeMeta) familia = conc(desdeMeta.familia, "baja", ["Solo por metadatos: las claves no permiten confirmar la base.", desdeMeta.evidencia]);
    else familia = pendiente(["Las claves del adaptador no permiten identificar el modelo base."]);
    return base(tipo, familia, detalle);
  }

  // 2. ControlNet, IP-Adapter
  const cn = detectarControlNet(c);
  if (cn) return base(conc("controlnet", "alta", cn.evidencia), cn.familia);
  const ip = detectarIpAdapter(c);
  if (ip) return base(conc("ipadapter", "alta", ip.evidencia), ip.familia);

  // 3. Modelos de difusión
  const dit = detectarDit(c);
  const unet = dit ? null : detectarUnet(c);
  const det = dit ?? unet;
  if (det) {
    let familia = det.familia;
    if (familia.valor === "sdxl" && desdeMeta && (desdeMeta.familia === "sdxl-pony" || desdeMeta.familia === "sdxl-illustrious")) {
      familia = conc(desdeMeta.familia, "media", [...familia.evidencia, desdeMeta.evidencia]);
    }
    if (familia.valor === "pendiente" && nombreArquitecturaGguf && GGUF_ARQ[nombreArquitecturaGguf]) {
      familia = conc(GGUF_ARQ[nombreArquitecturaGguf], "baja", [...familia.evidencia, `general.architecture = ${nombreArquitecturaGguf}`]);
    }
    return base(conc("modelo-base", familia.valor === "pendiente" ? "media" : "alta", ["Estructura de modelo de difusión completo: " + det.familia.evidencia[0]]), familia, det.detalle);
  }

  // 4. Componentes
  const te = detectarCodificadorTexto(c);
  if (te) return base(conc(te.tipo, "alta", te.evidencia), te.familia);
  const vae = detectarVae(c);
  if (vae) return base(conc("vae", "alta", vae.evidencia), vae.familia);
  const up = detectarUpscaler(c);
  if (up) return base(conc("upscaler", up.familia.confianza, up.evidencia), up.familia);

  // 5. Fallback por metadatos y GGUF
  if (nombreArquitecturaGguf && GGUF_ARQ[nombreArquitecturaGguf]) {
    return base(conc("modelo-base", "baja", [`general.architecture = ${nombreArquitecturaGguf}; tensores sin firma reconocida`]), conc(GGUF_ARQ[nombreArquitecturaGguf], "baja", [`general.architecture = ${nombreArquitecturaGguf}`]));
  }
  const spec = e.metadata["modelspec.architecture"];
  if (spec) {
    const tipo: TipoModelo | null = /\/lora$/.test(spec) ? "lora" : /\/vae$/.test(spec) ? "vae" : null;
    if (tipo) return base(conc(tipo, "baja", [`modelspec.architecture = ${spec} (sin claves que lo confirmen)`]), desdeMeta ? conc(desdeMeta.familia, "baja", [desdeMeta.evidencia]) : pendiente([]));
  }
  return base(conc("desconocido", "baja", [`${e.tensores.length} tensores inspeccionados sin firma conocida`]), pendiente(["Sin firma reconocida."]));
}

/** Clasifica el resultado de leerCabecera(). Formatos inseguros o ilegibles quedan "pendiente" (no se inspeccionan). */
export function clasificar(lectura: LecturaCabecera): ResultadoClasificacion {
  const vacia: Precision = { dominante: null, etiqueta: "desconocida", confianza: "baja", bytesPorDtype: {}, evidencia: [] };
  const sin = (ev: string[], avisos: string[]): ResultadoClasificacion => ({
    tipo: pendiente(ev), familia: pendiente([]), precision: vacia,
    parametros: { valor: null, confianza: "baja", nota: "No inspeccionado." }, detalle: {}, avisos,
  });
  switch (lectura.formato) {
    case "formato-inseguro": return sin(["Formato pickle no inspeccionable de forma segura."], [lectura.aviso]);
    case "invalido":
    case "desconocido": return sin([lectura.error], [lectura.error]);
    case "safetensors":
      return clasificarEntrada({ formato: "safetensors", tensores: lectura.tensores.map((t) => ({ nombre: t.nombre, dtype: t.dtype, shape: t.shape })), metadata: lectura.metadata });
    case "gguf": {
      const meta: Record<string, string> = {};
      for (const [k, v] of Object.entries(lectura.metadatos)) if (typeof v !== "object") meta[k] = String(v);
      const r = clasificarEntrada(
        { formato: "gguf", tensores: lectura.tensores.map((t) => ({ nombre: t.nombre, dtype: t.tipo, shape: [...t.dims].reverse() })), metadata: meta },
        lectura.arquitectura,
      );
      if (lectura.cuantizacion) r.detalle.cuantizacion_gguf = lectura.cuantizacion;
      if (lectura.arquitectura) r.detalle.arquitectura_gguf = lectura.arquitectura;
      if (lectura.nombre) r.detalle.nombre_gguf = lectura.nombre;
      return r;
    }
  }
}
