// Bloque I — modelos de imagen por arquitectura (Z-Image, FLUX.1/2, Qwen-Image/Edit, SDXL, SD1.5): perfiles, grafos por arquitectura,
// componentes (text encoder + VAE) y compatibilidad LoRA↔base.
// SIMULADO: no hay ComfyUI, GPU ni modelos aquí. Los grafos se validan contra un /object_info FALSO construido a partir de los INPUT_TYPES
// reales de ComfyUI (fixtures/object-info/comfyui-d57b9d0-imagen.json, commit d57b9d0 de comfyanonymous/ComfyUI). REAL: la lógica pura.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { olvidarAlmacenesAbiertos } from "../../lib/lab/app/nucleo/almacen.ts";
import { construirGrafoImagen, ejecutoresImagen, parametrosDeMuestreo } from "../../lib/lab/app/ejecutores/imagen.ts";
import { PERFILES, normalizarArquitectura, parametrosPorCalidad, refinarArquitectura, resolucionParaAspecto, varianteDeArquitectura, validarDimensiones, type Arquitectura } from "../../lib/lab/edicion/imagen-arquitectura.ts";
import { plantillaImagen, SIN_PLANTILLA, type ComponentesSeparados, type ParamsPlantilla } from "../../lib/lab/workflows/plantillas-imagen.ts";
import { compatibilidadLoraImagen, resolverComponentes, requisitosComponentes } from "../../lib/lab/seleccion/componentes-imagen.ts";
import { validarGrafoAntesDeEnviar } from "../../lib/lab/motores/validar-workflow.ts";
import type { Resource } from "../../lib/lab/biblioteca/recurso.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";

const FIXTURE = JSON.parse(readFileSync(new URL("./fixtures/object-info/comfyui-d57b9d0-imagen.json", import.meta.url), "utf8")) as Record<string, any>;
type Listas = Partial<{ unet: string[]; clip: string[]; clip1: string[]; clip2: string[]; vae: string[]; lora: string[]; ckpt: string[]; imagen: string[] }>;
/** /object_info falso: la estructura sale del fixture; los archivos «instalados» los pone cada prueba. */
function esquemaCon(l: Listas): Record<string, any> {
  const e = structuredClone(FIXTURE);
  if (l.unet) e.UNETLoader.input.required.unet_name = [l.unet];
  if (l.clip) e.CLIPLoader.input.required.clip_name = [l.clip];
  if (l.clip1) e.DualCLIPLoader.input.required.clip_name1 = [l.clip1];
  if (l.clip2) e.DualCLIPLoader.input.required.clip_name2 = [l.clip2];
  if (l.vae) e.VAELoader.input.required.vae_name = [l.vae];
  if (l.lora) { e.LoraLoaderModelOnly.input.required.lora_name = [l.lora]; e.LoraLoader.input.required.lora_name = [l.lora]; }
  if (l.ckpt) e.CheckpointLoaderSimple.input.required.ckpt_name = [l.ckpt];
  if (l.imagen) { e.LoadImage.input.required.image = [l.imagen]; }
  return e;
}
const comp = (o: Partial<ComponentesSeparados> = {}): ComponentesSeparados => ({ unet: "u.safetensors", formatoUnet: "safetensors", encoders: ["te.safetensors"], formatoEncoder: "safetensors", vae: "v.safetensors", ...o });
const base = (a: Arquitectura, variante: string | null, extra: Partial<ParamsPlantilla> = {}): ParamsPlantilla => ({
  arquitectura: a, variante, modo: "texto", componentes: comp(), loras: [], prompt: "un gato", negativo: "", semilla: 7, pasos: 8, cfg: 1, ancho: 1024, alto: 1024, prefijo: "nexus-lab/x", ...extra,
});
function ok(r: ReturnType<typeof plantillaImagen>) { assert.equal(r.ok, true, r.ok ? "" : r.motivo); return r as Extract<ReturnType<typeof plantillaImagen>, { ok: true }>; }
const clases = (g: Record<string, { class_type: string }>) => Object.values(g).map((n) => n.class_type);

// ------------------------------------------------------------------------------------------------ normalización y perfiles
test("normalizarArquitectura reconoce las familias nuevas sin romper las antiguas", () => {
  const casos: [string, Arquitectura | null][] = [
    ["sd15", "sd15"], ["SD 1.5", "sd15"], ["sdxl", "sdxl"], ["SDXL 1.0", "sdxl"], ["pony", "sdxl"], ["sdxl-illustrious", "sdxl"], ["sd3", "sd3"],
    ["flux", "flux"], ["flux1", "flux"], ["FLUX.1-dev", "flux"], ["flux2", "flux2"], ["FLUX.2 Klein", "flux2"], ["flux-2-klein-4b", "flux2"],
    ["z-image", "zimage"], ["zimage", "zimage"], ["Z-Image Turbo", "zimage"], ["qwen_image", "qwen-image"], ["qwen-image", "qwen-image"], ["Qwen-Image-Edit", "qwen-image-edit"],
    ["wan", null], ["desconocida", null], ["", null], [null as never, null],
  ];
  for (const [txt, esperado] of casos) assert.equal(normalizarArquitectura(txt), esperado, String(txt));
  assert.equal(refinarArquitectura("qwen-image", "qwen_image_edit_2511_bf16"), "qwen-image-edit");
  assert.equal(refinarArquitectura("qwen-image", "qwen_image_fp8_e4m3fn"), "qwen-image");
  assert.equal(refinarArquitectura("sdxl", "edit-sdxl"), "sdxl");
});

test("los perfiles antiguos (sd15, sdxl, sd3, flux) conservan sus valores base y los nuevos usan la misma estructura", () => {
  assert.deepEqual([PERFILES.sd15.multiplo, PERFILES.sd15.megapixeles, PERFILES.sd15.usaNegativo], [8, 0.26, true]);
  assert.deepEqual([PERFILES.sdxl.multiplo, PERFILES.sdxl.megapixeles, PERFILES.sdxl.ladoMax], [64, 1.05, 2048]);
  assert.deepEqual([PERFILES.flux.multiplo, PERFILES.flux.usaNegativo, PERFILES.flux.pesosTipicosMB], [16, false, 17000]);
  for (const a of ["zimage", "flux2", "qwen-image", "qwen-image-edit"] as Arquitectura[]) {
    const p = PERFILES[a];
    assert.ok(p.multiplo > 0 && p.megapixeles > 0 && p.ladoMin < p.ladoMax && p.nombre, a);
    for (const v of Object.values(p.variantes ?? {})) assert.ok(v.fuente.length > 10 && ["Normal", "Medio", "Ultra"].every((q) => v.calidades[q as "Normal"].pasos >= 1), a);
  }
});

test("pasos y cfg por calidad Normal/Medio/Ultra salen del perfil de cada variante (valores de los blueprints oficiales)", () => {
  assert.deepEqual(parametrosPorCalidad("zimage", "turbo", "Normal"), { pasos: 8, cfg: 1, verificado: true, fuente: PERFILES.zimage.variantes!.turbo.fuente });
  assert.equal(parametrosPorCalidad("zimage", "base", "Normal")!.pasos, 25);
  assert.equal(parametrosPorCalidad("zimage", "base", "Ultra")!.pasos, 50);
  assert.deepEqual([parametrosPorCalidad("qwen-image", "base", "Normal")!.pasos, parametrosPorCalidad("qwen-image", "base", "Normal")!.cfg], [20, 4]);
  assert.equal(parametrosPorCalidad("flux2", "klein-base", "Normal")!.cfg, 5);
  assert.equal(parametrosPorCalidad("flux2", "klein-destilado", "Normal")!.verificado, false, "sin verificar en el código: se marca");
  assert.equal(parametrosPorCalidad("flux", "dev", "Normal")!.cfg, 3.5);
  assert.equal(parametrosPorCalidad("sdxl", null, "Normal"), null, "sdxl no tiene perfiles por variante: no se inventan");
  assert.equal(parametrosPorCalidad("zimage", "turbo", "Inventada"), null);
  assert.equal(varianteDeArquitectura("zimage", "z_image_turbo_bf16"), "turbo");
  assert.equal(varianteDeArquitectura("zimage", "z_image_bf16"), "base");
  assert.equal(varianteDeArquitectura("flux2", "flux-2-klein-base-4b-fp8"), "klein-base");
  assert.equal(varianteDeArquitectura("flux2", "flux-2-klein-4b"), "klein-destilado");
  assert.equal(varianteDeArquitectura("flux2", "flux2_dev_fp8mixed"), "dev");
  assert.equal(varianteDeArquitectura("flux", "flux1-schnell"), "schnell");
  assert.equal(varianteDeArquitectura("flux", "flux1-dev"), "dev");
});

test("parametrosDeMuestreo: valores del perfil salvo que el usuario haya escrito otros (se avisa; nunca en silencio)", () => {
  assert.deepEqual(parametrosDeMuestreo("zimage", "turbo", "Normal", 25, 7), { pasos: 8, cfg: 1, avisos: [] });
  const propio = parametrosDeMuestreo("zimage", "turbo", "Normal", 12, 2);
  assert.deepEqual([propio.pasos, propio.cfg], [12, 2]);
  assert.match(propio.avisos.join(" "), /tus valores/);
  assert.match(parametrosDeMuestreo("flux2", "klein-destilado", "Normal", 25, 7).avisos.join(" "), /SIN verificar/);
  assert.deepEqual(parametrosDeMuestreo("sdxl", null, "Normal", 25, 7), { pasos: 25, cfg: 7, avisos: [] });
});

test("resoluciones: nativas de Qwen-Image, múltiplos de 16 de Z-Image y límites; las antiguas no cambian", () => {
  const q = resolucionParaAspecto("qwen-image", "16:9");
  assert.ok(!("error" in q) && q.width === 1664 && q.height === 928);
  const q11 = resolucionParaAspecto("qwen-image", "1:1");
  assert.ok(!("error" in q11) && q11.width === 1328 && q11.height === 1328);
  const z = resolucionParaAspecto("zimage", "3:2");
  assert.ok(!("error" in z) && z.width % 16 === 0 && z.height % 16 === 0 && z.megapixeles > 0.8 && z.megapixeles < 1.25, JSON.stringify(z));
  const f2 = resolucionParaAspecto("flux2", "1:1");
  assert.ok(!("error" in f2) && f2.width === f2.height && f2.width % 16 === 0 && f2.width >= 960 && f2.width <= 1024, JSON.stringify(f2));
  const sd = resolucionParaAspecto("sdxl", "1:1");
  assert.ok(!("error" in sd) && sd.width === 1024 && sd.height === 1024);
  assert.deepEqual(validarDimensiones("zimage", 1000, 1000).length > 0, true, "1000 no es múltiplo de 16");
  assert.deepEqual(validarDimensiones("zimage", 1024, 768), []);
});

// ------------------------------------------------------------------------------------------------ grafos por arquitectura, validados contra el /object_info falso
test("Z-Image Turbo: UNETLoader + CLIPLoader lumina2 + AuraFlow shift 3 + ConditioningZeroOut + res_multistep; válido contra el esquema", () => {
  const r = ok(plantillaImagen(base("zimage", "turbo", { componentes: comp({ unet: "z_image_turbo_bf16.safetensors", encoders: ["qwen_3_4b.safetensors"], vae: "ae.safetensors" }) })));
  const g = r.grafo;
  assert.deepEqual(g.unet, { class_type: "UNETLoader", inputs: { unet_name: "z_image_turbo_bf16.safetensors", weight_dtype: "default" } });
  assert.deepEqual(g.clip.inputs, { clip_name: "qwen_3_4b.safetensors", type: "lumina2" });
  assert.equal(g.sombra.class_type, "ModelSamplingAuraFlow");
  assert.equal(g.sombra.inputs.shift, 3);
  assert.equal(g.neg.class_type, "ConditioningZeroOut");
  assert.equal(g.latente.class_type, "EmptySD3LatentImage");
  assert.deepEqual([g.ks.inputs.steps, g.ks.inputs.cfg, g.ks.inputs.sampler_name, g.ks.inputs.scheduler], [8, 1, "res_multistep", "simple"]);
  assert.deepEqual(g.ks.inputs.model, ["sombra", 0]);
  assert.equal(clases(g).includes("CheckpointLoaderSimple"), false);
  const v = validarGrafoAntesDeEnviar(g, esquemaCon({ unet: ["z_image_turbo_bf16.safetensors"], clip: ["qwen_3_4b.safetensors"], vae: ["ae.safetensors"] }));
  assert.equal(v.ok, true, v.errores.join(" | "));
});

test("Z-Image Base usa negativo real (CLIPTextEncode) con 25 pasos y cfg 4", () => {
  const g = ok(plantillaImagen(base("zimage", "base", { pasos: 25, cfg: 4, negativo: "borroso" }))).grafo;
  assert.equal(g.neg.class_type, "CLIPTextEncode");
  assert.equal(g.neg.inputs.text, "borroso");
  assert.deepEqual([g.ks.inputs.steps, g.ks.inputs.cfg], [25, 4]);
});

test("FLUX.1 Dev: DualCLIPLoader flux (clip_l + t5xxl), FluxGuidance 3.5, cfg 1, euler/simple", () => {
  const r = ok(plantillaImagen(base("flux", "dev", { pasos: 20, cfg: 3.5, componentes: comp({ unet: "flux1-dev.safetensors", encoders: ["clip_l.safetensors", "t5xxl_fp16.safetensors"], vae: "ae.safetensors" }) })));
  const g = r.grafo;
  assert.deepEqual(g.clip, { class_type: "DualCLIPLoader", inputs: { clip_name1: "clip_l.safetensors", clip_name2: "t5xxl_fp16.safetensors", type: "flux" } });
  assert.deepEqual(g.guia.inputs, { conditioning: ["pos", 0], guidance: 3.5 });
  assert.deepEqual(g.ks.inputs.positive, ["guia", 0]);
  assert.equal(g.ks.inputs.cfg, 1);
  assert.equal(g.neg.class_type, "ConditioningZeroOut");
  const v = validarGrafoAntesDeEnviar(g, esquemaCon({ unet: ["flux1-dev.safetensors"], clip1: ["clip_l.safetensors"], clip2: ["t5xxl_fp16.safetensors"], vae: ["ae.safetensors"] }));
  assert.equal(v.ok, true, v.errores.join(" | "));
});

test("FLUX.1 Schnell: sin FluxGuidance y avisa de que sus pasos no están verificados", () => {
  const r = ok(plantillaImagen(base("flux", "schnell", { pasos: 4, cfg: 1, componentes: comp({ encoders: ["a.safetensors", "b.safetensors"] }) })));
  assert.equal(r.grafo.guia, undefined);
  assert.match(r.avisos.join(" "), /SIN verificar/);
});

test("FLUX.2: Klein base (CFGGuider), Dev (FluxGuidance + BasicGuider) y Klein destilado (BasicGuider, aviso); válidos contra el esquema", () => {
  const nombres = { unet: ["u.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"] };
  const klein = ok(plantillaImagen(base("flux2", "klein-base", { pasos: 20, cfg: 5, negativo: "feo" })));
  assert.equal(klein.grafo.clip.inputs.type, "flux2");
  assert.deepEqual(klein.grafo.guiador, { class_type: "CFGGuider", inputs: { model: ["unet", 0], positive: ["pos", 0], negative: ["neg", 0], cfg: 5 } });
  assert.equal(klein.grafo.sigmas.class_type, "Flux2Scheduler");
  assert.deepEqual(klein.grafo.sigmas.inputs, { steps: 20, width: 1024, height: 1024 });
  assert.equal(klein.grafo.latente.class_type, "EmptyFlux2LatentImage");
  assert.equal(klein.grafo.ks.class_type, "SamplerCustomAdvanced");
  assert.match(klein.avisos.join(" "), /DERIVADA/);
  assert.equal(validarGrafoAntesDeEnviar(klein.grafo, esquemaCon(nombres)).ok, true);
  const dev = ok(plantillaImagen(base("flux2", "dev", { pasos: 20, cfg: 4 })));
  assert.deepEqual(dev.grafo.guia.inputs, { conditioning: ["pos", 0], guidance: 4 });
  assert.equal(dev.grafo.guiador.class_type, "BasicGuider");
  assert.deepEqual(dev.grafo.guiador.inputs.conditioning, ["guia", 0]);
  assert.equal(validarGrafoAntesDeEnviar(dev.grafo, esquemaCon(nombres)).ok, true);
  const dest = ok(plantillaImagen(base("flux2", "klein-destilado", { pasos: 4, cfg: 1 })));
  assert.equal(dest.grafo.guia, undefined);
  assert.match(dest.avisos.join(" "), /SIN verificar/);
  assert.equal(validarGrafoAntesDeEnviar(dest.grafo, esquemaCon(nombres)).ok, true);
});

test("Qwen-Image: CLIPLoader qwen_image, AuraFlow shift 3.1, negativo CLIPTextEncode, euler/simple", () => {
  const r = ok(plantillaImagen(base("qwen-image", "base", { pasos: 20, cfg: 4, ancho: 1328, alto: 1328 })));
  assert.equal(r.grafo.clip.inputs.type, "qwen_image");
  assert.equal(r.grafo.sombra.inputs.shift, 3.1);
  assert.equal(r.grafo.neg.class_type, "CLIPTextEncode");
  assert.deepEqual([r.grafo.ks.inputs.steps, r.grafo.ks.inputs.cfg, r.grafo.ks.inputs.sampler_name], [20, 4, "euler"]);
  assert.equal(validarGrafoAntesDeEnviar(r.grafo, esquemaCon({ unet: ["u.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"] })).ok, true);
});

test("Qwen-Image Edit: imagen + FluxKontextImageScale + CFGNorm + TextEncodeQwenImageEdit(Plus) + VAEEncode; válido contra el esquema", () => {
  const plus = ok(plantillaImagen(base("qwen-image-edit", "base", { modo: "editar", imagen: "entrada.png", editor: "plus", pasos: 20, cfg: 4, negativo: "" })));
  const g = plus.grafo;
  assert.equal(g.pos.class_type, "TextEncodeQwenImageEditPlus");
  assert.deepEqual(g.pos.inputs.image1, ["escala", 0]);
  assert.equal(g.cfgnorm.class_type, "CFGNorm");
  assert.deepEqual(g.cfgnorm.inputs.model, ["sombra", 0]);
  assert.deepEqual(g.ks.inputs.model, ["cfgnorm", 0]);
  assert.deepEqual(g.latente.inputs.pixels, ["escala", 0]);
  const esq = esquemaCon({ unet: ["u.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"] });
  const v = validarGrafoAntesDeEnviar(g, esq);
  assert.equal(v.ok, true, v.errores.join(" | "));
  const clasico = ok(plantillaImagen(base("qwen-image-edit", "base", { modo: "editar", imagen: "entrada.png", editor: "clasico", pasos: 20, cfg: 4 })));
  assert.equal(clasico.grafo.pos.class_type, "TextEncodeQwenImageEdit");
  assert.deepEqual(clasico.grafo.pos.inputs.image, ["escala", 0]);
  assert.equal(validarGrafoAntesDeEnviar(clasico.grafo, esq).ok, true);
});

test("GGUF: UnetLoaderGGUF / CLIPLoaderGGUF (ComfyUI-GGUF); si el paquete no está el validador lo dice; FLUX.2 en GGUF no tiene plantilla", () => {
  const g = ok(plantillaImagen(base("zimage", "turbo", { componentes: comp({ unet: "z.gguf", formatoUnet: "gguf", encoders: ["q3.gguf"], formatoEncoder: "gguf" }) }))).grafo;
  assert.deepEqual(g.unet, { class_type: "UnetLoaderGGUF", inputs: { unet_name: "z.gguf" } });
  assert.deepEqual(g.clip, { class_type: "CLIPLoaderGGUF", inputs: { clip_name: "q3.gguf", type: "lumina2" } });
  const v = validarGrafoAntesDeEnviar(g, esquemaCon({}));
  assert.equal(v.ok, false);
  assert.match(v.errores.join(" "), /UnetLoaderGGUF.*ComfyUI-GGUF/);
  const r = plantillaImagen(base("flux2", "dev", { componentes: comp({ formatoUnet: "gguf" }) }));
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.motivo : "", new RegExp(SIN_PLANTILLA));
});

test("sin plantilla verificada → falla con el motivo exacto (no inventa el grafo)", () => {
  for (const [a, v] of [["sd15", null], ["sdxl", null], ["sd3", null]] as [Arquitectura, string | null][]) {
    const r = plantillaImagen(base(a, v, { ancho: 512, alto: 512 }));
    assert.equal(r.ok, false);
    assert.match(!r.ok ? r.motivo : "", new RegExp(SIN_PLANTILLA));
  }
  const fx = plantillaImagen(base("flux2", "variante-rara"));
  assert.equal(fx.ok, false);
  assert.match(!fx.ok ? fx.motivo : "", new RegExp(SIN_PLANTILLA));
  const edicionFlux2 = plantillaImagen(base("flux2", "klein-base", { modo: "editar", imagen: "a.png" }));
  assert.equal(edicionFlux2.ok, false);
  assert.match(!edicionFlux2.ok ? edicionFlux2.motivo : "", /edición por instrucción/);
  const dos = plantillaImagen(base("flux", "dev", { componentes: comp({ encoders: ["solo-uno.safetensors"] }) }));
  assert.equal(dos.ok, false);
  const dim = plantillaImagen(base("zimage", "turbo", { ancho: 1000, alto: 1000 }));
  assert.equal(dim.ok, false);
  assert.match(!dim.ok ? dim.motivo : "", /múltiplo de 16/);
});

test("las LoRA se encadenan con LoraLoaderModelOnly y alimentan al KSampler", () => {
  const g = ok(plantillaImagen(base("zimage", "turbo", { loras: [{ nombre: "estilo.safetensors", peso: 0.8 }, { nombre: "otro.safetensors", peso: 0.5 }] }))).grafo;
  assert.deepEqual(g.lora1.inputs, { model: ["unet", 0], lora_name: "estilo.safetensors", strength_model: 0.8 });
  assert.deepEqual(g.lora2.inputs.model, ["lora1", 0]);
  assert.deepEqual(g.sombra.inputs.model, ["lora2", 0]);
  const v = validarGrafoAntesDeEnviar(g, esquemaCon({ unet: ["u.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"], lora: ["estilo.safetensors", "otro.safetensors"] }));
  assert.equal(v.ok, true, v.errores.join(" | "));
});

test("un modelo que no está en la lista de ComfyUI, un tipo de CLIP inexistente o un paso fuera de rango se detectan antes de enviar", () => {
  const g = ok(plantillaImagen(base("zimage", "turbo"))).grafo;
  const esq = esquemaCon({ unet: ["otro.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"] });
  const v = validarGrafoAntesDeEnviar(g, esq);
  assert.equal(v.ok, false);
  assert.match(v.errores.join(" "), /u\.safetensors.*unet_name|unet_name.*u\.safetensors|"u\.safetensors"/);
  const malo = structuredClone(g); malo.clip.inputs.type = "tipo_que_no_existe";
  assert.match(validarGrafoAntesDeEnviar(malo, esquemaCon({ unet: ["u.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"] })).errores.join(" "), /tipo_que_no_existe/);
  const pasos = structuredClone(g); pasos.ks.inputs.steps = 0;
  assert.match(validarGrafoAntesDeEnviar(pasos, esquemaCon({ unet: ["u.safetensors"], clip: ["te.safetensors"], vae: ["v.safetensors"] })).errores.join(" "), /steps.*mínimo/);
});

// ------------------------------------------------------------------------------------------------ regresión sd15/sdxl
test("REGRESIÓN: el grafo de checkpoint sd15/sdxl (texto e inpaint) es idéntico al de siempre y sigue siendo válido", () => {
  const texto = construirGrafoImagen({ modo: "texto", checkpoint: "sdxl-base.safetensors", loras: [{ nombre: "estilo.safetensors", peso: 0.7 }], prompt: "p", negativo: "n", semilla: 3, pasos: 25, cfg: 7, denoise: 1, ancho: 1024, alto: 1024, prefijo: "x" });
  assert.deepEqual(texto, {
    ckpt: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "sdxl-base.safetensors" } },
    lora1: { class_type: "LoraLoader", inputs: { model: ["ckpt", 0], clip: ["ckpt", 1], lora_name: "estilo.safetensors", strength_model: 0.7, strength_clip: 0.7 } },
    pos: { class_type: "CLIPTextEncode", inputs: { text: "p", clip: ["lora1", 1] } },
    neg: { class_type: "CLIPTextEncode", inputs: { text: "n", clip: ["lora1", 1] } },
    latente: { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } },
    ks: { class_type: "KSampler", inputs: { model: ["lora1", 0], seed: 3, steps: 25, cfg: 7, sampler_name: "euler", scheduler: "normal", positive: ["pos", 0], negative: ["neg", 0], latent_image: ["latente", 0], denoise: 1 } },
    dec: { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: ["ckpt", 2] } },
    salida: { class_type: "SaveImage", inputs: { images: ["dec", 0], filename_prefix: "x" } },
  });
  const v = validarGrafoAntesDeEnviar(texto, esquemaCon({ ckpt: ["sdxl-base.safetensors"], lora: ["estilo.safetensors"] }));
  assert.equal(v.ok, true, v.errores.join(" | "));
  const inp = construirGrafoImagen({ modo: "inpaint", checkpoint: "c.safetensors", loras: [], prompt: "p", negativo: "", semilla: 1, pasos: 20, cfg: 7, denoise: 0.8, ancho: 512, alto: 512, imagen: "entrada.png", mascara: "mascara.png", prefijo: "y" });
  assert.equal(inp.latente.class_type, "VAEEncodeForInpaint");
  assert.deepEqual(inp.latente.inputs, { pixels: ["img", 0], vae: ["ckpt", 2], mask: ["msk", 0], grow_mask_by: 6 });
  assert.equal(validarGrafoAntesDeEnviar(inp, esquemaCon({ ckpt: ["c.safetensors"], imagen: ["otra.png"] })).ok, true, "las imágenes que se suben antes de ejecutar no figuran aún en LoadImage");
});

test("construirGrafoImagen con una arquitectura nueva sin plantilla lanza el motivo; inpaint y referencias no se inventan para ellas", () => {
  const p = { modo: "texto" as const, checkpoint: "x", loras: [], prompt: "p", negativo: "", semilla: 1, pasos: 8, cfg: 1, denoise: 1, ancho: 1024, alto: 1024, prefijo: "z" };
  assert.throws(() => construirGrafoImagen({ ...p, arquitectura: "sd15", componentes: comp(), ancho: 512, alto: 512 }), new RegExp(SIN_PLANTILLA));
  assert.throws(() => construirGrafoImagen({ ...p, modo: "inpaint", imagen: "a.png", mascara: "m.png", arquitectura: "zimage", variante: "turbo", componentes: comp() }), /inpaint con máscara/);
  assert.throws(() => construirGrafoImagen({ ...p, modo: "editar" }), new RegExp(SIN_PLANTILLA));
  const g = construirGrafoImagen({ ...p, arquitectura: "zimage", variante: "turbo", componentes: comp() });
  assert.equal(g.unet.class_type, "UNETLoader");
});

// ------------------------------------------------------------------------------------------------ componentes y LoRA
const LIC = { name: "x", url: "https://e.org", kind: "open", personalUse: true, commercialUse: "yes", commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" };
function rec(o: Partial<Resource> & { id: string; name: string; kind: Resource["kind"] }): Resource {
  return { architecture: null, baseModel: null, format: "safetensors", version: "1", source: { origin: "local", url: null, retrievedAt: null }, license: LIC as never, sizeBytes: 1, sha256: null, dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 8000, measuredMB: null }, tests: [], physicalPath: `/modelos/${o.name}.safetensors`, references: [], inventory: "instalado", usage: "activado-automatico", ...o } as Resource;
}
const ZI = rec({ id: "zi", name: "z_image_turbo_bf16", kind: "diffusion-image", architecture: "z-image" });
const TE_QWEN3_4B = rec({ id: "te1", name: "qwen_3_4b", kind: "text-encoder", architecture: "qwen3" });
const VAE_AE = rec({ id: "v1", name: "ae", kind: "vae", architecture: "flux" });

test("componentes: Z-Image encuentra Qwen3-4B y el VAE de 16 canales en la biblioteca", () => {
  const r = resolverComponentes([ZI, TE_QWEN3_4B, VAE_AE], ZI, "zimage", "turbo");
  assert.equal(r.ok, true, r.ok ? "" : r.motivos.join(" "));
  if (r.ok) {
    assert.deepEqual(r.componentes, { unet: "z_image_turbo_bf16.safetensors", formatoUnet: "safetensors", encoders: ["qwen_3_4b.safetensors"], formatoEncoder: "safetensors", vae: "ae.safetensors" });
    assert.deepEqual(r.usados.map((u) => u.rol), ["text-encoder Qwen3-4B", "vae"]);
  }
});

test("componentes: si falta el text encoder la tarea queda BLOQUEADA con «falta el text encoder X» y no se sustituye por otro", () => {
  const otro = rec({ id: "te2", name: "t5xxl_fp16", kind: "text-encoder", architecture: "t5xxl" });
  const r = resolverComponentes([ZI, otro, VAE_AE], ZI, "zimage", "turbo");
  assert.equal(r.ok, false);
  assert.match(!r.ok ? r.motivos.join(" ") : "", /falta el text encoder Qwen3-4B/);
  assert.match(!r.ok ? r.motivos.join(" ") : "", /no se sustituye por otro/);
  const sinVae = resolverComponentes([ZI, TE_QWEN3_4B], ZI, "zimage", "turbo");
  assert.match(!sinVae.ok ? sinVae.motivos.join(" ") : "", /falta el VAE/);
  const desinstalado = resolverComponentes([ZI, { ...TE_QWEN3_4B, inventory: "faltante" }, VAE_AE], ZI, "zimage", "turbo");
  assert.equal(desinstalado.ok, false);
});

test("componentes: cada arquitectura exige SU codificador (Klein 4B→Qwen3-4B, Klein 9B→Qwen3-8B, Dev→Mistral3, FLUX.1→CLIP-L+T5, Qwen→Qwen2.5-VL 7B)", () => {
  assert.deepEqual((requisitosComponentes("flux2", "klein-base", "flux-2-klein-base-4b-fp8") as { encoders: string[] }).encoders, ["qwen3-4b"]);
  assert.deepEqual((requisitosComponentes("flux2", "klein-destilado", "flux-2-klein-9b") as { encoders: string[] }).encoders, ["qwen3-8b"]);
  assert.deepEqual((requisitosComponentes("flux2", "dev", "flux2_dev_fp8mixed") as { encoders: string[] }).encoders, ["mistral3-24b"]);
  assert.match((requisitosComponentes("flux2", "klein-base", "flux-2-klein") as { error: string }).error, /4B.*9B/);
  assert.deepEqual((requisitosComponentes("flux", "dev", "flux1-dev") as { encoders: string[] }).encoders, ["clip-l", "t5xxl"]);
  assert.deepEqual((requisitosComponentes("qwen-image-edit", "base", "qwen_image_edit_2511") as { encoders: string[] }).encoders, ["qwen2.5-vl-7b"]);
  const klein = rec({ id: "k", name: "flux-2-klein-base-4b-fp8", kind: "diffusion-image", architecture: "flux2" });
  const vae2 = rec({ id: "v2", name: "flux2-vae", kind: "vae", architecture: "flux2" });
  const qwen8 = rec({ id: "q8", name: "qwen_3_8b", kind: "text-encoder" });
  const qwen4 = rec({ id: "q4", name: "qwen_3_4b", kind: "text-encoder" });
  const ko = resolverComponentes([klein, vae2, qwen8], klein, "flux2", "klein-base");
  assert.equal(ko.ok, false, "un Qwen3-8B no sirve para Klein 4B");
  assert.match(!ko.ok ? ko.motivos.join(" ") : "", /falta el text encoder Qwen3-4B/);
  const bien = resolverComponentes([klein, vae2, qwen8, qwen4], klein, "flux2", "klein-base");
  assert.equal(bien.ok, true);
  const f1 = rec({ id: "f", name: "flux1-dev", kind: "diffusion-image", architecture: "flux" });
  const clipL = rec({ id: "cl", name: "clip_l", kind: "text-encoder", architecture: "clip-l" });
  const t5 = rec({ id: "t5", name: "t5xxl_fp16", kind: "text-encoder", architecture: "t5xxl" });
  const f1ok = resolverComponentes([f1, clipL, t5, VAE_AE], f1, "flux", "dev");
  assert.equal(f1ok.ok && f1ok.componentes.encoders.join(","), "clip_l.safetensors,t5xxl_fp16.safetensors");
  const f1sinT5 = resolverComponentes([f1, clipL, VAE_AE], f1, "flux", "dev");
  assert.match(!f1sinT5.ok ? f1sinT5.motivos.join(" ") : "", /falta el text encoder T5-XXL/);
  const qi = rec({ id: "qi", name: "qwen_image_fp8_e4m3fn", kind: "diffusion-image", architecture: "qwen_image" });
  const vq = rec({ id: "vq", name: "qwen_image_vae", kind: "vae" });
  const vl = rec({ id: "vl", name: "qwen_2.5_vl_7b_fp8_scaled", kind: "text-encoder", architecture: "qwen2.5-vl" });
  assert.equal(resolverComponentes([qi, vq, vl], qi, "qwen-image", "base").ok, true);
  const vlPeque = rec({ id: "vl3", name: "qwen2.5-vl-3b", kind: "text-encoder", architecture: "qwen2.5-vl" });
  assert.equal(resolverComponentes([qi, vq, vlPeque], qi, "qwen-image", "base").ok, false, "el VL de 3B es de OmniGen2, no de Qwen-Image");
});

test("LoRA: la de otra arquitectura se rechaza (y se conserva), la misma pasa, la desconocida pasa con aviso", () => {
  const loraZ = rec({ id: "lz", name: "personaje-z", kind: "lora", architecture: "z-image" });
  const loraSdxl = rec({ id: "ls", name: "estilo-sdxl", kind: "lora", architecture: "sdxl" });
  const loraNada = rec({ id: "ln", name: "sin-dato", kind: "lora", architecture: null });
  assert.equal(compatibilidadLoraImagen(loraZ, "zimage").estado, "compatible");
  const mala = compatibilidadLoraImagen(loraSdxl, "zimage");
  assert.equal(mala.estado, "incompatible");
  assert.match(mala.motivo, /no se mezclan arquitecturas/);
  assert.equal(compatibilidadLoraImagen(loraNada, "zimage").estado, "desconocida");
  const loraQwen = rec({ id: "lq", name: "estilo-qwen", kind: "lora", architecture: "qwen-image" });
  const loraEdit = rec({ id: "le", name: "qwen-image-edit-2511-lightning", kind: "lora", architecture: "qwen-image" });
  assert.equal(compatibilidadLoraImagen(loraQwen, "qwen-image-edit").estado, "incompatible", "un LoRA de Qwen-Image base no se mezcla con la variante Edit");
  assert.equal(compatibilidadLoraImagen(loraEdit, "qwen-image-edit").estado, "compatible", "el nombre «edit» lo asigna a Edit");
  assert.equal(compatibilidadLoraImagen(loraEdit, "qwen-image").estado, "incompatible");
});

// ------------------------------------------------------------------------------------------------ ejecutor de extremo a extremo (cliente ComfyUI falso)
const trabajo = (parametros: unknown): TrabajoFila => ({ id: "t1", ownerId: "u1", tipo: "crear-imagen", titulo: "t", parametros, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });
async function entorno(recursos: Resource[], esquema: Record<string, unknown> | undefined) {
  const datos = await mkdtemp(join(tmpdir(), "nx-arq-"));
  await mkdir(join(datos, "tablas"), { recursive: true });
  await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify(recursos));
  olvidarAlmacenesAbiertos(datos);
  const motor = { estado: async () => ({ comfy: { ok: true, version: null, dispositivos: [{ nombre: "x", vramTotalMB: 24000, vramLibreMB: 20000 }], nodos: 1 }, llm: { ok: false, motivo: "" }, ffmpeg: { ok: true, version: "t" }, gpu: { ok: false, motivo: "" } }), esquema: () => esquema };
  const c: ContextoEjecutores = { datos, ajustes: async () => ({ comfyUrl: "http://127.0.0.1:1" }) as never, motor: () => motor as never, rutaSubida: async () => { throw new Error("sin subidas"); } };
  const enviados: Record<string, any>[] = [];
  const cliente = () => ({ async ejecutar(grafo: Record<string, unknown>) { enviados.push(grafo as never); return [{ nombre: "x.png", mime: "image/png", datos: new Uint8Array([1, 2, 3]) }]; } });
  const dir = join(datos, "salida"); await mkdir(dir);
  return { ej: ejecutoresImagen(c, { cliente })["crear-imagen"], enviados, dir };
}
const par = (o: Record<string, unknown>) => ({ prompt: "un gato", negativo: "", estilo: "Auto", calidad: "Normal", aspecto: "1:1", ancho: null, alto: null, semillas: [5], pasos: 25, cfg: 7, modeloId: "zi", loras: [], referencias: [], ...o });
const ctxEj = (dir: string) => ({ senal: new AbortController().signal, dir, progreso: () => {} });
const ESQ_ZI = () => esquemaCon({ unet: ["z_image_turbo_bf16.safetensors"], clip: ["qwen_3_4b.safetensors"], vae: ["ae.safetensors"], lora: ["personaje-z.safetensors"] });

test("SIMULADO(ComfyUI): crear-imagen con Z-Image Turbo elige encoder y VAE solo, usa 8 pasos/cfg 1 por la calidad y envía un grafo válido", async () => {
  const { ej, enviados, dir } = await entorno([ZI, TE_QWEN3_4B, VAE_AE], ESQ_ZI());
  const sal = await ej.ejecutar(trabajo(ej.validar(par({}))), ctxEj(dir));
  assert.deepEqual(sal.map((s) => s.nombre), ["variante-01.png"]);
  const g = enviados[0];
  assert.equal(g.unet.inputs.unet_name, "z_image_turbo_bf16.safetensors");
  assert.equal(g.clip.inputs.type, "lumina2");
  assert.deepEqual([g.ks.inputs.steps, g.ks.inputs.cfg], [8, 1]);
  assert.ok(g.latente.inputs.width === g.latente.inputs.height && g.latente.inputs.width % 16 === 0 && g.latente.inputs.width >= 960);
  assert.equal(g.neg.class_type, "ConditioningZeroOut");
});

test("SIMULADO(ComfyUI): con un LoRA de la misma arquitectura se aplica; con uno de SDXL el trabajo se rechaza y no se envía nada", async () => {
  const loraZ = rec({ id: "lz", name: "personaje-z", kind: "lora", architecture: "z-image" });
  const loraSdxl = rec({ id: "ls", name: "estilo-sdxl", kind: "lora", architecture: "sdxl" });
  const { ej, enviados, dir } = await entorno([ZI, TE_QWEN3_4B, VAE_AE, loraZ, loraSdxl], ESQ_ZI());
  await ej.ejecutar(trabajo(ej.validar(par({ loras: [{ id: "lz", peso: 0.7 }] }))), ctxEj(dir));
  assert.equal(enviados[0].lora1.inputs.lora_name, "personaje-z.safetensors");
  assert.equal(enviados[0].lora1.class_type, "LoraLoaderModelOnly");
  await assert.rejects(ej.ejecutar(trabajo(ej.validar(par({ loras: [{ id: "ls", peso: 0.7 }] }))), ctxEj(dir)), /LoRA incompatible.*no se mezclan arquitecturas/);
  assert.equal(enviados.length, 1, "el LoRA incompatible no llegó a enviar nada");
});

test("SIMULADO(ComfyUI): sin text encoder compatible la tarea queda bloqueada con el motivo, sin enviar nada", async () => {
  const { ej, enviados, dir } = await entorno([ZI, VAE_AE], ESQ_ZI());
  await assert.rejects(ej.ejecutar(trabajo(ej.validar(par({}))), ctxEj(dir)), /Tarea bloqueada: falta el text encoder Qwen3-4B/);
  assert.equal(enviados.length, 0);
});

test("SIMULADO(ComfyUI): si el /object_info real no lista el modelo, no se envía (validación previa) y se explica", async () => {
  const esq = esquemaCon({ unet: ["otro.safetensors"], clip: ["qwen_3_4b.safetensors"], vae: ["ae.safetensors"] });
  const { ej, enviados, dir } = await entorno([ZI, TE_QWEN3_4B, VAE_AE], esq);
  await assert.rejects(ej.ejecutar(trabajo(ej.validar(par({}))), ctxEj(dir)), /no es válido para tu ComfyUI y no se envía.*z_image_turbo_bf16\.safetensors/);
  assert.equal(enviados.length, 0);
});

test("SIMULADO(ComfyUI): Klein destilado deja constancia de los avisos «sin verificar» en avisos-modelo.txt; un checkpoint «todo en uno» de Z-Image se rechaza", async () => {
  const klein = rec({ id: "zi", name: "flux-2-klein-4b", kind: "diffusion-image", architecture: "flux2" });
  const vae2 = rec({ id: "v2", name: "flux2-vae", kind: "vae", architecture: "flux2" });
  const esq = esquemaCon({ unet: ["flux-2-klein-4b.safetensors"], clip: ["qwen_3_4b.safetensors"], vae: ["flux2-vae.safetensors"] });
  const { ej, enviados, dir } = await entorno([klein, TE_QWEN3_4B, vae2], esq);
  const sal = await ej.ejecutar(trabajo(ej.validar(par({}))), ctxEj(dir));
  assert.deepEqual(sal.map((s) => s.nombre), ["variante-01.png", "avisos-modelo.txt"]);
  assert.match(await readFile(join(dir, "avisos-modelo.txt"), "utf8"), /SIN verificar/);
  assert.deepEqual([enviados[0].sigmas.inputs.steps, enviados[0].guiador.class_type], [4, "BasicGuider"]);
  const ck = rec({ id: "zi", name: "z-todo-en-uno", kind: "checkpoint", architecture: "z-image" });
  const otro = await entorno([ck, TE_QWEN3_4B, VAE_AE], ESQ_ZI());
  await assert.rejects(otro.ej.ejecutar(trabajo(otro.ej.validar(par({}))), ctxEj(otro.dir)), /arquitectura sin plantilla verificada.*todo en uno/);
});

test("REGRESIÓN SIMULADA: un checkpoint SDXL sigue generando el grafo de siempre (CheckpointLoaderSimple + KSampler) con pasos/cfg del usuario", async () => {
  const sdxl = rec({ id: "zi", name: "sdxl-base", kind: "checkpoint", architecture: "sdxl" });
  const { ej, enviados, dir } = await entorno([sdxl], esquemaCon({ ckpt: ["sdxl-base.safetensors"] }));
  await ej.ejecutar(trabajo(ej.validar(par({ pasos: 30, cfg: 6 }))), ctxEj(dir));
  const g = enviados[0];
  assert.equal(g.ckpt.class_type, "CheckpointLoaderSimple");
  assert.deepEqual([g.ks.inputs.steps, g.ks.inputs.cfg, g.ks.inputs.scheduler], [30, 6, "normal"]);
  assert.equal(g.unet, undefined);
  assert.match(g.neg.inputs.text, /baja calidad/, "el negativo por defecto de SDXL sigue aplicándose");
});
