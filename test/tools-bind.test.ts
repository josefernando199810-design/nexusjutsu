// bindGraph por herramienta contra las plantillas reales de workflows/tools (las aceptadas por ComfyUI v0.41.2).
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import type { ModelEntry, ToolId } from "../lib/contracts.ts";
import { MAX_PEOPLE } from "../lib/tools/aux-graphs.ts";
import { BINDINGS, bindingFor, type BindInput } from "../lib/tools/bindings.ts";
import { assertLinks, isLink, PREVIEW_CLASSES, type ApiGraph } from "../lib/tools/graph.ts";
import { auxSamples, sampleCases, sampleInput, SAMPLE_FILES } from "../lib/tools/samples.ts";
import { scailSegments, sizeFor, wanFrames } from "../lib/tools/sizes.ts";

const catalog: ModelEntry[] = JSON.parse(readFileSync(join("lib", "models", "catalog.json"), "utf8"));
const model = (id: string) => catalog.find((item) => item.id === id)!;
const template = (name: string): ApiGraph => JSON.parse(readFileSync(join("workflows", "tools", `${name}.api.json`), "utf8"));
const bind = (tool: ToolId, modelId: string, overrides: Partial<BindInput> = {}) => {
  const binding = bindingFor(tool, modelId)!;
  return binding.bind(template(binding.template(tool)), sampleInput(tool, model(modelId), overrides));
};
const values = (graph: ApiGraph, classType: string, input: string) => Object.values(graph).filter((n) => n.class_type === classType).map((n) => n.inputs[input]);
const LOADER_INPUTS: Record<string, string> = { UNETLoader: "unet_name", CLIPLoader: "clip_name", VAELoader: "vae_name", CLIPVisionLoader: "clip_name", LoraLoaderModelOnly: "lora_name", CheckpointLoaderSimple: "ckpt_name", UpscaleModelLoader: "model_name", FrameInterpolationModelLoader: "model_name", LoadBackgroundRemovalModel: "bg_removal_name" };

test("cada caso enlazado: enlaces válidos, guardado con prefijo propio, sin previsualizaciones y modelos del catálogo", () => {
  const cases = sampleCases(catalog);
  assert.ok(cases.length >= 20, `casos: ${cases.length}`);
  for (const { name, tool, model: entry, input } of cases) {
    const binding = bindingFor(tool, entry.id)!;
    const original = template(binding.template(tool));
    const before = JSON.stringify(original);
    const bound = binding.bind(original, input);
    assert.equal(JSON.stringify(original), before, `${name}: la plantilla original no se modifica`);
    assertLinks(bound.graph);
    assert.ok(bound.saveIds.length >= 1, name);
    for (const id of bound.saveIds) assert.equal(bound.graph[id].inputs.filename_prefix, `nexusjutsu/${input.generationId}/resultado`, name);
    const saves = Object.values(bound.graph).filter((n) => /^Save/.test(n.class_type));
    assert.equal(saves.length, bound.saveIds.length, `${name}: un solo guardado por resultado`);
    for (const n of Object.values(bound.graph)) {
      if (PREVIEW_CLASSES.has(n.class_type)) {
        const used = Object.values(bound.graph).some((other) => Object.values(other.inputs).some((v) => isLink(v) && bound.graph[v[0]] === n));
        assert.ok(used, `${name}: previsualización ${n.class_type} sobrante`);
      }
    }
    const files = new Set(entry.files.map((f) => f.filename));
    for (const n of Object.values(bound.graph)) {
      const key = LOADER_INPUTS[n.class_type];
      if (key) assert.ok(files.has(String(n.inputs[key])), `${name}: ${n.class_type} usa ${n.inputs[key]}, que no está en el catálogo de ${entry.id}`);
    }
    for (const n of Object.values(bound.graph)) {
      if (n.class_type === "LoadImage" || n.class_type === "LoadImageMask") assert.ok(String(n.inputs.image).startsWith("nexusjutsu/"), `${name}: ${n.inputs.image}`);
      if (n.class_type === "LoadVideo") assert.equal(n.inputs.file, SAMPLE_FILES.video, name);
      if (n.class_type === "LoadAudio") assert.equal(n.inputs.audio, SAMPLE_FILES.audio, name);
    }
    for (const seed of [...values(bound.graph, "KSampler", "seed"), ...values(bound.graph, "RandomNoise", "noise_seed"), ...values(bound.graph, "SamplerCustom", "noise_seed")]) assert.equal(seed, 1234, name);
  }
});

test("solo hay enlace para modelos del catálogo con plantilla convertida", () => {
  for (const [id, binding] of Object.entries(BINDINGS)) {
    const entry = model(id);
    assert.ok(entry, id);
    for (const tool of binding.tools) {
      assert.ok(entry.tasks.includes(tool), `${id} no declara ${tool}`);
      assert.doesNotThrow(() => template(binding.template(tool)), `${id}/${tool}`);
    }
  }
});

test("texto a imagen: prompt, tamaño múltiplo de 16 según formato y calidad, lote", () => {
  const z = bind("text-to-image", "z-image-turbo-int8", { format: "9:16", quality: "high", batch: 3 });
  assert.equal(z.graph["57:27"].inputs.text, "a woman in a red coat walking in the rain");
  const { width, height } = z.graph["57:13"].inputs as { width: number; height: number };
  assert.ok(width % 16 === 0 && height % 16 === 0 && height > width, `${width}x${height}`);
  assert.deepEqual({ width, height }, sizeFor(9 / 16, 1.6, 16));
  assert.equal(z.graph["57:13"].inputs.batch_size, 3);
  assert.match(z.notes.join(" "), /negativ/);

  const f = bind("text-to-image", "flux-2-klein-4b", { format: "1:1", quality: "draft" });
  assert.equal(f.graph["76"].inputs.value, "a woman in a red coat walking in the rain");
  assert.equal(f.graph["75:68"].inputs.value, f.graph["75:69"].inputs.value);
  assert.equal(f.graph["75:70"].inputs.unet_name, "flux-2-klein-4b.safetensors");
  assert.equal(f.graph["75:62"].inputs.steps, 4);
});

test("edición FLUX.2: imagen, referencias de ropa encadenadas y formato", () => {
  const outfit = bind("image-outfit", "flux-2-klein-4b-fp8", { files: { image: ["nexusjutsu/a.png"], outfit: ["nexusjutsu/b.png", "nexusjutsu/c.png"] } });
  assert.equal(outfit.graph["76"].inputs.image, "nexusjutsu/a.png");
  assert.equal(outfit.graph["81"].inputs.image, "nexusjutsu/b.png");
  assert.equal(outfit.graph["nx_ref_1"].inputs.image, "nexusjutsu/c.png");
  assert.deepEqual(outfit.graph["75:63"].inputs.positive, ["nx_ref_pos_1", 0]);
  const edit = bind("image-edit", "flux-2-klein-4b-fp8", { format: "original" });
  assert.equal(edit.graph["81"], undefined, "la segunda carga de la plantilla sobra sin referencia");
  assert.ok(Array.isArray(edit.graph["75:66"].inputs.width), "con formato original el tamaño sale de la imagen");
  const wide = bind("image-to-image", "flux-2-klein-4b-fp8", { format: "16:9" });
  assert.equal(typeof wide.graph["75:66"].inputs.width, "number");
});

test("Qwen-Image-Edit: instrucción por herramienta, segunda imagen y LoRA según calidad", () => {
  const swap = bind("image-person-swap", "qwen-image-edit-2511-int8", { files: { image: ["nexusjutsu/escena.png"], person: ["nexusjutsu/persona.png"] }, prompt: "la de la izquierda", quality: "high" });
  assert.equal(swap.graph["41"].inputs.image, "nexusjutsu/escena.png");
  assert.deepEqual(swap.graph["170:151"].inputs.image2, ["nx_ref_0", 0]);
  assert.deepEqual(swap.graph["170:149"].inputs.image2, ["nx_ref_0", 0]);
  assert.match(String(swap.graph["170:151"].inputs.prompt), /^Replace the person in image 1.*la de la izquierda$/);
  assert.equal(swap.graph["170:168"].inputs.value, false);
  assert.equal(bind("image-edit", "qwen-image-edit-2511-int8").graph["170:168"].inputs.value, true);
  assert.equal(swap.graph["195"].inputs.filename_prefix, "nexusjutsu/00000000-0000-4000-8000-000000000000/resultado");
});

test("BiRefNet guarda el PNG con transparencia en vez de previsualizarlo", () => {
  const bound = bind("image-background", "birefnet");
  assert.equal(bound.graph["nx_save"].class_type, "SaveImage");
  assert.deepEqual(bound.graph["nx_save"].inputs.images, ["19:16", 0]);
  assert.equal(bound.graph["18"], undefined);
  assert.equal(bound.graph["20"], undefined);
});

test("ampliación: Real-ESRGAN imagen ×2 y vídeo; SeedVR2 con recorte y multiplicador", () => {
  const image = bind("image-upscale", "real-esrgan-x4plus", { options: { upscaleFactor: 2 } });
  assert.equal(image.output, "image");
  assert.deepEqual(image.graph["nx_save"].inputs.images, ["nx_half", 0]);
  assert.equal(image.graph["9"], undefined);
  const video = bind("video-upscale", "real-esrgan-x4plus", { options: { keepAudio: false } });
  assert.equal(video.graph["11"].inputs.audio, undefined);
  assert.deepEqual(video.graph["10"].inputs.video, ["nx_slice", 0]);
  assert.equal(video.graph["nx_slice"].inputs.duration, 5);
  const seed = bind("video-upscale", "seedvr2-3b-int8", { durationSeconds: 3 });
  assert.equal(seed.graph["66:81"].inputs.switch, true);
  assert.equal(seed.graph["66:79"].inputs.duration, 3);
  assert.equal(seed.graph["66:57"].inputs["resize_type.multiplier"], 2);
  assert.equal(bind("image-upscale", "seedvr2-3b-int8").graph["66:57"].inputs["resize_type.multiplier"], 4);
});

test("interpolación: modelo RIFE, multiplicador y cámara lenta", () => {
  const bound = bind("video-interpolate", "rife-4.26", { options: { multiplier: 3, slowMotion: true } });
  assert.equal(bound.graph["16:1"].inputs.model_name, "rife_v4.26.safetensors");
  assert.equal(bound.graph["16:9"].inputs.value, 3);
  assert.equal(bound.graph["16:13"].inputs.value, false);
  assert.equal(bind("video-interpolate", "film-net").graph["16:1"].inputs.model_name, "film_net_fp16.safetensors");
});

test("Wan 2.2 5B: fotogramas en rejilla 4n+1 a 24 fps, tamaño múltiplo de 32 e imagen inicial", () => {
  const t2v = bind("text-to-video", "wan-2.2-ti2v-5b", { durationSeconds: 3 });
  assert.equal(t2v.graph["55"].inputs.length, wanFrames(3, 24));
  assert.equal((Number(t2v.graph["55"].inputs.length) - 1) % 4, 0);
  assert.equal(Number(t2v.graph["55"].inputs.width) % 32, 0);
  assert.equal(t2v.graph["55"].inputs.start_image, undefined);
  const i2v = bind("image-to-video", "wan-2.2-ti2v-5b", { format: "original", imageSize: { width: 720, height: 1280 } });
  assert.deepEqual(i2v.graph["55"].inputs.start_image, ["nx_start", 0]);
  assert.ok(Number(i2v.graph["55"].inputs.height) > Number(i2v.graph["55"].inputs.width), "conserva la proporción vertical de la imagen");
});

test("Wan 2.2 14B I2V: duración en segundos (la plantilla calcula 4n+1), LoRA rápida salvo en alta", () => {
  const bound = bind("image-to-video", "wan-2.2-i2v-14b-fp8", { durationSeconds: 8, quality: "high" });
  assert.equal(bound.graph["129:161"].inputs.value, 8);
  assert.equal(bound.graph["129:162"].inputs.value, 16);
  assert.equal(bound.plan.frames, 129);
  assert.equal((bound.plan.frames! - 1) % 4, 0);
  assert.equal(bound.graph["129:131"].inputs.value, false);
});

test("SCAIL-2: un tramo, sustitución, texto SAM y la expresión del desplazamiento corregida", () => {
  const bound = bind("character-swap", "scail-2-int8", { durationSeconds: 2, media: { frames: 60, fps: 30, seconds: 2, width: 1280, height: 720 } });
  assert.equal(bound.graph["262:259"], undefined, "un vídeo corto no necesita el tramo de extensión");
  assert.ok(bound.graph["202"], "se guarda el primer tramo");
  assert.equal(bound.graph["271"], undefined);
  assert.equal(bound.graph["213:203"].inputs.value, true);
  assert.equal(bound.graph["213:191"].inputs.text, "person");
  assert.equal(bound.graph["213:196"].inputs.max_objects, 1);
  assert.deepEqual(bound.graph["213:184"].inputs["values.b"], ["nx_chunk", 0]);
  assert.deepEqual(bound.graph["213:184"].inputs["values.c"], ["nx_overlap", 0]);
  assert.equal(bound.graph["nx_chunk"].inputs.value, 81);
  assert.equal(Number(bound.graph["213:178"].inputs.value) % 32, 0);
  assert.equal(bound.graph["201"].inputs.audio !== undefined, true, "conserva el audio por defecto");
});

test("SCAIL-2: varios tramos clonados, persona elegida por máscara y modo animación", () => {
  const masks = ["nexusjutsu/m0.png", "nexusjutsu/m76.png", "nexusjutsu/m152.png", "nexusjutsu/m228.png"];
  const bound = bind("multi-character-swap", "scail-2-int8", {
    durationSeconds: 8, media: { frames: 240, fps: 30, seconds: 8, width: 1280, height: 720 },
    options: { personMasks: masks, fixedSize: { width: 896, height: 512 }, replaceMode: true },
  });
  const segments = scailSegments(240);
  assert.equal(segments, 4);
  assert.equal(bound.graph["nxseg3:240"].inputs.value, 3);
  assert.equal(bound.graph["nxseg4:240"].inputs.value, 4);
  assert.deepEqual(bound.graph["nxseg4:259"].inputs.previous_frames, ["nxseg3:250", 0]);
  assert.deepEqual(bound.graph["269"].inputs["images.image3"], ["nxseg4:252", 0]);
  for (const [segment, group, driving] of [[1, "213", "196"], [2, "262", "244"], [3, "nxseg3", "244"], [4, "nxseg4", "244"]] as const) {
    assert.deepEqual(bound.graph[`${group}:${driving}`].inputs.initial_mask, [`nx_mask_${segment}`, 0]);
    assert.equal(bound.graph[`${group}:${driving}`].inputs.conditioning, undefined);
    assert.equal(bound.graph[`nx_mask_${segment}`].inputs.image, masks[segment - 1]);
  }
  assert.equal(bound.graph["nxseg3:223"], undefined, "los cargadores se comparten con el tramo 2");
  assert.equal(bound.graph["213:178"].inputs.value, 896);
  assert.equal(bound.graph["202"], undefined);
  const animation = bind("motion-transfer", "scail-2-int8", { options: { keepAudio: false } });
  assert.equal(animation.graph["213:203"].inputs.value, false);
  assert.equal(animation.graph["270"]?.inputs.audio ?? animation.graph["201"]?.inputs.audio, undefined);
});

test("Wan-Animate-2: sin la comparación, tamaño de la guía, textos y recorte", () => {
  const bound = bind("motion-transfer", "wan-animate-2-int8", { format: "9:16" });
  assert.equal(bound.graph["292"], undefined);
  assert.equal(Object.keys(bound.graph).some((id) => id.startsWith("291:")), false);
  assert.ok(Number(bound.graph["672:600"].inputs["resize_type.height"]) > Number(bound.graph["672:600"].inputs["resize_type.width"]));
  assert.equal(bound.graph["672:585"].inputs.text, "a woman in a red coat walking in the rain");
  assert.equal(bound.graph["nx_slice"].inputs.duration, 5);
});

test("Wan-Dancer: audio, estilo, amplitud y duración en tramos de 5 s", () => {
  const bound = bind("music-to-dance", "wan-dancer-14b-fp8", { durationSeconds: 12, options: { danceStyle: 1, amplitude: 3 } });
  assert.equal(bound.graph["548"].inputs.audio, SAMPLE_FILES.audio);
  assert.equal(bound.graph["696:688:9"].inputs.value, 1);
  assert.equal(bound.graph["696:690:15"].inputs.value, 3);
  assert.equal(bound.graph["696:494"].inputs.duration, 10);
  assert.equal(bound.graph["696:701"].inputs.expression, "a * 0 + 2");
  assert.equal(bound.graph["698"], undefined);
  assert.equal(bound.graph["696:695"], undefined, "el desplegable ya no hace falta");
});

test("grafos auxiliares: traducción y detección de personas", () => {
  const [translate, detect] = auxSamples();
  assertLinks(translate.graph);
  assert.equal(translate.graph.nx_clip.inputs.type, "stable_diffusion");
  assertLinks(detect.graph);
  const saves = Object.values(detect.graph).filter((n) => n.class_type === "SaveImage");
  assert.equal(saves.length, 2 + MAX_PEOPLE * 2);
  assert.deepEqual(detect.graph.nx_components.inputs.video, ["nx_slice", 0]);
  assert.equal(detect.graph.nx_resize.inputs["resize_type.width"], 896);
});
