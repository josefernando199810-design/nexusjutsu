// Base compatible de un resultado: interpreta el texto del proveedor («SDXL 1.0», «Flux.1 D», «Wan Video 2.2 I2V-A14B»…) y lo
// contrasta con las familias que ya conoce la biblioteca (ETIQUETA_FAMILIA de modelos/universal.ts, sus mismos ids) y con la
// compatibilidad LoRA↔base de modelos/lora-base.ts. Si no hay datos o el texto no encaja: «desconocida» (nunca se adivina).
import { compatibilidadFamilia } from "../modelos/lora-base.ts";
import { ETIQUETA_FAMILIA } from "../modelos/universal.ts";
import type { BaseCompatible, BaseLocal, EntradaLocal, TipoRecurso } from "./tipos.ts";

// Orden importante: lo más específico primero. Los ids deben existir en ETIQUETA_FAMILIA (se comprueba abajo).
const REGLAS: readonly [RegExp, string][] = [
  [/pony/, "sdxl-pony"],
  [/illustrious|noobai|noob-ai/, "sdxl-illustrious"],
  [/flux\.?2|flux-?2/, "flux2"],
  [/flux/, "flux1"],
  [/qwen[-_ .]?image/, "qwen-image"],
  [/z[-_ .]?image/, "z-image"],
  [/hidream/, "hidream"],
  [/hunyuan[-_ .]?video/, "hunyuanvideo"],
  [/wan[-_ .]?(video[-_ .]?)?2[._ -]?1/, "wan2.1"],
  [/wan[-_ .]?(video[-_ .]?)?2[._ -]?2/, "wan2.2"],
  [/\bwan\b|wan[-_ ]?video/, "wan"],
  [/sdxl|stable-?diffusion-?xl|xl[-_ ]?1\.0/, "sdxl"],
  [/sd[-_ ]?1\.?5|stable-?diffusion-?(v)?1[-_.]?5|sd15/, "sd15"],
];

export function interpretarBase(texto: string | null | undefined): BaseCompatible {
  const original = texto?.trim() || null;
  if (!original) return { id: null, etiqueta: "desconocida", textoOriginal: null };
  const t = original.toLowerCase();
  for (const [re, id] of REGLAS) {
    if (re.test(t) && ETIQUETA_FAMILIA[id]) return { id, etiqueta: ETIQUETA_FAMILIA[id], textoOriginal: original };
  }
  return { id: null, etiqueta: "desconocida", textoOriginal: original };
}

const CLASES_BASE = new Set(["checkpoint", "modelo-imagen", "modelo-video"]);

/** Para un LoRA con familia conocida: ¿hay una base de la biblioteca local que le sirva? (2 = exacta → «si», 1 = parcial). */
export function baseLocalPara(tipo: TipoRecurso, familiaId: string | null, local: readonly EntradaLocal[]): BaseLocal {
  if (tipo !== "lora") return "no-aplica";
  if (!familiaId) return "desconocida";
  let mejor: 0 | 1 | 2 = 0;
  for (const l of local) {
    if (!l.clase || !CLASES_BASE.has(l.clase) || !l.familiaId) continue;
    mejor = Math.max(mejor, compatibilidadFamilia(familiaId, l.familiaId)) as 0 | 1 | 2;
  }
  return mejor === 2 ? "si" : mejor === 1 ? "parcial" : "no";
}
