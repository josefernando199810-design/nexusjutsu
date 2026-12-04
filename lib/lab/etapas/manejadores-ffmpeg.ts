// Manejadores REALES (ffmpeg/ffprobe) de las etapas de GENJUTSU que no necesitan GPU: 1 análisis de escena, 6 audio, 13 unión y 16 exportación.
// Qué hace: usa lib/lab/video/ffmpeg.ts (probeVideo, localPath) y lib/lab/largos/escenas.ts (detectSceneCuts) con el binario real, con
// la señal de cancelación del trabajo (execFile con signal). Sin ffmpeg/ffprobe en el PATH la etapa queda BLOQUEADA (no se simula).
// 13 «unión» (continuidad/union-completa.ts): une los fragmentos de la etapa 10 (`fragmentos/fragmentos.json` cuando la etapa previa es «continuidad»: fps, y por fragmento archivo,
// usefulFrames, overlapFrames, continuesScene, transicion) con color, audio, fps, resolución y transiciones; si no hay `fragmentos.json`
// normaliza el único vídeo de su dependencia (p. ej. el de sincronía labial, que sustituye a los fragmentos). Deja `union.mp4` y `union.json` (todo lo medido). La 16 exporta a partir de la 13 (su dependencia
// de vídeo es la etapa previa del plan) y no vuelve a tocar fps ni resolución.
// No cubre: las demás etapas. 2-5, 8, 9, 12, 14 y 15 están en manejadores-comfy.ts (ComfyUI + ffmpeg), la 7 en manejadores-instrucciones.ts, y la 10 «fragmentos» (motor inyectado:
// motores/adaptadores/fragmento-comfy.ts) y la 11 «continuidad» (ffmpeg) en manejadores-fragmentos.ts, que escribe el fragmentos.json que lee la 13.
// Sin verificar: Windows; vídeos largos (solo clips sintéticos en pruebas).
import { readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { detectSceneCuts } from "../largos/escenas.ts";
import { localPath, probeVideo, type Exec, type ProbeInfo } from "../video/ffmpeg.ts";
import { execFfmpegReal } from "../motores/adaptadores/ffmpeg.ts";
import { unirFragmentos, type FragmentoUnion, type OpcionesUnion } from "../continuidad/union-completa.ts";
import type { Transicion } from "../continuidad/union.ts";
import { EtapaBloqueada, type ContextoEtapa, type Manejador } from "./ejecutar.ts";

export type OpcionesFfmpegEtapas = {
  /** Ruta del vídeo de origen (ya validada por quien llama: carpeta de subidas del usuario). */
  video: string;
  ffmpeg?: string;
  ffprobe?: string;
  /** Ejecutor con señal (por defecto el real). */
  exec?: (cmd: string, args: string[], senal: AbortSignal) => ReturnType<typeof execFfmpegReal>;
  /** Opciones de la etapa 13 «unión» (fps del proyecto, método para fps bajos, duración de fundidos…). Sin `fps`, el mayor de los fragmentos. */
  union?: Partial<Pick<OpcionesUnion, "fps" | "ancho" | "alto" | "metodoFpsBajo" | "duracionTransicionSeg" | "audio" | "igualarColor" | "medirCosturas">>;
};

const TRANSICIONES: readonly string[] = ["corte", "fundido", "fundido-negro"];
type ListaFragmentos = { fps?: number; fragmentos: Array<{ id: string; archivo: string; usefulFrames?: number; overlapFrames?: number; continuesScene?: boolean; transicion?: string; duracionTransicionSeg?: number }> };
const entero = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
/** Valida `fragmentos.json` de la etapa 10 (datos no confiables: lista acotada, nombres simples). */
function leerListaFragmentos(texto: string): ListaFragmentos {
  let d: any;
  try { d = JSON.parse(texto); } catch { throw new Error("fragmentos.json no es un JSON válido."); }
  if (!d || !Array.isArray(d.fragmentos) || d.fragmentos.length === 0 || d.fragmentos.length > 200) throw new Error("fragmentos.json no trae una lista de fragmentos válida (1 a 200).");
  return { fps: typeof d.fps === "number" && d.fps > 0 ? d.fps : undefined, fragmentos: d.fragmentos.map((f: any, i: number) => {
    if (!f || typeof f.id !== "string" || typeof f.archivo !== "string") throw new Error(`El fragmento ${i + 1} de fragmentos.json no tiene id y archivo.`);
    if (f.transicion !== undefined && !TRANSICIONES.includes(f.transicion)) throw new Error(`Transición no válida en el fragmento «${f.id}» (corte, fundido o fundido-negro).`);
    return { id: f.id, archivo: f.archivo, usefulFrames: entero(f.usefulFrames), overlapFrames: entero(f.overlapFrames), continuesScene: f.continuesScene === true, transicion: f.transicion, duracionTransicionSeg: typeof f.duracionTransicionSeg === "number" && f.duracionTransicionSeg > 0 ? f.duracionTransicionSeg : undefined };
  }) };
}

const BASE = ["-hide_banner", "-loglevel", "error", "-y"];
const json = (v: unknown) => JSON.stringify(v, null, 1);

export function manejadoresFfmpegGenjutsu(o: OpcionesFfmpegEtapas): Record<string, Manejador> {
  const ffmpeg = o.ffmpeg ?? "ffmpeg", ffprobe = o.ffprobe ?? "ffprobe";
  const real = o.exec ?? execFfmpegReal;
  const execDe = (ctx: ContextoEtapa): Exec => async (cmd, args) => {
    const r = await real(cmd, args, ctx.senal);
    if (r.noEncontrado) throw new EtapaBloqueada(`falta el programa ${cmd} en el PATH.`);
    return { stdout: r.stdout, stderr: r.stderr, code: r.code };
  };
  const ejecutar = async (ctx: ContextoEtapa, args: string[]) => {
    const r = await execDe(ctx)(ffmpeg, args);
    if (ctx.senal.aborted) throw new Error("cancelada");
    if (r.code !== 0) throw new Error(`ffmpeg falló: ${r.stderr.trim().split("\n").slice(-2).join(" ") || "sin detalle"}`);
  };
  const sonda = (ctx: ContextoEtapa, entrada: string): Promise<ProbeInfo> => probeVideo(execDe(ctx), entrada, ffprobe);
  const datosSonda = (p: ProbeInfo) => ({ duracionSeg: p.durationSec, fps: p.fps, fotogramas: p.frames, ancho: p.width, alto: p.height, tieneAudio: p.hasAudio });

  return {
    async analisis_escena(ctx) {
      const umbral = (ctx.etapa.params as { umbralEscena?: number } | undefined)?.umbralEscena;
      const p = await sonda(ctx, o.video);
      const cortes = await detectSceneCuts(execDe(ctx), o.video, umbral, ffmpeg);
      const limites = [0, ...cortes.filter((c) => c > 0 && c < p.durationSec), p.durationSec];
      const escenas = limites.slice(0, -1).map((inicio, i) => ({ indice: i, inicioSeg: inicio, finSeg: limites[i + 1] }));
      return { archivos: [{ nombre: "metadatos.json", datos: json(datosSonda(p)) }, { nombre: "escenas.json", datos: json({ umbral: umbral ?? null, cortesSeg: cortes, escenas }) }] };
    },
    async audio(ctx) {
      const quiere = (ctx.etapa.params as { tieneAudio?: boolean } | undefined)?.tieneAudio === true;
      if (!quiere) return { archivos: [] }; // el plan ya declara «sin audio»: no hay nada que extraer
      const p = await sonda(ctx, o.video);
      if (!p.hasAudio) throw new Error("El plan esperaba audio pero el vídeo no tiene pista de audio.");
      const salida = await ctx.rutaSalida("audio.wav");
      await ejecutar(ctx, [...BASE, "-i", localPath(o.video), "-vn", "-c:a", "pcm_s16le", localPath(salida)]);
      return { archivos: [{ nombre: "audio.wav" }, { nombre: "audio.json", datos: json({ formato: "wav pcm_s16le", duracionSeg: p.durationSec }) }] };
    },
    async union(ctx) {
      const [previa] = ctx.etapa.dependsOn;
      // Con «continuidad» como etapa previa (sin vídeo propio) se une la lista de fragmentos de la etapa 10; si la previa ya es un vídeo
      // completo (p. ej. «sincronia_labial»), ese vídeo sustituye a los fragmentos y solo se normaliza.
      const lista = previa === "continuidad" ? ctx.archivosDe("fragmentos").find((f) => f.path === "fragmentos/fragmentos.json") : undefined;
      if (previa === "continuidad" && !lista) throw new Error("La etapa «fragmentos» no dejó fragmentos.json: no hay nada que unir.");
      const porDefecto = (ctx.etapa.params as { transicion?: string } | undefined)?.transicion;
      let fragmentos: FragmentoUnion[];
      let fpsLista: number | undefined;
      if (lista) {
        const l = leerListaFragmentos(await readFile(await ctx.rutaDe("fragmentos", "fragmentos.json"), "utf8"));
        fpsLista = l.fps;
        fragmentos = [];
        for (const f of l.fragmentos) {
          const tr = (f.transicion ?? (f.continuesScene && TRANSICIONES.includes(porDefecto ?? "") ? porDefecto : undefined)) as Transicion | undefined;
          fragmentos.push({ id: f.id, path: await ctx.rutaDe("fragmentos", f.archivo), usefulFrames: f.usefulFrames, overlapFrames: f.overlapFrames, continuesScene: f.continuesScene, transicion: tr, duracionTransicionSeg: f.duracionTransicionSeg });
        }
      } else {
        const video = ctx.archivosDe(previa).find((f) => f.path.endsWith(".mp4"));
        if (!video) throw new Error(`La etapa «${previa}» no dejó fragmentos (fragmentos.json) ni un vídeo (.mp4) que unir.`);
        fragmentos = [{ id: "unico", path: await ctx.rutaDe(previa, video.path.split("/").pop() as string) }];
      }
      const salida = await ctx.rutaSalida("union.mp4");
      const r = await unirFragmentos({ ...(o.union ?? {}), ...(o.union?.fps === undefined && fpsLista ? { fps: fpsLista } : {}), fragmentos, salida, tmpDir: join(dirname(salida), "tmp-union"), exec: execDe(ctx), ffmpeg, ffprobe });
      return { archivos: [{ nombre: "union.mp4" }, { nombre: "union.json", datos: json(r.informe) }] };
    },
    async exportacion(ctx) {
      // Vídeo = el de la etapa de vídeo previa (primera dependencia); audio = el de la etapa «audio» si produjo audio.wav.
      const [previa] = ctx.etapa.dependsOn;
      const video = ctx.archivosDe(previa).find((f) => f.path.endsWith(".mp4"));
      if (!video) throw new Error(`La etapa «${previa}» no dejó ningún vídeo (.mp4) que exportar.`);
      const rutaVideo = await ctx.rutaDe(previa, video.path.split("/").pop() as string);
      const audio = ctx.etapa.dependsOn.includes("audio") ? ctx.archivosDe("audio").find((f) => f.path.endsWith("audio.wav")) : undefined;
      const salida = await ctx.rutaSalida("final.mp4");
      if (audio) {
        const rutaAudio = await ctx.rutaDe("audio", "audio.wav");
        await ejecutar(ctx, [...BASE, "-i", localPath(rutaVideo), "-i", localPath(rutaAudio), "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-shortest", localPath(salida)]);
      } else {
        await ejecutar(ctx, [...BASE, "-i", localPath(rutaVideo), "-c", "copy", localPath(salida)]);
      }
      const p = await sonda(ctx, salida);
      const tam = (await stat(salida)).size;
      return { archivos: [{ nombre: "final.mp4" }, { nombre: "informe.json", datos: json({ ...datosSonda(p), bytes: tam, conAudioDeEtapa: Boolean(audio), origen: video.path, etapaVideo: previa }) }] };
    },
  };
}
