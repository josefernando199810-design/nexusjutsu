// Etapas de GENJUTSU con ComfyUI (Bloque G): las 16 etapas de punta a punta contra un ComfyUI FALSO con ffmpeg REAL.
// REAL: ffmpeg/ffprobe (vídeos de salida, máscaras, composición del control), disco, el cliente HTTP de ComfyUI (clienteComfy), la cola y
//       la aplicación (ejecutores/video.ts), los adaptadores de motores y el validador de grafos.
// SIMULADO: ComfyUI es un servidor HTTP en 127.0.0.1 que (1) publica el /object_info de lib/lab/genjutsu/workflows/nodos.ts (esquemas
//       leídos del código oficial), (2) RECHAZA cualquier grafo con un nodo/entrada/enlace/valor que ese esquema no admita y (3) devuelve
//       archivos hechos con ffmpeg (no es la salida de SAM 2, DWPose, Wan VACE, RIFE… reales: no hay GPU ni modelos aquí).
// Pendiente de GPU/Windows (Codex): ver docs/lab/genjutsu/ETAPAS_IMPLEMENTACION.md y test/lab/pc/genjutsu-real.test.ts.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createHash } from "node:crypto";
import type { Socket } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { esperarCondicion } from "./ayudantes/esperar.ts";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { ejecutoresVideo } from "../../lib/lab/app/ejecutores/video.ts";
import { ejecutarEtapasGenjutsu, type ComfyEtapas } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import { clienteComfy, liberarComfy, objectInfo } from "../../lib/lab/app/ejecutores/comfy.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { Plantilla } from "../../lib/lab/app/ejecutores/plantillas.ts";
import { crearMotorFragmentosComfy } from "../../lib/lab/motores/adaptadores/fragmento-comfy.ts";
import { NODOS, NODO_POR_CLASE, esquemasObjectInfo } from "../../lib/lab/genjutsu/workflows/nodos.ts";
import { cargarPlantilla, comprobarEnlaces, idsDePlantillas, leerManifiesto, opcionesDeCombo, renderizarPlantilla, validarContraObjectInfo, type GrafoApi } from "../../lib/lab/genjutsu/workflows/index.ts";
import { manejadorInstrucciones } from "../../lib/lab/etapas/manejadores-instrucciones.ts";
import type { ContextoEtapa } from "../../lib/lab/etapas/ejecutar.ts";
import { ETAPAS } from "../../lib/lab/genjutsu/etapas.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const MODELOS = {
  UNETLoader: { unet_name: ["wan2.1_vace_14B_fp16.safetensors"] },
  CLIPLoader: { clip_name: ["umt5_xxl_fp8_e4m3fn_scaled.safetensors"] },
  VAELoader: { vae_name: ["wan_2.1_vae.safetensors"] },
};
const ffmpeg = (...a: string[]) => { const r = spawnSync("ffmpeg", ["-v", "error", "-y", ...a]); if (r.status !== 0) throw new Error(`ffmpeg: ${r.stderr}`); };
const sonda = (ruta: string) => {
  const r = JSON.parse(spawnSync("ffprobe", ["-v", "error", "-count_frames", "-select_streams", "v:0", "-show_entries", "stream=width,height,nb_read_frames,avg_frame_rate", "-of", "json", ruta]).stdout.toString()).streams[0];
  const [a, b] = String(r.avg_frame_rate).split("/").map(Number);
  return { ancho: Number(r.width), alto: Number(r.height), frames: Number(r.nb_read_frames), fps: a / (b || 1) };
};
/** Valor gris (0–255) del píxel central de un recorte 4×4 del primer fotograma. */
const gris = (ruta: string, x: number, y: number) => spawnSync("ffmpeg", ["-v", "error", "-i", ruta, "-vf", `crop=4:4:${x}:${y},scale=1:1,format=gray`, "-frames:v", "1", "-f", "rawvideo", "-"]).stdout[0];
/** PSNR medio entre dos vídeos en un recorte (alto = casi idénticos). */
const psnrRecorte = (a: string, b: string, w: number, h: number, x: number, y: number) => {
  const r = spawnSync("ffmpeg", ["-i", a, "-i", b, "-filter_complex", `[0:v]crop=${w}:${h}:${x}:${y}[a];[1:v]crop=${w}:${h}:${x}:${y}[b];[a][b]psnr`, "-f", "null", "-"]).stderr.toString();
  const m = /average:(inf|[\d.]+)/.exec(r); return m ? (m[1] === "inf" ? 99 : Number(m[1])) : NaN;
};
const tieneAudio = (ruta: string) => spawnSync("ffprobe", ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_type", "-of", "csv=p=0", ruta]).stdout.toString().includes("audio");

// ------------------------------------------------------------------------------------------------ ComfyUI falso
type Prompt = { id: string; grafo: GrafoApi; clases: string[] };
type OpcionesFalso = { sin?: string[]; combos?: Record<string, Record<string, string[]>>; alRecibir?: (clases: string[], n: number) => void | Promise<void>; sinOpenposeJson?: boolean };
/** Persona de pie dentro del recuadro de la máscara falsa (x 0,3–0,7 · y 0,2–0,9), 18 puntos OpenPose-COCO normalizados. */
const PERSONA18 = [[0.5, 0.25], [0.5, 0.33], [0.42, 0.34], [0.38, 0.45], [0.36, 0.56], [0.58, 0.34], [0.62, 0.45], [0.64, 0.56], [0.45, 0.58], [0.45, 0.72], [0.45, 0.86], [0.55, 0.58], [0.55, 0.72], [0.55, 0.86], [0.47, 0.23], [0.53, 0.23], [0.44, 0.24], [0.56, 0.24]];

async function comfyFalso(o: OpcionesFalso = {}) {
  const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-"));
  const esquemas = esquemasObjectInfo({ ...MODELOS, ...(o.combos ?? {}) });
  for (const c of o.sin ?? []) delete esquemas[c];
  const prompts: Prompt[] = [], subidas = new Map<string, string>(), historia = new Map<string, unknown>(), rechazos: string[] = [];
  const socks: Socket[] = [];
  let n = 0;
  const leer = (q: IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; q.on("data", (d) => c.push(d)); q.on("end", () => ok(Buffer.concat(c))); });

  /** Validación ESTRICTA e independiente del código bajo prueba: lo que ComfyUI rechazaría (nodo, entrada, enlace, tipo, lista). */
  function rechazar(grafo: GrafoApi): string | null {
    for (const [id, nodo] of Object.entries(grafo)) {
      const esq = esquemas[nodo.class_type] as { input: { required?: Record<string, unknown>; optional?: Record<string, unknown> }; output: unknown[] } | undefined;
      if (!esq) return `nodo ${id}: class_type «${nodo.class_type}» no existe`;
      const req = esq.input.required ?? {}, opt = esq.input.optional ?? {};
      const archivos = new Set(NODO_POR_CLASE.get(nodo.class_type)?.entradasArchivo ?? []);
      for (const k of Object.keys(req)) if (!(k in nodo.inputs)) return `nodo ${id} (${nodo.class_type}): falta la entrada obligatoria «${k}»`;
      for (const [k, v] of Object.entries(nodo.inputs)) {
        const spec = (k in req ? req[k] : opt[k]) as unknown[] | undefined;
        if (!spec) return `nodo ${id} (${nodo.class_type}): entrada desconocida «${k}»`;
        if (Array.isArray(v) && v.length === 2 && typeof v[0] === "string") {
          const dest = grafo[v[0]];
          if (!dest) return `nodo ${id}: «${k}» apunta al nodo inexistente ${v[0]}`;
          const salidas = (esquemas[dest.class_type] as { output: unknown[] }).output;
          if (typeof v[1] !== "number" || v[1] >= salidas.length) return `nodo ${id}: «${k}» usa una salida que ${dest.class_type} no tiene`;
          continue;
        }
        const lista = opcionesDeCombo(spec);
        if (lista && !archivos.has(k) && !lista.includes(v as never)) return `nodo ${id} (${nodo.class_type}): «${String(v)}» no está en la lista de «${k}»`;
        if (spec[0] === "INT" && !(typeof v === "number" && Number.isInteger(v))) return `nodo ${id} (${nodo.class_type}): «${k}» debe ser un entero (es ${JSON.stringify(v)})`;
        if (spec[0] === "FLOAT" && typeof v !== "number") return `nodo ${id} (${nodo.class_type}): «${k}» debe ser un número`;
        if (spec[0] === "BOOLEAN" && typeof v !== "boolean") return `nodo ${id} (${nodo.class_type}): «${k}» debe ser booleano`;
        if (spec[0] === "STRING" && typeof v !== "string") return `nodo ${id} (${nodo.class_type}): «${k}» debe ser texto`;
        if (typeof v === "string" && /\{\{/.test(v)) return `nodo ${id}: marcador sin resolver en «${k}»`;
      }
    }
    return null;
  }

  async function generar(grafo: GrafoApi, num: number): Promise<{ archivo: string; ui: Record<string, Record<string, unknown>> }> {
    const clases = Object.values(grafo).map((x) => x.class_type);
    const idDe = (c: string) => Object.entries(grafo).find(([, x]) => x.class_type === c)?.[0] as string;
    const nombre = `salida_${num}.mp4`, ruta = join(dir, nombre);
    const combine = grafo[idDe("VHS_VideoCombine")];
    const fps = Number(combine?.inputs.frame_rate ?? 12);
    const entrada = (clase: string, campo: string) => { const v = grafo[idDe(clase)]?.inputs[campo]; return typeof v === "string" ? subidas.get(v.replace(/^nexus-lab\//, "")) : undefined; };
    const origen = entrada("VHS_LoadVideo", "video");
    const m = origen ? sonda(origen) : { ancho: 64, alto: 64, frames: 24, fps };
    const ui: Record<string, Record<string, unknown>> = {};
    /** Imagen de pose falsa: fondo negro y unos trazos blancos dentro del recuadro del personaje (como el dibujo de DWPose/AnimalPose). */
    const esqueleto = (mm: { ancho: number; alto: number; frames: number }) => ffmpeg("-f", "lavfi", "-i", `color=c=black:s=${mm.ancho}x${mm.alto}:r=${fps}`, "-vf", `drawbox=x=${Math.round(mm.ancho * 0.48)}:y=${Math.round(mm.alto * 0.25)}:w=2:h=${Math.round(mm.alto * 0.55)}:color=white:t=fill,drawbox=x=${Math.round(mm.ancho * 0.38)}:y=${Math.round(mm.alto * 0.4)}:w=${Math.round(mm.ancho * 0.25)}:h=2:color=white:t=fill`, "-frames:v", String(mm.frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", ruta);
    const gen = (frames: number, w: number, h: number, vf = "testsrc2") => ffmpeg("-f", "lavfi", "-i", `${vf}=s=${w}x${h}:r=${fps}`, "-frames:v", String(frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", ruta);
    if (clases.includes("Sam2VideoSegmentation")) ffmpeg("-f", "lavfi", "-i", `color=c=black:s=${m.ancho}x${m.alto}:r=${fps}`, "-vf", `drawbox=x=${Math.round(m.ancho * 0.3)}:y=${Math.round(m.alto * 0.2)}:w=${Math.round(m.ancho * 0.4)}:h=${Math.round(m.alto * 0.7)}:color=white:t=fill`, "-frames:v", String(m.frames), "-c:v", "libx264", "-pix_fmt", "yuv420p", ruta);
    else if (clases.includes("DWPreprocessor")) {
      esqueleto(m);
      if (!o.sinOpenposeJson) ui[idDe("DWPreprocessor")] = { openpose_json: [JSON.stringify(Array.from({ length: m.frames }, () => ({ people: [{ pose_keypoints_2d: PERSONA18.flatMap(([x, y]) => [x, y, 0.9]) }], canvas_width: m.ancho, canvas_height: m.alto })))] };
    } else if (clases.includes("AnimalPosePreprocessor")) {
      esqueleto(m);
      const animal = Array.from({ length: 17 }, (_, i) => [m.ancho * (0.3 + 0.4 * ((i % 5) / 4)), m.alto * (0.3 + 0.1 * Math.floor(i / 5)), 0.9]).flat();
      if (!o.sinOpenposeJson) ui[idDe("AnimalPosePreprocessor")] = { openpose_json: [JSON.stringify(Array.from({ length: m.frames }, () => ({ animals: [animal], canvas_width: m.ancho, canvas_height: m.alto })))] };
    } else if (clases.includes("Unimatch_OptFlowPreprocessor")) gen(Math.max(1, m.frames - 1), m.ancho, m.alto, "mandelbrot");
    else if (clases.includes("DepthAnythingV2Preprocessor")) gen(m.frames, m.ancho, m.alto, "gradients");
    else if (clases.includes("WanVaceToVideo")) { const w = grafo[idDe("WanVaceToVideo")].inputs; gen(Number(w.length), Number(w.width), Number(w.height), "smptebars"); }
    else if (clases.includes("LatentSyncNode")) gen(m.frames, m.ancho, m.alto);
    else if (clases.includes("RIFE VFI")) gen((m.frames - 1) * Number(grafo[idDe("RIFE VFI")].inputs.multiplier) + 1, m.ancho, m.alto, "rgbtestsrc");
    else if (clases.includes("SeedVR2VideoUpscaler")) gen(m.frames, m.ancho, m.alto, "testsrc");
    else return { archivo: "", ui };
    return { archivo: nombre, ui };
  }

  const srv: Server = createServer(async (q, s) => {
    const u = new URL(q.url ?? "/", "http://x");
    const cuerpo = q.method === "POST" ? await leer(q) : Buffer.alloc(0);
    const j = (x: unknown, code = 200) => { s.writeHead(code, { "content-type": "application/json" }); s.end(JSON.stringify(x)); };
    if (u.pathname === "/object_info") return j(esquemas);
    if (u.pathname === "/upload/image") {
      const texto = cuerpo.toString("latin1");
      const nombre = /filename="([^"]+)"/.exec(texto)![1];
      const ini = texto.indexOf("\r\n\r\n", texto.indexOf("filename=")) + 4, fin = cuerpo.lastIndexOf(Buffer.from("\r\n--"));
      const ruta = join(dir, `sub_${nombre}`);
      await writeFile(ruta, cuerpo.subarray(ini, fin));
      subidas.set(nombre, ruta);
      return j({ name: nombre, subfolder: "nexus-lab", type: "input" });
    }
    if (u.pathname === "/prompt") {
      const grafo = (JSON.parse(cuerpo.toString("utf8")) as { prompt: GrafoApi }).prompt;
      const esGenerico = !Object.values(grafo).some((x) => NODO_POR_CLASE.has(x.class_type) && x.class_type !== "CLIPTextEncode");
      if (!esGenerico) { const e = rechazar(grafo); if (e) { rechazos.push(e); return j({ error: { type: "prompt_outputs_failed_validation", message: e }, node_errors: {} }, 400); } }
      const id = `p${++n}`;
      const clases = Object.values(grafo).map((x) => x.class_type);
      prompts.push({ id, grafo, clases });
      await o.alRecibir?.(clases, n);
      if (esGenerico) { historia.set(id, { outputs: { "6": { gifs: [{ filename: "r.mp4", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } }); return j({ prompt_id: id, number: n, node_errors: {} }); }
      const { archivo, ui } = await generar(grafo, n);
      const idCombine = Object.entries(grafo).find(([, x]) => x.class_type === "VHS_VideoCombine")![0];
      historia.set(id, { outputs: { [idCombine]: { gifs: [{ filename: archivo, subfolder: "nexus-lab", type: "output" }] }, ...ui }, status: { status_str: "success", completed: true } });
      return j({ prompt_id: id, number: n, node_errors: {} });
    }
    const h = /^\/history\/(p\d+)$/.exec(u.pathname);
    if (h) return j(historia.has(h[1]) ? { [h[1]]: historia.get(h[1]) } : {});
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/free") return j({});
    if (u.pathname === "/view") {
      const f = u.searchParams.get("filename") ?? "";
      if (f === "r.mp4") { s.writeHead(200, { "content-type": "video/mp4" }); return s.end(Buffer.from("video-de-comfy")); }
      try { const b = await readFile(join(dir, f.replace(/[^A-Za-z0-9._-]/g, ""))); s.writeHead(200, { "content-type": "video/mp4" }); return s.end(b); } catch { s.writeHead(404); return s.end(); }
    }
    s.writeHead(404); s.end();
  });
  srv.on("upgrade", (q, sock) => {
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(String(q.headers["sec-websocket-key"]) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`);
    socks.push(sock as Socket); sock.on("error", () => undefined);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, prompts, rechazos, subidas,
    clases: () => prompts.map((p) => p.clases), cerrar: () => new Promise<void>((ok) => { for (const x of socks) x.destroy(); srv.closeAllConnections(); srv.close(() => ok()); }) };
}

// ------------------------------------------------------------------------------------------------ entorno
const MEDIOS = { duracion: 2, fps: 12, audio: true };
async function entorno() {
  const datos = await mkdtemp(join(tmpdir(), "nx-gjgpu-e-"));
  const video = join(datos, "v.mp4"), ref = join(datos, "r.png"), ref2 = join(datos, "r2.png");
  ffmpeg("-f", "lavfi", "-i", "testsrc=s=64x64:r=12:d=2", "-f", "lavfi", "-i", "sine=f=440:d=2", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", video);
  ffmpeg("-f", "lavfi", "-i", "color=c=red:s=32x32", "-frames:v", "1", ref);
  ffmpeg("-f", "lavfi", "-i", "color=c=blue:s=48x32", "-frames:v", "1", ref2);
  return { datos, video, ref, ref2 };
}
const trabajo = (peticion: unknown): TrabajoFila => ({ id: "job1", ownerId: "u1", tipo: "genjutsu", titulo: "t", parametros: { entrada: "vid1", peticion }, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });
const peticion = (extra: Record<string, unknown> = {}, ids = ["ana"], anat: Record<string, string> = {}) => ({
  tool: "intercambio-movimiento", videoId: "vid1", duration: 2, prompt: "baila bajo la lluvia", assignments: ids.map((i, k) => ({ identityId: i, referenceId: `ref${k + 1}` })),
  anatomias: Object.fromEntries(ids.map((i) => [i, anat[i] ?? "humanoide"])), ...extra,
});
function conexion(url: string, dir: string, rutas: Record<string, string[]>, semillas?: Record<string, Array<{ x: number; y: number }>>) {
  const cliente = clienteComfy(url);
  const info = (s?: AbortSignal) => objectInfo(url, undefined, fetch, s);
  const liberar = () => liberarComfy(url);
  const comfy: ComfyEtapas = { cliente, objectInfo: info, liberar, rutasReferencia: rutas, ...(semillas ? { semillas } : {}) };
  return { comfy, motorFragmentos: crearMotorFragmentosComfy({ cliente, objectInfo: info, liberar, dir }) };
}
type Etapas = Array<{ stageId: string; estado: string; motivo?: string; reutilizada?: boolean }>;
const porId = (e: Etapas) => new Map(e.map((x) => [x.stageId, x]));
const leerJson = async (ruta: string) => JSON.parse(await readFile(ruta, "utf8"));
const TODAS = ETAPAS.map((e) => e.id);

// ================================================================================================ estáticas
test("[REAL] las 9 plantillas encajan con los esquemas verificados y el manifiesto las describe (nodos, paquetes, modelos «a confirmar»)", () => {
  const info = esquemasObjectInfo({ ...MODELOS, UNETLoader: { unet_name: ["m.safetensors"] } });
  const m = leerManifiesto();
  assert.deepEqual(idsDePlantillas().sort(), ["flujo_unimatch", "fragmento_vace", "interpolacion_rife", "pose_animalpose", "pose_dwpose", "profundidad_depthanything", "restauracion_seedvr2", "seguimiento_sam2", "sincronia_latentsync"]);
  for (const w of m.workflows) {
    const crudo = cargarPlantilla(w.id);
    const usados = new Set<string>();
    for (const nodo of Object.values(crudo)) for (const v of Object.values(nodo.inputs)) if (typeof v === "string") for (const x of v.matchAll(/\{\{([a-z0-9_]+)\}\}/g)) usados.add(x[1]);
    assert.deepEqual([...usados].sort(), [...w.marcadores].sort(), `marcadores de ${w.id}`);
    assert.deepEqual([...new Set(Object.values(crudo).map((x) => x.class_type))].sort(), w.nodos.map((x) => x.clase).sort(), `nodos de ${w.id}`);
    for (const nd of w.nodos) { const v = NODO_POR_CLASE.get(nd.clase)!; assert.ok(v, nd.clase); assert.equal(nd.repo, v.repo); assert.equal(nd.rama, v.rama); assert.equal(nd.archivo, v.archivo); assert.ok(nd.paquete); }
    for (const mo of w.modelos) assert.match(mo.estado, /a confirmar en el PC/);
    const valores = Object.fromEntries(w.marcadores.map((k) => [k, k.startsWith("modelo_") ? "x" : k === "puntos" ? "[]" : /^(fps|fps_salida|cfg|shift)$/.test(k) ? 12 : /^(ancho|alto|frames|resolucion|pasos|lote|multiplicador|semilla)$/.test(k) ? 16 : k === "labios" ? 1.5 : "a"]));
    const g = renderizarPlantilla(crudo, valores);
    for (const nodo of Object.values(g)) assert.ok(info[nodo.class_type], `${w.id}: ${nodo.class_type} sin esquema`);
    assert.deepEqual(comprobarEnlaces(g, info), [], `enlaces de ${w.id}`);
  }
  assert.ok(NODOS.length >= 25);
});

test("[REAL] validarContraObjectInfo: nodo ausente -> «falta el nodo X del paquete Y»; modelo no instalado -> «falta el modelo»; no inventa valores", () => {
  const info = esquemasObjectInfo({ ...MODELOS });
  const g = renderizarPlantilla(cargarPlantilla("pose_dwpose"), { video: "v.mp4", fps: 12, prefijo: "p", resolucion: 512 });
  assert.deepEqual(validarContraObjectInfo(g, info).bloqueos, []);
  const sin = { ...info }; delete sin.DWPreprocessor;
  assert.match(validarContraObjectInfo(g, sin).bloqueos.join("|"), /falta el nodo «DWPreprocessor» del paquete comfyui_controlnet_aux \(Fannovel16\/comfyui_controlnet_aux\)/);
  const vace = renderizarPlantilla(cargarPlantilla("fragmento_vace"), { control: "a.mp4", mascara_control: "b.mp4", ref1: "c.png", ancho: 64, alto: 64, frames: 25, fps: 12, semilla: 1, prompt: "p", negativo: "n", pasos: 20, cfg: 6, shift: 8, prefijo: "x", modelo_unet: "no-existe.safetensors", modelo_clip: "umt5_xxl_fp8_e4m3fn_scaled.safetensors", modelo_vae: "wan_2.1_vae.safetensors" });
  assert.match(validarContraObjectInfo(vace, info).bloqueos.join("|"), /falta el modelo\/valor «no-existe\.safetensors» para «unet_name»/);
});

// ================================================================================================ el flujo completo en la aplicación
test("REAL ffmpeg + SIMULADO(ComfyUI): GENJUTSU en la app corre las 16 etapas (2…16, incluida 10→11→13→16) y deja final.mp4 con audio", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const e = await entorno();
  try {
    const PLANTILLA = (): Plantilla => ({ id: "w2", nombre: "Ref", version: 1, grafo: { "1": { class_type: "LoadVideo", inputs: { file: "{{video}}" } }, "3": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}" } }, "4": { class_type: "CargarReferencia", inputs: { image: "{{ref1}}" } }, "6": { class_type: "SaveVideo", inputs: { video: ["1", 0], filename_prefix: "x" } } } });
    const c: ContextoEjecutores = { datos: e.datos, ajustes: async () => ({ comfyUrl: f.url }) as never, motor: () => ({ estado: async () => ({ comfy: { ok: true }, ffmpeg: { ok: true } }) }) as never, rutaSubida: async (_o, id) => (id === "ref1" ? e.ref : e.video), plantilla: async () => PLANTILLA() };
    const almacen = crearAlmacenArchivo<TrabajoFila>(join(e.datos, "cola"), "trabajos");
    const cola = crearTrabajos({ almacen, dirSalidas: join(e.datos, "s"), ejecutores: { genjutsu: { ...ejecutoresVideo(c).genjutsu, disponible: async () => null } } });
    const params = { flujo: "f1", herramienta: "intercambio-movimiento", fase: "prueba", entrada: "v1", inicio: 0, fin: 2, peticion: peticion({ preserve: { labios: true }, interpolar: true, fpsInterpolado: 24, restaurar: true }) };
    const t = await cola.encolar({ id: "u1", rol: "admin" }, { tipo: "genjutsu", titulo: "g", parametros: params });
    await esperarCondicion("el trabajo termina", async () => ["completado", "fallido"].includes((await almacen.get(t.id))!.estado));
    const fin = (await almacen.get(t.id))!;
    assert.equal(fin.estado, "completado", fin.mensaje ?? "");
    const dir = join(e.datos, "s", t.ownerId, t.id);
    const estado = await leerJson(join(dir, "estado-etapas.json"));
    const por = porId(estado.etapas);
    assert.deepEqual(estado.etapas.map((x: { stageId: string }) => x.stageId), TODAS, "las 16 etapas, en orden");
    for (const id of TODAS) assert.equal(por.get(id)!.estado, "completada", `${id}: ${por.get(id)!.motivo ?? ""}`);
    assert.deepEqual(f.rechazos, [], "ComfyUI no rechazó ningún grafo");
    // Nodos enviados por etapa (cada plantilla a su etapa, con los nodos verificados).
    const enviados = new Set(f.clases().flat());
    for (const k of ["Sam2VideoSegmentation", "DWPreprocessor", "DepthAnythingV2Preprocessor", "WanVaceToVideo", "TrimVideoLatent", "LatentSyncNode", "RIFE VFI", "SeedVR2VideoUpscaler"]) assert.ok(enviados.has(k), `se envió ${k}`);
    assert.ok(!enviados.has("AnimalPosePreprocessor"), "humano -> humano: sin AnimalPose");
    // Artefactos reales de cada etapa
    for (const [etapa, nombres] of Object.entries({ seguimiento_personajes: ["pistas.json", "cajas.json", "mask-ana.mp4"], extraccion_pose: ["poses.json", "poses.mp4"], profundidad_camara: ["profundidad.mp4", "camara.json"], mascaras: ["mascaras.mp4", "mascaras.json"], instrucciones: ["instrucciones.json", "asignaciones.json"], preparacion: ["condiciones.json", "referencias.png"], movimiento: ["movimiento.json", "movimiento.mp4", "mascara_control.mp4"], fragmentos: ["fragmentos.json", "fragmentos.mp4"], continuidad: ["continuidad.json"], sincronia_labial: ["labios.mp4"], union: ["union.mp4"], interpolacion: ["interpolado.mp4"], restauracion: ["restaurado.mp4"], exportacion: ["final.mp4", "informe.json"] }))
      for (const nombre of nombres) assert.ok((await stat(join(dir, etapa, nombre))).size > 0, `${etapa}/${nombre}`);
    const fin16 = join(dir, "exportacion", "final.mp4");
    const sf = sonda(fin16);
    assert.ok(sf.frames > 0 && tieneAudio(fin16), "final.mp4 legible y con audio");
    assert.equal(sonda(join(dir, "movimiento", "movimiento.mp4")).ancho, 64);
    // Composición del control (ffmpeg real): fuera de la máscara = fotogramas originales; dentro = el control (esqueleto de destino sobre fondo negro).
    const ctrl = join(dir, "movimiento", "movimiento.mp4"), mc = join(dir, "movimiento", "mascara_control.mp4");
    assert.ok(psnrRecorte(e.video, ctrl, 10, 10, 2, 2) > 30, "la esquina (fuera de la máscara) conserva el fotograma original");
    assert.ok(psnrRecorte(e.video, ctrl, 16, 16, 24, 24) < 25, "el centro (dentro de la máscara) ya no es el original");
    assert.ok(gris(mc, 30, 34) > 200 && gris(mc, 0, 0) < 30, "máscara de generación: blanca en el personaje, negra fuera");
    assert.ok(sonda(join(dir, "interpolacion", "interpolado.mp4")).fps >= 23.9, "interpolado a 24 fps");
    const poses = await leerJson(join(dir, "extraccion_pose", "poses.json"));
    assert.equal(poses.personajes[0].control, "esqueleto");
    assert.ok(poses.personajes[0].poses.filter(Boolean).length >= 20, "pose asignada a «ana» en (casi) todos los fotogramas");
    const pistas = await leerJson(join(dir, "seguimiento_personajes", "pistas.json"));
    assert.equal(pistas.personajes[0].origenId, "ana"); assert.ok(pistas.personajes[0].fotogramasVisibles >= 20); assert.match(pistas.metodo, /seguimiento\.ts/);
    const instr = await leerJson(join(dir, "instrucciones", "instrucciones.json"));
    assert.match(instr.instruccion, /baila bajo la lluvia/); assert.equal(instr.refinado.usado, false);
    // El mismo clienteComfy: la etapa 10 pidió un fragmento por /prompt con el control y la máscara subidos.
    assert.ok(f.clases().some((cl) => cl.includes("WanVaceToVideo")));
    await cola.detener();
  } finally { await f.cerrar(); }
});

// ================================================================================================ bloqueos con motivo
test("SIMULADO(ComfyUI): sin el nodo DWPreprocessor la etapa de pose queda BLOQUEADA «falta el nodo … del paquete …»; las independientes siguen y nada se simula", { skip: !hay }, async () => {
  const f = await comfyFalso({ sin: ["DWPreprocessor"] });
  const e = await entorno(); const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-d-"));
  try {
    const r = await ejecutarEtapasGenjutsu(dir, trabajo(peticion()), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(f.url, dir, { ana: [e.ref] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    assert.equal(por.get("seguimiento_personajes")!.estado, "completada");
    assert.equal(por.get("extraccion_pose")!.estado, "bloqueada");
    assert.match(por.get("extraccion_pose")!.motivo!, /falta el nodo «DWPreprocessor» del paquete comfyui_controlnet_aux/);
    assert.equal(por.get("profundidad_camara")!.estado, "completada", "etapa independiente: sigue");
    for (const id of ["preparacion", "movimiento", "fragmentos", "continuidad", "union", "exportacion"]) assert.equal(por.get(id)!.estado, "bloqueada", id);
    assert.match(por.get("movimiento")!.motivo!, /Depende de/);
    await assert.rejects(stat(join(dir, "extraccion_pose", "poses.mp4")), "no se escribió ningún resultado simulado");
    assert.deepEqual(f.rechazos, []);
  } finally { await f.cerrar(); }
});

test("SIMULADO(ComfyUI): sin el modelo de vídeo instalado la etapa 10 queda bloqueada «falta el modelo…»", { skip: !hay }, async () => {
  const f = await comfyFalso({ combos: { UNETLoader: { unet_name: [] } } });
  const e = await entorno(); const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-d-"));
  try {
    const r = await ejecutarEtapasGenjutsu(dir, trabajo(peticion()), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(f.url, dir, { ana: [e.ref] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    for (const id of ["movimiento", "preparacion"]) assert.equal(por.get(id)!.estado, "completada", `${id}: ${por.get(id)!.motivo}`);
    assert.equal(por.get("fragmentos")!.estado, "bloqueada");
    assert.match(por.get("fragmentos")!.motivo!, /falta el modelo/);
    assert.ok(!f.clases().some((c) => c.includes("WanVaceToVideo")), "no se envió ningún grafo de vídeo");
  } finally { await f.cerrar(); }
});

test("[REAL] sin ComfyUI: las etapas de GPU quedan «No hay motor disponible» (no se simula) y la 7 (CPU) sigue disponible sin asistente", { skip: !hay }, async () => {
  const e = await entorno(); const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-d-"));
  const mala = "http://127.0.0.1:59999";
  const r = await ejecutarEtapasGenjutsu(dir, trabajo(peticion()), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(mala, dir, { ana: [e.ref] }) });
  const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
  assert.equal(por.get("analisis_escena")!.estado, "completada");
  for (const id of ["seguimiento_personajes", "profundidad_camara"]) { assert.equal(por.get(id)!.estado, "bloqueada", id); assert.match(por.get(id)!.motivo!, /No hay motor disponible: ComfyUI no responde/); }
  assert.match(por.get("instrucciones")!.motivo!, /Depende de/);
  // Etapa 7 aislada: determinista, con y sin asistente (que falla -> se mantiene el texto determinista).
  const dir7 = await mkdtemp(join(tmpdir(), "nx-gjgpu-7-"));
  const ctx = (params: unknown) => ({ etapa: { stageId: "instrucciones", dependsOn: [], params }, dir: dir7 }) as unknown as ContextoEtapa;
  const asig = [{ origenId: "ana", destinoId: "destino-ana", anatomia: "cuadrupedo" as const, referencias: ["ref1"] }, { origenId: "bea", destinoId: "destino-bea", anatomia: "ave" as const, referencias: ["ref2"] }];
  const base = manejadorInstrucciones({ asignaciones: asig, herramienta: "intercambio_movimiento" });
  const a = await base.instrucciones(ctx({ instruccion: "  gatos y pájaros  ", preservar: { audio: true, movimiento: true, camara: true, labios: false } }));
  const b = await base.instrucciones(ctx({ instruccion: "  gatos y pájaros  ", preservar: { audio: true, movimiento: true, camara: true, labios: false } }));
  assert.deepEqual(a.archivos, b.archivos, "mismas entradas -> mismo texto");
  const doc = JSON.parse(String(a.archivos[0].datos));
  assert.match(doc.instruccion, /gatos y pájaros/); assert.match(doc.instruccion, /cuadrúpedo/); assert.match(doc.instruccion, /ave/);
  assert.match(doc.personajes[0].control, /esqueleto ap10k17/); assert.match(doc.personajes[1].control, /flujo/);
  assert.ok(JSON.parse(String(a.archivos[1].datos)).asignaciones.length === 2);
  const roto = manejadorInstrucciones({ asignaciones: asig, herramienta: "intercambio_movimiento", refinar: async () => { throw new Error("asistente apagado"); } });
  assert.equal(JSON.parse(String((await roto.instrucciones(ctx({ instruccion: "x", preservar: {} }))).archivos[0].datos)).refinado.usado, false);
  const bueno = manejadorInstrucciones({ asignaciones: asig, herramienta: "intercambio_movimiento", refinar: async () => "Texto refinado por el asistente local." });
  const rb = JSON.parse(String((await bueno.instrucciones(ctx({ instruccion: "x", preservar: {} }))).archivos[0].datos));
  assert.equal(rb.refinado.usado, true); assert.equal(rb.instruccion, "Texto refinado por el asistente local."); assert.ok(rb.instruccionDeterminista.length > 10);
});

test("SIMULADO(ComfyUI): varios personajes sin punto inicial -> etapa 2 bloqueada con el motivo (SAM 2 no los distingue solo); con puntos, un seguimiento por personaje", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const e = await entorno(); const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-d-"));
  try {
    const p2 = peticion({}, ["ana", "bea"]);
    const r = await ejecutarEtapasGenjutsu(dir, trabajo(p2), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(f.url, dir, { ana: [e.ref], bea: [e.ref2] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    assert.equal(por.get("seguimiento_personajes")!.estado, "bloqueada");
    assert.match(por.get("seguimiento_personajes")!.motivo!, /un punto inicial de cada uno.*ana, bea/);
    assert.ok(!f.clases().some((c) => c.includes("Sam2VideoSegmentation")));
    // Con puntos: dos recorridos de SAM 2 y dos pistas.
    const dir2 = await mkdtemp(join(tmpdir(), "nx-gjgpu-d-"));
    const r2 = await ejecutarEtapasGenjutsu(dir2, { ...trabajo(p2), id: "job2" }, "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(f.url, dir2, { ana: [e.ref], bea: [e.ref2] }, { ana: [{ x: 0.4, y: 0.5 }], bea: [{ x: 0.6, y: 0.5 }] }) });
    assert.equal(porId(r2.estado === "no_planificado" ? [] : r2.resultado.etapas).get("seguimiento_personajes")!.estado, "completada");
    assert.equal(f.clases().filter((c) => c.includes("Sam2VideoSegmentation")).length, 2);
    const puntos = f.prompts.filter((p) => p.clases.includes("Sam2VideoSegmentationAddPoints")).map((p) => Object.values(p.grafo).find((x) => x.class_type === "Sam2VideoSegmentationAddPoints")!.inputs.coordinates_positive);
    assert.deepEqual(puntos.map((x) => JSON.parse(String(x))[0].x), [25, 38], "coordenadas en píxeles (0,4 y 0,6 de 64)");
    const pistas = await leerJson(join(dir2, "seguimiento_personajes", "pistas.json"));
    assert.equal(pistas.personajes.length, 2);
    assert.notEqual(pistas.personajes[0].pistaId, pistas.personajes[1].pistaId);
    assert.deepEqual(f.rechazos, []);
  } finally { await f.cerrar(); }
});

// ================================================================================================ anatomías: nunca un esqueleto humano para un animal
test("SIMULADO(ComfyUI): origen ANIMAL -> AnimalPose (AP-10K) y NUNCA DWPose; origen humano -> destino cuadrúpedo: DWPose y esqueleto AP-10K de destino; ave sin mapeo: solo flujo", { skip: !hay }, async () => {
  const e = await entorno();
  // a) origen animal (AP-10K) y destino cuadrúpedo
  const fa = await comfyFalso(); const da = await mkdtemp(join(tmpdir(), "nx-gjgpu-a-"));
  try {
    const r = await ejecutarEtapasGenjutsu(da, trabajo(peticion({ topologiaOrigen: "ap10k17" }, ["ana"], { ana: "cuadrupedo" })), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(fa.url, da, { ana: [e.ref] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    assert.equal(por.get("extraccion_pose")!.estado, "completada", por.get("extraccion_pose")!.motivo ?? "");
    const clases = fa.clases().flat();
    assert.ok(clases.includes("AnimalPosePreprocessor")); assert.ok(!clases.includes("DWPreprocessor"), "un animal nunca pasa por DWPose");
    const poses = await leerJson(join(da, "extraccion_pose", "poses.json"));
    assert.equal(poses.personajes[0].topologiaDestino, "ap10k17"); assert.match(poses.poseDeOrigen, /animal/);
    assert.equal(por.get("exportacion")!.estado, "completada", por.get("exportacion")!.motivo ?? "");
    assert.deepEqual(fa.rechazos, []);
  } finally { await fa.cerrar(); }
  // b) origen humano, destino cuadrúpedo (adaptada): DWPose del origen, esqueleto AP-10K de destino
  const fb = await comfyFalso(); const db = await mkdtemp(join(tmpdir(), "nx-gjgpu-b-"));
  try {
    const r = await ejecutarEtapasGenjutsu(db, trabajo(peticion({}, ["ana"], { ana: "cuadrupedo" })), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(fb.url, db, { ana: [e.ref] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    assert.equal(por.get("extraccion_pose")!.estado, "completada", por.get("extraccion_pose")!.motivo ?? "");
    const clases = fb.clases().flat();
    assert.ok(clases.includes("DWPreprocessor")); assert.ok(!clases.includes("AnimalPosePreprocessor"));
    const poses = await leerJson(join(db, "extraccion_pose", "poses.json"));
    assert.equal(poses.personajes[0].modo, "adaptada"); assert.equal(poses.personajes[0].topologiaDestino, "ap10k17");
    assert.ok(Object.keys(poses.personajes[0].poses.find(Boolean)).includes("pata_del_izq"), "puntos del esqueleto de cuadrúpedo, no del humano");
    assert.equal(porId(r.estado === "no_planificado" ? [] : r.resultado.etapas).get("exportacion")!.estado, "completada");
  } finally { await fb.cerrar(); }
  // c) ave sin mapeo: máscaras + flujo, ningún esqueleto (ni DWPose ni AnimalPose)
  const fc = await comfyFalso(); const dc = await mkdtemp(join(tmpdir(), "nx-gjgpu-c-"));
  try {
    const r = await ejecutarEtapasGenjutsu(dc, trabajo(peticion({}, ["ana"], { ana: "ave" })), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(fc.url, dc, { ana: [e.ref] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    assert.equal(por.get("extraccion_pose")!.estado, "completada", por.get("extraccion_pose")!.motivo ?? "");
    const clases = fc.clases().flat();
    assert.ok(clases.includes("Unimatch_OptFlowPreprocessor")); assert.ok(!clases.includes("DWPreprocessor") && !clases.includes("AnimalPosePreprocessor"));
    assert.ok((await stat(join(dc, "extraccion_pose", "flujo.mp4"))).size > 0);
    const poses = await leerJson(join(dc, "extraccion_pose", "poses.json"));
    assert.equal(poses.personajes[0].control, "flujo"); assert.equal(poses.detector, null);
    const mov = await leerJson(join(dc, "movimiento", "movimiento.json"));
    assert.equal(mov.personajes[0].control, "flujo");
    assert.equal(por.get("exportacion")!.estado, "completada", por.get("exportacion")!.motivo ?? "");
    assert.deepEqual(fc.rechazos, []);
  } finally { await fc.cerrar(); }
});

test("SIMULADO(ComfyUI): si el nodo de pose no devuelve openpose_json la etapa queda bloqueada con el motivo (no se inventa la pose)", { skip: !hay }, async () => {
  const f = await comfyFalso({ sinOpenposeJson: true });
  const e = await entorno(); const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-d-"));
  try {
    const r = await ejecutarEtapasGenjutsu(dir, trabajo(peticion()), "intercambio_movimiento", MEDIOS, { video: e.video, continuarIndependientes: true, ...conexion(f.url, dir, { ana: [e.ref] }) });
    const por = porId(r.estado === "no_planificado" ? [] : r.resultado.etapas);
    assert.equal(por.get("extraccion_pose")!.estado, "bloqueada");
    assert.match(por.get("extraccion_pose")!.motivo!, /openpose_json/);
  } finally { await f.cerrar(); }
});

// ================================================================================================ reanudar tras un corte
test("REAL ffmpeg + SIMULADO(ComfyUI): un corte en la etapa 10 y la reanudación reutiliza las etapas 1–9 (sin volver a pedir SAM 2, DWPose ni profundidad) y termina las 16", { skip: !hay }, async () => {
  const e = await entorno(); const dir = await mkdtemp(join(tmpdir(), "nx-gjgpu-r-"));
  const ac = new AbortController();
  const f1 = await comfyFalso({ alRecibir: (clases) => { if (clases.includes("WanVaceToVideo")) ac.abort(); } });
  const t = trabajo(peticion({ preserve: { labios: true }, interpolar: true, fpsInterpolado: 24, restaurar: true }));
  try {
    const r1 = await ejecutarEtapasGenjutsu(dir, t, "intercambio_movimiento", MEDIOS, { video: e.video, senal: ac.signal, ...conexion(f1.url, dir, { ana: [e.ref] }) });
    assert.equal(r1.estado, "cancelada");
    const p1 = porId(r1.resultado.etapas);
    for (const id of ["analisis_escena", "seguimiento_personajes", "extraccion_pose", "profundidad_camara", "mascaras", "audio", "instrucciones", "preparacion", "movimiento"]) assert.equal(p1.get(id)!.estado, "completada", id);
    assert.equal(p1.get("fragmentos")!.estado, "cancelada");
    assert.ok(f1.clases().some((c) => c.includes("Sam2VideoSegmentation")));
  } finally { await f1.cerrar(); }
  const f2 = await comfyFalso();
  try {
    const r2 = await ejecutarEtapasGenjutsu(dir, t, "intercambio_movimiento", MEDIOS, { video: e.video, ...conexion(f2.url, dir, { ana: [e.ref] }) });
    if (r2.estado === "no_planificado") throw new Error(r2.error);
    assert.equal(r2.estado, "completada", r2.resultado.motivo ?? "");
    const p2 = porId(r2.resultado.etapas);
    for (const id of ["analisis_escena", "seguimiento_personajes", "extraccion_pose", "profundidad_camara", "mascaras", "audio", "instrucciones", "preparacion", "movimiento"]) assert.equal(p2.get(id)!.reutilizada, true, `${id} se reutiliza`);
    const enviados = new Set(f2.clases().flat());
    for (const k of ["Sam2VideoSegmentation", "DWPreprocessor", "DepthAnythingV2Preprocessor"]) assert.ok(!enviados.has(k), `${k} no se vuelve a pedir`);
    assert.ok(enviados.has("WanVaceToVideo") && enviados.has("RIFE VFI") && enviados.has("SeedVR2VideoUpscaler"));
    for (const id of TODAS) assert.equal(p2.get(id)!.estado, "completada", id);
    assert.ok((await stat(join(dir, "exportacion", "final.mp4"))).size > 0);
    assert.deepEqual((await readdir(dir)).filter((x) => x.startsWith("tmp-") || x.endsWith(".mp4")), [], "sin temporales ni vídeos sueltos en la raíz del trabajo");
    for (const sub of await readdir(dir, { withFileTypes: true })) if (sub.isDirectory()) assert.deepEqual((await readdir(join(dir, sub.name))).filter((x) => x.startsWith("tmp-")), [], `sin temporales en ${sub.name}`);
  } finally { await f2.cerrar(); }
});
