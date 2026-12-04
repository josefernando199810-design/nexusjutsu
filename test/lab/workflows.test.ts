// Pruebas SIMULADAS (esquema object_info de prueba, almacenes en memoria). No usan ComfyUI, GPU ni modelos reales.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { analizarWorkflow, detectFormat } from "../../lib/lab/workflows/formato.ts";
import { validarWorkflow, type EsquemaNodos } from "../../lib/lab/workflows/validar.ts";
import { canonicalHash, crearAlmacenMemoria, crearBiblioteca, crearDirectorioArchivos, type Archivos, type EntradaImportar, type VersionFila, type WorkflowFila } from "../../lib/lab/workflows/biblioteca.ts";
import { armarCandidatos, chooseStrategy, crearRegistro, type EjecucionFila } from "../../lib/lab/workflows/aprendizaje.ts";

const ESQUEMA: EsquemaNodos = {
  CheckpointLoaderSimple: { input: { required: { ckpt_name: [["a.safetensors", "b.safetensors"]] } }, output: ["MODEL", "CLIP", "VAE"] },
  LoraLoader: { input: { required: { model: ["MODEL"], clip: ["CLIP"], lora_name: [["l1.safetensors"]], strength_model: ["FLOAT", {}] } }, output: ["MODEL", "CLIP"] },
  CLIPTextEncode: { input: { required: { text: ["STRING", {}], clip: ["CLIP"] } }, output: ["CONDITIONING"] },
  KSampler: { input: { required: { model: ["MODEL"], positive: ["CONDITIONING"], negative: ["CONDITIONING"], seed: ["INT", {}], sampler_name: [["euler", "ddim"]] } }, output: ["LATENT"] },
  VAEDecode: { input: { required: { samples: ["LATENT"], vae: ["VAE"] } }, output: ["IMAGE"] },
  SaveImage: { input: { required: { images: ["IMAGE"], filename_prefix: ["STRING", {}] } }, output: [], output_node: true },
  Extra: { input: { required: {} }, output: ["IMAGE"], python_module: "custom_nodes.extra" },
};

function grafo(): Record<string, any> {
  return {
    "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "a.safetensors" } },
    "2": { class_type: "LoraLoader", inputs: { model: ["1", 0], clip: ["1", 1], lora_name: "l1.safetensors", strength_model: 1 } },
    "3": { class_type: "CLIPTextEncode", inputs: { text: "un gato", clip: ["2", 1] } },
    "4": { class_type: "CLIPTextEncode", inputs: { text: "", clip: ["2", 1] } },
    "5": { class_type: "KSampler", inputs: { model: ["2", 0], positive: ["3", 0], negative: ["4", 0], seed: 1, sampler_name: "euler" } },
    "6": { class_type: "VAEDecode", inputs: { samples: ["5", 0], vae: ["1", 2] } },
    "7": { class_type: "SaveImage", inputs: { images: ["6", 0], filename_prefix: "salida" } },
  };
}
const codigos = (g: unknown) => validarWorkflow(g, ESQUEMA).incidencias.map((i) => i.codigo);

test("detectFormat distingue visual, api y desconocido", () => {
  assert.equal(detectFormat({ nodes: [], links: [] }), "visual");
  assert.equal(detectFormat(grafo()), "api");
  assert.equal(detectFormat({}), "desconocido");
  assert.equal(detectFormat([1]), "desconocido");
  assert.equal(detectFormat({ "1": { class_type: "X" } }), "desconocido");
});

test("analizarWorkflow: malformado, enorme, profundo y prototipo contaminado", () => {
  assert.equal(analizarWorkflow("{no json").ok, false);
  assert.equal(analizarWorkflow('{"__proto__": {"x": 1}}').ok, false);
  assert.equal(analizarWorkflow('{"1":{"class_type":"A","inputs":{"constructor":1}}}').ok, false);
  assert.equal(analizarWorkflow(JSON.stringify(grafo()), { maxBytes: 50, maxNodos: 10, maxProfundidad: 10, maxValores: 1000 }).ok, false);
  const profundo = "[".repeat(200) + "]".repeat(200);
  assert.equal(analizarWorkflow(profundo).ok, false);
  const muchos = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [String(i), { class_type: "A", inputs: {} }]));
  assert.equal(analizarWorkflow(JSON.stringify(muchos), { maxBytes: 1e6, maxNodos: 5, maxProfundidad: 10, maxValores: 1e6 }).ok, false);
  const objeto = JSON.parse('{"nodes":[],"links":[],"__proto__":{"a":1}}');
  assert.equal(analizarWorkflow(objeto).ok, false);
  const bueno = analizarWorkflow(JSON.stringify(grafo()));
  assert.ok(bueno.ok && bueno.formato === "api");
  assert.equal(({} as any).x, undefined);
});

test("validación: grafo correcto y dependencias", () => {
  const informe = validarWorkflow(grafo(), ESQUEMA);
  assert.deepEqual(informe.incidencias, []);
  assert.equal(informe.valido, true);
  assert.equal(informe.tieneSalida, true);
  assert.deepEqual(informe.dependencias.modelos.map((m) => [m.tipo, m.nombre]), [["checkpoint", "a.safetensors"]]);
  assert.deepEqual(informe.dependencias.loras.map((m) => m.nombre), ["l1.safetensors"]);
});

test("validación: nodo desconocido, enlace roto, salida fuera de rango, tipo, combo, requerida, sin salida", () => {
  const g1 = grafo(); g1["8"] = { class_type: "NodoRaro", inputs: {} };
  const i1 = validarWorkflow(g1, ESQUEMA);
  assert.ok(!i1.valido && i1.dependencias.nodosFaltantes.includes("NodoRaro"));
  assert.ok(i1.incidencias.some((i) => i.codigo === "nodo_desconocido" && /no se instala nada/.test(i.mensaje)));

  const g2 = grafo(); g2["6"].inputs.samples = ["99", 0];
  assert.ok(codigos(g2).includes("enlace_roto"));
  const g3 = grafo(); g3["6"].inputs.samples = ["5", 4];
  assert.ok(codigos(g3).includes("salida_fuera_de_rango"));
  const g4 = grafo(); g4["6"].inputs.samples = ["1", 0];
  assert.ok(codigos(g4).includes("tipo_incompatible"));
  const g5 = grafo(); g5["1"].inputs.ckpt_name = "no_existe.safetensors";
  assert.ok(codigos(g5).includes("combo_invalido"));
  const g6 = grafo(); delete g6["5"].inputs.seed;
  assert.ok(codigos(g6).includes("entrada_requerida"));
  const g7 = grafo(); delete g7["7"];
  assert.ok(codigos(g7).includes("sin_salida"));
  const g8 = grafo(); g8["9"] = { class_type: "Extra", inputs: {} };
  assert.deepEqual(validarWorkflow(g8, ESQUEMA).dependencias.nodosPersonalizados, ["Extra"]);
});

test("validación: rutas peligrosas y URLs", () => {
  const g = grafo();
  g["7"].inputs.filename_prefix = "../../etc/passwd";
  g["3"].inputs.text = "mira http://ejemplo.com/x.png";
  g["4"].inputs.text = "C:\\Windows\\sistema";
  const c = codigos(g);
  assert.ok(c.includes("ruta_padre") && c.includes("url_externa") && c.includes("ruta_absoluta"));
  const abs = grafo(); abs["7"].inputs.filename_prefix = "/etc/passwd";
  assert.ok(codigos(abs).includes("ruta_absoluta"));
  assert.equal(validarWorkflow(abs, ESQUEMA).valido, false);
  assert.equal(validarWorkflow(g, ESQUEMA).incidencias.find((i) => i.codigo === "url_externa")?.nivel, "advertencia");
});

test("validación: cadenas largas, espacios, anidados y claves de prototipo", () => {
  const largo = grafo(); largo["7"].inputs.filename_prefix = "a/".repeat(1000) + "../../../../Windows/System32/x";
  assert.ok(codigos(largo).includes("ruta_padre"));
  const esp = grafo(); esp["7"].inputs.filename_prefix = "/etc/a  b";
  assert.ok(codigos(esp).includes("ruta_absoluta"));
  const anid = grafo(); anid["7"].inputs.filename_prefix = ["../../x"]; anid["3"].inputs.text = { a: { b: ["C:\\Windows\\x"] } };
  const c = codigos(anid);
  assert.ok(c.includes("ruta_padre") && c.includes("ruta_absoluta"));
  const proto = grafo(); proto["1"].class_type = "toString";
  assert.ok(codigos(proto).includes("nodo_desconocido"));
  const protoV = { nodes: [{ id: 1, type: "constructor" }], links: [] };
  assert.ok(validarWorkflow(protoV, ESQUEMA).dependencias.nodosFaltantes.includes("constructor"));
  const clave = grafo(); clave["3"].inputs.toString = "x";
  assert.ok(codigos(clave).includes("entrada_desconocida"));
});

test("validación visual: estructural y requiere conversión", () => {
  const ok = { nodes: [{ id: 1, type: "A", pos: [0, 0], inputs: [] }, { id: 2, type: "B", inputs: [{ name: "x", link: 5 }] }], links: [[5, 1, 0, 2, 0, "IMAGE"]] };
  const i = validarWorkflow(ok);
  assert.equal(i.formato, "visual");
  assert.ok(i.valido && i.requiereConversion);
  const roto = { nodes: [{ id: 1, type: "A" }], links: [[5, 1, 0, 9, 0, "IMAGE"]] };
  assert.ok(!validarWorkflow(roto).valido);
});

test("grafo real de workflows/tools: formato y dependencias sin esquema", async () => {
  const texto = await readFile(new URL("../../workflows/tools/image_z_image_turbo_int8.api.json", import.meta.url), "utf8");
  const a = analizarWorkflow(texto);
  assert.ok(a.ok && a.formato === "api");
  const informe = validarWorkflow(a.ok ? a.valor : null);
  const nombres = [...informe.dependencias.modelos].map((m) => m.nombre);
  assert.ok(nombres.includes("ae.safetensors") && nombres.includes("qwen_3_4b_fp8_mixed.safetensors"));
  assert.ok(informe.dependencias.modelos.some((m) => m.tipo === "unet"));
  assert.equal(informe.tieneSalida, true);
  assert.deepEqual(informe.incidencias.filter((x) => x.nivel === "error"), []);
});

// --- biblioteca ---
function montar() {
  const almacenes = { workflows: crearAlmacenMemoria<WorkflowFila>(), versiones: crearAlmacenMemoria<VersionFila>() };
  const ficheros = new Map<string, string>();
  const archivos: Archivos = {
    async escribir(n, t) { ficheros.set(n, t); },
    async leer(n) { return ficheros.get(n) ?? null; },
    async borrar(n) { ficheros.delete(n); },
  };
  const biblioteca = crearBiblioteca({ ...almacenes, archivos, esquema: () => ESQUEMA });
  return { biblioteca, ficheros, ...almacenes };
}
const ana = { id: "ana", role: "user" as const };
const beto = { id: "beto", role: "user" as const };
const admin = { id: "root", role: "admin" as const };
const entrada = (g: unknown, extra: Partial<EntradaImportar> = {}): EntradaImportar => ({ contenido: JSON.stringify(g), nombre: "Mi flujo", ...extra });

test("hash canónico: orden de claves y posiciones visuales no cuentan", () => {
  assert.equal(canonicalHash({ a: 1, b: 2 }, "api"), canonicalHash({ b: 2, a: 1 }, "api"));
  const v1 = { nodes: [{ id: 1, type: "A", pos: [0, 0], size: [1, 1] }], links: [] };
  const v2 = { links: [], nodes: [{ size: [9, 9], type: "A", id: 1, pos: [50, 60] }] };
  assert.equal(canonicalHash(v1, "visual"), canonicalHash(v2, "visual"));
  assert.notEqual(canonicalHash(v1, "api"), canonicalHash(v2, "api"));
});

test("importar: deduplica, no ejecuta, extrae modelos y busca", async () => {
  const { biblioteca } = montar();
  const r1 = await biblioteca.importar(ana, entrada(grafo(), { etiquetas: ["Retrato", "retrato"], tipo: "imagen" }));
  assert.equal(r1.duplicado, false);
  assert.deepEqual(r1.workflow.etiquetas, ["retrato"]);
  assert.equal(r1.workflow.activo, false);
  assert.ok(r1.workflow.modelos.includes("l1.safetensors"));
  const reordenado = Object.fromEntries(Object.entries(grafo()).reverse());
  const r2 = await biblioteca.importar(ana, entrada(reordenado));
  assert.equal(r2.duplicado, true);
  assert.equal(r2.workflow.id, r1.workflow.id);
  assert.equal((await biblioteca.importar(beto, entrada(grafo()))).duplicado, false);
  assert.equal((await biblioteca.buscar(ana, { modelo: "l1" })).length, 1);
  assert.equal((await biblioteca.buscar(ana, { nodo: "ksampler", etiquetas: ["retrato"], tipo: "imagen" })).length, 1);
  assert.equal((await biblioteca.buscar(ana, { texto: "zzz" })).length, 0);
  await assert.rejects(biblioteca.importar(ana, entrada(grafo(), { origen: "externo" })), /procedencia/);
  await assert.rejects(biblioteca.importar(ana, { contenido: "{x", nombre: "m" }), /JSON/);
});

test("versiones inmutables y restauración crea otra versión", async () => {
  const { biblioteca, ficheros } = montar();
  const { workflow } = await biblioteca.importar(ana, entrada(grafo()));
  const g2 = grafo(); g2["5"].inputs.seed = 2;
  const v2 = await biblioteca.guardarVersion(ana, workflow.id, g2, "semilla");
  assert.equal(v2.version.numero, 2);
  await assert.rejects(biblioteca.guardarVersion(ana, workflow.id, g2), /idéntico/);
  assert.equal(ficheros.size, 2);
  const r = await biblioteca.restaurar(ana, workflow.id, 1);
  assert.equal(r.version.numero, 3);
  assert.equal(r.version.restauradaDe, 1);
  assert.equal(r.workflow.versionActual, 3);
  assert.equal(r.version.hash, (await biblioteca.versiones(ana, workflow.id))[0].hash);
  assert.equal(((await biblioteca.leerContenido(ana, workflow.id, 2)) as any)["5"].inputs.seed, 2);
  assert.equal(((await biblioteca.leerContenido(ana, workflow.id)) as any)["5"].inputs.seed, 1);
  await assert.rejects(biblioteca.restaurar(ana, workflow.id, 3), /ya es la actual/);
  assert.equal((await biblioteca.versiones(ana, workflow.id)).length, 3);
});

test("activar solo si es válido y api; clasificar", async () => {
  const { biblioteca } = montar();
  const { workflow } = await biblioteca.importar(ana, entrada(grafo()));
  assert.equal((await biblioteca.activar(ana, workflow.id, true)).activo, true);
  assert.equal((await biblioteca.clasificar(ana, workflow.id, { tipo: "video", herramienta: "video" })).tipo, "video");
  const malo = grafo(); malo["1"].inputs.ckpt_name = "nada.safetensors";
  const m = await biblioteca.importar(ana, entrada(malo, { nombre: "malo" }));
  await assert.rejects(biblioteca.activar(ana, m.workflow.id, true), /errores/);
  const v = await biblioteca.importar(ana, { contenido: { nodes: [], links: [] }, nombre: "visual" });
  await assert.rejects(biblioteca.activar(ana, v.workflow.id, true), /conversión/);
});

test("permisos: ajeno es 'no encontrado'; compartidos solo los gestiona la administración", async () => {
  const { biblioteca } = montar();
  const { workflow } = await biblioteca.importar(ana, entrada(grafo()));
  for (const op of [
    () => biblioteca.obtener(beto, workflow.id),
    () => biblioteca.versiones(beto, workflow.id),
    () => biblioteca.leerContenido(beto, workflow.id),
    () => biblioteca.guardarVersion(beto, workflow.id, grafo()),
    () => biblioteca.restaurar(beto, workflow.id, 1),
    () => biblioteca.activar(beto, workflow.id, true),
    () => biblioteca.clasificar(beto, workflow.id, { tipo: "imagen" }),
    () => biblioteca.eliminar(beto, workflow.id),
  ]) await assert.rejects(op(), /no encontrado/i);
  assert.equal((await biblioteca.listar(beto)).length, 0);
  assert.equal((await biblioteca.obtener(admin, workflow.id)).id, workflow.id);

  await assert.rejects(biblioteca.importar(ana, entrada(grafo(), { visibilidad: "compartido", nombre: "x" })), /administración/);
  const g = grafo(); g["5"].inputs.seed = 77;
  const c = await biblioteca.importar(admin, entrada(g, { visibilidad: "compartido", nombre: "Compartido" }));
  assert.equal(c.workflow.ownerId, null);
  assert.equal((await biblioteca.obtener(beto, c.workflow.id)).nombre, "Compartido");
  await assert.rejects(biblioteca.activar(beto, c.workflow.id, true), /administración/);
  assert.equal((await biblioteca.activar(admin, c.workflow.id, true)).activo, true);

  await biblioteca.eliminar(ana, workflow.id);
  await assert.rejects(biblioteca.obtener(ana, workflow.id), /no encontrado/i);
});

test("mismo hash canónico, contenido distinto: cada usuario lee lo suyo y las versiones son inmutables", async () => {
  const { biblioteca, ficheros } = montar();
  const beto = { id: "beto", role: "user" as const };
  const base = { nodes: [{ id: 1, type: "SaveImage", pos: [0, 0] }], links: [] };
  const deAna = { ...base, groups: [{ title: "notas privadas de Ana" }] };
  const deBeto = { ...base, extra: { nota: "de Beto" } };
  assert.equal(canonicalHash(deAna, "visual"), canonicalHash(deBeto, "visual"));
  const a = await biblioteca.importar(ana, entrada(deAna, { nombre: "A" }));
  const b = await biblioteca.importar(beto, entrada(deBeto, { nombre: "B" }));
  assert.equal(ficheros.size, 2);
  assert.deepEqual(await biblioteca.leerContenido(ana, a.workflow.id), deAna);
  assert.deepEqual(await biblioteca.leerContenido(beto, b.workflow.id), deBeto);
  const g2 = { ...base, nodes: [{ id: 1, type: "SaveImage" }, { id: 2, type: "Note" }] };
  await biblioteca.guardarVersion(ana, a.workflow.id, g2);
  await biblioteca.restaurar(ana, a.workflow.id, 1);
  assert.deepEqual(await biblioteca.leerContenido(ana, a.workflow.id), deAna);
  assert.deepEqual(await biblioteca.leerContenido(beto, b.workflow.id), deBeto);
});

test("analizarWorkflow no lanza con circular o BigInt", () => {
  const c: any = { a: 1 }; c.c = c;
  assert.equal(analizarWorkflow(c).ok, false);
  assert.equal(analizarWorkflow({ a: 1n }).ok, false);
});

test("crearDirectorioArchivos: no sobrescribe y admite escrituras simultáneas", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wf-"));
  const a = crearDirectorioArchivos(dir);
  const nombre = "c".repeat(64) + ".json";
  await Promise.all([a.escribir(nombre, "{\"x\":1}"), a.escribir(nombre, "{\"x\":1}")]);
  await a.escribir(nombre, "{\"x\":2}");
  assert.equal(await a.leer(nombre), "{\"x\":1}");
  assert.deepEqual(await readdir(dir), [nombre]);
});

test("crearDirectorioArchivos: solo nombres por hash dentro de la raíz", async () => {
  const dir = await mkdtemp(join(tmpdir(), "wf-"));
  const a = crearDirectorioArchivos(dir);
  const nombre = "a".repeat(64) + ".json";
  await a.escribir(nombre, "{}");
  assert.equal(await a.leer(nombre), "{}");
  assert.equal(await a.leer("b".repeat(64) + ".json"), null);
  await assert.rejects(a.escribir("../x.json", "{}"));
  assert.deepEqual(await readdir(dir), [nombre]);
  await a.borrar(nombre);
  assert.deepEqual(await readdir(dir), []);
});

// --- aprendizaje ---
test("registro de ejecuciones: validaciones y permisos", async () => {
  const { biblioteca } = montar();
  const { workflow } = await biblioteca.importar(ana, entrada(grafo()));
  const ejecuciones = crearAlmacenMemoria<EjecucionFila>();
  const reg = crearRegistro({ ejecuciones, biblioteca });
  const e = await reg.registrarEjecucion(ana, { workflowId: workflow.id, version: 1, duracionMs: 1200, exito: true, valoracion: 5, hardware: { gpu: "prueba" } });
  assert.equal(e.vramPicoMb, null);
  await assert.rejects(reg.registrarEjecucion(ana, { workflowId: workflow.id, version: 1, duracionMs: 1, exito: true, valoracion: 6 }), /1 a 5/);
  await assert.rejects(reg.registrarEjecucion(ana, { workflowId: workflow.id, version: 1, duracionMs: -1, exito: true }), /duración/);
  await assert.rejects(reg.registrarEjecucion(ana, { workflowId: workflow.id, version: 9, duracionMs: 1, exito: true }), /versión/);
  await assert.rejects(reg.registrarEjecucion(beto, { workflowId: workflow.id, version: 1, duracionMs: 1, exito: true }), /no encontrado/i);
  await assert.rejects(reg.valorar(beto, e.id, 3), /no encontrada/);
  assert.equal((await reg.valorar(ana, e.id, 3)).valoracion, 3);
  const mejora = grafo(); mejora["5"].inputs.seed = 5;
  assert.equal((await reg.guardarMejora(ana, workflow.id, mejora, "más estable")).numero, 2);
});

test("chooseStrategy sigue el orden: privado probado, adaptar, externo, nuevo", async () => {
  const { biblioteca } = montar();
  const ejecuciones = crearAlmacenMemoria<EjecucionFila>();
  const reg = crearRegistro({ ejecuciones, biblioteca });
  const objetivo = { tipo: "imagen" as const, etiquetas: ["retrato"] };

  assert.equal((await reg.elegir(ana, objetivo)).estrategia, "construir_nuevo");

  const gx = grafo(); gx["5"].inputs.seed = 11;
  const ext = await biblioteca.importar(ana, entrada(gx, { nombre: "Externo", origen: "externo", procedencia: "foro", tipo: "imagen" }));
  await biblioteca.activar(ana, ext.workflow.id, true);
  const d3 = await reg.elegir(ana, objetivo);
  assert.deepEqual([d3.estrategia, d3.workflowId], ["evaluar_externo", ext.workflow.id]);

  const priv = await biblioteca.importar(ana, entrada(grafo(), { nombre: "Retrato", etiquetas: ["retrato"], tipo: "imagen" }));
  await biblioteca.activar(ana, priv.workflow.id, true);
  const d2 = await reg.elegir(ana, objetivo);
  assert.deepEqual([d2.estrategia, d2.workflowId], ["adaptar_privado", priv.workflow.id]);

  for (let i = 0; i < 3; i++) await reg.registrarEjecucion(ana, { workflowId: priv.workflow.id, version: 1, duracionMs: 1000, exito: true, valoracion: 5 });
  const d1 = await reg.elegir(ana, objetivo);
  assert.deepEqual([d1.estrategia, d1.workflowId], ["reutilizar_privado", priv.workflow.id]);
  assert.match(d1.motivo, /probado/);

  // Mala valoración: deja de ser "probado" pero sigue siendo adaptable.
  const w = priv.workflow;
  const candidatos = armarCandidatos([w], [1, 2, 3].map((n) => ({ id: String(n), workflowId: w.id, version: 1, ownerId: "ana", duracionMs: 1, vramPicoMb: null, exito: true, error: null, valoracion: 2, hardware: {}, versiones: {}, createdAt: "" })));
  assert.equal(chooseStrategy({ tipo: "imagen", etiquetas: ["retrato"] }, candidatos).estrategia, "adaptar_privado");
  // Otro usuario no ve nada de Ana.
  assert.equal((await reg.elegir(beto, objetivo)).estrategia, "construir_nuevo");
});
