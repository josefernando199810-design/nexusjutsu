// Núcleo común de los manejadores de ComfyUI de GENJUTSU (etapas 2, 3, 4, 12, 14, 15 y el motor de fragmentos de la 10).
// Qué hace: convierte una plantilla versionada (lib/lab/genjutsu/workflows) en un grafo API, lo valida contra el /object_info REAL del
// ComfyUI conectado (nodo ausente -> «falta el nodo X del paquete Y»; modelo ausente -> «falta el modelo …»), sube los archivos de
// entrada, lo ejecuta con el MISMO cliente de ejecutores/comfy.ts a través de los adaptadores de motores/adaptadores/comfyui.ts
// (`crearEjecutorComfyui`, y `crearEjecutorMotorComfy` para RIFE/SeedVR2, que así dejan de estar sueltos) y devuelve las rutas de las
// salidas y los datos `ui` (p. ej. `openpose_json`). Sin ComfyUI -> EtapaBloqueada «No hay motor disponible…»; nada se simula.
// También ofrece ffmpeg/ffprobe con la señal de cancelación (como manejadores-ffmpeg.ts) y utilidades de vídeo crudo.
// Depende de: ../genjutsu/workflows, ../motores/adaptadores/comfyui.ts, ../app/ejecutores/comfy.ts (tipos), ./ejecutar.ts.
// Sin verificar: ejecución real en ComfyUI (GPU, pendiente de Codex en Windows).
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ClienteComfy, EntradaComfy, InformeEstrategia } from "../app/ejecutores/comfy.ts";
import { clasesDe, cargarPlantilla, comprobarEnlaces, leerManifiesto, opcionesDeCombo, renderizarPlantilla, validarContraObjectInfo, type Valores } from "../genjutsu/workflows/index.ts";
import { crearEjecutorComfyui, crearEjecutorMotorComfy, type OpcionesComfyui } from "../motores/adaptadores/comfyui.ts";
import { esErrorBloqueado } from "../motores/canalizacion.ts";
import type { PasoPlanificado } from "../motores/canalizacion.ts";
import { execFfmpegReal } from "../motores/adaptadores/ffmpeg.ts";
import type { MemoryStrategy } from "../recursos/perfiles.ts";
import { localPath, probeVideo, type Exec, type ProbeInfo } from "../video/ffmpeg.ts";
import { EtapaBloqueada, type ContextoEtapa } from "./ejecutar.ts";

/** Una asignación personaje de origen -> destino con lo que hace falta para controlar su movimiento. */
export type AsignacionComfy = {
  origenId: string; destinoId: string;
  anatomia: "humanoide" | "cuadrupedo" | "ave" | "serpentiforme" | "otro";
  mapeo?: import("../genjutsu/anatomia/transferencia.ts").MapeoExplicito;
  /** Ids de las referencias (tal como las pidió la persona). */
  referencias: string[];
  /** Rutas locales (carpeta de subidas del usuario, ya validadas) de esas referencias. */
  rutasReferencia: string[];
};

export type DepsComfy = {
  /** Vídeo de origen (tramo ya validado por quien llama). */
  video: string;
  cliente: ClienteComfy;
  /** GET /object_info completo del ComfyUI conectado; lanza si no responde. */
  objectInfo: (senal?: AbortSignal) => Promise<Record<string, unknown>>;
  /** POST /free tras cada etapa pesada. */
  liberar?: () => Promise<unknown>;
  herramienta: "video_con_referencia" | "intercambio_movimiento";
  asignaciones: AsignacionComfy[];
  /** Topología de la pose del ORIGEN (por defecto dwpose133). */
  topologiaOrigen?: "coco17" | "dwpose133" | "ap10k17";
  /** Puntos iniciales (normalizados 0..1, fotograma 0) por personaje de origen para SAM2. Sin ellos: solo vale un único personaje (centro del encuadre). */
  semillas?: Record<string, Array<{ x: number; y: number }>>;
  /** Nombres de modelo forzados por marcador (p. ej. { modelo_unet: "wan2.1_vace_14B_fp16.safetensors" }); si no, se elige entre los instalados. */
  modelos?: Record<string, string>;
  /** Área máxima de generación (píxeles). Por defecto 1280×720. */
  maxPixelesGeneracion?: number;
  ffmpeg?: string; ffprobe?: string;
  exec?: (cmd: string, args: string[], senal: AbortSignal) => ReturnType<typeof execFfmpegReal>;
  /** Opciones de los manejadores de ffmpeg (para reutilizar la unión de la etapa 13 dentro de la 12). */
  ffmpegEtapas?: Omit<import("./manejadores-ffmpeg.ts").OpcionesFfmpegEtapas, "video">;
  estrategia?: () => { estrategia: MemoryStrategy; intento?: number } | undefined;
  informeEstrategia?: (pasoId: string, informe: InformeEstrategia) => void;
};

/** Modelos habituales por marcador (nombres típicos «a confirmar en el PC»; el primero instalado gana). */
export const MODELOS_TIPICOS: Readonly<Record<string, { clase: string; entrada: string; nombres: readonly string[] }>> = {
  modelo_sam2: { clase: "DownloadAndLoadSAM2Model", entrada: "model", nombres: ["sam2.1_hiera_base_plus.safetensors", "sam2.1_hiera_small.safetensors", "sam2.1_hiera_large.safetensors", "sam2_hiera_base_plus.safetensors"] },
  modelo_profundidad: { clase: "DepthAnythingV2Preprocessor", entrada: "ckpt_name", nombres: ["depth_anything_v2_vitl.pth", "depth_anything_v2_vitb.pth", "depth_anything_v2_vits.pth"] },
  modelo_unet: { clase: "UNETLoader", entrada: "unet_name", nombres: ["wan2.1_vace_14B_fp16.safetensors", "wan2.1_vace_1.3B_fp16.safetensors"] },
  modelo_clip: { clase: "CLIPLoader", entrada: "clip_name", nombres: ["umt5_xxl_fp8_e4m3fn_scaled.safetensors"] },
  modelo_vae: { clase: "VAELoader", entrada: "vae_name", nombres: ["wan_2.1_vae.safetensors"] },
  modelo_rife: { clase: "RIFE VFI", entrada: "ckpt_name", nombres: ["rife49.pth", "rife47.pth", "rife417.pth"] },
  modelo_dit: { clase: "SeedVR2LoadDiTModel", entrada: "model", nombres: ["seedvr2_ema_3b_fp8_e4m3fn.safetensors", "seedvr2_ema_3b-Q8_0.gguf", "seedvr2_ema_7b_fp8_e4m3fn.safetensors"] },
  modelo_vae_seedvr: { clase: "SeedVR2LoadVAEModel", entrada: "model", nombres: ["ema_vae_fp16.safetensors"] },
};

const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Elige el modelo de un marcador: el forzado, el primero típico que está instalado, o el típico (que la validación rechazará con «falta el modelo»). */
export function elegirModelo(marcador: string, info: Record<string, unknown>, forzados: Record<string, string> = {}): string {
  if (forzados[marcador]) return forzados[marcador];
  const t = MODELOS_TIPICOS[marcador];
  if (!t) throw new Error(`No sé qué modelo usar para el marcador «${marcador}».`);
  const esq = info[t.clase];
  const input = esObj(esq) && esObj(esq.input) ? esq.input : {};
  const spec = (esObj(input.required) && t.entrada in input.required ? input.required[t.entrada] : esObj(input.optional) ? input.optional[t.entrada] : undefined);
  const lista = opcionesDeCombo(spec);
  if (lista) {
    const hallado = t.nombres.find((n) => lista.includes(n));
    if (hallado) return hallado;
  }
  return t.nombres[0];
}

export type EspecificacionGrafo = {
  /** Id de plantilla (manifiesto.json). */
  plantilla: string;
  /** Id del paso para los adaptadores (nombre de la etapa/fragmento). */
  paso: string;
  valores: Valores;
  entradas: EntradaComfy[];
  /** RIFE / SeedVR2: usan el adaptador de motor que exige sus nodos. */
  motor?: "rife" | "seedvr2";
  /** Archivos de salida que se esperan (por defecto 1). */
  salidas?: number;
  tiempoMaxMs?: number;
};
export type ResultadoGrafo = { rutas: string[]; dirTmp: string; ui: Record<string, Record<string, unknown>>; avisos: string[]; clases: string[] };

export function nombreSubida(ext: string): string { return `gj-${randomBytes(6).toString("hex")}.${ext.replace(/[^a-z0-9]/gi, "")}`; }

/** Lo mínimo que necesita el núcleo (el motor de fragmentos de la etapa 10 no tiene personajes ni vídeo de origen). */
export type DepsNucleo = Pick<DepsComfy, "cliente" | "objectInfo" | "liberar" | "modelos" | "ffmpeg" | "ffprobe" | "exec" | "estrategia" | "informeEstrategia">;
/** Lo mínimo del contexto de una etapa: lo cumple un ContextoEtapa y también el contexto improvisado del motor de fragmentos. */
export type CtxMin = Pick<ContextoEtapa, "senal" | "progreso" | "rutaSalida">;
export type Preparado = { grafo: ReturnType<typeof validarContraObjectInfo>["grafo"]; avisos: string[]; clases: string[]; esquemas: Record<string, unknown>; titulo: string; version: string; id: string };

export type NucleoComfy = ReturnType<typeof crearNucleoComfy>;
export function crearNucleoComfy(deps: DepsNucleo) {
  const ffmpeg = deps.ffmpeg ?? "ffmpeg", ffprobe = deps.ffprobe ?? "ffprobe";
  const real = deps.exec ?? execFfmpegReal;
  let cacheInfo: Record<string, unknown> | null = null;

  const execDe = (ctx: Pick<ContextoEtapa, "senal">): Exec => async (cmd, args) => {
    const r = await real(cmd, args, ctx.senal);
    if (r.noEncontrado) throw new EtapaBloqueada(`falta el programa ${cmd} en el PATH.`);
    return { stdout: r.stdout, stderr: r.stderr, code: r.code };
  };
  async function ejecutarFfmpeg(ctx: Pick<ContextoEtapa, "senal">, args: string[]): Promise<void> {
    const r = await execDe(ctx)(ffmpeg, ["-hide_banner", "-loglevel", "error", "-y", ...args]);
    if (ctx.senal.aborted) throw new Error("cancelada");
    if (r.code !== 0) throw new Error(`ffmpeg falló: ${r.stderr.trim().split("\n").slice(-2).join(" ") || "sin detalle"}`);
  }
  const sonda = (ctx: Pick<ContextoEtapa, "senal">, ruta: string): Promise<ProbeInfo> => probeVideo(execDe(ctx), ruta, ffprobe);

  /** /object_info del ComfyUI conectado (una vez por ejecución). Sin respuesta: la etapa queda bloqueada, nada se simula. */
  async function info(ctx: Pick<ContextoEtapa, "senal">): Promise<Record<string, unknown>> {
    if (cacheInfo) return cacheInfo;
    try { cacheInfo = await deps.objectInfo(ctx.senal); }
    catch (e) {
      if (ctx.senal.aborted) throw new Error("cancelada");
      throw new EtapaBloqueada(`No hay motor disponible: ComfyUI no responde (${e instanceof Error ? e.message.slice(0, 120) : "error"}); no se simula.`);
    }
    return cacheInfo;
  }

  /** Renderiza la plantilla, la valida contra el /object_info real y devuelve el grafo listo (o bloquea con el motivo). */
  async function preparar(ctx: Pick<ContextoEtapa, "senal">, e: Pick<EspecificacionGrafo, "plantilla" | "valores">): Promise<Preparado> {
    const esquemas = await info(ctx);
    const wf = leerManifiesto().workflows.find((w) => w.id === e.plantilla);
    if (!wf) throw new Error(`No existe la plantilla «${e.plantilla}».`);
    const valores: Valores = { ...e.valores };
    for (const m of wf.marcadores) if (m.startsWith("modelo_") && !(m in valores)) valores[m] = elegirModelo(m, esquemas, deps.modelos);
    const grafo = renderizarPlantilla(cargarPlantilla(e.plantilla), valores);
    const v = validarContraObjectInfo(grafo, esquemas);
    if (v.bloqueos.length > 0) throw new EtapaBloqueada(`${wf.titulo}: ${v.bloqueos.join("; ")}.`.slice(0, 1200));
    const enlaces = comprobarEnlaces(v.grafo, esquemas);
    if (enlaces.length > 0) throw new EtapaBloqueada(`${wf.titulo}: la versión instalada de ComfyUI no coincide con la plantilla (${enlaces.join(" ")}).`.slice(0, 1200));
    return { grafo: v.grafo, avisos: v.avisos, clases: clasesDe(v.grafo), esquemas, titulo: wf.titulo, version: wf.version, id: wf.id };
  }

  async function correr(ctx: CtxMin, e: EspecificacionGrafo): Promise<ResultadoGrafo> {
    const pr = await preparar(ctx, e);
    const wf = { titulo: pr.titulo, id: pr.id, version: pr.version };
    const esquemas = pr.esquemas;
    const v = { grafo: pr.grafo, avisos: pr.avisos };
    const dirTmp = join(dirname(await ctx.rutaSalida(`tmp-comfy-${e.paso}.txt`)), `tmp-comfy-${e.paso}`);
    await mkdir(dirTmp, { recursive: true });
    let ui: Record<string, Record<string, unknown>> = {};
    const opciones: OpcionesComfyui = {
      cliente: deps.cliente, dir: dirTmp,
      plantillas: { [e.paso]: () => ({ grafo: v.grafo, entradas: e.entradas, nodosRequeridos: clasesDe(v.grafo), ...(e.tiempoMaxMs ? { tiempoMaxMs: e.tiempoMaxMs } : {}) }) },
      nodosInstalados: async () => new Set(Object.keys(esquemas)),
      liberar: deps.liberar, estrategia: deps.estrategia, informeEstrategia: deps.informeEstrategia,
      progreso: (_id, f, texto) => ctx.progreso(`${wf.titulo}${texto ? `: ${texto}` : ""}${f === null ? "" : ` (${Math.round(f * 100)} %)`}`),
      datosUi: (_id, nodos) => { ui = nodos; },
      motorId: e.motor ?? "comfyui",
    };
    const ejecutor = e.motor ? crearEjecutorMotorComfy(e.motor, opciones) : crearEjecutorComfyui(opciones);
    const nSalidas = e.salidas ?? 1;
    const nombres = Array.from({ length: nSalidas }, (_, i) => `salida${i + 1}`);
    const paso: PasoPlanificado = { paso: { id: e.paso, operacion: "video-a-video", entradas: [], salidas: nombres }, estado: "listo", motorId: opciones.motorId, entradas: [], salidas: nombres, motivo: `${wf.titulo} (plantilla ${wf.id} v${wf.version}).` };
    try {
      await ejecutor.cargar();
      const r = await ejecutor.ejecutar(paso, ctx.senal, {});
      return { rutas: nombres.map((n) => r[n]), dirTmp, ui, avisos: v.avisos, clases: clasesDe(v.grafo) };
    } catch (err) {
      if (esErrorBloqueado(err)) throw new EtapaBloqueada(err.message);
      throw err;
    } finally {
      await ejecutor.descargar().catch(() => undefined);
    }
  }

  async function borrar(...rutas: string[]): Promise<void> { for (const r of rutas) await rm(r, { force: true, recursive: true }).catch(() => undefined); }

  /** Fotogramas grises (rawvideo gray) de un vídeo a un tamaño dado, leídos de un archivo temporal que se borra. */
  async function leerGris(ctx: Pick<ContextoEtapa, "senal">, ruta: string, ancho: number, alto: number, temporal: string): Promise<Uint8Array> {
    await ejecutarFfmpeg(ctx, ["-i", localPath(ruta), "-vf", `scale=${ancho}:${alto}:flags=area,format=gray`, "-f", "rawvideo", "-pix_fmt", "gray", localPath(temporal)]);
    try { return new Uint8Array(await readFile(temporal)); } finally { await borrar(temporal); }
  }

  return { ffmpeg, ffprobe, execDe, ejecutarFfmpeg, sonda, info, preparar, correr, borrar, leerGris };
}

/** Tamaño de generación: el del origen redondeado a múltiplo de 16 (exigencia de Wan), reducido si pasa del área máxima. */
export function tamanoGeneracion(ancho: number, alto: number, maxPixeles = 1280 * 720): { ancho: number; alto: number; reducido: boolean } {
  let f = 1;
  if (ancho * alto > maxPixeles) f = Math.sqrt(maxPixeles / (ancho * alto));
  const m16 = (v: number) => Math.max(16, Math.floor((v * f) / 16) * 16);
  return { ancho: m16(ancho), alto: m16(alto), reducido: f < 1 };
}
