// Aplicación de laboratorio — ejecutor REAL «secuencia-video» (Secuencia cinematográfica · Unir imágenes y crear video, bloque S2).
// Qué hace: lee las escenas de `<datos>/secuencias/<ownerId>/<secuenciaId>/secuencia.json` (versión ACTUAL de cada escena, con un
// validador propio mínimo que tolera campos extra), resuelve el plan de montaje (duraciones, color uniforme, cortes al ritmo) y
// renderiza el MP4 con ffmpeg real o con la composición Remotion «SecuenciaFotos» (motor auto|ffmpeg|remotion; reutiliza el
// enrutador de Motion: `motorSecuencia`). Remotion pedido y ausente → falla con el motivo; `auto` sin Remotion → ffmpeg DECLARADO.
// Salidas: video.mp4 + informe-montaje.json (duraciones, cortes, ritmo detectado, motor usado, tiempos medidos).
// Honestidad: NO hay TTS (la narración es un audio subido); «parallax» es un zoom diferencial (sin capa de primer plano).
// Cancelación: ffmpeg y Remotion se lanzan con la señal del trabajo. Aislamiento: la ruta se construye con el dueño del trabajo.
// Sin verificar: Windows (fuentes de libass, rutas), 4K en equipos lentos.
import { rename, rm, readFile, stat, writeFile, mkdir } from "node:fs/promises";
import { basename, join, resolve, sep } from "node:path";
import type { ArchivoSalida, Ejecutor, TrabajoFila } from "../nucleo/trabajos.ts";
import type { ContextoEjecutores } from "./index.ts";
import { nodeExec, type Exec } from "../../video/ffmpeg.ts";
import { detectarRemotion, motorSecuencia, propsSecuencia, renderizarConRemotion, type EstadoRemotion, type Lanzador } from "../../motion/remotion/index.ts";
import { exigirPlanMontaje, ID_SEGURO, type PlanMontaje } from "../../secuencia/montaje/tipos.ts";
import { resolverPlan, type PlanResuelto } from "../../secuencia/montaje/plan.ts";
import { detectarRitmo, type ResultadoRitmo } from "../../secuencia/montaje/ritmo.ts";
import {
  calcularCorrecciones, detectarCapacidadesFfmpeg, execCancelable, exigirFiltros, filtrosNecesarios, mezclarAudioEnVideo, prepararImagenesRemotion,
  renderizarMontajeFfmpeg, sondearAudio, type AudioResuelto, type Correccion, type LanzarFfmpeg,
} from "../../secuencia/montaje/ffmpeg.ts";

export const TIPO_TRABAJO_SECUENCIA_VIDEO = "secuencia-video";
export const AVISO_TTS_SECUENCIA = "No hay síntesis de voz (TTS) en el laboratorio: la narración es un archivo de audio que subes tú.";
export const AVISO_PARALLAX = "«Parallax»: no hay capa de primer plano disponible (sin segmentación); se aplica un zoom diferencial con deriva diagonal.";

const MIME: Record<string, string> = { ".mp4": "video/mp4", ".json": "application/json" };
const OWNER_SEGURO = /^[\w-]{1,128}$/;
const ARCHIVO_IMAGEN = /^[\w.-]{1,120}\.(png|jpe?g|webp)$/i;
const ESTADOS_USABLES = ["lista", "aprobada"];

export type ParametrosSecuenciaVideo = { secuenciaId: string; plan: PlanMontaje };

/** Lo mínimo que se lee de una escena de `secuencia.json` (cualquier otro campo se ignora). */
export type EscenaLeida = { id: string; estado: string; archivo: string };

/** Validador mínimo de `secuencia.json`: devuelve las escenas con su imagen ACTUAL, o lanza Error en español. */
export function leerEscenasDeSecuencia(json: unknown, secuenciaId: string): Map<string, EscenaLeida> {
  const o = json as { id?: unknown; escenas?: unknown } | null;
  if (!o || typeof o !== "object" || !Array.isArray(o.escenas)) throw new Error("secuencia.json no tiene la lista de escenas.");
  if (typeof o.id === "string" && o.id !== secuenciaId) throw new Error("secuencia.json no corresponde a la secuencia pedida.");
  const mapa = new Map<string, EscenaLeida>();
  for (const e of o.escenas as unknown[]) {
    const q = e as { id?: unknown; estado?: unknown; versiones?: unknown; versionActual?: unknown } | null;
    if (!q || typeof q !== "object" || typeof q.id !== "string" || !ID_SEGURO.test(q.id)) continue;
    const versiones = Array.isArray(q.versiones) ? (q.versiones as { n?: unknown; archivo?: unknown }[]) : [];
    const v = versiones.find((x) => x && x.n === q.versionActual);
    const n = typeof q.versionActual === "number" && Number.isInteger(q.versionActual) && q.versionActual > 0 ? q.versionActual : null;
    let archivo = "";
    if (v && typeof v.archivo === "string") { const b = basename(v.archivo.replace(/\\/g, "/")); if (ARCHIVO_IMAGEN.test(b)) archivo = b; }
    if (!archivo && n !== null && v) archivo = `v${n}.png`;
    mapa.set(q.id, { id: q.id, estado: typeof q.estado === "string" ? q.estado : "", archivo });
  }
  return mapa;
}

export type DepsSecuenciaMontaje = {
  detectarRemotion?: () => Promise<EstadoRemotion>;
  lanzarRemotion?: Lanzador;
  lanzarFfmpeg?: LanzarFfmpeg;
  ffmpeg?: string;
  ffprobe?: string;
};

const redondea = (n: number, d = 3) => Number(n.toFixed(d));

export function ejecutoresSecuenciaMontaje(c: ContextoEjecutores, deps: DepsSecuenciaMontaje = {}): Record<string, Ejecutor> {
  const ffmpeg = deps.ffmpeg ?? "ffmpeg";
  const ffprobe = deps.ffprobe ?? "ffprobe";
  const remotion = deps.detectarRemotion ?? (() => detectarRemotion());

  const validar = (crudo: unknown): ParametrosSecuenciaVideo => {
    const o = crudo as { secuenciaId?: unknown; plan?: unknown } | null;
    if (!o || typeof o !== "object") throw new Error("Faltan los parámetros del montaje.");
    for (const k of Object.keys(o)) if (k !== "secuenciaId" && k !== "plan") throw new Error(`Campo no permitido: «${k}».`);
    if (typeof o.secuenciaId !== "string" || !ID_SEGURO.test(o.secuenciaId)) throw new Error("secuenciaId no válido.");
    return { secuenciaId: o.secuenciaId, plan: exigirPlanMontaje(o.plan) };
  };

  const ejecutor: Ejecutor = {
    async disponible() {
      const r = await nodeExec(ffmpeg, ["-hide_banner", "-version"]);
      return r.code === 0 ? null : "ffmpeg no está disponible: el montaje de video necesita ffmpeg.";
    },
    validar,
    async ejecutar(t: TrabajoFila, ctx): Promise<ArchivoSalida[]> {
      const inicio = Date.now();
      const tiempos: Record<string, number> = {};
      const medir = async <T>(clave: string, f: () => Promise<T>): Promise<T> => { const t0 = Date.now(); try { return await f(); } finally { tiempos[clave] = Date.now() - t0; } };
      const p = validar(t.parametros);
      const plan = p.plan;
      const exec: Exec = execCancelable(ctx.senal);
      const avisos: string[] = [];
      if (!OWNER_SEGURO.test(t.ownerId)) throw new Error("Dueño del trabajo no válido.");
      ctx.progreso(0.01, "Leyendo la secuencia");

      // 1. escenas desde secuencia.json (ruta construida con el dueño del trabajo: nunca una secuencia ajena)
      const base = resolve(join(c.datos, "secuencias", t.ownerId, p.secuenciaId));
      let json: unknown;
      try { json = JSON.parse(await readFile(join(base, "secuencia.json"), "utf8")); } catch { throw new Error("No se encontró la secuencia (o su secuencia.json es ilegible)."); }
      const escenas = leerEscenasDeSecuencia(json, p.secuenciaId);
      const imagenes: string[] = [];
      const problemas: string[] = [];
      for (const e of plan.escenas) {
        const s = escenas.get(e.escenaId);
        if (!s) { problemas.push(`La escena «${e.escenaId}» no existe en la secuencia.`); continue; }
        if (!ESTADOS_USABLES.includes(s.estado)) { problemas.push(`La escena «${e.escenaId}» no está lista (estado: ${s.estado || "desconocido"}).`); continue; }
        if (!s.archivo) { problemas.push(`La escena «${e.escenaId}» no tiene imagen actual.`); continue; }
        const ruta = resolve(join(base, "escenas", e.escenaId, s.archivo));
        if (!ruta.startsWith(resolve(join(base, "escenas")) + sep)) { problemas.push(`La imagen de la escena «${e.escenaId}» está fuera de la secuencia.`); continue; }
        try { if (!(await stat(ruta)).isFile()) throw new Error("no es archivo"); } catch { problemas.push(`Falta el archivo de imagen de la escena «${e.escenaId}».`); continue; }
        imagenes.push(ruta);
      }
      if (problemas.length) throw new Error(`No se puede montar el video: ${problemas.join(" ")}`);

      // 2. audio y narración (archivos subidos por el dueño)
      let audio: AudioResuelto | null = null;
      let audioInfo: { duracionS: number } | null = null;
      if (plan.audio) {
        const ruta = await c.rutaSubida(t.ownerId, plan.audio.subidaId);
        const s = await sondearAudio(exec, ruta, ffprobe);
        if (!s.tieneAudio) throw new Error("El archivo de música no contiene audio.");
        if (plan.audio.inicioS >= s.duracionS) throw new Error(`El recorte de audio empieza en ${plan.audio.inicioS} s pero el archivo dura ${s.duracionS.toFixed(1)} s.`);
        let fin = plan.audio.finS ?? null;
        if (fin !== null && fin > s.duracionS + 0.05) { avisos.push(`El fin del recorte (${fin} s) supera la duración del audio (${s.duracionS.toFixed(1)} s): se usa hasta el final.`); fin = null; }
        audio = { archivo: ruta, inicioS: plan.audio.inicioS, finS: fin, volumen: plan.audio.volumen, fundidoEntradaS: plan.audio.fundidoEntradaS, fundidoSalidaS: plan.audio.fundidoSalidaS };
        audioInfo = s;
      }
      let narracion: { archivo: string; volumen: number } | null = null;
      if (plan.narracion) {
        const ruta = await c.rutaSubida(t.ownerId, plan.narracion.subidaId);
        const s = await sondearAudio(exec, ruta, ffprobe);
        if (!s.tieneAudio) throw new Error("El archivo de narración no contiene audio.");
        narracion = { archivo: ruta, volumen: plan.narracion.volumen };
        avisos.push(AVISO_TTS_SECUENCIA);
      }

      // 3. motor y capacidades
      const estadoRemotion = plan.motor !== "ffmpeg" ? await remotion() : null;
      const decision = motorSecuencia(plan.motor, { remotion: estadoRemotion?.disponible ?? false, motivoRemotion: estadoRemotion?.motivo });
      if (decision.motor === null) throw new Error(decision.motivo ?? "El motor de render elegido no está disponible.");
      if (decision.motivo) { avisos.push(decision.motivo); ctx.progreso(null, decision.motivo.slice(0, 200)); }
      const conRemotion = decision.motor === "remotion";
      const etiquetaMotor = conRemotion ? "Remotion + ffmpeg" : "ffmpeg";
      const cap = await detectarCapacidadesFfmpeg(exec, ffmpeg);

      const work = join(ctx.dir, "tmp-montaje");
      await mkdir(work, { recursive: true });
      try {
        // 4. ritmo (si se pide) y plan resuelto
        let ritmo: ResultadoRitmo | null = null;
        let resuelto: PlanResuelto = resolverPlan(plan, null);
        if (plan.audio?.cortesAlRitmo && audio) {
          ctx.progreso(0.03, "Detectando el ritmo del audio");
          const tramo = (audio.finS ?? audioInfo!.duracionS) - audio.inicioS;
          ritmo = await medir("ritmoMs", () => detectarRitmo(exec, audio!.archivo, { ffmpeg, workDir: work, inicioS: audio!.inicioS, maxS: Math.min(tramo, resuelto.totalS + 1), senal: ctx.senal }));
          resuelto = resolverPlan(plan, ritmo);
        } else resuelto = resolverPlan(plan, null);
        avisos.push(...resuelto.avisos);
        if (plan.movimiento === "parallax") avisos.push(AVISO_PARALLAX);
        if (conRemotion && resuelto.totalS > 300) throw new Error("Remotion admite hasta 300 s de video; usa el motor ffmpeg o reduce la duración.");
        if (!conRemotion) exigirFiltros(cap, filtrosNecesarios(plan, resuelto));

        // 5. color uniforme
        let correcciones: Correccion[] | null = null;
        let colorInforme: unknown = null;
        if (plan.color === "uniforme") {
          ctx.progreso(0.06, "Midiendo el color de las escenas");
          const r = await medir("colorMs", () => calcularCorrecciones(exec, ffmpeg, imagenes, ctx.senal));
          correcciones = r.correcciones;
          colorInforme = r.correcciones.map((x, i) => ({ escenaId: plan.escenas[i].escenaId, gamma: redondea(x.gamma, 4), saturacion: redondea(x.saturacion, 4), luminanciaAntes: redondea(r.antes[i].yAvg, 2), luminanciaDespues: redondea(r.despues[i].yAvg, 2) }));
        }

        // 6. render
        ctx.progreso(0.1, `Montando el video (motor: ${etiquetaMotor})`);
        const destino = join(ctx.dir, "video.mp4");
        let problemasSalida: string[] = [];
        let infoSalida: { durationSec: number; width: number; height: number; fps: number; hasAudio: boolean };
        if (conRemotion) {
          const uris = await medir("preparacionMs", () => prepararImagenesRemotion({ exec, ffmpeg, imagenes, correcciones, ancho: resuelto.ancho, alto: resuelto.alto, dir: join(work, "img"), senal: ctx.senal }));
          const subs = new Map((plan.subtitulos ?? []).map((s) => [s.escenaId, s.texto]));
          const props = propsSecuencia({
            ancho: resuelto.ancho, alto: resuelto.alto, fps: resuelto.fps, totalFotogramas: resuelto.totalFotogramas,
            escenas: resuelto.escenas.map((e, i) => ({ src: uris[i], inicioFotograma: e.inicioFotograma, fotogramas: e.fotogramas, subtitulo: subs.get(e.escenaId) ?? "" })),
            transicion: resuelto.transicion, transicionFotogramas: resuelto.transicionFotogramas, movimiento: plan.movimiento, intensidad: plan.intensidadMovimiento,
          });
          const r = await medir("renderMs", () => renderizarConRemotion({ composicion: "SecuenciaFotos", props, workDir: join(work, "remotion"), exec, estado: estadoRemotion!, senal: ctx.senal, lanzar: deps.lanzarRemotion, alProgreso: (f) => ctx.progreso(0.1 + f * 0.8) }));
          problemasSalida = r.problemas;
          infoSalida = r.info;
          if (audio || narracion) {
            ctx.progreso(0.92, "Mezclando el audio");
            await medir("audioMs", () => mezclarAudioEnVideo({ video: r.output, salida: destino, total: resuelto.totalS, audio, narracion, ffmpeg, exec, senal: ctx.senal }));
          } else await rename(r.output, destino);
        } else {
          const r = await medir("renderMs", () => renderizarMontajeFfmpeg({
            plan, resuelto, imagenes, correcciones, audio, narracion, workDir: join(work, "ffmpeg"), salida: destino, ffmpeg, ffprobe, exec, lanzar: deps.lanzarFfmpeg, senal: ctx.senal,
            alProgreso: (f) => ctx.progreso(0.1 + f * 0.85),
          }));
          problemasSalida = r.problemas;
          infoSalida = r.info;
        }
        if (ctx.senal.aborted) throw new Error("cancelado");
        if (problemasSalida.length) throw new Error(`El video no pasó la comprobación: ${problemasSalida.join(" ")}`);

        // 7. informe
        const bytes = (await stat(destino)).size;
        tiempos.totalMs = Date.now() - inicio;
        const informe = {
          version: 1, secuenciaId: p.secuenciaId, motor: { pedido: plan.motor, usado: decision.motor, etiqueta: etiquetaMotor, motivo: decision.motivo }, ffmpeg: cap.version,
          salida: { archivo: "video.mp4", bytes, ancho: infoSalida.width, alto: infoSalida.height, fps: infoSalida.fps, duracionS: redondea(infoSalida.durationSec), audio: infoSalida.hasAudio },
          plan: { resolucion: plan.resolucion, aspecto: plan.aspecto, fps: plan.fps, vistaPrevia: plan.vistaPrevia, transicion: resuelto.transicion, transicionS: redondea(resuelto.transicionS), movimiento: plan.movimiento, intensidadMovimiento: plan.intensidadMovimiento, color: plan.color, duracionTotalPedidaS: plan.duracionTotalS ?? null },
          duracionS: redondea(resuelto.totalS),
          escenas: resuelto.escenas.map((e) => ({ escenaId: e.escenaId, inicioS: redondea(e.inicioS), duracionS: redondea(e.duracionS), fotogramas: e.fotogramas })),
          cortes: resuelto.escenas.slice(1).map((e) => redondea(e.inicioS)),
          cortesAlRitmo: resuelto.ajusteRitmo ? { usado: resuelto.ajusteRitmo.usado, cortes: resuelto.ajusteRitmo.cortes.map((x) => ({ objetivoS: redondea(x.objetivoS), finalS: redondea(x.finalS), alineado: x.alineado, pulsoS: x.pulsoS === null ? null : redondea(x.pulsoS) })) } : null,
          ritmo: ritmo ? { tempoBpm: ritmo.tempoBpm, confianza: ritmo.confianza, pulsos: ritmo.pulsos.length, primerosPulsosS: ritmo.pulsos.slice(0, 12), metodo: ritmo.metodo, avisos: ritmo.avisos } : null,
          color: colorInforme,
          audio: plan.audio ? { inicioS: plan.audio.inicioS, finS: audio?.finS ?? null, volumen: plan.audio.volumen, fundidoEntradaS: plan.audio.fundidoEntradaS, fundidoSalidaS: plan.audio.fundidoSalidaS } : null,
          narracion: plan.narracion ? { origen: "archivo subido", tts: false } : null,
          subtitulos: plan.subtitulos?.length ?? 0,
          parallax: plan.movimiento === "parallax" ? { capaPrimerPlano: false, modo: "zoom-diferencial" } : null,
          tts: "no disponible",
          avisos, tiemposMs: tiempos,
        };
        await writeFile(join(ctx.dir, "informe-montaje.json"), JSON.stringify(informe, null, 2), "utf8");
        ctx.progreso(1, `Terminado (motor: ${etiquetaMotor})`);
        return [
          { nombre: "video.mp4", mime: MIME[".mp4"], bytes },
          { nombre: "informe-montaje.json", mime: MIME[".json"], bytes: (await stat(join(ctx.dir, "informe-montaje.json"))).size },
        ];
      } catch (e) {
        await rm(join(ctx.dir, "video.mp4"), { force: true });
        if (ctx.senal.aborted) throw new Error("cancelado");
        throw e;
      } finally { await rm(work, { recursive: true, force: true }); }
    },
  };
  return { [TIPO_TRABAJO_SECUENCIA_VIDEO]: ejecutor };
}
