// Actualizaciones de recursos: registro de versiones, plan de actualización, promoción y vuelta atrás (Fase 6.7).
// Integración: el historial se guardaría con lib/store; la evaluación aislada la ejecutaría la cola (no se hace aquí).
// Garantía: nunca hay reemplazo automático de una versión probada; la anterior siempre se conserva.
// Por verificar: ejecución real de pruebas en entorno aislado (aquí solo se registra el estado).
import { checkCompatibility, type CompatResult, type CompatTarget } from "./compatibilidad.ts";
import { transition, type UsageState } from "./estados.ts";
import { compareVersions, type Resource } from "./recurso.ts";

export type VersionStatus = "en-evaluacion" | "probada" | "anterior" | "rechazada";
export type VersionRecord = { version: string; registeredAt: string; status: VersionStatus; resource: Resource };
export type VersionHistory = {
  resourceId: string;
  versions: VersionRecord[];
  current: string | null; // versión probada en uso
  previous: string[]; // pila de versiones probadas anteriores (la última es a la que vuelve rollback)
};
export type Res<T> = ({ ok: true } & T) | { ok: false; error: string };

export const newHistory = (resourceId: string): VersionHistory => ({ resourceId, versions: [], current: null, previous: [] });

function setUsage(r: Resource, to: UsageState, ctx: { reverified?: boolean } = {}): Resource {
  if (r.usage === to) return r;
  const t = transition(r.usage, to, ctx);
  if (!t.ok) throw new Error(t.error);
  return { ...r, usage: to };
}
const mapVersion = (h: VersionHistory, v: string, f: (r: VersionRecord) => VersionRecord): VersionHistory =>
  ({ ...h, versions: h.versions.map((x) => (x.version === v ? f(x) : x)) });
const find = (h: VersionHistory, v: string) => h.versions.find((x) => x.version === v);

/** Registra una versión nueva (siempre en evaluación, nunca activa ni actual). */
export function registerVersion(h: VersionHistory, resource: Resource, at: string): Res<{ history: VersionHistory }> {
  if (resource.id !== h.resourceId) return { ok: false, error: "El recurso no corresponde a este historial." };
  if (find(h, resource.version)) return { ok: false, error: `La versión ${resource.version} ya está registrada.` };
  let r = resource;
  if (r.usage !== "en-evaluacion" && r.usage !== "incompatible") r = setUsage(r, "en-evaluacion");
  return { ok: true, history: { ...h, versions: [...h.versions, { version: r.version, registeredAt: at, status: "en-evaluacion", resource: r }] } };
}

export type UpdatePlan = {
  action: "sin-novedad" | "evaluar" | "rechazar";
  isolated: boolean; // la evaluación se hace aislada
  replacesCurrent: false; // siempre falso: nunca se reemplaza automáticamente
  compat: CompatResult | null;
  history: VersionHistory;
  message: string;
};

export function planUpdate(h: VersionHistory, candidate: Resource, target: CompatTarget, at: string): UpdatePlan {
  const base = { isolated: true as const, replacesCurrent: false as const };
  const cur = h.current ? find(h, h.current) : undefined;
  if (cur && compareVersions(candidate.version, cur.version) <= 0) {
    return { ...base, action: "sin-novedad", compat: null, history: h, message: `La versión ${candidate.version} no es más nueva que la probada (${cur.version}).` };
  }
  const compat = checkCompatibility(candidate, target);
  let r = candidate;
  if (compat.verdict === "incompatible") {
    if (r.usage !== "incompatible") r = setUsage(r, "incompatible");
  } else if (r.usage !== "en-evaluacion") r = setUsage(r, "en-evaluacion", { reverified: compat.compatible });
  const reg = registerVersion(h, r, at);
  if (!reg.ok) return { ...base, action: "sin-novedad", compat, history: h, message: reg.error };
  if (compat.verdict === "incompatible") {
    const history = { ...reg.history, versions: reg.history.versions.map((x) => (x.version === r.version ? { ...x, status: "rechazada" as const } : x)) };
    return { ...base, action: "rechazar", compat, history, message: `La versión ${r.version} no es compatible: ${compat.explanations.map((e) => e.motivo).join(" ")} Se conserva ${cur?.version ?? "la actual"}.` };
  }
  return {
    ...base, action: "evaluar", compat, history: reg.history,
    message: `Versión ${r.version} registrada en evaluación, en entorno aislado.${cur ? ` Se sigue usando la probada ${cur.version} hasta que confirmes el cambio.` : ""}`,
  };
}

/** Promueve una versión en evaluación a actual. Exige confirmación explícita y al menos una prueba superada. */
export function promote(h: VersionHistory, version: string, confirmedBy: string, target: CompatTarget): Res<{ history: VersionHistory }> {
  if (!confirmedBy.trim()) return { ok: false, error: "La promoción requiere confirmación explícita del usuario." };
  const rec = find(h, version);
  if (!rec) return { ok: false, error: `No existe la versión ${version}.` };
  if (rec.status !== "en-evaluacion") return { ok: false, error: `Solo se promueve una versión en evaluación (estado: ${rec.status}).` };
  if (!rec.resource.tests.some((t) => t.passed)) return { ok: false, error: "No hay ninguna prueba superada registrada para esta versión." };
  const compat = checkCompatibility(rec.resource, target);
  if (!compat.compatible) return { ok: false, error: "No se puede promover: la compatibilidad no está verificada o falla." };
  let next = mapVersion(h, version, (x) => ({ ...x, status: "probada", resource: setUsage(x.resource, "activado-automatico", { reverified: true }) }));
  const previous = [...h.previous];
  if (h.current) {
    previous.push(h.current);
    next = mapVersion(next, h.current, (x) => ({ ...x, status: "anterior", resource: setUsage(x.resource, "solo-manual") }));
  }
  return { ok: true, history: { ...next, current: version, previous } };
}

/** Vuelve a la versión probada anterior conservando la retirada (queda en evaluación). */
export function rollback(h: VersionHistory, target: CompatTarget): Res<{ history: VersionHistory; restored: string }> {
  if (!h.current || h.previous.length === 0) return { ok: false, error: "No hay versión anterior a la que volver." };
  const restored = h.previous[h.previous.length - 1];
  const rec = find(h, restored);
  if (!rec) return { ok: false, error: "La versión anterior ya no está en el historial." };
  if (!checkCompatibility(rec.resource, target).compatible) return { ok: false, error: `La versión anterior ${restored} ya no es compatible con el entorno actual.` };
  const retired = h.current;
  let next = mapVersion(h, retired, (x) => ({ ...x, status: "en-evaluacion", resource: setUsage(x.resource, "en-evaluacion") }));
  next = mapVersion(next, restored, (x) => ({ ...x, status: "probada", resource: setUsage(x.resource, "activado-automatico") }));
  return { ok: true, restored, history: { ...next, current: restored, previous: h.previous.slice(0, -1) } };
}
