// Ayudante de las pruebas de «Secuencia cinematográfica»: ComfyUI FALSO (registra cada grafo, mide la concurrencia y devuelve PNG distintos)
// y un entorno de ejecutores con recursos (checkpoint SDXL + LoRA) y esquema opcional con IP-Adapter. SIMULADO: no hay GPU ni ComfyUI aquí.
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { olvidarAlmacenesAbiertos } from "../../../lib/lab/app/nucleo/almacen.ts";
import type { ContextoEjecutores } from "../../../lib/lab/app/ejecutores/index.ts";
import type { TrabajoFila } from "../../../lib/lab/app/nucleo/trabajos.ts";

export const NUCLEO = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [["sdxl-base.safetensors"]] } }, output: ["MODEL", "CLIP", "VAE"] },
  LoraLoader: { input: { required: { lora_name: [["estilo.safetensors"]] } }, output: ["MODEL", "CLIP"] },
  CLIPTextEncode: { input: { required: { text: ["STRING", {}], clip: ["CLIP"] } }, output: ["CONDITIONING"] },
  EmptyLatentImage: { input: { required: { width: ["INT", {}], height: ["INT", {}], batch_size: ["INT", {}] } }, output: ["LATENT"] },
  KSampler: { input: { required: { model: ["MODEL"], seed: ["INT", {}], steps: ["INT", {}], cfg: ["FLOAT", {}], sampler_name: [["euler"]], scheduler: [["normal"]], positive: ["CONDITIONING"], negative: ["CONDITIONING"], latent_image: ["LATENT"], denoise: ["FLOAT", {}] } }, output: ["LATENT"] },
  VAEEncode: { input: { required: { pixels: ["IMAGE"], vae: ["VAE"] } }, output: ["LATENT"] },
  ImageScale: { input: { required: { image: ["IMAGE"], upscale_method: [["lanczos"]], width: ["INT", {}], height: ["INT", {}], crop: [["disabled", "center"]] } }, output: ["IMAGE"] },
  VAEDecode: { input: { required: { samples: ["LATENT"], vae: ["VAE"] } }, output: ["IMAGE"] },
  SaveImage: { input: { required: { images: ["IMAGE"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
  LoadImage: { input: { required: { image: [["x.png"]] } }, output: ["IMAGE", "MASK"] },
};
export const IPA = {
  CLIPVisionLoader: { input: { required: { clip_name: [["CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors"]] } }, output: ["CLIP_VISION"] },
  IPAdapterModelLoader: { input: { required: { ipadapter_file: [["ip-adapter-plus_sdxl_vit-h.safetensors"]] } }, output: ["IPADAPTER"] },
  IPAdapterUnifiedLoader: { input: { required: { model: ["MODEL"], preset: [["STANDARD (medium strength)", "PLUS (high strength)", "PLUS FACE (portraits)"]] }, optional: { ipadapter: ["IPADAPTER"] } }, output: ["MODEL", "IPADAPTER"] },
  IPAdapter: { input: { required: { model: ["MODEL"], ipadapter: ["IPADAPTER"], image: ["IMAGE"], weight: ["FLOAT", {}], start_at: ["FLOAT", {}], end_at: ["FLOAT", {}], weight_type: [["standard", "prompt is more important", "style transfer"]] }, optional: { attn_mask: ["MASK"] } }, output: ["MODEL"] },
};
const licencia = { name: "x", url: "https://e.org", kind: "open", personalUse: true, commercialUse: "yes", commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" };
const base = { architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1", source: { origin: "local", url: null, retrievedAt: null }, license: licencia, sizeBytes: 1, sha256: null, dependencies: [], capabilities: [], conflictsWith: [], tests: [], references: [], inventory: "instalado", usage: "activado-automatico" };
export const CKPT = { ...base, id: "ckpt1", name: "sdxl-base", kind: "checkpoint", memory: { estimatedMB: 7000, measuredMB: null }, physicalPath: "/m/sdxl-base.safetensors" };
export const LORA = { ...base, id: "lora1", name: "estilo", kind: "lora", memory: { estimatedMB: 200, measuredMB: null }, physicalPath: "/m/estilo.safetensors" };
export const UPSCALER = { ...base, id: "up1", name: "4x-upscaler", kind: "upscaler", architecture: "upscaler", memory: { estimatedMB: 100, measuredMB: null }, physicalPath: "/m/4x-upscaler.pth" };

let contador = 0;
/** PNG mínimo válido (1x1) con bytes de relleno distintos en cada llamada: así cada versión tiene un sha256 propio. */
export function pngUnico(): Uint8Array {
  const b = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8ffff3f0005fe02fea75b4ba60000000049454e44ae426082", "hex");
  return new Uint8Array(Buffer.concat([b, Buffer.from(`#${++contador}-${Math.random()}`)]));
}
export type Envio = { grafo: Record<string, any>; entradas: { nombre: string; ruta: string }[] };
export function comfyFalso(o: { fallaEn?: number; alEjecutar?: (n: number) => void | Promise<void> } = {}) {
  const enviados: Envio[] = [];
  let activos = 0, maxActivos = 0;
  const cliente = () => ({
    async ejecutar(grafo: Record<string, unknown>, op: { entradas?: { nombre: string; ruta: string }[]; senal?: AbortSignal }) {
      activos++; maxActivos = Math.max(maxActivos, activos);
      try {
        enviados.push({ grafo: grafo as never, entradas: op.entradas ?? [] });
        const n = enviados.length;
        await o.alEjecutar?.(n);
        await new Promise((r) => setTimeout(r, 5));
        if (o.fallaEn === n) throw new Error("Corte simulado de ComfyUI.");
        if (op.senal?.aborted) throw new Error("cancelado");
        return [{ nombre: "x.png", mime: "image/png", datos: pngUnico() }];
      } finally { activos--; }
    },
  });
  return { cliente, enviados, maxActivos: () => maxActivos };
}
export async function entornoEjecutores(o: { esquema?: Record<string, unknown>; recursos?: unknown[]; comfy?: boolean } = {}) {
  const datos = await mkdtemp(join(tmpdir(), "nx-sq-"));
  await mkdir(join(datos, "tablas"), { recursive: true });
  await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify(o.recursos ?? [CKPT, LORA]));
  olvidarAlmacenesAbiertos(datos);
  const sub = join(datos, "subidas"); await mkdir(sub, { recursive: true });
  const archivos: Record<string, string> = {};
  for (const id of ["ref1", "ref2", "base1"]) { archivos[id] = join(sub, `${id}.png`); await writeFile(archivos[id], pngUnico()); }
  const ok = o.comfy !== false;
  const motor = { estado: async () => ({ comfy: ok ? { ok: true, version: null, dispositivos: [{ nombre: "x", vramTotalMB: 24000, vramLibreMB: 20000 }], nodos: 1 } : { ok: false, motivo: "ComfyUI no responde." }, llm: { ok: false, motivo: "" }, ffmpeg: { ok: true, version: "t" }, gpu: { ok: false, motivo: "" } }), esquema: () => o.esquema ?? NUCLEO };
  const c: ContextoEjecutores = {
    datos, ajustes: async () => ({ comfyUrl: "http://127.0.0.1:1" }) as never, motor: () => motor as never,
    rutaSubida: async (dueno, id) => { if (dueno !== "u1" || !archivos[id]) throw new Error("Archivo de entrada no encontrado."); return archivos[id]; },
  };
  return { datos, c, dirSalida: async (n: string) => { const d = join(datos, "salidas", n); await mkdir(d, { recursive: true }); return d; } };
}
export const trabajo = (parametros: unknown, id = "t1", tipo = "secuencia-imagenes"): TrabajoFila => ({ id, ownerId: "u1", tipo, titulo: "t", parametros, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });
