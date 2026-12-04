/**
 * Catálogo de serie de motores de Nexus AI Engine.
 *
 * Qué hace: declara comfyui, lightx2v, ffmpeg, rife, film y seedvr2. ComfyUI y
 * LightX2V son ALIADOS (no se sustituyen). Todos los requisitos de VRAM/RAM son
 * ESTIMACIONES (estimado: true) sin medir en hardware real; el nivel de
 * validación es deliberadamente conservador.
 *
 * Al integrarse: sustituir/ajustar con lo que el motor real reporte (lib/engine/
 * para ComfyUI) y con el historial medido (historial.ts).
 *
 * Sin verificar: TODO lo que dependa de GPU o Windows. Nombres de modelos y
 * opciones de LightX2V extraídos de su README y de lightx2v/server (Apache-2.0,
 * ModelTC/LightX2V), solo leídos, no ejecutados.
 */
import type { DeclaracionMotor, Requisito } from "./declaracion.ts";

const GB = 1024;

function req(r: Omit<Requisito, "estimado">): Requisito {
  return { ...r, estimado: true };
}

export const COMFYUI: DeclaracionMotor = {
  id: "comfyui",
  nombre: "ComfyUI",
  tipo: "generacion",
  aliado: true,
  pesado: true,
  modelos: ["sdxl", "flux", "qwen-image", "wan2.1-i2v-14b", "wan2.2-i2v-a14b", "wan2.2-ti2v-5b"],
  formatos: ["bf16", "fp16", "fp8", "gguf"],
  operaciones: ["texto-a-imagen", "imagen-a-imagen", "imagen-a-video", "animar-personaje", "preparar", "refinar"],
  dependencias: [
    { tipo: "binario", nombre: "python" },
    { tipo: "paquete", nombre: "torch" },
    { tipo: "nodo", nombre: "ComfyUI-WanVideoWrapper" },
  ],
  requisitos: [
    req({ operacion: "texto-a-imagen", formato: "bf16", vramMinMB: 16 * GB, ramMinMB: 24 * GB }),
    req({ operacion: "texto-a-imagen", formato: "fp8", vramMinMB: 10 * GB, ramMinMB: 16 * GB }),
    req({ operacion: "texto-a-imagen", formato: "gguf", vramMinMB: 8 * GB, ramMinMB: 16 * GB }),
    req({ operacion: "imagen-a-imagen", formato: "fp8", vramMinMB: 10 * GB, ramMinMB: 16 * GB }),
    req({ operacion: "imagen-a-video", formato: "fp8", vramMinMB: 14 * GB, ramMinMB: 32 * GB, optimizaciones: ["offload-bloque"] }),
    req({ operacion: "imagen-a-video", formato: "bf16", vramMinMB: 32 * GB, ramMinMB: 48 * GB }),
    req({ operacion: "animar-personaje", formato: "fp8", vramMinMB: 16 * GB, ramMinMB: 32 * GB, optimizaciones: ["offload-bloque"] }),
    req({ operacion: "preparar", formato: "fp16", vramMinMB: 4 * GB, ramMinMB: 8 * GB }),
    req({ operacion: "refinar", formato: "fp8", vramMinMB: 10 * GB, ramMinMB: 16 * GB }),
  ],
  arquitecturasCuda: [75],
  sistemas: ["windows", "linux"],
  optimizaciones: ["offload-bloque", "sage-attn", "flash-attn", "vae-tiling", "teacache"],
  lora: { soporta: true, familias: ["sdxl", "flux", "qwen-image", "wan"] },
  cancelacion: true,
  reanudacion: "paso",
  calidadEsperada: 90,
  velocidadRelativa: 5,
  disponibilidad: { sonda: "GET /system_stats en el servidor local de ComfyUI (127.0.0.1)" },
  validacion: "Pendiente de GPU",
  notas: "Aliado: preparación y refinado de flujos. Requisitos estimados; sin ejecución real en este laboratorio.",
};

export const LIGHTX2V: DeclaracionMotor = {
  id: "lightx2v",
  nombre: "LightX2V",
  tipo: "generacion",
  aliado: true,
  pesado: true,
  modelos: ["wan2.1-t2v-14b", "wan2.1-i2v-14b", "wan2.2-t2v-a14b", "wan2.2-i2v-a14b", "wan2.2-ti2v-5b", "qwen-image"],
  formatos: ["bf16", "fp8", "int8", "nvfp4"],
  operaciones: ["texto-a-video", "imagen-a-video", "texto-a-imagen"],
  dependencias: [
    { tipo: "paquete", nombre: "lightx2v" },
    { tipo: "paquete", nombre: "torch" },
    { tipo: "paquete", nombre: "sageattention" },
    { tipo: "paquete", nombre: "lightx2v_kernel (solo nvfp4)" },
  ],
  requisitos: [
    req({ operacion: "texto-a-video", formato: "bf16", vramMinMB: 40 * GB, ramMinMB: 48 * GB }),
    req({ operacion: "texto-a-video", formato: "bf16", vramMinMB: 12 * GB, ramMinMB: 64 * GB, optimizaciones: ["offload-bloque", "lightvae"] }),
    req({ operacion: "texto-a-video", formato: "fp8", vramMinMB: 20 * GB, ramMinMB: 32 * GB, optimizaciones: ["sage-attn"] }),
    req({ operacion: "texto-a-video", formato: "int8", vramMinMB: 16 * GB, ramMinMB: 32 * GB, optimizaciones: ["offload-bloque", "sage-attn", "lighttae"] }),
    req({ operacion: "texto-a-video", formato: "fp8", vramMinMB: 12 * GB, ramMinMB: 32 * GB, optimizaciones: ["pocos-pasos", "offload-bloque", "lighttae"] }),
    req({ operacion: "texto-a-video", formato: "nvfp4", vramMinMB: 14 * GB, ramMinMB: 32 * GB, optimizaciones: ["pocos-pasos"], arquitecturaMin: 120 }),
    req({ operacion: "imagen-a-video", formato: "bf16", vramMinMB: 40 * GB, ramMinMB: 48 * GB }),
    req({ operacion: "imagen-a-video", formato: "bf16", vramMinMB: 12 * GB, ramMinMB: 64 * GB, optimizaciones: ["offload-bloque", "lightvae"] }),
    req({ operacion: "imagen-a-video", formato: "fp8", vramMinMB: 20 * GB, ramMinMB: 32 * GB, optimizaciones: ["sage-attn"] }),
    req({ operacion: "imagen-a-video", formato: "int8", vramMinMB: 16 * GB, ramMinMB: 32 * GB, optimizaciones: ["offload-bloque", "sage-attn", "lighttae"] }),
    req({ operacion: "imagen-a-video", formato: "fp8", vramMinMB: 12 * GB, ramMinMB: 32 * GB, optimizaciones: ["pocos-pasos", "offload-bloque", "lighttae"] }),
    req({ operacion: "imagen-a-video", formato: "nvfp4", vramMinMB: 14 * GB, ramMinMB: 32 * GB, optimizaciones: ["pocos-pasos"], arquitecturaMin: 120 }),
    req({ operacion: "texto-a-imagen", formato: "bf16", vramMinMB: 40 * GB, ramMinMB: 48 * GB }),
    req({ operacion: "texto-a-imagen", formato: "fp8", vramMinMB: 16 * GB, ramMinMB: 32 * GB, optimizaciones: ["offload-bloque"] }),
    req({ operacion: "texto-a-imagen", formato: "int8", vramMinMB: 14 * GB, ramMinMB: 32 * GB, optimizaciones: ["offload-bloque"] }),
  ],
  arquitecturasCuda: [80],
  sistemas: ["linux", "windows"],
  optimizaciones: ["offload-bloque", "teacache", "magcache", "sage-attn", "flash-attn", "lightvae", "lighttae", "pocos-pasos", "cuantizacion"],
  lora: { soporta: true, familias: ["wan", "qwen-image"] },
  cancelacion: true,
  reanudacion: "ninguna",
  calidadEsperada: 88,
  velocidadRelativa: 9,
  disponibilidad: { sonda: "GET /health en el servidor local de LightX2V (127.0.0.1)" },
  validacion: "Pendiente de GPU",
  notas:
    "Aliado: inferencia rápida. Soporte en Windows sin verificar (el proyecto es principalmente Linux). Cancelación vía DELETE /v1/tasks/{id}; sin reanudación entre reinicios. nvfp4 requiere GPU Blackwell (sm_120) y kernels propios.",
};

export const FFMPEG: DeclaracionMotor = {
  id: "ffmpeg",
  nombre: "FFmpeg",
  tipo: "utilidad",
  aliado: true,
  pesado: false,
  modelos: [],
  formatos: [],
  operaciones: ["unir", "codificar"],
  dependencias: [{ tipo: "binario", nombre: "ffmpeg" }],
  requisitos: [
    req({ operacion: "unir", vramMinMB: 0, ramMinMB: 512 }),
    req({ operacion: "codificar", vramMinMB: 0, ramMinMB: 1 * GB }),
  ],
  arquitecturasCuda: [],
  sistemas: ["windows", "linux", "macos"],
  optimizaciones: [],
  lora: { soporta: false, familias: [] },
  cancelacion: true,
  reanudacion: "paso",
  calidadEsperada: 95,
  velocidadRelativa: 8,
  disponibilidad: { sonda: "ejecutar `ffmpeg -version` (sin red)" },
  validacion: "Probado automáticamente",
  notas: "Probado automáticamente solo en utilidades (unir/codificar) con dobles; sin codecs de GPU.",
};

export const RIFE: DeclaracionMotor = {
  id: "rife",
  nombre: "RIFE",
  tipo: "postproceso",
  aliado: true,
  pesado: true,
  modelos: [],
  formatos: ["fp16"],
  operaciones: ["interpolar"],
  dependencias: [{ tipo: "paquete", nombre: "rife-ncnn-vulkan o nodo de ComfyUI equivalente" }],
  requisitos: [req({ operacion: "interpolar", formato: "fp16", vramMinMB: 3 * GB, ramMinMB: 6 * GB, optimizaciones: ["vae-tiling"] })],
  arquitecturasCuda: [75],
  sistemas: ["windows", "linux"],
  optimizaciones: ["vae-tiling"],
  lora: { soporta: false, familias: [] },
  cancelacion: true,
  reanudacion: "paso",
  calidadEsperada: 80,
  velocidadRelativa: 8,
  disponibilidad: { sonda: "comprobar binario/nodo de RIFE instalado" },
  validacion: "Pendiente de GPU",
};

export const FILM: DeclaracionMotor = {
  id: "film",
  nombre: "FILM (Frame Interpolation for Large Motion)",
  tipo: "postproceso",
  aliado: true,
  pesado: true,
  modelos: [],
  formatos: ["fp16"],
  operaciones: ["interpolar"],
  dependencias: [{ tipo: "paquete", nombre: "film-net o nodo de ComfyUI equivalente" }],
  requisitos: [req({ operacion: "interpolar", formato: "fp16", vramMinMB: 6 * GB, ramMinMB: 8 * GB })],
  arquitecturasCuda: [75],
  sistemas: ["windows", "linux"],
  optimizaciones: [],
  lora: { soporta: false, familias: [] },
  cancelacion: true,
  reanudacion: "paso",
  calidadEsperada: 85,
  velocidadRelativa: 4,
  disponibilidad: { sonda: "comprobar paquete/nodo de FILM instalado" },
  validacion: "Pendiente de GPU",
  notas: "Mejor con movimientos grandes; más lento que RIFE.",
};

export const SEEDVR2: DeclaracionMotor = {
  id: "seedvr2",
  nombre: "SeedVR2",
  tipo: "postproceso",
  aliado: true,
  pesado: true,
  modelos: [],
  formatos: ["fp16", "fp8", "gguf"],
  operaciones: ["restaurar", "ampliar"],
  dependencias: [{ tipo: "nodo", nombre: "ComfyUI-SeedVR2_VideoUpscaler" }],
  requisitos: [
    req({ operacion: "restaurar", formato: "fp16", vramMinMB: 24 * GB, ramMinMB: 32 * GB }),
    req({ operacion: "restaurar", formato: "fp8", vramMinMB: 12 * GB, ramMinMB: 24 * GB, optimizaciones: ["vae-tiling", "offload-bloque"] }),
    req({ operacion: "restaurar", formato: "gguf", vramMinMB: 8 * GB, ramMinMB: 24 * GB, optimizaciones: ["vae-tiling", "offload-bloque"] }),
    req({ operacion: "ampliar", formato: "fp16", vramMinMB: 24 * GB, ramMinMB: 32 * GB }),
    req({ operacion: "ampliar", formato: "fp8", vramMinMB: 12 * GB, ramMinMB: 24 * GB, optimizaciones: ["vae-tiling", "offload-bloque"] }),
  ],
  arquitecturasCuda: [80],
  sistemas: ["windows", "linux"],
  optimizaciones: ["vae-tiling", "offload-bloque", "flash-attn"],
  lora: { soporta: false, familias: [] },
  cancelacion: true,
  reanudacion: "paso",
  calidadEsperada: 92,
  velocidadRelativa: 2,
  disponibilidad: { sonda: "comprobar nodo SeedVR2 y pesos en ComfyUI" },
  validacion: "Pendiente de GPU",
  notas: "Muy exigente en VRAM; no se debe forzar en todos los vídeos.",
};

export function catalogoDeSerie(): DeclaracionMotor[] {
  return [COMFYUI, LIGHTX2V, FFMPEG, RIFE, FILM, SEEDVR2].map((m) => structuredClone(m));
}
