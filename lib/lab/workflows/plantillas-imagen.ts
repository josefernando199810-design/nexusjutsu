// Bloque I (prioridad 3) — Plantillas de grafo ComfyUI (formato API) por ARQUITECTURA de imagen con cargadores separados.
// Qué hace: construye el grafo correcto para Z-Image (Turbo/Base), FLUX.1 (dev/schnell), FLUX.2 (Dev, Klein base, Klein destilado),
// Qwen-Image y Qwen-Image Edit a partir de los nombres de UNET + text encoder(s) + VAE ya resueltos, o DEVUELVE un motivo
// («arquitectura sin plantilla verificada…») en vez de inventar un grafo. Módulo puro: no habla con ComfyUI.
// Fuente de cada plantilla (todo verificado leyendo el código, ver docs/lab/motores/CATALOGO_MOTORES_NODOS.md):
//   comfyanonymous/ComfyUI, rama master, commit d57b9d0ab8a695304490d90afdad026af1cabfe1 (2026-12-04):
//   - nodes.py: UNETLoader{unet_name, weight_dtype}, CLIPLoader{clip_name, type, device?}, DualCLIPLoader{clip_name1, clip_name2, type, device?},
//     VAELoader{vae_name}, LoraLoaderModelOnly{model, lora_name, strength_model}, CLIPTextEncode, ConditioningZeroOut, KSampler, VAEDecode, VAEEncode, SaveImage, LoadImage.
//     Tipos de CLIPLoader: …lumina2, wan, qwen_image, flux2…; de DualCLIPLoader: sdxl, sd3, flux, hunyuan_video, hidream….
//   - comfy_extras/nodes_model_advanced.py: ModelSamplingAuraFlow{model, shift}; nodes_sd3.py: EmptySD3LatentImage{width,height,batch_size};
//     nodes_flux.py: FluxGuidance{conditioning,guidance}, Flux2Scheduler{steps,width,height}, EmptyFlux2LatentImage, FluxKontextImageScale{image};
//     nodes_custom_sampler.py: BasicGuider, CFGGuider, RandomNoise, KSamplerSelect, SamplerCustomAdvanced; nodes_cfg.py: CFGNorm{model,strength,pre_cfg?};
//     nodes_qwen.py: TextEncodeQwenImageEdit{clip,prompt,vae?,image?} y TextEncodeQwenImageEditPlus{clip,prompt,vae?,image1?,image2?,image3?}.
//   - blueprints/: «Text to Image (Z-Image-Turbo|Z-Image-Base|Flux.1 Dev|Flux.2 Dev|Qwen-Image)», «Image Edit (Qwen 2511|Flux.2 Klein 4B)» = topologías y valores.
//   GGUF: city96/ComfyUI-GGUF @ 6ea2651: UnetLoaderGGUF{unet_name}, CLIPLoaderGGUF{clip_name,type}, DualCLIPLoaderGGUF{clip_name1,clip_name2,type}
//   (paquete de nodos personalizado: si falta, el validador lo marca como nodo desconocido).
// Honestidad: FLUX.2 Klein TEXTO→imagen no tiene blueprint propio; la topología se DERIVA del blueprint de edición de Klein y del de FLUX.2 Dev
// (mismos nodos verificados). Pasos/cfg del Klein destilado y de FLUX.1 Schnell NO están verificados en código (perfil.verificado = false → aviso).
// Sin verificar: ejecución real con GPU y los modelos reales (pendiente de GPU/Windows).
import { PERFILES, validarDimensiones, type Arquitectura } from "../edicion/imagen-arquitectura.ts";

export type Grafo = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export const COMFYUI_COMMIT_PLANTILLAS = "d57b9d0ab8a695304490d90afdad026af1cabfe1";

export type ComponentesSeparados = {
  /** Nombre del archivo UNET tal como lo lista ComfyUI. */
  unet: string;
  formatoUnet: "safetensors" | "gguf";
  /** Uno (CLIPLoader) o dos (DualCLIPLoader: FLUX.1 = [clip_l, t5xxl]) text encoders, en el orden que pide el cargador. */
  encoders: string[];
  formatoEncoder: "safetensors" | "gguf";
  vae: string;
};
export type ParamsPlantilla = {
  arquitectura: Arquitectura;
  variante: string | null;
  modo: "texto" | "editar";
  componentes: ComponentesSeparados;
  loras: { nombre: string; peso: number }[];
  prompt: string;
  negativo: string;
  semilla: number;
  pasos: number;
  /** cfg del KSampler/CFGGuider; en FLUX.1/FLUX.2 Dev es la guía embebida (FluxGuidance). */
  cfg: number;
  ancho: number;
  alto: number;
  /** Solo modo «editar»: nombre de la imagen ya subida a ComfyUI. */
  imagen?: string;
  /** Solo Qwen Edit: «plus» (2509/2511, TextEncodeQwenImageEditPlus) o «clasico» (TextEncodeQwenImageEdit). */
  editor?: "plus" | "clasico";
  prefijo: string;
};
export type ResultadoPlantilla = { ok: true; grafo: Grafo; avisos: string[]; fuentes: string[] } | { ok: false; motivo: string };

export const SIN_PLANTILLA = "arquitectura sin plantilla verificada";
const fallo = (motivo: string): ResultadoPlantilla => ({ ok: false, motivo: `${SIN_PLANTILLA}: ${motivo}` });
type Ref = [string, number];

/** Arquitecturas y variantes para las que existe plantilla de TEXTO→imagen. */
export const PLANTILLAS_TEXTO: Record<string, readonly string[]> = {
  zimage: ["turbo", "base"],
  flux: ["dev", "schnell"],
  flux2: ["dev", "klein-base", "klein-destilado"],
  "qwen-image": ["base"],
};
/** Arquitecturas con plantilla de EDICIÓN por instrucción (imagen + texto). */
export const PLANTILLAS_EDICION: readonly Arquitectura[] = ["qwen-image-edit"];

function cargadores(g: Grafo, c: ComponentesSeparados, tipoClip: string, dual: boolean): { modelo: Ref; clip: Ref; vae: Ref } | string {
  if (c.formatoUnet === "gguf") g.unet = { class_type: "UnetLoaderGGUF", inputs: { unet_name: c.unet } };
  else g.unet = { class_type: "UNETLoader", inputs: { unet_name: c.unet, weight_dtype: "default" } };
  const g2 = c.formatoEncoder === "gguf";
  if (dual) {
    if (c.encoders.length !== 2) return `se necesitan 2 text encoders y hay ${c.encoders.length}`;
    g.clip = { class_type: g2 ? "DualCLIPLoaderGGUF" : "DualCLIPLoader", inputs: { clip_name1: c.encoders[0], clip_name2: c.encoders[1], type: tipoClip } };
  } else {
    if (c.encoders.length !== 1) return `se necesita 1 text encoder y hay ${c.encoders.length}`;
    g.clip = { class_type: g2 ? "CLIPLoaderGGUF" : "CLIPLoader", inputs: { clip_name: c.encoders[0], type: tipoClip } };
  }
  g.vae = { class_type: "VAELoader", inputs: { vae_name: c.vae } };
  return { modelo: ["unet", 0], clip: ["clip", 0], vae: ["vae", 0] };
}
function conLoras(g: Grafo, modelo: Ref, loras: ParamsPlantilla["loras"]): Ref {
  let m = modelo;
  loras.forEach((l, i) => { const id = `lora${i + 1}`; g[id] = { class_type: "LoraLoaderModelOnly", inputs: { model: m, lora_name: l.nombre, strength_model: l.peso } }; m = [id, 0]; });
  return m;
}
const guardar = (g: Grafo, imagenes: Ref, prefijo: string) => { g.salida = { class_type: "SaveImage", inputs: { images: imagenes, filename_prefix: prefijo } }; };

/** Construye el grafo de la arquitectura pedida, o explica por qué no hay plantilla verificada. */
export function plantillaImagen(p: ParamsPlantilla): ResultadoPlantilla {
  const perfil = PERFILES[p.arquitectura];
  const variante = p.variante;
  const avisos: string[] = [];
  const fuentes: string[] = [];
  const dims = validarDimensiones(p.arquitectura, p.ancho, p.alto);
  if (dims.length) return { ok: false, motivo: dims.join(" ") };
  if (p.componentes.formatoUnet === "gguf" && p.arquitectura === "flux2") return fallo("FLUX.2 en GGUF no está en la lista de arquitecturas del cargador ComfyUI-GGUF @ 6ea2651 (flux, sd1, sdxl, sd3, aura, hidream, cosmos, ltxv, hyvid, wan, lumina2, qwen_image).");
  const pv = variante ? perfil.variantes?.[variante] : undefined;
  if (pv && !pv.verificado) avisos.push(`Parámetros SIN verificar en el código de ComfyUI para ${pv.nombre}: ${pv.fuente}.`);
  if (pv) fuentes.push(pv.fuente);
  const g: Grafo = {};

  if (p.modo === "editar") {
    if (p.arquitectura !== "qwen-image-edit") return fallo(`la edición por instrucción solo tiene plantilla para Qwen-Image Edit (blueprint «Image Edit (Qwen 2511)»); ${perfil.nombre} no la tiene (la de FLUX.2 Klein del blueprint oficial no está implementada aquí).`);
    if (!p.imagen) return { ok: false, motivo: "Falta la imagen a editar." };
    const c = cargadores(g, p.componentes, "qwen_image", false);
    if (typeof c === "string") return { ok: false, motivo: c };
    const m = conLoras(g, c.modelo, p.loras);
    g.img = { class_type: "LoadImage", inputs: { image: p.imagen } };
    g.escala = { class_type: "FluxKontextImageScale", inputs: { image: ["img", 0] } };
    g.sombra = { class_type: "ModelSamplingAuraFlow", inputs: { model: m, shift: 3.1 } };
    g.cfgnorm = { class_type: "CFGNorm", inputs: { model: ["sombra", 0], strength: 1 } };
    const plus = (p.editor ?? "plus") === "plus";
    const cod = (texto: string) => plus
      ? { class_type: "TextEncodeQwenImageEditPlus", inputs: { clip: c.clip, prompt: texto, vae: c.vae, image1: ["escala", 0] } }
      : { class_type: "TextEncodeQwenImageEdit", inputs: { clip: c.clip, prompt: texto, vae: c.vae, image: ["escala", 0] } };
    g.pos = cod(p.prompt);
    g.neg = cod(p.negativo);
    g.latente = { class_type: "VAEEncode", inputs: { pixels: ["escala", 0], vae: c.vae } };
    g.ks = { class_type: "KSampler", inputs: { model: ["cfgnorm", 0], seed: p.semilla, steps: p.pasos, cfg: p.cfg, sampler_name: "euler", scheduler: "simple", positive: ["pos", 0], negative: ["neg", 0], latent_image: ["latente", 0], denoise: 1 } };
    g.dec = { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: c.vae } };
    guardar(g, ["dec", 0], p.prefijo);
    avisos.push("La imagen se reescala con FluxKontextImageScale a una resolución preferida de Kontext: el resultado puede no tener el tamaño original.");
    fuentes.push("blueprints/Image Edit (Qwen 2511).json + comfy_extras/nodes_qwen.py");
    return { ok: true, grafo: g, avisos, fuentes };
  }

  const variantes = PLANTILLAS_TEXTO[p.arquitectura];
  if (!variantes) return fallo(`no hay plantilla de texto→imagen con cargadores separados para ${perfil.nombre}.`);
  if (!variante || !variantes.includes(variante)) return fallo(`variante «${variante ?? "sin identificar"}» de ${perfil.nombre} (hay plantilla para: ${variantes.join(", ")}).`);

  switch (p.arquitectura) {
    case "zimage": {
      const c = cargadores(g, p.componentes, "lumina2", false);
      if (typeof c === "string") return { ok: false, motivo: c };
      const m = conLoras(g, c.modelo, p.loras);
      g.sombra = { class_type: "ModelSamplingAuraFlow", inputs: { model: m, shift: 3 } };
      g.pos = { class_type: "CLIPTextEncode", inputs: { text: p.prompt, clip: c.clip } };
      g.neg = variante === "turbo"
        ? { class_type: "ConditioningZeroOut", inputs: { conditioning: ["pos", 0] } }
        : { class_type: "CLIPTextEncode", inputs: { text: p.negativo, clip: c.clip } };
      g.latente = { class_type: "EmptySD3LatentImage", inputs: { width: p.ancho, height: p.alto, batch_size: 1 } };
      g.ks = { class_type: "KSampler", inputs: { model: ["sombra", 0], seed: p.semilla, steps: p.pasos, cfg: p.cfg, sampler_name: "res_multistep", scheduler: "simple", positive: ["pos", 0], negative: ["neg", 0], latent_image: ["latente", 0], denoise: 1 } };
      g.dec = { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: c.vae } };
      guardar(g, ["dec", 0], p.prefijo);
      return { ok: true, grafo: g, avisos, fuentes };
    }
    case "flux": {
      const c = cargadores(g, p.componentes, "flux", true);
      if (typeof c === "string") return { ok: false, motivo: c };
      const m = conLoras(g, c.modelo, p.loras);
      g.pos = { class_type: "CLIPTextEncode", inputs: { text: p.prompt, clip: c.clip } };
      let positivo: Ref = ["pos", 0];
      if (variante === "dev") { g.guia = { class_type: "FluxGuidance", inputs: { conditioning: ["pos", 0], guidance: p.cfg } }; positivo = ["guia", 0]; }
      g.neg = { class_type: "ConditioningZeroOut", inputs: { conditioning: ["pos", 0] } };
      g.latente = { class_type: "EmptySD3LatentImage", inputs: { width: p.ancho, height: p.alto, batch_size: 1 } };
      g.ks = { class_type: "KSampler", inputs: { model: m, seed: p.semilla, steps: p.pasos, cfg: 1, sampler_name: "euler", scheduler: "simple", positive: positivo, negative: ["neg", 0], latent_image: ["latente", 0], denoise: 1 } };
      g.dec = { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: c.vae } };
      guardar(g, ["dec", 0], p.prefijo);
      return { ok: true, grafo: g, avisos, fuentes };
    }
    case "qwen-image": {
      const c = cargadores(g, p.componentes, "qwen_image", false);
      if (typeof c === "string") return { ok: false, motivo: c };
      const m = conLoras(g, c.modelo, p.loras);
      g.sombra = { class_type: "ModelSamplingAuraFlow", inputs: { model: m, shift: 3.1 } };
      g.pos = { class_type: "CLIPTextEncode", inputs: { text: p.prompt, clip: c.clip } };
      g.neg = { class_type: "CLIPTextEncode", inputs: { text: p.negativo, clip: c.clip } };
      g.latente = { class_type: "EmptySD3LatentImage", inputs: { width: p.ancho, height: p.alto, batch_size: 1 } };
      g.ks = { class_type: "KSampler", inputs: { model: ["sombra", 0], seed: p.semilla, steps: p.pasos, cfg: p.cfg, sampler_name: "euler", scheduler: "simple", positive: ["pos", 0], negative: ["neg", 0], latent_image: ["latente", 0], denoise: 1 } };
      g.dec = { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: c.vae } };
      guardar(g, ["dec", 0], p.prefijo);
      return { ok: true, grafo: g, avisos, fuentes };
    }
    case "flux2": {
      const c = cargadores(g, p.componentes, "flux2", false);
      if (typeof c === "string") return { ok: false, motivo: c };
      const m = conLoras(g, c.modelo, p.loras);
      g.pos = { class_type: "CLIPTextEncode", inputs: { text: p.prompt, clip: c.clip } };
      if (variante === "klein-base") {
        g.neg = { class_type: "CLIPTextEncode", inputs: { text: p.negativo, clip: c.clip } };
        g.guiador = { class_type: "CFGGuider", inputs: { model: m, positive: ["pos", 0], negative: ["neg", 0], cfg: p.cfg } };
        avisos.push("Topología de FLUX.2 Klein texto→imagen DERIVADA del blueprint de edición de Klein (sin blueprint propio de texto→imagen); nodos verificados.");
      } else {
        let cond: Ref = ["pos", 0];
        if (variante === "dev") { g.guia = { class_type: "FluxGuidance", inputs: { conditioning: ["pos", 0], guidance: p.cfg } }; cond = ["guia", 0]; }
        g.guiador = { class_type: "BasicGuider", inputs: { model: m, conditioning: cond } };
        if (variante === "klein-destilado") avisos.push("Topología de FLUX.2 Klein destilado derivada del blueprint de FLUX.2 Dev (BasicGuider); sin blueprint propio.");
      }
      g.ruido = { class_type: "RandomNoise", inputs: { noise_seed: p.semilla } };
      g.muestreador = { class_type: "KSamplerSelect", inputs: { sampler_name: "euler" } };
      g.sigmas = { class_type: "Flux2Scheduler", inputs: { steps: p.pasos, width: p.ancho, height: p.alto } };
      g.latente = { class_type: "EmptyFlux2LatentImage", inputs: { width: p.ancho, height: p.alto, batch_size: 1 } };
      g.ks = { class_type: "SamplerCustomAdvanced", inputs: { noise: ["ruido", 0], guider: ["guiador", 0], sampler: ["muestreador", 0], sigmas: ["sigmas", 0], latent_image: ["latente", 0] } };
      g.dec = { class_type: "VAEDecode", inputs: { samples: ["ks", 0], vae: c.vae } };
      guardar(g, ["dec", 0], p.prefijo);
      return { ok: true, grafo: g, avisos, fuentes };
    }
    default:
      return fallo(`${perfil.nombre} no tiene plantilla.`);
  }
}
