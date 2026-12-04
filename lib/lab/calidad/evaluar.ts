/*
 * Evaluación automática de calidad de un fragmento de vídeo: combina las métricas de ffmpeg
 * (metricas-ffmpeg.ts) en un InformeCalidad con defectos tipados, severidad, intervalo temporal
 * y una puntuación comparable (0-100) para decidir reintentos (reintentos.ts).
 *
 * HONESTIDAD: los umbrales por defecto son INICIALES y SIN CALIBRAR con vídeo generado real;
 * ajustarlos tras medir en el PC. Los defectos que requieren un modelo (cara, extremidades,
 * identidad, sincronía labial, personaje extra/ausente) NO se evalúan aquí: aparecen siempre como
 * "no-evaluado (requiere modelo)" y nunca como "sin defectos".
 *
 * Integración: recibe el ejecutor ffmpeg inyectado (lib/lab/video/ffmpeg.ts). Falta verificar:
 * calibración en el PC con GPU, relación entre estas métricas y la percepción humana.
 */
import type { Exec } from "../video/ffmpeg.ts";
import { detectarParpadeo, detectarSaltos, medirVideo } from "./metricas-ffmpeg.ts";
import type { MetricasCrudas, OpcionesMedicion } from "./metricas-ffmpeg.ts";

export type TipoDefectoAuto = "parpadeo" | "salto" | "congelado" | "negro" | "danado" | "duracion-incorrecta" | "corte-escena-inesperado";
export type TipoDefectoModelo = "cara" | "extremidades" | "identidad" | "sincronia-labial" | "personaje-extra" | "personaje-ausente";
export type TipoDefecto = TipoDefectoAuto | TipoDefectoModelo;
export type Severidad = "leve" | "media" | "grave";

export const TIPOS_REQUIEREN_MODELO: readonly TipoDefectoModelo[] = ["cara", "extremidades", "identidad", "sincronia-labial", "personaje-extra", "personaje-ausente"];
export const ESTADO_NO_EVALUADO = "no-evaluado (requiere modelo)" as const;

export function requiereModelo(t: string): t is TipoDefectoModelo {
  return (TIPOS_REQUIEREN_MODELO as readonly string[]).includes(t);
}

export interface Defecto {
  tipo: TipoDefectoAuto;
  severidad: Severidad;
  /** Segundos desde el inicio del fragmento; null = no localizable. */
  desde: number | null;
  hasta: number | null;
  detalle: string;
}

export interface DetectorNoEvaluado { tipo: TipoDefectoModelo; estado: typeof ESTADO_NO_EVALUADO }

export interface UmbralesCalidad {
  /** Salto de luma medio (0-255) entre fotogramas contiguos para contar como parpadeo. INICIAL sin calibrar. */
  parpadeoSalto: number;
  parpadeoAgrupacionSeg: number;
  /** Un salto de movimiento es YDIF > max(saltoMinimo, saltoFactor * mediana). INICIAL sin calibrar. */
  saltoFactor: number;
  saltoMinimo: number;
  congeladoMinSeg: number;
  congeladoGraveSeg: number;
  negroMinSeg: number;
  negroGraveSeg: number;
  /** Tolerancia de fotogramas entre esperados y leídos. */
  duracionToleranciaFotogramas: number;
  /** Umbral de select scene (0-1) usado al medir. */
  escenaUmbral: number;
  /** Margen (s) para considerar que un corte detectado coincide con uno esperado. */
  escenaMargenSeg: number;
  puntuacionMinima: number;
  penalizacion: Record<Severidad, number>;
}

export const UMBRALES_INICIALES: UmbralesCalidad = {
  parpadeoSalto: 6, parpadeoAgrupacionSeg: 0.5,
  saltoFactor: 6, saltoMinimo: 25,
  congeladoMinSeg: 0.5, congeladoGraveSeg: 1.5,
  negroMinSeg: 0.1, negroGraveSeg: 0.5,
  duracionToleranciaFotogramas: 1,
  escenaUmbral: 0.4, escenaMargenSeg: 0.2,
  puntuacionMinima: 70,
  penalizacion: { leve: 5, media: 15, grave: 35 },
};

export interface EsperadoFragmento {
  fps: number;
  /** Fotogramas que debería tener el fragmento. */
  fotogramas: number;
  /** Instantes (s) donde un corte de escena es legítimo (p. ej. unión planificada). */
  cortesEsperados?: number[];
}

export interface InformeCalidad {
  fragmentoId: string;
  defectos: Defecto[];
  noEvaluados: DetectorNoEvaluado[];
  /** 0-100, comparable entre intentos del MISMO fragmento. Solo refleja lo medido automáticamente. */
  puntuacion: number;
  aprobadoAutomatico: boolean;
  /** Medidas que no se pudieron tomar (el informe es incompleto, no "limpio"). */
  medidasNoDisponibles: string[];
  resumen: string[];
  umbrales: UmbralesCalidad;
}

function sev(valor: number, grave: number, media: number): Severidad {
  return valor >= grave ? "grave" : valor >= media ? "media" : "leve";
}

function agrupar<T extends { t: number }>(items: T[], gap: number): T[][] {
  const grupos: T[][] = [];
  for (const it of items) {
    const g = grupos[grupos.length - 1];
    if (g && it.t - g[g.length - 1].t <= gap) g.push(it); else grupos.push([it]);
  }
  return grupos;
}

export function evaluarFragmento(
  fragmentoId: string,
  m: MetricasCrudas,
  esperado: EsperadoFragmento,
  umbrales: UmbralesCalidad = UMBRALES_INICIALES,
): InformeCalidad {
  if (!(esperado.fps > 0) || !(esperado.fotogramas > 0)) throw new RangeError("El fragmento esperado necesita fps y fotogramas positivos.");
  const u = umbrales;
  const duracion = esperado.fotogramas / esperado.fps;
  const defectos: Defecto[] = [];

  for (const b of m.negro) {
    const d = b.hasta - b.desde;
    if (d >= u.negroMinSeg) defectos.push({ tipo: "negro", severidad: d >= u.negroGraveSeg ? "grave" : "media", desde: b.desde, hasta: b.hasta, detalle: `Tramo negro de ${d.toFixed(2)} s.` });
  }
  for (const c of m.congelado) {
    const hasta = c.hasta ?? duracion;
    const d = hasta - c.desde;
    if (d >= u.congeladoMinSeg) {
      defectos.push({ tipo: "congelado", severidad: sev(d, u.congeladoGraveSeg, u.congeladoMinSeg * 2), desde: c.desde, hasta, detalle: `Fotogramas congelados o duplicados durante ${d.toFixed(2)} s${c.hasta === null ? " (hasta el final)" : ""}.` });
    }
  }
  if (m.erroresDecodificacion.length > 0) {
    defectos.push({ tipo: "danado", severidad: "grave", desde: null, hasta: null, detalle: `${m.erroresDecodificacion.length} error(es) de decodificación; el primero: ${m.erroresDecodificacion[0]}` });
  }
  if (m.fotogramas) {
    const { leidos, declarados } = m.fotogramas;
    if (leidos !== null) {
      const dif = Math.abs(leidos - esperado.fotogramas);
      if (dif > u.duracionToleranciaFotogramas) {
        defectos.push({ tipo: "duracion-incorrecta", severidad: dif > esperado.fps ? "grave" : "media", desde: null, hasta: null, detalle: `Tiene ${leidos} fotogramas y se esperaban ${esperado.fotogramas} (diferencia ${dif}).` });
      }
      if (declarados !== null && declarados !== leidos) {
        defectos.push({ tipo: "danado", severidad: "media", desde: null, hasta: null, detalle: `El contenedor declara ${declarados} fotogramas pero se decodifican ${leidos}.` });
      }
    }
  }
  // Cortes de escena: se descartan los esperados.
  const cortes = m.escenas.filter((e) => !(esperado.cortesEsperados ?? []).some((c) => Math.abs(c - e.t) <= u.escenaMargenSeg));
  for (const e of cortes) {
    defectos.push({ tipo: "corte-escena-inesperado", severidad: "media", desde: e.t, hasta: e.t, detalle: `Cambio brusco de escena en t=${e.t.toFixed(2)} s.` });
  }
  // Saltos de movimiento (si coinciden con un corte de escena ya contado, no se duplican).
  const margenSalto = 1.5 / esperado.fps;
  const saltos = detectarSaltos(m.brillo, u.saltoFactor, u.saltoMinimo).filter((s) => !m.escenas.some((e) => Math.abs(e.t - s.t) <= margenSalto));
  for (const g of agrupar(saltos, u.parpadeoAgrupacionSeg)) {
    defectos.push({ tipo: "salto", severidad: sev(g.length, 5, 2), desde: g[0].t, hasta: g[g.length - 1].t, detalle: `${g.length} salto(s) bruscos entre fotogramas contiguos (YDIF máx. ${Math.max(...g.map((x) => x.ydif)).toFixed(1)}).` });
  }
  for (const g of agrupar(detectarParpadeo(m.brillo, u.parpadeoSalto), u.parpadeoAgrupacionSeg)) {
    const amp = Math.max(...g.map((x) => x.amplitud));
    defectos.push({ tipo: "parpadeo", severidad: sev(g.length >= 10 || amp >= u.parpadeoSalto * 3 ? 2 : g.length >= 3 ? 1 : 0, 2, 1), desde: g[0].t, hasta: g[g.length - 1].t, detalle: `Parpadeo de brillo: ${g.length} oscilación(es), amplitud máx. ${amp.toFixed(1)} niveles.` });
  }

  defectos.sort((a, b) => (a.desde ?? -1) - (b.desde ?? -1));
  const penal = defectos.reduce((s, d) => s + u.penalizacion[d.severidad], 0);
  const puntuacion = Math.max(0, 100 - penal);
  const noEvaluados: DetectorNoEvaluado[] = TIPOS_REQUIEREN_MODELO.map((tipo) => ({ tipo, estado: ESTADO_NO_EVALUADO }));
  const aprobadoAutomatico = puntuacion >= u.puntuacionMinima && !defectos.some((d) => d.severidad === "grave") && m.noDisponibles.length === 0;

  const resumen: string[] = [];
  resumen.push(defectos.length === 0 ? "No se detectaron defectos con las métricas automáticas." : `Se detectaron ${defectos.length} defecto(s) automáticos; puntuación ${puntuacion}/100.`);
  if (m.noDisponibles.length > 0) resumen.push(`Medidas no disponibles (informe incompleto): ${m.noDisponibles.join("; ")}.`);
  resumen.push(`No evaluado (requiere modelo): ${TIPOS_REQUIEREN_MODELO.join(", ")}. Un resultado automático limpio NO garantiza caras, manos o identidad correctas.`);
  resumen.push("Umbrales iniciales sin calibrar.");
  return { fragmentoId, defectos, noEvaluados, puntuacion, aprobadoAutomatico, medidasNoDisponibles: [...m.noDisponibles], resumen, umbrales: u };
}

/** Mide con ffmpeg (ejecutor inyectado) y evalúa. */
export async function evaluarVideo(
  exec: Exec,
  fragmentoId: string,
  input: string,
  esperado: EsperadoFragmento,
  opciones: { umbrales?: UmbralesCalidad; medicion?: OpcionesMedicion } = {},
): Promise<InformeCalidad> {
  const u = opciones.umbrales ?? UMBRALES_INICIALES;
  const m = await medirVideo(exec, input, { umbralEscena: u.escenaUmbral, minNegro: u.negroMinSeg, minCongelado: u.congeladoMinSeg, ...opciones.medicion });
  return evaluarFragmento(fragmentoId, m, esperado, u);
}
