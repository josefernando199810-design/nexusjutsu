// Estrategia de memoria aplicada al grafo de ComfyUI. SIMULADO: servidor HTTP FALSO en 127.0.0.1 (no hay ComfyUI real aquí).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { aplicarEstrategia, clienteComfy, conEstrategia, escribirInformeEstrategia, flagsDeArranque, verificarSinBajarCalidad, type InformeEstrategia } from "../../lib/lab/app/ejecutores/comfy.ts";
import { strategyLadder, type MemoryStrategy } from "../../lib/lab/recursos/perfiles.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";

const SNAP: MemorySnapshot = { ramInstalledNominalGB: 32, ramUsableMB: 31000, ramAvailableMB: 24000, gpuName: "falsa", vramTotalMB: 16000, vramFreeMB: 15000, gpuSharedUsedMB: null, cpuLoadPct: 10, gpuTempC: null, modelsDiskFreeMB: 100000 };
const escalera = (precisiones: ("fp8" | "int8")[] = []) => strategyLadder({ weightsVramMB: 12000, offloadRamMB: 12000, vaeMB: 3000, textEncoderMB: 2000, allowedPrecisions: ["native", ...precisiones] }, SNAP);
const nivel = (n: number, p: ("fp8" | "int8")[] = []): MemoryStrategy => escalera(p)[n];

const GRAFO = {
  "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "m.safetensors" } },
  "2": { class_type: "EmptyLatentImage", inputs: { width: 1024, height: 768, batch_size: 2 } },
  "3": { class_type: "KSampler", inputs: { model: ["1", 0], latent_image: ["2", 0], steps: 30, cfg: 7, seed: 5 } },
  "4": { class_type: "VAEDecode", inputs: { samples: ["3", 0], vae: ["1", 2] } },
  "9": { class_type: "SaveImage", inputs: { images: ["4", 0] } },
};
const ESQUEMA_TILED = { VAEDecodeTiled: { input: { required: { samples: ["LATENT"], vae: ["VAE"], tile_size: ["INT", { default: 512 }], overlap: ["INT", { default: 64 }], temporal_size: ["INT", { default: 64 }], temporal_overlap: ["INT", { default: 8 }] } } } };

type Falso = { url: string; llamadas: string[]; prompt: () => { prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> }; cerrar: () => Promise<void> };
const leer = (req: IncomingMessage) => new Promise<string>((ok) => { const c: Buffer[] = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c).toString())); });
async function falso(objectInfoClase: (clase: string) => { status: number; cuerpo: unknown }): Promise<Falso> {
  const llamadas: string[] = [];
  let cuerpoPrompt = "";
  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    llamadas.push(`${req.method} ${u.pathname}`);
    const j = (o: unknown, st = 200) => { res.writeHead(st, { "content-type": "application/json" }); res.end(JSON.stringify(o)); };
    if (req.method === "POST" && u.pathname === "/prompt") { cuerpoPrompt = await leer(req); return j({ prompt_id: "p1", node_errors: {} }); }
    if (u.pathname === "/history/p1") return j({ p1: { outputs: { "9": { images: [{ filename: "r.png", subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true } } });
    if (u.pathname === "/queue") return j({ queue_running: [], queue_pending: [] });
    if (u.pathname === "/view") { res.writeHead(200, { "content-type": "image/png" }); return res.end(Buffer.alloc(4, 1)); }
    if (u.pathname.startsWith("/object_info/")) { const r = objectInfoClase(decodeURIComponent(u.pathname.slice("/object_info/".length))); return j(r.cuerpo, r.status); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  return {
    url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, llamadas, prompt: () => JSON.parse(cuerpoPrompt),
    cerrar: () => new Promise<void>((ok) => { server.closeAllConnections(); server.close(() => ok()); }),
  };
}
const correr = async (f: Falso, estrategia: MemoryStrategy | undefined, intento = 1) => {
  let informe: InformeEstrategia | undefined;
  const etapas: string[] = [];
  const opciones = conEstrategia({ estrategia, intento }, { senal: new AbortController().signal, progreso: (_f, e) => { if (e) etapas.push(e); } }, (i) => { informe = i; });
  await clienteComfy(f.url, fetch, { ws: false, sondeoMs: 5 }).ejecutar(GRAFO, opciones);
  return { informe, etapas };
};

test("SIMULADO: nivel 1 con VAEDecodeTiled instalado -> VAEDecode se sustituye y lo demás no cambia", async () => {
  const f = await falso((c) => ({ status: 200, cuerpo: c === "VAEDecodeTiled" ? ESQUEMA_TILED : {} }));
  try {
    const { informe, etapas } = await correr(f, nivel(1));
    const enviado = f.prompt().prompt;
    assert.equal(enviado["4"].class_type, "VAEDecodeTiled");
    assert.deepEqual(enviado["4"].inputs, { samples: ["3", 0], vae: ["1", 2], tile_size: 512, overlap: 64, temporal_size: 64, temporal_overlap: 8 });
    assert.deepEqual(enviado["2"].inputs, GRAFO["2"].inputs); // resolución y lote intactos
    assert.deepEqual(enviado["3"].inputs, GRAFO["3"].inputs); // pasos, cfg y semilla intactos
    assert.equal(informe?.aplicado.length, 1);
    assert.ok(informe?.noAplicado.some((t) => /descargar modelos entre etapas/.test(t)));
    assert.ok(etapas.some((e) => /Estrategia de memoria nivel 1/.test(e)));
  } finally { await f.cerrar(); }
});

test("SIMULADO: nodo VAEDecodeTiled NO instalado -> «no aplicado» y el grafo viaja tal cual", async () => {
  const f = await falso(() => ({ status: 200, cuerpo: {} }));
  try {
    const { informe } = await correr(f, nivel(1));
    assert.equal(f.prompt().prompt["4"].class_type, "VAEDecode");
    assert.equal(informe?.aplicado.length, 0);
    assert.ok(informe?.noAplicado.some((t) => /VAEDecodeTiled no está instalado/.test(t)), (informe?.noAplicado ?? []).join("|"));
  } finally { await f.cerrar(); }
});

test("SIMULADO: /object_info falla -> «no aplicado» con el motivo, el trabajo sigue", async () => {
  const f = await falso(() => ({ status: 500, cuerpo: {} }));
  try {
    const { informe } = await correr(f, nivel(1));
    assert.equal(f.prompt().prompt["4"].class_type, "VAEDecode");
    assert.ok(informe?.noAplicado.some((t) => /no se pudo consultar \/object_info/.test(t)), (informe?.noAplicado ?? []).join("|"));
  } finally { await f.cerrar(); }
});

test("SIMULADO: esquema con una entrada obligatoria sin valor por defecto -> no se inventa, «no aplicado»", async () => {
  const esquema = { VAEDecodeTiled: { input: { required: { samples: ["LATENT"], vae: ["VAE"], tile_size: ["INT", { min: 64 }] } } } };
  const f = await falso(() => ({ status: 200, cuerpo: esquema }));
  try {
    const { informe } = await correr(f, nivel(1));
    assert.equal(f.prompt().prompt["4"].class_type, "VAEDecode");
    assert.ok(informe?.noAplicado.some((t) => /necesita «tile_size»/.test(t)), (informe?.noAplicado ?? []).join("|"));
  } finally { await f.cerrar(); }
});

test("nivel 2: los flags de arranque se registran como «requiere reiniciar el motor», no se fingen", () => {
  const { informe } = aplicarEstrategia(GRAFO, nivel(2), { ...ESQUEMA_TILED }, 2);
  assert.equal(informe.requiereReinicio.length, 1);
  assert.match(informe.requiereReinicio[0], /Requiere reiniciar el motor con --reserve-vram [\d.]+ --cache-none/);
  assert.match(informe.requiereReinicio[0], /--reserve-vram/);
  assert.match(informe.requiereReinicio[0], /no se pueden cambiar en caliente/);
  assert.ok(flagsDeArranque(nivel(2)).includes("--cache-none"));
  assert.equal(informe.intento, 2);
});

test("nivel 0 sin palancas: informe vacío y grafo idéntico", () => {
  const { grafo, informe } = aplicarEstrategia(GRAFO, nivel(0), null);
  assert.deepEqual(grafo, GRAFO);
  assert.deepEqual([informe.aplicado, informe.noAplicado, informe.requiereReinicio], [[], [], []]);
});

test("precisión de pesos fp8 (permitida por el perfil) NO se aplica al grafo: «no aplicado»", () => {
  const fp8 = escalera(["fp8"]).find((s) => s.perJobLevers.weightsPrecision === "fp8");
  assert.ok(fp8);
  const { grafo, informe } = aplicarEstrategia(GRAFO, fp8, ESQUEMA_TILED);
  assert.ok(informe.noAplicado.some((t) => /precisión de pesos fp8/.test(t)));
  assert.ok(informe.requiereReinicio.some((t) => /--fp8_e4m3fn-text-enc/.test(t)));
  assert.equal((grafo["2"] as { inputs: Record<string, unknown> }).inputs.width, 1024);
});

test("aserción defensiva: bajar resolución, pasos, lote o cambiar un nodo no permitido lanza", () => {
  const bajar = (mut: (g: Record<string, { class_type: string; inputs: Record<string, unknown> }>) => void) => {
    const g = structuredClone(GRAFO) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    mut(g);
    return () => verificarSinBajarCalidad(GRAFO, g);
  };
  assert.throws(bajar((g) => { g["2"].inputs.width = 512; }), /no se puede bajar resolución, pasos, lote ni precisión/);
  assert.throws(bajar((g) => { g["3"].inputs.steps = 10; }), /«steps»/);
  assert.throws(bajar((g) => { g["2"].inputs.batch_size = 1; }), /«batch_size»/);
  assert.throws(bajar((g) => { g["1"].class_type = "OtroCargador"; }), /no es una palanca de memoria permitida/);
  assert.throws(bajar((g) => { delete g["9"]; }), /añadir ni quitar nodos/);
  assert.doesNotThrow(bajar((g) => { g["4"] = { class_type: "VAEDecodeTiled", inputs: { ...g["4"].inputs, tile_size: 512 } }; }));
});

test("el informe se escribe como salida del trabajo (estrategia-memoria.json)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "estr-"));
  try {
    const { informe } = aplicarEstrategia(GRAFO, nivel(2), null);
    const s = await escribirInformeEstrategia(dir, informe);
    assert.equal(s.nombre, "estrategia-memoria.json");
    const t = JSON.parse(await readFile(join(dir, s.nombre), "utf8"));
    assert.match(t.aviso, /no se bajó resolución/);
    assert.ok(t.noAplicado.length > 0);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
