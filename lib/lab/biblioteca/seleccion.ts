// Selección automática de LoRA por objetivo, estilo y etapa, con registro explicativo en español (Fase 6.5).
// Integración: el planificador de workflows pasaría aquí los candidatos de la biblioteca y aplicaría los pesos devueltos.
// Reglas: solo instalados + activado-automatico + compatibles; "solo-manual" nunca se elige solo; combinación limitada.
// Por verificar: vocabulario real de etiquetas de capacidad y calidad de los pesos con valoraciones reales.
import { checkCompatibility, type CompatTarget } from "./compatibilidad.ts";
import { effectiveMemoryMB, type Resource } from "./recurso.ts";

export type Style = "Auto" | "Live Action" | "Anime 2.5D" | "Animación 3D";
export type Stage = "base" | "refinado" | "detalle" | "ampliación";

export type WeightPolicy = { min: number; max: number; default: number; minEvidence: number; minRating: number };
export const DEFAULT_WEIGHT_POLICY: WeightPolicy = { min: 0.2, max: 1.2, default: 0.8, minEvidence: 3, minRating: 4 };

export type SelectionRequest = {
  goals: string[]; // p. ej. "piel realista", "anime 2.5D", "pocos pasos"
  style: Style;
  stage: Stage;
  maxCombine?: number; // por defecto 3
  weights?: Partial<WeightPolicy>;
};

export type Chosen = { resource: Resource; weight: number; reason: string };
export type Discarded = { resource: Resource; reason: string };
export type SelectionResult = { selected: Chosen[]; discarded: Discarded[]; log: string[] };

export function normalizeTag(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, "-");
}
const styleTag = (s: Style) => `estilo:${normalizeTag(s)}`;
const stageTag = (s: Stage) => `etapa:${normalizeTag(s)}`;

/** Peso interno acotado; solo se ajusta con evidencia registrada suficiente (valoraciones altas con peso conocido). */
export function resolveWeight(res: Resource, policy: WeightPolicy): { weight: number; note: string } {
  const clamp = (n: number) => Math.min(policy.max, Math.max(policy.min, n));
  const ev = res.tests.filter((t) => t.passed && typeof t.weight === "number" && Number.isFinite(t.weight) && (t.rating ?? 0) >= policy.minRating);
  if (ev.length < policy.minEvidence) {
    return { weight: clamp(policy.default), note: `peso ${clamp(policy.default)} por defecto (sin evidencia suficiente: ${ev.length}/${policy.minEvidence})` };
  }
  const mean = ev.reduce((a, t) => a + (t.weight as number), 0) / ev.length;
  const w = Math.round(clamp(mean) * 100) / 100;
  return { weight: w, note: `peso ${w} ajustado con ${ev.length} valoraciones registradas` };
}

const eligible = (r: Resource) => r.inventory === "instalado" || r.inventory === "verificado";
const usageText: Record<string, string> = {
  "solo-manual": "está en modo solo manual (solo se usa si lo eliges tú)",
  "en-evaluacion": "sigue en evaluación",
  "desactivado": "está desactivado",
  "incompatible": "está marcado como incompatible",
};

export function selectLoras(candidates: Resource[], target: CompatTarget, req: SelectionRequest): SelectionResult {
  const policy: WeightPolicy = { ...DEFAULT_WEIGHT_POLICY, ...req.weights };
  const max = Math.max(0, req.maxCombine ?? 3);
  const goals = req.goals.map(normalizeTag);
  const wantStyle = req.style === "Auto" ? null : styleTag(req.style);
  const wantStage = stageTag(req.stage);
  const discarded: Discarded[] = [];
  const log: string[] = [];
  const drop = (resource: Resource, reason: string) => { discarded.push({ resource, reason }); log.push(`Se descartó ${resource.name} porque ${reason.replace(/\.+$/, "")}.`); };

  type Scored = { r: Resource; score: number; matched: string[] };
  const pool: Scored[] = [];
  for (const r of candidates.filter((c) => c.kind === "lora")) {
    if (!eligible(r)) { drop(r, r.inventory === "faltante" ? "falta en el disco" : "no hay evidencia de que esté instalado"); continue; }
    if (r.usage !== "activado-automatico") { drop(r, usageText[r.usage] ?? "no está activado para uso automático"); continue; }
    const comp = checkCompatibility(r, target);
    if (!comp.compatible) {
      const why = comp.reasons.length ? comp.explanations.map((e) => e.motivo).join(" ") : "no se pudo verificar su compatibilidad";
      drop(r, `no es compatible: ${why}`); continue;
    }
    const caps = r.capabilities.map(normalizeTag);
    const stages = caps.filter((c) => c.startsWith("etapa:"));
    if (stages.length > 0 && !stages.includes(wantStage)) { drop(r, `no está pensado para la etapa de ${req.stage}`); continue; }
    const styles = caps.filter((c) => c.startsWith("estilo:"));
    if (wantStyle && styles.length > 0 && !styles.includes(wantStyle)) { drop(r, `es de otro estilo distinto de ${req.style}`); continue; }
    const matched = goals.filter((g) => caps.includes(g));
    const styleHit = wantStyle !== null && styles.includes(wantStyle);
    if (goals.length > 0 ? matched.length === 0 : !styleHit) { drop(r, "no aporta ninguna de las capacidades pedidas"); continue; }
    const score = matched.length * 2 + (styleHit ? 1 : 0) + (r.inventory === "verificado" ? 0.5 : 0);
    pool.push({ r, score, matched: styleHit && goals.length === 0 ? [wantStyle as string] : matched });
  }
  pool.sort((a, b) => b.score - a.score || a.r.id.localeCompare(b.r.id));

  const selected: Chosen[] = [];
  const covered = new Set<string>();
  for (const { r, matched } of pool) {
    const clash = selected.find((s) =>
      s.resource.conflictsWith.includes(r.id) || r.conflictsWith.includes(s.resource.id) ||
      (s.resource.architecture && r.architecture && s.resource.architecture !== r.architecture) ||
      (s.resource.baseModel && r.baseModel && s.resource.baseModel !== r.baseModel));
    if (clash) { drop(r, `no es compatible con ${clash.resource.name}, ya elegido`); continue; }
    const fresh = matched.filter((m) => !covered.has(m));
    if (selected.length > 0 && fresh.length === 0) { drop(r, "no aporta capacidades distintas de las ya cubiertas"); continue; }
    if (selected.length >= max) { drop(r, `se alcanzó el máximo de ${max} recursos combinados`); continue; }
    const mem = effectiveMemoryMB(r);
    const used = selected.reduce((a, s) => a + (effectiveMemoryMB(s.resource) ?? 0), 0);
    if (mem !== null && target.availableMemoryMB !== null && used + mem > target.availableMemoryMB) {
      drop(r, "sumado a los anteriores supera la memoria disponible"); continue;
    }
    fresh.forEach((m) => covered.add(m));
    const w = resolveWeight(r, policy);
    const reason = `aporta ${fresh.join(", ") || "las capacidades pedidas"} (${w.note})`;
    selected.push({ resource: r, weight: w.weight, reason });
    log.push(`Se usó ${r.name} porque ${reason}; está instalado, activo y es compatible.`);
  }
  if (selected.length === 0) log.push("No se eligió ningún LoRA automáticamente.");
  return { selected, discarded, log };
}

export type EquivalentProposal = { proposed: Resource | null; message: string };

/** Evita descargas redundantes: si falta `missing`, propone un recurso instalado equivalente (mismo tipo/arquitectura, capacidades cubiertas). */
export function proposeEquivalent(missing: Resource, installed: Resource[], target: CompatTarget): EquivalentProposal {
  const need = missing.capabilities.map(normalizeTag);
  const found = installed
    .filter((r) => r.id !== missing.id && r.kind === missing.kind && r.architecture === missing.architecture &&
      eligible(r) && r.usage === "activado-automatico" && need.every((c) => r.capabilities.map(normalizeTag).includes(c)) &&
      checkCompatibility(r, target).compatible)
    .sort((a, b) => Number(b.inventory === "verificado") - Number(a.inventory === "verificado") || a.id.localeCompare(b.id));
  if (found.length === 0) return { proposed: null, message: `No hay un recurso instalado equivalente a ${missing.name}; habría que descargarlo.` };
  return { proposed: found[0], message: `Ya tienes ${found[0].name}, que cubre lo mismo que ${missing.name}; no hace falta descargarlo.` };
}
