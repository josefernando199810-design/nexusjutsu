// Enlace de cada herramienta con su plantilla oficial (workflows/tools/*.api.json): funciones puras que copian el
// grafo y fijan archivos, textos, tamaño, duración, semilla, lote y guardado. Solo hay enlace para las plantillas
// convertidas y aceptadas por ComfyUI real (workflows/tools/VALIDACION.md); el resto de herramientas no se ofrece.
import type { ToolId } from "../contracts.ts";
import {
  addNode, byClass, cloneGraph, cloneGroup, dropPreviews, ids, isLink, node, prune, relink, removeOutputs, set,
  type ApiGraph,
} from "./graph.ts";
import type { VideoInfo } from "./media.ts";
import { ratioOf, scailSegments, SCAIL_CHUNK, SCAIL_OVERLAP, sizeFor, wanFrames, type Format, type Quality, type Size } from "./sizes.ts";

export type ModelFileRef = { folder: string; filename: string };

export type BindInput = {
  generationId: string;
  tool: ToolId;
  /** Texto que recibe el modelo (ya traducido si hacía falta). */
  prompt: string;
  negativePrompt: string;
  /** Hueco -> nombres de archivo dentro de input/ de ComfyUI (p. ej. "nexusjutsu/<id>-image-1.png"). */
  files: Record<string, string[]>;
  format: Format;
  quality: Quality;
  durationSeconds: number | null;
  seed: number;
  /** Imágenes por ejecución (solo en plantillas con lote). */
  batch: number;
  modelFiles: ModelFileRef[];
  options: ToolOptions;
  /** Vídeo de entrada (fotogramas, fps, tamaño) si se pudo leer. */
  media: VideoInfo | null;
  /** Tamaño de la imagen de entrada, si se pudo leer. */
  imageSize: Size | null;
  /** Etiqueta del archivo de salida (cambia entre pasadas encadenadas). */
  tag?: string;
};

export type ToolOptions = {
  upscaleFactor?: 2 | 4;
  multiplier?: 2 | 3 | 4;
  slowMotion?: boolean;
  keepAudio?: boolean;
  /** SCAIL-2: true = sustituir (conserva fondo y cámara del vídeo); false = animar la foto con el movimiento. */
  replaceMode?: boolean;
  /** SCAIL-2: máscara de la persona elegida al inicio de cada tramo (nombres en input/), o null = detección por texto. */
  personMasks?: (string | null)[] | null;
  /** SCAIL-2: tamaño fijado por la detección de personas (las máscaras se hicieron a ese tamaño). */
  fixedSize?: Size | null;
  danceStyle?: number;
  amplitude?: number;
};

/** `steps`: pasos de muestreo solo cuando dependen de la petición (límites de invitados, fase 7); el resto los fija la plantilla. */
export type Plan = { size: Size | null; seconds: number | null; frames: number | null; steps?: number };
export type Bound = { graph: ApiGraph; output: "image" | "video"; saveIds: string[]; notes: string[]; plan: Plan };

export type Binding = {
  /** Archivo de plantilla (sin .api.json) que usa cada herramienta. */
  template: (tool: ToolId) => string;
  tools: ToolId[];
  /** Huecos de archivo obligatorios por herramienta. */
  requires: (tool: ToolId) => string[];
  /** Las variantes se piden como lote en una sola ejecución (si no, una ejecución por semilla). */
  batch: boolean;
  /** El modelo entiende instrucciones en español (no hace falta traducir). */
  multilingual: boolean;
  plan: (input: BindInput) => Plan;
  bind: (template: ApiGraph, input: BindInput) => Bound;
};

// ---------- ayudas comunes ----------
const LOADERS: Record<string, [input: string, folder: string]> = {
  UNETLoader: ["unet_name", "diffusion_models"], CLIPLoader: ["clip_name", "text_encoders"], VAELoader: ["vae_name", "vae"],
  CLIPVisionLoader: ["clip_name", "clip_vision"], LoraLoaderModelOnly: ["lora_name", "loras"], CheckpointLoaderSimple: ["ckpt_name", "checkpoints"],
  UpscaleModelLoader: ["model_name", "upscale_models"], FrameInterpolationModelLoader: ["model_name", "frame_interpolation"],
  LoadBackgroundRemovalModel: ["bg_removal_name", "background_removal"],
};
const comfyName = (filename: string) => filename.replace(/\\/g, "/");

/** Ajusta los cargadores a los archivos del modelo del catálogo cuando la carpeta tiene un único candidato. */
export function applyModelFiles(graph: ApiGraph, files: ModelFileRef[]): void {
  for (const item of Object.values(graph)) {
    const loader = LOADERS[item.class_type];
    if (!loader) continue;
    const [input, folder] = loader;
    const current = item.inputs[input];
    const inFolder = files.filter((file) => file.folder === folder).map((file) => comfyName(file.filename));
    if (typeof current !== "string" || inFolder.includes(current)) continue;
    if (inFolder.length === 1) item.inputs[input] = inFolder[0];
  }
}

const SEED_INPUTS: Record<string, string> = { KSampler: "seed", KSamplerAdvanced: "noise_seed", SamplerCustom: "noise_seed", RandomNoise: "noise_seed" };
export function setSeeds(graph: ApiGraph, seed: number): void {
  for (const item of Object.values(graph)) {
    const input = SEED_INPUTS[item.class_type];
    if (input && typeof item.inputs[input] === "number") item.inputs[input] = seed;
  }
}

export const savePrefix = (generationId: string, tag = "resultado") => `nexusjutsu/${generationId}/${tag}`;
function save(graph: ApiGraph, id: string, input: BindInput): string {
  set(graph, id, "filename_prefix", savePrefix(input.generationId, input.tag));
  return id;
}

function file(input: BindInput, slot: string, index = 0): string {
  const name = input.files[slot]?.[index];
  if (!name) throw new Error(`Falta el archivo «${slot}».`);
  return name;
}

/** Inserta «Video Slice» tras un LoadVideo para usar solo los primeros segundos (también recorta el audio). */
function sliceVideo(graph: ApiGraph, loadId: string, seconds: number, id = "nx_slice"): string {
  addNode(graph, id, "Video Slice", { start_time: 0, duration: seconds, strict_duration: false, video: [loadId, 0] }, "Nexusjutsu · duración");
  for (const [otherId, item] of Object.entries(graph)) {
    if (otherId === id) continue;
    for (const [key, value] of Object.entries(item.inputs)) if (isLink(value) && value[0] === loadId) item.inputs[key] = [id, value[1]];
  }
  return id;
}

function dropAudio(graph: ApiGraph, createVideoIds: string[]): void {
  for (const id of createVideoIds) if (graph[id]) delete graph[id].inputs.audio;
}

const frames = (input: BindInput) => input.media ? Math.min(input.media.frames, Math.ceil((input.durationSeconds ?? input.media.seconds) * input.media.fps)) : null;
const seconds = (input: BindInput, fallback: number) => input.durationSeconds ?? input.media?.seconds ?? fallback;
const mediaSize = (input: BindInput): Size | null => input.media ? { width: input.media.width, height: input.media.height } : input.imageSize;
const finish = (graph: ApiGraph, output: "image" | "video", saveIds: string[], plan: Plan, notes: string[] = []): Bound => {
  dropPreviews(graph);
  return { graph, output, saveIds, notes, plan };
};
const MP: Record<Quality, number> = { draft: 0.6, standard: 1.05, high: 1.6 };

// ---------- imagen ----------
const zImage: Binding = {
  template: () => "image_z_image_turbo_int8", tools: ["text-to-image"], requires: () => [], batch: true, multilingual: false,
  plan: (input) => ({ size: sizeFor(ratioOf(input.format), MP[input.quality], 16), seconds: null, frames: null }),
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = zImage.plan(input);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "57:27", "text", input.prompt);
    set(graph, "57:13", "width", plan.size!.width);
    set(graph, "57:13", "height", plan.size!.height);
    set(graph, "57:13", "batch_size", input.batch);
    setSeeds(graph, input.seed);
    const notes = input.negativePrompt ? ["Z-Image-Turbo trabaja sin indicaciones negativas (CFG 1): se ignoró «Evitar en el resultado»."] : [];
    return finish(graph, "image", [save(graph, "9", input)], plan, notes);
  },
};

const flux2T2I: Binding = {
  template: () => "image_flux2_klein_text_to_image", tools: ["text-to-image"], requires: () => [], batch: true, multilingual: false,
  plan: (input) => ({ size: sizeFor(ratioOf(input.format), MP[input.quality], 16), seconds: null, frames: null }),
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = flux2T2I.plan(input);
    applyModelFiles(graph, input.modelFiles);
    // El catálogo instala el modelo destilado (flux-2-klein-4b): 4 pasos y CFG 1, como la plantilla de edición destilada.
    set(graph, "75:62", "steps", 4);
    set(graph, "75:63", "cfg", 1);
    set(graph, "76", "value", input.prompt);
    set(graph, "75:68", "value", plan.size!.width);
    set(graph, "75:69", "value", plan.size!.height);
    set(graph, "75:66", "batch_size", input.batch);
    set(graph, "75:67", "text", input.negativePrompt);
    setSeeds(graph, input.seed);
    return finish(graph, "image", [save(graph, "9", input)], plan);
  },
};

const flux2Edit: Binding = {
  template: () => "image_flux2_klein_image_edit_4b_distilled", tools: ["image-to-image", "image-edit", "image-outfit"],
  requires: (tool) => tool === "image-outfit" ? ["image", "outfit"] : ["image"], batch: true, multilingual: false,
  plan: (input) => ({ size: input.format === "original" ? null : sizeFor(ratioOf(input.format), MP[input.quality], 16), seconds: null, frames: null }),
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = flux2Edit.plan(input);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "76", "image", file(input, "image"));
    set(graph, "75:80", "megapixels", MP[input.quality]);
    set(graph, "75:80", "resolution_steps", 16);
    const instruction = input.tool === "image-outfit"
      ? `Dress the person from image 1 in the clothing shown in the other reference images. Keep the person's face, pose and the background unchanged. ${input.prompt}`.trim()
      : input.prompt;
    set(graph, "75:74", "text", instruction);
    // Referencias extra (ropa, objeto): cada una entra como ReferenceLatent en positivo y negativo, como la primera.
    const refs = [...(input.files.outfit ?? []), ...(input.files.reference ?? [])];
    let positive: [string, number] = ["75:123", 0];
    let negative: [string, number] = ["75:121", 0];
    if (refs.length) {
      set(graph, "81", "image", refs[0]);
      refs.forEach((name, index) => {
        const loadId = index === 0 ? "81" : addNode(graph, `nx_ref_${index}`, "LoadImage", { image: name });
        addNode(graph, `nx_ref_scale_${index}`, "ImageScaleToTotalPixels", { upscale_method: "nearest-exact", megapixels: 1, resolution_steps: 16, image: [loadId, 0] });
        addNode(graph, `nx_ref_vae_${index}`, "VAEEncode", { pixels: [`nx_ref_scale_${index}`, 0], vae: ["75:72", 0] });
        addNode(graph, `nx_ref_pos_${index}`, "ReferenceLatent", { conditioning: positive, latent: [`nx_ref_vae_${index}`, 0] });
        addNode(graph, `nx_ref_neg_${index}`, "ReferenceLatent", { conditioning: negative, latent: [`nx_ref_vae_${index}`, 0] });
        positive = [`nx_ref_pos_${index}`, 0];
        negative = [`nx_ref_neg_${index}`, 0];
      });
      set(graph, "75:63", "positive", positive);
      set(graph, "75:63", "negative", negative);
    }
    if (plan.size) {
      for (const id of ["75:66", "75:62"]) {
        set(graph, id, "width", plan.size.width);
        set(graph, id, "height", plan.size.height);
      }
    }
    set(graph, "75:66", "batch_size", input.batch);
    setSeeds(graph, input.seed);
    return finish(graph, "image", [save(graph, "9", input)], plan);
  },
};

const QWEN_INSTRUCTIONS: Partial<Record<ToolId, (text: string) => string>> = {
  "image-person-swap": (text) => `Replace the person in image 1 with the person from image 2. Keep the pose, framing, lighting and background of image 1. ${text}`,
  "image-outfit": (text) => `Dress the person in image 1 with the clothing from image 2. Keep the face, pose and background of image 1. ${text}`,
  "image-object-remove": (text) => `Remove the following from the image and fill the area naturally: ${text}`,
  "image-background": (text) => text ? `Replace the background with: ${text}. Keep the subject exactly as it is.` : "Replace the background with a plain white studio background. Keep the subject exactly as it is.",
  "image-face-restore": (text) => `Restore the faces: sharpen and clean them while keeping each person's identity, expression and everything else unchanged. ${text}`,
};
const qwenEdit: Binding = {
  template: () => "image_qwen_image_edit_2511_int8",
  tools: ["image-to-image", "image-edit", "image-person-swap", "image-outfit", "image-object-remove", "image-background", "image-face-restore"],
  requires: (tool) => tool === "image-person-swap" ? ["image", "person"] : tool === "image-outfit" ? ["image", "outfit"] : ["image"],
  batch: false, multilingual: true,
  // LoRA Lightning (4 pasos) salvo en calidad alta (40 pasos), como la plantilla.
  plan: (input) => ({ size: null, seconds: null, frames: null, steps: input.quality === "high" ? 40 : 4 }),
  bind(template, input) {
    const graph = cloneGraph(template);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "41", "image", file(input, "image"));
    const extra = [...(input.files.person ?? []), ...(input.files.outfit ?? []), ...(input.files.reference ?? [])].slice(0, 2);
    extra.forEach((name, index) => {
      const loadId = addNode(graph, `nx_ref_${index}`, "LoadImage", { image: name });
      for (const encoder of ["170:149", "170:151"]) node(graph, encoder).inputs[`image${index + 2}`] = [loadId, 0];
    });
    const instruction = (QWEN_INSTRUCTIONS[input.tool]?.(input.prompt) ?? input.prompt).trim();
    set(graph, "170:151", "prompt", instruction);
    set(graph, "170:149", "prompt", input.negativePrompt);
    // LoRA Lightning (4 pasos, CFG 1) salvo en calidad alta (40 pasos, CFG 4), como la plantilla.
    set(graph, "170:168", "value", input.quality !== "high");
    setSeeds(graph, input.seed);
    const notes = input.format !== "original" ? ["Qwen-Image-Edit conserva la proporción de la imagen original."] : [];
    return finish(graph, "image", [save(graph, "195", input)], { size: null, seconds: null, frames: null }, notes);
  },
};

const birefnet: Binding = {
  template: () => "utility_birefnet_remove_background", tools: ["image-background"], requires: () => ["image"], batch: false, multilingual: true,
  plan: () => ({ size: null, seconds: null, frames: null }),
  bind(template, input) {
    const graph = cloneGraph(template);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "17", "image", file(input, "image"));
    // La plantilla solo previsualiza: se guarda el PNG con transparencia.
    addNode(graph, "nx_save", "SaveImage", { filename_prefix: savePrefix(input.generationId, input.tag), images: ["19:16", 0] });
    removeOutputs(graph, ["18", "20"]);
    const notes = input.prompt ? ["BiRefNet solo quita el fondo (PNG con transparencia); para sustituirlo por otro, elige Qwen-Image-Edit."] : [];
    return finish(graph, "image", ["nx_save"], { size: null, seconds: null, frames: null }, notes);
  },
};

// Real-ESRGAN: la plantilla oficial es de vídeo; para imagen se usan sus mismos nodos core (cargador + ampliación).
const esrgan: Binding = {
  template: () => "utility-gan_upscaler", tools: ["image-upscale", "video-upscale"], requires: (tool) => [tool === "image-upscale" ? "image" : "video"],
  batch: false, multilingual: true,
  plan: (input) => ({ size: null, seconds: input.tool === "video-upscale" ? seconds(input, 5) : null, frames: frames(input) }),
  bind(template, input) {
    const graph = cloneGraph(template);
    applyModelFiles(graph, input.modelFiles);
    const factor = input.options.upscaleFactor ?? 4;
    let upscaled: [string, number] = ["2", 0];
    if (factor === 2) upscaled = [addNode(graph, "nx_half", "ImageScaleBy", { upscale_method: "lanczos", scale_by: 0.5, image: ["2", 0] }, "×4 → ×2"), 0];
    if (input.tool === "image-upscale") {
      delete graph["9"]; delete graph["10"]; delete graph["11"]; delete graph["12"];
      addNode(graph, "nx_load", "LoadImage", { image: file(input, "image") });
      set(graph, "2", "image", ["nx_load", 0]);
      addNode(graph, "nx_save", "SaveImage", { filename_prefix: savePrefix(input.generationId, input.tag), images: upscaled });
      return finish(graph, "image", ["nx_save"], esrgan.plan(input));
    }
    set(graph, "9", "file", file(input, "video"));
    set(graph, "11", "images", upscaled);
    if (input.durationSeconds) sliceVideo(graph, "9", input.durationSeconds);
    if (input.options.keepAudio === false) dropAudio(graph, ["11"]);
    return finish(graph, "video", [save(graph, "12", input)], esrgan.plan(input));
  },
};

const seedvr2: Binding = {
  template: (tool) => tool === "image-upscale" ? "utility_seedvr2_3b_int8_upscale_image" : "utility_seedvr2_3b_int8_upscale_video",
  tools: ["image-upscale", "video-upscale"], requires: (tool) => [tool === "image-upscale" ? "image" : "video"], batch: false, multilingual: true,
  plan: (input) => {
    const source = mediaSize(input);
    const factor = input.options.upscaleFactor ?? (input.tool === "image-upscale" ? 4 : 2);
    return { size: source ? { width: source.width * factor, height: source.height * factor } : null, seconds: input.tool === "video-upscale" ? seconds(input, 5) : null, frames: frames(input) };
  },
  bind(template, input) {
    const graph = cloneGraph(template);
    applyModelFiles(graph, input.modelFiles);
    const image = input.tool === "image-upscale";
    set(graph, "66:57", "resize_type.multiplier", input.options.upscaleFactor ?? (image ? 4 : 2));
    setSeeds(graph, input.seed);
    if (image) {
      set(graph, "1", "image", file(input, "image"));
      return finish(graph, "image", [save(graph, "9", input)], seedvr2.plan(input));
    }
    set(graph, "73", "file", file(input, "video"));
    // La plantilla ya trae su propio recorte («Video Slice» tras un interruptor) y el troceado temporal para la memoria.
    if (input.durationSeconds) {
      set(graph, "66:81", "switch", true);
      set(graph, "66:79", "duration", input.durationSeconds);
    }
    const plan = seedvr2.plan(input);
    set(graph, "66:105", "value", input.quality === "draft" || (plan.frames ?? 0) * (plan.size ? plan.size.width * plan.size.height : 0) > 120 * 1920 * 1080);
    if (input.options.keepAudio === false) dropAudio(graph, ["66:75"]);
    return finish(graph, "video", [save(graph, "76", input)], plan);
  },
};

const interpolation: Binding = {
  template: () => "utility_video_frame_interpolation", tools: ["video-interpolate"], requires: () => ["video"], batch: false, multilingual: true,
  plan: (input) => ({ size: mediaSize(input), seconds: seconds(input, 5), frames: frames(input) }),
  bind(template, input) {
    const graph = cloneGraph(template);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "4", "file", file(input, "video"));
    set(graph, "16:9", "value", input.options.multiplier ?? 2);
    // Sí = más fluido (más fps); no = cámara lenta (mismos fps, más fotogramas).
    set(graph, "16:13", "value", !input.options.slowMotion);
    if (input.durationSeconds) sliceVideo(graph, "4", input.durationSeconds);
    if (input.options.keepAudio === false) dropAudio(graph, ["16:5"]);
    return finish(graph, "video", [save(graph, "7", input)], interpolation.plan(input));
  },
};

// ---------- vídeo ----------
const WAN5B_MP: Record<Quality, number> = { draft: 0.52, standard: 0.9, high: 0.9 };
const WAN5B_STEPS: Record<Quality, number> = { draft: 12, standard: 20, high: 30 };
const wan5b: Binding = {
  template: () => "video_wan2_2_5B_ti2v", tools: ["text-to-video", "image-to-video"],
  requires: (tool) => tool === "image-to-video" ? ["image"] : [], batch: false, multilingual: false,
  plan: (input) => {
    const s = input.durationSeconds ?? 5;
    return { size: sizeFor(ratioOf(input.format, input.imageSize), WAN5B_MP[input.quality], 32), seconds: s, frames: wanFrames(s, 24), steps: WAN5B_STEPS[input.quality] };
  },
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = wan5b.plan(input);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "6", "text", input.prompt);
    if (input.negativePrompt) set(graph, "7", "text", input.negativePrompt);
    set(graph, "55", "width", plan.size!.width);
    set(graph, "55", "height", plan.size!.height);
    set(graph, "55", "length", plan.frames);
    set(graph, "3", "steps", plan.steps!);
    if (input.tool === "image-to-video") {
      addNode(graph, "nx_start", "LoadImage", { image: file(input, "image") }, "Imagen inicial");
      node(graph, "55").inputs.start_image = ["nx_start", 0];
    }
    set(graph, "57", "fps", 24);
    setSeeds(graph, input.seed);
    return finish(graph, "video", [save(graph, "58", input)], plan);
  },
};

const WAN14_MP: Record<Quality, number> = { draft: 0.25, standard: 0.4, high: 0.92 };
const wan14i2v: Binding = {
  template: () => "video_wan2_2_14B_i2v", tools: ["image-to-video"], requires: () => ["image"], batch: false, multilingual: false,
  plan: (input) => {
    const s = Math.max(1, Math.round(input.durationSeconds ?? 5));
    return { size: sizeFor(ratioOf(input.format, input.imageSize), WAN14_MP[input.quality], 16), seconds: s, frames: Math.floor(s * 16 + 1) };
  },
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = wan14i2v.plan(input);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "97", "image", file(input, "image"));
    set(graph, "129:93", "text", input.prompt);
    if (input.negativePrompt) set(graph, "129:89", "text", input.negativePrompt);
    set(graph, "129:98", "width", plan.size!.width);
    set(graph, "129:98", "height", plan.size!.height);
    // La plantilla calcula los fotogramas: floor(segundos × 16 + 1), que con segundos enteros cae en la rejilla 4n+1.
    set(graph, "129:161", "value", plan.seconds);
    set(graph, "129:162", "value", 16);
    set(graph, "129:131", "value", input.quality !== "high"); // LoRA de 4 pasos salvo en calidad alta (20 pasos)
    setSeeds(graph, input.seed);
    return finish(graph, "video", [save(graph, "108", input)], plan);
  },
};

const SCAIL_MP: Record<Quality, number> = { draft: 0.3, standard: 0.46, high: 0.9 };
const SCAIL_LOADERS = new Set(Object.keys(LOADERS).filter((name) => name !== "LoraLoaderModelOnly"));
const scail: Binding = {
  template: () => "video_wan21_scail2_character_replacement_int8", tools: ["character-swap", "multi-character-swap", "motion-transfer"],
  requires: () => ["video", "person"], batch: false, multilingual: false,
  plan: (input) => {
    const size = input.options.fixedSize ?? sizeFor(ratioOf(input.format, mediaSize(input)), SCAIL_MP[input.quality], 32);
    const s = seconds(input, 5);
    const f = frames(input) ?? Math.ceil(s * 24);
    return { size, seconds: s, frames: f };
  },
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = scail.plan(input);
    const segments = Math.min(8, scailSegments(plan.frames!));
    const notes: string[] = [];
    applyModelFiles(graph, input.modelFiles);
    set(graph, "30", "image", file(input, "person"));
    set(graph, "155", "file", file(input, "video"));
    if (input.durationSeconds) sliceVideo(graph, "155", input.durationSeconds);
    // Corrige la conversión: la expresión del desplazamiento de cada tramo usa b = 81 y c = 5 (entradas del subgrafo).
    addNode(graph, "nx_chunk", "PrimitiveInt", { value: SCAIL_CHUNK }, "Fotogramas por tramo");
    addNode(graph, "nx_overlap", "PrimitiveInt", { value: SCAIL_OVERLAP }, "Solape entre tramos");
    const replace = input.options.replaceMode ?? input.tool !== "motion-transfer";
    const prompt = input.prompt || "A person moving naturally, detailed, high quality, consistent identity and clothing.";

    const configure = (group: string, offsetExpr: string) => {
      const at = (suffix: string) => `${group}:${suffix}`;
      const map = group === "213"
        ? { width: "178", height: "179", replace: "203", distill: "172", positive: "3", negative: "4", videoText: "191", photoText: "212", driving: "196", photo: "198", colored: "197" }
        : { width: "236", height: "237", replace: "247", distill: "255", positive: "258", negative: "257", videoText: "242", photoText: "261", driving: "244", photo: "246", colored: "245" };
      set(graph, at(map.width), "value", plan.size!.width);
      set(graph, at(map.height), "value", plan.size!.height);
      set(graph, at(map.replace), "value", replace);
      set(graph, at(map.distill), "value", input.quality !== "high");
      set(graph, at(map.positive), "text", prompt);
      set(graph, at(map.negative), "text", input.negativePrompt);
      set(graph, at(map.photoText), "text", "person");
      set(graph, at(map.photo), "max_objects", 1);
      node(graph, at(offsetExpr)).inputs["values.b"] = ["nx_chunk", 0];
      node(graph, at(offsetExpr)).inputs["values.c"] = ["nx_overlap", 0];
      set(graph, at(map.colored), "object_indices", "");
      return map;
    };
    const chooseDriving = (group: string, segment: number) => {
      const map = group === "213" ? { driving: "196", videoText: "191" } : { driving: "244", videoText: "242" };
      const driving = `${group}:${map.driving}`;
      set(graph, driving, "max_objects", 1);
      const mask = input.options.personMasks?.[segment - 1] ?? null;
      if (mask) {
        // La persona elegida en la detección: su máscara en el primer fotograma del tramo arranca el seguimiento de SAM 3.
        const loadId = addNode(graph, `nx_mask_${segment}`, "LoadImageMask", { image: mask, channel: "red" }, `Persona elegida · tramo ${segment}`);
        node(graph, driving).inputs.initial_mask = [loadId, 0];
        delete node(graph, driving).inputs.conditioning;
      } else {
        set(graph, `${group}:${map.videoText}`, "text", "person");
      }
    };

    setSeeds(graph, input.seed);
    configure("213", "184");
    chooseDriving("213", 1);
    if (segments === 1) {
      removeOutputs(graph, ["271", "265"]);
      if (input.options.keepAudio === false) dropAudio(graph, ["201"]);
      if (!input.options.personMasks) notes.push("Sin detección previa se sustituye a la persona que SAM 3 detecta con más claridad.");
      return finish(graph, "video", [save(graph, "202", input)], plan, notes);
    }
    configure("262", "241");
    chooseDriving("262", 2);
    for (let segment = 3; segment <= segments; segment++) {
      const group = `nxseg${segment}`;
      const previous = segment === 3 ? "262" : `nxseg${segment - 1}`;
      const mapping = cloneGroup(graph, "262", group);
      // Los cargadores sin entradas se comparten con el tramo 2 (no se cargan dos veces los mismos pesos).
      for (const [original, copy] of Object.entries(mapping)) {
        const item = graph[copy];
        if (SCAIL_LOADERS.has(item.class_type) && !Object.values(item.inputs).some(isLink)) {
          relink(graph, copy, original);
          delete graph[copy];
        }
      }
      set(graph, `${group}:240`, "value", segment);
      set(graph, `${group}:259`, "previous_frames", [`${previous}:250`, 0]);
      set(graph, `${group}:253`, "image", [`${previous}:250`, 0]);
      chooseDriving(group, segment);
      node(graph, "269").inputs[`images.image${segment - 1}`] = [`${group}:252`, 0];
    }
    removeOutputs(graph, ["202", "265"]);
    if (input.options.keepAudio === false) dropAudio(graph, ["270"]);
    prune(graph);
    return finish(graph, "video", [save(graph, "271", input)], plan, notes);
  },
};

const ANIMATE_MP: Record<Quality, number> = { draft: 0.25, standard: 0.41, high: 0.6 };
const animate: Binding = {
  template: () => "video_wan_animate2", tools: ["motion-transfer"], requires: () => ["video", "person"], batch: false, multilingual: false,
  plan: (input) => ({ size: sizeFor(ratioOf(input.format, mediaSize(input)), ANIMATE_MP[input.quality], 16), seconds: seconds(input, 5), frames: frames(input) }),
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = animate.plan(input);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "189", "image", file(input, "person"));
    set(graph, "240", "file", file(input, "video"));
    if (input.durationSeconds) sliceVideo(graph, "240", input.durationSeconds);
    // text_1: solo aspecto (personaje y fondo de la foto); text_2: el movimiento.
    set(graph, "672:582", "text", "Character Description: the person in the reference image, same face, hair and clothing.\nBackground description: the background of the reference image.");
    set(graph, "672:585", "text", input.prompt || "A person moving, following the motion of the reference video.");
    if (input.negativePrompt) set(graph, "672:581", "text", input.negativePrompt);
    set(graph, "672:600", "resize_type.width", plan.size!.width);
    set(graph, "672:600", "resize_type.height", plan.size!.height);
    setSeeds(graph, input.seed);
    // La comparación lado a lado (292) es una previsualización: no se guarda.
    removeOutputs(graph, ["292"]);
    if (input.options.keepAudio === false) dropAudio(graph, ["672:245"]);
    return finish(graph, "video", [save(graph, "246", input)], plan);
  },
};

export const DANCE_STYLES = ["Danza clásica china", "K-Pop", "Baile urbano", "Baile latino", "Claqué"] as const;
export const DANCE_AMPLITUDES = ["Baja", "Media", "Alta", "Máxima"] as const;
const DANCER_MP: Record<Quality, number> = { draft: 0.4, standard: 0.92, high: 0.92 };
const dancer: Binding = {
  template: () => "video_wan_dancer", tools: ["music-to-dance"], requires: () => ["character", "audio"], batch: false, multilingual: false,
  plan: (input) => {
    const s = Math.min(30, Math.max(5, Math.round((input.durationSeconds ?? 5) / 5) * 5));
    return { size: sizeFor(ratioOf(input.format === "original" ? "9:16" : input.format), DANCER_MP[input.quality], 16), seconds: s, frames: (s / 5) * 149 };
  },
  bind(template, input) {
    const graph = cloneGraph(template);
    const plan = dancer.plan(input);
    applyModelFiles(graph, input.modelFiles);
    set(graph, "547", "image", file(input, "character"));
    set(graph, "548", "audio", file(input, "audio"));
    set(graph, "696:398", "value", plan.size!.width);
    set(graph, "696:400", "value", plan.size!.height);
    // Estilo y amplitud: índice de la lista de la plantilla (sustituye a los desplegables CustomCombo).
    set(graph, "696:688:9", "value", Math.min(DANCE_STYLES.length - 1, Math.max(0, input.options.danceStyle ?? 3)));
    set(graph, "696:690:15", "value", Math.min(DANCE_AMPLITUDES.length - 1, Math.max(0, input.options.amplitude ?? 1)));
    // Duración: tramos de 149 fotogramas (5 s a 30 fps) y el audio recortado a la misma duración.
    set(graph, "696:494", "duration", plan.seconds);
    set(graph, "696:701", "expression", `a * 0 + ${plan.seconds! / 5}`);
    if (input.prompt) set(graph, "696:685", "string", `一个人正在跳舞，舞蹈种类是<dance style>. ${input.prompt}`);
    if (input.negativePrompt) set(graph, "696:629", "text", input.negativePrompt);
    set(graph, "696:639", "value", input.quality !== "high");
    setSeeds(graph, input.seed);
    removeOutputs(graph, ["698"]);
    return finish(graph, "video", [save(graph, "699", input)], plan);
  },
};

/** Enlaces por id de catálogo. Solo modelos con plantilla convertida y validada. */
export const BINDINGS: Record<string, Binding> = {
  "z-image-turbo-int8": zImage,
  "flux-2-klein-4b": flux2T2I,
  "flux-2-klein-4b-fp8": flux2Edit,
  "qwen-image-edit-2511-int8": qwenEdit,
  "birefnet": birefnet,
  "real-esrgan-x4plus": esrgan,
  "seedvr2-3b-int8": seedvr2,
  "rife-4.26": interpolation,
  "film-net": interpolation,
  "wan-2.2-ti2v-5b": wan5b,
  "wan-2.2-i2v-14b-fp8": wan14i2v,
  "scail-2-int8": scail,
  "wan-animate-2-int8": animate,
  "wan-dancer-14b-fp8": dancer,
};

export function bindingFor(tool: ToolId, modelId: string): Binding | null {
  const binding = BINDINGS[modelId];
  return binding && binding.tools.includes(tool) ? binding : null;
}
export const hasBinding = (tool: ToolId, modelId: string) => bindingFor(tool, modelId) !== null;

/** Comprobación usada en las pruebas: ningún enlace sin destino y ningún nodo sin clase. */
export function describe(graph: ApiGraph) {
  return { nodes: Object.keys(graph).length, classes: [...new Set(Object.values(graph).map((item) => item.class_type))].sort(), saves: byClass(graph, "SaveVideo").concat(byClass(graph, "SaveImage"), ids(graph, (item) => item.class_type === "SaveImageAdvanced")) };
}
