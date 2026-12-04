// Etapas 10 «fragmentos» y 11 «continuidad» de GENJUTSU. REAL: ffmpeg/ffprobe, manifiesto, sha256, reanudación y las etapas 13 y 16.
// SIMULADO: el motor de vídeo (GPU) es un motor FALSO que recorta clips del vídeo de movimiento con ffmpeg, y las etapas 2-5, 7-9 las
// rellenan manejadores sintéticos. Ningún motor real (LightX2V/ComfyUI) se ha ejecutado: PENDIENTE de ejecución real en Codex.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutarEtapas, type Manejador } from "../../lib/lab/etapas/ejecutar.ts";
import { readManifest } from "../../lib/lab/etapas/manifiesto.ts";
import { construirPlanDetallado } from "../../lib/lab/genjutsu/etapas.ts";
import { manejadoresFfmpegGenjutsu } from "../../lib/lab/etapas/manejadores-ffmpeg.ts";
import { manejadoresFragmentosGenjutsu } from "../../lib/lab/etapas/manejadores-fragmentos.ts";
import { leerFragmentosJson, type MotorFragmentos, type SolicitudFragmento } from "../../lib/lab/etapas/fragmentos-contrato.ts";
import { motorFragmentosDesdeEjecutor } from "../../lib/lab/motores/adaptadores/fragmentos.ts";
import { ejecutorBloqueado } from "../../lib/lab/motores/adaptadores/comun.ts";
import { medirSalida } from "../../lib/lab/continuidad/union-completa.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { prepararCarpetaTrabajo } from "../../lib/lab/app/nucleo/trabajos.ts";
import { ejecutarEtapasGenjutsu } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";

const skip = spawnSync("ffmpeg", ["-version"]).status === 0 ? false : "ffmpeg no instalado";
const FPS = 8, SEG = 4, ANCHO = 160, ALTO = 120;
const ffmpeg = (...a: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...a]);
const existe = (r: string) => access(r).then(() => true, () => false);

const plan = (extra: Record<string, unknown> = {}) => construirPlanDetallado("intercambio_movimiento", {
  videoId: "vid1", duracionSeg: SEG, fps: FPS, instruccion: "bailarina a gato", tieneAudio: false, tieneLabios: false, maxFramesFragmento: 13, solapamiento: 4,
  asignaciones: [{ origenId: "a", destinoId: "d", referencias: ["r1"], anatomia: "humanoide" }], modelo: { nombre: "wan-falso", version: "0" }, ...extra,
}).plan;

/** Etapas 2-5, 7-9 sintéticas (en la realidad las hace ComfyUI): escriben lo que declaran; el movimiento es un vídeo lavfi real. */
const sinteticas = (): Record<string, Manejador> => {
  const hacer: Manejador = async (ctx) => {
    const archivos = [];
    for (const i of (ctx.etapa.intermedios ?? [])) {
      const ruta = await ctx.rutaSalida(i.nombre);
      if (i.nombre === "movimiento.mp4") ffmpeg("-f", "lavfi", "-i", `testsrc2=size=${ANCHO}x${ALTO}:rate=${FPS}:duration=${SEG}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", ruta);
      else if (i.nombre.endsWith(".mp4")) ffmpeg("-f", "lavfi", "-i", `color=c=gray:size=${ANCHO}x${ALTO}:rate=${FPS}:duration=1`, "-c:v", "libx264", "-pix_fmt", "yuv420p", ruta);
      else if (i.nombre.endsWith(".png")) ffmpeg("-f", "lavfi", "-i", `color=c=red:size=32x32`, "-frames:v", "1", ruta);
      else await writeFile(ruta, i.nombre === "instrucciones.json" ? JSON.stringify({ instruccion: "bailarina a gato" }) : "{}");
      archivos.push({ nombre: i.nombre });
    }
    return { archivos };
  };
  return Object.fromEntries(["seguimiento_personajes", "extraccion_pose", "profundidad_camara", "mascaras", "instrucciones", "preparacion", "movimiento"].map((id) => [id, hacer]));
};

type Falso = { llamadas: SolicitudFragmento[]; motor: MotorFragmentos; fallaEn?: string; devuelveMal?: string; sinLiberar: number };
/** Motor FALSO: recorta del vídeo de movimiento el tramo del fragmento (relleno clonando el último fotograma). */
const motorFalso = (opciones: { fallaEn?: string; devuelveMal?: string } = {}): Falso => {
  const f: Falso = { llamadas: [], sinLiberar: 0, motor: undefined as unknown as MotorFragmentos, ...opciones };
  const m: MotorFragmentos = async (s) => {
    f.llamadas.push(s);
    if (f.fallaEn === s.id) throw new Error("fallo simulado del motor (memoria de GPU)");
    const n = f.devuelveMal === s.id ? s.frames - 1 : s.frames;
    ffmpeg("-i", s.movimiento.ruta, "-vf", `tpad=stop_mode=clone:stop=16,trim=start_frame=${s.movimiento.inicioFotograma}:end_frame=${s.movimiento.inicioFotograma + n},setpts=PTS-STARTPTS`, "-c:v", "libx264", "-pix_fmt", "yuv420p", s.salida);
  };
  m.liberar = async () => { f.sinLiberar += 1; };
  f.motor = m;
  return f;
};

const correr = (dir: string, p: ReturnType<typeof plan>, video: string, motor?: MotorFragmentos, jobId = "trabajo1") =>
  ejecutarEtapas({ plan: p, dir, jobId, ownerId: "dueno1", manejadores: { ...manejadoresFfmpegGenjutsu({ video }), ...sinteticas(), ...manejadoresFragmentosGenjutsu({ motor }) }, continuarIndependientes: false });

const fuente = async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-e1011-fuente-"));
  const v = join(d, "origen.mp4");
  ffmpeg("-f", "lavfi", "-i", `testsrc2=size=${ANCHO}x${ALTO}:rate=${FPS}:duration=${SEG}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", v);
  return { d, v };
};

test("[real] sin motor: la etapa 10 queda bloqueada con motivo, sin escribir fragmentos ni simular nada", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const r = await correr(dir, plan(), src.v, undefined);
    assert.equal(r.estado, "bloqueada");
    assert.equal(r.detenidaEn, "fragmentos");
    assert.match(r.motivo ?? "", /No hay motor de generación de vídeo/);
    const est = Object.fromEntries(r.etapas.map((e) => [e.stageId, e]));
    assert.equal(est.fragmentos.estado, "bloqueada");
    for (const id of ["continuidad", "union", "exportacion"]) assert.equal(est[id].estado, "pendiente", `${id} no se ejecuta`);
    const sub = await readdir(join(dir, "fragmentos")).catch(() => [] as string[]);
    assert.deepEqual(sub, [], "sin efectos: ni un archivo de fragmentos");
    const m = await readManifest(dir);
    assert.deepEqual(m?.entries.fragmentos.files, []);
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] adaptador: un ejecutor sin servidor/nodo (ErrorBloqueado) deja la etapa bloqueada con SU motivo", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const motor = motorFragmentosDesdeEjecutor(ejecutorBloqueado("lightx2v", "el servidor de LightX2V no está configurado (Pendiente de GPU)."), { motorId: "lightx2v" });
    const r = await correr(dir, plan(), src.v, motor);
    assert.equal(r.estado, "bloqueada");
    assert.match(r.motivo ?? "", /lightx2v: el servidor de LightX2V no está configurado/);
    assert.deepEqual(await readdir(join(dir, "fragmentos")).catch(() => []), []);
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] adaptador: pasa artefactos y parámetros al ejecutor y copia el resultado", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const vistos: Array<{ id: string; art: Record<string, string> }> = [];
    let cargas = 0, descargas = 0;
    const ejecutor = {
      async cargar() { cargas++; }, async descargar() { descargas++; },
      async ejecutar(paso: { paso: { id: string }; salidas: string[] }, _s: AbortSignal | undefined, art: Readonly<Record<string, string>>) {
        const p = JSON.parse(art.parametros); vistos.push({ id: p.id, art: { ...art } });
        const ruta = join(dir, `${p.id}-motor.mp4`);
        ffmpeg("-i", art.movimiento, "-vf", `tpad=stop_mode=clone:stop=16,trim=start_frame=${p.inicioMovimiento}:end_frame=${p.inicioMovimiento + p.frames},setpts=PTS-STARTPTS`, "-c:v", "libx264", "-pix_fmt", "yuv420p", ruta);
        return { [paso.salidas[0]]: ruta };
      },
    };
    const r = await correr(dir, plan(), src.v, motorFragmentosDesdeEjecutor(ejecutor, { motorId: "comfyui" }));
    assert.equal(r.estado, "completada", JSON.stringify(r.etapas.map((e) => [e.stageId, e.estado, e.motivo])));
    assert.equal(cargas, 1, "carga el motor una sola vez"); assert.equal(descargas, 1, "lo descarga al terminar");
    assert.ok(vistos.length >= 3 && vistos[0].id === "frag-001");
    assert.equal(vistos[0].art.imagen_inicial, undefined, "el primero no lleva imagen inicial");
    assert.ok(vistos[1].art.imagen_inicial && await existe(vistos[1].art.imagen_inicial), "el segundo continúa: imagen inicial existente");
    const p1 = JSON.parse(vistos[1].art.parametros);
    assert.equal(p1.frames, 13); assert.equal(p1.fps, FPS); assert.equal(p1.continuaEscena, true);
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] con motor falso: 10 escribe fragmentos válidos, 11 aplica continuidad, 13 une y 16 exporta", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const falso = motorFalso();
    const r = await correr(dir, plan(), src.v, falso.motor);
    assert.equal(r.estado, "completada", JSON.stringify(r.etapas.map((e) => [e.stageId, e.estado, e.motivo])));
    const lista = leerFragmentosJson(await readFile(join(dir, "fragmentos", "fragmentos.json"), "utf8"));
    assert.equal(lista.fps, FPS); assert.equal(lista.ancho, ANCHO); assert.equal(lista.alto, ALTO);
    assert.ok(lista.fragmentos.length >= 3, `fragmentos: ${lista.fragmentos.length}`);
    for (const f of lista.fragmentos) {
      assert.equal((f.frames - 1) % 4, 0, "regla 4k+1");
      const med = await medirSalida(nodeExec, join(dir, "fragmentos", f.archivo));
      assert.equal(med.fotogramas, f.frames);
    }
    assert.equal(lista.fragmentos[0].continuesScene, false);
    assert.ok(lista.fragmentos.slice(1).every((f) => f.continuesScene && f.overlapFrames === 4));
    assert.equal(lista.fragmentos.reduce((a, f) => a + f.usefulFrames - f.overlapFrames, 0), FPS * SEG, "los útiles sin solape suman el vídeo entero");
    // Continuidad al generar: cada fragmento que continúa recibió el último fotograma del anterior (existente y de ese anterior).
    assert.equal(falso.llamadas[0].imagenInicial, null);
    for (const s of falso.llamadas.slice(1)) {
      assert.ok(s.ultimoFotogramaAnterior && await existe(s.ultimoFotogramaAnterior), `último fotograma para ${s.id}`);
      assert.ok(s.imagenInicial && s.referenciasContinuidad.length >= 1 && s.referenciasContinuidad.length <= 4);
      assert.match(s.ultimoFotogramaAnterior as string, /ref_frag-\d{3}_f\d{5}\.png$/);
      assert.equal(s.prompt, "bailarina a gato");
    }
    assert.equal(falso.sinLiberar, 1, "el motor se libera una vez al terminar");
    // Etapa 11: costuras medidas (el motor falso recorta del mismo vídeo: se parecen), recortes y fotogramas esperados.
    const cont = JSON.parse(await readFile(join(dir, "continuidad", "continuidad.json"), "utf8"));
    const medidas = (cont.costuras as any[]).filter((c) => c.medida);
    assert.equal(medidas.length, lista.fragmentos.length - 1);
    for (const c of medidas) { assert.ok(c.ssimMin > 0.6, `ssim ${c.ssimMin}`); assert.equal(c.estado, "correcta"); }
    assert.deepEqual(cont.advertencias, []);
    assert.ok((await readFile(join(dir, "continuidad", "referencias_cont.png"))).length > 100);
    // 13: la unión obedece al contrato y mide lo que 11 había previsto.
    const u = await medirSalida(nodeExec, join(dir, "union", "union.mp4"));
    const informeUnion = JSON.parse(await readFile(join(dir, "union", "union.json"), "utf8"));
    assert.equal(informeUnion.duracion.correcta, true);
    assert.equal(u.fotogramas, cont.fotogramasEsperadosTrasUnir, "11 predice exactamente los fotogramas que produce 13");
    // 16: exporta a partir de la unión.
    const fin = await medirSalida(nodeExec, join(dir, "exportacion", "final.mp4"));
    assert.equal(fin.fotogramas, u.fotogramas);
    // Todo lo escrito está en el manifiesto con su sha256.
    const m = await readManifest(dir);
    assert.ok(m?.entries.fragmentos.files.some((f) => f.path === "fragmentos/frag-001.mp4"));
    assert.equal(m?.entries.fragmentos.status, "done");
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] recuperación: un fallo a mitad conserva los fragmentos hechos y al reanudar solo se repite lo que falta", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const p = plan();
    const roto = motorFalso({ fallaEn: "frag-003" });
    const r1 = await correr(dir, p, src.v, roto.motor);
    assert.equal(r1.estado, "fallida"); assert.equal(r1.detenidaEn, "fragmentos");
    assert.match(r1.motivo ?? "", /memoria de GPU/);
    assert.deepEqual(roto.llamadas.map((s) => s.id), ["frag-001", "frag-002", "frag-003"]);
    const m1 = await readManifest(dir);
    const parciales = m1?.entries.fragmentos.files.map((f) => f.path).sort();
    assert.deepEqual(parciales, ["fragmentos/frag-001.mp4", "fragmentos/frag-002.mp4", "fragmentos/progreso.json"]);
    assert.equal(m1?.entries.fragmentos.status, "failed");
    // Como hace la cola al reanudar: la carpeta conserva solo lo que respalda el manifiesto.
    assert.equal((await prepararCarpetaTrabajo(dir, { id: "trabajo1", ownerId: "dueno1" })).reanuda, true);
    assert.ok(await existe(join(dir, "fragmentos", "frag-002.mp4")));
    const sano = motorFalso();
    const r2 = await correr(dir, p, src.v, sano.motor);
    assert.equal(r2.estado, "completada", JSON.stringify(r2.etapas.map((e) => [e.stageId, e.estado, e.motivo])));
    assert.ok(!sano.llamadas.some((s) => s.id === "frag-001" || s.id === "frag-002"), `no repite los válidos: ${sano.llamadas.map((s) => s.id)}`);
    assert.equal(sano.llamadas[0].id, "frag-003");
    assert.ok(sano.llamadas[0].ultimoFotogramaAnterior && await existe(sano.llamadas[0].ultimoFotogramaAnterior), "extrae la referencia del fragmento reutilizado");
    const est = Object.fromEntries(r2.etapas.map((e) => [e.stageId, e]));
    assert.equal(est.analisis_escena.reutilizada, true); assert.equal(est.movimiento.reutilizada, true);
    const prog = JSON.parse(await readFile(join(dir, "fragmentos", "progreso.json"), "utf8"));
    assert.deepEqual(prog.ultimaEjecucion.filter((x: any) => x.accion === "reutilizado").map((x: any) => x.id), ["frag-001", "frag-002"]);
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] fragmento corrupto: se detecta por sha256 y se regenera solo ese (los demás válidos no se repiten)", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const p = plan();
    const a = motorFalso();
    assert.equal((await correr(dir, p, src.v, a.motor)).estado, "completada");
    const buenoAntes = await readFile(join(dir, "fragmentos", "frag-002.mp4"));
    await writeFile(join(dir, "fragmentos", "frag-002.mp4"), Buffer.concat([buenoAntes.subarray(0, 200), Buffer.from("corrupto")]));
    const b = motorFalso();
    const r = await correr(dir, p, src.v, b.motor);
    assert.equal(r.estado, "completada", JSON.stringify(r.etapas.map((e) => [e.stageId, e.estado, e.motivo])));
    assert.equal(b.llamadas[0].id, "frag-002");
    assert.ok(!b.llamadas.some((s) => s.id === "frag-001"), "frag-001 estaba íntegro");
    const prog = JSON.parse(await readFile(join(dir, "fragmentos", "progreso.json"), "utf8"));
    const reg = prog.ultimaEjecucion.find((x: any) => x.id === "frag-002");
    assert.equal(reg.accion, "regenerado"); assert.match(reg.motivo, /dañado/);
    assert.equal((await medirSalida(nodeExec, join(dir, "fragmentos", "frag-002.mp4"))).fotogramas, 13);
    // La unión corrió de nuevo con el fragmento sano.
    assert.equal(JSON.parse(await readFile(join(dir, "union", "union.json"), "utf8")).duracion.correcta, true);
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] un fragmento mal formado del motor (fotogramas de menos) no se acepta ni se anota", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const mal = motorFalso({ devuelveMal: "frag-002" });
    const r = await correr(dir, plan(), src.v, mal.motor);
    assert.equal(r.estado, "fallida");
    assert.match(r.motivo ?? "", /devolvió 12 fotogramas para «frag-002» y se pedían 13/);
    const m = await readManifest(dir);
    assert.deepEqual(m?.entries.fragmentos.files.map((f) => f.path).sort(), ["fragmentos/frag-001.mp4", "fragmentos/progreso.json"]);
    assert.ok(!(await existe(join(dir, "fragmentos", "frag-002.mp4"))), "el fragmento mal formado no queda como válido");
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] invalidación coherente: cambiar la semilla repite todos los fragmentos; repetir sin cambios no llama al motor", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const a = motorFalso();
    assert.equal((await correr(dir, plan(), src.v, a.motor)).estado, "completada");
    const n = a.llamadas.length;
    const b = motorFalso();
    const r = await correr(dir, plan({ semilla: 99 }), src.v, b.motor);
    assert.equal(r.estado, "completada");
    assert.equal(b.llamadas.length, n, "con otra semilla se rehacen todos");
    const est = Object.fromEntries(r.etapas.map((e) => [e.stageId, e]));
    assert.equal(est.movimiento.reutilizada, true, "lo anterior a la 10 no se toca");
    assert.ok(est.fragmentos.invalidacion);
    assert.equal(est.continuidad.invalidacion?.origen, "fragmentos");
    // Misma semilla otra vez: todo reutilizado, el motor no se llama.
    const c = motorFalso();
    const r3 = await correr(dir, plan({ semilla: 99 }), src.v, c.motor);
    assert.equal(c.llamadas.length, 0);
    assert.ok(r3.etapas.filter((e) => e.estado === "completada").every((e) => e.reutilizada === true));
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});

test("[real] cableado en ejecutarEtapasGenjutsu: con motorFragmentos corre 10, 11, 13 y 16; sin él la 10 queda bloqueada", { skip }, async () => {
  const src = await fuente(); const dir = await mkdtemp(join(tmpdir(), "nx-e1011-"));
  try {
    const t: TrabajoFila = {
      id: "job1", ownerId: "u1", tipo: "genjutsu", titulo: "t", parametros: { entrada: "vid1", peticion: { tool: "intercambio-movimiento", videoId: "vid1", assignments: [{ identityId: "id1", referenceId: "ref1" }], prompt: "x" } },
      estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null,
    };
    const medios = { duracion: SEG, fps: FPS, audio: false };
    const falso = motorFalso();
    const r = await ejecutarEtapasGenjutsu(dir, t, "intercambio_movimiento", medios, { video: src.v, manejadores: sinteticas(), motorFragmentos: falso.motor });
    assert.equal(r.estado, "completada", JSON.stringify(r.estado === "no_planificado" ? r : r.resultado.etapas.map((e) => [e.stageId, e.estado, e.motivo])));
    assert.equal(falso.llamadas.length, 1, "4 s a 8 fps caben en un fragmento de 81");
    assert.ok(await existe(join(dir, "exportacion", "final.mp4")));
    const dir2 = await mkdtemp(join(tmpdir(), "nx-e1011-"));
    try {
      const sin = await ejecutarEtapasGenjutsu(dir2, t, "intercambio_movimiento", medios, { video: src.v, manejadores: sinteticas() });
      assert.equal(sin.estado, "bloqueada");
      assert.equal((sin as { resultado: { detenidaEn?: string } }).resultado.detenidaEn, "fragmentos");
      assert.match((sin as { resultado: { motivo?: string } }).resultado.motivo ?? "", /No hay motor disponible para esta etapa/);
    } finally { await rm(dir2, { recursive: true, force: true }); }
  } finally { await rm(dir, { recursive: true, force: true }); await rm(src.d, { recursive: true, force: true }); }
});
