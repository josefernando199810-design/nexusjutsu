import type { LicenseInfo, Region } from "./contracts.ts";
import type { JobKind } from "./comfy.ts";
import { HttpError } from "./http.ts";
import { getSettings } from "./settings.ts";

export function allowedInRegion(license: Pick<LicenseInfo, "excludedRegions">, region: Region) {
  return !license.excludedRegions.includes(region);
}

// MiniMax H3 Community License, sección I.5 (leída el 2026-12-02): excluye estas regiones.
export const H3_EXCLUDED_REGIONS: Region[] = ["US", "EU", "UK", "KR"];
export const H3_BLOCKED_MESSAGE = "MiniMax H3 no está disponible en tu región: su licencia oficial excluye Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur.";

export function h3Blocked(region: Region) {
  return !allowedInRegion({ excludedRegions: H3_EXCLUDED_REGIONS }, region);
}

// Trabajos heredados cuyo grafo contiene nodos MiniMaxH3* o los archivos minimax_h3 (comprobado contra workflows/*.api.json en las pruebas).
// color, mask, fit y people usan solo SAM, Qwen3-VL 8B y nodos de vídeo: no dependen de H3.
export const H3_JOB_KINDS: readonly JobKind[] = ["simple", "advanced", "advanced_maxq", "object", "face", "montage"];

export function jobKindUsesH3(kind: string) {
  return (H3_JOB_KINDS as readonly string[]).includes(kind);
}

// "Desde una imagen": preparar la imagen y describir no usan H3; el movimiento (H3 o SolarRenderer sobre H3) sí.
export const PICTURE_MOTION_USES_H3 = true;

export async function assertH3Allowed() {
  if (h3Blocked((await getSettings()).region)) throw new HttpError(403, H3_BLOCKED_MESSAGE);
}

// Rechaza con 403 los trabajos que dependen de H3 cuando la región de los ajustes está excluida.
export async function assertJobAllowed(kind: string) {
  if (jobKindUsesH3(kind)) await assertH3Allowed();
}
