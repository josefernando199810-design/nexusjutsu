// Huella de un caso: sha256( modelo + workflow + versión del motor + configuración relevante ). Si cambia cualquiera, el resultado
// anterior se INVALIDA y el caso se repite; si no cambia, un resultado válido no se repite.
import { createHash } from "node:crypto";
import { VERSION_MOTOR } from "./tipos.ts";

/** JSON con claves ordenadas (la misma estructura da siempre el mismo texto). */
export function canonico(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonico).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${canonico((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v) ?? "null";
}
export const hashTexto = (t: string): string => createHash("sha256").update(t).digest("hex");
export const hashWorkflow = (w: unknown): string => hashTexto(canonico(w ?? null));

export type EntradaHuella = { sha256Modelo: string; hashWorkflow: string; versionMotor?: string; config: unknown };
export const huellaCaso = (e: EntradaHuella): string => hashTexto(canonico({ m: e.sha256Modelo, w: e.hashWorkflow, v: e.versionMotor ?? VERSION_MOTOR, c: e.config }));
