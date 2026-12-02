// Entradas de ejemplo para cada pareja herramienta–modelo enlazada. Las usan las pruebas y
// tools/workflows/bind_samples.ts (que genera los grafos enlazados que GitHub Actions envía a un ComfyUI real).
import type { ModelEntry, ToolId } from "../contracts.ts";
import { detectionGraph, translationGraph, TRANSLATORS } from "./aux-graphs.ts";
import { BINDINGS, type BindInput } from "./bindings.ts";
import type { ApiGraph } from "./graph.ts";

export const SAMPLE_FILES = { image: "nexusjutsu/muestra-imagen.png", video: "nexusjutsu/muestra-video.mp4", audio: "nexusjutsu/muestra-audio.mp3", mask: "nexusjutsu/muestra-mascara.png" };

export function sampleInput(tool: ToolId, model: Pick<ModelEntry, "id" | "files">, overrides: Partial<BindInput> = {}): BindInput {
  const files: Record<string, string[]> = { image: [SAMPLE_FILES.image], video: [SAMPLE_FILES.video], person: [SAMPLE_FILES.image], character: [SAMPLE_FILES.image], audio: [SAMPLE_FILES.audio] };
  if (tool === "image-outfit") files.outfit = [SAMPLE_FILES.image];
  return {
    generationId: "00000000-0000-4000-8000-000000000000", tool, prompt: "a woman in a red coat walking in the rain", negativePrompt: "blurry", files,
    format: "16:9", quality: "standard", durationSeconds: tool.includes("video") || ["motion-transfer", "character-swap", "multi-character-swap", "music-to-dance"].includes(tool) ? 5 : null,
    seed: 1234, batch: 1, modelFiles: model.files, options: {}, media: { frames: 150, fps: 30, seconds: 5, width: 1280, height: 720 }, imageSize: { width: 1024, height: 768 },
    ...overrides,
  };
}

/** Todas las combinaciones enlazadas (más variantes interesantes) con su nombre de archivo. */
export function sampleCases(catalog: ModelEntry[]): { name: string; tool: ToolId; model: ModelEntry; input: BindInput }[] {
  const cases: { name: string; tool: ToolId; model: ModelEntry; input: BindInput }[] = [];
  for (const [modelId, binding] of Object.entries(BINDINGS)) {
    const model = catalog.find((item) => item.id === modelId);
    if (!model) continue;
    for (const tool of binding.tools) cases.push({ name: `${tool}__${modelId}`, tool, model, input: sampleInput(tool, model) });
  }
  const scail = catalog.find((item) => item.id === "scail-2-int8");
  if (scail) {
    cases.push({ name: "multi-character-swap__scail-2-int8__3-tramos-mascara", tool: "multi-character-swap", model: scail, input: sampleInput("multi-character-swap", scail, { durationSeconds: 8, media: { frames: 240, fps: 30, seconds: 8, width: 1280, height: 720 }, options: { personMasks: [SAMPLE_FILES.mask, SAMPLE_FILES.mask, SAMPLE_FILES.mask, SAMPLE_FILES.mask], fixedSize: { width: 896, height: 512 } } }) });
    cases.push({ name: "motion-transfer__scail-2-int8__animacion-sin-audio", tool: "motion-transfer", model: scail, input: sampleInput("motion-transfer", scail, { options: { replaceMode: false, keepAudio: false } }) });
  }
  const flux = catalog.find((item) => item.id === "flux-2-klein-4b-fp8");
  if (flux) cases.push({ name: "image-to-image__flux-2-klein-4b-fp8__9x16-lote", tool: "image-to-image", model: flux, input: sampleInput("image-to-image", flux, { format: "9:16", batch: 2 }) });
  const esrgan = catalog.find((item) => item.id === "real-esrgan-x4plus");
  if (esrgan) cases.push({ name: "image-upscale__real-esrgan-x4plus__x2", tool: "image-upscale", model: esrgan, input: sampleInput("image-upscale", esrgan, { options: { upscaleFactor: 2 } }) });
  return cases;
}

/** Grafos auxiliares de ejemplo (traducción y detección de personas). */
export function auxSamples(): { name: string; graph: ApiGraph }[] {
  return [
    { name: "aux__traducir__qwen3-vl-8b", graph: translationGraph("una mujer con abrigo rojo bajo la lluvia", TRANSLATORS[1].file) },
    { name: "aux__detectar-personas__sam3.1", graph: detectionGraph({ generationId: "00000000-0000-4000-8000-000000000000", video: SAMPLE_FILES.video, samFile: "sam3.1_multiplex_fp16.safetensors", size: { width: 896, height: 512 }, seconds: 5, samples: [0, 76] }) },
  ];
}
