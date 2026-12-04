// Verificación de compatibilidad de un recurso con un objetivo y reglas de licencia por región (Fase 6.3).
// Integración: la región la fija manualmente el usuario en Ajustes (sin geolocalización); los nodos instalados y la
// memoria disponible vendrían de lib/engine y lib/system/hardware.ts (aquí se reciben por parámetro).
// Las autorizaciones especiales solo REGISTRAN un permiso documentado del titular de la licencia; este módulo no
// puede comprobar la autenticidad del documento y no es un mecanismo para eludir licencias.
// Por verificar: formato definitivo del registro de autorizaciones y su persistencia.
import type { Region } from "../../contracts.ts";
import { describeIncompatibility, type IncompatReason, type KnownConverter, type ReasonText } from "./estados.ts";
import { compareVersions, effectiveMemoryMB, isUnsafeFormat, type Resource, type ResourceKind } from "./recurso.ts";

/** Autorización especial registrada: documento verificable (quién, cuándo, alcance, referencia). */
export type SpecialAuthorization = {
  resourceId: string;
  grantedBy: string; // quién la concede (titular de la licencia)
  grantedAt: string; // ISO
  scope: string; // alcance concedido
  reference: string; // referencia verificable: nº de contrato, URL del documento, etc.
  regions: Region[];
  expiresAt: string | null;
};

export type LicenseContext = {
  region: Region | null; // configurada manualmente; null = sin configurar
  purpose: "personal" | "commercial";
  authorizations: SpecialAuthorization[];
  now: Date;
};

export type CompatTarget = {
  architecture: string; // del modelo base en uso
  baseModel: string | null;
  acceptedFormats: string[];
  installedNodes: Record<string, string>; // nodo -> versión
  installedResourceIds: string[];
  availableMemoryMB: number | null;
  license: LicenseContext;
  converters?: KnownConverter[];
};

export type Verdict = "compatible" | "incompatible" | "no-verificable";
export type CompatResult = {
  verdict: Verdict;
  compatible: boolean;
  reasons: IncompatReason[];
  explanations: (ReasonText & { kind: IncompatReason["kind"] })[];
  warnings: string[];
};

/** Tipos cuya arquitectura/base debe coincidir con el modelo base objetivo. */
const ARCH_BOUND: ResourceKind[] = ["lora", "controlnet", "vae"];

export function validateAuthorization(a: SpecialAuthorization, resourceId: string, region: Region, now: Date): { valid: boolean; error?: string } {
  if (a.resourceId !== resourceId) return { valid: false, error: "No corresponde a este recurso." };
  if (![a.grantedBy, a.scope, a.reference].every((s) => typeof s === "string" && s.trim() !== "")) {
    return { valid: false, error: "Faltan datos del documento (quién, alcance o referencia)." };
  }
  if (Number.isNaN(Date.parse(a.grantedAt))) return { valid: false, error: "Fecha de concesión no válida." };
  if (Date.parse(a.grantedAt) > now.getTime()) return { valid: false, error: "La fecha de concesión es futura." };
  if (!a.regions.includes(region)) return { valid: false, error: "No cubre la región configurada." };
  if (a.expiresAt && (Number.isNaN(Date.parse(a.expiresAt)) || Date.parse(a.expiresAt) < now.getTime())) {
    return { valid: false, error: "La autorización ha caducado o su fecha no es válida." };
  }
  return { valid: true };
}

export type LicenseCheck = { verdict: Verdict; reason?: IncompatReason; warnings: string[]; viaAuthorization?: SpecialAuthorization };

export function checkLicense(res: Resource, ctx: LicenseContext): LicenseCheck {
  const warnings: string[] = [];
  const lic = res.license;
  if (!lic) return { verdict: "no-verificable", warnings: ["No hay licencia registrada para este recurso."] };
  const blocked = (detail?: string): IncompatReason => ({ kind: "licencia-region", region: ctx.region ?? "sin configurar", detail });
  let problem: IncompatReason | null = null;
  if (lic.excludedRegions.length > 0) {
    if (ctx.region === null) {
      return { verdict: "no-verificable", warnings: ["La licencia excluye regiones y no hay región configurada; configúrala en Ajustes."] };
    }
    if (lic.excludedRegions.includes(ctx.region)) problem = blocked();
  }
  if (!problem && ctx.purpose === "personal" && !lic.personalUse) problem = blocked("no permite uso personal");
  if (!problem && ctx.purpose === "commercial" && lic.commercialUse === "no") problem = blocked("no permite uso comercial");
  if (!problem && ctx.purpose === "commercial" && lic.commercialUse === "conditional") {
    warnings.push(`Uso comercial condicionado${lic.commercialNote ? `: ${lic.commercialNote}` : ""}. Revisa la licencia.`);
  }
  if (!problem) return { verdict: "compatible", warnings };
  if (ctx.region !== null) {
    for (const a of ctx.authorizations) {
      if (validateAuthorization(a, res.id, ctx.region, ctx.now).valid) {
        return { verdict: "compatible", viaAuthorization: a, warnings: [...warnings, `Uso amparado por una autorización registrada de ${a.grantedBy} (ref. ${a.reference}).`] };
      }
    }
  }
  return { verdict: "incompatible", reason: problem, warnings };
}

export function checkCompatibility(res: Resource, target: CompatTarget): CompatResult {
  const reasons: IncompatReason[] = [];
  const warnings: string[] = [];
  let unverifiable = false;

  if (isUnsafeFormat(res.format)) reasons.push({ kind: "formato-inseguro", format: res.format });
  else if (target.acceptedFormats.length > 0 && !target.acceptedFormats.includes(res.format)) {
    reasons.push({ kind: "formato-no-soportado", format: res.format, accepted: target.acceptedFormats });
  }

  if (ARCH_BOUND.includes(res.kind)) {
    if (!res.architecture) { unverifiable = true; warnings.push("Se desconoce la arquitectura del recurso; no se puede verificar."); }
    else if (res.architecture.toLowerCase() !== target.architecture.toLowerCase()) {
      reasons.push({ kind: "arquitectura", resource: res.architecture, target: target.architecture });
    }
    if (target.baseModel) {
      if (!res.baseModel) warnings.push("Se desconoce el modelo base del recurso.");
      else if (res.baseModel.toLowerCase() !== target.baseModel.toLowerCase() && !reasons.some((r) => r.kind === "arquitectura")) {
        reasons.push({ kind: "modelo-base", resource: res.baseModel, target: target.baseModel });
      }
    }
  }

  for (const d of res.dependencies) {
    if (d.kind === "node") {
      const inst = target.installedNodes[d.ref];
      if (inst === undefined) reasons.push({ kind: "dependencia", dependencyKind: "node", missing: d.ref });
      else if (d.minVersion && compareVersions(inst, d.minVersion) < 0) {
        reasons.push({ kind: "version-nodo", node: d.ref, required: d.minVersion, installed: inst });
      }
    } else if (!target.installedResourceIds.includes(d.ref)) {
      reasons.push({ kind: "dependencia", dependencyKind: "resource", missing: d.ref });
    }
  }

  const mem = effectiveMemoryMB(res);
  if (mem === null) warnings.push("No hay estimación de memoria para este recurso.");
  else if (target.availableMemoryMB !== null && mem > target.availableMemoryMB) {
    reasons.push({ kind: "memoria", neededMB: mem, availableMB: target.availableMemoryMB });
  } else if (res.memory.measuredMB === null) warnings.push("La memoria es solo una estimación, no una medición.");

  const lic = checkLicense(res, target.license);
  warnings.push(...lic.warnings);
  if (lic.reason) reasons.push(lic.reason);
  if (lic.verdict === "no-verificable") unverifiable = true;

  const verdict: Verdict = reasons.length > 0 ? "incompatible" : unverifiable ? "no-verificable" : "compatible";
  return {
    verdict, compatible: verdict === "compatible", reasons, warnings,
    explanations: reasons.map((r) => ({ kind: r.kind, ...describeIncompatibility(r, target.converters ?? []) })),
  };
}
