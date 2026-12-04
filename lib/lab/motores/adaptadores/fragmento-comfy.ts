// Motor de la etapa 10 «fragmentos» de GENJUTSU con ComfyUI: plantilla `fragmento` (Wan 2.1 VACE con nodos del núcleo) + ffmpeg real.
// Qué hace: para cada fragmento que pide la etapa 10 (SolicitudFragmento -> artefactos de fragmentos.ts) prepara con ffmpeg el vídeo de
// control (tramo de `movimiento.mp4` de la etapa 9, a tamaño de generación y con EXACTAMENTE los fotogramas pedidos; si el fragmento
// continúa la escena, sus primeros fotogramas son los últimos del anterior) y la máscara de generación (0 = conservar lo que hay, 1 =
// generar; los fotogramas de continuidad quedan en 0), renderiza `fragmento_vace` (workflows/), lo valida contra el /object_info real
// (nodo o modelo ausente -> bloqueada «falta el nodo X del paquete Y») y lo ejecuta con `crearEjecutorComfyui` a través de
// `motorFragmentosDesdeEjecutor` (el contrato que ya usa la etapa 10). Si el vídeo devuelto difiere en tamaño del pedido (Wan exige
// múltiplos de 16) se reescala con ffmpeg para cumplir el contrato; la etapa 10 comprueba además fotogramas y fps.
// Sin ComfyUI: ErrorBloqueado («No hay motor disponible…»). Nada se simula.
// Depende de: ./comfyui.ts, ./fragmentos.ts, ../../etapas/comfy-ejecucion.ts. Sin verificar: ejecución real (GPU, Windows: Codex), calidad de VACE.
import { access, mkdtemp, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { crearNucleoComfy, nombreSubida, type DepsNucleo } from "../../etapas/comfy-ejecucion.ts";
import type { MotorFragmentos, SolicitudFragmento } from "../../etapas/fragmentos-contrato.ts";
import { localPath } from "../../video/ffmpeg.ts";
import { crearEjecutorComfyui } from "./comfyui.ts";
import { ARTEFACTO_FRAGMENTO, motorFragmentosDesdeEjecutor } from "./fragmentos.ts";

export const NEGATIVO_WAN = "blurry, low quality, worst quality, static, deformed, extra limbs, distorted face, inconsistent identity, flickering, jpeg artifacts, subtitles, watermark";
const PASOS = 30, CFG = 6, SHIFT = 8;
const CRF = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "10", "-pix_fmt", "yuv420p"];

export type OpcionesMotorFragmentoComfy = DepsNucleo & {
  /** Carpeta del trabajo (los temporales van en una subcarpeta que se borra al terminar cada fragmento). */
  dir: string;
};

type Parametros = { frames: number; fps: number; ancho: number; alto: number; semilla: number | null; prompt: string; continuaEscena: boolean; inicioMovimiento: number; fotogramasMovimiento: number };
function leerParametros(texto: string): Parametros {
  const d = JSON.parse(texto) as Record<string, unknown>;
  const num = (k: string, min: number) => { const v = d[k]; if (typeof v !== "number" || !Number.isFinite(v) || v < min) throw new Error(`Parámetro «${k}» no válido en la solicitud del fragmento.`); return v; };
  return { frames: num("frames", 1), fps: num("fps", 0.001), ancho: num("ancho", 16), alto: num("alto", 16), semilla: typeof d.semilla === "number" ? d.semilla : null, prompt: typeof d.prompt === "string" ? d.prompt : "", continuaEscena: d.continuaEscena === true, inicioMovimiento: num("inicioMovimiento", 0), fotogramasMovimiento: num("fotogramasMovimiento", 1) };
}
const listaRutas = (texto: string | undefined): string[] => { if (!texto) return []; const l = JSON.parse(texto) as unknown; return Array.isArray(l) ? l.filter((x): x is string => typeof x === "string") : []; };

export function crearMotorFragmentosComfy(o: OpcionesMotorFragmentoComfy): MotorFragmentos {
  const n = crearNucleoComfy(o);
  let senalActual: AbortSignal = new AbortController().signal;
  let tmpActual: string | null = null;

  const ejecutor = crearEjecutorComfyui({
    cliente: o.cliente, dir: join(o.dir, "tmp-comfy-fragmento"), motorId: "comfyui", liberar: o.liberar, estrategia: o.estrategia, informeEstrategia: o.informeEstrategia,
    disponible: async () => { try { await n.info({ senal: senalActual }); return null; } catch (e) { return e instanceof Error ? e.message : "ComfyUI no responde"; } },
    nodosInstalados: async () => new Set(Object.keys(await n.info({ senal: senalActual }))),
    plantillas: {
      fragmento: async (_paso, art) => {
        const p = leerParametros(art.parametros);
        const refsCont = listaRutas(art.referencias_continuidad), refsEst = listaRutas(art.referencias_estaticas);
        if (refsEst.length === 0) throw new Error("El fragmento no trae la imagen de referencia del destino (etapa «preparacion»).");
        tmpActual = await mkdtemp(join(o.dir, "tmp-frag-"));
        const ctx = { senal: senalActual, progreso: () => undefined, rutaSalida: async (nombre: string) => join(tmpActual as string, nombre) };
        const movimiento = art.movimiento;
        const mascara = join(dirname(movimiento), "mascara_control.mp4");
        const hayMascara = await access(mascara).then(() => true, () => false);
        // Fotogramas de continuidad: los últimos del fragmento anterior ocupan el principio del control y se conservan (máscara 0).
        const k = p.continuaEscena ? Math.min(refsCont.length, 4, p.frames - 1) : 0;
        const resto = p.frames - k;
        const ini = p.inicioMovimiento + k;
        const falta = Math.max(0, resto - Math.max(0, p.fotogramasMovimiento - k));
        const recorte = (src: string) => `[${src}:v]trim=start_frame=${ini}:end_frame=${ini + Math.max(1, resto - falta)},setpts=PTS-STARTPTS,fps=${p.fps},scale=${p.ancho}:${p.alto}:flags=lanczos,setsar=1,format=yuv420p${falta > 0 ? `,tpad=stop=${falta}:stop_mode=clone` : ""}`;
        const control = join(tmpActual, "control.mp4"), mask = join(tmpActual, "mascara.mp4");
        // Control = [refs de continuidad] + tramo de movimiento.
        const entradasC: string[] = ["-i", localPath(movimiento)];
        const partesC: string[] = [`${recorte("0")}[seg]`];
        refsCont.slice(refsCont.length - k).forEach((r, i) => { entradasC.push("-i", localPath(r)); partesC.push(`[${i + 1}:v]fps=${p.fps},scale=${p.ancho}:${p.alto}:flags=lanczos,setsar=1,format=yuv420p,trim=end_frame=1[r${i}]`); });
        partesC.push(k > 0 ? `${Array.from({ length: k }, (_, i) => `[r${i}]`).join("")}[seg]concat=n=${k + 1}:v=1:a=0[o]` : "[seg]null[o]");
        await n.ejecutarFfmpeg(ctx, [...entradasC, "-filter_complex", partesC.join(";"), "-map", "[o]", "-frames:v", String(p.frames), ...CRF, localPath(control)]);
        // Máscara: negro (conservar) en los de continuidad; la de la etapa 9 (o todo blanco, si no hay) en el resto.
        const entradasM: string[] = hayMascara ? ["-i", localPath(mascara)] : [];
        const segM = hayMascara ? `${recorte("0").replace(",format=yuv420p", ",format=gray")}[ms]` : `color=c=white:s=${p.ancho}x${p.alto}:r=${p.fps},format=gray,trim=end_frame=${resto},setpts=PTS-STARTPTS[ms]`;
        const partesM = [segM, ...(k > 0 ? [`color=c=black:s=${p.ancho}x${p.alto}:r=${p.fps},format=gray,trim=end_frame=${k},setpts=PTS-STARTPTS[mk]`, `[mk][ms]concat=n=2:v=1:a=0[mo]`] : [`[ms]null[mo]`]), "[mo]format=yuv420p[o]"];
        await n.ejecutarFfmpeg(ctx, [...entradasM, "-filter_complex", partesM.join(";"), "-map", "[o]", "-frames:v", String(p.frames), ...CRF, localPath(mask)]);

        const nc = nombreSubida("mp4"), nm = nombreSubida("mp4"), nr = nombreSubida("png");
        const pr = await n.preparar(ctx, { plantilla: "fragmento_vace", valores: {
          control: nc, mascara_control: nm, ref1: nr, ancho: p.ancho, alto: p.alto, frames: p.frames, fps: p.fps, semilla: p.semilla ?? 1247,
          prompt: p.prompt.trim() || "high quality video, consistent identity and natural motion", negativo: NEGATIVO_WAN, pasos: PASOS, cfg: CFG, shift: SHIFT, prefijo: "nx-vace",
        } });
        return { grafo: pr.grafo, nodosRequeridos: pr.clases, tiempoMaxMs: 3 * 60 * 60 * 1000, entradas: [{ nombre: nc, ruta: control }, { nombre: nm, ruta: mask }, { nombre: nr, ruta: refsEst[0] }] };
      },
    },
  });

  const interno = motorFragmentosDesdeEjecutor(ejecutor, { motorId: "comfyui", operacion: "video-a-video" });
  const motor: MotorFragmentos = async (s: SolicitudFragmento, senal) => {
    senalActual = senal;
    try {
      await interno(s, senal);
      // Wan trabaja en múltiplos de 16: si el vídeo no mide lo pedido se reescala (el contrato de la etapa 10 lo exige exacto).
      const medida = await n.sonda({ senal }, s.salida);
      if (medida.width !== s.ancho || medida.height !== s.alto) {
        const tmp = `${s.salida}.escala.mp4`;
        await n.ejecutarFfmpeg({ senal }, ["-i", localPath(s.salida), "-vf", `scale=${s.ancho}:${s.alto}:flags=lanczos,setsar=1`, "-an", ...CRF, localPath(tmp)]);
        await rename(tmp, s.salida);
      }
    } finally {
      if (tmpActual) { await rm(tmpActual, { recursive: true, force: true }).catch(() => undefined); tmpActual = null; }
      await rm(join(o.dir, "tmp-comfy-fragmento"), { recursive: true, force: true }).catch(() => undefined);
    }
  };
  motor.liberar = interno.liberar;
  return motor;
}
export { ARTEFACTO_FRAGMENTO };
