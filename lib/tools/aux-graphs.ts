// Grafos auxiliares pequeños: traducir la instrucción al inglés (Qwen local) y detectar personas en un vídeo
// (SAM 3.1). Se construyen con nodos core ya usados en las plantillas oficiales y en workflows/picture.
import type { ApiGraph } from "./graph.ts";
import { decodePng, maskStats } from "./media.ts";
import type { Size } from "./sizes.ts";

// ---------- traducción ----------
/** Modelos que pueden traducir, por orden de preferencia (INVENTARIO_MODELOS §6). */
export const TRANSLATORS = [
  { id: "qwen3.5-9b-w4a8", file: "qwen3.5_9b_w4a8_gptq.safetensors" },
  { id: "qwen3-vl-8b-int8", file: "qwen3vl_8b_int8_convrot.safetensors" },
  { id: "qwen3-vl-4b-fp8", file: "qwen3vl_4b_fp8_scaled.safetensors" },
] as const;
export const TRANSLATE_SYSTEM = "Translate the user's image or video prompt to English. Keep names, quoted dialogue and numbers unchanged. If it is already in English, return it unchanged. Output only the translation, with no preamble.";
export const TRANSLATION_OUTPUT = "nx_translation";

export function translationGraph(text: string, clipFile: string): ApiGraph {
  return {
    nx_clip: { class_type: "CLIPLoader", inputs: { clip_name: clipFile, type: "stable_diffusion", device: "default" }, _meta: { title: "Traductor (Qwen)" } },
    nx_translate: {
      class_type: "TextGenerate",
      inputs: { clip: ["nx_clip", 0], prompt: text, system_prompt: TRANSLATE_SYSTEM, max_length: 512, sampling_mode: "off", thinking: false, use_default_template: true, mtp: "off" },
      _meta: { title: "Traducir la instrucción al inglés" },
    },
    [TRANSLATION_OUTPUT]: { class_type: "PreviewAny", inputs: { source: ["nx_translate", 0] }, _meta: { title: "Traducción" } },
  };
}

/** Texto de la salida PreviewAny en /history. */
export function translationFromHistory(outputs: Record<string, unknown> | undefined): string | null {
  const text = (outputs?.[TRANSLATION_OUTPUT] as { text?: unknown } | undefined)?.text;
  const value = Array.isArray(text) ? text[0] : text;
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

// ---------- detección de personas ----------
export const MAX_PEOPLE = 6;
export type DetectionRequest = {
  generationId: string;
  video: string; // nombre en input/ de ComfyUI
  samFile: string;
  size: Size; // el mismo que usará SCAIL-2 (las máscaras deben coincidir píxel a píxel)
  seconds: number | null;
  samples: number[]; // fotogramas (del vídeo recortado) donde se guardan máscaras: el inicio de cada tramo
};

/**
 * SAM 3 sigue a cada persona («person») por todo el vídeo, igual que lo hará SCAIL-2, y guarda por persona su máscara
 * en los fotogramas de muestra, además de esos fotogramas. El orden de las personas es el de SAM 3 (`sort_by = none`).
 */
export function detectionGraph(request: DetectionRequest): ApiGraph {
  const prefix = (tag: string) => `nexusjutsu/${request.generationId}/${tag}`;
  const graph: ApiGraph = {
    nx_video: { class_type: "LoadVideo", inputs: { file: request.video }, _meta: { title: "Vídeo" } },
    nx_components: { class_type: "GetVideoComponents", inputs: { video: [request.seconds ? "nx_slice" : "nx_video", 0] } },
    nx_resize: {
      class_type: "ResizeImageMaskNode",
      inputs: { resize_type: "scale dimensions", "resize_type.width": request.size.width, "resize_type.height": request.size.height, "resize_type.crop": "center", scale_method: "area", input: ["nx_components", 0] },
      _meta: { title: "Mismo tamaño que la generación" },
    },
    nx_sam: { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: request.samFile } },
    nx_text: { class_type: "CLIPTextEncode", inputs: { text: "person", clip: ["nx_sam", 1] } },
    nx_track: {
      class_type: "SAM3_VideoTrack",
      inputs: { detection_threshold: 0.5, max_objects: MAX_PEOPLE, detect_interval: 1, images: ["nx_resize", 0], model: ["nx_sam", 0], conditioning: ["nx_text", 0] },
      _meta: { title: "Detectar personas (SAM 3)" },
    },
  };
  if (request.seconds) graph.nx_slice = { class_type: "Video Slice", inputs: { start_time: 0, duration: request.seconds, strict_duration: false, video: ["nx_video", 0] } };
  for (const frame of request.samples) {
    graph[`nx_frame_${frame}`] = { class_type: "ImageFromBatch", inputs: { batch_index: frame, length: 1, image: ["nx_resize", 0] } };
    graph[`nx_save_frame_${frame}`] = { class_type: "SaveImage", inputs: { filename_prefix: prefix(`frame_f${frame}`), images: [`nx_frame_${frame}`, 0] } };
  }
  for (let person = 0; person < MAX_PEOPLE; person++) {
    graph[`nx_mask_${person}`] = { class_type: "SAM3_TrackToMask", inputs: { track_data: ["nx_track", 0], object_indices: String(person) } };
    graph[`nx_mask_image_${person}`] = { class_type: "MaskToImage", inputs: { mask: [`nx_mask_${person}`, 0] } };
    for (const frame of request.samples) {
      graph[`nx_pick_${person}_${frame}`] = { class_type: "ImageFromBatch", inputs: { batch_index: frame, length: 1, image: [`nx_mask_image_${person}`, 0] } };
      graph[`nx_save_${person}_${frame}`] = { class_type: "SaveImage", inputs: { filename_prefix: prefix(`mask_p${person}_f${frame}`), images: [`nx_pick_${person}_${frame}`, 0] } };
    }
  }
  return graph;
}

export type DetectedPerson = {
  index: number; // índice de SAM 3 (el que se usa al generar)
  label: number; // número que ve el usuario (1, 2, 3…)
  frames: { frame: number; box: { x: number; y: number; width: number; height: number } | null; area: number; mask: string }[];
  firstFrameVisible: boolean;
};
export type Detection = { size: Size; seconds: number | null; samples: number[]; frameFiles: Record<number, string>; people: DetectedPerson[] };

/** Nombre normalizado de los archivos de la detección: frame_f0.png, mask_p1_f76.png. */
export function detectionName(name: string): string | null {
  const match = name.match(/^(frame_f\d+|mask_p\d+_f\d+)_\d+_\.png$/);
  return match ? `${match[1]}.png` : null;
}

/** Construye el resultado a partir de los PNG guardados. Una persona cuenta si su máscara tiene píxeles en alguna muestra. */
export function buildDetection(request: Pick<DetectionRequest, "size" | "seconds" | "samples">, files: Map<string, Buffer>): Detection {
  const people: DetectedPerson[] = [];
  const frameFiles: Record<number, string> = {};
  for (const frame of request.samples) if (files.has(`frame_f${frame}.png`)) frameFiles[frame] = `frame_f${frame}.png`;
  for (let index = 0; index < MAX_PEOPLE; index++) {
    const frames: DetectedPerson["frames"] = [];
    for (const frame of request.samples) {
      const name = `mask_p${index}_f${frame}.png`;
      const png = files.get(name);
      const decoded = png ? decodePng(png) : null;
      const stats = decoded ? maskStats(decoded) : { area: 0, box: null };
      frames.push({ frame, box: stats.box, area: stats.area, mask: name });
    }
    if (frames.some((item) => item.area > 0)) people.push({ index, label: people.length + 1, frames, firstFrameVisible: frames[0]?.area > 0 });
  }
  return { size: request.size, seconds: request.seconds, samples: request.samples, frameFiles, people };
}
