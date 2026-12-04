// Pruebas SIMULADAS del adaptador ComfyUI: un servidor ComfyUI FALSO en 127.0.0.1 (node:http). No prueban contra un ComfyUI real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createHash } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Socket } from "node:net";
import { clienteComfy, objectInfo, estadoCola, validarGrafo, mimePorExtension } from "../../lib/lab/app/ejecutores/comfy.ts";

type Falso = {
  url: string; server: Server; llamadas: string[]; cuerpos: Record<string, string>; sockets: Socket[];
  config: { rechazar?: unknown; errorEjec?: boolean; pasosCola: number; tardaHistory: number; salidas: unknown; tamano: number; sinCompletar?: boolean };
  cerrar: () => Promise<void>;
};
const leer = (req: IncomingMessage) => new Promise<string>((ok) => { const c: Buffer[] = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c).toString("latin1"))); });

async function falso(parcial: Partial<Falso["config"]> = {}): Promise<Falso> {
  const f = { llamadas: [] as string[], cuerpos: {} as Record<string, string>, sockets: [] as Socket[], config: { pasosCola: 0, tardaHistory: 0, salidas: { "9": { images: [{ filename: "r.png", subfolder: "", type: "output" }] } }, tamano: 8, ...parcial } } as Falso;
  let hist = 0;
  let enviado = false;
  f.server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    f.llamadas.push(`${req.method} ${u.pathname}${u.pathname === "/view" ? `?${u.searchParams.get("filename")}` : ""}`);
    const cuerpo = req.method === "POST" ? await leer(req) : "";
    f.cuerpos[`${req.method} ${u.pathname}`] = cuerpo;
    const j = (o: unknown, st = 200) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (u.pathname === "/upload/image") return j({ name: "up.png", subfolder: "nexus-lab", type: "input" });
    if (u.pathname === "/prompt") {
      if (f.config.rechazar) return j(f.config.rechazar, 400);
      enviado = true;
      for (const s of f.sockets) { const t = JSON.stringify({ type: "progress", data: { value: 5, max: 10, node: "3", prompt_id: "p1" } }); s.write(Buffer.concat([Buffer.from([0x81, t.length]), Buffer.from(t)])); }
      return j({ prompt_id: "p1", number: 1, node_errors: {} });
    }
    if (u.pathname === "/history/p1") {
      if (!enviado || f.config.sinCompletar || hist++ < f.config.tardaHistory) return j({});
      if (f.config.errorEjec) return j({ p1: { outputs: {}, status: { status_str: "error", completed: false, messages: [["execution_error", { node_id: "3", node_type: "KSampler", exception_message: "CUDA out of memory" }]] } } });
      return j({ p1: { outputs: f.config.salidas, status: { status_str: "success", completed: true } } });
    }
    if (u.pathname === "/queue" && req.method === "GET") {
      if (f.config.pasosCola > 0) { f.config.pasosCola--; return j({ queue_running: [[0, "otro"]], queue_pending: [[1, "p0"], [2, "p1"]] }); }
      return j({ queue_running: enviado ? [[1, "p1"]] : [], queue_pending: [] });
    }
    if (u.pathname === "/queue" || u.pathname === "/interrupt") return j({});
    if (u.pathname === "/view") { res.writeHead(200, { "content-type": "image/png" }); return res.end(Buffer.alloc(f.config.tamano, 7)); }
    if (u.pathname === "/object_info") return j({ KSampler: {} });
    res.writeHead(404); res.end();
  });
  f.server.on("upgrade", (req, socket) => {
    const key = String(req.headers["sec-websocket-key"]);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64")}\r\n\r\n`);
    f.sockets.push(socket as Socket);
    socket.on("error", () => undefined);
  });
  await new Promise<void>((ok) => f.server.listen(0, "127.0.0.1", ok));
  f.url = `http://127.0.0.1:${(f.server.address() as { port: number }).port}`;
  f.cerrar = () => new Promise<void>((ok) => { for (const s of f.sockets) s.destroy(); f.server.closeAllConnections(); f.server.close(() => ok()); });
  return f;
}

const GRAFO = { "1": { class_type: "LoadImage", inputs: { image: "entrada.png" } }, "9": { class_type: "SaveImage", inputs: { images: ["1", 0] } } };
const base = () => ({ senal: new AbortController().signal, progreso: () => undefined });

test("SIMULADO: flujo completo con subida, progreso en cola y descarga (sin WebSocket)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "comfy-"));
  const f = await falso({ pasosCola: 1, tardaHistory: 2, tamano: 8 });
  try {
    const ruta = join(dir, "a.png"); await writeFile(ruta, Buffer.from([1, 2, 3]));
    const etapas: string[] = [];
    const c = clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10 });
    const out = await c.ejecutar(GRAFO, { senal: new AbortController().signal, progreso: (_x, e) => { if (e) etapas.push(e); }, entradas: [{ nombre: "entrada.png", ruta }] });
    assert.equal(out.length, 1);
    assert.equal(out[0].nombre, "r.png"); assert.equal(out[0].mime, "image/png"); assert.equal(out[0].datos.length, 8);
    assert.ok(etapas.some((e) => e === "En cola (2)"), etapas.join("|"));
    assert.ok(etapas.includes("Completado"));
    const prompt = JSON.parse(f.cuerpos["POST /prompt"]);
    assert.equal(prompt.prompt["1"].inputs.image, "nexus-lab/up.png");
    assert.ok(typeof prompt.client_id === "string");
    assert.ok(f.cuerpos["POST /upload/image"].includes("nexus-lab") && f.cuerpos["POST /upload/image"].includes("overwrite"));
    assert.equal(GRAFO["1"].inputs.image, "entrada.png"); // no muta el original
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("SIMULADO: el WebSocket aporta progreso value/max", async () => {
  const f = await falso({ tardaHistory: 3 });
  try {
    const fracs: (number | null)[] = [];
    const out = await clienteComfy(f.url, fetch, { sondeoMs: 60 }).ejecutar(GRAFO, { senal: new AbortController().signal, progreso: (x) => fracs.push(x) });
    assert.equal(out.length, 1);
    assert.ok(fracs.includes(0.5), String(fracs));
  } finally { await f.cerrar(); }
});

test("SIMULADO: node_errors 400 → mensaje en español con nodo", async () => {
  const f = await falso({ rechazar: { error: { message: "Prompt outputs failed validation" }, node_errors: { "3": { class_type: "KSampler", errors: [{ message: "Valor fuera de rango", details: "steps" }] } } } });
  try {
    await assert.rejects(clienteComfy(f.url, fetch, { ws: false }).ejecutar(GRAFO, base()), /rechazó el grafo.*nodo 3 \(KSampler\).*Valor fuera de rango: steps/);
  } finally { await f.cerrar(); }
});

test("SIMULADO: error de ejecución en history → Error con nodo y mensaje", async () => {
  const f = await falso({ errorEjec: true });
  try {
    await assert.rejects(clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10 }).ejecutar(GRAFO, base()), /Error de ejecución en nodo 3 \(KSampler\): CUDA out of memory/);
  } finally { await f.cerrar(); }
});

test("SIMULADO: cancelar un prompt en curso llama a /interrupt", async () => {
  const f = await falso({ sinCompletar: true });
  try {
    const ac = new AbortController();
    const p = clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10 }).ejecutar(GRAFO, { senal: ac.signal, progreso: () => undefined });
    p.catch(() => undefined);
    while (!f.llamadas.includes("GET /queue")) await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await assert.rejects(p, /cancelada/);
    assert.ok(f.llamadas.includes("POST /interrupt"), f.llamadas.join(","));
  } finally { await f.cerrar(); }
});

test("SIMULADO: cancelar un prompt en cola lo borra con POST /queue", async () => {
  const f = await falso({ sinCompletar: true, pasosCola: 1000 });
  try {
    const ac = new AbortController();
    const p = clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10 }).ejecutar(GRAFO, { senal: ac.signal, progreso: () => undefined });
    p.catch(() => undefined);
    while (!f.llamadas.includes("GET /queue")) await new Promise((r) => setTimeout(r, 5));
    ac.abort();
    await assert.rejects(p, /cancelada/);
    assert.ok(f.llamadas.includes("POST /queue"));
    assert.deepEqual(JSON.parse(f.cuerpos["POST /queue"]), { delete: ["p1"] });
    assert.ok(!f.llamadas.includes("POST /interrupt"));
  } finally { await f.cerrar(); }
});

test("SIMULADO: tiempo máximo agotado", async () => {
  const f = await falso({ sinCompletar: true });
  try {
    await assert.rejects(clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10 }).ejecutar(GRAFO, { ...base(), tiempoMaxMs: 150 }), /Tiempo máximo agotado/);
    assert.ok(f.llamadas.some((l) => l === "POST /interrupt" || l === "POST /queue"));
  } finally { await f.cerrar(); }
});

test("SIMULADO: URL no local rechazada", async () => {
  assert.throws(() => clienteComfy("http://192.168.1.5:8188"), /local/);
  assert.throws(() => clienteComfy("https://ejemplo.com"), /local/);
  await assert.rejects(objectInfo("http://10.0.0.1:8188"), /local/);
  await assert.rejects(estadoCola("http://10.0.0.1:8188"), /local/);
});

test("SIMULADO: salida demasiado grande rechazada", async () => {
  const f = await falso({ tamano: 5000 });
  try {
    await assert.rejects(clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10, maxSalidaBytes: 1000 }).ejecutar(GRAFO, base()), /tamaño máximo/);
  } finally { await f.cerrar(); }
});

test("SIMULADO: nombres de archivo hostiles en outputs no se usan", async () => {
  const f = await falso({ salidas: { "9": { images: [
    { filename: "../../etc/passwd", subfolder: "", type: "output" },
    { filename: "ok.png", subfolder: "../fuera", type: "output" },
    { filename: "a\\b.png", subfolder: "", type: "output" },
    { filename: "bueno.webp", subfolder: "sub", type: "output" },
  ] } } });
  try {
    const out = await clienteComfy(f.url, fetch, { ws: false, sondeoMs: 10 }).ejecutar(GRAFO, base());
    assert.deepEqual(out.map((o) => o.nombre), ["bueno.webp"]);
    assert.equal(out[0].mime, "image/webp");
    assert.equal(f.llamadas.filter((l) => l.startsWith("GET /view")).length, 1);
  } finally { await f.cerrar(); }
});

test("SIMULADO: objectInfo y estadoCola; validación de grafo; mime", async () => {
  const f = await falso();
  try {
    assert.deepEqual(Object.keys(await objectInfo(f.url)), ["KSampler"]);
    assert.deepEqual(await estadoCola(f.url), { enCurso: [], pendientes: [] });
  } finally { await f.cerrar(); }
  assert.throws(() => validarGrafo([]), /objeto de nodos/);
  assert.throws(() => validarGrafo({}), /sin nodos|no tiene nodos/);
  assert.throws(() => validarGrafo({ "1": { inputs: {} } }), /class_type/);
  assert.throws(() => validarGrafo({ "1": { class_type: "A", inputs: {} } }, { bytes: 5 }), /grande/);
  assert.throws(() => validarGrafo({ a: { class_type: "A", inputs: {} }, b: { class_type: "A", inputs: {} } }, { nodos: 1 }), /demasiados/);
  assert.equal(mimePorExtension("x.MP4"), "video/mp4");
  assert.equal(mimePorExtension("x.zzz"), "application/octet-stream");
});
