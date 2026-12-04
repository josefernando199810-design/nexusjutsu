// Auditoría de modelos (Bloque M) — motor reanudable, huella, ejecutores de ComfyUI y Ollama contra servidores FALSOS, métricas y
// reanudación tras matar un proceso real. Real: HTTP local, ficheros, procesos hijo. Simulado: ComfyUI/Ollama/GPU (no hay GPU aquí).
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { cargarCasos, sustituir, type DefCaso } from "../../lib/lab/auditoria-modelos/casos.ts";
import { crearEjecutorComfy } from "../../lib/lab/auditoria-modelos/ejecutor-comfy.ts";
import { crearEjecutorOllama, listarModelosOllama } from "../../lib/lab/auditoria-modelos/ejecutor-ollama.ts";
import type { ModeloAuditable } from "../../lib/lab/auditoria-modelos/ejecutores.ts";
import { cargarPuntuaciones, generarHojaEvaluacion } from "../../lib/lab/auditoria-modelos/evaluacion.ts";
import { hashWorkflow, huellaCaso } from "../../lib/lab/auditoria-modelos/huella.ts";
import { Muestreador, sensorNvidiaSmi, type Sensor } from "../../lib/lab/auditoria-modelos/metricas.ts";
import { cargarResultados, crearMotor, rutasMotor } from "../../lib/lab/auditoria-modelos/motor.ts";
import { generarReferencias } from "../../lib/lab/auditoria-modelos/referencias.ts";
import { analizarEvidencia } from "../../lib/lab/auditoria-modelos/evidencia.ts";
import { escribirJsonAtomico, leerJsonl } from "../../lib/lab/auditoria-modelos/fsutil.ts";
import { dirTemporal, escribirSdxl, iniciarComfyFalso, iniciarOllamaFalso, type ComfyFalso } from "./auditoria-modelos-ayuda.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const ck = (id: string, extra: Partial<ModeloAuditable> = {}): ModeloAuditable => ({ id, nombre: `${id}.safetensors`, ruta: `/x/${id}.safetensors`, identidad: `sha-${id}`, motor: "comfyui", clase: "checkpoint", familia: "sdxl", funciones: ["texto-imagen"], nombreMotor: `${id}.safetensors`, ...extra });
let casosBase: DefCaso[];
const soloT2I = (): DefCaso[] => casosBase.filter((c) => c.id === "texto-imagen-checkpoint").map((c) => structuredClone(c));
const rapido = (c: DefCaso): DefCaso => { c.rapida.timeoutMs = 3000; if (c.calidad) { c.calidad.timeoutMs = 3000; } return c; };

before(async () => { casosBase = (await cargarCasos()).casos; });

describe("casos comparables", () => {
  it("se cargan los casos de todas las funciones pedidas y son JSON válidos", async () => {
    const { casos, errores } = await cargarCasos();
    assert.deepEqual(errores, []);
    const funciones = new Set(casos.map((c) => c.funcion));
    for (const f of ["texto-imagen", "imagen-imagen", "edicion", "lora", "texto-video", "imagen-video", "intercambio-movimiento", "segmentacion", "seguimiento", "restauracion", "escalado", "interpolacion", "asistente", "vision", "embeddings", "reranker", "voz"]) assert.ok(funciones.has(f as never), f);
  });
  it("los marcadores {{x}} se sustituyen conservando números", () => {
    const r = sustituir({ a: "{{n}}", b: ["x {{s}} y"], c: { d: "{{ref:imagen-base}}" } }, { n: 7, s: "hola", "ref:imagen-base": "subida.png" });
    assert.deepEqual(r, { a: 7, b: ["x hola y"], c: { d: "subida.png" } });
  });
  it("referencias sintéticas generadas con ffmpeg: PNG de 512×512, vídeo con fps y fotogramas, y sin binarios versionados", async (t) => {
    const d = await dirTemporal();
    const r = await generarReferencias(join(d, "ref"));
    if (r.errores.length) return t.skip(`ffmpeg no disponible: ${r.errores[0]}`);
    assert.deepEqual(await analizarEvidencia(r.rutas["imagen-base"]), { ancho: 512, alto: 512, fps: null, fotogramas: null, duracionS: null });
    const v = await analizarEvidencia(r.rutas["video-base"]);
    assert.equal(v.ancho, 512); assert.equal(v.fps, 16); assert.equal(v.fotogramas, 32);
    await rm(d, { recursive: true, force: true });
  });
});

describe("huella", () => {
  it("cambia con el modelo, el workflow, la versión del motor o la configuración; no con el orden de las claves", () => {
    const b = { sha256Modelo: "a", hashWorkflow: hashWorkflow({ x: 1, y: 2 }), config: { p: 1, q: 2 } };
    const h = huellaCaso(b);
    assert.equal(huellaCaso({ ...b, hashWorkflow: hashWorkflow({ y: 2, x: 1 }), config: { q: 2, p: 1 } }), h);
    assert.notEqual(huellaCaso({ ...b, sha256Modelo: "b" }), h);
    assert.notEqual(huellaCaso({ ...b, hashWorkflow: hashWorkflow({ x: 1, y: 3 }) }), h);
    assert.notEqual(huellaCaso({ ...b, versionMotor: "9.9.9" }), h);
    assert.notEqual(huellaCaso({ ...b, config: { p: 2, q: 2 } }), h);
  });
});

describe("motor con ComfyUI falso", () => {
  let d: string, srv: ComfyFalso;
  before(async () => { d = await dirTemporal(); srv = await iniciarComfyFalso({ fallo: (m) => (/oom/.test(m) ? "CUDA out of memory. Tried to allocate 2.00 GiB" : null), rechazar: (m) => /desaparecido/.test(m) }); });
  after(async () => { await srv.cerrar(); await rm(d, { recursive: true, force: true }); });

  const motor = (salida: string, extra: Partial<Parameters<typeof crearMotor>[0]> = {}) => crearMotor({ salida, ejecutores: { comfyui: crearEjecutorComfy({ url: srv.url, pollMs: 10 }) }, referencias: {}, sensores: [], ...extra });

  it("fase rápida + calidad; un fallo (OOM) no detiene a los demás; métricas, evidencia y liberación", async () => {
    const salida = join(d, "s1");
    const sensor: Sensor = async () => ({ vramMB: 9000, tempGpuC: 61, ramProcesoMB: 4200 });
    const m = motor(salida, { sensores: [sensor], intervaloMuestreoMs: 5 });
    const modelos = [ck("a-oom"), ck("b-bueno"), ck("c-bueno")];
    const tareas = m.planificar(modelos, soloT2I().map(rapido));
    assert.equal(tareas.length, 6, "3 modelos × (rápida + calidad)");
    const r = await m.ejecutar(tareas, { reanudar: true });
    assert.equal(r.fallidos, 1); assert.equal(r.ejecutados, 4); assert.equal(r.omitidos, 1, "la calidad del OOM se omite");
    const res = await cargarResultados(salida);
    const oom = res.get("a-oom|texto-imagen-checkpoint|rapida")!;
    assert.equal(oom.estado, "fallo"); assert.equal(oom.error!.tipo, "oom");
    const b = res.get("b-bueno|texto-imagen-checkpoint|rapida")!;
    assert.equal(b.estado, "ok");
    assert.deepEqual(b.metricas!.resolucion, { ancho: 1024, alto: 768 });
    assert.equal(b.metricas!.recursos.vramMaxMB, 9000); assert.equal(b.metricas!.recursos.tempGpuMaxC, 61); assert.equal(b.metricas!.recursos.ramProcesoMaxMB, 4200);
    assert.equal(b.metricas!.tiempoGeneracionMs, 750, "execution_success − execution_start del historial de ComfyUI");
    assert.ok(b.metricas!.tiempoLiberacionMs !== null && b.metricas!.vramLibreTrasLiberarMB === Math.round(16000000000 / 1048576));
    assert.equal(b.evaluacionVisual, null, "la evaluación visual no se mezcla con las métricas");
    assert.ok(b.evidencias.length === 1 && (await readFile(b.evidencias[0])).length > 20);
    const cal = res.get("b-bueno|texto-imagen-checkpoint|calidad")!;
    assert.equal(cal.metricas!.estabilidad.intentos, 3); assert.equal(cal.metricas!.estabilidad.exitos, 3); assert.equal(cal.metricas!.salidasIguales, true);
    assert.equal(res.get("a-oom|texto-imagen-checkpoint|calidad")!.estado, "omitido");
    assert.ok(srv.libres >= 5, "se libera el modelo tras cada caso");
    assert.ok((await leerJsonl(rutasMotor(salida).jsonl)).length >= 10);
  });

  it("sin sensor las métricas son null (nunca inventadas)", async () => {
    const mu = new Muestreador([sensorNvidiaSmi], 5); mu.iniciar();
    const r = await mu.detener();
    assert.equal(r.vramMaxMB, null); assert.equal(r.tempGpuMaxC, null); assert.equal(r.sensores.gpu, false);
  });

  it("no repite lo válido; invalida por huella (modelo o workflow); los fallos deterministas no se repiten salvo reintentarFallos", async () => {
    const salida = join(d, "s2");
    const casos = soloT2I().map(rapido);
    const modelos = [ck("m1"), ck("m2-oom")];
    let m = motor(salida);
    await m.ejecutar(m.planificar(modelos, casos, { fase: "rapida" }), { reanudar: true });
    const antes = srv.prompts.length;
    // Misma huella: todo reutilizado, ni un prompt más.
    m = motor(salida);
    let r = await m.ejecutar(m.planificar(modelos, casos, { fase: "rapida" }), { reanudar: true });
    assert.equal(r.reutilizados, 2); assert.equal(srv.prompts.length, antes);
    // Cambia el contenido del modelo (otro SHA-256): solo ese se repite.
    r = await m.ejecutar(m.planificar([ck("m1", { identidad: "sha-NUEVO" }), modelos[1]], casos, { fase: "rapida" }), { reanudar: true });
    assert.equal(r.reutilizados, 1); assert.equal(r.ejecutados, 1); assert.equal(srv.prompts.length, antes + 1);
    // Cambia el workflow: se invalida.
    const otro = structuredClone(casos); (otro[0].rapida.workflow as Record<string, { inputs: Record<string, unknown> }>)["5"].inputs.sampler_name = "dpmpp_2m";
    r = await m.ejecutar(m.planificar(modelos, otro, { fase: "rapida" }), { reanudar: true });
    assert.equal(r.reutilizados, 0); assert.equal(srv.prompts.length, antes + 3);
    // Reintentar fallos explícitamente.
    const n = srv.prompts.length;
    const m2 = motor(salida, { reintentarFallos: true });
    await m2.ejecutar(m2.planificar([modelos[1]], otro, { fase: "rapida" }), { reanudar: true });
    assert.equal(srv.prompts.length, n + 1);
    // Sin reanudar: vuelve a ejecutar todo.
    await m.ejecutar(m.planificar([modelos[0]], otro, { fase: "rapida" }), { reanudar: false });
    assert.equal(srv.prompts.length, n + 2);
  });

  it("modelo que ComfyUI no ve → no-disponible; sin workflow comparable → no-aplicable hasta aportarlo (la huella cambia)", async () => {
    const salida = join(d, "s3");
    const m = motor(salida, { carpetaWorkflows: join(d, "wf") });
    const casos = casosBase.filter((c) => ["texto-imagen-checkpoint", "texto-imagen-difusion"].includes(c.id)).map((c) => rapido(structuredClone(c)));
    const modelos = [ck("desaparecido"), ck("flux", { clase: "modelo-imagen", familia: "flux1" })];
    await m.ejecutar(m.planificar(modelos, casos, { fase: "rapida" }), { reanudar: true });
    const res = await cargarResultados(salida);
    assert.equal(res.get("desaparecido|texto-imagen-checkpoint|rapida")!.error!.tipo, "no-disponible");
    assert.equal(res.get("flux|texto-imagen-difusion|rapida")!.estado, "no-aplicable");
    const antes = srv.prompts.length;
    await mkdir(join(d, "wf"), { recursive: true });
    await writeFile(join(d, "wf", "texto-imagen-difusion.api.json"), JSON.stringify({ "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "{{modelo}}" } }, "7": { class_type: "SaveImage", inputs: { images: ["1", 0] } } }));
    const r = await m.ejecutar(m.planificar([modelos[1]], casos, { fase: "rapida" }), { reanudar: true });
    assert.equal(r.ejecutados, 1); assert.equal(srv.prompts.length, antes + 1);
  });

  it("timeout → interrumpe el trabajo y es un fallo TRANSITORIO (se reintenta al reanudar)", async () => {
    const salida = join(d, "s4");
    const casos = soloT2I().map((c) => { c.rapida.timeoutMs = 1000; return c; });
    const m = motor(salida);
    srv.retener((x) => x === "lento.safetensors");
    const lento = ck("lento");
    let r = await m.ejecutar(m.planificar([lento], casos, { fase: "rapida" }), { reanudar: true });
    assert.equal(r.fallidos, 1);
    assert.equal((await cargarResultados(salida)).get("lento|texto-imagen-checkpoint|rapida")!.error!.tipo, "timeout");
    assert.ok(srv.interrupciones >= 1);
    srv.soltar();
    r = await m.ejecutar(m.planificar([lento], casos, { fase: "rapida" }), { reanudar: true });
    assert.equal(r.ejecutados, 1, "el timeout se reintentó y ahora pasa");
  });

  it("LoRA: el caso monta LoraLoader con la base compatible y sube las referencias de imagen", async (t) => {
    const salida = join(d, "s5");
    const refs = await generarReferencias(join(d, "refs"), ["imagen-base"]);
    if (refs.errores.length) return t.skip("ffmpeg no disponible");
    const m = motor(salida, { referencias: refs.rutas });
    const casos = casosBase.filter((c) => ["lora-sobre-base", "imagen-imagen-checkpoint"].includes(c.id)).map((c) => rapido(structuredClone(c)));
    const lora = ck("estilo", { clase: "lora", funciones: ["lora"], baseNombreMotor: "sdxl-base.safetensors" });
    await m.ejecutar(m.planificar([lora, ck("sd-i2i", { funciones: ["imagen-imagen"] })], casos, { fase: "rapida" }), { reanudar: true });
    const pl = srv.prompts.find((p) => p.cuerpo.prompt["8"]?.class_type === "LoraLoader")!;
    assert.equal(pl.cuerpo.prompt["8"].inputs.lora_name, "estilo.safetensors");
    assert.equal(pl.cuerpo.prompt["1"].inputs.ckpt_name, "sdxl-base.safetensors");
    assert.ok(srv.subidas >= 1);
    const i2i = srv.prompts.find((p) => p.cuerpo.prompt["8"]?.class_type === "LoadImage")!;
    assert.match(String(i2i.cuerpo.prompt["8"].inputs.image), /^subida_\d+\.png$/);
  });
});

describe("ejecutor de Ollama contra un servidor falso", () => {
  it("chat, embeddings, visión y reranker; descarga con keep_alive 0; errores clasificados", async (t) => {
    const srv = await iniciarOllamaFalso({ modelos: ["asistente:7b", "nomic-embed-text", "roto:1b"], error: (m) => (m === "roto:1b" ? "model requires more system memory (out of memory)" : null) });
    const d = await dirTemporal();
    try {
      const refs = await generarReferencias(join(d, "refs"), ["imagen-base"]);
      const modelos = (await listarModelosOllama({ url: srv.url })).map((x) => x.nombre);
      assert.deepEqual(modelos, ["asistente:7b", "nomic-embed-text", "roto:1b"]);
      const oll = (id: string, f: ModeloAuditable["funciones"]): ModeloAuditable => ({ id: `ollama:${id}`, nombre: id, ruta: null, identidad: `digest-${id}`, motor: "ollama", funciones: f, nombreMotor: id });
      const m = crearMotor({ salida: join(d, "s"), ejecutores: { ollama: crearEjecutorOllama({ url: srv.url }) }, referencias: refs.rutas, sensores: [] });
      const casos = casosBase.filter((c) => c.motor === "ollama");
      const todos = [oll("asistente:7b", ["asistente", "vision", "reranker"]), oll("nomic-embed-text", ["embeddings"]), oll("roto:1b", ["asistente"]), oll("fantasma:1b", ["asistente"])];
      const r = await m.ejecutar(m.planificar(todos, casos, { fase: "rapida" }), { reanudar: true });
      const res = await cargarResultados(join(d, "s"));
      const chat = res.get("ollama:asistente:7b|asistente-conversacion|rapida")!;
      assert.equal(chat.estado, "ok"); assert.equal(chat.metricas!.tokensPorSegundo, 20); assert.equal(chat.metricas!.tiempoCargaMs, 500); assert.equal(chat.metricas!.tiempoCargaOrigen, "informado-por-el-motor");
      assert.equal(res.get("ollama:nomic-embed-text|embeddings-texto|rapida")!.metricas!.dimEmbedding, 4);
      assert.equal(res.get("ollama:roto:1b|asistente-conversacion|rapida")!.error!.tipo, "oom");
      assert.equal(res.get("ollama:fantasma:1b|asistente-conversacion|rapida")!.error!.tipo, "no-disponible");
      assert.equal(res.get("ollama:asistente:7b|reranker-puntuacion|rapida")!.estado, "ok");
      if (!refs.errores.length) {
        const vis = srv.peticiones.find((p) => Array.isArray((p.cuerpo.messages as { images?: string[] }[] | undefined)?.[0]?.images));
        assert.ok(vis && /^[A-Za-z0-9+/=]{20,}$/.test((vis.cuerpo.messages as { images: string[] }[])[0].images[0]), "la imagen de referencia viaja en base64");
        assert.equal(res.get("ollama:asistente:7b|vision-descripcion|rapida")!.estado, "ok");
      } else t.diagnostic("ffmpeg no disponible: caso de visión no comprobado");
      assert.ok(srv.peticiones.some((p) => p.ruta === "/api/generate" && p.cuerpo.keep_alive === 0), "descarga explícita del modelo");
      assert.equal(srv.cargados.size, 0, "ningún modelo queda cargado");
      assert.ok(r.fallidos === 2);
    } finally { await srv.cerrar(); await rm(d, { recursive: true, force: true }); }
  });
});

describe("hoja de evaluación visual", () => {
  it("se genera aparte de las métricas, conserva lo puntuado al regenerar y alimenta las puntuaciones", async () => {
    const d = await dirTemporal();
    const srv = await iniciarComfyFalso();
    try {
      const m = crearMotor({ salida: d, ejecutores: { comfyui: crearEjecutorComfy({ url: srv.url, pollMs: 10 }) }, sensores: [] });
      await m.ejecutar(m.planificar([ck("a"), ck("b")], soloT2I().map(rapido), { fase: "rapida" }), { reanudar: true });
      const h = await generarHojaEvaluacion(d, await cargarResultados(d));
      assert.equal(h.filas, 2); assert.match(h.markdown, /Hoja de evaluación visual/);
      const f = JSON.parse(await readFile(h.json, "utf8"));
      f.evaluaciones[0].puntuacion = 8; f.evaluaciones[0].evaluador = "Codex"; f.evaluaciones[0].notas = "buena anatomía";
      await escribirJsonAtomico(h.json, f);
      await generarHojaEvaluacion(d, await cargarResultados(d));
      const p = await cargarPuntuaciones(d);
      assert.equal(p.size, 1); assert.equal([...p.values()][0], 8);
    } finally { await srv.cerrar(); await rm(d, { recursive: true, force: true }); }
  });
});

describe("reanudación tras matar el proceso a mitad (proceso hijo real)", () => {
  it("el hijo muere con SIGKILL en mitad de un caso; al reanudar no se repite lo válido y se completa el resto", async () => {
    const d = await dirTemporal();
    const srv = await iniciarComfyFalso();
    try {
      const L = join(d, "modelos"); await mkdir(L, { recursive: true });
      await escribirSdxl(join(L, "a-primero.safetensors"), "a"); await escribirSdxl(join(L, "b-segundo.safetensors"), "b"); await escribirSdxl(join(L, "c-tercero.safetensors"), "c");
      const carpetaCasos = join(d, "casos"); await mkdir(carpetaCasos, { recursive: true });
      const c = soloT2I()[0]; c.rapida.timeoutMs = 20_000; delete (c as Partial<DefCaso>).calidad;
      await writeFile(join(carpetaCasos, "texto-imagen-checkpoint.json"), JSON.stringify(c));
      const salida = join(d, "salida");
      const script = join(process.cwd(), "scripts", "auditoria", "modelos.mjs");
      const args = ["--experimental-strip-types", "--no-warnings", script, "probar", "--salida", salida, "--ubicacion", L, "--comfy-url", srv.url, "--carpeta-casos", carpetaCasos, "--fase", "rapida", "--sin-sensores", "--poll-ms", "20", "--reanudar"];
      const nombrePrompts = (n: string) => srv.prompts.filter((p) => p.modelo === n).length;
      srv.retener((m) => /b-segundo/.test(m)); // el 2.º caso se queda «en ejecución»
      const hijo = spawn(process.execPath, args, { stdio: "ignore" });
      await esperarCondicion("el motor envió el 2.º modelo a ComfyUI", async () => nombrePrompts("b-segundo.safetensors") === 1, 60_000);
      assert.equal(nombrePrompts("a-primero.safetensors"), 1);
      const antes = await cargarResultados(salida);
      assert.equal(antes.get(`${[...antes.keys()][0]}`)?.estado, "ok", "el 1.º caso ya estaba guardado antes de la muerte");
      assert.equal(antes.size, 1);
      const muerto = new Promise((ok) => hijo.once("exit", (cod, sig) => ok({ cod, sig })));
      hijo.kill("SIGKILL");
      assert.equal(((await muerto) as { sig: string }).sig, "SIGKILL");
      srv.soltar();
      const hijo2 = spawn(process.execPath, args, { stdio: "ignore" });
      const codigo = await new Promise<number | null>((ok) => hijo2.once("exit", (c2) => ok(c2)));
      assert.equal(codigo, 0);
      const res = await cargarResultados(salida);
      assert.equal(res.size, 3); assert.ok([...res.values()].every((r) => r.estado === "ok"));
      assert.equal(nombrePrompts("a-primero.safetensors"), 1, "lo válido no se repite");
      assert.equal(nombrePrompts("b-segundo.safetensors"), 2, "el caso interrumpido se rehace");
      assert.equal(nombrePrompts("c-tercero.safetensors"), 1);
      const lineas = await leerJsonl<{ evento: string; clave?: string }>(rutasMotor(salida).jsonl);
      assert.ok(lineas.some((l) => l.evento === "inicio" && /b-segundo/.test(l.clave ?? "")), "el JSONL conserva el inicio del caso interrumpido");
    } finally { await srv.cerrar(); await rm(d, { recursive: true, force: true }); }
  });
});
