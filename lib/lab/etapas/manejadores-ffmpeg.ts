// Manejadores REALES (ffmpeg/ffprobe) de las etapas de GENJUTSU que no necesitan GPU: 1 análisis de escena, 6 audio y 16 exportación.
// Qué hace: usa lib/lab/video/ffmpeg.ts (probeVideo, localPath) y lib/lab/largos/escenas.ts (detectSceneCuts) con el binario real, con
// la señal de cancelación del trabajo (execFile con signal). Sin ffmpeg/ffprobe en el PATH la etapa queda BLOQUEADA (no se simula).
// No cubre (siguen «bloqueadas» sin motor): 2-5, 7-12, 14, 15 (ComfyUI/GPU/texto) ni 13 «unión» (continuidad/union.ts, sin conectar).
// Sin verificar: Windows; vídeos largos (solo clips sintéticos en pruebas).
import { stat } from "node:fs/promises";
import { detectSceneCuts } from "../largos/escenas.ts";
import { localPath, probeVideo, type Exec, type ProbeInfo } from "../video/ffmpeg.ts";
import { execFfmpegReal } from "../motores/adaptadores/ffmpeg.ts";
import { EtapaBloqueada, type ContextoEtapa, type Manejador } from "./ejecutar.ts";

export type OpcionesFfmpegEtapas = {
  /** Ruta del vídeo de origen (ya validada por quien llama: carpeta de subidas del usuario). */
  video: string;
  ffmpeg?: string;
  ffprobe?: string;
  /** Ejecutor con señal (por defecto el real). */
  exec?: (cmd: string, args: string[], senal: AbortSignal) => ReturnType<typeof execFfmpegReal>;
};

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
      return { archivos: [{ nombre: "final.mp4" }, { nombre: "informe.json", datos: json({ ...datosSonda(p), bytes: tam, conAudioDeEtapa: Boolean(audio), origen: video.path }) }] };
    },
  };
}
