// Pruebas del importador (Fase 6.1-6.3). Archivos SINTÉTICOS en directorios temporales:
// las cabeceras imitan claves representativas, no son modelos reales (resultados simulados).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, symlink, readFile, rm, stat, readdir } from "node:fs/promises";
import { realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { leerCabeceraSafetensors } from "../../lib/lab/importador/safetensors.ts";
import { leerCabeceraGguf, LIMITES_GGUF } from "../../lib/lab/importador/gguf.ts";
import { clasificarArchivo } from "../../lib/lab/importador/clasificar.ts";
import { estaDentroDe, motivoRutaInsegura, validarRutaServidor } from "../../lib/lab/importador/rutas.ts";
import {
  applyImportPlan, crearPlanImportacion, deduplicarPorHash, detectarBibliotecasComfyUI, detectarPinokio,
  escanearCarpeta, hashearArchivos, parsearExtraModelPaths, rutasDeExtraModelPaths, calcularSha256, leerExtraModelPaths,
} from "../../lib/lab/importador/escanear.ts";
import type { Clasificacion } from "../../lib/lab/importador/clasificar.ts";

type Def = Record<string, number[]>;

async function tmp(): Promise<string> {
  return realpathSync(await mkdtemp(path.join(tmpdir(), "nexus-imp-")));
}

function bufSafetensors(tensores: Def, meta?: Record<string, string>, dtype = "F16"): Buffer {
  const h: Record<string, unknown> = {};
  if (meta) h["__metadata__"] = meta;
  let off = 0;
  for (const [n, shape] of Object.entries(tensores)) {
    const bytes = 2; // datos mínimos: 2 bytes por tensor (las formas son solo descriptivas)
    h[n] = { dtype, shape, data_offsets: [off, off + bytes] };
    off += bytes;
  }
  const json = Buffer.from(JSON.stringify(h), "utf8");
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(json.length));
  return Buffer.concat([len, json, Buffer.alloc(off)]);
}

async function st(dir: string, nombre: string, tensores: Def, meta?: Record<string, string>): Promise<string> {
  const p = path.join(dir, nombre);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, bufSafetensors(tensores, meta));
  return p;
}

const loraSdxl: Def = {
  "lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight": [16, 640],
  "lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight": [640, 16],
  "lora_te1_text_model_encoder_layers_0_self_attn_q_proj.lora_down.weight": [16, 768],
  "lora_te2_text_model_encoder_layers_0_self_attn_q_proj.lora_down.weight": [16, 1280],
};
const loraFlux: Def = {
  "lora_unet_double_blocks_0_img_attn_proj.lora_down.weight": [32, 3072],
  "lora_unet_double_blocks_0_img_attn_proj.lora_up.weight": [3072, 32],
  "lora_unet_single_blocks_0_linear1.lora_down.weight": [32, 3072],
};
const vae4: Def = {
  "encoder.down.0.block.0.conv1.weight": [128, 128, 3, 3],
  "decoder.up.0.block.0.conv1.weight": [128, 128, 3, 3],
  "decoder.conv_in.weight": [512, 4, 3, 3],
  "post_quant_conv.weight": [4, 4, 1, 1],
};
const ckptSd15: Def = {
  "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight": [320, 768],
  "model.diffusion_model.middle_block.1.norm.weight": [1280],
  "cond_stage_model.transformer.text_model.encoder.layers.0.mlp.fc1.weight": [3072, 768],
  "first_stage_model.decoder.conv_in.weight": [512, 4, 3, 3],
};

test("safetensors: lee claves, dtype, shape y metadatos sin cargar el archivo", async () => {
  const d = await tmp();
  const p = await st(d, "a.safetensors", { "w": [2, 3] }, { ss_base_model_version: "sdxl_base_v1-0" });
  const c = await leerCabeceraSafetensors(p);
  assert.deepEqual(c.tensores, [{ nombre: "w", dtype: "F16", shape: [2, 3] }]);
  assert.equal(c.metadatos["ss_base_model_version"], "sdxl_base_v1-0");
  await rm(d, { recursive: true });
});

test("safetensors: truncado, gigante y malformado dan errores claros en español", async () => {
  const d = await tmp();
  const ok = bufSafetensors({ w: [1] });
  await writeFile(path.join(d, "corto.safetensors"), ok.subarray(0, 5));
  await assert.rejects(leerCabeceraSafetensors(path.join(d, "corto.safetensors")), /truncado/);
  await writeFile(path.join(d, "cabtrunc.safetensors"), ok.subarray(0, 20));
  await assert.rejects(leerCabeceraSafetensors(path.join(d, "cabtrunc.safetensors")), /truncado/);
  await writeFile(path.join(d, "datostrunc.safetensors"), ok.subarray(0, ok.length - 1));
  await assert.rejects(leerCabeceraSafetensors(path.join(d, "datostrunc.safetensors")), /truncado/);
  const gigante = Buffer.alloc(16);
  gigante.writeBigUInt64LE(10n ** 12n);
  await writeFile(path.join(d, "gigante.safetensors"), gigante);
  await assert.rejects(leerCabeceraSafetensors(path.join(d, "gigante.safetensors")), /demasiado grande/);
  const mal = Buffer.concat([Buffer.from([4, 0, 0, 0, 0, 0, 0, 0]), Buffer.from("{abc")]);
  await writeFile(path.join(d, "mal.safetensors"), mal);
  await assert.rejects(leerCabeceraSafetensors(path.join(d, "mal.safetensors")), /malformada/);
  await rm(d, { recursive: true });
});

test("clasifica LoRA SDXL por claves (rango, confianza alta)", async () => {
  const d = await tmp();
  const c = await clasificarArchivo(await st(d, "x.safetensors", loraSdxl, { ss_base_model_version: "sdxl_base_v1-0" }));
  assert.equal(c.tipo, "lora");
  assert.equal(c.arquitectura, "sdxl");
  assert.equal(c.confianza, "alto");
  assert.equal(c.lora?.rango, 16);
  await rm(d, { recursive: true });
});

test("clasifica LoRA FLUX y no se fía solo del nombre del archivo", async () => {
  const d = await tmp();
  const c = await clasificarArchivo(await st(d, "sdxl_lora_falso.safetensors", loraFlux));
  assert.equal(c.tipo, "lora");
  assert.equal(c.arquitectura, "flux");
  assert.equal(c.lora?.rango, 32);
  await rm(d, { recursive: true });
});

test("metadatos que contradicen las claves bajan la confianza", async () => {
  const d = await tmp();
  const c = await clasificarArchivo(await st(d, "x.safetensors", loraFlux, { ss_base_model_version: "sd_v1" }));
  assert.equal(c.arquitectura, "flux");
  assert.equal(c.confianza, "bajo");
  await rm(d, { recursive: true });
});

test("clasifica VAE, checkpoint SD1.5 y modelo de difusión sin VAE", async () => {
  const d = await tmp();
  const v = await clasificarArchivo(await st(d, "v.safetensors", vae4));
  assert.equal(v.tipo, "vae");
  assert.equal(v.arquitectura, "desconocida");
  const c = await clasificarArchivo(await st(d, "c.safetensors", ckptSd15));
  assert.equal(c.tipo, "checkpoint");
  assert.equal(c.arquitectura, "sd15");
  const solo: Def = Object.fromEntries(Object.entries(ckptSd15).filter(([k]) => k.startsWith("model.diffusion_model")));
  const u = await clasificarArchivo(await st(d, "u.safetensors", solo));
  assert.equal(u.tipo, "diffusion_model");
  assert.equal(u.arquitectura, "sd15");
  const t = await clasificarArchivo(await st(d, "t.safetensors", { "text_model.encoder.layers.0.mlp.fc1.weight": [1, 1] }));
  assert.equal(t.tipo, "text_encoder");
  await rm(d, { recursive: true });
});

test("clasifica FLUX, Wan, Qwen-Image y ControlNet por patrones; vacío es desconocido", async () => {
  const d = await tmp();
  const flux = await clasificarArchivo(await st(d, "f.safetensors", {
    "double_blocks.0.img_attn.qkv.weight": [9216, 3072], "single_blocks.0.linear1.weight": [21504, 3072], "img_in.weight": [3072, 64],
  }));
  assert.deepEqual([flux.tipo, flux.arquitectura], ["diffusion_model", "flux"]);
  const wan = await clasificarArchivo(await st(d, "w.safetensors", {
    "blocks.0.self_attn.q.weight": [1], "blocks.0.cross_attn.k.weight": [1], "patch_embedding.weight": [5120, 16, 1, 2, 2],
    "text_embedding.0.weight": [1], "head.head.weight": [1],
  }));
  assert.deepEqual([wan.tipo, wan.arquitectura], ["diffusion_model", "wan"]);
  const qwen = await clasificarArchivo(await st(d, "q.safetensors", {
    "transformer_blocks.0.img_mod.1.weight": [1], "transformer_blocks.0.txt_mlp.net.0.proj.weight": [1], "txt_norm.weight": [1],
  }));
  assert.deepEqual([qwen.tipo, qwen.arquitectura], ["diffusion_model", "qwen_image"]);
  const cn = await clasificarArchivo(await st(d, "cn.safetensors", {
    "input_hint_block.0.weight": [16, 3, 3, 3], "zero_convs.0.0.weight": [1], "input_blocks.0.0.weight": [1],
  }));
  assert.equal(cn.tipo, "controlnet");
  const vacio = await clasificarArchivo(await st(d, "e.safetensors", {}));
  assert.equal(vacio.tipo, "desconocido");
  assert.equal(vacio.confianza, "bajo");
  await rm(d, { recursive: true });
});

test("ESRGAN se reconoce como ampliador y clip vision por torre visual", async () => {
  const d = await tmp();
  const up = await clasificarArchivo(await st(d, "u.safetensors", { "conv_first.weight": [64, 3, 3, 3], "body.0.rdb1.conv1.weight": [32, 64, 3, 3], "conv_up1.weight": [1] }));
  assert.equal(up.tipo, "upscaler");
  const cv = await clasificarArchivo(await st(d, "cv.safetensors", { "vision_model.encoder.layers.0.mlp.fc1.weight": [1, 1] }));
  assert.equal(cv.tipo, "clip_vision");
  await rm(d, { recursive: true });
});

test(".ckpt/.pt/.pth/.bin no se abren: inseguro, desconocido y requiere revisión", async () => {
  const d = await tmp();
  for (const ext of [".ckpt", ".pt", ".pth", ".bin"]) {
    const p = path.join(d, "m" + ext);
    await writeFile(p, "PICKLE-NO-ABRIR");
    const c = await clasificarArchivo(p);
    assert.equal(c.tipo, "desconocido");
    assert.equal(c.seguro, false);
    assert.equal(c.requiereRevision, true);
    assert.equal(c.aviso, "formato inseguro: no se abre");
  }
  await rm(d, { recursive: true });
});

/* ------------------------------- GGUF ------------------------------- */

function u32(n: number): Buffer { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; }
function u64(n: number): Buffer { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; }
function gstr(s: string): Buffer { const b = Buffer.from(s); return Buffer.concat([u64(b.length), b]); }
function gguf(kv: Buffer[], tensores: Buffer[] = [], version = 3): Buffer {
  return Buffer.concat([Buffer.from("GGUF"), u32(version), u64(tensores.length), u64(kv.length), ...kv, ...tensores]);
}
const kvStr = (k: string, v: string) => Buffer.concat([gstr(k), u32(8), gstr(v)]);
const kvU32 = (k: string, v: number) => Buffer.concat([gstr(k), u32(4), u32(v)]);
const tensorGguf = (n: string, tipo: number) => Buffer.concat([gstr(n), u32(2), u64(64), u64(64), u32(tipo), u64(0)]);

test("GGUF válido: arquitectura, nombre, cuantización y clasificación", async () => {
  const d = await tmp();
  const p = path.join(d, "m.gguf");
  await writeFile(p, gguf(
    [kvStr("general.architecture", "flux"), kvStr("general.name", "Flux dev"), kvU32("general.file_type", 15)],
    [tensorGguf("double_blocks.0.img_attn.qkv.weight", 12)],
  ));
  const h = await leerCabeceraGguf(p);
  assert.equal(h.arquitectura, "flux");
  assert.equal(h.nombre, "Flux dev");
  assert.equal(h.cuantizacion, "Q4_K_M");
  assert.equal(h.tensores[0].tipo, "Q4_K");
  const c = await clasificarArchivo(p);
  assert.deepEqual([c.tipo, c.arquitectura, c.cuantizacion], ["diffusion_model", "flux", "Q4_K_M"]);
  await rm(d, { recursive: true });
});

test("GGUF malicioso: cadena gigante, array gigante, recuentos falsos, firma y truncado", async () => {
  const d = await tmp();
  const cadena = Buffer.concat([gstr("general.name"), u32(8), u64(2 ** 40)]);
  await writeFile(path.join(d, "a.gguf"), gguf([cadena]));
  await assert.rejects(leerCabeceraGguf(path.join(d, "a.gguf")), /cadena/);
  const arr = Buffer.concat([gstr("tokens"), u32(9), u32(8), u64(2 ** 40)]);
  await writeFile(path.join(d, "b.gguf"), gguf([arr]));
  await assert.rejects(leerCabeceraGguf(path.join(d, "b.gguf")), /array/);
  const falso = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(0), u64(90_000), Buffer.alloc(16)]);
  await writeFile(path.join(d, "c.gguf"), falso);
  await assert.rejects(leerCabeceraGguf(path.join(d, "c.gguf")), /truncad/);
  await writeFile(path.join(d, "d.gguf"), Buffer.concat([Buffer.from("XXXX"), Buffer.alloc(40)]));
  await assert.rejects(leerCabeceraGguf(path.join(d, "d.gguf")), /firma/);
  const grande = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(10 ** 9), u64(0), Buffer.alloc(16)]);
  await writeFile(path.join(d, "e.gguf"), grande);
  await assert.rejects(leerCabeceraGguf(path.join(d, "e.gguf")), /tensores/);
  const trunc = gguf([kvStr("general.architecture", "flux")]);
  await writeFile(path.join(d, "f.gguf"), trunc.subarray(0, trunc.length - 2));
  await assert.rejects(leerCabeceraGguf(path.join(d, "f.gguf")), /truncad/);
  const c = await clasificarArchivo(path.join(d, "a.gguf"));
  assert.equal(c.tipo, "desconocido");
  assert.equal(c.seguro, false);
  await rm(d, { recursive: true });
});

/* ------------------------------- Rutas ------------------------------- */

test("rutas Windows peligrosas se rechazan (plataforma win32, desde cualquier SO)", () => {
  const malas = [
    "\\\\servidor\\share\\m.safetensors", "\\\\?\\C:\\m.safetensors", "\\\\.\\PhysicalDrive0", "//server/share/x",
    "C:\\Models\\CON", "C:\\Models\\nul.txt", "C:\\Models\\COM1.safetensors", "C:\\Models\\a.safetensors:flujo",
    "C:\\Models\\..\\Windows", "C:\\Models\\modelo.", "relativa\\ruta", "C:\\Models\\a\0b", "C:\\Models\\a?b",
  ];
  for (const m of malas) assert.notEqual(motivoRutaInsegura(m, "win32"), null, m);
  assert.equal(motivoRutaInsegura("C:\\Models\\sdxl\\base.safetensors", "win32"), null);
  assert.notEqual(motivoRutaInsegura("C:\\" + "a".repeat(2000), "win32"), null);
  assert.notEqual(motivoRutaInsegura("relativa/x", "linux"), null);
  assert.notEqual(motivoRutaInsegura("/a/../b", "linux"), null);
});

test("estaDentroDe distingue prefijos parecidos y mayúsculas en win32", () => {
  assert.equal(estaDentroDe("C:\\Models", "c:\\models\\x\\y.safetensors", "win32"), true);
  assert.equal(estaDentroDe("C:\\Models", "C:\\Models2\\x", "win32"), false);
  assert.equal(estaDentroDe("D:\\Models", "C:\\Models\\x", "win32"), false);
  assert.equal(estaDentroDe("/a/b", "/a/bc", "linux"), false);
  assert.equal(estaDentroDe("/a/b", "/a/b/c", "linux"), true);
});

test("validarRutaServidor con win32 simulado: enlace que escapa se rechaza", async () => {
  const mapa: Record<string, string> = {
    "C:\\Models": "C:\\Models",
    "C:\\Models\\ok.safetensors": "C:\\Models\\ok.safetensors",
    "C:\\Models\\enlace.safetensors": "D:\\Secretos\\x.safetensors",
  };
  const realpath = async (p: string) => { if (!mapa[p]) throw new Error("ENOENT"); return mapa[p]; };
  const o = { raices: ["C:\\Models"], plataforma: "win32" as const, realpath };
  assert.equal(await validarRutaServidor("C:\\Models\\ok.safetensors", o), "C:\\Models\\ok.safetensors");
  await assert.rejects(validarRutaServidor("C:\\Models\\enlace.safetensors", o), /fuera de las carpetas/);
  await assert.rejects(validarRutaServidor("\\\\?\\C:\\Models\\ok.safetensors", o), /UNC|dispositivo/);
});

test("validarRutaServidor real: enlace simbólico fuera de la raíz y .. rechazados", async () => {
  const d = await tmp();
  const raiz = path.join(d, "raiz");
  const fuera = path.join(d, "fuera");
  await mkdir(raiz); await mkdir(fuera);
  await writeFile(path.join(fuera, "s.safetensors"), "x");
  await writeFile(path.join(raiz, "ok.safetensors"), "x");
  await symlink(path.join(fuera, "s.safetensors"), path.join(raiz, "escape.safetensors"));
  await symlink(fuera, path.join(raiz, "dirfuera"));
  assert.equal(await validarRutaServidor(path.join(raiz, "ok.safetensors"), { raices: [raiz] }), path.join(raiz, "ok.safetensors"));
  await assert.rejects(validarRutaServidor(path.join(raiz, "escape.safetensors"), { raices: [raiz] }), /fuera/);
  await assert.rejects(validarRutaServidor(path.join(raiz, "dirfuera", "s.safetensors"), { raices: [raiz] }), /fuera/);
  await assert.rejects(validarRutaServidor(raiz + "/../fuera/s.safetensors", { raices: [raiz] }), /\.\./);
  await assert.rejects(validarRutaServidor(path.join(raiz, "no-existe"), { raices: [raiz] }), /no existe/);
  await rm(d, { recursive: true });
});

/* ------------------------------ Escaneo ------------------------------ */

test("escaneo: no sigue enlaces fuera de la raíz, respeta profundidad y límite", async () => {
  const d = await tmp();
  const raiz = path.join(d, "raiz");
  const fuera = path.join(d, "fuera");
  await mkdir(raiz); await mkdir(fuera);
  await writeFile(path.join(fuera, "secreto.safetensors"), "x");
  await st(raiz, "a.safetensors", { w: [1] });
  await st(raiz, "n1/n2/n3/profundo.safetensors", { w: [1] });
  await writeFile(path.join(raiz, "nota.txt"), "no");
  await symlink(path.join(fuera, "secreto.safetensors"), path.join(raiz, "escape.safetensors"));
  await symlink(fuera, path.join(raiz, "dirfuera"));
  await symlink(raiz, path.join(raiz, "bucle"));
  const r = await escanearCarpeta(raiz, { raices: [raiz], maxProfundidad: 2 });
  const nombres = r.archivos.map((a) => path.basename(a.ruta));
  assert.deepEqual(nombres, ["a.safetensors"]);
  assert.ok(r.omitidos.some((o) => o.motivo.includes("sale de las carpetas")));
  assert.ok(r.omitidos.some((o) => o.motivo.includes("profundidad")));
  const r2 = await escanearCarpeta(raiz, { raices: [raiz], maxArchivos: 1 });
  assert.equal(r2.archivos.length, 1);
  assert.equal(r2.truncado, true);
  await assert.rejects(escanearCarpeta(fuera, { raices: [raiz] }), /fuera/);
  await rm(d, { recursive: true });
});

test("duplicados por hash: una entrada con varias rutas; .ckpt se lista con hash", async () => {
  const d = await tmp();
  const a = await st(d, "a/m.safetensors", { w: [1] });
  await st(d, "b/copia.safetensors", { w: [1] });
  await st(d, "c/otro.safetensors", { x: [1] });
  await writeFile(path.join(d, "viejo.ckpt"), "contenido");
  await symlink(a, path.join(d, "enlace.safetensors"));
  const esc = await escanearCarpeta(d, { raices: [d] });
  const progreso: number[] = [];
  const h = await hashearArchivos(esc.archivos, { onProgreso: (_a, l) => progreso.push(l) });
  assert.ok(progreso.length > 0);
  const grupos = deduplicarPorHash(h);
  assert.equal(esc.archivos.length, 5);
  assert.equal(grupos.length, 3);
  const dup = grupos.find((g) => g.rutas.length === 3);
  assert.ok(dup, "la copia, el original y el enlace comparten grupo");
  assert.equal(dup.sha256, await calcularSha256(a));
  const ck = h.find((x) => x.extension === ".ckpt");
  assert.ok(ck && ck.sha256.length === 64 && ck.tamano === 9);
  await rm(d, { recursive: true });
});

test("detecta árbol ComfyUI, extra_model_paths.yaml (solo texto) y Pinokio", async () => {
  const d = await tmp();
  const comfy = path.join(d, "ComfyUI");
  for (const s of ["checkpoints", "loras", "vae", "diffusion_models", "text_encoders"]) await mkdir(path.join(comfy, "models", s), { recursive: true });
  await writeFile(path.join(comfy, "extra_model_paths.yaml"), [
    "# comentario", "a111:", "    base_path: D:/sd/webui/", "    checkpoints: models/Stable-diffusion", "    loras: |", "         models/Lora", "         models/LyCORIS",
    "    vae: !!python/object:os.system  # no se evalúa", "",
  ].join("\n"));
  const bib = await detectarBibliotecasComfyUI(d, { raices: [d] });
  assert.equal(bib.length, 1);
  assert.equal(bib[0].raiz, comfy);
  assert.ok(bib[0].subcarpetas.includes("loras"));
  assert.equal(bib[0].extraModelPaths, path.join(comfy, "extra_model_paths.yaml"));
  const yaml = parsearExtraModelPaths(await readFile(bib[0].extraModelPaths!, "utf8"));
  assert.deepEqual(yaml["a111"]["loras"], ["models/Lora", "models/LyCORIS"]);
  assert.equal(yaml["a111"]["vae"], undefined);
  const rutas = rutasDeExtraModelPaths(yaml, comfy, "linux");
  assert.ok(rutas.some((r) => r.categoria === "checkpoints"));

  const pk = path.join(d, "pinokio");
  await mkdir(path.join(pk, "api", "comfy.git", "app", "models", "checkpoints"), { recursive: true });
  await mkdir(path.join(pk, "api", "otra.git", "app", "datos"), { recursive: true });
  const inst = await detectarPinokio(pk, { raices: [d] });
  assert.equal(inst.length, 1);
  assert.equal(inst[0].app, "comfy.git");
  assert.equal(inst[0].bibliotecas[0].modelsDir, path.join(pk, "api", "comfy.git", "app", "models"));
  const inst2 = await detectarPinokio(d, { raices: [d] });
  assert.equal(inst2.length, 1);
  await rm(d, { recursive: true });
});

/* ------------------------------- Plan ------------------------------- */

async function preparar() {
  const d = await tmp();
  const origen = path.join(d, "origen");
  const destino = path.join(d, "destino");
  const a = await st(origen, "estilo.safetensors", loraSdxl);
  await st(origen, "zdup/copia.safetensors", loraSdxl);
  await writeFile(path.join(origen, "raro.ckpt"), "pickle");
  const esc = await escanearCarpeta(origen, { raices: [d] });
  const grupos = deduplicarPorHash(await hashearArchivos(esc.archivos));
  const cls = new Map<string, Clasificacion>();
  for (const g of grupos) cls.set(g.sha256, await clasificarArchivo(g.principal));
  return { d, origen, destino, a, grupos, cls };
}

test("plan: por defecto compartir ruta; no toca el disco", async () => {
  const { d, destino, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls);
  assert.equal(plan.modo, "compartir");
  const lora = plan.acciones.find((x) => x.tipo === "lora")!;
  assert.equal(lora.accion, "referenciar");
  assert.equal(lora.rutasAlternativas.length, 1);
  assert.equal(plan.acciones.find((x) => x.nombre === "raro.ckpt")!.accion, "revisar");
  assert.equal(await stat(destino).catch(() => null), null);
  await rm(d, { recursive: true });
});

test("plan copiar + aplicar: copia verificada, original intacto, idempotente", async () => {
  const { d, origen, destino, a, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls, { modo: "copiar", destinoRaiz: destino });
  const lora = plan.acciones.find((x) => x.tipo === "lora")!;
  assert.equal(lora.destino, path.join(destino, "loras", "estilo.safetensors"));
  const res = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.equal(res.filter((r) => r.estado === "ok").length, 1);
  assert.equal(await calcularSha256(lora.destino!), lora.sha256);
  assert.ok((await stat(a).catch(() => null)) !== null);
  assert.deepEqual((await readdir(path.join(destino, "loras"))).filter((f) => f.endsWith(".part")), []);
  assert.equal((await stat(path.join(origen, "raro.ckpt"))).size, 6);
  const otra = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.equal(otra.find((r) => r.accion === "copiar")!.estado, "ya_existia");
  await rm(d, { recursive: true });
});

test("copiar: conflicto con archivo distinto no sobrescribe; origen modificado falla y limpia temporales", async () => {
  const { d, destino, a, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls, { modo: "copiar", destinoRaiz: destino });
  const dest = plan.acciones.find((x) => x.tipo === "lora")!.destino!;
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, "otro contenido");
  const r1 = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.equal(r1.find((r) => r.accion === "copiar")!.estado, "error");
  assert.equal(await readFile(dest, "utf8"), "otro contenido");
  await rm(dest);
  await writeFile(a, "cambiado tras el escaneo");
  const r2 = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.equal(r2.find((r) => r.accion === "copiar")!.estado, "error");
  assert.deepEqual(await readdir(path.dirname(dest)), []);
  await rm(d, { recursive: true });
});

test("mover sin authorizedMove se degrada a compartir y no mueve nada", async () => {
  const { d, destino, a, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls, { modo: "mover", destinoRaiz: destino });
  assert.equal(plan.modoSolicitado, "mover");
  assert.equal(plan.modo, "compartir");
  assert.ok(plan.advertencias.length > 0);
  await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.ok((await stat(a)) !== null);
  // un plan manipulado con acción "mover" sin autorización tampoco se ejecuta
  const falso = { ...plan, modo: "mover" as const, acciones: plan.acciones.map((x) => ({ ...x, accion: "mover" as const, destino: path.join(destino, "x", x.nombre) })) };
  await assert.rejects(applyImportPlan(falso, { raices: [d], destinoRaiz: destino, raicesDestino: [d] }), /Mover no está autorizado/);
  assert.ok((await stat(a)) !== null);
  await rm(d, { recursive: true });
});

test("mover autorizado: copia verificada y luego retira solo el original principal", async () => {
  const { d, destino, a, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls, { modo: "mover", authorizedMove: true, destinoRaiz: destino });
  assert.equal(plan.modo, "mover");
  const res = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d], authorizedMove: true });
  assert.equal(res.filter((r) => r.estado === "ok").length, 1);
  assert.equal(await stat(a).catch(() => null), null);
  assert.ok((await stat(path.join(destino, "loras", "estilo.safetensors"))).size > 0);
  assert.ok((await stat(path.join(d, "origen", "zdup", "copia.safetensors"))).size > 0, "las otras copias no se tocan");
  assert.ok((await stat(path.join(d, "origen", "raro.ckpt"))).size > 0);
  await rm(d, { recursive: true });
});

test("copiar sin destino y destino con enlace que escapa se rechazan", async () => {
  const { d, destino, grupos, cls } = await preparar();
  assert.throws(() => crearPlanImportacion(grupos, cls, { modo: "copiar" }), /destino/);
  const fuera = path.join(d, "fuera");
  await mkdir(fuera);
  await mkdir(destino);
  await symlink(fuera, path.join(destino, "loras"));
  const plan = crearPlanImportacion(grupos, cls, { modo: "copiar", destinoRaiz: destino });
  const res = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.equal(res.find((r) => r.accion === "copiar")!.estado, "error");
  assert.deepEqual(await readdir(fuera), []);
  await rm(d, { recursive: true });
});

test("applyImportPlan: destinoRaiz/authorizedMove del plan no se aceptan si difieren del servidor", async () => {
  const { d, destino, a, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls, { modo: "mover", authorizedMove: true, destinoRaiz: destino });
  const base = { raices: [d], destinoRaiz: destino, raicesDestino: [d] };
  // el servidor no autoriza mover aunque el plan lo diga
  await assert.rejects(applyImportPlan(plan, base), /autorización/);
  // destino distinto del servidor
  await assert.rejects(applyImportPlan(plan, { ...base, destinoRaiz: path.join(d, "otro"), authorizedMove: true }), /no coincide/);
  // destino fuera de las raíces de destino permitidas
  const fuera = realpathSync(await mkdtemp(path.join(tmpdir(), "imp-fuera-")));
  const planFuera = crearPlanImportacion(grupos, cls, { modo: "mover", authorizedMove: true, destinoRaiz: fuera });
  await assert.rejects(applyImportPlan(planFuera, { raices: [d], destinoRaiz: fuera, raicesDestino: [d], authorizedMove: true }), /fuera de las raíces/);
  assert.deepEqual(await readdir(fuera), []);
  assert.ok((await stat(a)) !== null);
  await rm(fuera, { recursive: true });
  await rm(d, { recursive: true });
});

test("copiar: destino existente que es enlace simbólico no se sigue ni se sobrescribe", async () => {
  const { d, destino, grupos, cls } = await preparar();
  const plan = crearPlanImportacion(grupos, cls, { modo: "copiar", destinoRaiz: destino });
  const dest = plan.acciones.find((x) => x.tipo === "lora")!.destino!;
  await mkdir(path.dirname(dest), { recursive: true });
  const objetivo = path.join(d, "objetivo.txt");
  await writeFile(objetivo, "intacto");
  await symlink(objetivo, dest);
  const res = await applyImportPlan(plan, { raices: [d], destinoRaiz: destino, raicesDestino: [d] });
  assert.equal(res.find((r) => r.accion === "copiar")!.estado, "error");
  assert.equal(await readFile(objetivo, "utf8"), "intacto");
  await assert.rejects(calcularSha256(dest), /regulares/);
  await rm(d, { recursive: true });
});

test("leerExtraModelPaths: rechaza enlaces simbólicos y rutas fuera de raíces", async () => {
  const d = realpathSync(await mkdtemp(path.join(tmpdir(), "imp-yaml-")));
  const fuera = realpathSync(await mkdtemp(path.join(tmpdir(), "imp-yaml-fuera-")));
  await writeFile(path.join(fuera, "x.yaml"), "a:\n  base_path: /x\n");
  await writeFile(path.join(d, "ok.yaml"), "a:\n  base_path: /x\n");
  await symlink(path.join(fuera, "x.yaml"), path.join(d, "enlace.yaml"));
  assert.ok((await leerExtraModelPaths(path.join(d, "ok.yaml"), { raices: [d] })).a);
  await assert.rejects(leerExtraModelPaths(path.join(d, "enlace.yaml"), { raices: [d] }));
  await assert.rejects(leerExtraModelPaths(path.join(fuera, "x.yaml"), { raices: [d] }), /fuera/);
  await rm(d, { recursive: true });
  await rm(fuera, { recursive: true });
});

test("GGUF: cadenas escalares largas se truncan al guardarse y el tope de cabecera por defecto es 64 MB", async () => {
  assert.equal(LIMITES_GGUF.maxBytesCabecera, 64 * 1024 * 1024);
  const d = realpathSync(await mkdtemp(path.join(tmpdir(), "imp-gguf-")));
  const cad = (s: string) => { const b = Buffer.from(s); const l = Buffer.alloc(8); l.writeBigUInt64LE(BigInt(b.length)); return Buffer.concat([l, b]); };
  const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
  const u64 = (n: number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const buf = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(0), u64(1), cad("general.name"), u32(8), cad("x".repeat(500_000))]);
  await writeFile(path.join(d, "g.gguf"), buf);
  const cab = await leerCabeceraGguf(path.join(d, "g.gguf"));
  assert.ok((cab.nombre ?? "").length < 70_000);
  assert.match(cab.nombre ?? "", /truncado/);
  await rm(d, { recursive: true });
});
