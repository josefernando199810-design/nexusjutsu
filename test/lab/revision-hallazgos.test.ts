// Correcciones de la revisión independiente (M2, B3, B4, P1, P2, P3). M1 está en cola-motor-liberacion.test.ts.
// REAL: disco, ffmpeg (si existe), FIFO, servidores HTTP locales. SIMULADO: ComfyUI es un servidor FALSO; no hay GPU ni modelos.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutoresVideo } from "../../lib/lab/app/ejecutores/video.ts";
import { cargarVistaEtapas, mensajeSinRutas, vistaEstadoEtapas } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import { cargarVistaCalidad } from "../../lib/lab/app/ejecutores/calidad.ts";
import { clienteComfy, liberarComfy } from "../../lib/lab/app/ejecutores/comfy.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { Plantilla } from "../../lib/lab/app/ejecutores/plantillas.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { crearServicios, MAX_AVISOS_RECURSOS } from "../../lib/lab/app/servicios.ts";
import { hashFile, sha256Hex } from "../../lib/lab/etapas/manifiesto.ts";
import type { MemoryStrategy } from "../../lib/lab/recursos/perfiles.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const hayFifo = process.platform !== "win32" && spawnSync("mkfifo", ["--version"]).status === 0;
const servidor = async (manejador: (q: IncomingMessage, s: import("node:http").ServerResponse) => unknown) => {
  const srv: Server = createServer((q, s) => { void manejador(q, s); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, cerrar: () => new Promise<void>((ok) => { srv.closeAllConnections(); srv.close(() => ok()); }) };
};
const cuerpoDe = (q: IncomingMessage) => new Promise<string>((ok) => { const c: Buffer[] = []; q.on("data", (d) => c.push(d)); q.on("end", () => ok(Buffer.concat(c).toString())); });

// ---------- M2: el error de las etapas ya no se traga ----------
const PLANTILLA = (): Plantilla => ({ id: "w2", nombre: "Ref", version: 1, grafo: { "1": { class_type: "LoadVideo", inputs: { file: "{{video}}" } }, "3": { class_type: "CLIPTextEncode", inputs: { text: "{{prompt}}" } }, "6": { class_type: "SaveVideo", inputs: { video: ["1", 0], filename_prefix: "x" } } } });
async function comfyFalso() {
  return servidor(async (q, s) => {
    const u = new URL(q.url ?? "/", "http://x");
    const cuerpo = q.method === "POST" ? await cuerpoDe(q) : "";
    const j = (o: unknown) => { s.writeHead(200, { "content-type": "application/json" }); s.end(JSON.stringify(o)); };
    if (u.pathname === "/upload/image") return j({ name: /filename="([^"]+)"/.exec(cuerpo)![1], subfolder: "nexus-lab", type: "input" });
    if (u.pathname === "/prompt") return j({ prompt_id: "p1", node_errors: {} });
    if (u.pathname === "/history/p1") return j({ p1: { outputs: { "6": { gifs: [{ filename: "r.mp4", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/view") { s.writeHead(200, { "content-type": "video/mp4" }); return s.end("video-de-comfy"); }
    s.writeHead(404); s.end();
  });
}
async function entornoGenjutsu() {
  const f = await comfyFalso();
  const datos = await mkdtemp(join(tmpdir(), "nx-rev-"));
  const video = join(datos, "v.mp4");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=s=160x96:r=24:d=3", "-f", "lavfi", "-i", "sine=f=440:d=3", "-shortest", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", video]);
  const ref = join(datos, "r.png");
  spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:s=32x32", "-frames:v", "1", ref]);
  const c: ContextoEjecutores = { datos, ajustes: async () => ({ comfyUrl: f.url }) as never, motor: () => ({ estado: async () => ({ comfy: { ok: true }, ffmpeg: { ok: true } }) }) as never, rutaSubida: async (_o, id) => (id === "r1" ? ref : video), plantilla: async () => PLANTILLA() };
  const dir = join(datos, "job"); await mkdir(dir, { recursive: true });
  const t = { id: "t1", ownerId: "u1", tipo: "genjutsu", titulo: "g", parametros: { flujo: "f1", herramienta: "video-referencia", fase: "prueba", entrada: "v1", inicio: 0, fin: 2, peticion: { prompt: "x", referenceIds: ["r1"] } } } as unknown as TrabajoFila;
  return { f, c, dir, t };
}

test("REAL ffmpeg + SIMULADO(ComfyUI): manifiesto dañado → el trabajo NO falla y el error queda en etapas.json (errorEtapas) y estado-etapas.json, sin rutas", { skip: !hay }, async () => {
  const e = await entornoGenjutsu();
  try {
    await writeFile(join(e.dir, "manifiesto.json"), "{esto no es json");
    const salidas = await ejecutoresVideo(e.c).genjutsu.ejecutar(e.t, { senal: new AbortController().signal, dir: e.dir, progreso: () => undefined });
    const nombres = salidas.map((s) => s.nombre);
    assert.ok(nombres.includes("salida.mp4") && nombres.includes("etapas.json") && nombres.includes("estado-etapas.json"), nombres.join(","));
    const plan = JSON.parse(await readFile(join(e.dir, "etapas.json"), "utf8"));
    assert.equal(plan.estado, "planificado");
    assert.match(plan.errorEtapas, /manifiesto de etapas está dañado/);
    const estado = JSON.parse(await readFile(join(e.dir, "estado-etapas.json"), "utf8"));
    assert.match(estado.error, /dañado/);
    for (const n of ["etapas.json", "estado-etapas.json"]) assert.equal(salidas.find((s) => s.nombre === n)!.bytes, Buffer.byteLength(await readFile(join(e.dir, n), "utf8")), `bytes de ${n} al día`);
    assert.ok(!JSON.stringify([plan, estado]).includes(e.dir), "sin rutas absolutas");
    const v = await cargarVistaEtapas(join(e.dir, "estado-etapas.json"));
    assert.match(v!.error ?? "", /^Las etapas no se pudieron ejecutar: .*dañado/);
    assert.equal(v!.motivoBloqueo, v!.error, "la tarjeta de la cola pinta motivoBloqueo");
  } finally { await e.f.cerrar(); }
});

test("REAL ffmpeg + SIMULADO(ComfyUI): con manifiesto dañado, la cancelación SIGUE propagándose (no se registra como error de etapas)", { skip: !hay }, async () => {
  const e = await entornoGenjutsu();
  try {
    await writeFile(join(e.dir, "manifiesto.json"), "{roto");
    const ac = new AbortController();
    await assert.rejects(ejecutoresVideo(e.c).genjutsu.ejecutar(e.t, { senal: ac.signal, dir: e.dir, progreso: (f) => { if (f === 0.99) ac.abort(); } }), /cancelado/);
  } finally { await e.f.cerrar(); }
});

test("vistaEstadoEtapas: un error sin etapas se muestra como «Las etapas no se pudieron ejecutar: …» y sin rutas; mensajeSinRutas acota", () => {
  const v = vistaEstadoEtapas(JSON.stringify({ trabajo: "t", etapas: [], error: "fallo leyendo /srv/datos/salidas/u1/t1/manifiesto.json" }))!;
  assert.equal(v.error, "Las etapas no se pudieron ejecutar: fallo leyendo …");
  assert.equal(vistaEstadoEtapas(JSON.stringify({ etapas: [] }))!.error, null);
  assert.ok(mensajeSinRutas(new Error("x".repeat(1000))).length <= 300);
  assert.equal(mensajeSinRutas(undefined), "error desconocido");
});

// ---------- P2: lectura solo de archivos regulares (FIFO) ----------
test("[REAL] cargarVistaCalidad y cargarVistaEtapas no se cuelgan con una tubería FIFO y siguen leyendo archivos normales", { skip: !hayFifo }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-fifo-"));
  const fifo = join(d, "f.json");
  assert.equal(spawnSync("mkfifo", [fifo]).status, 0);
  const limite = <T>(p: Promise<T>) => Promise.race([p, new Promise<never>((_, mal) => setTimeout(() => mal(new Error("colgado en la tubería")), 3000).unref())]);
  assert.equal(await limite(cargarVistaCalidad(fifo)), null);
  assert.equal(await limite(cargarVistaEtapas(fifo)), null);
  const ok = join(d, "q.json");
  await writeFile(ok, JSON.stringify({ decision: { accion: "aceptar", motivo: "bien" }, criterios: [], intentos: [{}] }));
  assert.equal((await cargarVistaCalidad(ok))!.accion, "aceptar");
  const e = join(d, "e.json");
  await writeFile(e, JSON.stringify({ etapas: [{ estado: "completada" }] }));
  assert.equal((await cargarVistaEtapas(e))!.completadas, 1);
  assert.equal(await cargarVistaCalidad(join(d, "no-existe.json")), null);
});

// ---------- P1: hash en streaming ----------
test("[REAL] hashFile (manifiesto) hace el SHA-256 en streaming: coincide con el de memoria en un archivo mayor que el trozo, y ENOENT → undefined", async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-hash-"));
  const datos = Buffer.alloc(9 * 1024 * 1024 + 123, "abc");
  await mkdir(join(d, "e1"), { recursive: true });
  await writeFile(join(d, "e1", "grande.bin"), datos);
  assert.equal(await hashFile(d, "e1/grande.bin"), sha256Hex(datos));
  assert.equal(await hashFile(d, "e1/vacio-no-existe.bin"), undefined);
  await writeFile(join(d, "e1", "vacio.bin"), "");
  assert.equal(await hashFile(d, "e1/vacio.bin"), sha256Hex(""));
  await assert.rejects(hashFile(d, "../fuera.bin"), /Ruta no permitida/);
});

// ---------- P3: liberación de ComfyUI sin seguir redirecciones ----------
test("[REAL] liberarComfy: POST /free con el cuerpo esperado; una redirección 307 NO se sigue; URL no local se rechaza", async () => {
  let cuerpo = "", destinoVisitas = 0;
  const srv = await servidor(async (q, s) => {
    if (q.url === "/otro") { destinoVisitas++; s.writeHead(200); return s.end(); }
    if (q.url === "/free") { cuerpo = await cuerpoDe(q); s.writeHead(200); return s.end(); }
    s.writeHead(404); s.end();
  });
  const redir = await servidor((q, s) => { if (q.url === "/free") { s.writeHead(307, { location: `${srv.url}/otro` }); return s.end(); } s.writeHead(404); s.end(); });
  try {
    assert.equal(await liberarComfy(srv.url), true);
    assert.deepEqual(JSON.parse(cuerpo), { unload_models: true, free_memory: true });
    assert.equal(await liberarComfy(redir.url), false);
    assert.equal(destinoVisitas, 0, "la redirección 307 no se siguió");
    await assert.rejects(liberarComfy("http://example.com:8188"), /local/);
  } finally { await srv.cerrar(); await redir.cerrar(); }
});

test("[SIMULADO] servicios usa por defecto liberarComfy: al cambiar de motor con ComfyUI redirigiendo, no se sigue y queda un aviso", async () => {
  let destinoVisitas = 0, libres = 0;
  const srv = await servidor((q, s) => {
    if (q.url === "/otro") { destinoVisitas++; s.writeHead(200); return s.end(); }
    if (q.url === "/free") { libres++; s.writeHead(307, { location: "http://127.0.0.1:1/otro" }); return s.end(); }
    s.writeHead(404); s.end();
  });
  try {
    const s = await crearServicios({ datos: await mkdtemp(join(tmpdir(), "nx-srv-")), recursos: false, liberarAsistente: async () => undefined });
    await s.guardarAjustes({ comfyUrl: srv.url });
    (await s.arbitro!.adquirir({ clase: "pesado", motor: "comfyui" })).liberar();
    (await s.arbitro!.adquirir({ clase: "pesado", motor: "lightx2v" })).liberar();
    assert.equal(libres, 1);
    assert.equal(destinoVisitas, 0);
    assert.ok(s.avisosRecursos.some((a) => /no confirmó la liberación/.test(a)), s.avisosRecursos.join("|"));
    await s.trabajos.detener();
  } finally { await srv.cerrar(); }
});

// ---------- B3: avisosRecursos acotado ----------
test("[SIMULADO] avisosRecursos conserva solo los últimos 50", async () => {
  const s = await crearServicios({ datos: await mkdtemp(join(tmpdir(), "nx-av-")), recursos: false, liberarAsistente: async () => undefined, liberarMotor: async () => { throw new Error(`fallo ${++n}`); } });
  let n = 0;
  for (let i = 0; i < 70; i++) {
    (await s.arbitro!.adquirir({ clase: "pesado", motor: "comfyui" })).liberar();
    (await s.arbitro!.adquirir({ clase: "pesado", motor: "lightx2v" })).liberar();
  }
  assert.equal(n, 70);
  assert.equal(MAX_AVISOS_RECURSOS, 50);
  assert.equal(s.avisosRecursos.length, 50);
  assert.match(s.avisosRecursos[49], /fallo 70/);
  assert.match(s.avisosRecursos[0], /fallo 21/);
  await s.trabajos.detener();
});

// ---------- B4: la consulta /object_info de la estrategia respeta la cancelación ----------
test("[SIMULADO] clienteComfy: cancelar mientras se consulta /object_info (estrategia) aborta de inmediato, sin esperar los 15 s", async () => {
  const srv = await servidor(() => { /* /object_info nunca responde */ });
  const estrategia: MemoryStrategy = { level: 1, engineFlags: { reserveVramGB: 1, vramHeadroomGB: null, cacheNone: false, fp8TextEnc: false, lowvram: false },
    perJobLevers: { weightsPrecision: "native", vaeTiling: true, unloadBetweenStages: false }, offloadsToRam: false, estimatedVramMB: 1, estimatedRamMB: 1 };
  try {
    const ac = new AbortController();
    setTimeout(() => ac.abort(), 100);
    const t0 = Date.now();
    await assert.rejects(clienteComfy(srv.url, fetch, { ws: false }).ejecutar({ "1": { class_type: "VAEDecode", inputs: {} } }, { senal: ac.signal, progreso: () => undefined, estrategia }), /cancelada/);
    assert.ok(Date.now() - t0 < 5000, `tardó ${Date.now() - t0} ms`);
  } finally { await srv.cerrar(); }
});
