/*
 * Plan de pruebas de benchmark para el PC (por defecto 16 GB VRAM / 32 GB RAM): genera la matriz
 * de combinaciones relevantes, poda las imposibles (con el motivo) y las ordena de la más segura a
 * la más arriesgada. Exportable a JSON para que lo ejecute el PC con GPU.
 *
 * HONESTIDAD: los tamaños de pesos y el "riesgo" son ESTIMACIONES heurísticas (parámetros x bytes por
 * parámetro), no mediciones; sirven para ordenar y podar, no para afirmar que algo cabe. Los bytes
 * por parámetro de gguf (~0,6, tipo Q4/Q5) son una suposición. Solo la medición real decide.
 * Integración: el ejecutor de pruebas (PC) toma `pruebas[i].config` y produce EjecucionBench (esquema.ts).
 * Falta verificar: soporte real de nvfp4/fp8 por GPU (se declara por parámetro), motores concretos.
 */
import { ATENCIONES, CACHES, FORMATOS, OFFLOADS } from "./esquema.ts";
import type { Atencion, CacheRapida, ConfigBench, FormatoPesos, Offload } from "./esquema.ts";

export interface ModeloPlan { id: string; motor: string; /** Parámetros en miles de millones. */ parametrosB: number }

export interface OpcionesPlan {
  vramGb?: number;
  ramGb?: number;
  modelos: ModeloPlan[];
  formatos?: FormatoPesos[];
  offloads?: Offload[];
  atenciones?: Atencion[];
  caches?: CacheRapida[];
  /** Pasos para modelos no destilados y destilados. */
  pasos?: { normal: number[]; destilado: number[] };
  resoluciones?: Array<{ ancho: number; alto: number }>;
  duracionesFragmentoSeg?: number[];
  /** Conjuntos de LoRA a probar; [[]] = sin LoRA. */
  loras?: string[][];
  incluirDestilado?: boolean;
  /** Soporte de hardware, a declarar según la GPU real. */
  soportaFp8?: boolean;
  soportaNvfp4?: boolean;
  maxPruebas?: number;
}

export interface PruebaPlan { orden: number; id: string; riesgo: number; motivosRiesgo: string[]; pesosEstimadosGb: number; config: ConfigBench }
export interface PodaPlan { descripcion: string; motivo: string }
export interface PlanBenchmark {
  version: 1;
  nota: string;
  hardwareObjetivo: { vramGb: number; ramGb: number };
  pruebas: PruebaPlan[];
  podadas: number;
  ejemplosPodadas: PodaPlan[];
  recortadasPorLimite: number;
}

export const BYTES_POR_PARAMETRO: Record<FormatoPesos, number> = { bf16: 2, fp8: 1, int8: 1, nvfp4: 0.5, gguf: 0.6 };

export function pesosEstimadosGb(parametrosB: number, formato: FormatoPesos): number {
  return parametrosB * BYTES_POR_PARAMETRO[formato];
}

/** Devuelve el motivo de poda o null si la combinación es viable (según la estimación). */
export function motivoImposible(c: ConfigBench, pesosGb: number, vramGb: number, ramGb: number, hw: { fp8: boolean; nvfp4: boolean }): string | null {
  if (c.formato === "nvfp4" && !hw.nvfp4) return "nvfp4 requiere una GPU con soporte (no declarado).";
  if (c.formato === "fp8" && !hw.fp8) return "fp8 requiere una GPU con soporte (no declarado).";
  const cabe = pesosGb <= vramGb * 0.85;
  if (c.offload === "ninguno" && !cabe) return `Los pesos (~${pesosGb.toFixed(1)} GB) no caben en ${vramGb} GB de VRAM sin offload.`;
  if (c.offload !== "ninguno" && pesosGb <= vramGb * 0.5) return "El offload no aporta nada: los pesos caben sobrados en VRAM.";
  if (c.offload === "cpu-parcial" && pesosGb > vramGb * 0.85 + ramGb * 0.6) return "Los pesos no caben ni repartidos entre VRAM y RAM.";
  if (c.offload === "cpu-total" && pesosGb > ramGb * 0.7) return `Los pesos (~${pesosGb.toFixed(1)} GB) no caben en ${ramGb} GB de RAM.`;
  if (c.destilado && c.cache !== "ninguna") return "Un modelo destilado (pocos pasos) no se combina con caché de pasos.";
  return null;
}

function riesgoDe(c: ConfigBench, pesosGb: number, vramGb: number): { riesgo: number; motivos: string[] } {
  const motivos: string[] = [];
  const enGpu = c.offload === "ninguno" ? pesosGb : c.offload === "cpu-parcial" ? pesosGb * 0.5 : pesosGb * 0.15;
  let r = enGpu / vramGb;
  motivos.push(`Pesos en VRAM estimados ~${enGpu.toFixed(1)} GB de ${vramGb} GB.`);
  const carga = (c.resolucion.ancho * c.resolucion.alto * c.duracionFragmentoSeg) / (832 * 480 * 5);
  r += 0.15 * carga; motivos.push(`Carga relativa de activaciones x${carga.toFixed(2)} (resolución x duración).`);
  if (c.offload !== "ninguno") { r += 0.1; motivos.push("Offload: más lento y más presión de RAM."); }
  if (c.cache !== "ninguna") { r += 0.05; motivos.push("Caché de pasos: puede degradar calidad."); }
  if (c.atencion !== "sdpa") { r += 0.05; motivos.push(`Atención ${c.atencion}: dependencia extra.`); }
  if (c.formato === "nvfp4") { r += 0.1; motivos.push("nvfp4: formato más reciente."); }
  if (c.formato === "gguf") { r += 0.05; motivos.push("gguf: cargador adicional."); }
  if (c.loras.length > 0) { r += 0.05 * c.loras.length; motivos.push("LoRA: memoria y compatibilidad extra."); }
  return { riesgo: Math.round(r * 1000) / 1000, motivos };
}

export function generarPlan(o: OpcionesPlan): PlanBenchmark {
  const vramGb = o.vramGb ?? 16; const ramGb = o.ramGb ?? 32;
  if (!(vramGb > 0) || !(ramGb > 0)) throw new RangeError("VRAM y RAM deben ser positivas.");
  if (o.modelos.length === 0) throw new RangeError("Indica al menos un modelo para generar el plan.");
  for (const m of o.modelos) if (!(m.parametrosB > 0)) throw new RangeError(`El modelo ${m.id} necesita parametrosB positivos.`);
  const formatos = o.formatos ?? [...FORMATOS];
  const offloads = o.offloads ?? [...OFFLOADS];
  const atenciones = o.atenciones ?? (ATENCIONES.filter((a) => a === "sdpa" || a === "sage") as Atencion[]);
  const caches = o.caches ?? [...CACHES];
  const pasos = o.pasos ?? { normal: [30], destilado: [8] };
  const resoluciones = o.resoluciones ?? [{ ancho: 832, alto: 480 }];
  const duraciones = o.duracionesFragmentoSeg ?? [5];
  const loras = o.loras ?? [[]];
  const destilados = o.incluirDestilado === false ? [false] : [false, true];
  const hw = { fp8: o.soportaFp8 ?? true, nvfp4: o.soportaNvfp4 ?? false };

  const candidatas: Array<Omit<PruebaPlan, "orden" | "id">> = [];
  const ejemplos: PodaPlan[] = [];
  let podadas = 0;
  for (const m of o.modelos) for (const formato of formatos) for (const offload of offloads) for (const atencion of atenciones)
    for (const cache of caches) for (const destilado of destilados) for (const p of destilado ? pasos.destilado : pasos.normal)
      for (const resolucion of resoluciones) for (const dur of duraciones) for (const l of loras) {
        const config: ConfigBench = { motor: m.motor, modelo: m.id, formato, offload, atencion, cache, destilado, pasos: p, resolucion, duracionFragmentoSeg: dur, loras: [...l] };
        const pesos = pesosEstimadosGb(m.parametrosB, formato);
        const motivo = motivoImposible(config, pesos, vramGb, ramGb, hw);
        if (motivo) {
          podadas++;
          if (ejemplos.length < 10 && !ejemplos.some((e) => e.motivo === motivo)) ejemplos.push({ descripcion: `${m.id} ${formato} offload=${offload} cache=${cache} destilado=${destilado}`, motivo });
          continue;
        }
        const { riesgo, motivos } = riesgoDe(config, pesos, vramGb);
        candidatas.push({ riesgo, motivosRiesgo: motivos, pesosEstimadosGb: Math.round(pesos * 10) / 10, config });
      }

  candidatas.sort((a, b) => a.riesgo - b.riesgo || JSON.stringify(a.config) .localeCompare(JSON.stringify(b.config)));
  const max = o.maxPruebas ?? 60;
  const tomadas = candidatas.slice(0, max);
  const pruebas: PruebaPlan[] = tomadas.map((t, i) => ({ orden: i + 1, id: `prueba-${String(i + 1).padStart(3, "0")}`, ...t }));
  return {
    version: 1,
    nota: "Plan ESTIMADO (sin mediciones): tamaños y riesgo son heurísticos. Ejecutar en el PC con GPU y registrar con origen \"medido\".",
    hardwareObjetivo: { vramGb, ramGb },
    pruebas,
    podadas,
    ejemplosPodadas: ejemplos,
    recortadasPorLimite: candidatas.length - tomadas.length,
  };
}

export function exportarPlanJson(plan: PlanBenchmark): string {
  return JSON.stringify(plan, null, 2);
}
