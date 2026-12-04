// Carpetas típicas donde el usuario guarda modelos en Windows, como PLANTILLAS configurables, y mapeo de subcarpetas de
// ComfyUI/Forge-Neo a tipo esperado (solo una PISTA: la cabecera del archivo manda, ver clasificar.ts).
// TODAS las rutas son suposiciones "sin verificar en el PC": hay que confirmarlas con el usuario y pasarlas por el
// escaneo de inventario.ts (que valida raíces permitidas). Este módulo no toca el disco.
// Integración: la lista resultante se inyectaría como raíces permitidas en ajustes de la biblioteca (Fase 6.2).
// Por verificar: ubicación real de ComfyUI/Pinokio/Forge-Neo y nombres exactos de subcarpetas de cada versión.
import { win32 } from "node:path";
import type { TipoModelo } from "./clasificar.ts";

export type PlantillaCarpeta = {
  id: string;
  origen: "lora" | "text_encoders" | "descargas" | "comfyui" | "pinokio" | "forge-neo";
  etiqueta: string;
  ruta: string; // ruta Windows (puede llevar un "*" en la plantilla de Pinokio)
  tipoEsperado: TipoModelo | null; // pista; la cabecera manda
  estado: "sin verificar en el PC";
};

export type ConfiguracionCarpetas = {
  carpetaLora?: string;
  carpetaTextEncoders?: string;
  comfyui?: string;
  pinokio?: string;
  forgeNeo?: string;
  /** Carpeta de descargas de Nexusjutsu (decisión del usuario, 2026-12-04): por defecto D:\\descargas_nexusjutsu. */
  carpetaDescargas?: string;
  /** Sistema para el que se generan las plantillas (por defecto el actual). La carpeta de descargas solo aplica en "win32". */
  plataforma?: NodeJS.Platform;
  /** Si se indica, solo se generan las plantillas de estos orígenes. */
  origenes?: PlantillaCarpeta["origen"][];
};

export const CONFIGURACION_POR_DEFECTO: Required<Omit<ConfiguracionCarpetas, "origenes" | "plataforma">> = {
  carpetaLora: "D:\\lora",
  carpetaTextEncoders: "D:\\text_encoders",
  carpetaDescargas: "D:\\descargas_nexusjutsu",
  comfyui: "D:\\ComfyUI",
  pinokio: "D:\\pinokio",
  forgeNeo: "D:\\Forge-Neo",
};

/** Subcarpetas de ComfyUI/models -> tipo esperado (claves en minúsculas). null = sin tipo de modelo clasificable. */
export const TIPO_POR_SUBCARPETA_COMFYUI: Readonly<Record<string, TipoModelo | null>> = {
  checkpoints: "modelo-base", diffusion_models: "modelo-base", unet: "modelo-base",
  loras: "lora", lora: "lora",
  vae: "vae",
  text_encoders: "codificador-texto", clip: "codificador-texto",
  clip_vision: "clip-vision",
  controlnet: "controlnet",
  upscale_models: "upscaler",
  ipadapter: "ipadapter",
  embeddings: null, hypernetworks: null, vae_approx: null, style_models: null, gligen: null, photomaker: null,
};

/** Subcarpetas de Forge-Neo/models (minúsculas) -> tipo esperado. */
export const TIPO_POR_SUBCARPETA_FORGE: Readonly<Record<string, TipoModelo | null>> = {
  "stable-diffusion": "modelo-base", lora: "lora", lycoris: "lycoris", vae: "vae", text_encoder: "codificador-texto",
  controlnet: "controlnet", esrgan: "upscaler", realesrgan: "upscaler", swinir: "upscaler", clipvision: "clip-vision", ipadapter: "ipadapter",
  embeddings: null, hypernetworks: null,
};

const plantilla = (origen: PlantillaCarpeta["origen"], id: string, etiqueta: string, ruta: string, tipoEsperado: TipoModelo | null): PlantillaCarpeta =>
  ({ id, origen, etiqueta, ruta, tipoEsperado, estado: "sin verificar en el PC" });

export function plantillasCarpetas(config: ConfiguracionCarpetas = {}): PlantillaCarpeta[] {
  const cfg = { ...CONFIGURACION_POR_DEFECTO, ...config };
  const salida: PlantillaCarpeta[] = [
    plantilla("lora", "lora", "Carpeta de LoRA", cfg.carpetaLora, "lora"),
    plantilla("text_encoders", "text_encoders", "Carpeta de codificadores de texto", cfg.carpetaTextEncoders, "codificador-texto"),
  ];
  // Carpeta de descargas: ruta de Windows, solo se propone en Windows. Es una PISTA para el escaneo (solo lectura, sin mover nada).
  if ((config.plataforma ?? process.platform) === "win32") {
    salida.push(plantilla("descargas", "descargas", "Carpeta de descargas de Nexusjutsu", cfg.carpetaDescargas, null));
  }
  for (const [sub, tipo] of Object.entries(TIPO_POR_SUBCARPETA_COMFYUI)) {
    salida.push(plantilla("comfyui", `comfyui/${sub}`, `ComfyUI: models/${sub}`, win32.join(cfg.comfyui, "models", sub), tipo));
  }
  salida.push(plantilla("pinokio", "pinokio/api", "Pinokio: api/*/app/models (sustituir * por cada app)", win32.join(cfg.pinokio, "api", "*", "app", "models"), null));
  for (const [sub, tipo] of Object.entries(TIPO_POR_SUBCARPETA_FORGE)) {
    salida.push(plantilla("forge-neo", `forge-neo/${sub}`, `Forge-Neo: models/${sub}`, win32.join(cfg.forgeNeo, "models", sub), tipo));
  }
  return config.origenes ? salida.filter((p) => config.origenes!.includes(p.origen)) : salida;
}

/** Sustituye el "*" de la plantilla de Pinokio por nombres de apps ya listados (inyectados; sin tocar disco). */
export function expandirPinokio(config: ConfiguracionCarpetas, nombresApps: string[]): PlantillaCarpeta[] {
  const cfg = { ...CONFIGURACION_POR_DEFECTO, ...config };
  return nombresApps
    .filter((n) => n.length > 0 && !/[\\/:*?"<>|]/.test(n) && n !== "." && n !== "..")
    .map((n) => plantilla("pinokio", `pinokio/${n}`, `Pinokio: ${n}`, win32.join(cfg.pinokio, "api", n, "app", "models"), null));
}

/** Pista de tipo por carpeta: mira los segmentos de la ruta (de dentro a fuera). Solo orientativa. */
export function pistaTipoPorCarpeta(ruta: string): TipoModelo | null {
  const segs = ruta.split(/[\\/]+/).map((s) => s.toLowerCase()).reverse();
  for (const s of segs) {
    if (Object.hasOwn(TIPO_POR_SUBCARPETA_COMFYUI, s)) return TIPO_POR_SUBCARPETA_COMFYUI[s];
    if (Object.hasOwn(TIPO_POR_SUBCARPETA_FORGE, s)) return TIPO_POR_SUBCARPETA_FORGE[s];
    if (s === "text_encoders") return "codificador-texto";
  }
  return null;
}
