// Estados de uso de un recurso, máquina de transiciones y motivo/remedio de cada incompatibilidad (Fase 6.4).
// Integración: la UI de biblioteca mostrará motivo y remedio; los conversores conocidos se inyectan (no se asume ninguno).
// Por verificar: lista real de conversores disponibles en Nexusjutsu (por defecto no hay ninguno registrado).

export const USAGE_STATES = ["activado-automatico", "solo-manual", "en-evaluacion", "desactivado", "incompatible"] as const;
export type UsageState = (typeof USAGE_STATES)[number];

const ALLOWED: Record<UsageState, UsageState[]> = {
  "activado-automatico": ["solo-manual", "en-evaluacion", "desactivado", "incompatible"],
  "solo-manual": ["activado-automatico", "en-evaluacion", "desactivado", "incompatible"],
  "en-evaluacion": ["activado-automatico", "solo-manual", "desactivado", "incompatible"],
  "desactivado": ["activado-automatico", "solo-manual", "en-evaluacion", "incompatible"],
  // Desde incompatible solo se sale a evaluación o desactivado; a "activo" hace falta nueva verificación.
  "incompatible": ["en-evaluacion", "desactivado", "activado-automatico", "solo-manual"],
};

export type TransitionResult = { ok: true; state: UsageState } | { ok: false; error: string };

/** `reverified` = existe una verificación de compatibilidad nueva y favorable posterior a la incompatibilidad. */
export function transition(from: UsageState, to: UsageState, ctx: { reverified?: boolean } = {}): TransitionResult {
  if (from === to) return { ok: false, error: `El recurso ya está en estado "${to}".` };
  if (!ALLOWED[from].includes(to)) return { ok: false, error: `Transición no válida: ${from} -> ${to}.` };
  if (from === "incompatible" && (to === "activado-automatico" || to === "solo-manual") && !ctx.reverified) {
    return { ok: false, error: "Un recurso incompatible no puede activarse sin una nueva verificación de compatibilidad." };
  }
  return { ok: true, state: to };
}
export const canTransition = (from: UsageState, to: UsageState, ctx: { reverified?: boolean } = {}): boolean =>
  transition(from, to, ctx).ok;

export type IncompatReason =
  | { kind: "arquitectura"; resource: string; target: string }
  | { kind: "modelo-base"; resource: string | null; target: string }
  | { kind: "version-nodo"; node: string; required: string; installed: string | null }
  | { kind: "formato-inseguro"; format: string }
  | { kind: "formato-no-soportado"; format: string; accepted: string[] }
  | { kind: "dependencia"; dependencyKind: "resource" | "node"; missing: string }
  | { kind: "memoria"; neededMB: number; availableMB: number }
  | { kind: "licencia-region"; region: string; detail?: string };

/** Conversor conocido. Solo se propone conversión si hay uno registrado para ese caso exacto. */
export type KnownConverter = { scope: "arquitectura" | "modelo-base" | "formato"; from: string; to: string; name: string };

export type ReasonText = { motivo: string; remedio: string };
const NO_CONV = "no hay conversión conocida";

function converterFor(converters: KnownConverter[], scope: KnownConverter["scope"], from: string, to: string): KnownConverter | undefined {
  return converters.find((c) => c.scope === scope && c.from === from && c.to === to);
}

export function describeIncompatibility(r: IncompatReason, converters: KnownConverter[] = []): ReasonText {
  switch (r.kind) {
    case "arquitectura": {
      const c = converterFor(converters, "arquitectura", r.resource, r.target);
      return {
        motivo: `Es de arquitectura ${r.resource} y el modelo usa ${r.target}.`,
        remedio: c ? `Puedes convertirlo con ${c.name}.` : `Busca una versión para ${r.target}; ${NO_CONV}.`,
      };
    }
    case "modelo-base": {
      const c = r.resource ? converterFor(converters, "modelo-base", r.resource, r.target) : undefined;
      return {
        motivo: `Se entrenó sobre ${r.resource ?? "un modelo base desconocido"} y el modelo usa ${r.target}.`,
        remedio: c ? `Puedes convertirlo con ${c.name}.` : `Elige una versión entrenada sobre ${r.target}; ${NO_CONV}.`,
      };
    }
    case "version-nodo":
      return {
        motivo: r.installed
          ? `Requiere el nodo ${r.node} ${r.required} o superior y está instalada la ${r.installed}.`
          : `Requiere el nodo ${r.node} ${r.required} o superior y no está instalado.`,
        remedio: `Actualiza o instala ${r.node} (versión ${r.required} o superior) y vuelve a verificar.`,
      };
    case "formato-inseguro": {
      return {
        motivo: `El formato ${r.format} puede ejecutar código al cargarse y no se abre por seguridad.`,
        remedio: `Busca la misma versión en formato safetensors; ${NO_CONV} que no exija cargar el archivo inseguro.`,
      };
    }
    case "formato-no-soportado": {
      const c = r.accepted.map((a) => converterFor(converters, "formato", r.format, a)).find(Boolean);
      return {
        motivo: `El formato ${r.format} no es compatible con este modelo (admite: ${r.accepted.join(", ") || "ninguno"}).`,
        remedio: c ? `Puedes convertirlo con ${c.name}.` : `Busca otro formato compatible; ${NO_CONV}.`,
      };
    }
    case "dependencia":
      return {
        motivo: r.dependencyKind === "node" ? `Falta el nodo ${r.missing}.` : `Falta el recurso ${r.missing}.`,
        remedio: `Instala ${r.missing} y vuelve a verificar la compatibilidad.`,
      };
    case "memoria":
      return {
        motivo: `Necesita unos ${r.neededMB} MB y hay ${r.availableMB} MB disponibles.`,
        remedio: "Libera memoria, cierra otras aplicaciones o elige un recurso más ligero.",
      };
    case "licencia-region":
      return {
        motivo: `La licencia no permite este uso en la región configurada (${r.region})${r.detail ? `: ${r.detail}` : ""}.`,
        remedio: "No se puede usar con la licencia actual. Si el titular te concedió una autorización por escrito, regístrala con su referencia.",
      };
  }
}
