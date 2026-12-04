// Bloque I — reconocimiento de familias de imagen por claves reales de tensores (ComfyUI d57b9d0, model_detection.py / sd.py).
// SIMULADO: las cabeceras son sintéticas (solo nombres y formas); no se abre ningún archivo de modelo real.
import test from "node:test";
import assert from "node:assert/strict";
import type { TensorPlano } from "../../lib/lab/modelos/clasificar.ts";
import { arquitecturaDeGgufImagen, COMFYUI_REFERENCIA, GGUF_REFERENCIA, reconocerDifusionImagen, reconocerEncoderImagen, reconocerVaeImagen } from "../../lib/lab/modelos/firmas-familias.ts";

const t = (nombre: string, shape: number[] = [1]): TensorPlano => ({ nombre, shape } as TensorPlano);
const flux1 = [t("double_blocks.0.img_attn.norm.key_norm.scale"), t("img_in.weight", [3072, 64]), t("txt_in.weight", [3072, 4096])];
const flux2 = (ctx: number | null) => [t("double_blocks.0.img_attn.norm.key_norm.weight"), t("img_in.weight", [6144, 128]), t("double_stream_modulation_img.lin.weight"), ...(ctx ? [t("txt_in.weight", [6144, ctx])] : [])];

test("referencias de commit citadas", () => {
  assert.match(COMFYUI_REFERENCIA.commit, /^d57b9d0/);
  assert.match(GGUF_REFERENCIA.commit, /^6ea2651/);
});

test("FLUX.1 vs FLUX.2 (Klein 4B / 9B / Dev por txt_in.weight[1]; derivado = true)", () => {
  assert.equal(reconocerDifusionImagen(flux1)?.familia, "flux1");
  assert.equal(reconocerDifusionImagen(flux1)?.derivado, false);
  for (const [ctx, fam] of [[7680, "flux2-klein-4b"], [12288, "flux2-klein-9b"], [15360, "flux2-dev"]] as const) {
    const r = reconocerDifusionImagen(flux2(ctx));
    assert.equal(r?.familia, fam);
    assert.equal(r?.derivado, true, "la variante se deduce de una dimensión, no de una clave exclusiva");
  }
  assert.equal(reconocerDifusionImagen(flux2(null))?.familia, "flux2");
  assert.equal(reconocerDifusionImagen(flux2(9999))?.familia, "flux2");
});

test("Z-Image (dim 3840) se distingue de Lumina 2 (dim 2304); otra dimensión no se adivina", () => {
  const lum = (d: number) => [t("cap_embedder.1.weight", [d, 2560]), t("noise_refiner.0.attention.k_norm.weight")];
  assert.equal(reconocerDifusionImagen(lum(3840))?.familia, "z-image");
  assert.equal(reconocerDifusionImagen(lum(2304))?.familia, "lumina2");
  assert.equal(reconocerDifusionImagen(lum(1111)), null);
});

test("Qwen-Image, Edit 2511, Layered y 2.1", () => {
  const base = [t("txt_norm.weight"), t("img_in.weight")];
  assert.equal(reconocerDifusionImagen(base)?.familia, "qwen-image");
  assert.equal(reconocerDifusionImagen([...base, t("__index_timestep_zero__")])?.familia, "qwen-image-edit-2511");
  assert.equal(reconocerDifusionImagen([...base, t("time_text_embed.addition_t_embedding.weight")])?.familia, "qwen-image-layered");
  assert.equal(reconocerDifusionImagen([t("txt_in.text_norm.weight"), t("transformer_blocks.0.img_mlp.proj.weight"), t("transformer_blocks.0.attn.norm_q.weight")])?.familia, "qwen-image-2.1");
  assert.equal(reconocerDifusionImagen([t("model.diffusion_model.input_blocks.0.0.weight")]), null, "un UNet clásico no es de estas familias");
});

test("prefijos como model.diffusion_model. no impiden el reconocimiento", () => {
  const con = flux1.map((x) => t("model.diffusion_model." + x.nombre, x.shape));
  assert.equal(reconocerDifusionImagen(con)?.familia, "flux1");
});

test("encoders: CLIP-L/G/H, T5-XXL, Qwen3 por dimensión, Qwen2.5-VL 3B/7B, Qwen3-VL, Mistral3, Gemma", () => {
  assert.equal(reconocerEncoderImagen([t("text_model.encoder.layers.0.mlp.fc1.weight")])?.familia, "clip-l");
  assert.equal(reconocerEncoderImagen([t("text_model.encoder.layers.22.mlp.fc1.weight")])?.familia, "clip-h");
  assert.equal(reconocerEncoderImagen([t("text_model.encoder.layers.30.mlp.fc1.weight")])?.familia, "clip-g");
  assert.equal(reconocerEncoderImagen([t("encoder.block.23.layer.1.DenseReluDense.wi_1.weight", [10240, 4096])])?.familia, "t5xxl");
  assert.equal(reconocerEncoderImagen([t("encoder.block.23.layer.1.DenseReluDense.wi_1.weight", [8192, 4096])]), null);
  const qwen3 = (d: number) => [t("model.layers.0.post_attention_layernorm.weight", [d]), t("model.layers.0.self_attn.q_norm.weight", [128])];
  assert.equal(reconocerEncoderImagen(qwen3(2560))?.familia, "qwen3-4b");
  assert.equal(reconocerEncoderImagen(qwen3(4096))?.familia, "qwen3-8b");
  assert.equal(reconocerEncoderImagen(qwen3(2048))?.familia, "qwen3-2b");
  assert.equal(reconocerEncoderImagen(qwen3(1024))?.familia, "qwen3-0.6b");
  assert.equal(reconocerEncoderImagen([t("model.layers.0.self_attn.k_proj.bias", [512])])?.familia, "qwen2.5-vl-7b");
  assert.equal(reconocerEncoderImagen([t("model.layers.0.self_attn.k_proj.bias", [256])])?.familia, "qwen2.5-vl-3b");
  assert.equal(reconocerEncoderImagen([t("model.layers.0.post_attention_layernorm.weight", [5120])])?.familia, "mistral3-24b");
  assert.equal(reconocerEncoderImagen([t("model.layers.0.post_attention_layernorm.weight", [4096])])?.familia, "llama3-8b");
  assert.equal(reconocerEncoderImagen([t("model.layers.0.post_feedforward_layernorm.weight"), t("model.layers.0.self_attn.q_norm.weight")])?.familia, "gemma3-4b");
  assert.equal(reconocerEncoderImagen([t("visual.deepstack_merger_list.0.norm.weight"), t("visual.merger.linear_fc2.weight", [2560, 1])])?.familia, "qwen3-vl-4b");
  assert.equal(reconocerEncoderImagen([t("algo.raro")]), null);
});

test("VAE: 4 canales (SD/SDXL), 16 (FLUX.1/Z-Image), FLUX.2 (32 + bn), Wan 2.1 3D", () => {
  const conv = (z: number) => t("decoder.conv_in.weight", [512, z, 3, 3]);
  assert.equal(reconocerVaeImagen([conv(4)])?.familia, "vae-4ch");
  assert.equal(reconocerVaeImagen([conv(16)])?.familia, "vae-16ch-flux");
  assert.equal(reconocerVaeImagen([conv(32), t("bn.running_mean", [128])])?.familia, "vae-flux2-32ch-bn");
  assert.equal(reconocerVaeImagen([conv(32)]), null, "32 canales sin bn no es FLUX.2");
  assert.equal(reconocerVaeImagen([t("decoder.middle.0.residual.0.gamma")])?.familia, "vae-wan-3d-16ch");
  assert.equal(reconocerVaeImagen([t("decoder.middle.0.residual.0.gamma"), t("decoder.upsamples.0.upsamples.0.residual.2.weight")])?.familia, "vae-wan22-48ch");
});

test("GGUF: general.architecture → arquitectura; FLUX.2 y desconocidas sin soporte verificado", () => {
  assert.deepEqual([arquitecturaDeGgufImagen("flux").arquitectura, arquitecturaDeGgufImagen("flux").soporteCargador], ["flux", true]);
  assert.equal(arquitecturaDeGgufImagen("lumina2").arquitectura, "zimage");
  assert.match(arquitecturaDeGgufImagen("lumina2").nota, /Z-Image o Lumina 2/);
  assert.equal(arquitecturaDeGgufImagen("qwen_image").arquitectura, "qwen-image");
  assert.equal(arquitecturaDeGgufImagen("sd1").arquitectura, "sd15");
  const f2 = arquitecturaDeGgufImagen("flux2");
  assert.deepEqual([f2.arquitectura, f2.soporteCargador], ["flux2", false]);
  assert.equal(arquitecturaDeGgufImagen("rara").arquitectura, null);
  assert.equal(arquitecturaDeGgufImagen(null).soporteCargador, false);
  assert.equal(arquitecturaDeGgufImagen("constructor").arquitectura, null, "no hereda claves de Object.prototype");
});
