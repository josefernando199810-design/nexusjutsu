// Límites para invitados (fase 7), en settings.guestLimits. La administración no tiene límites.
// Se comprueban al crear, repetir y detectar personas (solo el número de trabajos en la cola en este último caso).
// Además (revisión de seguridad): tope de subida y cuota de almacenamiento por invitado.
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import { ownerFolder } from "../auth/ownership.ts";
import type { Principal } from "../auth/principal.ts";
import type { GuestLimits } from "../contracts.ts";
import { HttpError } from "../http.ts";
import { allGenerations, isFinished, libraryDir } from "../library/generations.ts";
import { dataDir } from "../store/index.ts";
import { getSettings } from "../settings.ts";
import { isToolGeneration } from "../tools/runner.ts";
import type { Plan } from "../tools/bindings.ts";

const limited = (principal: Principal) => principal.role !== "admin";

async function guestLimits(principal: Principal): Promise<GuestLimits | null> {
  return limited(principal) ? (await getSettings()).guestLimits : null;
}

/**
 * 429 si el invitado ya tiene el máximo de trabajos propios sin terminar: en espera, en curso o creándose (un trabajo que
 * se está creando es "pending" y aún no lleva params.engine; un invitado no tiene otros registros a medias, porque el
 * registro manual es solo de administración y el modo clásico también).
 */
export async function assertQueueRoom(principal: Principal) {
  const limits = await guestLimits(principal);
  if (!limits) return;
  const mine = (await allGenerations()).filter((item) => item.ownerId === principal.userId && !isFinished(item) && (isToolGeneration(item) || item.stage === "pending")).length;
  if (mine >= limits.maxQueued) throw new HttpError(429, `Ya tienes ${mine} trabajos en la cola (máximo ${limits.maxQueued}). Espera a que terminen.`);
}

// Un cerrojo por dueño (en globalThis: Proxy y las rutas pueden empaquetarse aparte) para que comprobar el hueco en la
// cola y crear el registro sean una sola operación: sin él, varias peticiones a la vez pasaban todas la comprobación.
const locks = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.queue-locks")] ??= new Map()) as Map<string, Promise<void>>;

/**
 * Reserva el turno del dueño: devuelve la función que lo libera. Entre medias hay que comprobar assertQueueRoom y crear la
 * generación (stage "pending"), que desde ese momento ya cuenta. La administración no tiene límites ni espera.
 */
export async function lockQueue(principal: Principal): Promise<() => void> {
  if (!limited(principal) || !principal.userId) return () => {};
  const key = principal.userId;
  const previous = locks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const chained = previous.then(() => current);
  locks.set(key, chained);
  await previous;
  return () => {
    release();
    if (locks.get(key) === chained) locks.delete(key);
  };
}

/** Comprobar el hueco y crear, sin que otra petición del mismo dueño se cuele entre medias. */
export async function withQueueRoom<T>(principal: Principal, create: () => Promise<T>): Promise<T> {
  const unlock = await lockQueue(principal);
  try {
    await assertQueueRoom(principal);
    return await create();
  } finally {
    unlock();
  }
}

// ---------- disco ----------
/** Tope de una subida de invitado (maxUploadMB); la administración usa el general de cada ruta. */
export async function uploadLimit(principal: Principal, general: number): Promise<number> {
  const limits = await guestLimits(principal);
  return limits ? Math.min(general, limits.maxUploadMB * 1024 * 1024) : general;
}

// Lo que ocupa usuarios/<id> (biblioteca y personajes) se calcula recorriendo las carpetas; se guarda 30 s por dueño.
const USAGE_TTL = 30_000;
const usage = ((globalThis as { [key: symbol]: unknown })[Symbol.for("nexusjutsu.storage-usage")] ??= new Map()) as Map<string, { at: number; bytes: number }>;

async function folderBytes(path: string): Promise<number> {
  let total = 0;
  const entries = await readdir(path, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) total += await folderBytes(child);
    else if (entry.isFile()) total += (await stat(child).catch(() => ({ size: 0 }))).size;
  }
  return total;
}

export async function storageBytes(userId: string, now = Date.now()): Promise<number> {
  const cached = usage.get(userId);
  if (cached && now - cached.at < USAGE_TTL) return cached.bytes;
  const folder = ownerFolder({ ownerId: userId });
  const bytes = (await folderBytes(join(await libraryDir(), ...folder))) + (await folderBytes(join(dataDir(), "characters", ...folder)));
  usage.set(userId, { at: now, bytes });
  return bytes;
}

/** 507 si el invitado ya ocupa su cuota (maxStorageGB). Se comprueba al crear trabajos y al subir fotos. */
export async function assertStorageRoom(principal: Principal) {
  const limits = await guestLimits(principal);
  if (!limits || limits.maxStorageGB === null || !principal.userId) return;
  const used = await storageBytes(principal.userId);
  if (used >= limits.maxStorageGB * 1024 ** 3) {
    throw new HttpError(507, `Has llegado al máximo de almacenamiento para invitados (${formatGB(limits.maxStorageGB)} GB). Borra algunas generaciones o personajes para seguir.`);
  }
}

const formatGB = (value: number) => String(value).replace(".", ",");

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
