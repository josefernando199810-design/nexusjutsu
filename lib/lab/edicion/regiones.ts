// Fase 10 (prioridad 6) — Regiones independientes: cada región numerada lleva su propio prompt, prompt negativo, fuerza,
// referencias con papel (identidad/estilo/objeto), ventana temporal y máscara por fotogramas clave. Valida solapes
// (prioridad o fusión explícita), autorización de referencias (inyectada) y planifica por segmentos solo lo necesario.
// Depende al integrarse de: lib/lab/edicion/video.ts (mergeIntervals/complement, MAX_REGIONS), mascaras.ts (rasterizado)
// y del ejecutor por segmentos (lib/lab/video/fragmentos.ts) y ComfyUI (no incluidos aquí).
// Falta verificar: ejecución real con modelos/GPU; el solape espacial se calcula sobre máscaras rasterizadas que debe
// aportar quien integra (aquí solo hay pruebas con máscaras sintéticas).
import { mergeIntervals, complement, MAX_REGIONS, DEFAULT_MARGIN_SECONDS, validateMargin, REGION_TYPES, type TimeSegment, type RegionType } from "./video.ts";
import { rasterShape, shapeAt, validateKeyframes, union, type Keyframe, type Raster } from "./mascaras.ts";

export const REFERENCE_ROLES = ["identidad", "estilo", "objeto"] as const;
export type ReferenceRole = (typeof REFERENCE_ROLES)[number];
export type RegionReference = { id: string; role: ReferenceRole };

export type RegionSpec = {
  id: number;
  type: RegionType;
  prompt: string;
  negativePrompt?: string;
  /** Fuerza de la edición 0–1 (más alto = más cambio). */
  strength: number;
  references: RegionReference[];
  start: number;
  end: number;
  keyframes: Keyframe[];
  /** Mayor número gana en los píxeles compartidos. */
  priority: number;
  /** Regiones con el mismo grupo se fusionan explícitamente (unión de máscaras, mismo prompt combinado). */
  mergeGroup?: string;
};
export type RegionsAccess = { userId: string; canUseReference: (userId: string, referenceId: string) => boolean };

export const MAX_PROMPT_CHARS = 4000;
export function validateRegions(regions: RegionSpec[], duration: number, access: RegionsAccess): { errors: string[]; warnings: string[] } {
  const errors: string[] = [], warnings: string[] = [];
  if (!(duration > 0)) errors.push("La duración del vídeo no es válida.");
  if (!Array.isArray(regions)) return { errors: [...errors, "Las regiones deben ser una lista."], warnings };
  if (!regions.length) errors.push("Define al menos una región.");
  if (regions.length > MAX_REGIONS) errors.push(`Máximo ${MAX_REGIONS} regiones.`);
  const ids = new Set<number>();
  if (regions.length > MAX_REGIONS) return { errors, warnings };
  for (const r of regions) {
    if (typeof r !== "object" || r === null || !Array.isArray(r.references) || !Array.isArray(r.keyframes)) { errors.push("Una región tiene un formato no válido (referencias o fotogramas clave ausentes)."); continue; }
    const n = `Región ${r.id}`;
    if (ids.has(r.id)) errors.push(`${n} duplicada.`);
    ids.add(r.id);
    if (!REGION_TYPES.includes(r.type)) errors.push(`${n}: tipo no válido.`);
    if (typeof r.prompt !== "string" || !r.prompt.trim()) errors.push(`${n}: escribe un prompt.`);
    else if (r.prompt.length > MAX_PROMPT_CHARS) errors.push(`${n}: el prompt es demasiado largo (máx. ${MAX_PROMPT_CHARS} caracteres).`);
    if (r.negativePrompt !== undefined && (typeof r.negativePrompt !== "string" || r.negativePrompt.length > MAX_PROMPT_CHARS)) errors.push(`${n}: el prompt negativo debe ser texto de como máximo ${MAX_PROMPT_CHARS} caracteres.`);
    if (r.mergeGroup !== undefined && typeof r.mergeGroup !== "string") errors.push(`${n}: el grupo de fusión debe ser texto.`);
    if (!(typeof r.strength === "number" && r.strength >= 0 && r.strength <= 1)) errors.push(`${n}: la fuerza debe estar entre 0 y 1.`);
    if (!Number.isInteger(r.priority)) errors.push(`${n}: la prioridad debe ser un entero.`);
    if (!(r.start >= 0 && r.end > r.start && r.end <= duration)) errors.push(`${n}: el intervalo [${r.start}, ${r.end}] s debe estar dentro de la duración (${duration} s).`);
    const seen = new Set<string>();
    for (const ref of r.references) {
      if (typeof ref !== "object" || ref === null || typeof ref.id !== "string") { errors.push(`${n}: referencia con formato no válido.`); continue; }
      if (!REFERENCE_ROLES.includes(ref.role)) errors.push(`${n}: papel de referencia no válido (${ref.role}).`);
      if (seen.has(ref.id)) errors.push(`${n}: referencia ${ref.id} repetida.`);
      seen.add(ref.id);
      if (!access.canUseReference(access.userId, ref.id)) errors.push(`${n}: no tienes autorización para usar la referencia ${ref.id}.`);
    }
    if (r.references.filter((x) => x.role === "identidad").length > 1) errors.push(`${n}: solo se admite una referencia de identidad por región (evita mezclar identidades).`);
    for (const e of validateKeyframes(r.keyframes, duration)) errors.push(`${n}: ${e}`);
    for (const k of r.keyframes) if (typeof k === "object" && k !== null && (k.t < r.start - 1e-9 || k.t > r.end + 1e-9)) { errors.push(`${n}: hay fotogramas clave fuera de su ventana temporal.`); break; }
  }
  for (let i = 0; i < regions.length; i++) for (let j = i + 1; j < regions.length; j++) {
    const a = regions[i], b = regions[j];
    if (!(a.start < b.end && b.start < a.end)) continue;
    if (a.mergeGroup && a.mergeGroup === b.mergeGroup) { warnings.push(`Las regiones ${a.id} y ${b.id} se fusionan en el grupo «${a.mergeGroup}» donde coinciden.`); continue; }
    if (a.priority === b.priority) errors.push(`Las regiones ${a.id} y ${b.id} coinciden en el tiempo con la misma prioridad: asigna prioridades distintas o fúndelas en un grupo.`);
    else warnings.push(`Las regiones ${a.id} y ${b.id} coinciden en el tiempo; donde se solapen en pantalla gana la región ${a.priority > b.priority ? a.id : b.id} (mayor prioridad).`);
  }
  return { errors, warnings };
}

/** Mapa de propiedad de píxeles: por región, su máscara exclusiva tras aplicar prioridad. Un grupo de fusión actúa con la prioridad máxima de sus miembros y sus miembros comparten píxeles. */
export function resolveOverlaps(items: { id: number; priority: number; mergeGroup?: string; mask: Raster }[]): Map<number, Raster> {
  const groupMax = new Map<string, number>();
  for (const it of items) if (it.mergeGroup) groupMax.set(it.mergeGroup, Math.max(groupMax.get(it.mergeGroup) ?? -Infinity, it.priority));
  const eff = (it: { priority: number; mergeGroup?: string }) => (it.mergeGroup ? (groupMax.get(it.mergeGroup) as number) : it.priority);
  const levels = [...new Set(items.map(eff))].sort((a, b) => b - a);
  const out = new Map<number, Raster>();
  let taken: Raster | undefined; // píxeles ya reclamados por niveles superiores
  for (const lvl of levels) {
    const block = items.filter((x) => eff(x) === lvl);
    for (const it of block) {
      const t = taken;
      out.set(it.id, { ...it.mask, data: it.mask.data.map((v, k) => (v >= 128 && !(t && t.data[k] >= 128) ? v : 0)) });
    }
    for (const it of block) taken = taken ? union(taken, it.mask) : { ...it.mask, data: it.mask.data.slice() };
  }
  return out;
}
/** Píxeles donde dos máscaras se solapan (≥128 en ambas). */
export function overlapPixels(a: Raster, b: Raster): number {
  if (a.width !== b.width || a.height !== b.height) throw new Error("Las máscaras tienen distinta resolución.");
  let n = 0; for (let i = 0; i < a.data.length; i++) if (a.data[i] >= 128 && b.data[i] >= 128) n++; return n;
}

export type RegionTask = {
  regionId: number; prompt: string; negativePrompt: string; strength: number; references: RegionReference[]; priority: number; mergeGroup?: string;
};
export type RegionSlice = TimeSegment & { tasks: RegionTask[] };
export type RegionsPlan = { ok: true; slices: RegionSlice[]; segmentsToProcess: TimeSegment[]; segmentsToCopy: TimeSegment[]; warnings: string[]; originalPreserved: true };
export type RegionsPlanFailure = { ok: false; errors: string[]; warnings: string[] };
const round = (n: number) => Math.round(n * 1000) / 1000;

/** Plan por segmentos: parte la línea de tiempo en cortes donde cambia el conjunto de regiones activas y solo procesa ahí. */
export function planRegions(regions: RegionSpec[], duration: number, access: RegionsAccess, marginSeconds = DEFAULT_MARGIN_SECONDS): RegionsPlan | RegionsPlanFailure {
  const v = validateRegions(regions, duration, access);
  const m = validateMargin(marginSeconds); if (m) v.errors.push(m);
  if (v.errors.length) return { ok: false, ...v };
  const win = regions.map((r) => ({ r, s: round(Math.max(0, r.start - marginSeconds)), e: round(Math.min(duration, r.end + marginSeconds)) }));
  const cuts = [...new Set(win.flatMap((w) => [w.s, w.e]))].sort((a, b) => a - b);
  const slices: RegionSlice[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const s = cuts[i], e = cuts[i + 1];
    const active = win.filter((w) => w.s <= s && w.e >= e).map((w) => w.r).sort((a, b) => b.priority - a.priority || a.id - b.id);
    if (!active.length) continue;
    const tasks: RegionTask[] = active.map((r) => ({
      regionId: r.id, prompt: r.prompt.trim(), negativePrompt: r.negativePrompt?.trim() ?? "", strength: r.strength,
      references: r.references.map((x) => ({ ...x })), priority: r.priority, ...(r.mergeGroup ? { mergeGroup: r.mergeGroup } : {}),
    }));
    const prev = slices[slices.length - 1];
    if (prev && prev.end === s && prev.tasks.map((t) => t.regionId).join() === tasks.map((t) => t.regionId).join()) prev.end = e;
    else slices.push({ start: s, end: e, tasks });
  }
  const process = mergeIntervals(slices.map((x) => ({ start: x.start, end: x.end })));
  return { ok: true, slices, segmentsToProcess: process, segmentsToCopy: complement(process, duration), warnings: v.warnings, originalPreserved: true };
}

/** Máscaras exclusivas de las regiones activas en el instante t (rasterizadas a la resolución del vídeo). */
export function masksAtTime(regions: RegionSpec[], t: number, w: number, h: number): Map<number, Raster> {
  const active = regions.filter((r) => t >= r.start && t <= r.end);
  return resolveOverlaps(active.map((r) => ({ id: r.id, priority: r.priority, mergeGroup: r.mergeGroup, mask: rasterShape(w, h, shapeAt(r.keyframes, t)) })));
}
