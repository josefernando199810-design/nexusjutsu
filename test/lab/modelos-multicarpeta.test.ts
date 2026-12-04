// Pruebas de la biblioteca universal de modelos (varias carpetas, clases, firmas, workflows, escaneo con límites) con
// cabeceras SINTÉTICAS safetensors/GGUF generadas aquí, carpetas temporales, enlaces simbólicos, FIFO y JSON malicioso.
// SIMULADO: ningún archivo es un modelo real; las firmas por nombres de tensores se prueban solo contra estas cabeceras.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { leerCabecera } from "../../lib/lab/modelos/cabeceras.ts";
import { clasificar } from "../../lib/lab/modelos/clasificar.ts";
import { cargarFirmasUsuario, validarFirmasUsuario, MAX_BYTES_FIRMAS } from "../../lib/lab/modelos/firmas.ts";
import { escanearInventario } from "../../lib/lab/modelos/inventario.ts";
import { combinarRaices, validarListaRaices, validarRaiz } from "../../lib/lab/modelos/raices.ts";
import { clasificarUniversal, type ClasificacionUniversal } from "../../lib/lab/modelos/universal.ts";
import { inspeccionarWorkflow, leerWorkflow } from "../../lib/lab/modelos/workflows.ts";
import { crearServicios, type Servicios } from "../../lib/lab/app/servicios.ts";
import { crearAplicacion } from "../../lib/lab/app/servidor.ts";
import { guardarRaicesAdicionales, raicesEfectivas, tablaRecursos } from "../../lib/lab/app/paginas/modelos.ts";
import { escribirGguf, escribirSafetensors, kvCadena, kvU32, dirTemporal, type TensorDef } from "./modelos-ayuda.ts";

const esPosix = process.platform !== "win32";
const t = (nombre: string, shape: number[] = [4, 4], dtype = "F16"): TensorDef => ({ nombre, dtype, shape });

async function universal(ruta: string, firmas?: Parameters<typeof clasificarUniversal>[2]["firmasUsuario"]): Promise<ClasificacionUniversal> {
  const l = await leerCabecera(ruta);
  return clasificarUniversal(l, clasificar(l), { ruta, firmasUsuario: firmas });
}
// Wan 14B mínimo (estructura blocks.N.self_attn/cross_attn con dimensión 5120).
const wanBase = (extra: TensorDef[] = []): TensorDef[] => [
  t("blocks.0.self_attn.q.weight", [5120, 5120]), t("blocks.0.self_attn.k.weight", [5120, 5120]), t("blocks.0.self_attn.v.weight", [5120, 5120]), t("blocks.0.self_attn.o.weight", [5120, 5120]),
  t("blocks.0.cross_attn.q.weight", [5120, 5120]), t("patch_embedding.weight", [5120, 16, 1, 2, 2]), t("text_embedding.0.weight", [5120, 4096]), ...extra,
];

test("raíces: se rechazan relativas, UNC, «C:foo», NUL, inexistentes, archivos y la raíz del disco; enlaces se resuelven con realpath", async () => {
  const dir = await realpath(await dirTemporal());
  await mkdir(join(dir, "real"));
  await writeFile(join(dir, "archivo.txt"), "x");
  for (const mala of ["", "relativa/x", "C:foo", "C:", "\\\\servidor\\share", "//servidor/share", "\\\\?\\C:\\x", join(dir, "no-existe"), join(dir, "archivo.txt"), `${dir}\0/x`, "/", `${dir}/real/../real`, "x".repeat(400)]) {
    assert.equal((await validarRaiz(mala)).ok, false, `debía rechazar ${JSON.stringify(mala.slice(0, 30))}`);
  }
  assert.equal((await validarRaiz(7)).ok, false);
  const ok = await validarRaiz(join(dir, "real"));
  assert.ok(ok.ok && ok.real === join(dir, "real"));
  if (esPosix) {
    await symlink(join(dir, "real"), join(dir, "enlace"));
    const e = await validarRaiz(join(dir, "enlace"));
    assert.ok(e.ok && e.real === join(dir, "real"), "el enlace se resuelve a su destino real");
  }
  // Reglas de Windows aplicadas desde Linux (sintaxis): UNC, dispositivo, flujo alternativo y nombres reservados.
  for (const w of ["\\\\srv\\c$", "C:modelos", "D:\\lora\\..\\x", "D:\\lora\\CON", "D:\\lora:flujo"]) assert.equal((await validarRaiz(w, "win32")).ok, false, w);
  const lista = await validarListaRaices(`${join(dir, "real")}\n\n  C:foo \n${join(dir, "real")}\n//x/y`);
  assert.deepEqual(lista.validas, [join(dir, "real")]);
  assert.equal(lista.errores.length, 2);
  assert.deepEqual(combinarRaices("/a", ["/b", "/a", "", " /c "]), ["/a", "/b", "/c"], "la clave antigua es la primera raíz");
  assert.deepEqual(combinarRaices(null, []), []);
});

test("clasificación universal: clases, cuantización, evidencia y variantes con archivos sintéticos", async () => {
  const dir = await dirTemporal();
  // Wan 14B T2V con módulos VACE → modelo de vídeo + variante VACE por tensores.
  await escribirSafetensors(join(dir, "wan2.1_vace_14B_fp16.safetensors"), wanBase([t("vace_blocks.0.after_proj.weight", [5120, 5120]), t("vace_patch_embedding.weight", [5120, 96, 1, 2, 2])]));
  const vace = await universal(join(dir, "wan2.1_vace_14B_fp16.safetensors"));
  assert.equal(vace.clase, "modelo-video");
  assert.ok(vace.familia.id?.startsWith("wan"));
  assert.equal(vace.familia.verificado, false, "ninguna familia integrada está verificada");
  const v = vace.variantes.find((x) => x.id === "wan-vace");
  assert.ok(v); assert.equal(v.evidencia, "nombres de tensores"); assert.equal(v.verificado, false);
  assert.equal(vace.cuantizacion.etiqueta, "fp16");
  assert.ok(vace.dependencias.some((d) => /umT5/.test(d)), "dependencias de Wan");
  // Wan Animate (tensores) y el mismo Wan SIN esas capas: no aparece Animate.
  await escribirSafetensors(join(dir, "anim.safetensors"), wanBase([t("face_adapter.fuser_blocks.0.k.weight", [64, 64]), t("pose_patch_embedding.weight", [5120, 16, 1, 2, 2])]));
  assert.ok((await universal(join(dir, "anim.safetensors"))).variantes.some((x) => x.id === "wan-animate"));
  await escribirSafetensors(join(dir, "wan-plano.safetensors"), wanBase());
  assert.equal((await universal(join(dir, "wan-plano.safetensors"))).variantes.length, 0);
  // Krea: misma arquitectura FLUX.1; la variante solo sale del nombre → evidencia débil, y SIN nombre no aparece.
  const flux: TensorDef[] = [t("double_blocks.0.img_attn.qkv.weight", [9216, 3072]), t("single_blocks.0.linear1.weight", [21504, 3072]), t("img_in.weight", [3072, 64]), t("guidance_in.in_layer.weight", [3072, 256])];
  await escribirSafetensors(join(dir, "flux1-krea-dev_fp8.safetensors"), flux);
  await escribirSafetensors(join(dir, "modelo.safetensors"), flux);
  const krea = await universal(join(dir, "flux1-krea-dev_fp8.safetensors"));
  assert.equal(krea.familia.id, "flux1"); assert.equal(krea.familia.evidencia, "nombres de tensores");
  assert.equal(krea.variantes.find((x) => x.id === "flux-krea")?.evidencia, "solo nombre de archivo (débil)");
  assert.ok(krea.avisos.some((a) => /débiles/.test(a)));
  assert.equal((await universal(join(dir, "modelo.safetensors"))).variantes.length, 0);
  // Checkpoint SDXL completo (con VAE y codificadores) → checkpoint, no «modelo de imagen».
  await escribirSafetensors(join(dir, "ilustrado.safetensors"), [
    t("model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight", [640, 2048]), t("model.diffusion_model.output_blocks.0.0.in_layers.0.weight", [4]), t("model.diffusion_model.middle_block.0.in_layers.0.weight", [4]),
    t("model.diffusion_model.label_emb.0.0.weight", [1280, 2816]), t("first_stage_model.decoder.conv_in.weight", [512, 4, 3, 3]), t("first_stage_model.encoder.conv_in.weight", [128, 3, 3, 3]),
    t("conditioner.embedders.1.model.token_embedding.weight", [49408, 1280]),
  ], { "modelspec.architecture": "stable-diffusion-xl-v1-base", "modelspec.title": "Illustrious test" });
  const ck = await universal(join(dir, "ilustrado.safetensors"));
  assert.equal(ck.clase, "checkpoint");
  assert.ok(ck.familia.id?.startsWith("sdxl"));
  assert.ok(ck.variantes.some((x) => x.id === "illustrious"), "IllustriousXL por nombre/metadatos sobre SDXL");
  // LoRA con nombre LightX2V → LoRA + variante débil; el mismo nombre en un modelo completo NO es un LoRA de destilación.
  await escribirSafetensors(join(dir, "lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors"), [t("diffusion_model.blocks.0.self_attn.q.lora_down.weight", [64, 5120]), t("diffusion_model.blocks.0.self_attn.q.lora_up.weight", [5120, 64]), t("diffusion_model.blocks.0.cross_attn.k.lora_down.weight", [64, 5120]), t("diffusion_model.blocks.0.cross_attn.k.lora_up.weight", [5120, 64])]);
  const lx = await universal(join(dir, "lightx2v_I2V_14B_480p_cfg_step_distill_rank64_bf16.safetensors"));
  assert.equal(lx.clase, "lora");
  assert.equal(lx.variantes.find((x) => x.id === "lightx2v")?.evidencia, "solo nombre de archivo (débil)");
  await escribirSafetensors(join(dir, "lightning-completo.safetensors"), flux);
  assert.ok(!(await universal(join(dir, "lightning-completo.safetensors"))).variantes.some((x) => x.id === "lightx2v"));
  // Desconocido por tensores pero con nombre de restaurador: clase solo por nombre (pista débil, revisar).
  await escribirSafetensors(join(dir, "seedvr2_ema_3b_fp16.safetensors"), [t("raro.weight", [4, 4])]);
  const sv = await universal(join(dir, "seedvr2_ema_3b_fp16.safetensors"));
  assert.equal(sv.clase, "restaurador"); assert.equal(sv.evidenciaClase, "solo nombre de archivo (débil)"); assert.equal(sv.soloPistaDebil, true); assert.equal(sv.familia.verificado, false);
  // …pero un nombre NO pisa la evidencia de tensores: un FLUX llamado «rife» sigue siendo modelo de imagen.
  await escribirSafetensors(join(dir, "rife-engañoso.safetensors"), flux);
  assert.equal((await universal(join(dir, "rife-engañoso.safetensors"))).clase, "modelo-imagen");
  // Pickle: no se abre; solo nombre/tamaño (RIFE .pth → restaurador por nombre, débil, con aviso explícito).
  await writeFile(join(dir, "rife49.pth"), Buffer.from([0x80, 0x02, 0x7d, 0x71, 0, 0, 0, 0, 0, 0, 0]));
  const rife = await universal(join(dir, "rife49.pth"));
  assert.equal(rife.clase, "restaurador"); assert.equal(rife.soloPistaDebil, true);
  assert.ok(rife.avisos.some((a) => /no se abre: formato inseguro/i.test(a)));
  assert.equal(rife.cuantizacion.etiqueta, "no se abre");
  await writeFile(join(dir, "algo.ckpt"), "PK\x03\x04 pickle");
  const raro = await universal(join(dir, "algo.ckpt"));
  assert.equal(raro.clase, "desconocido"); assert.equal(raro.evidenciaClase, "formato inseguro: no se abre");
  // Carpeta de audio (débil) y GGUF: LLM local con cuantización Qx; no-LLM sin tensores de LLM queda desconocido.
  await mkdir(join(dir, "audio_encoders"));
  await escribirSafetensors(join(dir, "audio_encoders", "wav2vec2_large.safetensors"), [t("x.weight")]);
  assert.equal((await universal(join(dir, "audio_encoders", "wav2vec2_large.safetensors"))).clase, "audio");
  await escribirGguf(join(dir, "qwen3-8b-q4_k_m.gguf"), [kvCadena("general.architecture", "qwen3"), kvU32("general.file_type", 15)], [{ nombre: "token_embd.weight", dims: [4096, 151936], tipo: 12 }, { nombre: "blk.0.attn_q.weight", dims: [4096, 4096], tipo: 12 }, { nombre: "output_norm.weight", dims: [4096], tipo: 0 }]);
  const llm = await universal(join(dir, "qwen3-8b-q4_k_m.gguf"));
  assert.equal(llm.clase, "asistente-local"); assert.equal(llm.cuantizacion.etiqueta, "GGUF Q4_K_M"); assert.equal(llm.familia.verificado, false);
  // fp8 / int8 por dtype dominante.
  await escribirSafetensors(join(dir, "q8.safetensors"), [t("blocks.0.self_attn.q.weight", [64, 64], "F8_E4M3"), t("blocks.0.cross_attn.q.weight", [64, 64], "F8_E4M3")]);
  assert.equal((await universal(join(dir, "q8.safetensors"))).cuantizacion.etiqueta, "fp8");
});

test("firmas del usuario: válidas amplían la clasificación; evidencia derivada y verificado solo con sha256Prueba", async () => {
  const dir = await dirTemporal();
  const ruta = join(dir, "firmas-modelos.json");
  const sha = "a".repeat(64);
  await writeFile(ruta, JSON.stringify({ version: 1, firmas: [
    { id: "mi-video", etiqueta: "Mi modelo de vídeo", clase: "modelo-video", tensorAlguno: ["mi_capa_rara."], nombreContiene: ["MiVideo"] },
    { id: "otro-debil", etiqueta: "Otro (nombre)", clase: "audio", nombreContiene: ["zumbido"], sha256Prueba: sha },
  ] }));
  const carga = await cargarFirmasUsuario(ruta);
  assert.deepEqual(carga.errores, []); assert.equal(carga.firmas.length, 2);
  assert.equal(carga.firmas[0].evidencia, "nombres de tensores"); assert.equal(carga.firmas[0].verificado, false);
  assert.equal(carga.firmas[1].evidencia, "solo nombre de archivo (débil)"); assert.equal(carga.firmas[1].verificado, true);
  await escribirSafetensors(join(dir, "mivideo-x.safetensors"), [t("mi_capa_rara.weight")]);
  const u = await universal(join(dir, "mivideo-x.safetensors"), carga.firmas);
  assert.equal(u.clase, "modelo-video"); assert.ok(u.variantes.some((x) => x.id === "mi-video" && x.origen === "usuario"));
  // Sin la firma, ese archivo sigue siendo desconocido: nada se «inventa».
  assert.equal((await universal(join(dir, "mivideo-x.safetensors"))).clase, "desconocido");
  // Archivo inexistente: sin firmas y sin error.
  assert.deepEqual(await cargarFirmasUsuario(join(dir, "no-existe.json")), { existe: false, firmas: [], errores: [] });
});

test("firmas del usuario: JSON malicioso o inválido se rechaza ENTERO, sin lanzar y sin contaminar prototipos", async () => {
  const dir = await dirTemporal();
  const casos: [string, unknown][] = [
    ["raíz no objeto", []],
    ["clave desconocida en la raíz", { version: 1, firmas: [], extra: 1 }],
    ["versión", { version: 2, firmas: [] }],
    ["firmas no lista", { version: 1, firmas: {} }],
    ["clave desconocida (regex)", { version: 1, firmas: [{ id: "a", etiqueta: "A", nombreRegex: "(a+)+$", nombreContiene: ["a"] }] }],
    ["sin criterios", { version: 1, firmas: [{ id: "a", etiqueta: "A" }] }],
    ["id inválido", { version: 1, firmas: [{ id: "../x", etiqueta: "A", nombreContiene: ["a"] }] }],
    ["id repetido", { version: 1, firmas: [{ id: "a", etiqueta: "A", nombreContiene: ["a"] }, { id: "a", etiqueta: "B", nombreContiene: ["b"] }] }],
    ["id de firma integrada", { version: 1, firmas: [{ id: "rife", etiqueta: "A", nombreContiene: ["a"] }] }],
    ["clase inventada", { version: 1, firmas: [{ id: "a", etiqueta: "A", clase: "root", nombreContiene: ["a"] }] }],
    ["clase workflow", { version: 1, firmas: [{ id: "a", etiqueta: "A", clase: "workflow", nombreContiene: ["a"] }] }],
    ["control en texto", { version: 1, firmas: [{ id: "a", etiqueta: "A\u0000B", nombreContiene: ["a"] }] }],
    ["lista enorme", { version: 1, firmas: [{ id: "a", etiqueta: "A", nombreContiene: Array.from({ length: 21 }, (_, i) => `x${i}`) }] }],
    ["elemento no texto", { version: 1, firmas: [{ id: "a", etiqueta: "A", tensorAlguno: [{ toString: 1 }] }] }],
    ["sha mal formado", { version: 1, firmas: [{ id: "a", etiqueta: "A", nombreContiene: ["a"], sha256Prueba: "zz" }] }],
  ];
  for (const [nombre, datos] of casos) {
    const r = validarFirmasUsuario(datos);
    assert.deepEqual(r.firmas, [], nombre); assert.ok(r.errores.length > 0, nombre);
  }
  // «__proto__» como clave propia (JSON.parse la crea como propiedad propia): se rechaza y Object.prototype queda intacto.
  await writeFile(join(dir, "proto.json"), '{"version":1,"firmas":[{"id":"a","etiqueta":"A","nombreContiene":["a"],"__proto__":{"clase":"audio","polluted":true}}]}');
  const p = await cargarFirmasUsuario(join(dir, "proto.json"));
  assert.deepEqual(p.firmas, []); assert.ok(p.errores.length);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  // Demasiadas firmas, JSON roto, archivo gigante y un FIFO en lugar del archivo (no se cuelga).
  assert.equal(validarFirmasUsuario({ version: 1, firmas: Array.from({ length: 201 }, (_, i) => ({ id: `f${i}`, etiqueta: "x", nombreContiene: ["x"] })) }).firmas.length, 0);
  await writeFile(join(dir, "roto.json"), "{no es json");
  assert.match((await cargarFirmasUsuario(join(dir, "roto.json"))).errores[0], /JSON/);
  await writeFile(join(dir, "grande.json"), Buffer.alloc(MAX_BYTES_FIRMAS + 1, 0x20));
  assert.match((await cargarFirmasUsuario(join(dir, "grande.json"))).errores[0], /demasiado grande/);
  if (esPosix) {
    execFileSync("mkfifo", [join(dir, "fifo.json")]);
    const f = await cargarFirmasUsuario(join(dir, "fifo.json"));
    assert.deepEqual(f.firmas, []); assert.ok(f.errores.length);
  }
});

test("workflows: se distingue formato UI y API sin ejecutar nada; JSON ajeno se ignora; FIFO no bloquea", async () => {
  const ui = { last_node_id: 3, nodes: [{ id: 1, type: "CheckpointLoaderSimple", widgets_values: ["sdxl.safetensors"] }, { id: 2, type: "KSampler", widgets_values: [1, "fixed"] }], links: [] };
  const api = { "3": { class_type: "KSampler", inputs: { seed: 1 } }, "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "flux.safetensors" } }, "5": { class_type: "LoraLoader", inputs: { lora_name: "estilo.safetensors", model: ["4", 0] } } };
  const a = inspeccionarWorkflow(ui);
  assert.equal(a.formato, "ui"); assert.equal(a.nNodos, 2); assert.deepEqual(a.modelosReferenciados, ["sdxl.safetensors"]); assert.deepEqual(a.tiposNodos, ["CheckpointLoaderSimple", "KSampler"]);
  const b = inspeccionarWorkflow(api);
  assert.equal(b.formato, "api"); assert.deepEqual(b.modelosReferenciados, ["estilo.safetensors", "flux.safetensors"]);
  for (const ajeno of [{ model_type: "x", hidden_size: 4 }, [], "texto", null, 7, { nodes: [] }, { "1": { class_type: "A", inputs: {} }, "2": { otra: 1 } }]) assert.equal(inspeccionarWorkflow(ajeno).formato, "no-workflow");
  const dir = await dirTemporal();
  await writeFile(join(dir, "ui.json"), JSON.stringify(ui));
  await writeFile(join(dir, "mal.json"), "{");
  assert.equal((await leerWorkflow(join(dir, "ui.json")))?.formato, "ui");
  assert.equal(await leerWorkflow(join(dir, "mal.json")), null);
  assert.equal(await leerWorkflow(join(dir, "no-existe.json")), null);
  if (esPosix) { execFileSync("mkfifo", [join(dir, "tuberia.json")]); assert.equal(await leerWorkflow(join(dir, "tuberia.json")), null); }
});

test("inventario multicarpeta: dos raíces, enlace a destino ajeno se omite, FIFO no cuelga, límites de tiempo y cancelación", async () => {
  const base = await realpath(await dirTemporal());
  const a = join(base, "lora"), b = join(base, "comfy", "models", "vae"), fuera = join(base, "fuera");
  for (const d of [a, b, fuera]) await mkdir(d, { recursive: true });
  await escribirSafetensors(join(a, "estilo.safetensors"), [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight", [16, 640]), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight", [640, 16])]);
  await escribirSafetensors(join(b, "ae.safetensors"), [t("decoder.conv_in.weight", [512, 16, 3, 3]), t("encoder.conv_in.weight", [128, 3, 3, 3]), t("decoder.up.0.block.0.conv1.weight", [4]), t("encoder.down.0.block.0.conv1.weight", [4])]);
  await escribirSafetensors(join(fuera, "secreto.safetensors"), [t("x.weight")]);
  await writeFile(join(a, "workflow.json"), JSON.stringify({ nodes: [{ id: 1, type: "KSampler" }] }));
  await writeFile(join(a, "config.json"), JSON.stringify({ hidden: 1 }));
  if (esPosix) {
    await symlink(join(fuera, "secreto.safetensors"), join(a, "enlace-fuera.safetensors"));
    await symlink(fuera, join(a, "carpeta-fuera"));
    execFileSync("mkfifo", [join(a, "tuberia.safetensors")]);
  }
  const wf: string[] = [];
  const r = await escanearInventario({ raices: [a, b, "relativa/x", join(base, "no-existe")], hash: "ninguno", procesadorExtra: { extensiones: [".json"], procesar: async (i) => { wf.push(i.real); } },
    enriquecer: ({ ruta, lectura, clasificacion }) => clasificarUniversal(lectura, clasificacion, { ruta }).clase });
  assert.deepEqual(r.entradas.map((e) => e.ruta).sort(), [join(a, "estilo.safetensors"), join(b, "ae.safetensors")].sort());
  assert.deepEqual(r.entradas.map((e) => [e.raiz, e.extra]).sort(), [[a, "lora"], [b, "vae"]].sort());
  assert.ok(r.entradas.every((e) => e.mtimeMs > 0));
  assert.equal(r.avisos.filter((x) => /Raíz/.test(x)).length, 2, "raíz relativa e inexistente avisadas, sin abortar");
  assert.equal(wf.length, 2, "los .json de las raíces llegan al procesador extra (workflow.json y config.json)");
  if (esPosix) assert.ok(r.omitidos.some((o) => /fuera de las raíces/.test(o.motivo)), "el enlace a un destino ajeno no se sigue");
  assert.ok(!r.entradas.some((e) => e.ruta.includes("secreto")));
  // Tiempo agotado y cancelación: conservan lo visto y lo declaran.
  const t0 = await escanearInventario({ raices: [a, b], hash: "ninguno", tiempoMaxMs: -1 });
  assert.equal(t0.tiempoAgotado, true); assert.equal(t0.entradas.length, 0); assert.ok(t0.avisos.some((x) => /tiempo máximo/.test(x)));
  const ctrl = new AbortController(); ctrl.abort();
  const c0 = await escanearInventario({ raices: [a, b], hash: "ninguno", signal: ctrl.signal });
  assert.equal(c0.cancelado, true); assert.equal(c0.tiempoAgotado, false);
  const lim = await escanearInventario({ raices: [a, b], hash: "ninguno", maxArchivos: 1 });
  assert.equal(lim.truncado, true); assert.equal(lim.entradas.length, 1);
  const prof = await escanearInventario({ raices: [base], hash: "ninguno", profundidadMax: 0 });
  assert.equal(prof.entradas.length, 0); assert.ok(prof.omitidos.some((o) => /profundidad/.test(o.motivo)));
});

// ---------- pantalla Modelos (REAL en disco) ----------
async function arrancar(datos: string) {
  const s = await crearServicios({ datos, motor: { cacheMs: 0 } });
  const app = crearAplicacion(s, { registro: () => {} });
  const srv = await app.escuchar(0);
  return { s, base: `http://127.0.0.1:${(srv.address() as { port: number }).port}`, cerrar: () => new Promise<void>((r) => srv.close(() => r())) };
}
async function sesion(s: Servicios, nombre: string, rol: "admin" | "guest") {
  await s.sesiones.crearUsuario({ nombre, rol, contrasena: "contrasena-larga-1" });
  const { token } = await s.sesiones.entrar(nombre, "contrasena-larga-1");
  return { cookie: `nx_sesion=${encodeURIComponent(token)}`, csrf: (await s.sesiones.deToken(token))!.csrf };
}
type U = { cookie: string; csrf: string };
const get = (base: string, u: U, ruta: string) => fetch(base + ruta, { headers: { cookie: u.cookie }, redirect: "manual" });
const post = (base: string, u: U, ruta: string, datos: Record<string, string> = {}) => {
  const f = new URLSearchParams({ _csrf: u.csrf, ...datos });
  return fetch(base + ruta, { method: "POST", headers: { cookie: u.cookie, "content-type": "application/x-www-form-urlencoded" }, body: f, redirect: "manual" });
};
async function esperarHash(base: string, u: U) {
  const fin = Date.now() + 8000;
  for (;;) {
    const e = (await (await get(base, u, "/api/modelos/estado")).json()) as { activo: boolean; pendientes: number };
    if (!e.activo && e.pendientes === 0) return;
    if (Date.now() > fin) throw new Error("el hash no terminó");
    await new Promise((r) => setTimeout(r, 30));
  }
}

test("REAL: pantalla Modelos con varias raíces (clave antigua + adicionales), clases, workflow, firmas propias, filtros y permisos", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-mc-datos-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-mc-raices-")));
  const principal = join(base, "principal"), lora = join(base, "lora"), enc = join(base, "text_encoders");
  for (const d of [principal, lora, enc]) await mkdir(d, { recursive: true });
  const flux: TensorDef[] = [t("double_blocks.0.img_attn.qkv.weight", [9216, 3072]), t("single_blocks.0.linear1.weight", [21504, 3072]), t("img_in.weight", [3072, 64])];
  await escribirSafetensors(join(principal, "flux1-krea.safetensors"), flux);
  await escribirSafetensors(join(lora, "copia-a.safetensors"), [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight", [16, 640]), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight", [640, 16])]);
  await escribirSafetensors(join(enc, "copia-b.safetensors"), [t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_down.weight", [16, 640]), t("lora_unet_input_blocks_4_1_transformer_blocks_1_attn1_to_k.lora_up.weight", [640, 16])]);
  await escribirSafetensors(join(enc, "mivideo.safetensors"), [t("mi_capa_rara.weight")]);
  await writeFile(join(enc, "viejo.pth"), Buffer.from([0x80, 0x02, 0x7d, 0x71, 0, 0, 0, 0, 0, 0, 0]));
  await writeFile(join(lora, "flujo.json"), JSON.stringify({ "3": { class_type: "KSampler", inputs: {} }, "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "flux1-krea.safetensors" } } }));
  await writeFile(join(datos, "firmas-modelos.json"), JSON.stringify({ version: 1, firmas: [{ id: "mi-video", etiqueta: "Mi modelo de vídeo", clase: "modelo-video", tensorAlguno: ["mi_capa_rara."] }] }));
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    const inv = await sesion(a.s, "invitado", "guest");
    await a.s.guardarAjustes({ carpetaModelos: principal });
    // Configuración: solo el admin guarda carpetas; las inválidas se avisan y no se guardan.
    assert.equal((await post(a.base, inv, "/configuracion", { comfyUrl: "http://127.0.0.1:8188", llmUrl: "http://127.0.0.1:8080", perfil: "automatico", carpetasModelosExtra: lora })).status, 303);
    assert.deepEqual(await raicesEfectivas(a.s), [principal], "un invitado no puede cambiar las carpetas");
    const g = await post(a.base, admin, "/configuracion", { comfyUrl: "http://127.0.0.1:8188", llmUrl: "http://127.0.0.1:8080", llmModelo: "", perfil: "automatico", carpetaModelos: principal, carpetasModelosExtra: `${lora}\n${enc}\nC:foo\n//red/x` });
    assert.equal(g.status, 303);
    assert.deepEqual(await raicesEfectivas(a.s), [principal, lora, enc], "la clave antigua es la primera raíz; las inválidas no se guardan");
    assert.match(await (await get(a.base, admin, "/configuracion")).text(), /carpetasModelosExtra/);
    assert.doesNotMatch(await (await get(a.base, inv, "/configuracion")).text(), /nx-mc-raices/, "un invitado no ve las rutas");
    // Escaneo de las tres raíces.
    assert.equal((await post(a.base, inv, "/modelos/escanear")).status, 404);
    assert.equal((await post(a.base, inv, "/modelos/escanear/cancelar")).status, 404);
    assert.equal((await post(a.base, inv, "/modelos/hash-candidatos")).status, 404);
    assert.equal((await post(a.base, admin, "/modelos/escanear")).status, 303);
    await esperarHash(a.base, admin);
    const filas = await tablaRecursos(a.s).list();
    const por = (n: string) => filas.find((f) => f.nombreArchivo === n)!;
    assert.equal(filas.length, 6);
    assert.equal(por("flux1-krea.safetensors").raiz, principal); assert.equal(por("copia-a.safetensors").raiz, lora); assert.equal(por("copia-b.safetensors").raiz, enc);
    assert.equal(por("flux1-krea.safetensors").clase, "modelo-imagen"); assert.equal(por("flux1-krea.safetensors").familiaId, "flux1");
    assert.equal(por("flux1-krea.safetensors").variantes?.[0].evidencia, "solo nombre de archivo (débil)");
    assert.equal(por("copia-a.safetensors").clase, "lora");
    assert.equal(por("mivideo.safetensors").clase, "modelo-video", "firma del usuario aplicada"); assert.equal(por("mivideo.safetensors").kind, "diffusion-video");
    assert.equal(por("flujo.json").clase, "workflow"); assert.equal(por("flujo.json").kind, "workflow"); assert.equal(por("flujo.json").workflow?.formato, "api");
    assert.ok(por("viejo.pth").rechazado && por("viejo.pth").usage === "incompatible" && por("viejo.pth").sha256Calculado === null, "pickle: no se abre ni se hashea");
    assert.equal(por("copia-a.safetensors").sha256Calculado, por("copia-b.safetensors").sha256Calculado, "duplicado entre raíces distintas detectado por SHA-256");
    assert.equal(por("flux1-krea.safetensors").inventory, "instalado", "instalado ≠ verificado");
    // Pantalla: raíces, clases, filtros, duplicados.
    const h = await (await get(a.base, admin, "/modelos")).text();
    for (const x of [/Volver a escanear/, /Carpetas de modelos autorizadas/, /Instalado no es verificado/, /Duplicados \(1 confirmados/, /Modelo de imagen/, /LoRA \/ LyCORIS/, /Workflow JSON/, /solo nombre de archivo \(débil\)/, /Firmas propias[\s\S]*1 cargadas/]) assert.match(h, x);
    const cat = async (q: string) => (await (await get(a.base, admin, `/modelos${q}`)).text()).match(/Catálogo \((\d+) de (\d+)\)/)?.slice(1).map(Number);
    assert.deepEqual(await cat("?clase=lora"), [2, 6]);
    assert.deepEqual(await cat("?raiz=2"), [3, 6], "carpeta text_encoders: copia-b, mivideo y viejo.pth");
    assert.deepEqual(await cat("?inv=verificado"), [0, 6]);
    assert.deepEqual(await cat("?dup=1"), [2, 6]);
    assert.deepEqual(await cat("?clase=workflow&q=flujo"), [1, 6]);
    assert.equal((await get(a.base, admin, "/modelos?raiz=99&clase=x&inv=y")).status, 200, "filtros hostiles no rompen la página");
    const ficha = await (await get(a.base, admin, `/modelos/${por("flux1-krea.safetensors").id}`)).text();
    assert.match(ficha, /Clasificación universal/); assert.match(ficha, /Sin verificar con archivo real/); assert.match(ficha, /Análisis detallado/);
    // Cancelar sin escaneo en marcha: aviso, no error. Reescaneo sin cambios no duplica.
    assert.equal((await post(a.base, admin, "/modelos/escanear/cancelar")).status, 303);
    await post(a.base, admin, "/modelos/escanear"); await esperarHash(a.base, admin);
    assert.equal((await tablaRecursos(a.s).list()).length, 6);
  } finally { await a.cerrar(); }
});

test("REAL: firmas del usuario inválidas se ignoran con aviso; una raíz que deja de existir no tumba el escaneo de las demás", async () => {
  const datos = await mkdtemp(join(tmpdir(), "nx-mc-datos2-"));
  const base = await realpath(await mkdtemp(join(tmpdir(), "nx-mc-raices2-")));
  const bueno = join(base, "bueno"), efimero = join(base, "efimero");
  await mkdir(bueno); await mkdir(efimero);
  await escribirSafetensors(join(bueno, "a.safetensors"), [t("raro.weight")]);
  await writeFile(join(datos, "firmas-modelos.json"), '{"version":1,"firmas":[{"id":"x","etiqueta":"X","nombreContiene":["a"],"__proto__":{"clase":"audio"}}]}');
  const a = await arrancar(datos);
  try {
    const admin = await sesion(a.s, "admin", "admin");
    await a.s.guardarAjustes({ carpetaModelos: bueno });
    await guardarRaicesAdicionales(a.s, efimero);
    await (await import("node:fs/promises")).rm(efimero, { recursive: true });
    assert.equal((await post(a.base, admin, "/modelos/escanear")).status, 303);
    await esperarHash(a.base, admin);
    const filas = await tablaRecursos(a.s).list();
    assert.equal(filas.length, 1); assert.equal(filas[0].clase, "desconocido", "la firma maliciosa no se aplicó");
    const h = await (await get(a.base, admin, "/modelos")).text();
    assert.match(h, /Archivo rechazado/); assert.match(h, /No válida/);
  } finally { await a.cerrar(); }
});
