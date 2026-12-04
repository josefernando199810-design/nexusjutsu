// Plantilla imagen→vídeo de ComfyUI (formato API) para «Animar escena» y cualquier «Crear video» con imagen inicial.
// Qué hace: construye el grafo (Wan 2.x con nodos del NÚCLEO de ComfyUI), da el esquema de referencia de esos nodos (formato /object_info)
//   y lo valida con lib/lab/motores/validar-workflow.ts contra el /object_info REAL antes de enviarlo (nunca se envía un grafo inválido).
// Nodos y entradas VERIFICADOS leyendo el código oficial (2026-12-04, raw.githubusercontent.com, rama master de comfyanonymous/ComfyUI):
//   · WanImageToVideo — comfy_extras/nodes_wan.py (define_schema, líneas 19-42): requeridas positive, negative (CONDITIONING), vae (VAE),
//     width/height (INT 16..16384, paso 16), length (INT 1..16384, paso 4), batch_size (INT 1..4096); opcionales clip_vision_output,
//     start_image (IMAGE), ref_pad_image (IMAGE); salidas positive, negative, latent.
//   · CreateVideo / SaveVideo — comfy_extras/nodes_video.py (SaveVideo: `format` es un DynamicCombo cuyo sub-campo `codec` viaja en el
//     prompt como clave plana «format.codec», ver comfy_api/latest/_io.py `finalize_prefix`/`_expand_schema_for_dynamic`); CreateVideo: images, fps.
//   · UNETLoader, CLIPLoader (type «wan»), VAELoader, CLIPTextEncode, KSampler, VAEDecode, LoadImage — nodes.py; ModelSamplingSD3 —
//     comfy_extras/nodes_model_advanced.py. Sus esquemas salen de lib/lab/genjutsu/workflows/nodos.ts (ya verificados allí).
// Sin verificar: ejecución real (no hay GPU ni ComfyUI aquí); que el modelo instalado sea de imagen→vídeo (Wan I2V; con uno solo texto→vídeo
//   ComfyUI falla al ejecutar); pasos/cfg/shift son valores típicos de las plantillas de Wan 2.1 a ajustar en el PC; que el /object_info real
//   del PC conserve estas entradas (para eso está la validación previa).
import { esquemasObjectInfo } from "../genjutsu/workflows/nodos.ts";
import { validarGrafoAntesDeEnviar, type ResultadoValidacionGrafo } from "../motores/validar-workflow.ts";

export type NodoGrafo = { class_type: string; inputs: Record<string, unknown> };
export type GrafoImagenAVideo = Record<string, NodoGrafo>;

/** Dónde se leyó cada nodo nuevo de esta plantilla (para la documentación y las pruebas). */
export const FUENTES_IMAGEN_A_VIDEO = [
  { clase: "WanImageToVideo", repo: "comfyanonymous/ComfyUI", rama: "master", archivo: "comfy_extras/nodes_wan.py" },
  { clase: "CreateVideo", repo: "comfyanonymous/ComfyUI", rama: "master", archivo: "comfy_extras/nodes_video.py" },
  { clase: "SaveVideo", repo: "comfyanonymous/ComfyUI", rama: "master", archivo: "comfy_extras/nodes_video.py" },
] as const;

export type OpcionesImagenAVideo = {
  unet: string; clip: string; vae: string;
  prompt: string; negativo: string;
  /** Nombre del archivo YA subido a la carpeta input de ComfyUI (el ejecutor lo sube con `entradas`). */
  imagen: string;
  ancho: number; alto: number; frames: number; fps: number; semilla: number;
  prefijo?: string;
};

/** Wan trabaja con 4n+1 fotogramas (el nodo declara paso 4): se ajusta hacia abajo y se informa en el resultado de `normalizarFrames`. */
export function normalizarFrames(frames: number): number {
  const n = Math.max(1, Math.floor(frames));
  return Math.max(1, 4 * Math.floor((n - 1) / 4) + 1);
}
const multiplo16 = (n: number) => Math.max(16, Math.round(n / 16) * 16);

export function grafoImagenAVideo(o: OpcionesImagenAVideo): GrafoImagenAVideo {
  return {
    "1": { class_type: "UNETLoader", inputs: { unet_name: o.unet, weight_dtype: "default" } },
    "2": { class_type: "CLIPLoader", inputs: { clip_name: o.clip, type: "wan" } },
    "3": { class_type: "VAELoader", inputs: { vae_name: o.vae } },
    "4": { class_type: "CLIPTextEncode", inputs: { text: o.prompt, clip: ["2", 0] } },
    "5": { class_type: "CLIPTextEncode", inputs: { text: o.negativo, clip: ["2", 0] } },
    "6": { class_type: "LoadImage", inputs: { image: o.imagen } },
    "7": { class_type: "WanImageToVideo", inputs: { positive: ["4", 0], negative: ["5", 0], vae: ["3", 0], width: multiplo16(o.ancho), height: multiplo16(o.alto), length: normalizarFrames(o.frames), batch_size: 1, start_image: ["6", 0] } },
    "8": { class_type: "ModelSamplingSD3", inputs: { model: ["1", 0], shift: 8 } },
    "9": { class_type: "KSampler", inputs: { model: ["8", 0], positive: ["7", 0], negative: ["7", 1], latent_image: ["7", 2], seed: o.semilla, steps: 20, cfg: 5, sampler_name: "uni_pc", scheduler: "simple", denoise: 1 } },
    "10": { class_type: "VAEDecode", inputs: { samples: ["9", 0], vae: ["3", 0] } },
    "11": { class_type: "CreateVideo", inputs: { images: ["10", 0], fps: o.fps } },
    "12": { class_type: "SaveVideo", inputs: { video: ["11", 0], filename_prefix: o.prefijo ?? "nexus-lab/animar", format: "mp4", "format.codec": "h264" } },
  };
}

const I = (d: number, min: number, max: number, step: number) => ["INT", { default: d, min, max, step }];

/**
 * Esquema de REFERENCIA (formato /object_info) de todos los nodos de la plantilla, construido de los esquemas verificados. Sirve para el
 * ComfyUI FALSO de las pruebas y para documentar; en producción se valida contra el /object_info real. `combos` rellena las listas
 * dependientes de lo instalado (modelos e imágenes).
 */
export function esquemaImagenAVideo(combos: { unet?: string[]; clip?: string[]; vae?: string[]; imagen?: string[] } = {}): Record<string, unknown> {
  const base = esquemasObjectInfo({
    UNETLoader: { unet_name: combos.unet ?? [] }, CLIPLoader: { clip_name: combos.clip ?? [] }, VAELoader: { vae_name: combos.vae ?? [] }, LoadImage: { image: combos.imagen ?? ["ejemplo.png"] },
  });
  return {
    ...base,
    WanImageToVideo: {
      input: {
        required: { positive: ["CONDITIONING"], negative: ["CONDITIONING"], vae: ["VAE"], width: I(832, 16, 16384, 16), height: I(480, 16, 16384, 16), length: I(81, 1, 16384, 4), batch_size: I(1, 1, 4096, 1) },
        optional: { clip_vision_output: ["CLIP_VISION_OUTPUT"], start_image: ["IMAGE"], ref_pad_image: ["IMAGE"] },
      },
      output: ["CONDITIONING", "CONDITIONING", "LATENT"], output_name: ["positive", "negative", "latent"], output_node: false, category: "model/conditioning/wan", python_module: "comfy_extras.nodes_wan",
    },
    CreateVideo: {
      input: { required: { images: ["IMAGE"], fps: ["FLOAT", { default: 30, min: 1, max: 120, step: 1 }] }, optional: { audio: ["AUDIO"] } },
      output: ["VIDEO"], output_name: ["VIDEO"], output_node: false, category: "video", python_module: "comfy_extras.nodes_video",
    },
    SaveVideo: {
      // `format` es un DynamicCombo V3: [«COMFY_DYNAMICCOMBO_V3», { options: [{ key, inputs }] }] (comfy_api/latest/_io.py `DynamicCombo.as_dict`).
      input: { required: { video: ["VIDEO"], filename_prefix: ["STRING", { default: "video/ComfyUI" }], format: ["COMFY_DYNAMICCOMBO_V3", { options: [{ key: "auto", inputs: {} }, { key: "mp4", inputs: {} }] }] } },
      output: [], output_name: [], output_node: true, category: "image/video", python_module: "comfy_extras.nodes_video",
    },
  };
}

/** Valida el grafo contra el /object_info (real o de referencia). La clave plana «format.codec» del DynamicCombo se acepta (solo avisa). */
export function validarGrafoImagenAVideo(grafo: GrafoImagenAVideo, esquema: Record<string, unknown> | undefined): ResultadoValidacionGrafo {
  return validarGrafoAntesDeEnviar(grafo, esquema);
}
