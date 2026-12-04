// Fase 9 (prioridad 5) — Perfiles por arquitectura: resolución válida desde la relación de aspecto, semillas
// reproducibles de variantes, prompt negativo y estimación de memoria por etapa. Módulo PURO (sin modelos ni GPU).
// Depende al integrarse de: lib/lab/edicion/imagen.ts (planificador de etapas) y del Resource.architecture de la
// biblioteca (aquí solo se recibe el texto). Sustituye cualquier tabla de resoluciones fija que tenga Codex.
// Falta verificar: los megapíxeles y múltiplos son valores TÍPICOS documentados por la comunidad, no medidos aquí;
// las cifras de memoria son ESTIMADAS (heurística lineal), no medidas en ninguna GPU.
import { createHash } from "node:crypto";

// Bloque I (prioridad 3, 2026-12-04): se AÑADEN zimage, flux2 (Klein/Dev), qwen-image y qwen-image-edit. Los perfiles de sd15, sdxl,
// sd3 y flux no cambian. Los pasos/cfg por calidad de las arquitecturas nuevas salen de los blueprints oficiales de ComfyUI
// (comfyanonymous/ComfyUI, master @ d57b9d0, carpeta blueprints/) y se marcan `verificado:false` cuando solo proceden de la ficha del modelo.
export type Arquitectura = "sd15" | "sdxl" | "sd3" | "flux" | "zimage" | "flux2" | "qwen-image" | "qwen-image-edit";
export const CALIDADES_IMAGEN = ["Normal", "Medio", "Ultra"] as const;
export type CalidadImagen = (typeof CALIDADES_IMAGEN)[number];
export type ParametrosCalidad = { pasos: number; cfg: number };
/** Variante dentro de una arquitectura (p. ej. Z-Image Turbo/Base, FLUX.2 Klein base/destilado): mismas cargas, otros pasos/cfg. */
export type PerfilVariante = {
  nombre: string;
  usaNegativo: boolean;
  negativoPorDefecto: string;
  calidades: Record<CalidadImagen, ParametrosCalidad>;
  /** true = pasos/cfg leídos de un blueprint oficial de ComfyUI; false = solo de la ficha del modelo (se avisa al usuario). */
  verificado: boolean;
  fuente: string;
};
export type PerfilArquitectura = {
  id: Arquitectura;
  nombre: string;
  /** El lado debe ser múltiplo de esto (valor típico; no lo valida un modelo real aquí). */
  multiplo: number;
  /** Megapíxeles objetivo de generación (típico). */
  megapixeles: number;
  ladoMin: number;
  ladoMax: number;
  usaNegativo: boolean;
  /** Negativo por defecto cuando el usuario no escribe uno (vacío si no aplica). */
  negativoPorDefecto: string;
  /** MB de activaciones por megapíxel en una etapa de difusión (ESTIMADO). */
  activacionMBporMP: number;
  /** Pesos típicos del modelo en MB si el recurso no trae cifra (ESTIMADO). */
  pesosTipicosMB: number;
  /** Solo arquitecturas nuevas: variantes con sus pasos/cfg por calidad (Normal/Medio/Ultra). */
  variantes?: Record<string, PerfilVariante>;
  /** Solo arquitecturas nuevas: resoluciones nativas publicadas por el modelo (ficha, NO verificadas en código). */
  resolucionesNativas?: readonly (readonly [number, number])[];
};

export const PERFILES: Record<Arquitectura, PerfilArquitectura> = {
  sd15: { id: "sd15", nombre: "Stable Diffusion 1.5", multiplo: 8, megapixeles: 0.26, ladoMin: 256, ladoMax: 1024, usaNegativo: true,
    negativoPorDefecto: "baja calidad, borroso, deformado, manos mal formadas, texto, marca de agua", activacionMBporMP: 2200, pesosTipicosMB: 2000 },
  sdxl: { id: "sdxl", nombre: "SDXL", multiplo: 64, megapixeles: 1.05, ladoMin: 512, ladoMax: 2048, usaNegativo: true,
    negativoPorDefecto: "baja calidad, borroso, deformado, manos mal formadas, texto, marca de agua", activacionMBporMP: 3800, pesosTipicosMB: 6500 },
  sd3: { id: "sd3", nombre: "Stable Diffusion 3", multiplo: 64, megapixeles: 1.05, ladoMin: 512, ladoMax: 2048, usaNegativo: true,
    negativoPorDefecto: "", activacionMBporMP: 4500, pesosTipicosMB: 10000 },
  flux: { id: "flux", nombre: "Flux", multiplo: 16, megapixeles: 1.0, ladoMin: 256, ladoMax: 2048, usaNegativo: false,
    negativoPorDefecto: "", activacionMBporMP: 5500, pesosTipicosMB: 17000,
    // Bloque I: variantes para el flujo con UNET + text encoders + VAE separados. «cfg» = guía embebida (FluxGuidance); el KSampler va con cfg 1.
    variantes: {
      dev: { nombre: "FLUX.1 Dev", usaNegativo: false, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Text to Image (Flux.1 Dev).json: KSampler 20 pasos, cfg 1, euler/simple, negativo = ConditioningZeroOut; FluxGuidance 3.5 (valor por defecto del nodo, nodes_flux.py)",
        calidades: { Normal: { pasos: 20, cfg: 3.5 }, Medio: { pasos: 28, cfg: 3.5 }, Ultra: { pasos: 40, cfg: 3.5 } } },
      schnell: { nombre: "FLUX.1 Schnell", usaNegativo: false, negativoPorDefecto: "", verificado: false,
        fuente: "SIN VERIFICAR en el código de ComfyUI: 4 pasos procede de la ficha del modelo, no de un blueprint",
        calidades: { Normal: { pasos: 4, cfg: 1 }, Medio: { pasos: 4, cfg: 1 }, Ultra: { pasos: 4, cfg: 1 } } },
    } },
  // --- Bloque I: arquitecturas con cargadores separados (UNET + text encoder + VAE) ---
  zimage: { id: "zimage", nombre: "Z-Image", multiplo: 16, megapixeles: 1.0, ladoMin: 512, ladoMax: 2048, usaNegativo: false,
    negativoPorDefecto: "", activacionMBporMP: 4000, pesosTipicosMB: 12300,
    variantes: {
      turbo: { nombre: "Z-Image Turbo", usaNegativo: false, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Text to Image (Z-Image-Turbo).json: KSampler 8 pasos, cfg 1, res_multistep/simple, ModelSamplingAuraFlow shift 3, negativo = ConditioningZeroOut",
        calidades: { Normal: { pasos: 8, cfg: 1 }, Medio: { pasos: 8, cfg: 1 }, Ultra: { pasos: 8, cfg: 1 } } },
      base: { nombre: "Z-Image Base", usaNegativo: true, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Text to Image (Z-Image-Base).json: KSampler 25 pasos, cfg 4 (nota del blueprint: 30-50 pasos, cfg 3-5), res_multistep/simple, shift 3",
        calidades: { Normal: { pasos: 25, cfg: 4 }, Medio: { pasos: 30, cfg: 4 }, Ultra: { pasos: 50, cfg: 4 } } },
    } },
  flux2: { id: "flux2", nombre: "FLUX.2", multiplo: 16, megapixeles: 1.0, ladoMin: 256, ladoMax: 2048, usaNegativo: false,
    negativoPorDefecto: "", activacionMBporMP: 5000, pesosTipicosMB: 7800,
    variantes: {
      "klein-base": { nombre: "FLUX.2 Klein (base)", usaNegativo: true, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Image Edit (Flux.2 Klein 4B).json: CFGGuider cfg 5, Flux2Scheduler 20 pasos, euler (topología de texto→imagen derivada de ese blueprint)",
        calidades: { Normal: { pasos: 20, cfg: 5 }, Medio: { pasos: 28, cfg: 5 }, Ultra: { pasos: 40, cfg: 5 } } },
      "klein-destilado": { nombre: "FLUX.2 Klein (destilado)", usaNegativo: false, negativoPorDefecto: "", verificado: false,
        fuente: "SIN VERIFICAR en el código de ComfyUI: 4 pasos y cfg 1 proceden de la ficha del modelo destilado, no de un blueprint",
        calidades: { Normal: { pasos: 4, cfg: 1 }, Medio: { pasos: 4, cfg: 1 }, Ultra: { pasos: 4, cfg: 1 } } },
      dev: { nombre: "FLUX.2 Dev", usaNegativo: false, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Text to Image (Flux.2 Dev).json: FluxGuidance 4, Flux2Scheduler 20 pasos, euler, BasicGuider",
        calidades: { Normal: { pasos: 20, cfg: 4 }, Medio: { pasos: 28, cfg: 4 }, Ultra: { pasos: 40, cfg: 4 } } },
    } },
  "qwen-image": { id: "qwen-image", nombre: "Qwen-Image", multiplo: 16, megapixeles: 1.76, ladoMin: 512, ladoMax: 2048, usaNegativo: true,
    negativoPorDefecto: "", activacionMBporMP: 5000, pesosTipicosMB: 20000,
    resolucionesNativas: [[1328, 1328], [1664, 928], [928, 1664], [1472, 1104], [1104, 1472], [1584, 1056], [1056, 1584]],
    variantes: {
      base: { nombre: "Qwen-Image", usaNegativo: true, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Text to Image (Qwen-Image).json: 20 pasos cfg 4 (ComfyUI), 50 pasos (Qwen original, nota del blueprint), euler/simple, ModelSamplingAuraFlow shift 3.1",
        calidades: { Normal: { pasos: 20, cfg: 4 }, Medio: { pasos: 30, cfg: 4 }, Ultra: { pasos: 50, cfg: 4 } } },
    } },
  "qwen-image-edit": { id: "qwen-image-edit", nombre: "Qwen-Image Edit", multiplo: 16, megapixeles: 1.0, ladoMin: 512, ladoMax: 2048, usaNegativo: true,
    negativoPorDefecto: "", activacionMBporMP: 5000, pesosTipicosMB: 20000,
    variantes: {
      base: { nombre: "Qwen-Image Edit", usaNegativo: true, negativoPorDefecto: "", verificado: true,
        fuente: "blueprints/Image Edit (Qwen 2511).json: 20 pasos cfg 4 (ComfyUI; Qwen 40), euler/simple, shift 3.1, CFGNorm 1",
        calidades: { Normal: { pasos: 20, cfg: 4 }, Medio: { pasos: 30, cfg: 4 }, Ultra: { pasos: 40, cfg: 4 } } },
    } },
};

/** Arquitecturas que solo existen con cargadores separados (no hay checkpoint «todo en uno» verificado). */
export const ARQUITECTURAS_SEPARADAS: readonly Arquitectura[] = ["zimage", "flux2", "qwen-image", "qwen-image-edit"];
export const esArquitecturaSeparada = (a: Arquitectura | null | undefined): boolean => !!a && ARQUITECTURAS_SEPARADAS.includes(a);

const textoIdentidad = (...partes: (string | null | undefined)[]) => partes.filter(Boolean).join(" ").toLowerCase();

/**
 * Variante de una arquitectura a partir del NOMBRE del archivo (los tensores no distinguen turbo/base ni destilado/base).
 * zimage: «turbo» en el nombre → turbo; si no, base. flux2: «klein» + «base» → klein-base; «klein» sin «base» → klein-destilado;
 * sin «klein» → dev. Devuelve null si la arquitectura no tiene variantes.
 */
export function varianteDeArquitectura(arq: Arquitectura, ...nombres: (string | null | undefined)[]): string | null {
  const t = textoIdentidad(...nombres);
  if (arq === "flux") return /schnell/.test(t) ? "schnell" : "dev";
  if (arq === "zimage") return /turbo/.test(t) ? "turbo" : "base";
  if (arq === "flux2") return /klein/.test(t) ? (/(^|[^a-z0-9])base([^a-z0-9]|$)/.test(t) ? "klein-base" : "klein-destilado") : "dev";
  if (arq === "qwen-image" || arq === "qwen-image-edit") return "base";
  return null;
}

/** Pasos/cfg para una calidad Normal/Medio/Ultra. Solo arquitecturas con variantes; null si no hay perfil (se usan los valores del usuario). */
export function parametrosPorCalidad(arq: Arquitectura, variante: string | null, calidad: string): (ParametrosCalidad & { verificado: boolean; fuente: string }) | null {
  const v = variante ? PERFILES[arq].variantes?.[variante] : undefined;
  if (!v || !(CALIDADES_IMAGEN as readonly string[]).includes(calidad)) return null;
  const c = v.calidades[calidad as CalidadImagen];
  return { ...c, verificado: v.verificado, fuente: v.fuente };
}

/** Si un modelo qwen-image se llama «…edit…» es la variante de edición (los tensores no las distinguen). */
export function refinarArquitectura(arq: Arquitectura | null, ...nombres: (string | null | undefined)[]): Arquitectura | null {
  if (arq === "qwen-image" && /edit/.test(textoIdentidad(...nombres))) return "qwen-image-edit";
  return arq;
}

/** Normaliza el texto libre de arquitectura de un recurso ("SDXL 1.0", "flux.1-dev", "sd1.5"…). */
export function normalizarArquitectura(texto: string | null | undefined): Arquitectura | null {
  const t = (texto ?? "").toLowerCase().replace(/[\s_.-]/g, "");
  if (!t) return null;
  if (t.includes("qwenimageedit") || t.includes("qwenedit")) return "qwen-image-edit";
  if (t.includes("qwenimage")) return "qwen-image";
  if (t.includes("zimage")) return "zimage";
  if (t.includes("flux2") || t.includes("klein")) return "flux2";
  if (t.includes("flux")) return "flux";
  if (t.includes("sdxl") || t.includes("pony") || t.includes("illustrious")) return "sdxl";
  if (t.includes("sd3") || t.includes("stablediffusion3")) return "sd3";
  if (t.includes("sd15") || t.includes("sd1") || t.includes("stablediffusion15")) return "sd15";
  return null;
}

export type Resolucion = {
  width: number;
  height: number;
  /** Relación pedida y relación real tras redondear a múltiplos válidos. */
  aspectoPedido: number;
  aspectoReal: number;
  desviacionPct: number;
  megapixeles: number;
  avisos: string[];
};

/** Acepta "16:9", "16/9", "1.5" o un número. Devuelve null si no es válido. */
export function parsearAspecto(a: string | number): number | null {
  if (typeof a === "number") return Number.isFinite(a) && a > 0 ? a : null;
  const m = a.trim().match(/^(\d+(?:\.\d+)?)\s*[:/x]\s*(\d+(?:\.\d+)?)$/i);
  if (m) { const r = Number(m[1]) / Number(m[2]); return Number.isFinite(r) && r > 0 ? r : null; }
  const n = Number(a);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Relación de aspecto → resolución válida (múltiplos del modelo, megapíxeles objetivo, límites). */
export function resolucionParaAspecto(arq: Arquitectura, aspecto: string | number, megapixelesObjetivo?: number): Resolucion | { error: string } {
  const p = PERFILES[arq];
  const r = parsearAspecto(aspecto);
  if (r === null) return { error: `Relación de aspecto no válida: «${String(aspecto)}». Usa por ejemplo 16:9, 1:1 o 0.75.` };
  if (r > 4 || r < 0.25) return { error: `La relación ${r.toFixed(2)} es demasiado extrema para ${p.nombre}; usa entre 1:4 y 4:1.` };
  const mp = megapixelesObjetivo ?? p.megapixeles;
  if (!(mp > 0) || mp > 16) return { error: "Los megapíxeles objetivo no son válidos (0–16)." };
  // Resoluciones nativas publicadas (solo arquitecturas nuevas, sin megapíxeles forzados): si una coincide con la relación pedida, se usa tal cual.
  if (p.resolucionesNativas && megapixelesObjetivo === undefined) {
    let mejor: readonly [number, number] | null = null, dMin = Infinity;
    for (const n of p.resolucionesNativas) { const d = Math.abs(n[0] / n[1] / r - 1); if (d < dMin) { dMin = d; mejor = n; } }
    if (mejor && dMin <= 0.03) return { width: mejor[0], height: mejor[1], aspectoPedido: r, aspectoReal: mejor[0] / mejor[1], desviacionPct: dMin * 100, megapixeles: (mejor[0] * mejor[1]) / 1_000_000, avisos: [] };
  }
  const P = mp * 1_000_000, m = p.multiplo;
  const wIdeal = Math.sqrt(P * r), hIdeal = Math.sqrt(P / r);
  const cand: [number, number][] = [];
  for (const w of [Math.floor(wIdeal / m) * m, Math.ceil(wIdeal / m) * m])
    for (const h of [Math.floor(hIdeal / m) * m, Math.ceil(hIdeal / m) * m]) {
      const ww = Math.min(p.ladoMax, Math.max(p.ladoMin, w)), hh = Math.min(p.ladoMax, Math.max(p.ladoMin, h));
      cand.push([ww, hh]);
    }
  let best = cand[0], bestCost = Infinity;
  for (const [w, h] of cand) {
    const cost = Math.abs(Math.log((w / h) / r)) * 4 + Math.abs(Math.log((w * h) / P));
    if (cost < bestCost - 1e-12) { bestCost = cost; best = [w, h]; }
  }
  const [width, height] = best;
  const real = width / height, desv = Math.abs(real / r - 1) * 100;
  const avisos: string[] = [];
  if (desv > 3) avisos.push(`La relación real (${real.toFixed(3)}) se desvía un ${desv.toFixed(1)} % de la pedida: ${p.nombre} exige lados múltiplos de ${m} y entre ${p.ladoMin} y ${p.ladoMax} px.`);
  const mpReal = (width * height) / 1_000_000;
  if (mpReal > mp * 1.25 || mpReal < mp * 0.75) avisos.push(`La resolución resultante (${mpReal.toFixed(2)} MP) se aparta del objetivo de ${mp.toFixed(2)} MP por los límites del modelo.`);
  return { width, height, aspectoPedido: r, aspectoReal: real, desviacionPct: desv, megapixeles: mpReal, avisos };
}

/** Valida width/height explícitos contra la arquitectura (mensajes en español). */
export function validarDimensiones(arq: Arquitectura, width: number, height: number): string[] {
  const p = PERFILES[arq], e: string[] = [];
  for (const [n, v] of [["ancho", width], ["alto", height]] as const) {
    if (!Number.isInteger(v)) { e.push(`El ${n} debe ser un número entero.`); continue; }
    if (v % p.multiplo !== 0) e.push(`El ${n} (${v}) debe ser múltiplo de ${p.multiplo} para ${p.nombre}.`);
    if (v < p.ladoMin || v > p.ladoMax) e.push(`El ${n} (${v}) debe estar entre ${p.ladoMin} y ${p.ladoMax} px para ${p.nombre}.`);
  }
  return e;
}

// --- Semillas reproducibles ---
export const SEMILLA_MAX = 2 ** 48 - 1;
export type VarianteSemilla = { indice: number; semilla: number };
/** La misma semilla base y el mismo índice dan siempre la misma semilla (sha256). La variante 0 usa la base tal cual. */
export function derivarSemillas(semillaBase: number, cantidad: number): VarianteSemilla[] | { error: string } {
  if (!Number.isInteger(semillaBase) || semillaBase < 0 || semillaBase > SEMILLA_MAX) return { error: `La semilla debe ser un entero entre 0 y ${SEMILLA_MAX}.` };
  if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 16) return { error: "El número de variantes debe estar entre 1 y 16." };
  const out: VarianteSemilla[] = [];
  for (let i = 0; i < cantidad; i++) {
    if (i === 0) { out.push({ indice: 0, semilla: semillaBase }); continue; }
    const h = createHash("sha256").update(`nexusjutsu-variante:${semillaBase}:${i}`).digest();
    out.push({ indice: i, semilla: h.readUIntBE(0, 6) });
  }
  return out;
}

// --- Prompt negativo ---
export type NegativoResuelto = { usado: boolean; texto: string; avisos: string[] };
export function resolverNegativo(arq: Arquitectura, negativo: string | undefined): NegativoResuelto {
  const p = PERFILES[arq], avisos: string[] = [], pedido = (negativo ?? "").trim();
  if (!p.usaNegativo) {
    if (pedido) avisos.push(`${p.nombre} no usa prompt negativo: se ignorará «${pedido.slice(0, 40)}». Describe en positivo lo que quieres.`);
    return { usado: false, texto: "", avisos };
  }
  return { usado: true, texto: pedido || p.negativoPorDefecto, avisos };
}

// --- Memoria estimada por etapa ---
export type EstimacionMemoria = { etapa: string; vramMB: number; estimada: true; detalle: string };
export function estimarMemoriaEtapa(arq: Arquitectura, etapa: string, pixeles: number, opts: { pesosMB?: number | null; loras?: number; ampliacion?: boolean } = {}): EstimacionMemoria {
  const p = PERFILES[arq];
  const pesos = opts.pesosMB ?? p.pesosTipicosMB;
  const mp = pixeles / 1_000_000;
  // La ampliación va por teselas: la memoria no crece con la resolución final.
  const act = opts.ampliacion ? 1500 : p.activacionMBporMP * mp;
  const loras = (opts.loras ?? 0) * 150;
  const total = Math.round(pesos + act + loras);
  return { etapa, vramMB: total, estimada: true, detalle: `ESTIMADO: pesos ${Math.round(pesos)} MB${opts.pesosMB == null ? " (típico)" : ""} + activaciones ${Math.round(act)} MB + LoRA ${loras} MB; sin medir.` };
}
