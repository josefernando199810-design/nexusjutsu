/*
 * Comparación de ejecuciones de benchmark: agrupa las comparables (mismo entorno, misma tarea y
 * mismo origen), calcula medianas por configuración y recomienda "la mejor calidad que cabe en los
 * recursos con estabilidad". Orden de criterio: estabilidad, calidad, recursos y SOLO AL FINAL el tiempo.
 * Sin datos MEDIDOS no recomienda nada ("sin datos: requiere pruebas en el PC con GPU"): nunca inventa.
 *
 * Integración: consume EjecucionBench (esquema.ts) leídas del almacén (almacen.ts).
 * Falta verificar: con datos reales, si el criterio de calidad combinada (auto + humana) es el adecuado.
 */
import { claveConfig, claveEntorno, validarEjecucion } from "./esquema.ts";
import type { ConfigBench, EjecucionBench, Origen } from "./esquema.ts";

export const MENSAJE_SIN_DATOS = "sin datos: requiere pruebas en el PC con GPU";

export interface LimitesRecursos { vramGb: number; ramGb: number }

export interface ResumenConfig {
  clave: string;
  config: ConfigBench;
  ejecuciones: number;
  /** Fracción de ejecuciones con estabilidad "exito" (0-1). */
  tasaExito: number;
  /** Medianas calculadas SOLO sobre las ejecuciones con éxito. */
  mediana: {
    tiempoTotalSeg: number | null;
    tiempoPorPasoSeg: number | null;
    picoRamGb: number | null;
    picoVramGb: number | null;
    temperaturaMaxC: number | null;
    espacioTemporalGb: number | null;
    /** 0-100: media de la calidad automática y la humana reescalada (1-5 -> 0-100) cuando hay ambas. */
    calidad: number | null;
  };
  compatibilidadLora: string[];
}

export interface GrupoComparable {
  entorno: string;
  tareaId: string;
  origen: Origen;
  configuraciones: ResumenConfig[];
}

export type EstadoRecomendacion = "recomendada" | "sin-datos" | "sin-candidata";

export interface Recomendacion {
  estado: EstadoRecomendacion;
  mensaje: string;
  mejor: ResumenConfig | null;
  /** Candidatas que cumplen estabilidad y recursos, de mejor a peor. */
  ranking: ResumenConfig[];
}

export function mediana(v: Array<number | null | undefined>): number | null {
  const x = v.filter((n): n is number => typeof n === "number" && Number.isFinite(n)).sort((a, b) => a - b);
  if (x.length === 0) return null;
  const m = x.length >> 1;
  return x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2;
}

export function calidadCombinada(auto: number | null, humana: number | null): number | null {
  const h = humana === null ? null : ((humana - 1) / 4) * 100;
  if (auto !== null && h !== null) return (auto + h) / 2;
  return auto ?? h;
}

/** Agrupa solo ejecuciones válidas; las inválidas se devuelven aparte con su motivo. Nunca mezcla orígenes. */
export function agruparComparables(ejs: EjecucionBench[]): { grupos: GrupoComparable[]; descartadas: Array<{ id: string; errores: string[] }> } {
  const descartadas: Array<{ id: string; errores: string[] }> = [];
  const porGrupo = new Map<string, EjecucionBench[]>();
  for (const e of ejs) {
    const v = validarEjecucion(e);
    if (!v.ok) { descartadas.push({ id: String((e as { id?: unknown })?.id ?? "?"), errores: v.errores }); continue; }
    const k = JSON.stringify([claveEntorno(e.entorno), e.tarea.id, e.origen]);
    const l = porGrupo.get(k) ?? [];
    l.push(e); porGrupo.set(k, l);
  }
  const grupos: GrupoComparable[] = [];
  for (const lista of porGrupo.values()) {
    const porConfig = new Map<string, EjecucionBench[]>();
    for (const e of lista) { const k = claveConfig(e.config); porConfig.set(k, [...(porConfig.get(k) ?? []), e]); }
    const configuraciones: ResumenConfig[] = [...porConfig.entries()].map(([clave, rs]) => {
      const ok = rs.filter((r) => r.mediciones.estabilidad === "exito");
      return {
        clave, config: rs[0].config, ejecuciones: rs.length, tasaExito: ok.length / rs.length,
        mediana: {
          tiempoTotalSeg: mediana(ok.map((r) => r.mediciones.tiempoTotalSeg)),
          tiempoPorPasoSeg: mediana(ok.map((r) => r.mediciones.tiempoPorPasoSeg)),
          picoRamGb: mediana(ok.map((r) => r.mediciones.picoRamGb)),
          picoVramGb: mediana(ok.map((r) => r.mediciones.picoVramGb)),
          temperaturaMaxC: mediana(ok.map((r) => r.mediciones.temperaturaMaxC)),
          espacioTemporalGb: mediana(ok.map((r) => r.mediciones.espacioTemporalGb)),
          calidad: mediana(ok.map((r) => calidadCombinada(r.mediciones.calidad.auto, r.mediciones.calidad.humana))),
        },
        compatibilidadLora: [...new Set(rs.map((r) => r.mediciones.compatibilidadLora))].sort(),
      };
    });
    grupos.push({ entorno: claveEntorno(lista[0].entorno), tareaId: lista[0].tarea.id, origen: lista[0].origen, configuraciones });
  }
  return { grupos, descartadas };
}

export interface OpcionesRecomendar { limites: LimitesRecursos; estabilidadMinima?: number }

function cmpNum(a: number | null, b: number | null, mayorMejor: boolean): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return mayorMejor ? b - a : a - b;
}
const r1 = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);

export function recomendar(grupo: GrupoComparable, o: OpcionesRecomendar): Recomendacion {
  if (grupo.origen !== "medido") {
    return { estado: "sin-datos", mensaje: `${MENSAJE_SIN_DATOS} (las ejecuciones de este grupo son simuladas y no sirven para recomendar).`, mejor: null, ranking: [] };
  }
  const minEst = o.estabilidadMinima ?? 1;
  const candidatas = grupo.configuraciones.filter((c) =>
    c.tasaExito >= minEst && c.tasaExito > 0
    && c.mediana.picoVramGb !== null && c.mediana.picoRamGb !== null
    && c.mediana.picoVramGb <= o.limites.vramGb && c.mediana.picoRamGb <= o.limites.ramGb);
  if (grupo.configuraciones.length === 0) return { estado: "sin-datos", mensaje: MENSAJE_SIN_DATOS, mejor: null, ranking: [] };
  const ranking = [...candidatas].sort((a, b) =>
    cmpNum(a.tasaExito, b.tasaExito, true)
    || cmpNum(r1(a.mediana.calidad), r1(b.mediana.calidad), true)
    || cmpNum(a.mediana.picoVramGb, b.mediana.picoVramGb, false)
    || cmpNum(a.mediana.picoRamGb, b.mediana.picoRamGb, false)
    || cmpNum(a.mediana.tiempoTotalSeg, b.mediana.tiempoTotalSeg, false)
    || (a.clave < b.clave ? -1 : a.clave > b.clave ? 1 : 0));
  if (ranking.length === 0) {
    return { estado: "sin-candidata", mensaje: "Ninguna configuración medida es estable y cabe en los recursos indicados.", mejor: null, ranking };
  }
  const mejor = ranking[0];
  const cal = mejor.mediana.calidad === null ? "sin calidad medida" : `calidad ${mejor.mediana.calidad.toFixed(1)}/100`;
  return { estado: "recomendada", mensaje: `Mejor calidad que cabe con estabilidad: ${mejor.config.modelo} ${mejor.config.formato}, ${cal}, VRAM ${mejor.mediana.picoVramGb?.toFixed(1)} GB, RAM ${mejor.mediana.picoRamGb?.toFixed(1)} GB (criterio: estabilidad, calidad, recursos y por último tiempo).`, mejor, ranking };
}

/** Recomienda por grupo; devuelve el mensaje de falta de datos si no hay ninguna ejecución medida. */
export function recomendarTodo(ejs: EjecucionBench[], o: OpcionesRecomendar): Array<{ entorno: string; tareaId: string; origen: Origen; recomendacion: Recomendacion }> {
  const { grupos } = agruparComparables(ejs);
  return grupos.map((g) => ({ entorno: g.entorno, tareaId: g.tareaId, origen: g.origen, recomendacion: recomendar(g, o) }));
}
