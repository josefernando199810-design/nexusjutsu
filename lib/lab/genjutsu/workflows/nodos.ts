/*
 * Genjutsu Control · nodos de ComfyUI VERIFICADOS en su código fuente oficial (2026-12-04).
 *
 * Qué hace: registra, para cada nodo que usan las plantillas de lib/lab/genjutsu/workflows/*.json, su `class_type` (clave de
 * NODE_CLASS_MAPPINGS o `node_id` del esquema V3), el paquete y repositorio, la rama, el archivo donde se leyó y la forma de sus
 * entradas/salidas (INPUT_TYPES / define_schema) en el mismo formato que devuelve GET /object_info de ComfyUI. Sirve para:
 *  (1) validar estáticamente que cada plantilla usa nodos y entradas que existen (prueba test/lab/genjutsu-etapas-gpu.test.ts);
 *  (2) mensajes «falta el nodo X del paquete Y» (workflows/validar.ts) y la documentación (docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md);
 *  (3) un /object_info de referencia para el ComfyUI FALSO de las pruebas.
 * Cómo se verificó: lectura de los archivos citados en `archivo` con raw.githubusercontent.com (ver docs). NO se ha ejecutado ningún
 * nodo (no hay GPU ni ComfyUI aquí). Las listas de opciones de modelos (combos) reflejan lo que declara el código (p. ej. los
 * nombres de SAM2 o de RIFE) y los de carpetas dinámicas (modelos del núcleo) van vacíos: dependen de lo instalado en el PC.
 * Sin verificar: comportamiento en ejecución, VRAM, calidad, y que la versión instalada en el PC conserve estas entradas (el validador
 * contrasta con el /object_info REAL antes de enviar nada).
 */
export interface NodoVerificado {
  clase: string;
  paquete: string;
  repo: string;
  rama: string;
  archivo: string;
  requeridas: Record<string, unknown>;
  opcionales?: Record<string, unknown>;
  salidas: string[];
  nombresSalida?: string[];
  nodoSalida?: boolean;
  /** Entradas cuyo valor es un archivo subido a la carpeta input de ComfyUI (el nodo tiene VALIDATE_INPUTS: no se compara con una lista). */
  entradasArchivo?: string[];
  nota?: string;
}

const NUCLEO = { paquete: "ComfyUI (núcleo)", repo: "comfyanonymous/ComfyUI", rama: "master" } as const;
const CNA = { paquete: "comfyui_controlnet_aux", repo: "Fannovel16/comfyui_controlnet_aux", rama: "main" } as const;
const SAM2 = { paquete: "ComfyUI-segment-anything-2", repo: "kijai/ComfyUI-segment-anything-2", rama: "main" } as const;
const VHS = { paquete: "ComfyUI-VideoHelperSuite", repo: "Kosinkadink/ComfyUI-VideoHelperSuite", rama: "main" } as const;
const VFI = { paquete: "ComfyUI-Frame-Interpolation", repo: "Fannovel16/ComfyUI-Frame-Interpolation", rama: "main" } as const;
const SEEDVR = { paquete: "ComfyUI-SeedVR2_VideoUpscaler", repo: "numz/ComfyUI-SeedVR2_VideoUpscaler", rama: "main" } as const;
const LATENT = { paquete: "ComfyUI-LatentSyncWrapper", repo: "ShmuelRonen/ComfyUI-LatentSyncWrapper", rama: "main" } as const;

export const PAQUETES = [NUCLEO, CNA, SAM2, VHS, VFI, SEEDVR, LATENT] as const;

const IMG = ["IMAGE"], I = (d: number, min = 0, max = 16384, step = 1) => ["INT", { default: d, min, max, step }], F = (d: number, min = 0, max = 100, step = 0.01) => ["FLOAT", { default: d, min, max, step }];
const B = (d: boolean) => ["BOOLEAN", { default: d }], S = (d = "") => ["STRING", { default: d }];
const RES = I(512, 64, 16384, 64);
const BBOX = ["None", "yolox_l.torchscript.pt", "yolox_l.onnx", "yolo_nas_l_fp16.onnx", "yolo_nas_m_fp16.onnx", "yolo_nas_s_fp16.onnx"];
const SAM2_MODELOS = ["sam2_hiera_base_plus.safetensors", "sam2_hiera_large.safetensors", "sam2_hiera_small.safetensors", "sam2_hiera_tiny.safetensors", "sam2.1_hiera_base_plus.safetensors", "sam2.1_hiera_large.safetensors", "sam2.1_hiera_small.safetensors", "sam2.1_hiera_tiny.safetensors"];
const RIFE = ["rife47.pth", "rife49.pth", "rife417.pth", "rife426.pth", "sudo_rife4_269.662_testV1_scale1.pth"];

export const NODOS: readonly NodoVerificado[] = [
  // ----- Núcleo de ComfyUI -----
  { clase: "UNETLoader", ...NUCLEO, archivo: "nodes.py", requeridas: { unet_name: [[]], weight_dtype: [["default", "fp8_e4m3fn", "fp8_e4m3fn_fast", "fp8_e5m2"], { advanced: true }] }, salidas: ["MODEL"], nota: "unet_name = carpeta models/diffusion_models (dinámica: depende del PC)." },
  { clase: "CLIPLoader", ...NUCLEO, archivo: "nodes.py", requeridas: { clip_name: [[]], type: [["stable_diffusion", "sd3", "ltxv", "wan", "hidream", "qwen_image"]] }, opcionales: { device: [["default", "cpu"], { advanced: true }] }, salidas: ["CLIP"], nota: "type incluye «wan» (umt5 xxl). clip_name = models/text_encoders." },
  { clase: "VAELoader", ...NUCLEO, archivo: "nodes.py", requeridas: { vae_name: [[]] }, salidas: ["VAE"], nota: "vae_name = models/vae." },
  { clase: "CLIPTextEncode", ...NUCLEO, archivo: "nodes.py", requeridas: { text: ["STRING", { multiline: true }], clip: ["CLIP"] }, salidas: ["CONDITIONING"] },
  { clase: "KSampler", ...NUCLEO, archivo: "nodes.py", requeridas: { model: ["MODEL"], seed: I(0, 0, 2 ** 53), steps: I(20, 1, 10000), cfg: F(8, 0, 100, 0.1), sampler_name: [["euler", "ddim", "uni_pc", "uni_pc_bh2"]], scheduler: [["simple", "normal", "karras"]], positive: ["CONDITIONING"], negative: ["CONDITIONING"], latent_image: ["LATENT"], denoise: F(1, 0, 1) }, salidas: ["LATENT"], nota: "samplers: comfy/samplers.py SAMPLER_NAMES incluye uni_pc; SCHEDULER_HANDLERS incluye simple." },
  { clase: "VAEDecode", ...NUCLEO, archivo: "nodes.py", requeridas: { samples: ["LATENT"], vae: ["VAE"] }, salidas: ["IMAGE"] },
  { clase: "LoadImage", ...NUCLEO, archivo: "nodes.py", requeridas: { image: [[], { image_upload: true }] }, salidas: ["IMAGE", "MASK"], entradasArchivo: ["image"] },
  { clase: "LoadAudio", ...NUCLEO, archivo: "comfy_extras/nodes_audio.py", requeridas: { audio: [[]] }, salidas: ["AUDIO"], entradasArchivo: ["audio"] },
  { clase: "ImageToMask", ...NUCLEO, archivo: "comfy_extras/nodes_mask.py", requeridas: { image: IMG, channel: [["red", "green", "blue", "alpha"]] }, salidas: ["MASK"] },
  { clase: "MaskToImage", ...NUCLEO, archivo: "comfy_extras/nodes_mask.py", requeridas: { mask: ["MASK"] }, salidas: ["IMAGE"] },
  { clase: "ModelSamplingSD3", ...NUCLEO, archivo: "comfy_extras/nodes_model_advanced.py", requeridas: { model: ["MODEL"], shift: F(3, 0, 100) }, salidas: ["MODEL"] },
  { clase: "WanVaceToVideo", ...NUCLEO, archivo: "comfy_extras/nodes_wan.py", requeridas: { positive: ["CONDITIONING"], negative: ["CONDITIONING"], vae: ["VAE"], width: I(832, 16, 16384, 16), height: I(480, 16, 16384, 16), length: I(81, 1, 16384, 4), batch_size: I(1, 1, 4096), strength: F(1, 0, 1000) }, opcionales: { control_video: IMG, control_masks: ["MASK"], reference_image: IMG }, salidas: ["CONDITIONING", "CONDITIONING", "LATENT", "INT"], nombresSalida: ["positive", "negative", "latent", "trim_latent"], nota: "Esquema V3 (node_id=WanVaceToVideo). Con reference_image el latente lleva fotogramas extra: TrimVideoLatent con trim_latent." },
  { clase: "TrimVideoLatent", ...NUCLEO, archivo: "comfy_extras/nodes_wan.py", requeridas: { samples: ["LATENT"], trim_amount: I(0, 0, 99999) }, salidas: ["LATENT"] },

  // ----- comfyui_controlnet_aux (Fannovel16) -----
  { clase: "DWPreprocessor", ...CNA, archivo: "node_wrappers/dwpose.py", requeridas: { image: IMG }, opcionales: { detect_hand: [["enable", "disable"], { default: "enable" }], detect_body: [["enable", "disable"], { default: "enable" }], detect_face: [["enable", "disable"], { default: "enable" }], resolution: RES, bbox_detector: [BBOX, { default: "yolox_l.onnx" }], pose_estimator: [["dw-ll_ucoco_384_bs5.torchscript.pt", "dw-ll_ucoco_384.onnx", "dw-ll_ucoco.onnx"], { default: "dw-ll_ucoco_384_bs5.torchscript.pt" }], scale_stick_for_xinsr_cn: [["disable", "enable"], { default: "disable" }] }, salidas: ["IMAGE", "POSE_KEYPOINT"], nota: "Devuelve ui.openpose_json (lista de un dict por fotograma, coordenadas normalizadas 0..1, cuerpo = 18 puntos OpenPose-COCO)." },
  { clase: "AnimalPosePreprocessor", ...CNA, archivo: "node_wrappers/dwpose.py", requeridas: { image: IMG }, opcionales: { bbox_detector: [BBOX, { default: "yolox_l.torchscript.pt" }], pose_estimator: [["rtmpose-m_ap10k_256_bs5.torchscript.pt", "rtmpose-m_ap10k_256.onnx"], { default: "rtmpose-m_ap10k_256_bs5.torchscript.pt" }], resolution: RES }, salidas: ["IMAGE", "POSE_KEYPOINT"], nota: "AP-10K (17 puntos). ui.openpose_json con «animals» (listas planas x,y,c en píxeles; canvas_width/height)." },
  { clase: "DepthAnythingV2Preprocessor", ...CNA, archivo: "node_wrappers/depth_anything_v2.py", requeridas: { image: IMG }, opcionales: { ckpt_name: [["depth_anything_v2_vitg.pth", "depth_anything_v2_vitl.pth", "depth_anything_v2_vitb.pth", "depth_anything_v2_vits.pth"], { default: "depth_anything_v2_vitl.pth" }], resolution: RES }, salidas: ["IMAGE"] },
  { clase: "Unimatch_OptFlowPreprocessor", ...CNA, archivo: "node_wrappers/unimatch.py", requeridas: { image: IMG, ckpt_name: [["gmflow-scale1-mixdata.pth", "gmflow-scale2-mixdata.pth", "gmflow-scale2-regrefine6-mixdata.pth"], { default: "gmflow-scale2-regrefine6-mixdata.pth" }], backward_flow: B(false), bidirectional_flow: B(false) }, salidas: ["OPTICAL_FLOW", "IMAGE"], nombresSalida: ["OPTICAL_FLOW", "PREVIEW_IMAGE"], nota: "Exige ≥ 2 fotogramas y devuelve N-1 vistas previas del flujo." },

  // ----- ComfyUI-segment-anything-2 (kijai) -----
  { clase: "DownloadAndLoadSAM2Model", ...SAM2, archivo: "nodes.py", requeridas: { model: [SAM2_MODELOS], segmentor: [["single_image", "video", "automaskgenerator"]], device: [["cuda", "cpu", "mps"]], precision: [["fp16", "bf16", "fp32"], { default: "fp16" }] }, salidas: ["SAM2MODEL"], nota: "Descarga el modelo la primera vez que se usa (hay que autorizarlo en el PC)." },
  { clase: "Sam2VideoSegmentationAddPoints", ...SAM2, archivo: "nodes.py", requeridas: { sam2_model: ["SAM2MODEL"], coordinates_positive: ["STRING", { forceInput: true }], frame_index: ["INT", { default: 0 }], object_index: ["INT", { default: 0 }] }, opcionales: { image: IMG, coordinates_negative: ["STRING", { forceInput: true }], prev_inference_state: ["SAM2INFERENCESTATE"] }, salidas: ["SAM2MODEL", "SAM2INFERENCESTATE"], nombresSalida: ["sam2_model", "inference_state"], nota: "coordinates_positive = JSON «[{\"x\":px,\"y\":px}]» en píxeles de la imagen de entrada." },
  { clase: "Sam2VideoSegmentation", ...SAM2, archivo: "nodes.py", requeridas: { sam2_model: ["SAM2MODEL"], inference_state: ["SAM2INFERENCESTATE"], keep_model_loaded: B(true) }, salidas: ["MASK"], nota: "Combina (OR) todos los objetos del estado en UNA máscara por fotograma: una ejecución por personaje." },

  // ----- ComfyUI-VideoHelperSuite (Kosinkadink) -----
  { clase: "VHS_LoadVideo", ...VHS, archivo: "videohelpersuite/load_video_nodes.py", requeridas: { video: [[]], force_rate: ["FLOAT", { default: 0, min: 0, max: 60, step: 1 }], custom_width: I(0), custom_height: I(0), frame_load_cap: I(0, 0, 2 ** 31), skip_first_frames: I(0, 0, 2 ** 31), select_every_nth: I(1, 1, 2 ** 31) }, salidas: ["IMAGE", "INT", "AUDIO", "VHS_VIDEOINFO"], nombresSalida: ["IMAGE", "frame_count", "audio", "video_info"], entradasArchivo: ["video"] },
  { clase: "VHS_VideoCombine", ...VHS, archivo: "videohelpersuite/nodes.py", requeridas: { images: IMG, frame_rate: ["FLOAT", { default: 8, min: 1, step: 1 }], loop_count: I(0, 0, 100), filename_prefix: S("AnimateDiff"), format: [["image/gif", "image/webp", "video/h264-mp4"]], pingpong: B(false), save_output: B(true) }, opcionales: { audio: ["AUDIO"], pix_fmt: [["yuv420p", "yuv420p10le"]], crf: I(19, 0, 100), save_metadata: B(true), trim_to_audio: B(false) }, salidas: ["VHS_FILENAMES"], nodoSalida: true, nota: "Los widgets del formato (pix_fmt, crf, save_metadata, trim_to_audio) salen de video_formats/h264-mp4.json. Devuelve ui.gifs." },

  // ----- ComfyUI-Frame-Interpolation (Fannovel16) -----
  { clase: "RIFE VFI", ...VFI, archivo: "vfi_models/rife/__init__.py", requeridas: { ckpt_name: [RIFE, { default: "rife49.pth" }], frames: IMG, clear_cache_after_n_frames: I(10, 1, 1000), multiplier: I(2, 1, 1024), fast_mode: B(true), ensemble: B(true), scale_factor: [[0.25, 0.5, 1.0, 2.0, 4.0], { default: 1.0 }], dtype: [["float32", "float16", "bfloat16"], { default: "float32" }], torch_compile: B(false), batch_size: I(1, 1, 64) }, opcionales: { optional_interpolation_states: ["INTERPOLATION_STATES"] }, salidas: ["IMAGE"], nota: "dtype/torch_compile/batch_size existen solo en versiones recientes: el validador rellena las que el nodo instalado declare." },

  // ----- ComfyUI-SeedVR2_VideoUpscaler (numz) -----
  { clase: "SeedVR2LoadDiTModel", ...SEEDVR, archivo: "src/interfaces/dit_model_loader.py", requeridas: { model: [["seedvr2_ema_3b_fp8_e4m3fn.safetensors", "seedvr2_ema_3b-Q8_0.gguf", "seedvr2_ema_7b_fp16.safetensors"], { default: "seedvr2_ema_3b_fp8_e4m3fn.safetensors" }], device: [["cuda:0"], { default: "cuda:0" }], blocks_to_swap: I(0, 0, 36), swap_io_components: B(false), offload_device: [["none", "cpu"], { default: "none" }], cache_model: B(false), attention_mode: [["sdpa", "flash_attn_2", "flash_attn_3", "sageattn_2", "sageattn_3"], { default: "sdpa" }] }, opcionales: { torch_compile_args: ["TORCH_COMPILE_ARGS"] }, salidas: ["SEEDVR2_DIT"], nota: "Descarga el modelo la primera vez (autorizarlo en el PC)." },
  { clase: "SeedVR2LoadVAEModel", ...SEEDVR, archivo: "src/interfaces/vae_model_loader.py", requeridas: { model: [["ema_vae_fp16.safetensors"], { default: "ema_vae_fp16.safetensors" }], device: [["cuda:0"], { default: "cuda:0" }], encode_tiled: B(false), encode_tile_size: I(1024, 64, 4096, 32), encode_tile_overlap: I(128, 0, 2048, 32), decode_tiled: B(false), decode_tile_size: I(1024, 64, 4096, 32), decode_tile_overlap: I(128, 0, 2048, 32), tile_debug: [["false", "encode", "decode"], { default: "false" }], offload_device: [["none", "cpu"], { default: "none" }], cache_model: B(false) }, opcionales: { torch_compile_args: ["TORCH_COMPILE_ARGS"] }, salidas: ["SEEDVR2_VAE"] },
  { clase: "SeedVR2VideoUpscaler", ...SEEDVR, archivo: "src/interfaces/video_upscaler.py", requeridas: { image: IMG, dit: ["SEEDVR2_DIT"], vae: ["SEEDVR2_VAE"], seed: I(42, 0, 2 ** 32 - 1), resolution: I(1080, 16, 16384, 2), max_resolution: I(0, 0, 16384, 2), batch_size: I(5, 1, 16384, 4), uniform_batch_size: B(false), color_correction: [["lab", "wavelet", "wavelet_adaptive", "hsv", "adain", "none"], { default: "lab" }] }, opcionales: { temporal_overlap: I(0, 0, 16, 1), prepend_frames: I(0, 0, 32, 1), input_noise_scale: F(0, 0, 1), latent_noise_scale: F(0, 0, 1), offload_device: [["none", "cpu"], { default: "cpu" }], enable_debug: B(false) }, salidas: ["IMAGE"], nota: "resolution = lado corto de destino; batch_size debe cumplir 4n+1." },

  // ----- ComfyUI-LatentSyncWrapper (ShmuelRonen) -----
  { clase: "LatentSyncNode", ...LATENT, archivo: "nodes.py", requeridas: { images: IMG, audio: ["AUDIO"], seed: I(1247, 0, 2 ** 31), lips_expression: F(1.5, 1, 3, 0.1), inference_steps: I(20, 1, 999) }, salidas: ["IMAGE", "AUDIO"], nombresSalida: ["images", "audio"], nota: "Instala dependencias y descarga modelos al crearse (autorizarlo en el PC)." },
];

export const NODO_POR_CLASE: ReadonlyMap<string, NodoVerificado> = new Map(NODOS.map((n) => [n.clase, n]));

/** Esquema en el formato de GET /object_info para los nodos verificados (referencia para validar y para el ComfyUI falso de las pruebas). */
export function esquemasObjectInfo(extraCombos: Record<string, Record<string, string[]>> = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const n of NODOS) {
    const poner = (campos: Record<string, unknown> | undefined) => {
      const r: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(campos ?? {})) {
        const extra = extraCombos[n.clase]?.[k];
        r[k] = extra && Array.isArray(v) ? [extra, ...v.slice(1)] : v;
      }
      return r;
    };
    out[n.clase] = {
      input: { required: poner(n.requeridas), ...(n.opcionales ? { optional: poner(n.opcionales) } : {}) },
      output: n.salidas, output_name: n.nombresSalida ?? n.salidas, output_node: n.nodoSalida === true, category: n.paquete, python_module: n.paquete,
    };
  }
  return out;
}
