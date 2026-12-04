/*
 * Fase 12: detección de cortes de escena y planificación adaptativa de vídeos largos.
 *
 * Qué hace: (1) detecta cortes de escena con ffmpeg real (filtro select='gt(scene,U)' + showinfo)
 * y parsea los tiempos; (2) planLongVideo divide la duración en fragmentos que prefieren cortar en
 * los cortes de escena, respetan el máximo de fotogramas del modelo (regla 4k+1, vía planSegments
 * reutilizado) y añaden solapamiento SOLO cuando el fragmento continúa la misma escena.
 * Cada fragmento lleva semilla, modelo, versión, referencias y tramo de audio.
 *
 * Integración: reutiliza lib/lab/video/fragmentos.ts (planSegments) y lib/lab/video/ffmpeg.ts (Exec).
 * Debe conectarse a la cola de Nexusjutsu y a reanudar.ts para persistir el estado.
 *
 * NO VERIFICADO: vídeos de 5 minutos. Las pruebas solo cubren ~12 s sintéticos en CPU y aritmética
 * de planificación para duraciones largas (sin generación con modelo ni GPU). El perfil de memoria
 * (factores 0.5/0.75/1) es una heurística sin medir en hardware real.
 * La detección de escena por umbral puede fallar con fundidos lentos o cortes suaves.
 */
import { localPath } from "../video/ffmpeg.ts";
import type { Exec } from "../video/ffmpeg.ts";
import { planSegments } from "../video/fragmentos.ts";
import type { VideoSegment } from "../video/fragmentos.ts";

export const DEFAULT_SCENE_THRESHOLD = 0.3;

export function detectCutsArgs(input: string, threshold = DEFAULT_SCENE_THRESHOLD): string[] {
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold >= 1) throw new RangeError("El umbral de escena debe estar entre 0 y 1 (exclusivo).");
  return ["-hide_banner", "-nostats", "-i", localPath(input), "-vf", `select='gt(scene,${threshold})',showinfo`, "-an", "-f", "null", "-"];
}

/** Extrae los pts_time de las líneas de showinfo (stderr de ffmpeg), ordenados y sin duplicados. */
export function parseShowinfoCuts(stderr: string): number[] {
  const out: number[] = [];
  for (const line of stderr.split(/\r?\n/)) {
    if (!line.includes("showinfo")) continue;
    const m = /pts_time:\s*([0-9]+(?:\.[0-9]+)?)/.exec(line);
    if (m) out.push(Number(m[1]));
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

export async function detectSceneCuts(exec: Exec, input: string, threshold = DEFAULT_SCENE_THRESHOLD, ffmpeg = "ffmpeg"): Promise<number[]> {
  const r = await exec(ffmpeg, detectCutsArgs(input, threshold));
  if (r.code !== 0) throw new Error(`ffmpeg falló al detectar cortes de escena: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  return parseShowinfoCuts(r.stderr);
}

export type MemoryProfile = "bajo" | "medio" | "alto";
const MEMORY_FACTOR: Record<MemoryProfile, number> = { bajo: 0.5, medio: 0.75, alto: 1 };

export interface ModelLimits {
  model: string;
  version: string;
  maxFrames: number;
  /** Paso de la regla 1+k*m. Por defecto 4. */
  frameMultiple?: number;
  /** Solapamiento (fotogramas) cuando un fragmento continúa la misma escena. Por defecto 8. */
  overlapFrames?: number;
}

export interface LongVideoInput {
  duration: number;
  fps: number;
  /** Cortes de escena en segundos. */
  cuts: number[];
  modelLimits: ModelLimits;
  memoryProfile: MemoryProfile;
  baseSeed?: number;
  references?: string[];
  hasAudio?: boolean;
  /** Escenas más cortas que esto (fotogramas) se fusionan con la vecina. Por defecto medio segundo. */
  minSceneFrames?: number;
}

export interface LongFragment extends VideoSegment {
  sceneIndex: number;
  /** true si continúa la misma escena que el fragmento anterior (lleva solapamiento y referencia). */
  continuesScene: boolean;
  model: string;
  modelVersion: string;
  references: string[];
  /** Tramo de audio útil (sin el solapamiento). */
  audio: { present: boolean; startSec: number; endSec: number };
}

export interface LongVideoPlan {
  totalFrames: number;
  fps: number;
  effectiveMaxFrames: number;
  sceneBoundaries: number[];
  fragments: LongFragment[];
}

export function planLongVideo(input: LongVideoInput): LongVideoPlan {
  const { duration, fps, modelLimits: ml } = input;
  const m = ml.frameMultiple ?? 4;
  const overlap = ml.overlapFrames ?? 8;
  const factor = MEMORY_FACTOR[input.memoryProfile];
  if (factor === undefined) throw new RangeError("Perfil de memoria desconocido (use bajo, medio o alto).");
  if (!Number.isFinite(duration) || duration <= 0) throw new RangeError("La duración debe ser un número mayor que 0 s.");
  if (!Number.isFinite(fps) || fps <= 0) throw new RangeError("Los fotogramas por segundo deben ser un número mayor que 0.");
  const total = Math.round(duration * fps);
  if (total < 1) throw new RangeError("La duración es demasiado corta: no llega a un fotograma.");
  // Con perfil bajo se reduce el tamaño de fragmento; nunca por debajo de lo que permita avanzar (overlap + m + 1).
  const effMax = Math.max(Math.floor(ml.maxFrames * factor), overlap + m + 1);
  const minScene = input.minSceneFrames ?? Math.max(1, Math.round(fps / 2));

  const kept: number[] = [];
  let last = 0;
  for (const cf of [...new Set(input.cuts.map((c) => Math.round(c * fps)))].sort((a, b) => a - b)) {
    if (cf <= 0 || cf >= total) continue;
    if (cf - last >= minScene && total - cf >= minScene) { kept.push(cf); last = cf; }
  }
  const bounds = [0, ...kept, total];

  const fragments: LongFragment[] = [];
  for (let s = 0; s + 1 < bounds.length; s++) {
    const sceneStart = bounds[s];
    const len = bounds[s + 1] - sceneStart;
    const sub = planSegments({ durationSec: len / fps, fps, maxFramesPerSegment: effMax, overlapFrames: overlap, frameMultiple: m });
    const baseIndex = fragments.length;
    for (const seg of sub.segments) {
      const index = baseIndex + seg.index;
      const id = `frag-${String(index + 1).padStart(3, "0")}`;
      const startFrame = sceneStart + seg.startFrame;
      const endFrame = sceneStart + seg.endFrame;
      const continues = seg.index > 0;
      fragments.push({
        ...seg,
        id,
        index,
        startFrame,
        endFrame,
        reference: continues && seg.reference
          ? { ...seg.reference, fromSegmentId: `frag-${String(index).padStart(3, "0")}`, startFrame: sceneStart + seg.reference.startFrame, endFrame: sceneStart + seg.reference.endFrame }
          : null,
        checkpoint: { ...seg.checkpoint, seed: input.baseSeed === undefined ? null : input.baseSeed + index, params: { model: ml.model, modelVersion: ml.version } },
        sceneIndex: s,
        continuesScene: continues,
        model: ml.model,
        modelVersion: ml.version,
        references: [...(input.references ?? [])],
        audio: { present: input.hasAudio ?? false, startSec: (startFrame + seg.overlapFrames) / fps, endSec: endFrame / fps },
      });
    }
  }
  return { totalFrames: total, fps, effectiveMaxFrames: effMax, sceneBoundaries: bounds, fragments };
}
