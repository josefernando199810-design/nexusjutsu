/*
 * GENERADORES de workflows `<id>.api.json` para la auditoría de modelos (docs/lab/auditoria/AUDITORIA_MODELOS.md): hasta ahora solo había
 * grafos para texto→imagen (checkpoint), imagen→imagen y LoRA. Aquí se generan, a partir de módulos YA verificados, los de:
 *   · imagen por ARQUITECTURA (lib/lab/workflows/plantillas-imagen.ts): Z-Image, FLUX.1, FLUX.2 (Klein), Qwen-Image, Qwen-Image Edit,
 *     más SDXL y SD1.5 (CheckpointLoaderSimple, como el caso «texto-imagen-checkpoint» pero con la resolución propia de cada familia);
 *   · GENJUTSU / vídeo / seguimiento / interpolación / escalado: a partir de las PLANTILLAS de lib/lab/genjutsu/workflows (cargadas por nombre
 *     en tiempo de ejecución; si no existen o falta algún valor, el caso queda «no aplicable» con su motivo: NUNCA se inventa un grafo).
 * Los marcadores del motor ({{modelo}}, {{prompt}}, {{semilla}}, {{pasos}}, {{cfg}}, {{ancho}}, {{alto}}, {{ref:<id>}}, {{enc1}}, {{enc2}}, {{vae}})
 * se conservan en el grafo; los nombres de text encoder/VAE salen de `parametros` del caso (valores habituales de los blueprints de ComfyUI;
 * hay que confirmarlos con los archivos instalados en el PC). Sin ejecutar nada: módulo puro salvo `escribirWorkflows` (escribe en la carpeta pedida).
 * Falta verificar: ejecución real con GPU y los modelos reales (pendiente de GPU/Windows).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PERFILES, parametrosPorCalidad, validarDimensiones, type Arquitectura } from "../edicion/imagen-arquitectura.ts";
import { plantillaImagen, type Grafo } from "../workflows/plantillas-imagen.ts";
import { cargarCasos, type DefCaso } from "./casos.ts";

const PROMPT = "a red fox sitting on a mossy rock, soft morning light, detailed fur";
const NEGATIVO = "blurry, low quality, watermark";
const SENT_SEMILLA = 987654321, SENT_CFG = 0.123456;

export type DefArquitectura = {
  casoId: string; arquitectura: Arquitectura; variante: string | null; modo: "texto" | "editar" | "checkpoint";
  funcion: "texto-imagen" | "edicion"; clases: ("modelo-imagen" | "checkpoint")[]; familias: string[];
  encoders: string[]; vae: string; titulo: string; notas: string;
};
const NOTA_NOMBRES = "Los nombres de text encoder y VAE (parámetros enc1/enc2/vae) son los de los blueprints de ComfyUI: confírmalos con los archivos instalados y edítalos en el caso si difieren.";
export const ARQUITECTURAS_CASOS: readonly DefArquitectura[] = [
  { casoId: "texto-imagen-zimage", arquitectura: "zimage", variante: "turbo", modo: "texto", funcion: "texto-imagen", clases: ["modelo-imagen"], familias: ["z-image"], encoders: ["qwen_3_4b.safetensors"], vae: "ae.safetensors", titulo: "Texto a imagen · Z-Image (UNET + text encoder + VAE separados)", notas: `Plantilla «turbo» de plantillas-imagen.ts (también carga Z-Image Base, con pasos/cfg de Turbo). ${NOTA_NOMBRES}` },
  { casoId: "texto-imagen-flux1", arquitectura: "flux", variante: "dev", modo: "texto", funcion: "texto-imagen", clases: ["modelo-imagen"], familias: ["flux1"], encoders: ["clip_l.safetensors", "t5xxl_fp16.safetensors"], vae: "ae.safetensors", titulo: "Texto a imagen · FLUX.1 (DualCLIPLoader)", notas: `Plantilla «dev» (FluxGuidance); FLUX.1 Schnell funciona con la misma topología. ${NOTA_NOMBRES}` },
  { casoId: "texto-imagen-flux2", arquitectura: "flux2", variante: "klein-base", modo: "texto", funcion: "texto-imagen", clases: ["modelo-imagen"], familias: ["flux2"], encoders: ["qwen_3_4b.safetensors"], vae: "flux2-vae.safetensors", titulo: "Texto a imagen · FLUX.2 Klein (SamplerCustomAdvanced)", notas: `Plantilla «klein-base». FLUX.2 Dev usa otro text encoder (mistral_3_small_flux2_fp8.safetensors): edita enc1 en el caso si se audita. ${NOTA_NOMBRES}` },
  { casoId: "texto-imagen-qwen-image", arquitectura: "qwen-image", variante: "base", modo: "texto", funcion: "texto-imagen", clases: ["modelo-imagen"], familias: ["qwen-image"], encoders: ["qwen_2.5_vl_7b_fp8_scaled.safetensors"], vae: "qwen_image_vae.safetensors", titulo: "Texto a imagen · Qwen-Image", notas: NOTA_NOMBRES },
  { casoId: "edicion-qwen-image-edit", arquitectura: "qwen-image-edit", variante: "base", modo: "editar", funcion: "edicion", clases: ["modelo-imagen"], familias: ["qwen-image"], encoders: ["qwen_2.5_vl_7b_fp8_scaled.safetensors"], vae: "qwen_image_vae.safetensors", titulo: "Edición de imagen · Qwen-Image Edit (imagen de referencia + instrucción)", notas: `Plantilla de edición «plus». ${NOTA_NOMBRES}` },
  { casoId: "texto-imagen-sdxl", arquitectura: "sdxl", variante: null, modo: "checkpoint", funcion: "texto-imagen", clases: ["checkpoint"], familias: ["sdxl", "sdxl-pony", "sdxl-illustrious"], encoders: [], vae: "", titulo: "Texto a imagen · SDXL (checkpoint, 1024 px)", notas: "Mismo grafo que «texto-imagen-checkpoint» con la resolución propia de SDXL (el caso genérico usa 512 px)." },
  { casoId: "texto-imagen-sd15", arquitectura: "sd15", variante: null, modo: "checkpoint", funcion: "texto-imagen", clases: ["checkpoint"], familias: ["sd15"], encoders: [], vae: "", titulo: "Texto a imagen · SD 1.5 (checkpoint, 512 px)", notas: "Mismo grafo que «texto-imagen-checkpoint», acotado a la familia SD 1.5." },
];

const reemplazarClaves = (g: Grafo): Grafo => {
  const o = structuredClone(g);
  for (const n of Object.values(o)) for (const [k, v] of Object.entries(n.inputs)) {
    if ((k === "seed" || k === "noise_seed") && typeof v === "number") n.inputs[k] = "{{semilla}}";
    else if (k === "steps" && typeof v === "number") n.inputs[k] = "{{pasos}}";
    else if (k === "width" && typeof v === "number") n.inputs[k] = "{{ancho}}";
    else if (k === "height" && typeof v === "number") n.inputs[k] = "{{alto}}";
    else if ((k === "cfg" || k === "guidance") && v === SENT_CFG) n.inputs[k] = "{{cfg}}";
  }
  return o;
};

function grafoCheckpoint(): Grafo {
  return {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "{{modelo}}" } },
    "2": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}", clip: ["1", 1] } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: "{{negativo}}", clip: ["1", 1] } },
    "4": { class_type: "EmptyLatentImage", inputs: { width: "{{ancho}}", height: "{{alto}}", batch_size: 1 } },
    "5": { class_type: "KSampler", inputs: { seed: "{{semilla}}", steps: "{{pasos}}", cfg: "{{cfg}}", sampler_name: "euler", scheduler: "normal", denoise: 1, model: ["1", 0], positive: ["2", 0], negative: ["3", 0], latent_image: ["4", 0] } },
    "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
    "7": { class_type: "SaveImage", inputs: { filename_prefix: "nexus_auditoria", images: ["6", 0] } },
  };
}

export function grafoArquitectura(d: DefArquitectura): { ok: true; grafo: Grafo; avisos: string[] } | { ok: false; motivo: string } {
  if (d.modo === "checkpoint") return { ok: true, grafo: grafoCheckpoint(), avisos: [] };
  const r = plantillaImagen({
    arquitectura: d.arquitectura, variante: d.variante, modo: d.modo === "editar" ? "editar" : "texto",
    componentes: { unet: "{{modelo}}", formatoUnet: "safetensors", encoders: d.encoders.map((_, i) => `{{enc${i + 1}}}`), formatoEncoder: "safetensors", vae: "{{vae}}" },
    loras: [], prompt: "{{prompt}}", negativo: "{{negativo}}", semilla: SENT_SEMILLA, pasos: 20, cfg: SENT_CFG, ancho: 1024, alto: 1024,
    ...(d.modo === "editar" ? { imagen: "{{ref:imagen-base}}", editor: "plus" as const } : {}), prefijo: "nexus_auditoria",
  });
  if (!r.ok) return { ok: false, motivo: r.motivo };
  return { ok: true, grafo: reemplazarClaves(r.grafo), avisos: r.avisos };
}

/** Definición del caso (JSON de lib/lab/auditoria-modelos/casos/) de una arquitectura: parámetros rápida/calidad coherentes con su perfil. */
export function casoDeArquitectura(d: DefArquitectura): DefCaso {
  const perfil = PERFILES[d.arquitectura];
  const normal = parametrosPorCalidad(d.arquitectura, d.variante, "Normal");
  const cfg = normal?.cfg ?? (d.arquitectura === "sd15" ? 7 : d.arquitectura === "sdxl" ? 6 : 4);
  const pasosCalidad = normal?.pasos ?? (d.modo === "checkpoint" ? 25 : 20);
  const lado = (calidad: boolean): number => {
    const ideal = calidad ? (d.arquitectura === "sd15" ? 512 : 1024) : (d.arquitectura === "sdxl" ? 768 : 512);
    return validarDimensiones(d.arquitectura, ideal, ideal).length ? 1024 : ideal;
  };
  const usaNeg = d.variante ? (perfil.variantes?.[d.variante]?.usaNegativo ?? perfil.usaNegativo) : perfil.usaNegativo;
  const comunes = { prompt: PROMPT, negativo: usaNeg ? NEGATIVO : "", semilla: 123456, cfg };
  const nombres: Record<string, string> = {};
  d.encoders.forEach((e, i) => { nombres[`enc${i + 1}`] = e; });
  if (d.vae) nombres.vae = d.vae;
  const fase = (calidad: boolean) => ({ workflow: null, ollama: null, repeticiones: calidad ? 3 : 1, timeoutMs: calidad ? 1_800_000 : 900_000, parametros: { ...comunes, ...nombres, ancho: lado(calidad), alto: lado(calidad), pasos: calidad ? pasosCalidad : Math.min(4, pasosCalidad) } });
  return {
    id: d.casoId, funcion: d.funcion, titulo: d.titulo, motor: "comfyui", aplicaA: { clases: [...d.clases], familias: [...d.familias] },
    referencias: d.modo === "editar" ? ["imagen-base"] : [], rapida: fase(false), calidad: fase(true), notas: `${d.notas} Workflow generado por lib/lab/auditoria-modelos/generar-casos.ts (<id>.api.json).`,
  } as DefCaso;
}

// ---------- GENJUTSU / vídeo / segmentación / interpolación / escalado ----------
type Valor = string | number | boolean;
export type MapaGenjutsu = { casoId: string; plantilla: string; valores: Record<string, Valor> };
const REF_VIDEO = "{{ref:video-base}}";
/** Casos de la auditoría que se conectan a plantillas de lib/lab/genjutsu/workflows. El resto de casos de vídeo/segmentación quedan «no aplicables». */
export const MAPA_GENJUTSU: readonly MapaGenjutsu[] = [
  { casoId: "interpolacion", plantilla: "interpolacion_rife", valores: { video: REF_VIDEO, modelo_rife: "{{modelo}}", multiplicador: 2, fps_salida: 32, prefijo: "nexus_auditoria" } },
  { casoId: "seguimiento", plantilla: "seguimiento_sam2", valores: { video: REF_VIDEO, modelo_sam2: "{{modelo}}", fps: 16, prefijo: "nexus_auditoria", puntos: JSON.stringify([{ x: 256, y: 256 }]) } },
  { casoId: "escalado-video-seedvr2", plantilla: "restauracion_seedvr2", valores: { video: REF_VIDEO, modelo_dit: "{{modelo}}", modelo_vae_seedvr: "ema_vae_fp16.safetensors", fps: 16, resolucion: 512, lote: 5, semilla: 42, prefijo: "nexus_auditoria" } },
];
export const MOTIVOS_SIN_PLANTILLA: Readonly<Record<string, string>> = {
  segmentacion: "no hay plantilla GENJUTSU de segmentación sobre una imagen (SAM 2 está solo como seguimiento de vídeo: caso «seguimiento»).",
  restauracion: "las plantillas de restauración de GENJUTSU (SeedVR2) trabajan sobre vídeo: se auditan en «escalado-video-seedvr2»; este caso usa una imagen.",
  escalado: "no hay plantilla de escalado de imagen verificada; el escalado de vídeo se audita en «escalado-video-seedvr2».",
  "intercambio-movimiento": "la plantilla «fragmento_vace» exige un vídeo de máscara de control que la auditoría no genera (referencias: imagen-base, mascara, video-base, audio-base): no se inventa.",
  "imagen-video": "ninguna plantilla de lib/lab/genjutsu/workflows cubre imagen→vídeo directo (fragmento_vace necesita vídeo de control y máscara).",
  "texto-video": "ninguna plantilla de lib/lab/genjutsu/workflows cubre texto→vídeo directo (fragmento_vace necesita vídeo de control y máscara).",
  "texto-imagen-difusion": "se audita por arquitectura: «texto-imagen-zimage», «-flux1», «-flux2», «-qwen-image».",
  "edicion-imagen": "se audita por arquitectura: «edicion-qwen-image-edit».",
};

export type ResultadoWorkflow = { casoId: string; origen: string; grafo: Record<string, unknown> | null; motivo: string | null; avisos: string[] };

type ModuloGenjutsu = { cargarPlantilla(id: string): Record<string, unknown>; renderizarPlantilla(g: never, v: Record<string, Valor>): Record<string, unknown> };
async function cargarModuloGenjutsu(): Promise<{ mod: ModuloGenjutsu | null; motivo: string | null }> {
  try { return { mod: (await import("../genjutsu/workflows/index.ts")) as unknown as ModuloGenjutsu, motivo: null }; }
  catch (e) { return { mod: null, motivo: `No existe lib/lab/genjutsu/workflows (${(e as Error).message.slice(0, 120)}): GENJUTSU en curso (T55+).` }; }
}

/** Genera todos los grafos posibles. Los que no se pueden quedan con `grafo: null` y su motivo (nunca se rellenan con valores inventados). */
export async function generarWorkflows(): Promise<ResultadoWorkflow[]> {
  const out: ResultadoWorkflow[] = [];
  for (const d of ARQUITECTURAS_CASOS) {
    const r = grafoArquitectura(d);
    out.push(r.ok ? { casoId: d.casoId, origen: d.modo === "checkpoint" ? "CheckpointLoaderSimple" : "lib/lab/workflows/plantillas-imagen.ts", grafo: r.grafo, motivo: null, avisos: r.avisos } : { casoId: d.casoId, origen: "lib/lab/workflows/plantillas-imagen.ts", grafo: null, motivo: r.motivo, avisos: [] });
  }
  const { mod, motivo } = await cargarModuloGenjutsu();
  for (const m of MAPA_GENJUTSU) {
    const origen = `lib/lab/genjutsu/workflows/${m.plantilla}.json`;
    if (!mod) { out.push({ casoId: m.casoId, origen, grafo: null, motivo, avisos: [] }); continue; }
    try { out.push({ casoId: m.casoId, origen, grafo: mod.renderizarPlantilla(mod.cargarPlantilla(m.plantilla) as never, m.valores), motivo: null, avisos: [] }); }
    catch (e) { out.push({ casoId: m.casoId, origen, grafo: null, motivo: `Plantilla «${m.plantilla}» no aplicable: ${(e as Error).message}`, avisos: [] }); }
  }
  for (const [casoId, motivoSin] of Object.entries(MOTIVOS_SIN_PLANTILLA)) out.push({ casoId, origen: "—", grafo: null, motivo: `Sin plantilla verificada: ${motivoSin}`, avisos: [] });
  return out;
}

/** Escribe `<carpeta>/<id>.api.json` de cada grafo generado y `no-aplicables.json` con los motivos del resto. */
export async function escribirWorkflows(carpeta: string): Promise<{ escritos: string[]; noAplicables: { casoId: string; motivo: string }[]; avisos: string[] }> {
  await mkdir(carpeta, { recursive: true });
  const escritos: string[] = [], noAplicables: { casoId: string; motivo: string }[] = [], avisos: string[] = [];
  for (const r of await generarWorkflows()) {
    if (r.grafo) { await writeFile(join(carpeta, `${r.casoId}.api.json`), `${JSON.stringify(r.grafo, null, 2)}\n`); escritos.push(r.casoId); avisos.push(...r.avisos.map((a) => `${r.casoId}: ${a}`)); }
    else noAplicables.push({ casoId: r.casoId, motivo: r.motivo ?? "sin motivo" });
  }
  await writeFile(join(carpeta, "no-aplicables.json"), `${JSON.stringify(noAplicables, null, 2)}\n`);
  return { escritos, noAplicables, avisos };
}

/** Todos los casos cuyo JSON debe existir para los generadores (arquitecturas + el de SeedVR2 de vídeo). Los usa la prueba de coherencia. */
export function casosGenerados(): DefCaso[] {
  const seedvr: DefCaso = {
    id: "escalado-video-seedvr2", funcion: "restauracion", titulo: "Restauración/escalado de vídeo (SeedVR2, plantilla GENJUTSU)", motor: "comfyui", aplicaA: { clases: ["restaurador"] }, referencias: ["video-base"],
    rapida: { workflow: null, ollama: null, repeticiones: 1, timeoutMs: 1_800_000, parametros: { semilla: 42 } },
    notas: "Plantilla restauracion_seedvr2 de lib/lab/genjutsu/workflows (los cargadores descargan sus modelos la primera vez: autorízalo antes en el PC). El VAE de SeedVR2 se fija en el generador (ema_vae_fp16.safetensors, del manifiesto). Solo debe probarse con modelos SeedVR2: asócialos en configuracion.json (clave `funciones`: seedvr2* -> restauracion); la auditoría completa (fase 6) solo lo incluye si esa asociación existe.",
  } as DefCaso;
  return [...ARQUITECTURAS_CASOS.map(casoDeArquitectura), seedvr];
}
export { cargarCasos };
