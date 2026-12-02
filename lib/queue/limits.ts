// Límites para invitados (fase 7), en settings.guestLimits. La administración no tiene límites.
// Se comprueban al crear, repetir y detectar personas (solo el número de trabajos en la cola en este último caso).
import type { Principal } from "../auth/principal.ts";
import type { GuestLimits } from "../contracts.ts";
import { HttpError } from "../http.ts";
import { allGenerations, isFinished } from "../library/generations.ts";
import { getSettings } from "../settings.ts";
import { isToolGeneration } from "../tools/runner.ts";
import type { Plan } from "../tools/bindings.ts";

const limited = (principal: Principal) => principal.role !== "admin";

async function guestLimits(principal: Principal): Promise<GuestLimits | null> {
  return limited(principal) ? (await getSettings()).guestLimits : null;
}

/** 429 si el invitado ya tiene el máximo de trabajos propios en espera o en curso (herramientas nuevas). */
export async function assertQueueRoom(principal: Principal) {
  const limits = await guestLimits(principal);
  if (!limits) return;
  const mine = (await allGenerations()).filter((item) => item.ownerId === principal.userId && isToolGeneration(item) && !isFinished(item)).length;
  if (mine >= limits.maxQueued) throw new HttpError(429, `Ya tienes ${mine} trabajos en la cola (máximo ${limits.maxQueued}). Espera a que terminen.`);
}

/**
 * Lo que se va a generar, tal como lo calcula el enlace del modelo (Plan) y, si el enlace no da el tamaño
 * (edición o ampliación que conservan la imagen original), el tamaño de la entrada por el factor de ampliación.
 */
export type Workload = { plan: Plan; input: { width: number; height: number } | null; upscaleFactor: number | null };

export function longSideOf(work: Workload): number | null {
  const size = work.plan.size ?? (work.input ? { width: work.input.width * (work.upscaleFactor ?? 1), height: work.input.height * (work.upscaleFactor ?? 1) } : null);
  return size ? Math.max(size.width, size.height) : null;
}

/** 400 con el máximo si la duración, el lado largo o los pasos superan los límites del invitado. */
export async function assertWithinLimits(principal: Principal, work: Workload) {
  const limits = await guestLimits(principal);
  if (!limits) return;
  const seconds = work.plan.seconds;
  if (limits.maxDurationSec !== null && seconds !== null && seconds > limits.maxDurationSec) {
    throw new HttpError(400, `El vídeo duraría ${format(seconds)} s y el máximo para invitados es ${limits.maxDurationSec} s. Acorta la duración.`);
  }
  const longSide = longSideOf(work);
  if (limits.maxLongSidePx !== null && longSide !== null && longSide > limits.maxLongSidePx) {
    throw new HttpError(400, `El resultado tendría ${longSide} px de lado largo y el máximo para invitados es ${limits.maxLongSidePx} px. Elige un formato, una calidad o una ampliación menores.`);
  }
  const steps = work.plan.steps;
  if (limits.maxSteps !== null && steps !== undefined && steps > limits.maxSteps) {
    throw new HttpError(400, `Con esta calidad el modelo usaría ${steps} pasos y el máximo para invitados es ${limits.maxSteps}. Elige una calidad más baja.`);
  }
}

const format = (seconds: number) => Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1).replace(".", ",");
