// Pruebas de clasificar.ts con cabeceras SINTÉTICAS (formas/nombres inventados según las firmas heurísticas documentadas).
// No prueban nada sobre archivos reales: las firmas deben verificarse con modelos del PC del usuario.
import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { leerCabecera } from "../../lib/lab/modelos/cabeceras.ts";
import { clasificar, clasificarEntrada } from "../../lib/lab/modelos/clasificar.ts";
import type { TensorPlano } from "../../lib/lab/modelos/clasificar.ts";
import { dirTemporal, escribirGguf, escribirSafetensors, kvCadena } from "./modelos-ayuda.ts";

const t = (nombre: string, shape: number[], dtype = "F16"): TensorPlano => ({ nombre, dtype, shape });
const cls = (tensores: TensorPlano[], metadata: Record<string, string> = {}) => clasificarEntrada({ formato: "safetensors", tensores, metadata });

describe("modelos de difusión", () => {
  const sd = (ctx: number, extra: TensorPlano[] = []) => [
    t("model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight", [320, ctx]),
    t("model.diffusion_model.middle_block.1.transformer_blocks.0.attn2.to_k.weight", [1280, ctx]),
    t("model.diffusion_model.output_blocks.3.1.transformer_blocks.0.attn2.to_k.weight", [1280, ctx]),
    t("first_stage_model.decoder.conv_in.weight", [512, 4, 3, 3]), ...extra,
  ];

  it("SD1.5 por contexto de atención 768", () => {
    const r = cls(sd(768, [t("cond_stage_model.transformer.text_model.embeddings.token_embedding.weight", [49408, 768])]));
    assert.equal(r.tipo.valor, "modelo-base");
    assert.equal(r.familia.valor, "sd15");
    assert.equal(r.familia.confianza, "alta");
    assert.ok(r.familia.evidencia.length > 0);
  });

  it("SDXL es 'sdxl' sin metadatos; Pony/Illustrious solo si los metadatos lo dicen", () => {
    const base = sd(2048, [t("model.diffusion_model.label_emb.0.0.weight", [1280, 2816])]);
    assert.equal(cls(base).familia.valor, "sdxl");
    assert.equal(cls(base, { "modelspec.architecture": "stable-diffusion-xl-v1-base", "modelspec.title": "ponyDiffusionV6 XL" }).familia.valor, "sdxl-pony");
    assert.equal(cls(base, { "modelspec.architecture": "stable-diffusion-xl-v1-base", "modelspec.title": "Illustrious-XL v1" }).familia.valor, "sdxl-illustrious");
    // El nombre en los metadatos sin arquitectura SDXL no basta para etiquetar Pony.
    assert.equal(cls(base, { "modelspec.title": "pony" }).familia.valor, "sdxl");
  });

  it("FLUX.1 (3072) y FLUX.2 (6144) por dimensiones", () => {
    const flux = (h: number, ch: number) => [
      t("double_blocks.0.img_attn.qkv.weight", [h * 3, h]), t("single_blocks.0.linear1.weight", [h * 4, h]), t("img_in.weight", [h, ch]), t("guidance_in.in_layer.weight", [h, 256]),
    ];
    const f1 = cls(flux(3072, 64));
    assert.equal(f1.familia.valor, "flux1");
    assert.equal(f1.familia.confianza, "alta");
    assert.equal(f1.detalle.guidance, "con guidance_in (tipo dev)");
    const f2 = cls(flux(6144, 128));
    assert.equal(f2.familia.valor, "flux2");
    assert.equal(f2.familia.confianza, "media");
  });

  it("Qwen-Image, Z-Image y HiDream por su estructura", () => {
    const q = cls([t("transformer_blocks.0.img_mod.1.weight", [18432, 3072]), t("transformer_blocks.0.attn.add_q_proj.weight", [3072, 3072]), t("txt_norm.weight", [3584])]);
    assert.equal(q.familia.valor, "qwen-image");
    const z = cls([t("noise_refiner.0.attention.qkv.weight", [11520, 3840]), t("layers.0.attention.qkv.weight", [11520, 3840]), t("cap_embedder.0.weight", [2560])]);
    assert.equal(z.familia.valor, "z-image");
    const lum = cls([t("noise_refiner.0.attention.qkv.weight", [6912, 2304]), t("layers.0.attention.qkv.weight", [6912, 2304])]);
    assert.equal(lum.familia.valor, "pendiente");
    assert.deepEqual(lum.familia.candidatas, ["lumina-image-2"]);
    const h = cls([t("double_stream_blocks.0.block.adaLN_modulation.1.weight", [1, 1]), t("single_stream_blocks.0.block.ff_i.gate.weight", [1, 1]), t("caption_projection.0.linear.weight", [1, 1])]);
    assert.equal(h.familia.valor, "hidream");
  });

  it("Wan: 14B T2V es ambiguo 2.1/2.2; k_img => 2.1 I2V; 5B => 2.2; I2V sin k_img => 2.2", () => {
    const wan = (dim: number, canales: number, extra: TensorPlano[] = []) => [
      t("blocks.0.self_attn.q.weight", [dim, dim]), t("blocks.0.cross_attn.k.weight", [dim, dim]), t("text_embedding.0.weight", [dim, 4096]),
      t("head.head.weight", [64, dim]), t("patch_embedding.weight", [dim, canales, 1, 2, 2]), ...extra,
    ];
    const t2v = cls(wan(5120, 16));
    assert.equal(t2v.familia.valor, "wan");
    assert.deepEqual(t2v.familia.candidatas, ["wan2.1", "wan2.2"]);
    assert.equal(t2v.detalle.escala, "14B");
    assert.equal(t2v.detalle.modo, "t2v");
    const i2v = cls(wan(5120, 36, [t("blocks.0.cross_attn.k_img.weight", [5120, 5120]), t("img_emb.proj.1.weight", [5120, 1280])]));
    assert.equal(i2v.familia.valor, "wan2.1");
    assert.equal(i2v.detalle.modo, "i2v");
    const b5 = cls(wan(3072, 48));
    assert.equal(b5.familia.valor, "wan2.2");
    assert.equal(b5.detalle.escala, "5B");
    assert.equal(cls(wan(5120, 36)).familia.valor, "wan2.2");
    assert.equal(cls(wan(1536, 16)).familia.valor, "wan2.1");
  });

  it("HunyuanVideo no se confunde con FLUX", () => {
    const r = cls([t("txt_in.individual_token_refiner.blocks.0.norm1.weight", [3072]), t("double_blocks.0.img_attn_qkv.weight", [9216, 3072]), t("single_blocks.0.linear1.weight", [1, 1])]);
    assert.equal(r.familia.valor, "hunyuanvideo");
  });
});

describe("adaptadores", () => {
  it("LoRA kohya SD1.5 con rank y base por claves y metadatos", () => {
    const n = "lora_unet_down_blocks_0_attentions_0_transformer_blocks_0_attn2_to_k";
    const r = cls([
      t(`${n}.lora_down.weight`, [8, 768]), t(`${n}.lora_up.weight`, [320, 8]), t(`${n}.alpha`, []),
      t("lora_unet_up_blocks_1_attentions_0_transformer_blocks_0_attn2_to_k.lora_down.weight", [8, 768]),
      t("lora_unet_mid_block_attentions_0_transformer_blocks_0_attn2_to_k.lora_down.weight", [8, 768]),
    ], { ss_base_model_version: "sd_v1" });
    assert.equal(r.tipo.valor, "lora");
    assert.equal(r.familia.valor, "sd15");
    assert.equal(r.detalle.rank, "8");
  });

  it("LoRA SDXL con Pony por metadatos", () => {
    const n = (b: string) => `lora_unet_${b}_attentions_0_transformer_blocks_0_attn2_to_k`;
    const r = cls([
      t(`${n("down_blocks_1")}.lora_down.weight`, [16, 2048]), t(`${n("up_blocks_1")}.lora_down.weight`, [16, 2048]), t(`${n("up_blocks_1")}.lora_up.weight`, [640, 16]),
      t("lora_te2_text_model_encoder_layers_0_self_attn_q_proj.lora_down.weight", [16, 1280]),
    ], { ss_base_model_version: "sdxl_base_v1-0", ss_sd_model_name: "ponyDiffusionV6XL.safetensors", "modelspec.architecture": "stable-diffusion-xl-v1-base/lora" });
    assert.equal(r.tipo.valor, "lora");
    assert.equal(r.familia.valor, "sdxl-pony");
    assert.equal(r.familia.confianza, "media");
  });

  it("LoRA PEFT de FLUX y de Wan 14B", () => {
    const f = cls([
      t("diffusion_model.double_blocks.0.img_attn.qkv.lora_A.weight", [16, 3072]), t("diffusion_model.double_blocks.0.img_attn.qkv.lora_B.weight", [9216, 16]),
      t("diffusion_model.single_blocks.0.linear1.lora_A.weight", [16, 3072]), t("diffusion_model.single_blocks.0.linear1.lora_B.weight", [12288, 16]),
    ]);
    assert.equal(f.tipo.valor, "lora");
    assert.equal(f.familia.valor, "flux1");
    assert.equal(f.detalle.rank, "16");
    const w = cls([
      t("diffusion_model.blocks.0.self_attn.q.lora_A.weight", [32, 5120]), t("diffusion_model.blocks.0.self_attn.q.lora_B.weight", [5120, 32]),
      t("diffusion_model.blocks.0.cross_attn.k.lora_A.weight", [32, 5120]), t("diffusion_model.blocks.0.cross_attn.k.lora_B.weight", [5120, 32]),
    ]);
    assert.equal(w.tipo.valor, "lora");
    assert.equal(w.familia.valor, "wan");
    assert.equal(w.detalle.escala, "14B");
  });

  it("LyCORIS (hada/lokr) se distingue de LoRA", () => {
    const n = "lora_unet_down_blocks_0_attentions_0_transformer_blocks_0_attn2_to_k";
    const r = cls([t(`${n}.hada_w1_a`, [320, 8]), t(`${n}.hada_w1_b`, [8, 768]), t(`${n}.hada_w2_a`, [320, 8]), t(`${n}.hada_w2_b`, [8, 768]), t("lora_unet_up_blocks_0_x.hada_w1_a", [4, 4])]);
    assert.equal(r.tipo.valor, "lycoris");
  });

  it("ControlNet e IP-Adapter", () => {
    const c = cls([t("control_model.input_hint_block.0.weight", [16, 3, 3, 3]), t("control_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight", [320, 768]), t("control_model.zero_convs.0.0.weight", [320, 320, 1, 1])]);
    assert.equal(c.tipo.valor, "controlnet");
    assert.equal(c.familia.valor, "sd15");
    const ip = cls([t("image_proj.proj.weight", [3072, 1024]), t("ip_adapter.1.to_k_ip.weight", [320, 768])]);
    assert.equal(ip.tipo.valor, "ipadapter");
    assert.equal(ip.familia.valor, "sd15");
  });
});

describe("componentes", () => {
  it("VAE: 4 canales queda pendiente con candidatas; 16 canales no se adivina; VAE 3D de 48 => Wan 2.2", () => {
    const enc = t("encoder.conv_in.weight", [128, 3, 3, 3]);
    const v4 = cls([enc, t("decoder.conv_in.weight", [512, 4, 3, 3])]);
    assert.equal(v4.tipo.valor, "vae");
    assert.equal(v4.familia.valor, "pendiente");
    assert.deepEqual(v4.familia.candidatas, ["sd15", "sdxl"]);
    assert.equal(cls([enc, t("decoder.conv_in.weight", [512, 16, 3, 3])]).familia.candidatas?.[0], "flux1");
    const wan = cls([t("encoder.conv1.weight", [96, 3, 3, 3, 3]), t("decoder.conv1.weight", [1024, 48, 3, 3, 3])]);
    assert.equal(wan.tipo.valor, "vae");
    assert.equal(wan.familia.valor, "wan2.2");
  });

  it("T5-XXL, umT5-XXL, CLIP-L, CLIP-G", () => {
    const t5 = (vocab: number, sesgos: number) => [
      t("shared.weight", [vocab, 4096]), t("encoder.block.0.layer.0.SelfAttention.q.weight", [4096, 4096]),
      ...Array.from({ length: sesgos }, (_, i) => t(`encoder.block.${i}.layer.0.SelfAttention.relative_attention_bias.weight`, [32, 64])),
    ];
    assert.equal(cls(t5(32128, 1)).familia.valor, "t5xxl");
    const u = cls(t5(256384, 3));
    assert.equal(u.familia.valor, "umt5-xxl");
    assert.equal(u.tipo.valor, "codificador-texto");
    const clip = (d: number) => [t("text_model.encoder.layers.0.self_attn.q_proj.weight", [d, d]), t("text_model.embeddings.token_embedding.weight", [49408, d])];
    assert.equal(cls(clip(768)).familia.valor, "clip-l");
    assert.equal(cls(clip(1280)).familia.valor, "clip-g");
  });

  it("Qwen2.5-VL y CLIP vision", () => {
    const q = cls([
      t("model.embed_tokens.weight", [152064, 3584]), t("model.layers.0.self_attn.q_proj.weight", [3584, 3584]),
      t("visual.blocks.0.attn.qkv.weight", [3840, 1280]), t("visual.merger.mlp.0.weight", [1, 1]),
    ]);
    assert.equal(q.tipo.valor, "codificador-texto");
    assert.equal(q.familia.valor, "qwen2.5-vl");
    const cv = cls([t("vision_model.encoder.layers.0.self_attn.q_proj.weight", [1280, 1280]), t("vision_model.embeddings.patch_embedding.weight", [1280, 3, 14, 14])]);
    assert.equal(cv.tipo.valor, "clip-vision");
    assert.equal(cv.familia.valor, "clip-vision-h");
  });

  it("upscaler ESRGAN", () => {
    const r = cls([t("model.0.weight", [64, 3, 3, 3]), t("model.1.sub.0.RDB1.conv1.0.weight", [32, 64, 3, 3])]);
    assert.equal(r.tipo.valor, "upscaler");
    assert.equal(r.familia.valor, "esrgan");
  });
});

describe("precisión, parámetros y casos sin evidencia", () => {
  const flux = (dt: string): TensorPlano[] => [
    t("double_blocks.0.img_attn.qkv.weight", [9216, 3072], dt), t("single_blocks.0.linear1.weight", [100, 3072], dt), t("img_in.weight", [3072, 64], "BF16"),
  ];
  it("fp8, bf16 y parámetros exactos", () => {
    const r = cls(flux("F8_E4M3"));
    assert.equal(r.precision.etiqueta, "fp8");
    assert.equal(r.precision.dominante, "F8_E4M3");
    assert.equal(r.parametros.valor, 9216 * 3072 + 100 * 3072 + 3072 * 64);
    assert.equal(cls(flux("BF16")).precision.etiqueta, "bf16");
  });

  it("nvfp4 probable por pesos U8 con weight_scale_2", () => {
    const r = cls([
      t("double_blocks.0.img_attn.qkv.weight", [9216, 1536], "U8"), t("double_blocks.0.img_attn.qkv.weight_scale", [9216, 96], "F8_E4M3"),
      t("double_blocks.0.img_attn.qkv.weight_scale_2", [], "F32"), t("single_blocks.0.linear1.weight", [4, 1536], "U8"), t("img_in.weight", [3072, 64], "BF16"),
    ]);
    assert.equal(r.precision.etiqueta, "nvfp4-probable");
    assert.equal(r.precision.confianza, "media");
    assert.equal(r.parametros.confianza, "baja");
    assert.equal(r.familia.valor, "flux1");
  });

  it("sin evidencia: desconocido (inspeccionado) o pendiente (no inspeccionable)", () => {
    const r = cls([t("foo.bar", [3, 3])]);
    assert.equal(r.tipo.valor, "desconocido");
    assert.equal(r.familia.valor, "pendiente");
    assert.equal(cls([]).tipo.valor, "pendiente");
    const p = clasificar({ formato: "formato-inseguro", tamanoArchivo: 1, deteccion: "pickle", aviso: "aviso" });
    assert.equal(p.tipo.valor, "pendiente");
    assert.deepEqual(p.avisos, ["aviso"]);
  });

  it("el nombre del archivo no influye: solo cabecera", async () => {
    const dir = await dirTemporal();
    try {
      const ruta = join(dir, "flux1-dev-fp8.safetensors");
      await escribirSafetensors(ruta, [{ nombre: "foo.bar", dtype: "F16", shape: [2, 2] }]);
      const r = clasificar(await leerCabecera(ruta));
      assert.equal(r.tipo.valor, "desconocido");
      assert.equal(r.familia.valor, "pendiente");
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe("GGUF", () => {
  let dir = "";
  before(async () => { dir = await dirTemporal(); });
  after(async () => { await rm(dir, { recursive: true, force: true }); });
  it("clasifica un GGUF de FLUX invirtiendo las dimensiones ggml", async () => {
    const ruta = join(dir, "x.gguf");
    await escribirGguf(ruta, [kvCadena("general.architecture", "flux")], [
      { nombre: "double_blocks.0.img_attn.qkv.weight", dims: [3072, 9216], tipo: 12 },
      { nombre: "single_blocks.0.linear1.weight", dims: [3072, 100], tipo: 12 },
      { nombre: "img_in.weight", dims: [64, 3072], tipo: 1 },
    ]);
    const r = clasificar(await leerCabecera(ruta));
    assert.equal(r.tipo.valor, "modelo-base");
    assert.equal(r.familia.valor, "flux1");
    assert.equal(r.familia.confianza, "alta");
    assert.equal(r.precision.etiqueta, "cuantizado-gguf");
    assert.equal(r.precision.dominante, "Q4_K");
    assert.equal(r.detalle.arquitectura_gguf, "flux");
  });
});
