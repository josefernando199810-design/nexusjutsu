// Cableado final de la estrategia de memoria (Prioridad 4): ejecutores de vídeo e imagen -> clienteComfy -> estrategia-memoria.json.
// REAL: ffmpeg, disco, la cola (crearTrabajos) con su recuperación tras falta de memoria.
// SIMULADO: ComfyUI es un servidor HTTP FALSO en 127.0.0.1 (guarda el grafo recibido y su /object_info ofrece VAEDecodeTiled);
// la falta de memoria (OOM) la lanza un doble. No hay GPU ni ComfyUI real aquí.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage } from "node:http";
import { createHash } from "node:crypto";
import type { Socket } from "node:net";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { olvidarAlmacenesAbiertos } from "../../lib/lab/app/nucleo/almacen.ts";
import { ejecutoresVideo } from "../../lib/lab/app/ejecutores/video.ts";
import { ejecutoresImagen } from "../../lib/lab/app/ejecutores/imagen.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { Plantilla } from "../../lib/lab/app/ejecutores/plantillas.ts";
import type { OpcionesComfy } from "../../lib/lab/app/ejecutores/comfy.ts";
import { strategyLadder } from "../../lib/lab/recursos/perfiles.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";
import type { Resource } from "../../lib/lab/biblioteca/recurso.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const OOM = "CUDA out of memory. Tried to allocate 2.00 GiB";
const ESQUEMA_TILED = { VAEDecodeTiled: { input: { required: { samples: ["LATENT"], vae: ["VAE"], tile_size: ["INT", { default: 512 }], overlap: ["INT", { default: 64 }], temporal_size: ["INT", { default: 64 }], temporal_overlap: ["INT", { default: 8 }] } } } };
const SNAP: MemorySnapshot = { ramInstalledNominalGB: 32, ramUsableMB: 32000, ramAvailableMB: 24000, gpuName: "GPU simulada", vramTotalMB: 16000, vramFreeMB: 15000, gpuSharedUsedMB: null, cpuLoadPct: 10, gpuTempC: 50, modelsDiskFreeMB: 500000 };

const PLANTILLA = (): Plantilla => ({
  id: "w1", nombre: "VACE regiones", version: 3,
  grafo: {
    "1": { class_type: "LoadVideo", inputs: { file: "{{video}}" } },
    "2": { class_type: "LoadImageMask", inputs: { image: "{{mascara}}", channel: "red" } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}", clip: ["9", 0] } },
    "5": { class_type: "KSampler", inputs: { seed: "{{semilla}}", denoise: "{{fuerza}}", steps: 20, model: ["1", 0] } },
    "8": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["10", 0] } },
    "10": { class_type: "VAELoader", inputs: { vae_name: "v.safetensors" } },
    "6": { class_type: "SaveVideo", inputs: { video: ["8", 0], filename_prefix: "x" } },
    "9": { class_type: "CLIPLoader", inputs: { clip_name: "c.safetensors" } },
  },
});
const REGION = { id: 1, type: "rect", prompt: "gorro rojo", negativePrompt: "", strength: 0.6, references: [], start: 0, end: 2, keyframes: [{ t: 0, shape: { kind: "rect", x: 0.5, y: 0, w: 0.5, h: 1 } }], priority: 1, efecto: "ia", intensidad: 0.5 };

async function comfyFalso() {
  const prompts: Record<string, { class_type: string; inputs: Record<string, unknown> }>[] = [];
  const leer = (q: IncomingMessage) => new Promise<Buffer>((ok) => { const c: Buffer[] = []; q.on("data", (d) => c.push(d)); q.on("end", () => ok(Buffer.concat(c))); });
  const socks: Socket[] = [];
  const srv = createServer(async (q, s) => {
    const u = new URL(q.url ?? "/", "http://x");
    const cuerpo = q.method === "POST" ? await leer(q) : Buffer.alloc(0);
    const j = (o: unknown) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(o)); };
    if (u.pathname.startsWith("/object_info/")) return j(decodeURIComponent(u.pathname.slice(13)) === "VAEDecodeTiled" ? ESQUEMA_TILED : {});
    if (u.pathname === "/upload/image") { const n = /filename="([^"]+)"/.exec(cuerpo.toString("latin1"))![1]; return j({ name: n, subfolder: "nexus-lab", type: "input" }); }
    if (u.pathname === "/prompt") { prompts.push(JSON.parse(cuerpo.toString()).prompt); return j({ prompt_id: "p1", number: 1, node_errors: {} }); }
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
  return { prompts, url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, cerrar: () => new Promise<void>((ok) => { for (const x of socks) x.destroy(); srv.closeAllConnections(); srv.close(() => ok()); }) };
}

async function entornoVideo(url: string) {
  const datos = await mkdtemp(join(tmpdir(), "nx-cab-est-"));
  const video = join(datos, "v.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=160x96:r=24:d=3", "-pix_fmt", "yuv420p", video]);
  const c: ContextoEjecutores = { datos, ajustes: async () => ({ comfyUrl: url }) as never, motor: () => ({}) as never, rutaSubida: async () => video, plantilla: async () => PLANTILLA() };
  return { datos, c, ej: ejecoVideo(c) };
}
const ejecoVideo = (c: ContextoEjecutores) => ejecutoresVideo(c)["editar-video-ia"];
const trabajo = (id: string, tipo: string, parametros: unknown): TrabajoFila => ({ id, ownerId: "u1", tipo, titulo: "t", parametros, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });
const PARAMS = { entrada: "v1", regiones: [REGION] };
const hasta = async (cond: () => Promise<boolean>, ms = 20_000) => { const fin = Date.now() + ms; while (!(await cond())) { if (Date.now() > fin) throw new Error("tiempo agotado"); await new Promise((r) => setTimeout(r, 20)); } };

test("SIMULADO + REAL ffmpeg: reintento tras OOM en la cola -> el grafo enviado lleva VAEDecodeTiled y sale estrategia-memoria.json; el primer intento no", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const { datos, c } = await entornoVideo(f.url);
  try {
    let intentos = 0;
    const niveles: (number | undefined)[] = [];
    const real = ejecoVideo(c);
    const envuelto: Ejecutor = {
      disponible: async () => null, validar: (p) => p,
      ejecutar: async (t, ctx) => { intentos++; niveles.push(ctx.estrategia?.level); if (intentos === 1) throw new Error(OOM); return real.ejecutar(t, ctx); },
    };
    const almacen = crearAlmacenArchivo<TrabajoFila>(join(datos, "cola"), "trabajos");
    const cola = crearTrabajos({
      almacen, dirSalidas: join(datos, "s"), ejecutores: { "editar-video-ia": envuelto }, arbitro: new (await import("../../lib/lab/recursos/arbitro.ts")).Arbitro({ ahora: Date.now }),
      clasificar: () => ({ clase: "pesado", needs: { weightsVramMB: 2048, offloadRamMB: 4096, vaeMB: 1500, allowedPrecisions: ["native"] } }),
      recuperacion: { perfil: async () => "automatico", medir: async () => SNAP, liberarMotor: async () => undefined, esperar: async () => undefined, intervaloMs: 1, maxEsperas: 1 },
    });
    const t = await cola.encolar({ id: "u1", rol: "admin" }, { tipo: "editar-video-ia", titulo: "x", parametros: PARAMS });
    await hasta(async () => ["completado", "fallido"].includes((await almacen.get(t.id))!.estado));
    const fin = (await almacen.get(t.id))!;
    assert.equal(fin.estado, "completado", fin.mensaje ?? "");
    assert.equal(intentos, 2);
    assert.ok(niveles[1]! > (niveles[0] ?? -1), `la segunda estrategia es más conservadora (${niveles})`);
    // El grafo que llegó a ComfyUI: VAEDecode -> VAEDecodeTiled con los valores por defecto del /object_info; el resto, intacto.
    assert.equal(f.prompts.length, 1, "el intento con OOM no llegó a ComfyUI y el reintento envió un solo grafo");
    const g = f.prompts[0];
    assert.equal(g["8"].class_type, "VAEDecodeTiled");
    assert.deepEqual(g["8"].inputs, { samples: ["5", 0], vae: ["10", 0], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 });
    assert.equal(g["5"].inputs.steps, 20, "los pasos no bajan");
    assert.deepEqual(fin.salidas.map((s) => s.nombre), ["salida.mp4", "plantilla.json", "informe-calidad.json", "estrategia-memoria.json"]);
    const inf = JSON.parse(await readFile(join(datos, "s", "u1", t.id, "estrategia-memoria.json"), "utf8"));
    assert.equal(inf.aplicado.length, 1);
    assert.match(inf.aplicado[0], /VAEDecode -> VAEDecodeTiled/);
    assert.match(inf.aviso, /no se bajó resolución, pasos, lote ni precisión/);
    assert.ok(!JSON.stringify(inf).includes(datos), "sin rutas internas");
    await cola.detener();
  } finally { await f.cerrar(); }
});

test("SIMULADO + REAL ffmpeg: sin estrategia (primer intento) las salidas y el grafo son exactamente los de antes", { skip: !hay }, async () => {
  const f = await comfyFalso();
  const { datos, c } = await entornoVideo(f.url);
  try {
    const dir = join(datos, "d1"); await mkdir(dir);
    const ej = ejecoVideo(c);
    const sal = await ej.ejecutar(trabajo("a1", "editar-video-ia", PARAMS), { senal: new AbortController().signal, dir, progreso: () => {} });
    assert.deepEqual(sal.map((s) => s.nombre), ["salida.mp4", "plantilla.json", "informe-calidad.json"]);
    assert.equal(f.prompts[0]["8"].class_type, "VAEDecode");
    // Una estrategia de nivel 0 en el primer intento tampoco añade archivos.
    const nivel0 = strategyLadder({ weightsVramMB: 2048, offloadRamMB: 4096, allowedPrecisions: ["native"] }, SNAP)[0];
    const dir2 = join(datos, "d2"); await mkdir(dir2);
    const sal2 = await ej.ejecutar(trabajo("a2", "editar-video-ia", PARAMS), { senal: new AbortController().signal, dir: dir2, progreso: () => {}, estrategia: nivel0, intento: 1 });
    assert.deepEqual(sal2.map((s) => s.nombre), ["salida.mp4", "plantilla.json", "informe-calidad.json"]);
  } finally { await f.cerrar(); }
});

const recurso = (): Resource => ({
  id: "ckpt1", name: "sdxl-base", kind: "checkpoint", architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1", source: { origin: "local", url: null, retrievedAt: null },
  license: { name: "x", url: "https://e.org", kind: "open", personalUse: true, commercialUse: "yes", commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" }, sizeBytes: 1, sha256: null,
  dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 7000, measuredMB: null }, tests: [], physicalPath: "/m/sdxl-base.safetensors", references: [], inventory: "instalado", usage: "activado-automatico",
});

test("SIMULADO + REAL ffmpeg: crear-imagen pasa estrategia/intento al cliente y deja estrategia-memoria.json solo si hubo estrategia", { skip: !hay }, async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-cab-img-"));
  await mkdir(join(datos, "tablas"), { recursive: true });
  await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify([recurso()]));
  olvidarAlmacenesAbiertos(datos);
  const png = join(datos, "c.png");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=lime:s=64x64,format=rgb24", "-frames:v", "1", png]);
  const datosPng = new Uint8Array(await readFile(png));
  const c: ContextoEjecutores = { datos, ajustes: async () => ({ comfyUrl: "http://127.0.0.1:1" }) as never, motor: () => ({ estado: async () => ({ comfy: { ok: true, version: null, dispositivos: [{ nombre: "x", vramTotalMB: 24000, vramLibreMB: 20000 }], nodos: 1 }, ffmpeg: { ok: true, version: "t" } }) }) as never, rutaSubida: async () => png };
  const vistos: OpcionesComfy[] = [];
  const cliente = () => ({
    async ejecutar(_g: Record<string, unknown>, o: OpcionesComfy) {
      vistos.push(o);
      // Lo que haría el cliente real al recibir una estrategia: informar de lo aplicado y de lo no aplicado.
      o.informeEstrategia?.({ nivel: o.estrategia?.level ?? 0, intento: o.intento ?? 1, aplicado: ["VAE por teselas: nodo 4 VAEDecode -> VAEDecodeTiled"], noAplicado: [], requiereReinicio: [] });
      return [{ nombre: "x.png", mime: "image/png", datos: datosPng }];
    },
  });
  const ej = ejecutoresImagen(c, { cliente })["crear-imagen"];
  const par = ej.validar({ prompt: "un gato", negativo: "", estilo: "Auto", calidad: "Normal", aspecto: "1:1", ancho: null, alto: null, semillas: [7], pasos: 12, cfg: 5, modeloId: "ckpt1", loras: [] });
  // Primer intento, sin estrategia: salidas de siempre.
  const d1 = join(datos, "s1"); await mkdir(d1);
  const s1 = await ej.ejecutar(trabajo("i1", "crear-imagen", par), { senal: new AbortController().signal, dir: d1, progreso: () => {} });
  assert.deepEqual(s1.map((s) => s.nombre), ["variante-01.png"]);
  assert.equal(vistos[0].estrategia, undefined); assert.equal(vistos[0].intento, undefined);
  // Reintento con estrategia nivel 1.
  const nivel1 = strategyLadder({ weightsVramMB: 2048, offloadRamMB: 4096, vaeMB: 1500, allowedPrecisions: ["native"] }, SNAP)[1];
  const d2 = join(datos, "s2"); await mkdir(d2);
  const s2 = await ej.ejecutar(trabajo("i2", "crear-imagen", par), { senal: new AbortController().signal, dir: d2, progreso: () => {}, estrategia: nivel1, intento: 2 });
  assert.deepEqual(s2.map((s) => s.nombre), ["variante-01.png", "estrategia-memoria.json"]);
  assert.equal(vistos[1].estrategia?.level, 1); assert.equal(vistos[1].intento, 2);
  assert.equal(JSON.parse(await readFile(join(d2, "estrategia-memoria.json"), "utf8")).intento, 2);
});
