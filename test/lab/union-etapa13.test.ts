// [real: ffmpeg] Etapa 13 «unión» como manejador real del ejecutor de etapas y etapa 16 «exportación» a partir de su salida.
// La etapa 10 (fragmentos) la simula un manejador sintético con ffmpeg (el motor real necesita GPU). Sin validar con modelos reales.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutarEtapas, type EtapaEjecutable, type Manejador } from "../../lib/lab/etapas/ejecutar.ts";
import { manejadoresFfmpegGenjutsu } from "../../lib/lab/etapas/manejadores-ffmpeg.ts";
import { medirSalida } from "../../lib/lab/continuidad/union-completa.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";

const skip = spawnSync("ffmpeg", ["-version"]).status === 0 ? false : "ffmpeg no instalado";

const plan = (transicion = "fundido"): EtapaEjecutable[] => [
  { stageId: "fragmentos", dependsOn: [], params: { n: 3 }, numero: 10, intermedios: [{ nombre: "fragmentos.json" }] },
  { stageId: "continuidad", dependsOn: ["fragmentos"], params: {}, numero: 11 },
  { stageId: "union", dependsOn: ["continuidad"], params: { transicion }, numero: 13, intermedios: [{ nombre: "union.mp4" }] },
  { stageId: "exportacion", dependsOn: ["union"], params: { formato: "mp4" }, numero: 16, intermedios: [{ nombre: "final.mp4" }, { nombre: "informe.json" }] },
];
const fragmentosSinteticos = (): Manejador => async (ctx) => {
  const lista = [];
  for (const [i, fps] of [24, 30, 25].entries()) {
    const nombre = `frag${i + 1}.mp4`;
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=320x240:rate=${fps}:duration=1.5`, "-f", "lavfi", "-i", "sine=frequency=330:duration=1.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", await ctx.rutaSalida(nombre)]);
    lista.push({ id: `f${i + 1}`, archivo: nombre, continuesScene: i > 0, duracionTransicionSeg: 0.5 });
  }
  return { archivos: [...lista.map((l) => ({ nombre: l.archivo })), { nombre: "fragmentos.json", datos: JSON.stringify({ fps: 30, fragmentos: lista }) }] };
};

test("[real] etapa 13: une los fragmentos de la etapa 10 y la 16 exporta a partir de union.mp4", { skip }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-e13-"));
  try {
    const manejadores = { ...manejadoresFfmpegGenjutsu({ video: join(dir, "no-se-usa.mp4") }), fragmentos: fragmentosSinteticos(), continuidad: (async () => ({ archivos: [{ nombre: "continuidad.json", datos: "{}" }] })) as Manejador };
    const r = await ejecutarEtapas({ plan: plan(), dir, jobId: "trabajo1", ownerId: "dueno1", manejadores });
    assert.equal(r.estado, "completada", JSON.stringify(r.etapas.map((e) => [e.stageId, e.estado, e.motivo])));
    const u = await medirSalida(nodeExec, join(dir, "union", "union.mp4"));
    const informeUnion = JSON.parse(await readFile(join(dir, "union", "union.json"), "utf8"));
    // 3 × 1,5 s a 30 fps ≈ 135 fotogramas (el de 25 fps puede redondear ±1) menos 2 fundidos de 15.
    const utiles = (informeUnion.fragmentos as Array<{ fotogramasUtiles: number }>).reduce((a, f) => a + f.fotogramasUtiles, 0);
    assert.ok(Math.abs(utiles - 135) <= 2, `útiles ${utiles}`);
    assert.equal(u.fotogramas, utiles - 30);
    assert.ok(u.audioSeg !== null && Math.abs(u.audioSeg - u.videoSeg) <= 1 / 30 + 1e-6);
    assert.equal(informeUnion.duracion.correcta, true);
    assert.equal(informeUnion.objetivo.fps, 30);
    // La 16 usó la salida de la 13 (no otra cosa) y no cambió su duración.
    const informe16 = JSON.parse(await readFile(join(dir, "exportacion", "informe.json"), "utf8"));
    assert.equal(informe16.origen, "union/union.mp4");
    assert.equal(informe16.etapaVideo, "union");
    const f = await medirSalida(nodeExec, join(dir, "exportacion", "final.mp4"));
    assert.equal(f.fotogramas, u.fotogramas);
    // Cambiar la transición repite la 13 y la 16, no la 10 (invalidación selectiva con origen).
    const r2 = await ejecutarEtapas({ plan: plan("corte"), dir, jobId: "trabajo1", ownerId: "dueno1", manejadores });
    const est = Object.fromEntries(r2.etapas.map((e) => [e.stageId, e]));
    assert.equal(est.fragmentos.reutilizada, true);
    assert.equal(est.union.reutilizada, undefined);
    assert.equal(est.exportacion.reutilizada, undefined);
    assert.equal(est.exportacion.invalidacion?.origen, "union");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("[real] etapa 13: sin fragmentos (previa = vídeo completo) normaliza el único vídeo; sin vídeo falla con motivo claro; sin ffmpeg queda bloqueada", { skip }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-e13-"));
  try {
    const unico: Manejador = async (ctx) => { execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=160x120:rate=24:duration=1", "-pix_fmt", "yuv420p", await ctx.rutaSalida("m.mp4")]); return { archivos: [{ nombre: "m.mp4" }] }; };
    const p: EtapaEjecutable[] = [{ stageId: "sincronia_labial", dependsOn: [], params: {}, numero: 12 }, { stageId: "union", dependsOn: ["sincronia_labial"], params: { transicion: "fundido" }, numero: 13 }];
    const r = await ejecutarEtapas({ plan: p, dir, jobId: "t1", ownerId: "d1", manejadores: { ...manejadoresFfmpegGenjutsu({ video: "x" }), sincronia_labial: unico } });
    assert.equal(r.estado, "completada");
    assert.equal((await medirSalida(nodeExec, join(dir, "union", "union.mp4"))).fotogramas, 24);
    const vacio = await mkdtemp(join(tmpdir(), "nx-e13-"));
    const r2 = await ejecutarEtapas({ plan: p, dir: vacio, jobId: "t1", ownerId: "d1", manejadores: { ...manejadoresFfmpegGenjutsu({ video: "x" }), sincronia_labial: async () => ({ archivos: [{ nombre: "c.json", datos: "{}" }] }) } });
    assert.equal(r2.estado, "fallida");
    assert.match(r2.motivo!, /ni un vídeo/);
    await rm(vacio, { recursive: true, force: true });
    // Con «continuidad» como previa hace falta fragmentos.json de la etapa 10: sin él, falla con motivo claro (no se inventa nada).
    const sinLista = await mkdtemp(join(tmpdir(), "nx-e13-"));
    const pc: EtapaEjecutable[] = [{ stageId: "continuidad", dependsOn: [], params: {} }, { stageId: "union", dependsOn: ["continuidad"], params: {} }];
    const r4 = await ejecutarEtapas({ plan: pc, dir: sinLista, jobId: "t1", ownerId: "d1", manejadores: { ...manejadoresFfmpegGenjutsu({ video: "x" }), continuidad: async () => ({ archivos: [{ nombre: "c.json", datos: "{}" }] }) } });
    assert.equal(r4.estado, "fallida"); assert.match(r4.motivo!, /fragmentos\.json/);
    await rm(sinLista, { recursive: true, force: true });
    const sinProg = await mkdtemp(join(tmpdir(), "nx-e13-"));
    const r3 = await ejecutarEtapas({ plan: p, dir: sinProg, jobId: "t1", ownerId: "d1", manejadores: { ...manejadoresFfmpegGenjutsu({ video: "x", ffmpeg: "ffmpeg-que-no-existe" }), sincronia_labial: unico } });
    assert.equal(r3.estado, "bloqueada");
    assert.match(r3.motivo!, /falta el programa/);
    await rm(sinProg, { recursive: true, force: true });
  } finally { await rm(dir, { recursive: true, force: true }); }
});
