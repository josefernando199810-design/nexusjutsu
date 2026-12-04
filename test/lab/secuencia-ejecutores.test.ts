// Secuencia cinematográfica — ejecutores de la cola contra un ComfyUI FALSO. SIMULADO: ComfyUI/GPU/modelos (no existen aquí).
// REAL: disco, almacén, validación del grafo con el validador del laboratorio, sha256, orden de ejecución y reanudación.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { ejecutoresSecuencia } from "../../lib/lab/app/ejecutores/secuencia.ts";
import { validarWorkflow } from "../../lib/lab/workflows/validar.ts";
import { agregarVersion, crear, leer, modificar, rutaArchivo, versionDeEscena } from "../../lib/lab/secuencia/almacen.ts";
import * as E from "../../lib/lab/secuencia/escenas.ts";
import { guiaVacia, validarGuia } from "../../lib/lab/secuencia/tipos.ts";
import { CKPT, IPA, LORA, NUCLEO, UPSCALER, comfyFalso, entornoEjecutores, pngUnico, trabajo } from "./ayudantes/secuencia-fake.ts";

const sha = (b: Uint8Array | Buffer) => createHash("sha256").update(b).digest("hex");
const senal = () => new AbortController().signal;
const ESQ_ESCALADO = { ...NUCLEO, UpscaleModelLoader: { input: { required: { model_name: [["4x-upscaler.pth"]] } }, output: ["UPSCALE_MODEL"] }, ImageUpscaleWithModel: { input: { required: { upscale_model: ["UPSCALE_MODEL"], image: ["IMAGE"] } }, output: ["IMAGE"] }, ImageScale: { input: { required: { image: ["IMAGE"], upscale_method: [["lanczos"]], width: ["INT", {}], height: ["INT", {}], crop: [["disabled", "center"]] } }, output: ["IMAGE"] } };

async function preparar(opc: Parameters<typeof entornoEjecutores>[0] = {}, escenas = 7, guia = guiaVacia(42), falso = comfyFalso()) {
  const env = await entornoEjecutores(opc);
  const s = await crear(env.datos, "u1", { titulo: "Prueba", promptGeneral: "Un faro", aspecto: "16:9", guia, escenas: Array.from({ length: escenas }, (_, i) => E.escenaNueva(`Escena número ${i + 1} del faro`)) });
  await modificar(env.datos, "u1", s.id, (x) => E.renumerar(x));
  const ej = ejecutoresSecuencia(env.c, { cliente: falso.cliente as never });
  return { ...env, s, ej, falso };
}

test("SIMULADO(ComfyUI): 7 escenas se generan una a una, cada una se guarda al terminar y el grafo es válido (LoRA, modelo, semilla propia)", async () => {
  const guia = validarGuia({ ...guiaVacia(42), loras: [{ id: "lora1", peso: 0.7 }], bloqueos: ["identidad"], estilo: "óleo grueso", modeloId: "ckpt1" });
  const falso = comfyFalso();
  const t = await preparar({ recursos: [CKPT, LORA] }, 7, guia, falso);
  const dir = await t.dirSalida("a");
  const progresos: number[] = [];
  const sal = await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }), { senal: senal(), dir, progreso: (f: number | null) => { if (f !== null) progresos.push(f); } } as never);
  assert.equal(falso.enviados.length, 7);
  assert.equal(falso.maxActivos(), 1, "nunca dos escenas a la vez en ComfyUI");
  const fin = (await leer(t.datos, "u1", t.s.id))!;
  assert.ok(fin.escenas.every((e) => e.estado === "lista" && e.versiones.length === 1 && e.versiones[0].calidad === "Normal"));
  assert.equal(new Set(fin.escenas.map((e) => e.versiones[0].semilla)).size, 7, "cada escena deriva su propia semilla");
  assert.ok(progresos.every((p, i) => i === 0 || p >= progresos[i - 1]), "el progreso no retrocede");
  const g0 = falso.enviados[0].grafo;
  assert.equal(g0.ckpt.inputs.ckpt_name, "sdxl-base.safetensors");
  const lora = Object.values(g0).find((n: any) => n.class_type === "LoraLoader") as any;
  assert.equal(lora.inputs.lora_name, "estilo.safetensors"); assert.equal(lora.inputs.strength_model, 0.7);
  assert.match(g0.pos.inputs.text, /Escena número 1 del faro/); assert.match(g0.pos.inputs.text, /óleo grueso/);
  assert.ok(falso.enviados.every((e, i) => e.grafo.ks.inputs.seed === fin.escenas[i].versiones[0].semilla));
  const v = validarWorkflow(g0, NUCLEO as never); assert.equal(v.valido, true, JSON.stringify(v.incidencias));
  assert.deepEqual(sal.filter((x) => x.nombre.startsWith("escena-")).map((x) => x.nombre).slice(0, 2), ["escena-01-v1.png", "escena-02-v1.png"]);
  for (const e of fin.escenas) assert.equal(sha(await readFile(rutaArchivo(t.datos, "u1", t.s.id, e.versiones[0].archivo))), e.versiones[0].sha256);
});

test("SIMULADO(ComfyUI): con IP-Adapter instalado, personaje/estilo/ambiente y una escena aprobada vecina entran como referencias; sin él se declara", async () => {
  const guia = validarGuia({ ...guiaVacia(1), modeloId: "ckpt1", referencias: [{ subidaId: "ref1", rol: "personaje" }, { subidaId: "ref2", rol: "estilo" }] });
  const con = await preparar({ esquema: { ...NUCLEO, ...IPA } }, 2, guia);
  await agregarVersion(con.datos, "u1", con.s.id, con.s.escenas[0].id, pngUnico(), { calidad: "Normal", origen: "generada", semilla: 1, modelo: "m", loras: [] }, (x) => E.fijarEstado(x, "lista"));
  await modificar(con.datos, "u1", con.s.id, (x) => E.aprobar(x, con.s.escenas[0].id, true));
  await con.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: con.s.id, calidad: "Normal" }), { senal: senal(), dir: await con.dirSalida("a"), progreso: () => {} } as never);
  const g = con.falso.enviados[0].grafo;
  assert.equal(con.falso.enviados.length, 1, "solo la pendiente; la aprobada no se regenera");
  assert.ok(Object.values(g).some((n: any) => n.class_type === "IPAdapter"), "hay nodos IPAdapter en el grafo");
  assert.ok(con.falso.enviados[0].entradas.length >= 2, "las referencias se suben a ComfyUI");
  const esq = { ...NUCLEO, ...IPA, LoadImage: { input: { required: { image: [con.falso.enviados[0].entradas.map((e) => e.nombre)] } }, output: ["IMAGE", "MASK"] } };
  const val = validarWorkflow(g, esq as never); assert.equal(val.valido, true, JSON.stringify(val.incidencias));
  const sin = await preparar({ esquema: NUCLEO }, 1, guia);
  await sin.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: sin.s.id, calidad: "Normal" }), { senal: senal(), dir: await sin.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(Object.values(sin.falso.enviados[0].grafo).some((n: any) => n.class_type === "IPAdapter"), false);
  const v = versionDeEscena((await leer(sin.datos, "u1", sin.s.id))!.escenas[0])!;
  assert.ok(v.notas.some((n) => /ip-adapter|no disponible|no se usar/i.test(n)), `la versión declara lo no aplicado: ${v.notas.join(" | ")}`);
});

test("SIMULADO(ComfyUI): una escena con imagen base se transforma (img2img con denoise) en vez de generarse desde cero", async () => {
  const t = await preparar({}, 1, validarGuia({ ...guiaVacia(1), modeloId: "ckpt1" }));
  await modificar(t.datos, "u1", t.s.id, (x) => { x.escenas[0].base = { subidaId: "base1", denoise: 0.55 }; });
  await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }), { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never);
  const g = t.falso.enviados[0].grafo;
  assert.equal(g.latente.class_type, "VAEEncode"); assert.equal(g.ks.inputs.denoise, 0.55);
  assert.ok(t.falso.enviados[0].entradas.some((e) => e.nombre.startsWith("base.")));
  assert.equal((await leer(t.datos, "u1", t.s.id))!.escenas[0].versiones[0].origen, "transformada");
});

test("SIMULADO(ComfyUI): un corte a mitad se reanuda sin repetir lo guardado por el mismo trabajo (5 de 7 → solo 2 llamadas más)", async () => {
  const falso = comfyFalso({ fallaEn: 6 });
  const t = await preparar({}, 7, validarGuia({ ...guiaVacia(9), modeloId: "ckpt1" }), falso);
  const tr = trabajo({ secuenciaId: t.s.id, calidad: "Normal" }, "t-corte");
  const dir = await t.dirSalida("a");
  await assert.rejects(t.ej["secuencia-imagenes"].ejecutar(tr, { senal: senal(), dir, progreso: () => {} } as never), /Corte simulado/);
  let cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.deepEqual(cur.escenas.map((e) => e.estado), ["lista", "lista", "lista", "lista", "lista", "error", "pendiente"]);
  const antes = cur.escenas.slice(0, 5).map((e) => e.versiones[0].sha256);
  falso.enviados.length = 0;
  await t.ej["secuencia-imagenes"].ejecutar(tr, { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(falso.enviados.length, 2, "solo las 2 que faltaban");
  cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.ok(cur.escenas.every((e) => e.estado === "lista"));
  assert.deepEqual(cur.escenas.slice(0, 5).map((e) => e.versiones.length), [1, 1, 1, 1, 1], "las 5 guardadas no se duplicaron");
  assert.deepEqual(cur.escenas.slice(0, 5).map((e) => e.versiones[0].sha256), antes);
});

test("SIMULADO(ComfyUI): cancelar (pausar) deja lo hecho y la escena en curso vuelve a pendiente; reanudar termina", async () => {
  const ctl = new AbortController();
  const falso = comfyFalso({ alEjecutar: (n) => { if (n === 3) ctl.abort(); } });
  const t = await preparar({}, 5, validarGuia({ ...guiaVacia(9), modeloId: "ckpt1" }), falso);
  const tr = trabajo({ secuenciaId: t.s.id, calidad: "Normal" }, "t-pausa");
  await assert.rejects(t.ej["secuencia-imagenes"].ejecutar(tr, { senal: ctl.signal, dir: await t.dirSalida("a"), progreso: () => {} } as never), /cancelado/);
  let cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.equal(cur.escenas.filter((e) => e.estado === "lista").length, 2);
  assert.ok(!cur.escenas.some((e) => e.estado === "generando"), "ninguna queda «generando»");
  await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }, "t-reanuda"), { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never);
  cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.ok(cur.escenas.every((e) => e.estado === "lista"));
});

test("SIMULADO(ComfyUI): regenerar una escena deja INTACTAS (sha256) las aprobadas y las demás; la anterior queda en el historial", async () => {
  const t = await preparar({}, 4, validarGuia({ ...guiaVacia(3), modeloId: "ckpt1" }));
  await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }, "t1"), { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never);
  const ids = t.s.escenas.map((e) => e.id);
  await modificar(t.datos, "u1", t.s.id, (x) => { E.aprobar(x, ids[0], true); E.aprobar(x, ids[1], true); });
  const hash = async (id: string) => { const e = (await leer(t.datos, "u1", t.s.id))!.escenas.find((x) => x.id === id)!; return sha(await readFile(rutaArchivo(t.datos, "u1", t.s.id, versionDeEscena(e)!.archivo))); };
  const [h0, h1, h3] = [await hash(ids[0]), await hash(ids[1]), await hash(ids[3])];
  t.falso.enviados.length = 0;
  await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal", escenas: [ids[0], ids[2]] }, "t2"), { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(t.falso.enviados.length, 1, "solo la no aprobada pedida (la aprobada se ignora aunque se pida)");
  assert.equal(await hash(ids[0]), h0); assert.equal(await hash(ids[1]), h1); assert.equal(await hash(ids[3]), h3);
  const e2 = (await leer(t.datos, "u1", t.s.id))!.escenas[2];
  assert.equal(e2.versiones.length, 2); assert.equal(e2.versionActual, 2, "la anterior se conserva");
  assert.equal((await leer(t.datos, "u1", t.s.id))!.escenas[0].estado, "aprobada");
  const archivos = await readdir(join(t.datos, "secuencias", "u1", t.s.id, "escenas", ids[2])); assert.equal(archivos.length, 2);
});

test("SIMULADO(ComfyUI): mejorar a Ultra escala + refina con denoise bajo, conserva la original y no toca las aprobadas sin autorización", async () => {
  const t = await preparar({ esquema: ESQ_ESCALADO, recursos: [CKPT, UPSCALER] }, 3, validarGuia({ ...guiaVacia(3), modeloId: "ckpt1" }));
  await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }, "t1"), { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never);
  const ids = t.s.escenas.map((e) => e.id);
  await modificar(t.datos, "u1", t.s.id, (x) => E.aprobar(x, ids[0], true));
  const originales = (await leer(t.datos, "u1", t.s.id))!.escenas.map((e) => e.versiones[0].sha256);
  t.falso.enviados.length = 0;
  await t.ej["secuencia-mejora"].ejecutar(trabajo({ secuenciaId: t.s.id, escenas: "todas", calidad: "Ultra", incluirAprobadas: false }, "t-m", "secuencia-mejora"), { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(t.falso.enviados.length, 2, "las 2 no aprobadas");
  const g = t.falso.enviados[0].grafo;
  assert.equal(g.escalador.inputs.model_name, "4x-upscaler.pth"); assert.equal(g.escaladoModelo.class_type, "ImageUpscaleWithModel");
  assert.ok(g.ks.inputs.denoise <= 0.3 && g.ks2.inputs.denoise <= 0.3, "refinado con denoise bajo, dos pasadas en Ultra");
  assert.deepEqual(g.ks2.inputs.latent_image, ["ks", 0]);
  const val = validarWorkflow(g, { ...ESQ_ESCALADO, LoadImage: { input: { required: { image: [[t.falso.enviados[0].entradas[0].nombre]] } }, output: ["IMAGE", "MASK"] } } as never); assert.equal(val.valido, true, JSON.stringify(val.incidencias));
  const cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.equal(cur.escenas[0].versiones.length, 1, "la aprobada no se tocó"); assert.equal(cur.escenas[0].versiones[0].sha256, originales[0]);
  for (const k of [1, 2]) {
    const e = cur.escenas[k];
    assert.equal(e.versiones.length, 2); assert.equal(e.versiones[0].sha256, originales[k], "la original se conserva intacta");
    assert.equal(e.versiones[1].calidad, "Ultra"); assert.equal(e.versiones[1].origen, "mejorada"); assert.equal(e.versionActual, 2);
    assert.ok(e.versiones[1].notas.some((n) => /4x-upscaler/.test(n)));
    assert.equal(sha(await readFile(rutaArchivo(t.datos, "u1", t.s.id, e.versiones[0].archivo))), originales[k]);
  }
  // Con autorización explícita, la aprobada también se mejora (y su original sigue ahí).
  await t.ej["secuencia-mejora"].ejecutar(trabajo({ secuenciaId: t.s.id, escenas: "todas", calidad: "Ultra", incluirAprobadas: true }, "t-m2", "secuencia-mejora"), { senal: senal(), dir: await t.dirSalida("c"), progreso: () => {} } as never);
  const a = (await leer(t.datos, "u1", t.s.id))!.escenas[0];
  assert.equal(a.versiones.length, 2); assert.equal(a.versiones[0].sha256, originales[0]); assert.equal(a.estado, "aprobada");
  // Repetir no rehace lo que ya es Ultra.
  t.falso.enviados.length = 0;
  await t.ej["secuencia-mejora"].ejecutar(trabajo({ secuenciaId: t.s.id, escenas: "todas", calidad: "Ultra", incluirAprobadas: true }, "t-m3", "secuencia-mejora"), { senal: senal(), dir: await t.dirSalida("d"), progreso: () => {} } as never);
  assert.equal(t.falso.enviados.length, 0);
});

test("SIMULADO(ComfyUI): sin modelo de escalado la mejora usa lanczos y LO DECLARA; elegir Ultra al generar mejora cada escena en el mismo trabajo", async () => {
  const t = await preparar({}, 2, validarGuia({ ...guiaVacia(3), modeloId: "ckpt1" }));
  await t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Ultra" }, "t1"), { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never);
  assert.equal(t.falso.enviados.length, 4, "una generación + una mejora por escena");
  const cur = (await leer(t.datos, "u1", t.s.id))!;
  for (const e of cur.escenas) {
    assert.deepEqual(e.versiones.map((v) => v.calidad), ["Normal", "Ultra"]);
    assert.ok(e.versiones[1].notas.some((n) => /lanczos/i.test(n)), "declara que no hubo modelo de escalado");
  }
  assert.equal(t.falso.enviados[1].grafo.escalador, undefined);
});

test("ejecutores: sin ComfyUI o sin modelo la cola recibe un motivo (pendiente de validación), nunca una simulación", async () => {
  const sinComfy = await preparar({ comfy: false });
  assert.match((await sinComfy.ej["secuencia-imagenes"].disponible!())!, /ComfyUI/);
  const sinModelo = await preparar({ recursos: [] });
  assert.match((await sinModelo.ej["secuencia-mejora"].disponible!())!, /modelo de imagen/);
  assert.equal(await (await preparar()).ej["secuencia-imagenes"].disponible!(), null);
  assert.throws(() => sinComfy.ej["secuencia-imagenes"].validar!({ secuenciaId: "x", calidad: "Raro" }));
});

test("ejecutores: un LoRA de la guía que ya no está instalado bloquea las escenas con motivo (no se genera sin él)", async () => {
  const t = await preparar({ recursos: [CKPT] }, 2, validarGuia({ ...guiaVacia(3), modeloId: "ckpt1", loras: [{ id: "lora1", peso: 0.8 }] }));
  await assert.rejects(t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }), { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never), /LoRA/);
  const cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.ok(cur.escenas.every((e) => e.estado === "bloqueada" && /LoRA/.test(e.motivo ?? "")));
  assert.equal(t.falso.enviados.length, 0);
});

// ---- F2: reanudación con calidad, identidad y avisos -----------------------------------------------------------------------------
test("SIMULADO(ComfyUI): corte entre la base y la mejora Ultra: al reanudar el MISMO trabajo solo se ejecuta la mejora (no queda en Normal, no se duplica la base)", async () => {
  const falso = comfyFalso({ fallaEn: 2 }); // llamada 1 = base de la escena 1, llamada 2 = su mejora (falla)
  const t = await preparar({}, 2, validarGuia({ ...guiaVacia(5), modeloId: "ckpt1" }), falso);
  const tr = trabajo({ secuenciaId: t.s.id, calidad: "Ultra" }, "t-ultra");
  await assert.rejects(t.ej["secuencia-imagenes"].ejecutar(tr, { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never), /Corte simulado/);
  let cur = (await leer(t.datos, "u1", t.s.id))!;
  assert.deepEqual(cur.escenas[0].versiones.map((v) => v.calidad), ["Normal"]);
  assert.equal(cur.escenas[0].estado, "lista");
  const baseSha = cur.escenas[0].versiones[0].sha256;
  const previas = falso.enviados.length;
  await t.ej["secuencia-imagenes"].ejecutar(tr, { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(falso.enviados.length - previas, 3, "1 mejora de la escena 1 + base y mejora de la escena 2 (la base 1 NO se regenera)");
  cur = (await leer(t.datos, "u1", t.s.id))!;
  for (const e of cur.escenas) {
    assert.deepEqual(e.versiones.map((v) => v.calidad), ["Normal", "Ultra"], "cada escena termina en la calidad pedida, sin versiones duplicadas");
    assert.equal(versionDeEscena(e)!.calidad, "Ultra");
  }
  assert.equal(cur.escenas[0].versiones[0].sha256, baseSha, "la base original se conserva intacta");
  // Una tercera ejecución del mismo trabajo no hace nada más.
  const previas2 = falso.enviados.length;
  await t.ej["secuencia-imagenes"].ejecutar(tr, { senal: senal(), dir: await t.dirSalida("c"), progreso: () => {} } as never);
  assert.equal(falso.enviados.length, previas2);
});

test("SIMULADO(ComfyUI): cancelar durante la mejora y reanudar el mismo trabajo tampoco regenera la base", async () => {
  const ctl = new AbortController();
  const falso = comfyFalso({ alEjecutar: (n) => { if (n === 2) ctl.abort(); } });
  const t = await preparar({}, 1, validarGuia({ ...guiaVacia(5), modeloId: "ckpt1" }), falso);
  const tr = trabajo({ secuenciaId: t.s.id, calidad: "Medio" }, "t-medio");
  await assert.rejects(t.ej["secuencia-imagenes"].ejecutar(tr, { senal: ctl.signal, dir: await t.dirSalida("a"), progreso: () => {} } as never), /cancelado/);
  const previas = falso.enviados.length;
  await t.ej["secuencia-imagenes"].ejecutar(tr, { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(falso.enviados.length - previas, 1, "solo la mejora");
  const e = (await leer(t.datos, "u1", t.s.id))!.escenas[0];
  assert.deepEqual(e.versiones.map((v) => v.calidad), ["Normal", "Medio"]);
});

test("referencias: con bloqueo de identidad, un personaje cuya imagen ya no existe BLOQUEA la escena (no se genera); sin bloqueo solo avisa y el aviso se ve en la escena", async () => {
  const conIdent = await preparar({}, 2, validarGuia({ ...guiaVacia(1), modeloId: "ckpt1", bloqueos: ["identidad"], referencias: [{ subidaId: "borrada", rol: "personaje", nombre: "Marta" }] }));
  await assert.rejects(conIdent.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: conIdent.s.id, calidad: "Normal" }), { senal: senal(), dir: await conIdent.dirSalida("a"), progreso: () => {} } as never), /No se generó ninguna escena/);
  assert.equal(conIdent.falso.enviados.length, 0, "no se generó sin la referencia");
  const bloq = (await leer(conIdent.datos, "u1", conIdent.s.id))!;
  assert.ok(bloq.escenas.every((e) => e.estado === "bloqueada" && /Marta/.test(e.motivo ?? "") && /identidad/.test(e.motivo ?? "")), JSON.stringify(bloq.escenas.map((e) => [e.estado, e.motivo])));
  assert.ok(bloq.escenas.every((e) => e.versiones.length === 0));

  const sinIdent = await preparar({}, 1, validarGuia({ ...guiaVacia(1), modeloId: "ckpt1", bloqueos: [], referencias: [{ subidaId: "borrada", rol: "personaje", nombre: "Marta" }] }));
  await sinIdent.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: sinIdent.s.id, calidad: "Normal" }), { senal: senal(), dir: await sinIdent.dirSalida("b"), progreso: () => {} } as never);
  assert.equal(sinIdent.falso.enviados.length, 1, "sin bloqueo se genera igualmente");
  const e = (await leer(sinIdent.datos, "u1", sinIdent.s.id))!.escenas[0];
  assert.equal(e.estado, "lista");
  assert.match(e.motivo ?? "", /Marta.*ya no existe/, "el aviso queda en el estado de la escena");
  assert.ok(e.versiones[0].notas.some((n) => /Marta/.test(n)), "y también en las notas de la versión");
});

test("ejecutores: una secuencia dañada falla con ese motivo y no se reescribe", async () => {
  const t = await preparar({}, 1, validarGuia({ ...guiaVacia(1), modeloId: "ckpt1" }));
  const { writeFile } = await import("node:fs/promises");
  const ruta = join(t.datos, "secuencias", "u1", t.s.id, "secuencia.json");
  await writeFile(ruta, "{roto");
  await assert.rejects(t.ej["secuencia-imagenes"].ejecutar(trabajo({ secuenciaId: t.s.id, calidad: "Normal" }), { senal: senal(), dir: await t.dirSalida("a"), progreso: () => {} } as never), /dañada/);
  await assert.rejects(t.ej["secuencia-mejora"].ejecutar(trabajo({ secuenciaId: t.s.id, escenas: "todas", calidad: "Ultra", incluirAprobadas: false }, "m", "secuencia-mejora"), { senal: senal(), dir: await t.dirSalida("b"), progreso: () => {} } as never), /dañada/);
  assert.equal(await readFile(ruta, "utf8"), "{roto");
});
