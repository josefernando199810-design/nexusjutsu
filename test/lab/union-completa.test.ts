// [real: ffmpeg] Etapa 13 «unión» completa (continuidad/union-completa.ts) sobre clips sintéticos (lavfi): fps distintos, un fragmento
// sin audio, fundido cruzado de 0,5 s, fundido a negro, resolución distinta, color y duración exacta medida con ffprobe.
// No prueba vídeo de modelos reales.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { medirSalida, unirFragmentos } from "../../lib/lab/continuidad/union-completa.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0;
const skip = hay ? false : "ffmpeg no instalado";

export function clip(ruta: string, o: { seg: number; fps: number; size?: string; audio?: boolean; fuente?: string; brillo?: number }) {
  const args = ["-v", "error", "-y", "-f", "lavfi", "-i", `${o.fuente ?? "testsrc2"}=size=${o.size ?? "320x240"}:rate=${o.fps}:duration=${o.seg}`];
  if (o.audio) args.push("-f", "lavfi", "-i", `sine=frequency=440:sample_rate=44100:duration=${o.seg}`);
  if (o.brillo) args.push("-vf", `eq=brightness=${o.brillo}`);
  args.push("-pix_fmt", "yuv420p", "-c:v", "libx264", ...(o.audio ? ["-c:a", "aac", "-shortest"] : ["-an"]), ruta);
  execFileSync("ffmpeg", args);
}

test("[real] unión: fps distintos, uno sin audio, fundido cruzado de 0,5 s: duración exacta ±1 fotograma y audio continuo", { skip }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-union-"));
  try {
    clip(join(d, "a.mp4"), { seg: 2, fps: 24, audio: true });
    clip(join(d, "b.mp4"), { seg: 1.5, fps: 30, audio: false });
    clip(join(d, "c.mp4"), { seg: 2, fps: 25, audio: true });
    const r = await unirFragmentos({
      fragmentos: [{ id: "a", path: join(d, "a.mp4") }, { id: "b", path: join(d, "b.mp4"), transicion: "fundido", duracionTransicionSeg: 0.5 }, { id: "c", path: join(d, "c.mp4"), transicion: "fundido", duracionTransicionSeg: 0.5 }],
      salida: join(d, "u.mp4"), tmpDir: join(d, "tmp"), fps: 30,
    });
    const i = r.informe;
    // 2 s a 30 fps = 60; 1,5 s = 45; 2 s = 60; dos fundidos de 15 fotogramas.
    assert.equal(r.totalFotogramas, 60 + 45 + 60 - 30);
    const m = await medirSalida(nodeExec, join(d, "u.mp4"));
    assert.ok(Math.abs(m.fotogramas - 135) <= 1, `fotogramas ${m.fotogramas}`);
    assert.ok(Math.abs(m.videoSeg - 4.5) <= 1 / 30 + 1e-6, `duración ${m.videoSeg}`);
    assert.ok(m.audioSeg !== null && Math.abs(m.audioSeg - m.videoSeg) <= 1 / 30 + 1e-6, `audio ${m.audioSeg} vs vídeo ${m.videoSeg}`);
    assert.equal(i.duracion.correcta, true);
    assert.equal(i.objetivo.fps, 30);
    assert.equal(i.transiciones.length, 2);
    assert.deepEqual(i.transiciones.map((t) => [t.tipo, t.fotogramas, t.segundos]), [["fundido", 15, 0.5], ["fundido", 15, 0.5]]);
    // Se informa de lo que se hizo con cada fragmento: a (24 fps) se duplicó, b no tenía audio.
    assert.match(i.fragmentos[0].acciones.join(" "), /duplicaron fotogramas/);
    assert.match(i.fragmentos[1].acciones.join(" "), /silencio/);
    assert.match(i.advertencias.join(" "), /menos fps/);
    assert.ok(i.fragmentos.every((f) => /^[0-9a-f]{64}$/.test(f.sha256Origen)));
    assert.equal(i.costuras.length, 2);
    assert.ok(!JSON.stringify(i).includes(d), "el informe no contiene rutas del servidor");
    // Audio continuo: solo hay silencio donde está el fragmento sin audio (b), no huecos en a ni en c.
    const sil = spawnSync("ffmpeg", ["-hide_banner", "-i", join(d, "u.mp4"), "-af", "silencedetect=noise=-50dB:d=0.3", "-f", "null", "-"], { encoding: "utf8" }).stderr;
    const inicios = [...sil.matchAll(/silence_start: ([\d.]+)/g)].map((x) => Number(x[1]));
    assert.ok(inicios.length <= 1, `a lo sumo un tramo de silencio (el de b): ${inicios}`);
    assert.ok(inicios.every((s) => s > 1.2 && s < 2.4), `el silencio empieza dentro de b: ${inicios}`);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("[real] unión: sin bajar el fps en silencio (por defecto el mayor), «interpolar» solo si se elige y fundido a negro no acorta", { skip }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-union-"));
  try {
    clip(join(d, "a.mp4"), { seg: 1, fps: 12 });
    clip(join(d, "b.mp4"), { seg: 1, fps: 24 });
    const r = await unirFragmentos({ fragmentos: [{ id: "a", path: join(d, "a.mp4") }, { id: "b", path: join(d, "b.mp4"), transicion: "fundido-negro", duracionTransicionSeg: 0.5 }], salida: join(d, "u.mp4"), tmpDir: join(d, "t") });
    assert.equal(r.informe.objetivo.fps, 24);
    assert.equal(r.informe.objetivo.fpsElegidoPor, "mayor-de-los-fragmentos");
    assert.equal(r.informe.metodoFpsBajo, "duplicar");
    assert.equal(r.totalFotogramas, 48, "el fundido a negro no solapa: no acorta");
    assert.equal((await medirSalida(nodeExec, join(d, "u.mp4"))).fotogramas, 48);
    assert.equal(r.informe.objetivo.audio, null, "sin audio en ningún fragmento no se inventa una pista");
    const i2 = await unirFragmentos({ fragmentos: [{ id: "a", path: join(d, "a.mp4") }, { id: "b", path: join(d, "b.mp4") }], salida: join(d, "u2.mp4"), tmpDir: join(d, "t"), metodoFpsBajo: "interpolar", medirCosturas: false });
    assert.match(i2.informe.fragmentos[0].acciones.join(" "), /interpolaron/);
    assert.equal(i2.totalFotogramas, 48);
    await assert.rejects(unirFragmentos({ fragmentos: [{ id: "a", path: join(d, "a.mp4") }], salida: join(d, "x.mp4"), tmpDir: join(d, "t"), metodoFpsBajo: "magia" as never }), /Método de fps/);
    await assert.rejects(unirFragmentos({ fragmentos: [], salida: join(d, "x.mp4"), tmpDir: join(d, "t") }), /No hay fragmentos/);
    await assert.rejects(unirFragmentos({ fragmentos: [{ id: "roto", path: join(d, "no-existe.mp4") }], salida: join(d, "x.mp4"), tmpDir: join(d, "t") }), /«roto»/);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("[real] unión: resolución distinta se iguala al objetivo y corte seco con solape descarta los fotogramas repetidos", { skip }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-union-"));
  try {
    clip(join(d, "a.mp4"), { seg: 1, fps: 24, size: "320x240" });
    clip(join(d, "b.mp4"), { seg: 1, fps: 24, size: "160x120" });
    const r = await unirFragmentos({ fragmentos: [{ id: "a", path: join(d, "a.mp4") }, { id: "b", path: join(d, "b.mp4"), overlapFrames: 4, transicion: "corte" }], salida: join(d, "u.mp4"), tmpDir: join(d, "t") });
    const m = await medirSalida(nodeExec, join(d, "u.mp4"));
    assert.deepEqual([m.ancho, m.alto], [320, 240]);
    assert.equal(r.totalFotogramas, 24 + 20);
    assert.equal(m.fotogramas, 44);
    assert.match(r.informe.fragmentos[1].acciones.join(" "), /Resolución 160x120 ajustada a 320x240/);
    assert.match(r.informe.fragmentos[1].acciones.join(" "), /amplió/);
    assert.equal(r.informe.transiciones[0].fotogramasDescartados, 4);
  } finally { await rm(d, { recursive: true, force: true }); }
});

test("[real] unión: el igualado de color reduce el salto de luminancia en la costura de una misma escena", { skip }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-union-"));
  try {
    clip(join(d, "a.mp4"), { seg: 1, fps: 24, fuente: "smptebars" });
    clip(join(d, "b.mp4"), { seg: 1, fps: 24, fuente: "smptebars", brillo: 0.25 });
    const frag = [{ id: "a", path: join(d, "a.mp4") }, { id: "b", path: join(d, "b.mp4"), continuesScene: true, transicion: "corte" as const }];
    const con = await unirFragmentos({ fragmentos: frag, salida: join(d, "con.mp4"), tmpDir: join(d, "t") });
    const sin = await unirFragmentos({ fragmentos: frag, salida: join(d, "sin.mp4"), tmpDir: join(d, "t"), igualarColor: false });
    assert.equal(con.informe.color.length, 1);
    assert.equal(con.informe.color[0].aplicado, true);
    assert.equal(sin.informe.color.length, 0);
    assert.ok((con.informe.costuras[0].saltoLuma ?? 99) < (sin.informe.costuras[0].saltoLuma ?? 0), `con ${con.informe.costuras[0].saltoLuma} < sin ${sin.informe.costuras[0].saltoLuma}`);
  } finally { await rm(d, { recursive: true, force: true }); }
});
void readFile;

test("[real] unión: fundido a negro con audio mantiene la duración y el audio sigue la misma cuenta (sin desfase acumulado en 6 uniones)", { skip }, async () => {
  const d = await mkdtemp(join(tmpdir(), "nx-union-"));
  try {
    const frag = [];
    for (let i = 0; i < 7; i++) { clip(join(d, `c${i}.mp4`), { seg: 0.7 + i * 0.1, fps: 25, audio: i % 3 !== 1 }); frag.push({ id: `c${i}`, path: join(d, `c${i}.mp4`), transicion: i % 2 ? ("fundido-negro" as const) : ("fundido" as const), duracionTransicionSeg: 0.25 }); }
    const r = await unirFragmentos({ fragmentos: frag, salida: join(d, "u.mp4"), tmpDir: join(d, "t"), medirCosturas: false });
    const m = await medirSalida(nodeExec, join(d, "u.mp4"));
    assert.equal(m.fotogramas, r.totalFotogramas);
    assert.equal(r.informe.duracion.correcta, true);
    assert.ok(m.audioSeg !== null && Math.abs(m.audioSeg - m.videoSeg) <= 1 / 25 + 1e-6, `desfase ${(m.audioSeg ?? 0) - m.videoSeg}`);
    const negros = r.informe.transiciones.filter((t) => t.tipo === "fundido-negro");
    assert.equal(negros.length, 3);
    // Los fundidos a negro no acortan: total = útiles − solapes de los fundidos cruzados (3 de 6 fotogramas aprox. 0,25 s a 25 fps).
    const utiles = r.informe.fragmentos.reduce((a, f) => a + f.fotogramasUtiles, 0);
    const solapes = r.informe.transiciones.filter((t) => t.tipo === "fundido").reduce((a, t) => a + t.fotogramas, 0);
    assert.equal(r.totalFotogramas, utiles - solapes);
  } finally { await rm(d, { recursive: true, force: true }); }
});
