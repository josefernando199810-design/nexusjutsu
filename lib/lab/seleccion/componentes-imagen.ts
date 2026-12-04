// Bloque I (prioridad 3) — Componentes de un modelo de imagen con cargadores separados y compatibilidad LoRA↔base.
// Qué hace: dado el modelo base elegido (kind «diffusion-image») y la biblioteca de Recursos de TODAS las carpetas, encuentra el/los
// text encoder(s) y el VAE COMPATIBLES con su arquitectura (Z-Image→Qwen3-4B + VAE de 16 canales; FLUX.1→CLIP-L + T5-XXL; FLUX.2 Dev→Mistral3-24B,
// Klein 4B→Qwen3-4B, Klein 9B→Qwen3-8B, VAE de FLUX.2; Qwen-Image/Edit→Qwen2.5-VL 7B + VAE de Qwen-Image) o, si falta alguno, devuelve la
// tarea BLOQUEADA con el motivo «falta el text encoder X» / «falta el VAE X». Nunca elige un componente de otra familia. También decide si un
// LoRA es compatible con la base (no se mezclan arquitecturas) sin modificar ni borrar nada.
// Requisitos verificados en comfy/sd.py (detect_te_model + load_clip) del commit d57b9d0 de comfyanonymous/ComfyUI; ver firmas-familias.ts.
// Integración: lo usa lib/lab/app/ejecutores/imagen.ts. Entrada = filas de Resource (lib/lab/biblioteca/recurso.ts). Sin E/S, determinista.
// Sin verificar: cómo nombra la biblioteca real a los text encoders (se admiten la arquitectura/familia detectada Y el nombre del archivo).
import { basename } from "node:path";
import type { Resource } from "../biblioteca/recurso.ts";
import { normalizarArquitectura, refinarArquitectura, type Arquitectura } from "../edicion/imagen-arquitectura.ts";
import type { ComponentesSeparados } from "../workflows/plantillas-imagen.ts";

const instalado = (r: Resource) => r.inventory === "instalado" || r.inventory === "verificado";
const nombreComfy = (r: Resource) => basename(r.physicalPath ?? r.name);
const texto = (r: Resource) => `${r.architecture ?? ""} ${r.name} ${r.physicalPath ? basename(r.physicalPath) : ""}`.toLowerCase();

export type ClaveEncoder = "clip-l" | "t5xxl" | "qwen3-4b" | "qwen3-8b" | "qwen2.5-vl-7b" | "mistral3-24b";
export type ClaveVae = "vae-16ch" | "vae-flux2" | "vae-qwen-wan";
const ETIQUETA_ENCODER: Record<ClaveEncoder, string> = {
  "clip-l": "CLIP-L", t5xxl: "T5-XXL", "qwen3-4b": "Qwen3-4B", "qwen3-8b": "Qwen3-8B", "qwen2.5-vl-7b": "Qwen2.5-VL 7B", "mistral3-24b": "Mistral3 24B",
};
const ETIQUETA_VAE: Record<ClaveVae, string> = { "vae-16ch": "VAE de 16 canales (ae.safetensors de FLUX.1 / Z-Image)", "vae-flux2": "VAE de FLUX.2", "vae-qwen-wan": "VAE de Qwen-Image (el de Wan 2.1)" };

/** ¿Qué codificador es este recurso? Usa la familia detectada (architecture) y, si no basta, el nombre del archivo. */
export function claveEncoderDeRecurso(r: Resource): ClaveEncoder | null {
  const t = texto(r);
  if (/umt5|vision|mmproj/.test(t) && !/qwen/.test(t)) return null;
  if (/mistral[-_ ]?3|mistral3/.test(t)) return "mistral3-24b";
  if (/qwen[-_ ]?2[._]?5[-_ ]?vl|qwen2[._]?5vl/.test(t)) return /3b\b|[-_ ]3b/.test(t) ? null : "qwen2.5-vl-7b";
  if (/qwen[-_ ]?3[-_ ]?vl|qwen3vl/.test(t)) return null; // Qwen3-VL no es el codificador de ninguna de estas arquitecturas
  if (/qwen[-_ ]?3[-_ ]?8b/.test(t)) return "qwen3-8b";
  if (/qwen[-_ ]?3[-_ ]?4b/.test(t)) return "qwen3-4b";
  if ((r.architecture ?? "").toLowerCase() === "qwen3") return "qwen3-4b"; // familia «qwen3» de clasificar.ts = dimensión 2560 = 4B
  if (/(^|[^a-z0-9])t5[-_]?xxl/.test(t)) return "t5xxl";
  if (/clip[-_]?l(?![a-z])/.test(t) && !/vision|clip[-_]?l[-_]?14.*vision/.test(t)) return "clip-l";
  return null;
}
export function claveVaeDeRecurso(r: Resource): ClaveVae | null {
  const t = texto(r);
  const arq = (r.architecture ?? "").toLowerCase();
  if (/flux[-_. ]?2[^a-z0-9]*.*vae|vae.*flux[-_. ]?2|flux2/.test(t) || arq === "flux2") return "vae-flux2";
  if (/qwen[-_ ]?image.*vae|vae.*qwen[-_ ]?image|wan[-_ ]?2[._]1[-_ ]?vae|wan_2\.1_vae/.test(t) || arq === "qwen-image" || arq === "qwen_image" || arq === "wan2.1") return "vae-qwen-wan";
  if (/(^|[^a-z0-9])ae\.(safetensors|sft)|flux.*(vae|ae\b)|z[-_ ]?image.*vae|hidream.*vae/.test(t) || ["flux", "flux1", "z-image", "zimage", "hidream"].includes(arq)) return "vae-16ch";
  return null;
}

export type Requisitos = { tipoClip: string; encoders: ClaveEncoder[]; vae: ClaveVae; fuente: string };
export type ResultadoComponentes =
  | { ok: true; componentes: ComponentesSeparados; variante: string | null; usados: { rol: string; recurso: Resource }[]; avisos: string[] }
  | { ok: false; motivos: string[] };

/** Qué text encoders y VAE exige cada arquitectura/variante (comfy/sd.py; ver cabecera). null = no se puede determinar con seguridad. */
export function requisitosComponentes(arq: Arquitectura, variante: string | null, nombreModelo: string): Requisitos | { error: string } {
  const n = nombreModelo.toLowerCase();
  switch (arq) {
    case "zimage": return { tipoClip: "lumina2", encoders: ["qwen3-4b"], vae: "vae-16ch", fuente: "sd.py: TEModel.QWEN3_4B → z_image.te con CLIPLoader type lumina2; blueprint Z-Image (qwen_3_4b + ae.safetensors)" };
    case "flux": return { tipoClip: "flux", encoders: ["clip-l", "t5xxl"], vae: "vae-16ch", fuente: "nodes.py DualCLIPLoader flux = clip-l + t5; blueprint FLUX.1 Dev (clip_l + t5xxl_fp16 + ae.safetensors)" };
    case "qwen-image":
    case "qwen-image-edit": return { tipoClip: "qwen_image", encoders: ["qwen2.5-vl-7b"], vae: "vae-qwen-wan", fuente: "sd.py: TEModel.QWEN25_7B → qwen_image.te; blueprint Qwen-Image (qwen_2.5_vl_7b + qwen_image_vae)" };
    case "flux2": {
      if (variante === "dev") return { tipoClip: "flux2", encoders: ["mistral3-24b"], vae: "vae-flux2", fuente: "sd.py: MISTRAL3_24B → flux2_te; blueprint Flux.2 Dev (mistral_3_small_flux2 + flux2 VAE)" };
      if (/(^|[^0-9])4b/.test(n)) return { tipoClip: "flux2", encoders: ["qwen3-4b"], vae: "vae-flux2", fuente: "sd.py: QWEN3_4B + CLIPType FLUX2 → klein_te(qwen3_4b); blueprint Klein 4B" };
      if (/(^|[^0-9])(8b|9b)/.test(n)) return { tipoClip: "flux2", encoders: ["qwen3-8b"], vae: "vae-flux2", fuente: "sd.py: QWEN3_8B + CLIPType FLUX2 → klein_te(qwen3_8b)" };
      return { error: "no se puede saber si es FLUX.2 Klein 4B (usa Qwen3-4B) o 9B (usa Qwen3-8B) porque el nombre del archivo no lo indica; renómbralo con «4b» o «9b»." };
    }
    default: return { error: `${arq} no usa cargadores separados con plantilla verificada.` };
  }
}

/** Busca los componentes en la biblioteca. Devuelve bloqueo con «falta el text encoder X» / «falta el VAE X» si no están instalados. */
export function resolverComponentes(recursos: readonly Resource[], modelo: Resource, arq: Arquitectura, variante: string | null): ResultadoComponentes {
  const req = requisitosComponentes(arq, variante, `${modelo.name} ${modelo.physicalPath ? basename(modelo.physicalPath) : ""}`);
  if ("error" in req) return { ok: false, motivos: [`${modelo.name}: ${req.error}`] };
  const motivos: string[] = [];
  const usados: { rol: string; recurso: Resource }[] = [];
  const encoders: string[] = [];
  const elegir = (r: Resource[]) => [...r].sort((a, b) => nombreComfy(a).localeCompare(nombreComfy(b)))[0];
  for (const clave of req.encoders) {
    const candidatos = recursos.filter((r) => r.kind === "text-encoder" && instalado(r) && claveEncoderDeRecurso(r) === clave);
    if (!candidatos.length) {
      const presentes = recursos.filter((r) => r.kind === "text-encoder" && instalado(r));
      motivos.push(`falta el text encoder ${ETIQUETA_ENCODER[clave]} que necesita ${modelo.name}${presentes.length ? ` (hay ${presentes.length} text encoder(s) instalados, pero ninguno es de esa familia: no se sustituye por otro)` : ""}.`);
      continue;
    }
    const e = elegir(candidatos);
    usados.push({ rol: `text-encoder ${ETIQUETA_ENCODER[clave]}`, recurso: e });
    encoders.push(nombreComfy(e));
  }
  const vaes = recursos.filter((r) => r.kind === "vae" && instalado(r) && claveVaeDeRecurso(r) === req.vae);
  if (!vaes.length) motivos.push(`falta el VAE compatible con ${modelo.name}: ${ETIQUETA_VAE[req.vae]}.`);
  else usados.push({ rol: "vae", recurso: elegir(vaes) });
  if (motivos.length) return { ok: false, motivos };
  const unetGguf = modelo.format === "gguf";
  const encGguf = usados.filter((u) => u.rol.startsWith("text-encoder")).map((u) => u.recurso.format === "gguf");
  if (encGguf.some((x) => x !== encGguf[0])) return { ok: false, motivos: ["los text encoders elegidos mezclan GGUF y safetensors; el cargador dual exige el mismo formato."] };
  return {
    ok: true, variante,
    componentes: { unet: nombreComfy(modelo), formatoUnet: unetGguf ? "gguf" : "safetensors", encoders, formatoEncoder: encGguf[0] ? "gguf" : "safetensors", vae: nombreComfy(vaes[0] ? elegir(vaes) : modelo) },
    usados, avisos: unetGguf || encGguf[0] ? ["Se usarán los cargadores GGUF del paquete de nodos ComfyUI-GGUF (city96): debe estar instalado en ComfyUI."] : [],
  };
}

export type CompatibilidadLora = { estado: "compatible" | "incompatible" | "desconocida"; motivo: string };
/** ¿Se puede aplicar este LoRA sobre una base de la arquitectura dada? Solo lectura: no toca ni borra ningún archivo. */
export function compatibilidadLoraImagen(lora: Pick<Resource, "architecture" | "name" | "physicalPath">, arqBase: Arquitectura): CompatibilidadLora {
  const nombre = `${lora.name} ${lora.physicalPath ? basename(lora.physicalPath) : ""}`;
  const a = refinarArquitectura(normalizarArquitectura(lora.architecture), nombre);
  if (!a) return { estado: "desconocida", motivo: `no se conoce la arquitectura del LoRA «${lora.name}» (${lora.architecture ?? "sin dato"}); no se puede comprobar con ${arqBase}.` };
  if (a === arqBase) return { estado: "compatible", motivo: `LoRA y base son ${arqBase}.` };
  return { estado: "incompatible", motivo: `el LoRA «${lora.name}» es de ${a} y la base es ${arqBase}: no se mezclan arquitecturas (el LoRA se conserva, solo no se aplica).` };
}
