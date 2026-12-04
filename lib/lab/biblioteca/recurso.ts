// Modelo de datos de la biblioteca central de recursos (Fase 6.2): tipos, metadatos, rutas físicas e inventario.
// Integración: sustituiría/ampliaría el catálogo y el almacén de modelos existentes (lib/contracts.ts: ModelEntry,
// ModelFile). Aquí solo hay tipos y funciones puras; la persistencia (lib/store) y el cálculo real de hash se inyectan.
// Por verificar: encaje con el importador (IdentifiedResource se alimenta desde lib/lab/importador/) y con el catálogo real.
import type { LicenseInfo } from "../../contracts.ts";
import type { UsageState } from "./estados.ts";
import { isAbsolute, relative, resolve, sep } from "node:path";

export const RESOURCE_KINDS = [
  "checkpoint", "diffusion-image", "diffusion-video", "audio", "lora", "vae", "text-encoder",
  "controlnet", "upscaler", "clip-vision", "custom-node", "workflow",
] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export const RESOURCE_FORMATS = ["safetensors", "gguf", "onnx", "json", "python", "ckpt", "pt", "pickle", "otro"] as const;
export type ResourceFormat = (typeof RESOURCE_FORMATS)[number];
/** Formatos que pueden ejecutar código al cargarse (pickle). Nunca se deserializan. */
export const UNSAFE_FORMATS: readonly ResourceFormat[] = ["ckpt", "pt", "pickle"];
export const isUnsafeFormat = (f: ResourceFormat): boolean => UNSAFE_FORMATS.includes(f);

export type InventoryState = "instalado" | "verificado" | "faltante" | "desconocido";

/** Lo que el importador (lectura de cabeceras) puede entregar. Interfaz mínima, sin dependencia del importador. */
export type IdentifiedResource = {
  kind: ResourceKind;
  architecture: string | null; // p. ej. "sdxl", "flux", "wan2.2"
  baseModel: string | null;
  format: ResourceFormat;
  sha256: string | null;
  sizeBytes: number;
  paths: string[]; // rutas físicas donde se encontró (la primera es la copia física)
  confidence: number; // 0..1
};

export type ResourceDependency = { kind: "resource" | "node"; ref: string; minVersion: string | null };
export type TestRecord = {
  at: string;
  kind: "prueba" | "valoracion" | "metrica";
  passed: boolean;
  rating?: number; // 1..5
  weight?: number; // peso interno con el que se probó
  metric?: { name: string; value: number };
  note?: string;
};
export type ResourceSource = { origin: string; url: string | null; retrievedAt: string | null };

export type Resource = {
  id: string; // identidad estable entre versiones
  name: string;
  kind: ResourceKind;
  architecture: string | null;
  baseModel: string | null;
  format: ResourceFormat;
  version: string;
  source: ResourceSource;
  license: LicenseInfo | null; // incluye url y fecha de lectura (verifiedAt)
  sizeBytes: number;
  sha256: string | null; // el declarado/esperado
  dependencies: ResourceDependency[];
  capabilities: string[]; // etiquetas: "piel-realista", "estilo:anime-2.5d", "etapa:refinado", ...
  conflictsWith: string[]; // ids con los que no debe combinarse
  memory: { estimatedMB: number | null; measuredMB: number | null };
  tests: TestRecord[];
  physicalPath: string | null; // una sola copia física
  references: string[]; // enlaces/referencias a esa copia (no copias)
  inventory: InventoryState;
  usage: UsageState;
};

export type InventoryEvidence = {
  pathExists: boolean | null; // null = no se ha comprobado
  everSeen: boolean; // existió antes (para distinguir faltante de desconocido)
  computedSha256: string | null;
};

/** No se inventa inventario: "verificado" exige hash calculado igual al esperado; sin evidencia, "desconocido". */
export function deriveInventory(expectedSha256: string | null, ev: InventoryEvidence): { state: InventoryState; reason: string } {
  if (ev.pathExists === null) return { state: "desconocido", reason: "No hay evidencia: no se ha comprobado el archivo." };
  if (!ev.pathExists) {
    return ev.everSeen
      ? { state: "faltante", reason: "El archivo registrado ya no está en disco." }
      : { state: "desconocido", reason: "No hay evidencia de que el archivo haya estado instalado." };
  }
  if (ev.computedSha256 && expectedSha256 && ev.computedSha256.toLowerCase() === expectedSha256.toLowerCase()) {
    return { state: "verificado", reason: "El hash SHA-256 coincide con el esperado." };
  }
  if (ev.computedSha256 && expectedSha256) {
    return { state: "instalado", reason: "El archivo existe pero su hash NO coincide con el esperado; no está verificado." };
  }
  return { state: "instalado", reason: "El archivo existe, pero no se ha comprobado su hash." };
}

/**
 * Comprobación LÉXICA de que una ruta queda dentro de alguna raíz permitida (segmentos `..` exactos; un
 * nombre como `..foo` es legítimo). No resuelve enlaces simbólicos: la comprobación real con realpath la hace
 * validarRutaServidor en lib/lab/importador/rutas.ts. Opcionalmente se puede inyectar `realpath` (síncrono)
 * para comparar rutas ya resueltas; si lanza, la ruta se rechaza.
 */
export function isInsideRoots(path: string, roots: string[], realpath?: (p: string) => string): boolean {
  if (!isAbsolute(path)) return false;
  let p = resolve(path);
  let rs = roots.map((r) => resolve(r));
  if (realpath) {
    try { p = realpath(p); rs = rs.map((r) => realpath(r)); } catch { return false; }
  }
  return rs.some((r) => {
    const rel = relative(r, p);
    return rel !== "" && !isAbsolute(rel) && !rel.split(sep).includes("..");
  });
}

export type RefResult = { ok: true; resource: Resource } | { ok: false; error: string };

/** Añade una referencia a la única copia física (nunca otra copia). */
export function addReference(res: Resource, refPath: string, allowedRoots: string[]): RefResult {
  if (!res.physicalPath) return { ok: false, error: "El recurso no tiene copia física registrada." };
  if (!isInsideRoots(refPath, allowedRoots)) return { ok: false, error: "La ruta queda fuera de los directorios permitidos." };
  if (resolve(refPath) === resolve(res.physicalPath)) return { ok: false, error: "La referencia coincide con la copia física." };
  if (res.references.some((r) => resolve(r) === resolve(refPath))) return { ok: false, error: "La referencia ya existe." };
  return { ok: true, resource: { ...res, references: [...res.references, refPath] } };
}

/** Construye un recurso a partir de lo identificado: sin inventario comprobado queda "desconocido" y en evaluación. */
export function fromIdentified(
  idr: IdentifiedResource,
  meta: { id: string; name: string; version: string; source: ResourceSource; license: LicenseInfo | null },
): Resource {
  return {
    id: meta.id, name: meta.name, kind: idr.kind, architecture: idr.architecture, baseModel: idr.baseModel,
    format: idr.format, version: meta.version, source: meta.source, license: meta.license, sizeBytes: idr.sizeBytes,
    sha256: idr.sha256, dependencies: [], capabilities: [], conflictsWith: [],
    memory: { estimatedMB: null, measuredMB: null }, tests: [],
    physicalPath: idr.paths[0] ?? null, references: idr.paths.slice(1),
    inventory: "desconocido", usage: "en-evaluacion",
  };
}

/** Memoria a considerar: la medida si existe; si no, la estimada; null si no hay ninguna. */
export const effectiveMemoryMB = (r: Resource): number | null => r.memory.measuredMB ?? r.memory.estimatedMB;

/** Compara versiones con puntos (1.2.10 > 1.2.9); partes no numéricas se comparan como texto. */
export function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/i, "").split(/[.\-+]/), pb = b.replace(/^v/i, "").split(/[.\-+]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] ?? "0", y = pb[i] ?? "0";
    const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
    if (nx && ny) { if (Number(x) !== Number(y)) return Number(x) < Number(y) ? -1 : 1; }
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}
