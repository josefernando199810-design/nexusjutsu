// Compatibilidad de un modelo con el equipo, selección automática y avisos de memoria.
import type { Compatibility, HardwareInfo, ModelEntry, Profile, ToolId } from "../contracts.ts";

export const LEVELS: Compatibility[] = ["incompatible", "not-recommended", "optimized", "compatible", "recommended"];
const rank = (c: Compatibility) => LEVELS.indexOf(c);
const gb = (mb: number) => `${(mb / 1024).toFixed(mb % 1024 === 0 ? 0 : 1).replace(".", ",")} GB`;

/** VRAM máxima entre las GPU NVIDIA; null si no hay ninguna NVIDIA, "unknown" si hay pero no se pudo leer su memoria. */
export function maxNvidiaVram(hardware: HardwareInfo): number | null | "unknown" {
  const nvidia = hardware.gpus.filter((g) => g.vendor === "nvidia");
  if (!nvidia.length) return null;
  const known = nvidia.map((g) => g.vramTotalMB).filter((v): v is number => typeof v === "number");
  return known.length ? Math.max(...known) : "unknown";
}

export function classify(model: ModelEntry, hardware: HardwareInfo | null): { compatibility: Compatibility; reason: string } {
  if (!hardware) return { compatibility: "not-recommended", reason: "No se pudo analizar tu equipo" };
  const estimate = model.estimatesSource.toLowerCase().startsWith("aproximación") ? " (estimación aproximada)" : "";
  const vram = maxNvidiaVram(hardware);
  if (vram === null) return { compatibility: "incompatible", reason: "Requiere una GPU NVIDIA con CUDA" };
  if (vram === "unknown") return { compatibility: "not-recommended", reason: "No se pudo leer la memoria de tu GPU NVIDIA" };

  let level: Compatibility;
  let reason: string;
  const ramRecommended = hardware.ramMB >= model.ramMinMB * 1.5;
  if (vram >= model.vramRecMB && ramRecommended) {
    level = "recommended";
    reason = `Tu GPU (${gb(vram)} de VRAM) y tu RAM (${gb(hardware.ramMB)}) superan lo recomendado: ${gb(model.vramRecMB)} de VRAM${estimate}`;
  } else if (vram >= model.vramRecMB) {
    level = "compatible";
    reason = `Tu GPU (${gb(vram)} de VRAM) cumple los ${gb(model.vramRecMB)} recomendados${estimate}; la RAM (${gb(hardware.ramMB)}) justa para un uso cómodo`;
  } else if (vram >= model.vramMinMB) {
    level = "optimized";
    reason = `Funcionará con optimizaciones (más lento): tu GPU tiene ${gb(vram)} de VRAM y el mínimo es ${gb(model.vramMinMB)}${estimate}`;
  } else if (vram >= 0.75 * model.vramMinMB) {
    level = "not-recommended";
    reason = `No recomendado: tu GPU tiene ${gb(vram)} de VRAM, algo por debajo del mínimo de ${gb(model.vramMinMB)}${estimate}; puede fallar o ir muy lento`;
  } else {
    level = "incompatible";
    reason = `Incompatible: necesita al menos ${gb(model.vramMinMB)} de VRAM${estimate} y tu GPU tiene ${gb(vram)}`;
  }
  if (hardware.ramMB < model.ramMinMB && level !== "incompatible") {
    level = LEVELS[rank(level) - 1];
    reason += `. Además tu RAM (${gb(hardware.ramMB)}) es inferior al mínimo de ${gb(model.ramMinMB)}, por lo que baja un nivel`;
  }
  return { compatibility: level, reason };
}

// ---------- selección automática ----------
export type PickResult = { id: string | null; explanation: string };
const usable = (c: Compatibility) => rank(c) >= rank("optimized");

export function pickModel(tool: ToolId, profile: Profile, hardware: HardwareInfo | null, installed: ModelEntry[]): PickResult {
  const candidates = installed.filter((m) => m.tasks.includes(tool)).map((m) => ({ m, c: classify(m, hardware).compatibility }));
  if (!candidates.length) return { id: null, explanation: "No hay ningún modelo instalado para esta herramienta. Descarga uno desde el Administrador de modelos." };

  type C = (typeof candidates)[number];
  const byQuality = (a: C, b: C) => b.m.quality - a.m.quality || b.m.speed - a.m.speed;
  const bySpeed = (a: C, b: C) => b.m.speed - a.m.speed || b.m.quality - a.m.quality;
  const byBalance = (a: C, b: C) => b.m.quality * b.m.speed - a.m.quality * a.m.speed || b.m.quality - a.m.quality;
  const tie = (a: C, b: C) => a.m.id.localeCompare(b.m.id); // desempate estable

  let pool: C[];
  let order: (a: C, b: C) => number;
  let how: string;
  if (profile === "auto") {
    pool = candidates.filter((x) => x.c === "recommended" || x.c === "compatible");
    order = byQuality;
    how = "la mejor calidad entre los modelos instalados que tu equipo mueve con holgura";
    if (!pool.length) { pool = candidates.filter((x) => x.c === "optimized"); how = "el de mejor calidad que tu equipo puede mover con optimizaciones (ninguno encaja con holgura)"; }
  } else {
    pool = candidates.filter((x) => usable(x.c));
    if (profile === "fast") { order = bySpeed; how = "el más rápido"; }
    else if (profile === "quality") { order = byQuality; how = "el de mayor calidad"; }
    else { order = byBalance; how = "el mejor equilibrio entre calidad y velocidad"; }
    how += " entre los instalados que tu equipo puede ejecutar";
  }
  if (!pool.length) return { id: null, explanation: "Ningún modelo instalado para esta herramienta funciona bien en tu equipo. Prueba a descargar uno más ligero." };
  const best = [...pool].sort((a, b) => order(a, b) || tie(a, b))[0];
  const note = best.c === "optimized" ? " (funcionará con optimizaciones, más lento)" : "";
  return { id: best.m.id, explanation: `Se eligió ${best.m.name}: ${how}${note}.` };
}

// ---------- avisos de memoria ----------
// Aproximación lineal documentada: el 60 % de la VRAM del modelo son pesos (fijos) y el 40 % es memoria de trabajo
// que crece de forma lineal con los píxeles y, en vídeo, con los fotogramas (segundos). Referencia: 1 megapíxel
// para imagen; 1280x720 y 5 s para vídeo. Es una estimación, no una medición.
const WEIGHTS_SHARE = 0.6;
const REF_IMAGE_PIXELS = 1024 * 1024;
const REF_VIDEO_PIXELS = 1280 * 720;
const REF_SECONDS = 5;

export type FitRequest = { resolution: { width: number; height: number } | number; seconds?: number };

/** `resolution` numérica = alto en píxeles con proporción 16:9. Sin `seconds` (o 0) se trata como imagen. */
export function estimateVramMB(model: ModelEntry, req: FitRequest, optimized: boolean): number {
  const { width, height } = typeof req.resolution === "number" ? { width: Math.round((req.resolution * 16) / 9), height: req.resolution } : req.resolution;
  const video = (req.seconds ?? 0) > 0;
  const load = ((width * height) / (video ? REF_VIDEO_PIXELS : REF_IMAGE_PIXELS)) * (video ? req.seconds! / REF_SECONDS : 1);
  const base = optimized ? model.vramMinMB : model.vramRecMB;
  return base * (WEIGHTS_SHARE + (1 - WEIGHTS_SHARE) * load);
}

export function checkFit(model: ModelEntry, req: FitRequest, hardware: HardwareInfo | null): string[] {
  if (!hardware) return ["No se pudo analizar tu equipo, así que no se puede comprobar si esta generación cabe en memoria."];
  const vram = maxNvidiaVram(hardware);
  if (vram === null) return ["No se detectó una GPU NVIDIA con CUDA: esta generación no podrá ejecutarse en tu equipo."];
  if (vram === "unknown") return ["No se pudo leer la memoria de tu GPU, así que no se puede comprobar si esta generación cabe."];
  const warnings: string[] = [];
  const need = estimateVramMB(model, req, true);
  if (need > vram) {
    const video = (req.seconds ?? 0) > 0;
    const height = typeof req.resolution === "number" ? req.resolution : req.resolution.height;
    // Con el mismo modelo, qué factor de carga cabe: weights + (1-weights)*k <= vram/vramMin  =>  k
    const kMax = Math.max(0, (vram / model.vramMinMB - WEIGHTS_SHARE) / (1 - WEIGHTS_SHARE));
    const kNow = (need / model.vramMinMB - WEIGHTS_SHARE) / (1 - WEIGHTS_SHARE);
    const tips: string[] = [];
    if (kMax > 0.05) {
      tips.push(`baja la resolución a unos ${Math.max(64, Math.floor((height * Math.sqrt(kMax / kNow)) / 16) * 16)} px de alto`);
      if (video) tips.push(`reduce la duración a unos ${Math.max(1, Math.floor(req.seconds! * (kMax / kNow)))} s`);
    }
    tips.push("usa un modelo más ligero");
    warnings.push(`Es probable que esta generación necesite unos ${gb(Math.round(need))} de VRAM (estimación) y tu GPU tiene ${gb(vram)}: puede fallar por falta de memoria. Prueba a: ${tips.join(", ")}.`);
  } else if (need > vram * 0.9) {
    warnings.push(`Esta generación estará muy al límite de tu VRAM (unos ${gb(Math.round(need))} estimados de ${gb(vram)}): puede ir más lenta o fallar. Si ocurre, baja la resolución o la duración.`);
  }
  return warnings;
}
