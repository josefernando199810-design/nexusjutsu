// Convierte el inventario en MODELOS AUDITABLES: qué funciones puede cumplir cada archivo (por clase/familia y por nombre, o por
// la asociación explícita de la configuración), cómo lo llama el motor y, para un LoRA, una base compatible. Las funciones inferidas
// son una pista (la configuración manda); un modelo sin función inferida queda «Pendiente», no se descarta.
import { sep } from "node:path";
import type { Funcion } from "./casos.ts";
import { esBase, type VistaDependencias } from "./dependencias.ts";
import type { ModeloAuditable } from "./ejecutores.ts";
import type { Elemento } from "./tipos.ts";

const CARPETAS_MODELO = new Set(["checkpoints", "diffusion_models", "unet", "loras", "lora", "vae", "text_encoders", "text_encoder", "clip", "stable-diffusion", "models", "upscale_models", "esrgan", "controlnet"]);

const aRegex = (p: string): RegExp => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`, "i");

export function funcionesDe(e: Elemento, explicitas: Readonly<Record<string, string[]>> = {}): Funcion[] {
  for (const [patron, fs] of Object.entries(explicitas)) if (aRegex(patron).test(e.nombre)) return fs as Funcion[];
  const n = e.nombre.toLowerCase();
  switch (e.clase) {
    case "checkpoint": return ["texto-imagen", "imagen-imagen"];
    case "modelo-imagen": return /edit|kontext/.test(n) ? ["edicion", "imagen-imagen"] : ["texto-imagen", "imagen-imagen"];
    case "modelo-video": return /i2v|image2video/.test(n) ? ["imagen-video"] : /t2v|text2video/.test(n) ? ["texto-video"] : /animate|vace|fun.?control|motion/.test(n) ? ["intercambio-movimiento", "imagen-video"] : ["texto-video", "imagen-video"];
    case "lora": return ["lora"];
    case "restaurador": return /rife|film|interp/.test(n) ? ["interpolacion"] : /gfpgan|codeformer|restor/.test(n) ? ["restauracion"] : ["escalado"];
    default: return [];
  }
}

/** Nombre que ComfyUI da al archivo: ruta relativa sin la carpeta de tipo inicial (checkpoints/, loras/…), con el separador de la plataforma. */
export function nombreEnComfy(rutaRelativa: string, plataforma: NodeJS.Platform = process.platform): string {
  const partes = rutaRelativa.split(/[\\/]+/).filter(Boolean);
  while (partes.length > 1 && CARPETAS_MODELO.has(partes[0].toLowerCase())) partes.shift();
  return partes.join(plataforma === "win32" ? "\\" : sep);
}

export function modelosAuditables(elementos: readonly Elemento[], dep: ReadonlyMap<string, VistaDependencias>, explicitas: Readonly<Record<string, string[]>> = {}, plataforma: NodeJS.Platform = process.platform): ModeloAuditable[] {
  const porId = new Map(elementos.map((e) => [e.id, e]));
  const out: ModeloAuditable[] = [];
  for (const e of elementos) {
    if (e.integridad !== "completo") continue;
    const funciones = funcionesDe(e, explicitas);
    if (!funciones.length) continue;
    let base: string | null = null;
    if (e.clase === "lora") {
      const b = (dep.get(e.id)?.requiere ?? []).map((d) => porId.get(d.id)).find((x) => x && esBase(x) && x.integridad === "completo" && x.clase === "checkpoint");
      base = b ? nombreEnComfy(b.rutaRelativa, plataforma) : null;
      if (!base) continue; // sin base de tipo checkpoint disponible el caso de LoRA no se puede montar (queda «Pendiente»)
    }
    out.push({ id: e.id, nombre: e.nombre, ruta: e.ruta, identidad: e.sha256, motor: "comfyui", clase: e.clase, familia: e.familia, funciones, nombreMotor: nombreEnComfy(e.rutaRelativa, plataforma), baseNombreMotor: base });
  }
  return out;
}
