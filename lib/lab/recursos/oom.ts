// Clasificación de fallos de memoria y plan de reintentos (Fase 5.5).
// Qué hace: reconoce OOM de CUDA/PyTorch/ComfyUI frente a otros errores y decide el siguiente reintento: máx. 2, cada uno con
//   una estrategia más conservadora y no probada antes (sin bucles). NUNCA baja calidad solicitada (resolución, duración,
//   pasos, modelo) en silencio: si la única salida es bajarla, devuelve ask-user con opciones. Solo libera el motor propio.
// Al integrarse: lib/queue/ llamaría a planRetry tras un fallo; con `freeOwnEngine` pediría POST /free al motor propio y
//   volvería a medir el snapshot ANTES de llamar a planRetry. Si requiresEngineRestart, reiniciar solo con la cola vacía.
// Falta verificar: los textos reales de error en Windows/ComfyUI de la versión fijada (los patrones son los conocidos, simulados
//   en pruebas) y el comportamiento real de los flags.

import { evaluateStrategy, profileLabel, profileLevelRange, strategyLadder, type MemoryStrategy, type ProfileName, type ResolvedProfile, type ToolNeeds } from "./perfiles.ts";
import type { MemorySnapshot } from "./snapshot.ts";

export type FailureKind = "oom-vram" | "oom-ram" | "sysmem-fallback" | "other";
export type FailureClass = { kind: FailureKind; isOom: boolean };

const RAM_PATTERNS = [/DefaultCPUAllocator/i, /std::bad_alloc/i, /paging file is too small/i, /os error 1455/i, /\[enforce fail.*alloc/i];
const SYSMEM_PATTERNS = [/sysmem fallback/i, /system memory fallback/i, /shared (gpu )?memory fallback/i];
const VRAM_PATTERNS = [/CUDA out of memory/i, /Allocation on device/i, /torch\.(cuda\.)?OutOfMemoryError/i, /OutOfMemoryError/i, /not enough memory/i, /CUDA error: out of memory/i];

export function classifyFailure(message: string | null | undefined): FailureClass {
  const text = message ?? "";
  if (RAM_PATTERNS.some((p) => p.test(text))) return { kind: "oom-ram", isOom: true };
  if (SYSMEM_PATTERNS.some((p) => p.test(text))) return { kind: "sysmem-fallback", isOom: true };
  if (VRAM_PATTERNS.some((p) => p.test(text))) return { kind: "oom-vram", isOom: true };
  return { kind: "other", isOom: false };
}

export type QualityRequest = { width?: number; height?: number; frames?: number; steps?: number; model?: string };
export type Attempt = { strategy: MemoryStrategy; error: string };
export type RetryRequest = { requestedProfile: ProfileName; needs: ToolNeeds; quality: QualityRequest; dynamicVram?: boolean;
  resolvedProfile?: ResolvedProfile }; // perfil que resolvió el intento original; si falta y es "automatico", se infiere del nivel del primer intento
export type UserOption = { id: "close-other-apps" | "lower-resolution" | "shorter-duration" | "lighter-model" | "lower-precision" | "cancel"; label: string; lowersQuality: boolean };

export type RetryPlan =
  | { action: "retry"; attempt: number; strategy: MemoryStrategy; quality: QualityRequest; requiresEngineRestart: boolean; onlyWhenQueueEmpty: boolean;
      freeOwnEngine: true; killForeignProcesses: false; keepPartialResults: true; message: string }
  | { action: "ask-user"; reason: string; options: UserOption[]; freeOwnEngine: true; killForeignProcesses: false; keepPartialResults: true }
  | { action: "fail"; reason: string };

export const MAX_RETRIES = 2;

const strategyKey = (s: MemoryStrategy) => JSON.stringify({ j: s.perJobLevers, e: { ...s.engineFlags, reserveVramGB: 0 }, o: s.offloadsToRam });
const engineKey = (s: MemoryStrategy) => JSON.stringify(s.engineFlags);

function userOptions(quality: QualityRequest, precisionLabel?: string): UserOption[] {
  const options: UserOption[] = [{ id: "close-other-apps", label: "Cierra otras aplicaciones que usen la GPU o mucha memoria y reintenta (tu calidad no cambia).", lowersQuality: false }];
  if (precisionLabel) options.push({ id: "lower-precision", label: `${precisionLabel} (baja la precisión y puede bajar la calidad; solo si tú lo confirmas).`, lowersQuality: true });
  if (quality.width || quality.height) options.push({ id: "lower-resolution", label: "Reducir la resolución (baja la calidad; solo si tú lo confirmas).", lowersQuality: true });
  if ((quality.frames ?? 1) > 1) options.push({ id: "shorter-duration", label: "Acortar la duración o los fotogramas (baja la calidad; solo si tú lo confirmas).", lowersQuality: true });
  options.push({ id: "lighter-model", label: "Usar un modelo más ligero (cambia el resultado; solo si tú lo confirmas).", lowersQuality: true });
  options.push({ id: "cancel", label: "Cancelar. Se conservan los resultados parciales.", lowersQuality: false });
  return options;
}

const askUser = (reason: string, quality: QualityRequest, precisionLabel?: string): RetryPlan => ({
  action: "ask-user", reason, options: userOptions(quality, precisionLabel), freeOwnEngine: true, killForeignProcesses: false, keepPartialResults: true,
});

const changesPrecision = (s: MemoryStrategy) => s.perJobLevers.weightsPrecision !== "native" || s.engineFlags.fp8TextEnc;

function precisionLabel(s: MemoryStrategy): string {
  const parts: string[] = [];
  if (s.perJobLevers.weightsPrecision !== "native") parts.push(`la variante ${s.perJobLevers.weightsPrecision} de los pesos`);
  if (s.engineFlags.fp8TextEnc) parts.push("fp8 en el codificador de texto");
  return `Usar ${parts.join(" y ")}`;
}

// Perfil bajo el que se hizo el intento original: nunca uno más agresivo sin preguntar.
function effectiveProfile(history: Attempt[], request: RetryRequest): ResolvedProfile {
  if (request.resolvedProfile) return request.resolvedProfile;
  if (request.requestedProfile !== "automatico") return request.requestedProfile;
  return history[0].strategy.level <= profileLevelRange("maxima-calidad-segura").maxLevel ? "maxima-calidad-segura" : "equilibrado";
}

function retryMessage(attempt: number, s: MemoryStrategy, profile: ResolvedProfile): string {
  const head = `Se agotó la memoria. Reintento ${attempt} de ${MAX_RETRIES} con una estrategia más conservadora`;
  const tail = "Resolución, duración, pasos y modelo no cambian; se conservan los resultados parciales.";
  if (!changesPrecision(s)) return `${head}; la calidad solicitada no cambia. ${tail}`;
  const what = precisionLabel(s).replace(/^Usar /, "");
  return `${head}: se usa ${what}, permitido por el perfil ${profileLabel(profile)} (decisión del perfil elegido; puede afectar a la precisión). ${tail}`;
}

// `history` = intentos ya fallidos (el primero incluido). `snapshot` debe medirse DESPUÉS de liberar el motor propio.
export function planRetry(history: Attempt[], snapshot: MemorySnapshot, request: RetryRequest): RetryPlan {
  const last = history[history.length - 1];
  if (!last) return { action: "fail", reason: "No hay un intento previo que reintentar." };
  const failure = classifyFailure(last.error);
  if (!failure.isOom) return { action: "fail", reason: "El fallo no parece de memoria; no se reintenta automáticamente." };
  const retriesDone = history.length - 1;
  if (retriesDone >= MAX_RETRIES) return askUser(`Ya se hicieron ${MAX_RETRIES} reintentos automáticos y sigue sin caber en la memoria.`, request.quality);

  const tried = new Set(history.map((a) => strategyKey(a.strategy)));
  const maxLevel = Math.max(...history.map((a) => a.strategy.level));
  const minRam = Math.min(...history.map((a) => a.strategy.estimatedRamMB));
  const options = { dynamicVram: request.dynamicVram };
  const profile = effectiveProfile(history, request);
  const range = profileLevelRange(profile);
  const eligible = strategyLadder(request.needs, snapshot, options).filter((s) => {
    if (tried.has(strategyKey(s))) return false;
    if (failure.kind === "oom-ram") { if (s.estimatedRamMB >= minRam) return false; } // no empeorar la RAM
    else if (s.level <= maxLevel) return false; // solo más conservadoras
    return evaluateStrategy(snapshot, request.needs, s, 1, options).fits;
  });
  const next = eligible.find((s) => s.level >= range.minLevel && s.level <= range.maxLevel);
  if (!next) {
    // Lo que queda fuera del perfil solo se ofrece como opción explícita, nunca se aplica en silencio.
    const outside = eligible.find((s) => s.level > range.maxLevel && changesPrecision(s));
    if (outside) return askUser(`Dentro del perfil «${profileLabel(profile)}» no queda una estrategia más conservadora que quepa; la única salida restante cambia la precisión.`, request.quality, precisionLabel(outside));
    return askUser("No queda una estrategia de memoria más conservadora que quepa sin bajar la calidad.", request.quality);
  }
  // Cada reintento reserva algo más de VRAM para el sistema.
  const strategy: MemoryStrategy = { ...next, engineFlags: { ...next.engineFlags, reserveVramGB: next.engineFlags.reserveVramGB + 0.5 * (retriesDone + 1) } };
  return {
    action: "retry", attempt: retriesDone + 1, strategy, quality: { ...request.quality },
    requiresEngineRestart: engineKey({ ...strategy, engineFlags: { ...strategy.engineFlags, reserveVramGB: 0 } } as MemoryStrategy) !== engineKey({ ...last.strategy, engineFlags: { ...last.strategy.engineFlags, reserveVramGB: 0 } } as MemoryStrategy),
    onlyWhenQueueEmpty: true, freeOwnEngine: true, killForeignProcesses: false, keepPartialResults: true,
    message: retryMessage(retriesDone + 1, strategy, profile),
  };
}
