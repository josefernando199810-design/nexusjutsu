// Aplicación de laboratorio — informe automático de calidad de cada vídeo generado con IA (conecta lib/lab/calidad).
// Qué hace: tras crear-video y las plantillas de vídeo (editar-video-ia, GENJUTSU), mide la salida con ffmpeg real
// (negro, congelado, parpadeo, saltos, cortes de escena, errores de decodificación, fotogramas declarados vs decodificados)
// y escribe «informe-calidad.json» junto al vídeo con: puntuación por criterio y su tipo de evidencia (medido con ffmpeg /
// no evaluado), decisión (aceptar · reintentar solo el tramo · reintentar la etapa · revisión del usuario) con motivo en español,
// plan de reintento selectivo y lista de intentos con el mejor según mejorIntento. Caras, extremidades, identidad,
// sincronía labial y personajes extra/ausentes salen «no-evaluado (requiere modelo)» con puntuación null: nunca se fingen.
// El informe NO bloquea el trabajo: se completa igual con el aviso. El reintento real depende del motor: `reintentar` es un
// gancho inyectable (plan → nuevo vídeo en la carpeta); sin él el informe dice «reintento propuesto, pendiente de motor» y NO
// lo marca como hecho. Límite de reintentos configurable (por defecto 2); la calidad pedida nunca se baja para aprobar.
// Si la medición falla, el informe lo dice y el vídeo se entrega igual. Sin rutas internas en el informe (auditoría 2026-12-04).
// Umbrales: UMBRALES_INICIALES (sin calibrar con vídeos reales de Wan/LTX).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { evaluarVideo, type InformeCalidad } from "../../calidad/evaluar.ts";
import { criteriosDeInforme, decisionDeCalidad, type AccionCalidad, type CriterioCalidad, type DecisionCalidad, type PlanReintento } from "../../calidad/decision.ts";
import { CONFIG_REINTENTOS_INICIAL, mejorIntento, puntuacionEfectiva, type Intento } from "../../calidad/reintentos.ts";
import { nodeExec, probeVideo, type Exec } from "../../video/ffmpeg.ts";
import { abrirArchivoRegular } from "../../importador/rutas.ts";
import type { ArchivoSalida } from "../nucleo/trabajos.ts";
import type { PropuestaReintento } from "../../continuidad/regeneracion.ts";

export const ARCHIVO_INFORME = "informe-calidad.json";
const NOMBRE_VALIDO = (n: string) => /^[\w][\w.-]{0,99}$/.test(n) && !n.includes("..");

/** Gancho del motor: regenera según el plan y devuelve el nombre del vídeo nuevo (en la misma carpeta) o null si no pudo. */
export type Reintentar = (plan: PlanReintento) => Promise<{ nombre: string } | null>;
export type EstadoReintento = "no-necesario" | "propuesto-pendiente-motor" | "ejecutado" | "no-realizado";

export interface OpcionesInforme {
  cortesEsperados?: number[];
  exec?: Exec;
  /** Reintentos permitidos tras el intento inicial (por defecto 2). */
  maxReintentos?: number;
  /** Semilla con la que se generó el vídeo inicial, si se conoce (solo informativa). */
  semillaInicial?: number;
  reintentar?: Reintentar;
}

interface IntentoRegistrado {
  numero: number; archivo: string; semilla: number | null; estrategia: string;
  parametros: { alcance: string; tramos: Array<{ desde: number; hasta: number; tipos: string[] }>; mantenerCalidadPedida: boolean; baseIntento: number | null };
  puntuacion: number; aprobadoAutomatico: boolean; defectos: number; esMejor: boolean;
}

async function medir(exec: Exec, dir: string, nombre: string, cortes: number[]): Promise<InformeCalidad> {
  const ruta = join(dir, nombre);
  const info = await probeVideo(exec, ruta);
  return evaluarVideo(exec, nombre, ruta, { fps: info.fps, fotogramas: info.frames, cortesEsperados: cortes });
}

/**
 * Evalúa `dir/nombre`. `cortesEsperados` = instantes (s) de uniones planificadas (un cambio de escena ahí es legítimo).
 * Devuelve la salida del informe y el informe del intento inicial (o null si ni siquiera se pudo leer el vídeo).
 */
export async function informeCalidadVideo(dir: string, nombre: string, opciones: OpcionesInforme = {}): Promise<{ salida: ArchivoSalida; informe: InformeCalidad | null; decision: DecisionCalidad | null }> {
  const exec = opciones.exec ?? nodeExec;
  // Solo un nombre simple dentro de la carpeta del trabajo (nunca «..», barras ni algo que ffmpeg lea como opción).
  if (!NOMBRE_VALIDO(nombre)) throw new Error("Nombre de archivo de vídeo no válido para el informe de calidad.");
  const ruta = join(dir, nombre);
  const cortes = opciones.cortesEsperados ?? [];
  const max = opciones.maxReintentos ?? CONFIG_REINTENTOS_INICIAL.maxReintentos;
  if (!Number.isInteger(max) || max < 0 || max > 10) throw new RangeError("maxReintentos debe ser un entero entre 0 y 10.");
  const config = { ...CONFIG_REINTENTOS_INICIAL, maxReintentos: max };
  // El informe lo descarga el usuario: sin rutas internas del servidor (ffprobe las repite en stderr) y con tamaño acotado.
  const limpio = (t: string) => t.split(ruta).join(nombre).split(dir).join("…");
  const limpioJson = (t: string) => t.split(JSON.stringify(ruta).slice(1, -1)).join(nombre).split(JSON.stringify(dir).slice(1, -1)).join("…");
  let informe: InformeCalidad | null = null;
  let error: string | null = null;
  const historial: Intento[] = [];
  const archivos = new Map<number, string>();
  const registro = new Map<number, IntentoRegistrado["parametros"]>();
  let decision: DecisionCalidad | null = null;
  let estado: EstadoReintento = "no-necesario";
  let nota = "";
  try {
    informe = await medir(exec, dir, nombre, cortes);
    historial.push({ numero: 1, semilla: opciones.semillaInicial ?? 0, estrategia: "generacion-inicial", informe });
    archivos.set(1, nombre);
    registro.set(1, { alcance: "inicial", tramos: [], mantenerCalidadPedida: true, baseIntento: null });
    decision = decisionDeCalidad(historial, config);
    let ejecutados = 0;
    while (decision.plan) {
      if (!opciones.reintentar) { estado = "propuesto-pendiente-motor"; break; }
      const plan = decision.plan;
      let nuevo: { nombre: string } | null = null;
      try { nuevo = await opciones.reintentar(plan); } catch (e) { nota = `El motor no pudo ejecutar el reintento: ${limpio(String((e as Error)?.message ?? e)).slice(0, 300)}`; }
      if (!nuevo || !NOMBRE_VALIDO(nuevo.nombre)) { nota = nota || "El motor no devolvió un vídeo para el reintento."; estado = ejecutados > 0 ? "ejecutado" : "no-realizado"; break; }
      let inf: InformeCalidad;
      try { inf = await medir(exec, dir, nuevo.nombre, cortes); } catch (e) { nota = `No se pudo medir el reintento: ${limpio(String((e as Error)?.message ?? e)).slice(0, 300)}`; estado = ejecutados > 0 ? "ejecutado" : "no-realizado"; break; }
      ejecutados++;
      estado = "ejecutado";
      historial.push({ numero: plan.numero, semilla: plan.semilla, estrategia: plan.estrategia, informe: inf });
      archivos.set(plan.numero, nuevo.nombre);
      registro.set(plan.numero, { alcance: plan.alcance, tramos: plan.tramos, mantenerCalidadPedida: true, baseIntento: plan.baseIntento });
      decision = decisionDeCalidad(historial, config);
    }
  } catch (e) {
    error = `No se pudo medir la calidad: ${limpio(String((e as Error)?.message ?? e)).slice(0, 500)}`;
  }
  const mejor = historial.length ? mejorIntento(historial) : null;
  const intentos: IntentoRegistrado[] = historial.map((i) => ({ numero: i.numero, archivo: archivos.get(i.numero) ?? nombre, semilla: i.numero === 1 && opciones.semillaInicial === undefined ? null : i.semilla,
    estrategia: i.estrategia, parametros: registro.get(i.numero)!, puntuacion: puntuacionEfectiva(i), aprobadoAutomatico: i.informe.aprobadoAutomatico, defectos: i.informe.defectos.length, esMejor: i === mejor }));
  const criterios: CriterioCalidad[] = criteriosDeInforme(mejor ? mejor.informe : null);
  const motivo = decision
    ? `${decision.motivo}${estado === "propuesto-pendiente-motor" ? " Reintento propuesto, pendiente de motor: aún no se ha ejecutado." : ""}${nota ? ` ${nota}` : ""}`
    : "No se pudo medir el vídeo: no hay puntuaciones. Revísalo tú.";
  const accion: AccionCalidad = decision ? decision.accion : "revision-usuario";
  const contenido = limpioJson(JSON.stringify({ archivo: nombre, generadoEn: new Date().toISOString(), informe: historial.length ? historial[0].informe : null, error,
    nota: "Medición automática con ffmpeg (umbrales iniciales sin calibrar). Caras, extremidades, identidad y labios requieren modelos y no se evaluaron.",
    criterios, decision: { accion, motivo, conservar: mejor?.numero ?? null }, planReintento: decision?.plan ?? null, estadoReintento: estado,
    limiteReintentos: max, intentos, mejorIntento: mejor ? { numero: mejor.numero, archivo: archivos.get(mejor.numero) ?? nombre, puntuacion: puntuacionEfectiva(mejor) } : null }, null, 1));
  await writeFile(join(dir, ARCHIVO_INFORME), contenido);
  return { salida: { nombre: ARCHIVO_INFORME, mime: "application/json", bytes: Buffer.byteLength(contenido) }, informe, decision };
}

// ---------- vista para la pantalla (lectura defensiva del JSON guardado) ----------
export interface VistaCalidad {
  accion: AccionCalidad; motivo: string; estadoReintento: string;
  noEvaluados: Array<{ etiqueta: string; detalle: string }>;
  medidos: Array<{ etiqueta: string; puntuacion: number }>;
  mejor: { numero: number; puntuacion: number } | null; intentos: number; limite: number | null;
}
const ACCIONES: AccionCalidad[] = ["aceptar", "reintentar-tramo", "reintentar-etapa", "revision-usuario"];
const txt = (v: unknown, n = 400) => (typeof v === "string" ? v.slice(0, n) : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Convierte el texto de informe-calidad.json en una vista acotada; null si no es un informe válido. */
export function vistaCalidad(texto: string): VistaCalidad | null {
  let o: any;
  try { o = JSON.parse(texto); } catch { return null; }
  if (!o || typeof o !== "object" || !o.decision || !ACCIONES.includes(o.decision.accion)) return null;
  const crit: any[] = Array.isArray(o.criterios) ? o.criterios.slice(0, 40) : [];
  const mj = o.mejorIntento && num(o.mejorIntento.numero) !== null && num(o.mejorIntento.puntuacion) !== null ? { numero: o.mejorIntento.numero as number, puntuacion: o.mejorIntento.puntuacion as number } : null;
  return { accion: o.decision.accion, motivo: txt(o.decision.motivo, 1200), estadoReintento: txt(o.estadoReintento, 40),
    noEvaluados: crit.filter((c) => c && c.evidencia === "no-evaluado").map((c) => ({ etiqueta: txt(c.etiqueta, 80), detalle: txt(c.detalle) })),
    medidos: crit.filter((c) => c && c.evidencia === "medido-ffmpeg" && num(c.puntuacion) !== null).map((c) => ({ etiqueta: txt(c.etiqueta, 80), puntuacion: c.puntuacion as number })),
    mejor: mj, intentos: Array.isArray(o.intentos) ? o.intentos.length : 0, limite: num(o.limiteReintentos) };
}

/** Lee y valida un informe guardado (tamaño acotado, solo archivos regulares: una tubería FIFO no cuelga la lectura). null si falta o no es válido. */
export async function cargarVistaCalidad(ruta: string): Promise<VistaCalidad | null> {
  try {
    const fh = await abrirArchivoRegular(ruta);
    try {
      if ((await fh.stat()).size > 1_000_000) return null;
      return vistaCalidad(await fh.readFile("utf8"));
    } finally { await fh.close().catch(() => undefined); }
  } catch { return null; }
}

// ---------- propuesta de reintento (para «Aceptar propuesta»; nunca se ejecuta sola) ----------
/** Plan de reintento guardado en el informe, validado y acotado; null si no hay propuesta (aceptar/revisión) o el informe no es válido. */
export function propuestaDeInforme(texto: string): PropuestaReintento | null {
  let o: any;
  try { o = JSON.parse(texto); } catch { return null; }
  const accion = o?.decision?.accion, p = o?.planReintento;
  if ((accion !== "reintentar-tramo" && accion !== "reintentar-etapa") || !p || typeof p !== "object") return null;
  if (p.alcance !== "tramo" && p.alcance !== "etapa-completa") return null;
  const semilla = num(p.semilla);
  if (semilla === null || !Number.isInteger(semilla) || semilla < 0) return null;
  const tramos = (Array.isArray(p.tramos) ? p.tramos.slice(0, 50) : []).filter((t: any) => t && num(t.desde) !== null && num(t.hasta) !== null && t.hasta > t.desde)
    .map((t: any) => ({ desde: t.desde as number, hasta: t.hasta as number, tipos: (Array.isArray(t.tipos) ? t.tipos : []).slice(0, 10).map((x: unknown) => txt(x, 40)) }));
  if (p.alcance === "tramo" && tramos.length === 0) return null;
  return { alcance: p.alcance, tramos, semilla };
}
/** Lee la propuesta de `informe-calidad.json` (≤1 MB, solo archivo regular). */
export async function cargarPropuestaReintento(ruta: string): Promise<PropuestaReintento | null> {
  try {
    const fh = await abrirArchivoRegular(ruta);
    try {
      if ((await fh.stat()).size > 1_000_000) return null;
      return propuestaDeInforme(await fh.readFile("utf8"));
    } finally { await fh.close().catch(() => undefined); }
  } catch { return null; }
}
