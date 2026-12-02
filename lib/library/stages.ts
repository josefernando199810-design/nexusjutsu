import type { GenerationStage } from "../contracts.ts";
import type { NodeInfo } from "../progress.ts";

// Etapa de la biblioteca según el nodo que ComfyUI está ejecutando (títulos y clases de los workflows heredados).
export function stageForNode(node: NodeInfo | null): GenerationStage {
  if (!node) return "generating";
  const { title, classType } = node;
  if (/^(SAM3_|H3PeopleMask|H3MontagePeople|H3TrackCrops|H3TrackRoles|H3ClipShots)/.test(classType) || /\bSAM\b/.test(title)) return "detecting-people";
  if (classType === "TextGenerate" || /describ|caption/i.test(title)) return "analyzing";
  if (/Loader(Simple|ModelOnly)?$/.test(classType)) return "preparing-model";
  if (/^(VAEDecode|VHS_VideoCombine|SaveImage|SaveVideo|MiniMaxH3ChainAssemble)/.test(classType)) return "processing";
  return "generating";
}
