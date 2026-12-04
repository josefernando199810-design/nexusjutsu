// Secuencia cinematográfica — «mejorar a Medio / Ultra» conservando la composición. Módulo casi PURO (sin E/S).
// Estrategia (la que pidió el usuario): NO regenerar. Se parte de la imagen original de la escena y se hace
//   1) escalado: con un modelo de escalado instalado (UpscaleModelLoader + ImageUpscaleWithModel, nodos del núcleo de ComfyUI, y que el
//      archivo figure en la lista real de /object_info) o, si no lo hay, ImageScale lanczos — declarado en las notas de la versión;
//   2) restauración/refinado: VAEEncode → KSampler con denoise BAJO (0.20–0.30) con el mismo modelo, LoRA y prompt de la escena, de modo
//      que la composición, los personajes y los colores se conservan. Medio = 1 pasada, Ultra = 2 pasadas encadenadas (coincide con las
//      «pasadas de refinado» de lib/lab/edicion/imagen.ts: Normal 0, Medio 1, Ultra 2).
// Nodos verificados en el código fuente oficial de ComfyUI (nodes.py y comfy_extras/nodes_upscale_model.py) el 2026-12-04:
//   UpscaleModelLoader(model_name) · ImageUpscaleWithModel(upscale_model, image) · ImageScale(image, upscale_method, width, height, crop) ·
//   VAEEncode(pixels, vae) · KSampler. Los DENOISE y la escala de los perfiles son valores de partida ESTIMADOS (no medidos con GPU).
// La versión original se conserva siempre (la mejora es una versión nueva); la mejora parte del ORIGINAL más reciente, no de otra mejora.
import type { Resource } from "../biblioteca/recurso.ts";
import { opcionesCombo } from "../app/ejecutores/tecnicas.ts";
import { construirGrafoImagen } from "../app/ejecutores/imagen.ts";
import { nombreComfy, CFG_BASE } from "./referencias.ts";
import { RANGO_CALIDAD, type Calidad, type Escena, type Version } from "./tipos.ts";

export type PasadaMejora = { denoise: number; pasos: number };
export type PerfilMejora = { calidad: "Medio" | "Ultra"; escala: number; pasadas: PasadaMejora[] };
export const PERFILES_MEJORA: Record<"Medio" | "Ultra", PerfilMejora> = {
  Medio: { calidad: "Medio", escala: 1.5, pasadas: [{ denoise: 0.25, pasos: 20 }] },
  Ultra: { calidad: "Ultra", escala: 2, pasadas: [{ denoise: 0.3, pasos: 25 }, { denoise: 0.2, pasos: 20 }] },
};
/** Tope de píxeles de salida de una mejora (la VRAM manda): si se supera, se reduce la escala y SE DECLARA. */
export const MAX_PIXELES_MEJORA = 16_000_000;

const mult8 = (n: number) => Math.max(8, Math.round(n / 8) * 8);
export type PlanMejora = {
  calidad: "Medio" | "Ultra"; ancho: number; alto: number; escalaReal: number; pasadas: PasadaMejora[];
  escalado: { metodo: "modelo"; modelo: string } | { metodo: "lanczos" }; notas: string[];
};
const tieneNodo = (esquema: Record<string, unknown> | undefined, n: string) => Boolean(esquema && Object.prototype.hasOwnProperty.call(esquema, n));

/** Elige un modelo de escalado instalado Y presente en la lista real de ComfyUI; null si no hay (se declara). */
export function elegirEscalador(recursos: Resource[], esquema: Record<string, unknown> | undefined): { nombre: string } | { motivo: string } {
  if (!tieneNodo(esquema, "UpscaleModelLoader") || !tieneNodo(esquema, "ImageUpscaleWithModel")) return { motivo: "ComfyUI no tiene los nodos UpscaleModelLoader / ImageUpscaleWithModel." };
  const enComfy = opcionesCombo(esquema, "UpscaleModelLoader", "model_name");
  const candidatos = recursos.filter((r) => r.kind === "upscaler" && (r.inventory === "instalado" || r.inventory === "verificado")).map((r) => nombreComfy(r)).filter((n) => enComfy.includes(n));
  if (!candidatos.length) return { motivo: enComfy.length ? "Ningún modelo de escalado de la biblioteca figura en la lista de ComfyUI." : "No hay ningún modelo de escalado instalado." };
  const preferido = candidatos.find((n) => /ultrasharp|esrgan|4x|x4/i.test(n)) ?? candidatos[0];
  return { nombre: preferido };
}

export function planificarMejora(calidad: "Medio" | "Ultra", origen: { ancho: number; alto: number }, recursos: Resource[], esquema: Record<string, unknown> | undefined): PlanMejora {
  const perfil = PERFILES_MEJORA[calidad];
  const notas: string[] = [];
  let escala = perfil.escala;
  if (origen.ancho * origen.alto * escala * escala > MAX_PIXELES_MEJORA) {
    escala = Math.max(1, Math.sqrt(MAX_PIXELES_MEJORA / (origen.ancho * origen.alto)));
    notas.push(`Escala reducida de ${perfil.escala}× a ${escala.toFixed(2)}× por el límite de ${MAX_PIXELES_MEJORA / 1_000_000} megapíxeles de salida.`);
  }
  const ancho = mult8(origen.ancho * escala), alto = mult8(origen.alto * escala);
  const esc = elegirEscalador(recursos, esquema);
  const escalado: PlanMejora["escalado"] = "nombre" in esc ? { metodo: "modelo", modelo: esc.nombre } : { metodo: "lanczos" };
  if (!("nombre" in esc)) notas.push(`Escalado con lanczos (sin modelo de escalado): ${esc.motivo} El detalle nuevo procede solo del refinado de ${perfil.pasadas.length} pasada(s).`);
  else notas.push(`Escalado con el modelo «${esc.nombre}» y ajuste exacto a ${ancho}×${alto}.`);
  notas.push(`Refinado de ${perfil.pasadas.length} pasada(s) con denoise ${perfil.pasadas.map((p) => p.denoise).join(" y ")} (bajo: conserva la composición).`);
  return { calidad, ancho, alto, escalaReal: escala, pasadas: perfil.pasadas, escalado, notas };
}

export type OpcionesGrafoMejora = {
  modelo: Resource; loras: { nombre: string; peso: number }[]; prompt: string; negativo: string; semilla: number; entrada: string;
  plan: PlanMejora; prefijo: string;
};
export function construirGrafoMejora(o: OpcionesGrafoMejora) {
  const p0 = o.plan.pasadas[0];
  const g = construirGrafoImagen({
    modo: "texto", checkpoint: nombreComfy(o.modelo), loras: o.loras, prompt: o.prompt, negativo: o.negativo, semilla: o.semilla, pasos: p0.pasos, cfg: CFG_BASE,
    denoise: p0.denoise, ancho: o.plan.ancho, alto: o.plan.alto, prefijo: o.prefijo,
  });
  g.imgOrigen = { class_type: "LoadImage", inputs: { image: o.entrada } };
  let fuente: [string, number] = ["imgOrigen", 0];
  if (o.plan.escalado.metodo === "modelo") {
    g.escalador = { class_type: "UpscaleModelLoader", inputs: { model_name: o.plan.escalado.modelo } };
    g.escaladoModelo = { class_type: "ImageUpscaleWithModel", inputs: { upscale_model: ["escalador", 0], image: fuente } };
    fuente = ["escaladoModelo", 0];
  }
  // ImageScale deja la imagen EXACTAMENTE al tamaño de salida (múltiplo de 8): con modelo de escalado normaliza el factor del modelo.
  g.imgEscala = { class_type: "ImageScale", inputs: { image: fuente, upscale_method: "lanczos", width: o.plan.ancho, height: o.plan.alto, crop: "disabled" } };
  g.latente = { class_type: "VAEEncode", inputs: { pixels: ["imgEscala", 0], vae: ["ckpt", 2] } };
  let ultimo = "ks";
  for (let i = 1; i < o.plan.pasadas.length; i++) {
    const ks = g.ks.inputs, p = o.plan.pasadas[i], id = `ks${i + 1}`;
    g[id] = { class_type: "KSampler", inputs: { ...ks, seed: o.semilla, steps: p.pasos, denoise: p.denoise, latent_image: [ultimo, 0] } };
    ultimo = id;
  }
  g.dec.inputs.samples = [ultimo, 0];
  return g;
}

/** Imagen de la que parte una mejora: el ORIGINAL más reciente (no una mejora anterior); si no hay, la versión actual. */
export function fuenteDeMejora(e: Escena): Version | null {
  const originales = e.versiones.filter((v) => v.origen !== "mejorada");
  const orig = originales.length ? originales[originales.length - 1] : null;
  return orig ?? e.versiones.find((v) => v.n === e.versionActual) ?? null;
}
export const yaTieneCalidad = (e: Escena, calidad: Calidad): boolean => {
  const v = e.versiones.find((x) => x.n === e.versionActual);
  return !!v && RANGO_CALIDAD[v.calidad] >= RANGO_CALIDAD[calidad];
};
