// Workflows de la Biblioteca como plantilla para «editar-video-ia» y GENJUTSU (lib/lab/app/ejecutores/plantillas.ts).
// REAL: relleno de marcadores, ffmpeg (tramo de vídeo y máscara), disco, biblioteca de workflows y búsqueda de la plantilla.
// SIMULADO: ComfyUI es un servidor HTTP falso en 127.0.0.1 que guarda lo recibido y devuelve un vídeo; no hay GPU ni modelos.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { createHash } from "node:crypto";
import type { Socket } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { marcadoresDe, rellenarPlantilla, sinPlantilla, type Plantilla } from "../../lib/lab/app/ejecutores/plantillas.ts";
import { crearEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

const PLANTILLA = (): Plantilla => ({
  id: "w1", nombre: "VACE regiones", version: 3,
  grafo: {
    "1": { class_type: "LoadVideo", inputs: { file: "{{video}}" } },
    "2": { class_type: "LoadImageMask", inputs: { image: "{{mascara}}", channel: "red" } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: "cinematográfico, {{prompt}}", clip: ["9", 0] } },
    "4": { class_type: "CLIPTextEncode", inputs: { text: "{{negativo}}", clip: ["9", 0] } },
    "5": { class_type: "KSampler", inputs: { seed: "{{semilla}}", denoise: "{{fuerza}}", steps: 20 } },
    "6": { class_type: "SaveVideo", inputs: { video: ["5", 0], filename_prefix: "x" } },
    "9": { class_type: "CLIPLoader", inputs: { clip_name: "c.safetensors" } },
  },
});

// Esquema con la forma del /object_info: combos de archivos (sin los marcadores) e INT/FLOAT.
const ESQUEMA = {
  LoadVideo: { input: { required: { file: [["otro.mp4"]] } }, output: ["VIDEO"] },
  LoadImageMask: { input: { required: { image: [["m.png"]], channel: [["red", "green"]] } }, output: ["MASK"] },
  LoadImage: { input: { required: { image: [["a.png"]] } }, output: ["IMAGE", "MASK"] },
  CLIPLoader: { input: { required: { clip_name: [["c.safetensors"]] } }, output: ["CLIP"] },
  CLIPTextEncode: { input: { required: { text: ["STRING", {}], clip: ["CLIP"] } }, output: ["CONDITIONING"] },
  KSampler: { input: { required: { seed: ["INT", {}], denoise: ["FLOAT", {}], steps: ["INT", {}] } }, output: ["LATENT"] },
  SaveVideo: { input: { required: { video: ["LATENT"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
};

test("rellenar: archivos y números como valor entero, texto dentro de texto; marcadores obligatorios y sin valor", () => {
  const p = PLANTILLA();
  assert.deepEqual([...marcadoresDe(p.grafo)].sort(), ["fuerza", "mascara", "negativo", "prompt", "semilla", "video"]);
  const g = rellenarPlantilla(p, "editar-video-ia", { video: "t_entrada.mp4", mascara: "t_m.png", prompt: "gorro rojo", negativo: "", semilla: 42, fuerza: 0.7 });
  assert.equal(g["1"].inputs.file, "t_entrada.mp4");
  assert.equal(g["3"].inputs.text, "cinematográfico, gorro rojo");
  assert.equal(g["4"].inputs.text, "", "el negativo vacío se admite");
  assert.equal(g["5"].inputs.seed, 42); assert.equal(g["5"].inputs.denoise, 0.7);
  assert.equal(p.grafo["1"].inputs.file, "{{video}}", "no muta la plantilla");
  assert.throws(() => rellenarPlantilla(p, "editar-video-ia", { video: "v", prompt: "x", semilla: 1, fuerza: 1 }), /\{\{mascara\}\}.*no puede rellenar/);
  const sinVideo = PLANTILLA(); sinVideo.grafo["1"].inputs.file = "fijo.mp4";
  assert.throws(() => rellenarPlantilla(sinVideo, "editar-video-ia", {}), /marcadores obligatorios \{\{video\}\}/);
  assert.throws(() => rellenarPlantilla(PLANTILLA(), "genjutsu-intercambio-movimiento", {}), /\{\{ref1\}\}/);
  // Marcadores mal escritos o de archivo dentro de un texto → error claro, no un nombre inexistente.
  const mal = PLANTILLA(); mal.grafo["1"].inputs.file = "{{ Video }}";
  assert.throws(() => rellenarPlantilla(mal, "editar-video-ia", {}), /marcador no válido.*\{\{ Video \}\}/);
  const dentro = PLANTILLA(); dentro.grafo["1"].inputs.file = "sub/{{video}}";
  assert.throws(() => rellenarPlantilla(dentro, "editar-video-ia", {}), /\{\{video\}\} debe ocupar todo el campo/);
  assert.match(sinPlantilla("genjutsu-video-referencia"), /herramienta «genjutsu-video-referencia».*\{\{video\}\} y \{\{prompt\}\}.*activarlo y compartirlo/);
});

type Recibido = { prompt: Record<string, { inputs: Record<string, unknown> }>; subidas: string[] };
async function comfyFalso() {
  const r: Recibido = { prompt: {}, subidas: [] };
  const leer = (q: IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; q.on("data", (d) => c.push(d)); q.on("end", () => ok(Buffer.concat(c))); });
  const socks: Socket[] = [];
  const srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? "/", "http://x");
    const cuerpo = q.method === "POST" ? await leer(q) : Buffer.alloc(0);
    const j = (o: unknown) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(o)); };
    if (u.pathname === "/system_stats") return j({ system: { comfyui_version: "falso" }, devices: [] });
    if (u.pathname === "/object_info") return j(ESQUEMA);
    if (u.pathname === "/upload/image") { const n = /filename="([^"]+)"/.exec(cuerpo.toString("latin1"))![1]; r.subidas.push(n); return j({ name: n, subfolder: "nexus-lab", type: "input" }); }
    if (u.pathname === "/prompt") { r.prompt = JSON.parse(cuerpo.toString()).prompt; return j({ prompt_id: "p1", number: 1, node_errors: {} }); }
    if (u.pathname === "/history/p1") return j({ p1: { outputs: { "6": { gifs: [{ filename: "r.mp4", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/view") { s.writeHead(200, { "content-type": "video/mp4" }); return s.end(Buffer.from("video-de-comfy")); }
    s.writeHead(404); s.end();
  });
  srv.on("upgrade", (q, sock) => {
    sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(String(q.headers["sec-websocket-key"]) + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`);
    socks.push(sock as Socket); sock.on("error", () => undefined);
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { r, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, cerrar: () => new Promise<void>((ok) => { for (const x of socks) x.destroy(); srv.closeAllConnections(); srv.close(() => ok()); }) };
}
let dueno = "";
const trabajo = (tipo: string, parametros: unknown): TrabajoFila => ({ id: "t9", ownerId: dueno, tipo, titulo: "t", parametros, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });

test("REAL ffmpeg + SIMULADO(ComfyUI): editar-video-ia y GENJUTSU usan el workflow activo de la persona; sin él, mensaje claro", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const datos = await mkdtemp(join(tmpdir(), "nx-pl-"));
  const s = await crearServicios({ datos, ejecutores: crearEjecutores, motor: { cacheMs: 0 } });
  try {
    await s.guardarAjustes({ comfyUrl: f.url });
    const tmp = join(datos, "x"); await mkdir(tmp);
    spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=160x96:r=24:d=3", "-pix_fmt", "yuv420p", join(tmp, "v.mp4")]);
    spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=32x32", "-frames:v", "1", join(tmp, "r.png")]);
    const ana = await s.sesiones.crearUsuario({ nombre: "ana", rol: "guest", contrasena: "contrasena-larga-1" });
    const jefa = await s.sesiones.crearUsuario({ nombre: "jefa", rol: "admin", contrasena: "contrasena-larga-1" });
    dueno = ana.id;
    const A = { id: ana.id, role: "user" as const }, J = { id: jefa.id, role: "admin" as const };
    const video = await s.subidas.guardar(ana, "v.mp4", new Uint8Array(await readFile(join(tmp, "v.mp4"))));
    const ref = await s.subidas.guardar(ana, "r.png", new Uint8Array(await readFile(join(tmp, "r.png"))));
    const ej = crearEjecutores({ datos, ajustes: s.ajustes, motor: () => s.motor, rutaSubida: (o, id) => s.subidas.rutaDeDueno(o, id), plantilla: s.buscarPlantilla }); // la MISMA búsqueda que usa la aplicación
    const region = { id: 1, type: "rect", prompt: "gorro rojo", negativePrompt: "borroso", strength: 0.6, references: [], start: 0, end: 2, keyframes: [{ t: 0, shape: { kind: "rect", x: 0.5, y: 0, w: 0.5, h: 1 } }], priority: 1, efecto: "ia", intensidad: 0.5 };
    const params = { entrada: video.id, regiones: [region] };
    const dir1 = join(datos, "s1"); await mkdir(dir1);
    // El cliente sube cada archivo con un prefijo único; el grafo debe apuntar a ese nombre exacto.
    const sinPrefijo = (n: string) => n.replace(/^[0-9a-f]{8}-/, "");
    const subida = (n: string) => f.r.subidas.find((x) => sinPrefijo(x) === n);
    const x = (dir: string) => ({ senal: new AbortController().signal, dir, progreso: () => {} });
    const ejecutarIA = () => ej["editar-video-ia"].ejecutar(trabajo("editar-video-ia", params), x(dir1));
    // Sin workflow activo: explica cómo añadirlo.
    await assert.rejects(ejecutarIA(), /No hay un workflow activo para «Editar vídeo con IA.*compartirlo/);
    // Uno PROPIO de una invitada, activo: NO se ejecuta (una invitada no decide qué grafo corre en ComfyUI).
    const deAna = await s.workflows.importar(A, { contenido: JSON.stringify({ ...PLANTILLA().grafo, "8": { class_type: "SaveVideo", inputs: { video: ["5", 0], filename_prefix: "de-ana" } } }), nombre: "De Ana", herramienta: "editar-video-ia", tipo: "video" } as never);
    assert.equal((await s.workflows.activar(A, deAna.workflow.id, true)).activo, true);
    await assert.rejects(ejecutarIA(), /No hay un workflow activo/);
    assert.equal(await s.buscarPlantilla(ana.id, "editar-video-ia"), null);
    // Uno privado de la administración: lo usa la administración, no la invitada.
    const mio = await s.workflows.importar(J, { contenido: JSON.stringify(PLANTILLA().grafo), nombre: "VACE", herramienta: "editar-video-ia", tipo: "video", etiquetas: ["x"] } as never);
    assert.equal((await s.workflows.activar(J, mio.workflow.id, true)).activo, true);
    assert.equal((await s.buscarPlantilla(jefa.id, "editar-video-ia"))?.id, mio.workflow.id);
    await assert.rejects(ejecutarIA(), /No hay un workflow activo/);
    // Compartido por la administración: ya lo puede ejecutar la invitada.
    await s.workflows.cambiarVisibilidad(J, mio.workflow.id, "compartido");
    assert.equal((await s.buscarPlantilla(ana.id, "editar-video-ia"))?.id, mio.workflow.id);
    const sal = await ejecutarIA();
    const semilla1 = f.r.prompt["5"].inputs.seed;
    assert.deepEqual(sal.map((o) => o.nombre), ["salida.mp4", "plantilla.json", "informe-calidad.json"]);
    assert.equal(await readFile(join(dir1, "salida.mp4"), "utf8"), "video-de-comfy");
    // El ComfyUI simulado devuelve texto, no vídeo: el informe lo dice (no inventa métricas) y el trabajo no se rompe.
    const inf = JSON.parse(await readFile(join(dir1, "informe-calidad.json"), "utf8"));
    assert.equal(inf.informe, null);
    assert.match(inf.error, /No se pudo medir la calidad/);
    assert.deepEqual(f.r.subidas.map(sinPrefijo).sort(), ["t9_entrada.mp4", "t9_mascara.png"]);
    assert.equal(f.r.prompt["1"].inputs.file, `nexus-lab/${subida("t9_entrada.mp4")}`);
    assert.equal(f.r.prompt["2"].inputs.image, `nexus-lab/${subida("t9_mascara.png")}`);
    assert.equal(f.r.prompt["3"].inputs.text, "cinematográfico, gorro rojo");
    assert.equal(f.r.prompt["4"].inputs.text, "borroso");
    assert.equal(f.r.prompt["5"].inputs.denoise, 0.6);
    assert.equal(typeof f.r.prompt["5"].inputs.seed, "number");
    // La máscara es REAL: mitad derecha blanca al tamaño del vídeo.
    const px = spawnSync("ffmpeg", ["-v", "error", "-i", join(dir1, "mascara.png"), "-f", "rawvideo", "-pix_fmt", "gray", "-"], { maxBuffer: 1 << 24 }).stdout;
    assert.equal(px.length, 160 * 96);
    assert.ok(px[10 * 160 + 5] < 20 && px[10 * 160 + 150] > 235, "izquierda negra, derecha blanca");
    // GENJUTSU (clip de prueba 0–1 s) con referencia: {{ref1}} y el tramo recortado.
    const gj = PLANTILLA().grafo; delete gj["2"]; gj["7"] = { class_type: "LoadImage", inputs: { image: "{{ref1}}" } };
    const w2 = await s.workflows.importar(J, { contenido: JSON.stringify(gj), nombre: "Ref", herramienta: "genjutsu-video-referencia", tipo: "video" } as never);
    await s.workflows.activar(J, w2.workflow.id, true);
    await s.workflows.cambiarVisibilidad(J, w2.workflow.id, "compartido");
    const dir2 = join(datos, "s2"); await mkdir(dir2);
    const tg = trabajo("genjutsu", { flujo: "f1", herramienta: "video-referencia", fase: "prueba", entrada: video.id, inicio: 0, fin: 1, peticion: { prompt: "estilo acuarela", referenceIds: [ref.id] } });
    // {{fuerza}} no existe en GENJUTSU: se rechaza en vez de inventar un valor.
    await assert.rejects(ej.genjutsu.ejecutar(tg, x(dir2)), /usa \{\{fuerza\}\}, que este flujo no puede rellenar/);
    gj["5"].inputs.denoise = 0.8;
    await s.workflows.guardarVersion(J, w2.workflow.id, gj, "sin fuerza");
    f.r.subidas.length = 0;
    await ej.genjutsu.ejecutar(tg, x(dir2));
    assert.deepEqual(f.r.subidas.map(sinPrefijo).sort(), ["t9_entrada.mp4", "t9_ref1.png"]);
    assert.equal(f.r.prompt["7"].inputs.image, `nexus-lab/${subida("t9_ref1.png")}`);
    assert.equal(f.r.prompt["3"].inputs.text, "cinematográfico, estilo acuarela");
    const dur = Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", join(dir2, "entrada.mp4")], { encoding: "utf8" }).stdout);
    assert.ok(dur > 0.9 && dur < 1.2, `el clip de prueba dura ~1 s (${dur})`);
    assert.match(await readFile(join(dir2, "plantilla.json"), "utf8"), /"herramienta": "genjutsu-video-referencia"/);
    // Semilla estable: el render completo del mismo flujo repite la del clip de prueba aprobado.
    const semillaPrueba = f.r.prompt["5"].inputs.seed;
    const dir3 = join(datos, "s3"); await mkdir(dir3);
    await ej.genjutsu.ejecutar({ ...tg, id: "t10", parametros: { ...(tg.parametros as object), fase: "completo", fin: 3 } }, x(dir3));
    assert.equal(f.r.prompt["5"].inputs.seed, semillaPrueba);
    assert.equal(typeof semilla1, "number");
  } finally { await f.cerrar(); }
});
