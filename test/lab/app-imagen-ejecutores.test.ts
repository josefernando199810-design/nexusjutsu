// Ejecutores de imagen de la aplicación de laboratorio. REAL = ffmpeg/ffprobe y disco reales; SIMULADO = cliente ComfyUI falso
// (no hay GPU ni modelos aquí): solo comprueban el grafo enviado y el manejo de las salidas.
import test from "node:test";
import { olvidarAlmacenesAbiertos } from "../../lib/lab/app/nucleo/almacen.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { construirGrafoImagen, DIR_EDICION, argsOperacion, ejecutoresImagen, validarOperacion, validarParamsCrear, validarParamsEditar, validarParamsIA } from "../../lib/lab/app/ejecutores/imagen.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import type { Resource } from "../../lib/lab/biblioteca/recurso.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const ff = (...a: string[]) => { const r = spawnSync("ffmpeg", ["-v", "error", "-nostdin", "-y", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); };
const medir = (f: string) => { const r = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { encoding: "utf8" }); const [w, h] = r.stdout.trim().split(",").map(Number); return { w, h }; };
const pixeles = (f: string) => { const { w, h } = medir(f); const r = spawnSync("ffmpeg", ["-v", "error", "-i", f, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 28 }); return { w, h, px: (x: number, y: number) => [...r.stdout.subarray((y * w + x) * 3, (y * w + x) * 3 + 3)] }; };
const cerca = (a: number[], b: number[], tol = 6) => a.every((v, i) => Math.abs(v - b[i]) <= tol);
const ROJO = [255, 0, 0], AZUL = [0, 0, 255];

const motorOk = (comfy: boolean) => ({ estado: async () => ({ comfy: comfy ? { ok: true, version: null, dispositivos: [{ nombre: "x", vramTotalMB: 24000, vramLibreMB: 20000 }], nodos: 1 } : { ok: false, motivo: "ComfyUI no responde." }, llm: { ok: false, motivo: "" }, ffmpeg: { ok: true, version: "t" }, gpu: { ok: false, motivo: "" } }) }) as never;
async function entorno(comfy = false) {
  const datos = await mkdtemp(join(tmpdir(), "nx-img-"));
  const dir = join(datos, DIR_EDICION, "u1", "h1");
  await mkdir(dir, { recursive: true });
  // 100x60: mitad izquierda roja, mitad derecha azul.
  ff("-f", "lavfi", "-i", "color=c=red:s=50x60,format=rgb24", "-f", "lavfi", "-i", "color=c=blue:s=50x60,format=rgb24", "-filter_complex", "[0:v][1:v]hstack", "-frames:v", "1", join(dir, "original.png"));
  const subidas = join(datos, "subidas"); await mkdir(subidas, { recursive: true });
  // máscara 100x60: blanca desde x>=40
  ff("-f", "lavfi", "-i", "color=c=black:s=40x60,format=rgb24", "-f", "lavfi", "-i", "color=c=white:s=60x60,format=rgb24", "-filter_complex", "[0:v][1:v]hstack", "-frames:v", "1", join(subidas, "m1.png"));
  const c: ContextoEjecutores = {
    datos, ajustes: async () => ({ comfyUrl: "http://127.0.0.1:1" }) as never, motor: () => motorOk(comfy),
    rutaSubida: async (o, id) => { if (o !== "u1" || id !== "m1") throw new Error("Archivo de entrada no encontrado."); return join(subidas, "m1.png"); },
  };
  return { datos, c };
}
const trabajo = (parametros: unknown, tipo = "editar-imagen"): TrabajoFila => ({ id: "t1", ownerId: "u1", tipo, titulo: "t", parametros, estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null });
const base = { historialId: "h1", baseId: "v000-aaaaaaaaaaaa", archivo: "original.png" };
async function aplicar(op: Record<string, unknown>, mascaraId: string | null = null) {
  const { c } = await entorno();
  const dir = join(c.datos, "salida"); await mkdir(dir, { recursive: true });
  const ej = ejecutoresImagen(c)["editar-imagen"];
  const sal = await ej.ejecutar(trabajo({ ...base, operacion: op, mascaraId }), { senal: new AbortController().signal, dir, progreso: () => {} });
  assert.equal(sal[0].nombre, "resultado.png");
  return join(dir, "resultado.png");
}

test("REAL ffmpeg: recortar, redimensionar, girar y voltear dan las dimensiones y píxeles esperados", { skip: !hay }, async () => {
  let f = await aplicar({ op: "recortar", x: 45, y: 10, ancho: 10, alto: 20 });
  assert.deepEqual(medir(f), { w: 10, h: 20 });
  let p = pixeles(f); assert.ok(cerca(p.px(0, 5), ROJO) && cerca(p.px(9, 5), AZUL));
  f = await aplicar({ op: "redimensionar", ancho: 40, alto: 30 });
  assert.deepEqual(medir(f), { w: 40, h: 30 });
  f = await aplicar({ op: "girar", grados: 90 });
  p = pixeles(f); assert.deepEqual({ w: p.w, h: p.h }, { w: 60, h: 100 });
  assert.ok(cerca(p.px(30, 5), ROJO) && cerca(p.px(30, 95), AZUL), "girar 90° a la derecha: lo de la izquierda queda arriba");
  f = await aplicar({ op: "girar", grados: 270 });
  p = pixeles(f); assert.ok(cerca(p.px(30, 5), AZUL) && cerca(p.px(30, 95), ROJO));
  f = await aplicar({ op: "girar", grados: 180 });
  p = pixeles(f); assert.deepEqual({ w: p.w, h: p.h }, { w: 100, h: 60 }); assert.ok(cerca(p.px(5, 5), AZUL));
  f = await aplicar({ op: "voltear", eje: "horizontal" });
  p = pixeles(f); assert.ok(cerca(p.px(5, 5), AZUL) && cerca(p.px(95, 5), ROJO));
  f = await aplicar({ op: "voltear", eje: "vertical" });
  p = pixeles(f); assert.ok(cerca(p.px(5, 5), ROJO));
});

test("REAL ffmpeg: ajustar brillo/contraste/saturación/temperatura cambia los píxeles en el sentido correcto", { skip: !hay }, async () => {
  const claro = pixeles(await aplicar({ op: "ajustar", brillo: 0.4, contraste: 1, saturacion: 1, temperatura: 0 }));
  assert.ok(claro.px(5, 5)[1] > 60, "el verde de un rojo puro sube con más brillo");
  const gris = pixeles(await aplicar({ op: "ajustar", brillo: 0, contraste: 1, saturacion: 0, temperatura: 0 }));
  const g = gris.px(5, 5); assert.ok(Math.abs(g[0] - g[1]) < 4 && Math.abs(g[1] - g[2]) < 4, "saturación 0 = gris");
  const cal = pixeles(await aplicar({ op: "ajustar", brillo: 0, contraste: 1, saturacion: 0, temperatura: 0 })).px(5, 5);
  const calido = pixeles(await aplicar({ op: "ajustar", brillo: 0, contraste: 1, saturacion: 1, temperatura: 100 })).px(95, 5);
  assert.ok(calido[0] > AZUL[0] && calido[2] < 255, `temperatura cálida sube rojo y baja azul: ${calido}`);
  void cal;
});

test("REAL ffmpeg: ampliar lienzo con color y con espejo", { skip: !hay }, async () => {
  let p = pixeles(await aplicar({ op: "ampliar-lienzo", izquierda: 10, arriba: 5, derecha: 10, abajo: 5, relleno: "color", color: "#00ff00" }));
  assert.deepEqual({ w: p.w, h: p.h }, { w: 120, h: 70 });
  assert.ok(cerca(p.px(0, 0), [0, 255, 0]) && cerca(p.px(10, 5), ROJO) && cerca(p.px(119, 69), [0, 255, 0]));
  p = pixeles(await aplicar({ op: "ampliar-lienzo", izquierda: 10, arriba: 20, derecha: 10, abajo: 0, relleno: "espejo", color: "#000000" }));
  assert.deepEqual({ w: p.w, h: p.h }, { w: 120, h: 80 });
  assert.ok(cerca(p.px(2, 40), ROJO) && cerca(p.px(117, 40), AZUL) && cerca(p.px(2, 2), ROJO) && cerca(p.px(117, 2), AZUL), "el espejo refleja los bordes, esquinas incluidas");
  const { c } = await entorno();
  await assert.rejects(ejecutoresImagen(c)["editar-imagen"].ejecutar(trabajo({ ...base, operacion: { op: "ampliar-lienzo", izquierda: 500, arriba: 0, derecha: 0, abajo: 0, relleno: "espejo", color: "" } }), { senal: new AbortController().signal, dir: c.datos, progreso: () => {} }), /espejo/);
});

test("REAL ffmpeg: difuminar y pixelar con máscara solo cambian la zona blanca; sin máscara cambian todo", { skip: !hay }, async () => {
  let p = pixeles(await aplicar({ op: "difuminar", radio: 6 }, "m1"));
  assert.deepEqual({ w: p.w, h: p.h }, { w: 100, h: 60 });
  assert.ok(cerca(p.px(5, 30), ROJO, 2), "fuera de la máscara el píxel es idéntico");
  assert.ok(cerca(p.px(35, 30), ROJO, 2), "x<40 sigue sin tocar");
  const borde = p.px(48, 30); assert.ok(borde[0] < 235 && borde[2] > 20, `en la zona de la máscara el borde se mezcla: ${borde}`);
  p = pixeles(await aplicar({ op: "difuminar", radio: 6 }));
  assert.ok(p.px(48, 30)[2] > 20 && p.px(30, 30)[0] < 255 || p.px(45, 30)[2] > 5, "sin máscara también se difumina el centro");
  p = pixeles(await aplicar({ op: "pixelar", tamano: 30 }, "m1"));
  assert.ok(cerca(p.px(5, 30), ROJO, 2) && cerca(p.px(99, 59), AZUL, 40));
  const q = pixeles(await aplicar({ op: "pixelar", tamano: 30 }));
  assert.deepEqual({ w: q.w, h: q.h }, { w: 100, h: 60 });
  assert.notDeepEqual(q.px(48, 30), ROJO.map((x, i) => x), "al pixelar el bloque del borde mezcla ambos colores");
});

test("validación hostil de parámetros y rutas (sin ffmpeg)", async () => {
  for (const mal of [
    { op: "redimensionar", ancho: 99999, alto: 10 }, { op: "redimensionar", ancho: 16000, alto: 16000 }, { op: "redimensionar", ancho: 1.5, alto: 3 },
    { op: "redimensionar", ancho: "10; rm -rf /", alto: 3 }, { op: "recortar", x: -1, y: 0, ancho: 1, alto: 1 }, { op: "girar", grados: 45 }, { op: "voltear", eje: "x" },
    { op: "ajustar", brillo: 9, contraste: 1, saturacion: 1, temperatura: 0 }, { op: "ajustar", brillo: NaN, contraste: 1, saturacion: 1, temperatura: 0 },
    { op: "ampliar-lienzo", izquierda: 0, arriba: 0, derecha: 0, abajo: 0, relleno: "color", color: "#000000" },
    { op: "ampliar-lienzo", izquierda: 5, arriba: 0, derecha: 0, abajo: 0, relleno: "color", color: "red;rm" }, { op: "difuminar", radio: 1e9 }, { op: "pixelar", tamano: 1 }, { op: "borrar-todo" }, null, "x",
  ]) assert.throws(() => validarOperacion(mal), Error, JSON.stringify(mal));
  for (const archivo of ["../../etc/passwd", "/etc/passwd", "versiones/../original.png", "original.png/../../x", "versiones/v001-ZZZ.png", "x.png"])
    assert.throws(() => validarParamsEditar({ ...base, archivo, operacion: { op: "voltear", eje: "horizontal" } }), /no válida/);
  assert.throws(() => validarParamsEditar({ ...base, historialId: "../x", operacion: { op: "voltear", eje: "horizontal" } }), /no válida/);
  assert.throws(() => validarParamsEditar({ ...base, operacion: { op: "recortar", x: 0, y: 0, ancho: 1, alto: 1 }, mascaraId: "m1" }), /no admite máscara/);
  assert.throws(() => argsOperacion({ op: "recortar", x: 90, y: 0, ancho: 50, alto: 10 }, "/a", null, "/b", { w: 100, h: 60 }), /se sale/);
  assert.throws(() => validarParamsCrear({ prompt: "x", estilo: "Auto", calidad: "Normal", semillas: [1], ancho: 513, alto: 512 }), /múltiplos de 8/);
  assert.throws(() => validarParamsCrear({ prompt: "x", estilo: "Auto", calidad: "Normal", semillas: Array.from({ length: 99 }, (_, i) => i) }), /variantes/);
  assert.throws(() => validarParamsCrear({ prompt: "x", estilo: "Auto", calidad: "Normal", semillas: [2 ** 60] }), /semilla/);
  assert.throws(() => validarParamsIA({ ...base, modo: "inpaint", prompt: "x", semilla: 1 }), /máscara/);
  assert.throws(() => validarParamsIA({ ...base, modo: "outpaint", prompt: "x", semilla: 1, ampliacion: { izquierda: 0, arriba: 0, derecha: 0, abajo: 0 } }), /borde/);
});

test("REAL ffmpeg: el ejecutor rechaza máscara ajena, archivo inexistente y no sale de la carpeta del dueño", { skip: !hay }, async () => {
  const { c } = await entorno();
  const ej = ejecutoresImagen(c)["editar-imagen"];
  const ctx = { senal: new AbortController().signal, dir: c.datos, progreso: () => {} };
  await assert.rejects(ej.ejecutar({ ...trabajo({ ...base, operacion: { op: "difuminar", radio: 3 }, mascaraId: "m1" }), ownerId: "u2" }, ctx), /no válida|no encontrado|ya no existe/);
  await assert.rejects(ej.ejecutar(trabajo({ ...base, archivo: "versiones/v001-0123456789ab.png", operacion: { op: "voltear", eje: "vertical" } }), ctx), /ya no existe/);
  await assert.rejects(ej.ejecutar(trabajo({ ...base, operacion: { op: "difuminar", radio: 3 }, mascaraId: "otra" }), ctx), /no encontrado/);
});

// ---------------------------------------------------------------- SIMULADO (ComfyUI falso)
test("SIMULADO: construirGrafoImagen produce un grafo API con los nodos del núcleo y enlaces coherentes", () => {
  const g = construirGrafoImagen({ modo: "texto", checkpoint: "m.safetensors", loras: [{ nombre: "a.safetensors", peso: 0.7 }, { nombre: "b.safetensors", peso: 0.5 }], prompt: "un gato", negativo: "borroso", semilla: 42, pasos: 20, cfg: 6.5, denoise: 1, ancho: 1024, alto: 768, prefijo: "p" });
  const tipos = Object.values(g).map((n) => n.class_type).sort();
  assert.deepEqual(tipos, ["CLIPTextEncode", "CLIPTextEncode", "CheckpointLoaderSimple", "EmptyLatentImage", "KSampler", "LoraLoader", "LoraLoader", "SaveImage", "VAEDecode"]);
  assert.deepEqual(g.lora1.inputs.model, ["ckpt", 0]); assert.deepEqual(g.lora2.inputs.model, ["lora1", 0]); assert.deepEqual(g.lora2.inputs.clip, ["lora1", 1]);
  assert.deepEqual(g.pos.inputs.clip, ["lora2", 1]); assert.deepEqual(g.ks.inputs.model, ["lora2", 0]);
  assert.deepEqual(g.ks.inputs.latent_image, ["latente", 0]); assert.deepEqual(g.dec.inputs.vae, ["ckpt", 2]);
  assert.equal(g.ks.inputs.seed, 42); assert.deepEqual(g.latente.inputs, { width: 1024, height: 768, batch_size: 1 });
  // todo enlace apunta a un nodo existente
  for (const n of Object.values(g)) for (const v of Object.values(n.inputs)) if (Array.isArray(v)) assert.ok(g[v[0] as string], `enlace roto a ${v[0]}`);
  const i = construirGrafoImagen({ modo: "inpaint", checkpoint: "m.safetensors", loras: [], prompt: "x", negativo: "", semilla: 1, pasos: 10, cfg: 7, denoise: 1, ancho: 64, alto: 64, imagen: "entrada.png", mascara: "mascara.png", prefijo: "p" });
  assert.deepEqual(Object.values(i).map((n) => n.class_type).sort(), ["CLIPTextEncode", "CLIPTextEncode", "CheckpointLoaderSimple", "KSampler", "LoadImage", "LoadImageMask", "SaveImage", "VAEDecode", "VAEEncodeForInpaint"]);
  assert.deepEqual(i.latente.inputs.pixels, ["img", 0]); assert.deepEqual(i.ks.inputs.latent_image, ["latente", 0]);
});

const recurso = (over: Partial<Resource> = {}): Resource => ({
  id: "ckpt1", name: "sdxl-base", kind: "checkpoint", architecture: "sdxl", baseModel: "sdxl-1.0", format: "safetensors", version: "1", source: { origin: "local", url: null, retrievedAt: null },
  license: { name: "x", url: "https://e.org", kind: "open", personalUse: true, commercialUse: "yes", commercialNote: null, excludedRegions: [], verifiedAt: "2026-12-01" }, sizeBytes: 1, sha256: null,
  dependencies: [], capabilities: [], conflictsWith: [], memory: { estimatedMB: 7000, measuredMB: null }, tests: [], physicalPath: "/m/sdxl-base.safetensors", references: [], inventory: "instalado", usage: "activado-automatico", ...over,
});
const png = async (dir: string, color: string) => { const f = join(dir, `c-${color}.png`); ff("-f", "lavfi", "-i", `color=c=${color}:s=64x64,format=rgb24`, "-frames:v", "1", f); return new Uint8Array(await readFile(f)); };

test("SIMULADO: crear-imagen y editar-imagen-ia piden motivo sin ComfyUI/checkpoint y, con ambos, envían el grafo y guardan las salidas", { skip: !hay }, async () => {
  const sin = await entorno(false);
  assert.match((await ejecutoresImagen(sin.c)["crear-imagen"].disponible())!, /ComfyUI/);
  const con = await entorno(true);
  assert.match((await ejecutoresImagen(con.c)["crear-imagen"].disponible())!, /ningún modelo de imagen/);
  await mkdir(join(con.datos, "tablas"), { recursive: true });
  await writeFile(join(con.datos, "tablas", "recursos.json"), JSON.stringify([recurso(), recurso({ id: "l1", name: "estilo", kind: "lora", physicalPath: "/m/estilo.safetensors", memory: { estimatedMB: 100, measuredMB: null } })]));
  olvidarAlmacenesAbiertos(con.datos); // la tabla se escribió por fuera de la aplicación: se relee del disco
  const enviados: { grafo: Record<string, any>; entradas?: { nombre: string }[] }[] = [];
  const verde = await png(con.datos, "lime");
  const cliente = () => ({ async ejecutar(grafo: Record<string, unknown>, o: { entradas?: { nombre: string }[]; progreso: (f: number) => void }) { enviados.push({ grafo: grafo as never, entradas: o.entradas }); o.progreso(0.5); return [{ nombre: "x.png", mime: "image/png", datos: verde }]; } });
  const ej = ejecutoresImagen(con.c, { cliente });
  assert.equal(await ej["crear-imagen"].disponible(), null);
  const dir = join(con.datos, "s1"); await mkdir(dir);
  const par = ej["crear-imagen"].validar({ prompt: "un gato", negativo: "", estilo: "Auto", calidad: "Normal", aspecto: "1:1", ancho: null, alto: null, semillas: [7, 8], pasos: 12, cfg: 5, modeloId: "ckpt1", loras: [{ id: "l1", peso: 0.6 }] });
  const sal = await ej["crear-imagen"].ejecutar(trabajo(par, "crear-imagen"), { senal: new AbortController().signal, dir, progreso: () => {} });
  assert.deepEqual(sal.map((s) => s.nombre), ["variante-01.png", "variante-02.png"]);
  assert.deepEqual((await readdir(dir)).sort(), ["variante-01.png", "variante-02.png"]);
  assert.equal(enviados.length, 2);
  assert.equal(enviados[0].grafo.ckpt.inputs.ckpt_name, "sdxl-base.safetensors");
  assert.equal(enviados[0].grafo.lora1.inputs.lora_name, "estilo.safetensors");
  assert.deepEqual([enviados[0].grafo.ks.inputs.seed, enviados[1].grafo.ks.inputs.seed], [7, 8]);
  assert.deepEqual([enviados[0].grafo.latente.inputs.width, enviados[0].grafo.latente.inputs.height], [1024, 1024], "resolución SDXL 1:1 desde la arquitectura");
  // modelo que ya no existe → error claro, no se simula
  await assert.rejects(ej["crear-imagen"].ejecutar(trabajo({ ...(par as object), modeloId: "fantasma" }, "crear-imagen"), { senal: new AbortController().signal, dir, progreso: () => {} }), /ya no está instalado/);

  // inpaint con IA: el resultado solo cambia dentro de la máscara (x>=40) respecto al original
  enviados.length = 0;
  const dir2 = join(con.datos, "s2"); await mkdir(dir2);
  const s2 = await ej["editar-imagen-ia"].ejecutar(trabajo({ ...base, modo: "inpaint", prompt: "verde", negativo: "", semilla: 3, pasos: 8, cfg: 7, fuerza: 1, mascaraId: "m1", ampliacion: null, modeloId: "ckpt1", loras: [] }, "editar-imagen-ia"), { senal: new AbortController().signal, dir: dir2, progreso: () => {} });
  assert.equal(s2[0].nombre, "resultado.png");
  assert.deepEqual(enviados[0].entradas!.map((e) => e.nombre), ["entrada.png", "mascara.png"]);
  assert.equal(enviados[0].grafo.latente.class_type, "VAEEncodeForInpaint");
  const p = pixeles(join(dir2, "resultado.png"));
  assert.ok(cerca(p.px(5, 30), ROJO, 2), "fuera de la máscara queda el original");
  assert.ok(p.px(95, 30)[1] > 200 && p.px(95, 30)[2] < 40, `dentro de la máscara está lo «generado»: ${p.px(95, 30)}`);
  // outpaint: lienzo mayor (múltiplo del modelo) y grafo de inpaint sobre él
  const dir3 = join(con.datos, "s3"); await mkdir(dir3);
  await ej["editar-imagen-ia"].ejecutar(trabajo({ ...base, modo: "outpaint", prompt: "más cielo", negativo: "", semilla: 3, pasos: 8, cfg: 7, fuerza: 1, mascaraId: null, ampliacion: { izquierda: 0, arriba: 0, derecha: 28, abajo: 4 }, modeloId: null, loras: [] }, "editar-imagen-ia"), { senal: new AbortController().signal, dir: dir3, progreso: () => {} });
  const m = medir(join(dir3, "resultado.png"));
  assert.deepEqual(m, { w: 128, h: 64 }, "100+28=128 y 60+4=64 (múltiplos de 64 de SDXL)");
});
