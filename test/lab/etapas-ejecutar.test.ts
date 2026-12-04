// Ejecutor de etapas con manifiesto. REAL = ffmpeg/ffprobe de verdad (etapas 1, 6 y 16 de GENJUTSU); SIMULADO = manejadores falsos
// para las etapas que en el PC irían a ComfyUI/GPU. Nada aquí prueba GPU, modelos ni un motor real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutarEtapas, EtapaBloqueada, registrarPuntoProgreso, type Manejador, type EtapaEjecutable } from "../../lib/lab/etapas/ejecutar.ts";
import { manejadoresFfmpegGenjutsu } from "../../lib/lab/etapas/manejadores-ffmpeg.ts";
import { readManifest } from "../../lib/lab/etapas/manifiesto.ts";
import { construirPlanDetallado, type AsignacionPlan } from "../../lib/lab/genjutsu/etapas.ts";
import { ejecutarEtapasGenjutsu } from "../../lib/lab/app/ejecutores/genjutsu-etapas.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { crearServicios } from "../../lib/lab/app/servicios.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";

const sh = (cmd: string, args: string[]) => new Promise<void>((ok, ko) => execFile(cmd, args, (e) => (e ? ko(e) : ok())));
async function clip(dir: string): Promise<string> {
  const ruta = join(dir, "entrada.mp4");
  await sh("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=10", "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", ruta]);
  return ruta;
}
const asignacion: AsignacionPlan = { origenId: "a", destinoId: "b", referencias: ["r1"], anatomia: "humanoide" };
const plan16 = (): EtapaEjecutable[] => construirPlanDetallado("intercambio_movimiento", {
  videoId: "vid1", duracionSeg: 1, fps: 10, instruccion: "x", asignaciones: [asignacion], tieneAudio: true, tieneLabios: true, interpolar: true, restaurar: true,
}).plan;
const ids = (p: EtapaEjecutable[]) => p.map((e) => e.stageId);
const REAL_16 = ["analisis_escena", "seguimiento_personajes", "extraccion_pose", "profundidad_camara", "mascaras", "audio", "instrucciones", "preparacion", "movimiento", "fragmentos", "continuidad", "sincronia_labial", "union", "interpolacion", "restauracion", "exportacion"];

/** Manejadores simulados de todas las etapas que no son de ffmpeg; cuentan sus llamadas. Los de vídeo copian el clip de entrada. */
function falsos(plan: EtapaEjecutable[], videoBytes: Uint8Array, llamadas: Record<string, number>, saltar: string[] = []): Record<string, Manejador> {
  const m: Record<string, Manejador> = {};
  for (const e of plan) {
    if (["analisis_escena", "audio", "exportacion"].includes(e.stageId) || saltar.includes(e.stageId)) continue;
    m[e.stageId] = async (ctx) => {
      llamadas[e.stageId] = (llamadas[e.stageId] ?? 0) + 1;
      return { archivos: (e.intermedios ?? []).map((i) => ({ nombre: i.nombre, datos: i.nombre.endsWith(".mp4") ? videoBytes : `simulado:${e.stageId}:${ctx.intento}` })) };
    };
  }
  return m;
}
async function preparar() {
  const dir = await mkdtemp(join(tmpdir(), "etapas-"));
  const entrada = await clip(dir);
  const trabajo = join(dir, "trabajo");
  return { dir, entrada, trabajo, bytes: await readFile(entrada) };
}
const opciones = (p: Awaited<ReturnType<typeof preparar>>, plan: EtapaEjecutable[], manejadores: Record<string, Manejador>, extra: Partial<Parameters<typeof ejecutarEtapas>[0]> = {}) =>
  ({ plan, dir: p.trabajo, jobId: "job1", ownerId: "u1", manejadores, ...extra });

test("REAL + SIMULADO: las 16 etapas se recorren; ffmpeg real en 1, 6 y 16; cada intermedio con sha256 en el manifiesto", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    assert.deepEqual(ids(plan), REAL_16);
    const llamadas: Record<string, number> = {};
    const r = await ejecutarEtapas(opciones(p, plan, { ...falsos(plan, p.bytes, llamadas), ...manejadoresFfmpegGenjutsu({ video: p.entrada }) }));
    assert.equal(r.estado, "completada", r.motivo ?? "");
    assert.equal(r.etapas.length, 16);
    assert.ok(r.etapas.every((e) => e.estado === "completada"));
    const man = await readManifest(p.trabajo);
    assert.equal(Object.keys(man!.entries).length, 16);
    for (const e of Object.values(man!.entries)) { assert.equal(e.status, "done"); for (const f of e.files) assert.match(f.sha256, /^[0-9a-f]{64}$/); }
    const final = await stat(join(p.trabajo, "exportacion", "final.mp4"));
    assert.ok(final.size > 0);
    const informe = JSON.parse(await readFile(join(p.trabajo, "exportacion", "informe.json"), "utf8"));
    assert.equal(informe.tieneAudio, true); // el final conserva el audio extraído en la etapa 6
    const escenas = JSON.parse(await readFile(join(p.trabajo, "analisis_escena", "escenas.json"), "utf8"));
    assert.ok(escenas.escenas.length >= 1);
    const estado = JSON.parse(await readFile(join(p.trabajo, "estado-etapas.json"), "utf8"));
    assert.equal(estado.etapas.length, 16);
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("REAL: sin motor para las etapas de GPU, la 1 (ffmpeg) se ejecuta y la 2 queda «bloqueada: motivo»; el resto pendiente", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const r = await ejecutarEtapas(opciones(p, plan, manejadoresFfmpegGenjutsu({ video: p.entrada })));
    assert.equal(r.estado, "bloqueada");
    assert.equal(r.detenidaEn, "seguimiento_personajes");
    const por = Object.fromEntries(r.etapas.map((e) => [e.stageId, e]));
    assert.equal(por.analisis_escena.estado, "completada");
    assert.equal(por.analisis_escena.archivos.length, 2);
    assert.equal(por.seguimiento_personajes.estado, "bloqueada");
    assert.match(por.seguimiento_personajes.motivo ?? "", /No hay motor disponible.*ComfyUI.*no se simula/);
    assert.ok(r.etapas.slice(2).every((e) => e.estado === "pendiente"), "las siguientes no se ejecutan ni se simulan");
    assert.equal(por.audio.estado, "pendiente");
    assert.equal(await stat(join(p.trabajo, "audio")).catch(() => null), null);
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("con continuarIndependientes se ejecutan las etapas que no dependen de la bloqueada (el audio real) y las dependientes quedan bloqueadas", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const r = await ejecutarEtapas(opciones(p, plan, manejadoresFfmpegGenjutsu({ video: p.entrada }), { continuarIndependientes: true }));
    const por = Object.fromEntries(r.etapas.map((e) => [e.stageId, e.estado]));
    assert.equal(r.estado, "bloqueada");
    assert.equal(por.audio, "completada");
    assert.equal(por.extraccion_pose, "bloqueada");
    assert.equal(por.exportacion, "bloqueada");
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("reanudar no repite etapas completadas con artefacto íntegro (ni las de ffmpeg)", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const llamadas: Record<string, number> = {};
    const ff = manejadoresFfmpegGenjutsu({ video: p.entrada });
    // Primera pasada: solo hasta 'mascaras' (se retira el manejador de 'instrucciones' en adelante).
    const corte = ids(plan).indexOf("instrucciones");
    const parcial = falsos(plan, p.bytes, llamadas, ids(plan).slice(corte));
    const r1 = await ejecutarEtapas(opciones(p, plan, { ...parcial, ...ff }, { continuarIndependientes: false }));
    assert.equal(r1.estado, "bloqueada");
    assert.equal(r1.detenidaEn, "instrucciones");
    const hechasAntes = r1.etapas.filter((e) => e.estado === "completada").map((e) => e.stageId);
    assert.ok(hechasAntes.includes("analisis_escena") && hechasAntes.includes("audio"));
    const antes = { ...llamadas };
    // Segunda pasada con todos los manejadores: lo completado se reutiliza y no se vuelve a llamar.
    const r2 = await ejecutarEtapas(opciones(p, plan, { ...falsos(plan, p.bytes, llamadas), ...ff }));
    assert.equal(r2.estado, "completada", r2.motivo ?? "");
    for (const id of hechasAntes) {
      const e = r2.etapas.find((x) => x.stageId === id)!;
      assert.equal(e.reutilizada, true, `${id} debía reutilizarse`);
      if (id in antes) assert.equal(llamadas[id], antes[id], `${id} no debe repetirse`);
    }
    assert.ok(r2.etapas.filter((e) => !hechasAntes.includes(e.stageId)).every((e) => !e.reutilizada && e.estado === "completada"));
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("artefacto corrupto -> se repite esa etapa y las que dependen de ella; las anteriores se reutilizan", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const llamadas: Record<string, number> = {};
    const man = { ...falsos(plan, p.bytes, llamadas), ...manejadoresFfmpegGenjutsu({ video: p.entrada }) };
    assert.equal((await ejecutarEtapas(opciones(p, plan, man))).estado, "completada");
    await writeFile(join(p.trabajo, "mascaras", "mascaras.json"), "corrupto"); // altera el contenido: el sha256 ya no coincide
    const antes = { ...llamadas };
    const r = await ejecutarEtapas(opciones(p, plan, man));
    assert.equal(r.estado, "completada");
    const reut = (id: string) => r.etapas.find((e) => e.stageId === id)!.reutilizada === true;
    for (const id of ["analisis_escena", "seguimiento_personajes", "extraccion_pose", "profundidad_camara", "audio", "instrucciones"]) assert.ok(reut(id), `${id} debía reutilizarse`);
    for (const id of ["mascaras", "preparacion", "movimiento", "fragmentos", "union", "exportacion"]) assert.ok(!reut(id), `${id} debía repetirse`);
    assert.equal(llamadas.mascaras, antes.mascaras + 1);
    assert.equal(llamadas.extraccion_pose, antes.extraccion_pose);
    assert.equal(await readFile(join(p.trabajo, "mascaras", "mascaras.json"), "utf8"), "simulado:mascaras:2");
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("cancelación a mitad: la etapa en curso queda cancelada sin artefactos, las siguientes pendientes, y al reanudar no se repite lo hecho", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const llamadas: Record<string, number> = {};
    const ctrl = new AbortController();
    const ff = manejadoresFfmpegGenjutsu({ video: p.entrada });
    const base = falsos(plan, p.bytes, llamadas);
    const colgado: Manejador = (ctx) => new Promise((_ok, ko) => { setTimeout(() => ctrl.abort(), 20); ctx.senal.addEventListener("abort", () => ko(new Error("interrumpida")), { once: true }); });
    const r1 = await ejecutarEtapas(opciones(p, plan, { ...base, ...ff, extraccion_pose: colgado }, { senal: ctrl.signal }));
    assert.equal(r1.estado, "cancelada");
    assert.equal(r1.detenidaEn, "extraccion_pose");
    const por = Object.fromEntries(r1.etapas.map((e) => [e.stageId, e.estado]));
    assert.equal(por.analisis_escena, "completada");
    assert.equal(por.seguimiento_personajes, "completada");
    assert.equal(por.extraccion_pose, "cancelada");
    assert.equal(por.mascaras, "pendiente");
    const man = await readManifest(p.trabajo);
    assert.equal(man!.entries.extraccion_pose.status, "failed");
    assert.deepEqual(man!.entries.extraccion_pose.files, []);
    const antes = { ...llamadas };
    const r2 = await ejecutarEtapas(opciones(p, plan, { ...base, ...ff }));
    assert.equal(r2.estado, "completada", r2.motivo ?? "");
    assert.equal(llamadas.seguimiento_personajes, antes.seguimiento_personajes, "lo completado antes de cancelar no se repite");
    assert.equal(r2.etapas.find((e) => e.stageId === "analisis_escena")!.reutilizada, true);
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("un manejador que falla (o lanza un texto) deja la etapa «fallida», no lanza, y detiene la canalización con el motivo", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const r = await ejecutarEtapas(opciones(p, plan, { ...falsos(plan, p.bytes, {}), ...manejadoresFfmpegGenjutsu({ video: p.entrada }), seguimiento_personajes: async () => { throw "CUDA no disponible"; } }));
    assert.equal(r.estado, "fallida");
    assert.equal(r.detenidaEn, "seguimiento_personajes");
    assert.match(r.motivo ?? "", /CUDA no disponible/);
    const man = await readManifest(p.trabajo);
    assert.equal(man!.entries.seguimiento_personajes.status, "failed");
    // Una etapa bloqueada por un manejador (falta un modelo) se distingue de un fallo.
    const r2 = await ejecutarEtapas(opciones(p, plan, { ...falsos(plan, p.bytes, {}), ...manejadoresFfmpegGenjutsu({ video: p.entrada }), seguimiento_personajes: async () => { throw new EtapaBloqueada("falta el modelo SAM 2"); } }));
    assert.equal(r2.estado, "bloqueada");
    assert.match(r2.etapas.find((e) => e.stageId === "seguimiento_personajes")!.motivo ?? "", /falta el modelo SAM 2/);
    assert.match((await readManifest(p.trabajo))!.entries.seguimiento_personajes.error ?? "", /^bloqueada: /);
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("una etapa que no produce los intermedios declarados falla (no se acepta un éxito vacío)", async () => {
  const p = await preparar();
  try {
    const plan = plan16().slice(0, 2);
    const r = await ejecutarEtapas(opciones(p, plan, { ...manejadoresFfmpegGenjutsu({ video: p.entrada }), seguimiento_personajes: async () => ({ archivos: [{ nombre: "pistas.json", datos: "{}" }] }) }));
    assert.equal(r.estado, "fallida");
    assert.match(r.motivo ?? "", /Faltan intermedios de la etapa: cajas\.json/);
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("REAL: sin ffmpeg en el PATH la etapa 1 queda bloqueada (no simulada)", async () => {
  const p = await preparar();
  try {
    const plan = plan16();
    const r = await ejecutarEtapas(opciones(p, plan, manejadoresFfmpegGenjutsu({ video: p.entrada, ffmpeg: "ffmpeg-que-no-existe", ffprobe: "ffprobe-que-no-existe" })));
    assert.equal(r.estado, "bloqueada");
    assert.match(r.etapas[0].motivo ?? "", /falta el programa ffprobe-que-no-existe/);
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("REAL: ejecutarEtapasGenjutsu desde un trabajo: etapas.json de ffmpeg reales y estado-etapas.json + manifiesto.json como salidas", async () => {
  const p = await preparar();
  try {
    const t: TrabajoFila = {
      id: "job1", ownerId: "u1", tipo: "genjutsu", titulo: "t", parametros: { entrada: "vid1", peticion: { videoId: "vid1", assignments: [{ identityId: "id1", referenceId: "ref1" }], anatomias: { id1: "humanoide" } } },
      estado: "ejecutando", progreso: 0, etapa: null, mensaje: null, salidas: [], intentos: 1, queuedAt: "", iniciadoEn: null, terminadoEn: null, elementoId: null,
    };
    const r = await ejecutarEtapasGenjutsu(p.trabajo, t, "intercambio_movimiento", { duracion: 1, fps: 10, audio: true }, { video: p.entrada });
    if ("error" in r) throw new Error(r.error);
    assert.equal(r.estado, "bloqueada");
    assert.deepEqual(r.salidas.map((s) => s.nombre), ["estado-etapas.json", "manifiesto.json"]);
    assert.equal(r.resultado.etapas[0].estado, "completada");
    const mal = await ejecutarEtapasGenjutsu(p.trabajo, { ...t, parametros: {} }, "intercambio_movimiento", { duracion: 1, fps: 10, audio: true }, { video: p.entrada });
    assert.equal(mal.estado, "no_planificado");
  } finally { await rm(p.dir, { recursive: true, force: true }); }
});

test("registrarPuntoProgreso: crea el manifiesto si falta, no toca uno existente y deja el punto de progreso", async () => {
  const dir = await mkdtemp(join(tmpdir(), "punto-"));
  try {
    await registrarPuntoProgreso(dir, "job1", "u1", { trabajoId: "job1", etapa: "Generando", detalle: { x: 1 } });
    assert.deepEqual((await readManifest(dir))!.entries, {});
    const punto = JSON.parse(await readFile(join(dir, "punto-progreso.json"), "utf8"));
    assert.equal(punto.etapa, "Generando");
    await writeFile(join(dir, "manifiesto.json"), "{ dañado");
    await registrarPuntoProgreso(dir, "job1", "u1", { trabajoId: "job1", etapa: "Otra" });
    assert.equal(await readFile(join(dir, "manifiesto.json"), "utf8"), "{ dañado", "un manifiesto dañado se conserva para diagnóstico");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("SIMULADO: la recuperación tras OOM escribe el punto de progreso junto al manifiesto del trabajo (servicios.ts)", async () => {
  const datos = await mkdtemp(join(tmpdir(), "serv-oom-"));
  const snap: MemorySnapshot = { ramInstalledNominalGB: 32, ramUsableMB: 32000, ramAvailableMB: 24000, gpuName: "falsa", vramTotalMB: 16000, vramFreeMB: 15000, gpuSharedUsedMB: null, cpuLoadPct: 10, gpuTempC: null, modelsDiskFreeMB: 500000 };
  let intentos = 0;
  const s = await crearServicios({
    datos, recursos: false, medirMemoria: async () => snap, esperar: async () => undefined, liberarMotor: async () => true,
    ejecutores: () => ({ "crear-video": { disponible: async () => null, validar: (x) => x, ejecutar: async () => { intentos++; if (intentos === 1) throw new Error("CUDA out of memory. Tried to allocate 2.00 GiB"); return []; } } }),
  });
  try {
    const t = await s.trabajos.encolar({ id: "u1", rol: "admin" }, { tipo: "crear-video", titulo: "x", parametros: {} });
    const fin = Date.now() + 5000;
    while ((await s.almacenes.trabajos.get(t.id))?.estado !== "completado") { if (Date.now() > fin) throw new Error("no terminó"); await new Promise((r) => setTimeout(r, 10)); }
    assert.equal(intentos, 2);
    const dir = join(datos, "salidas", "u1", t.id);
    assert.equal((await readManifest(dir))!.jobId, t.id);
    assert.equal(JSON.parse(await readFile(join(dir, "punto-progreso.json"), "utf8")).trabajoId, t.id);
  } finally { await s.trabajos.detener(); await rm(datos, { recursive: true, force: true }); }
});
