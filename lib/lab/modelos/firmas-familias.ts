// Bloque I (prioridad 3) — Reconocimiento de FAMILIAS de modelos de imagen por claves y formas de tensores REALES de las
// cabeceras safetensors/GGUF, con las claves leídas del código de ComfyUI y no de memoria:
//   comfyanonymous/ComfyUI, rama master, commit d57b9d0ab8a695304490d90afdad026af1cabfe1 (2026-12-04):
//   - comfy/model_detection.py (detect_unet_config): flux2 = «double_stream_modulation_img.lin.weight»; flux = «double_blocks.0.img_attn.norm.key_norm»
//     + «img_in.weight»; lumina2/Z-Image = «cap_embedder.1.weight» + «noise_refiner.0.attention.k_norm.weight» con dim 3840 (Lumina2 original: 2304);
//     qwen_image = «txt_norm.weight» (+ «__index_timestep_zero__» = Edit 2511; «time_text_embed.addition_t_embedding.weight» = Layered);
//     qwen_image21 = «txt_in.text_norm.weight» + «transformer_blocks.0.img_mlp.gate_up|proj.weight».
//   - comfy/sd.py (detect_te_model): CLIP-L/H/G, T5-XXL, Qwen2.5 (k_proj.bias 256=3B/512=7B), Qwen3 (post_attention_layernorm 1024/2048/2560/4096 =
//     0.6B/2B/4B/8B), Qwen3-VL («visual.deepstack_merger_list.0.norm.weight»), Mistral3 24B (5120 + layers.39), Gemma 2 (2B), etc.
//   - comfy/sd.py (VAE): 2D con «bn.running_mean» y decoder.conv_in de 32 canales = VAE de FLUX.2 (128 canales de latente tras patchify);
//     16 canales sin bn = FLUX.1/Z-Image/HiDream; 3D con «decoder.middle.0.residual.0.gamma» = VAE de Wan (el de Qwen-Image es el de Wan 2.1).
//   - city96/ComfyUI-GGUF @ 6ea2651 (loader.py): general.architecture de imagen admitidas = flux, sd1, sdxl, sd3, aura, hidream, cosmos, ltxv, hyvid,
//     wan, lumina2 (Z-Image), qwen_image; de texto = t5, t5encoder, llama, qwen2vl, qwen3, qwen3vl, gemma3. FLUX.2 NO figura: sin soporte verificado.
// DERIVADO (no literal en ComfyUI): el tamaño de FLUX.2 Klein se deduce de la dimensión de contexto «txt_in.weight»[1] = nº de capas tomadas del
// LLM (3: klein_te layer=[9,18,27]) × su dimensión oculta (Qwen3-4B 2560 → 7680, Qwen3-8B 4096 → 12288, Mistral3-24B 5120 → 15360).
// SIN verificar con archivos reales del PC del usuario: las pruebas usan cabeceras SINTÉTICAS construidas con estas claves.
// Módulo puro: sin E/S. Entrada = lista de tensores {nombre, dtype, shape} como la que produce lib/lab/modelos/cabeceras.ts.
import type { TensorPlano } from "./clasificar.ts";

export const COMFYUI_REFERENCIA = { repo: "comfyanonymous/ComfyUI", rama: "master", commit: "d57b9d0ab8a695304490d90afdad026af1cabfe1" } as const;
export const GGUF_REFERENCIA = { repo: "city96/ComfyUI-GGUF", rama: "main", commit: "6ea2651e7df66d7585f6ffee804b20e92fb38b8a" } as const;

export type FamiliaDifusionImagen =
  | "flux1" | "flux2-klein-4b" | "flux2-klein-9b" | "flux2-dev" | "flux2" | "z-image" | "lumina2" | "qwen-image" | "qwen-image-edit-2511" | "qwen-image-layered" | "qwen-image-2.1";
export type FamiliaEncoderImagen =
  | "clip-l" | "clip-g" | "clip-h" | "t5xxl" | "umt5-xxl" | "qwen3-0.6b" | "qwen3-2b" | "qwen3-4b" | "qwen3-8b" | "qwen2.5-vl-3b" | "qwen2.5-vl-7b"
  | "qwen3-vl-2b" | "qwen3-vl-4b" | "qwen3-vl-8b" | "mistral3-24b" | "gemma2-2b" | "gemma3-4b" | "llama3-8b";
export type FamiliaVaeImagen = "vae-4ch" | "vae-16ch-flux" | "vae-wan-3d-16ch" | "vae-flux2-32ch-bn" | "vae-wan22-48ch";

export type Reconocimiento<T extends string> = { familia: T; confianza: "alta" | "media"; evidencia: string[]; derivado: boolean };

type Vista = { hay(sufijo: string): boolean; forma(sufijo: string): number[] | null; buscarPrefijo(inicio: string): boolean };
function vista(tensores: readonly TensorPlano[]): Vista {
  const nombres = tensores.map((t) => t.nombre);
  const termina = (n: string, suf: string) => n === suf || n.endsWith("." + suf);
  return {
    hay: (suf) => nombres.some((n) => termina(n, suf)),
    forma: (suf) => tensores.find((t) => termina(t.nombre, suf))?.shape ?? null,
    buscarPrefijo: (ini) => nombres.some((n) => n.startsWith(ini) || n.includes("." + ini)),
  };
}

/** Familia de un modelo de DIFUSIÓN de imagen (UNET/DiT) por claves reales de ComfyUI. null si no es una de las soportadas aquí. */
export function reconocerDifusionImagen(tensores: readonly TensorPlano[]): Reconocimiento<FamiliaDifusionImagen> | null {
  const v = vista(tensores);
  const r = (familia: FamiliaDifusionImagen, confianza: "alta" | "media", evidencia: string[], derivado = false) => ({ familia, confianza, evidencia, derivado });
  const keyNorm = v.hay("double_blocks.0.img_attn.norm.key_norm.weight") || v.hay("double_blocks.0.img_attn.norm.key_norm.scale");
  if (keyNorm && v.hay("img_in.weight")) {
    if (v.hay("double_stream_modulation_img.lin.weight")) {
      const ctx = v.forma("txt_in.weight")?.[1] ?? null;
      const ev = ["double_stream_modulation_img.lin.weight (model_detection.py: image_model = flux2)"];
      if (ctx === 7680) return r("flux2-klein-4b", "media", [...ev, "txt_in.weight[1] = 7680 = 3 capas × Qwen3-4B (2560)"], true);
      if (ctx === 12288) return r("flux2-klein-9b", "media", [...ev, "txt_in.weight[1] = 12288 = 3 capas × Qwen3-8B (4096)"], true);
      if (ctx === 15360) return r("flux2-dev", "media", [...ev, "txt_in.weight[1] = 15360 = 3 capas × Mistral3-24B (5120)"], true);
      return r("flux2", "alta", [...ev, ctx === null ? "sin txt_in.weight: no se distingue Klein de Dev" : `txt_in.weight[1] = ${ctx}: dimensión de contexto desconocida`]);
    }
    return r("flux1", "alta", ["double_blocks.0.img_attn.norm.key_norm + img_in.weight sin double_stream_modulation (model_detection.py: image_model = flux)"]);
  }
  if (v.hay("cap_embedder.1.weight") && v.hay("noise_refiner.0.attention.k_norm.weight")) {
    const dim = v.forma("cap_embedder.1.weight")?.[0] ?? null;
    const ev = ["cap_embedder.1.weight + noise_refiner.0.attention.k_norm.weight (model_detection.py: image_model = lumina2)"];
    if (dim === 3840) return r("z-image", "alta", [...ev, "dim 3840 = Z-Image (z_image_modulation)"]);
    if (dim === 2304) return r("lumina2", "alta", [...ev, "dim 2304 = Lumina 2 original, NO Z-Image"]);
    return null;
  }
  if (v.hay("txt_in.text_norm.weight") && (v.hay("transformer_blocks.0.img_mlp.gate_up.weight") || v.hay("transformer_blocks.0.img_mlp.proj.weight")) && v.hay("transformer_blocks.0.attn.norm_q.weight")) {
    return r("qwen-image-2.1", "alta", ["txt_in.text_norm.weight + transformer_blocks.0.img_mlp (model_detection.py: image_model = qwen_image21)"]);
  }
  if (v.hay("txt_norm.weight") && v.hay("img_in.weight")) {
    if (v.hay("time_text_embed.addition_t_embedding.weight")) return r("qwen-image-layered", "alta", ["txt_norm.weight + time_text_embed.addition_t_embedding.weight (Layered)"]);
    if (v.hay("__index_timestep_zero__")) return r("qwen-image-edit-2511", "alta", ["txt_norm.weight + __index_timestep_zero__ (Edit 2511: default_ref_method = index_timestep_zero)"]);
    return r("qwen-image", "alta", ["txt_norm.weight + img_in.weight (model_detection.py: image_model = qwen_image); Qwen-Image-Edit 2509 y la base no se distinguen por tensores"]);
  }
  return null;
}

/** Codificador de texto por claves reales de comfy/sd.py detect_te_model (orden de comprobación respetado). */
export function reconocerEncoderImagen(tensores: readonly TensorPlano[]): Reconocimiento<FamiliaEncoderImagen> | null {
  const v = vista(tensores);
  const r = (familia: FamiliaEncoderImagen, confianza: "alta" | "media", evidencia: string[]) => ({ familia, confianza, evidencia, derivado: false });
  if (v.hay("text_model.encoder.layers.30.mlp.fc1.weight")) return r("clip-g", "alta", ["text_model.encoder.layers.30.mlp.fc1.weight"]);
  if (v.hay("text_model.encoder.layers.22.mlp.fc1.weight")) return r("clip-h", "alta", ["text_model.encoder.layers.22.mlp.fc1.weight"]);
  if (v.hay("text_model.encoder.layers.0.mlp.fc1.weight")) return r("clip-l", "alta", ["text_model.encoder.layers.0.mlp.fc1.weight"]);
  const wi1 = v.forma("encoder.block.23.layer.1.DenseReluDense.wi_1.weight");
  if (wi1) return wi1[0] === 10240 ? r("t5xxl", "alta", ["encoder.block.23…wi_1.weight[0] = 10240 (T5-XXL)"]) : null;
  if (v.hay("model.layers.0.post_feedforward_layernorm.weight")) {
    if (v.hay("model.layers.0.self_attn.q_norm.weight")) return r("gemma3-4b", "media", ["post_feedforward_layernorm + q_norm (Gemma 3 4B)"]);
    return r("gemma2-2b", "media", ["post_feedforward_layernorm sin q_norm (Gemma 2 2B)"]);
  }
  const kb = v.forma("model.layers.0.self_attn.k_proj.bias");
  if (kb && kb[0] === 256) return r("qwen2.5-vl-3b", "alta", ["k_proj.bias[0] = 256 (QWEN25_3B)"]);
  if (kb && kb[0] === 512) return r("qwen2.5-vl-7b", "alta", ["k_proj.bias[0] = 512 (QWEN25_7B: el codificador de Qwen-Image / Qwen-Image-Edit)"]);
  if (v.hay("visual.deepstack_merger_list.0.norm.weight") || v.hay("model.visual.deepstack_merger_list.0.norm.weight")) {
    const m = v.forma("visual.merger.linear_fc2.weight") ?? v.forma("model.visual.merger.linear_fc2.weight");
    const n = m?.[0];
    return r(n === 2048 ? "qwen3-vl-2b" : n === 2560 ? "qwen3-vl-4b" : "qwen3-vl-8b", "media", ["deepstack_merger_list (único de Qwen3-VL)", `merger.linear_fc2.weight[0] = ${n ?? "?"}`]);
  }
  const ln = v.forma("model.layers.0.post_attention_layernorm.weight");
  if (ln) {
    const d = ln[0];
    if (v.hay("model.layers.0.self_attn.q_norm.weight")) {
      if (d === 2560) return r("qwen3-4b", "alta", ["q_norm + post_attention_layernorm[0] = 2560 (QWEN3_4B: Z-Image y FLUX.2 Klein 4B)"]);
      if (d === 4096) return r("qwen3-8b", "alta", ["q_norm + post_attention_layernorm[0] = 4096 (QWEN3_8B: FLUX.2 Klein 9B)"]);
      if (d === 2048) return r("qwen3-2b", "alta", ["q_norm + post_attention_layernorm[0] = 2048 (QWEN3_2B)"]);
      if (d === 1024) return r("qwen3-0.6b", "alta", ["q_norm + post_attention_layernorm[0] = 1024 (QWEN3_06B)"]);
    }
    if (d === 5120) return r("mistral3-24b", "alta", ["post_attention_layernorm[0] = 5120 (Mistral3 24B: FLUX.2 Dev; podado si falta layers.39)"]);
    if (d === 4096) return r("llama3-8b", "media", ["post_attention_layernorm[0] = 4096 sin q_norm (LLAMA3_8)"]);
  }
  return null;
}

/** VAE por claves reales (comfy/sd.py, clase VAE). Distingue FLUX.2 (bn.running_mean) del de 16 canales de FLUX.1/Z-Image. */
export function reconocerVaeImagen(tensores: readonly TensorPlano[]): Reconocimiento<FamiliaVaeImagen> | null {
  const v = vista(tensores);
  const r = (familia: FamiliaVaeImagen, confianza: "alta" | "media", evidencia: string[]) => ({ familia, confianza, evidencia, derivado: false });
  if (v.hay("decoder.middle.0.residual.0.gamma")) {
    return v.hay("decoder.upsamples.0.upsamples.0.residual.2.weight")
      ? r("vae-wan22-48ch", "media", ["decoder.middle.0.residual.0.gamma + disposición Wan 2.2"])
      : r("vae-wan-3d-16ch", "alta", ["decoder.middle.0.residual.0.gamma (VAE de Wan 2.1, también el de Qwen-Image: latent_format = Wan21)"]);
  }
  const conv = v.forma("decoder.conv_in.weight");
  if (!conv || conv.length !== 4) return null;
  const z = conv[1];
  if (z === 32 && v.hay("bn.running_mean")) return r("vae-flux2-32ch-bn", "alta", ["decoder.conv_in 32 canales + bn.running_mean (sd.py: latent_channels = 32 × 4 = 128 → FLUX.2)"]);
  if (z === 16) return r("vae-16ch-flux", "media", ["decoder.conv_in de 16 canales (FLUX.1, Z-Image y HiDream comparten esta forma: no se distinguen)"]);
  if (z === 4) return r("vae-4ch", "media", ["decoder.conv_in de 4 canales (SD1.5 / SDXL)"]);
  return null;
}

/**
 * Arquitectura de imagen de un GGUF según `general.architecture` (city96/ComfyUI-GGUF loader.py IMG_ARCH_LIST). «lumina2» incluye Z-Image y
 * Lumina 2 (no se distinguen por esa cadena). FLUX.2 no figura en la lista del cargador: devuelve «sin-soporte-verificado».
 */
export function arquitecturaDeGgufImagen(general: string | null | undefined): { arquitectura: string | null; soporteCargador: boolean; nota: string } {
  const a = (general ?? "").toLowerCase();
  const mapa: Record<string, string> = { flux: "flux", sd1: "sd15", sdxl: "sdxl", sd3: "sd3", lumina2: "zimage", qwen_image: "qwen-image", aura: "aura", hidream: "hidream", cosmos: "cosmos", ltxv: "ltxv", hyvid: "hunyuanvideo", wan: "wan" };
  if (Object.hasOwn(mapa, a)) {
    return { arquitectura: mapa[a], soporteCargador: true, nota: a === "lumina2" ? "«lumina2» puede ser Z-Image o Lumina 2 (la cadena no los distingue)" : a === "flux" ? "«flux» incluye FLUX.1; un GGUF de FLUX.2 no figura en el cargador" : "" };
  }
  if (/flux[-_. ]?2|klein/.test(a)) return { arquitectura: "flux2", soporteCargador: false, nota: "FLUX.2 no está en IMG_ARCH_LIST de ComfyUI-GGUF @ 6ea2651: sin soporte verificado" };
  return { arquitectura: null, soporteCargador: false, nota: "arquitectura GGUF no reconocida" };
}
