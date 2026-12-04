// Referencias @n en «Crear imagen»: catálogo de técnicas leído del /object_info y nodos IP-Adapter en el grafo.
// SIMULADO: el esquema imita el de ComfyUI con ComfyUI_IPAdapter_plus instalado y el cliente ComfyUI es falso (no hay
// GPU, ComfyUI ni modelos aquí). REAL: disco, validación del grafo resultante con el validador del laboratorio.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { olvidarAlmacenesAbiertos } from "../../lib/lab/app/nucleo/almacen.ts";
import { ejecutoresImagen } from "../../lib/lab/app/ejecutores/imagen.ts";
import { catalogoDesdeEsquema, opcionesCombo } from "../../lib/lab/app/ejecutores/tecnicas.ts";
import { validarWorkflow } from "../../lib/lab/workflows/validar.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";

const NUCLEO = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [["sdxl-base.safetensors"]] } }, output: ["MODEL", "CLIP", "VAE"] },
  CLIPTextEncode: { input: { required: { text: ["STRING", {}], clip: ["CLIP"] } }, output: ["CONDITIONING"] },
  EmptyLatentImage: { input: { required: { width: ["INT", {}], height: ["INT", {}], batch_size: ["INT", {}] } }, output: ["LATENT"] },
  KSampler: { input: { required: { model: ["MODEL"], seed: ["INT", {}], steps: ["INT", {}], cfg: ["FLOAT", {}], sampler_name: [["euler"]], scheduler: [["normal"]], positive: ["CONDITIONING"], negative: ["CONDITIONING"], latent_image: ["LATENT"], denoise: ["FLOAT", {}] } }, output: ["LATENT"] },
  VAEDecode: { input: { required: { samples: ["LATENT"], vae: ["VAE"] } }, output: ["IMAGE"] },
  SaveImage: { input: { required: { images: ["IMAGE"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
  LoadImage: { input: { required: { image: [["referencia-1.png", "referencia-2.png"]] } }, output: ["IMAGE", "MASK"] },
};
const IPA = {
  CLIPVisionLoader: { input: { required: { clip_name: [["CLIP-ViT-H-14-laion2B-s32B-b79K.safetensors"]] } }, output: ["CLIP_VISION"] },
  IPAdapterModelLoader: { input: { required: { ipadapter_file: [["ip-adapter-plus_sdxl_vit-h.safetensors"]] } }, output: ["IPADAPTER"] },
  IPAdapterUnifiedLoader: { input: { required: { model: ["MODEL"], preset: [["LIGHT - SD1.5 only (low strength)", "STANDARD (medium strength)", "VIT-G (medium strength)", "PLUS (high strength)", "PLUS FACE (portraits)", "FULL FACE - SD1.5 only (portraits stronger)"]] }, optional: { ipadapter: ["IPADAPTER"] } }, output: ["MODEL", "IPADAPTER"] },
  IPAdapter: { input: { required: { model: ["MODEL"], ipadapter: ["IPADAPTER"], image: ["IMAGE"], weight: ["FLOAT", {}], start_at: ["FLOAT", {}], end_at: ["FLOAT", {}], weight_type: [["standard", "prompt is more important", "style transfer"]] }, optional: { attn_mask: ["MASK"] } }, output: ["MODEL"] },
};

const recurso = { id: "ckpt1", name: "sdxl-base", kind: "checkpoint", architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1", source: { origin: "local", url: null, retrievedAt: null }, license: { name: "x", url: "https://e.org", kind: "open", personalUse: true, commercialUse: "yes", commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" }, sizeBytes: 1, sha256: null, dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 7000, measuredMB: null }, tests: [], physicalPath: "/m/sdxl-base.safetensors", references: [], inventory: "instalado", usage: "activado-automatico" };
const trabajo = (parametros: unknown): TrabajoFila => ({ id: "t1", ownerId: "u1", tipo: "crear-imagen", titulo: "t", parametros, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });

async function entorno(esquema: Record<string, unknown>) {
  const datos = await mkdtemp(join(tmpdir(), "nx-ref-"));
  await mkdir(join(datos, "tablas"), { recursive: true });
  await writeFile(join(datos, "tablas", "recursos.json"), JSON.stringify([recurso]));
  olvidarAlmacenesAbiertos(datos);
  const sub = join(datos, "subidas"); await mkdir(sub);
  const archivos: Record<string, string> = { a: join(sub, "a.png"), b: join(sub, "b.jpg"), c: join(sub, "c.png"), v: join(sub, "v.mp4") };
  for (const f of Object.values(archivos)) await writeFile(f, "x");
  const motor = { estado: async () => ({ comfy: { ok: true, version: null, dispositivos: [{ nombre: "x", vramTotalMB: 24000, vramLibreMB: 20000 }], nodos: 1 }, llm: { ok: false, motivo: "" }, ffmpeg: { ok: true, version: "t" }, gpu: { ok: false, motivo: "" } }), esquema: () => esquema };
  const c: ContextoEjecutores = {
    datos, ajustes: async () => ({ comfyUrl: "http://127.0.0.1:1" }) as never, motor: () => motor as never,
    rutaSubida: async (o, id) => { if (o !== "u1" || !archivos[id]) throw new Error("Archivo de entrada no encontrado."); return archivos[id]; },
  };
  const enviados: { grafo: Record<string, any>; entradas: { nombre: string; ruta: string }[] }[] = [];
  const cliente = () => ({ async ejecutar(grafo: Record<string, unknown>, o: { entradas?: { nombre: string; ruta: string }[] }) { enviados.push({ grafo: grafo as never, entradas: o.entradas ?? [] }); return [{ nombre: "x.png", mime: "image/png", datos: new Uint8Array([1, 2, 3]) }]; } });
  const dir = join(datos, "salida"); await mkdir(dir);
  return { ej: ejecutoresImagen(c, { cliente })["crear-imagen"], enviados, dir };
}
const params = (referencias: { indice: number; id: string; rol: string }[]) => ({ prompt: "@1 con el estilo de @2 en un bosque", negativo: "", estilo: "Auto", calidad: "Normal", aspecto: "1:1", ancho: null, alto: null, semillas: [5], pasos: 10, cfg: 5, modeloId: "ckpt1", loras: [], referencias });

test("catálogo desde el esquema: nada sin IP-Adapter; ip-adapter e ip-adapter-face con los presets reales", () => {
  assert.deepEqual(catalogoDesdeEsquema(undefined).disponibles, []);
  assert.deepEqual(catalogoDesdeEsquema(NUCLEO).disponibles, []);
  assert.deepEqual(catalogoDesdeEsquema({ ...NUCLEO, ...IPA }).disponibles.map((d) => d.tecnica), ["ip-adapter", "ip-adapter-face"]);
  // Nodos instalados pero sin modelos CLIP Vision / ipadapter → no disponible (ComfyUI fallaría al ejecutar).
  assert.deepEqual(catalogoDesdeEsquema({ ...NUCLEO, ...IPA, IPAdapterModelLoader: { input: { required: { ipadapter_file: [[]] } } } }).disponibles, []);
  assert.deepEqual(catalogoDesdeEsquema({ ...NUCLEO, IPAdapter: IPA.IPAdapter, IPAdapterUnifiedLoader: IPA.IPAdapterUnifiedLoader }).disponibles, []);
  assert.deepEqual(catalogoDesdeEsquema({ ...NUCLEO, ...IPA, IPAdapterUnifiedLoader: { input: { required: { model: ["MODEL"], preset: [["STANDARD (medium strength)"]] } } } }).disponibles.map((d) => d.tecnica), ["ip-adapter"]);
  // Forma nueva de combos: ["COMBO", {options}]
  assert.deepEqual(opcionesCombo({ N: { input: { required: { x: ["COMBO", { options: ["a", "b"] }] } } } }, "N", "x"), ["a", "b"]);
});

test("SIMULADO(ComfyUI): con IP-Adapter instalado, personaje→cara y estilo→style transfer encadenados; pose se informa y no se usa", async () => {
  const esquema = { ...NUCLEO, ...IPA };
  const { ej, enviados, dir } = await entorno(esquema);
  const par = ej.validar(params([{ indice: 1, id: "a", rol: "personaje" }, { indice: 2, id: "b", rol: "estilo" }, { indice: 3, id: "c", rol: "pose" }]));
  const sal = await ej.ejecutar(trabajo(par), { senal: new AbortController().signal, dir, progreso: () => {} });
  const g = enviados[0].grafo;
  assert.equal(g.ref1carga.inputs.preset, "PLUS FACE (portraits)");
  assert.equal(g.ref2carga.inputs.preset, "PLUS (high strength)");
  assert.equal(g.ref2ipa.inputs.weight_type, "style transfer");
  assert.equal(g.ref1ipa.inputs.weight_type, "standard");
  assert.deepEqual(g.ref2carga.inputs.model, ["ref1ipa", 0], "encadenados sobre el modelo");
  assert.deepEqual(g.ks.inputs.model, ["ref2ipa", 0], "el KSampler usa el modelo con las referencias");
  assert.equal(g.ref3img, undefined, "pose sin ControlNet: no entra en el grafo");
  assert.deepEqual(enviados[0].entradas.map((e) => e.nombre), ["referencia-1.png", "referencia-2.jpg"]);
  assert.equal(g.pos.inputs.text, "con el estilo de en un bosque", "las menciones @n no llegan al codificador de texto");
  assert.deepEqual(sal.map((s) => s.nombre), ["variante-01.png", "referencias-no-usadas.txt"]);
  assert.match(await readFile(join(dir, "referencias-no-usadas.txt"), "utf8"), /@3 \(pose\).*controlnet-pose/);
  // El grafo enviado es válido para el esquema (LoadImage acepta cualquier archivo subido en ComfyUI: aquí se lista).
  const esq2 = { ...esquema, LoadImage: { input: { required: { image: [["referencia-1.png", "referencia-2.jpg"]] } }, output: ["IMAGE", "MASK"] } };
  const inf = validarWorkflow(g, esq2 as never);
  assert.equal(inf.valido, true, JSON.stringify(inf.incidencias));
});

test("SIMULADO(ComfyUI): sin IP-Adapter las referencias no entran en el grafo y quedan explicadas (ni se abren); con IP-Adapter, un vídeo como referencia es un error", async () => {
  const { ej, enviados, dir } = await entorno(NUCLEO);
  const sal = await ej.ejecutar(trabajo(ej.validar(params([{ indice: 1, id: "a", rol: "personaje" }]))), { senal: new AbortController().signal, dir, progreso: () => {} });
  assert.equal(Object.keys(enviados[0].grafo).some((k) => k.startsWith("ref")), false);
  assert.deepEqual(enviados[0].entradas, []);
  assert.deepEqual(enviados[0].grafo.ks.inputs.model, ["ckpt", 0]);
  assert.ok(sal.some((s) => s.nombre === "referencias-no-usadas.txt"));
  // Referencia no usable (vídeo, o borrada): sin IP-Adapter no se abre y el trabajo sale igual.
  await ej.ejecutar(trabajo(ej.validar(params([{ indice: 1, id: "v", rol: "personaje" }, { indice: 2, id: "borrada", rol: "estilo" }]))), { senal: new AbortController().signal, dir, progreso: () => {} });
  const con = await entorno({ ...NUCLEO, ...IPA });
  await assert.rejects(con.ej.ejecutar(trabajo(con.ej.validar(params([{ indice: 1, id: "v", rol: "personaje" }]))), { senal: new AbortController().signal, dir: con.dir, progreso: () => {} }), /no es una imagen/);
});
