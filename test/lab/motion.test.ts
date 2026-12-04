// Fase 13. Pruebas puras (contrato, SRT/ASS) y una prueba REAL con ffmpeg en CPU (2 escenas x 2 s en 9:16).
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  addScene, FORMAT_RESOLUTIONS, layoutDialogues, moveScene, projectDuration, removeScene, sceneOffsets, updateScene, validateMotionProject,
} from "../../lib/lab/motion/escenas.ts";
import type { MotionProject, MotionScene } from "../../lib/lab/motion/escenas.ts";
import { assHeader, buildAss, buildSrt, escapeAss, escapeSrt, formatAssTime, formatSrtTime, karaokeDurations } from "../../lib/lab/motion/subtitulos.ts";
import { buildSceneArgs, concatScenesArgs, findFont, quoteFilterValue, renderProject, sceneAss, verifyMotion, wrapTitle } from "../../lib/lab/motion/render.ts";
import { extractFrameArgs, nodeExec } from "../../lib/lab/video/ffmpeg.ts";

const scene = (id: string, over: Partial<MotionScene> = {}): MotionScene => ({
  id, durationSec: 2, onScreenText: `Título ${id}`, dialogues: [{ character: "Ana", text: "Hola mundo", voice: "kokoro-es" }],
  effects: ["fundido"], background: { from: "#112244", to: "#aa3366" }, ...over,
});
const project = (): MotionProject => ({
  id: "p1", area: "publicidad", title: "Demo", format: "9:16", fps: 24,
  scenes: [scene("a"), scene("b", { background: { from: "#cc8800" }, onScreenText: "Segunda escena: oferta" })],
});

test("contrato: resoluciones, validación y edición por escenas (puro)", () => {
  assert.deepEqual(FORMAT_RESOLUTIONS["9:16"].preview, { width: 540, height: 960 });
  assert.deepEqual(FORMAT_RESOLUTIONS["16:9"].final, { width: 1920, height: 1080 });
  assert.deepEqual(FORMAT_RESOLUTIONS["1:1"].final, { width: 1080, height: 1080 });
  const p = project();
  assert.deepEqual(validateMotionProject(p), []);
  assert.equal(projectDuration(p), 4);
  assert.deepEqual(sceneOffsets(p), [0, 2]);
  const bad = { ...p, fps: 0, scenes: [scene("x", { durationSec: 0, background: { from: "rojo" } }), scene("x")] };
  const problems = validateMotionProject(bad).join(" | ");
  assert.match(problems, /fotogramas por segundo/);
  assert.match(problems, /duración/);
  assert.match(problems, /#RRGGBB/);
  assert.match(problems, /repetido/);
  const p2 = moveScene(addScene(p, scene("c"), 0), "c", 2);
  assert.deepEqual(p2.scenes.map((s) => s.id), ["a", "b", "c"]);
  assert.equal(updateScene(p2, "a", { durationSec: 3 }).scenes[0].durationSec, 3);
  assert.equal(p2.scenes[0].durationSec, 2); // inmutable
  assert.deepEqual(removeScene(p2, "b").scenes.map((s) => s.id), ["a", "c"]);
  assert.throws(() => removeScene(project(), "zz"), /desconocida/);
  assert.throws(() => addScene(p, scene("a")), /Ya existe/);
});

test("layoutDialogues reparte dentro de la escena y respeta tiempos explícitos (puro)", () => {
  const s = scene("a", { dialogues: [
    { character: "A", text: "uno dos tres cuatro cinco seis", voice: "v" },
    { character: "B", text: "hola", voice: "v" },
  ] });
  const l = layoutDialogues(s);
  assert.ok(l[0].startSec >= 0.19);
  assert.ok(l[1].startSec >= l[0].startSec + l[0].durationSec - 1e-9);
  assert.ok(l[1].startSec + l[1].durationSec <= s.durationSec + 1e-9);
  const fixed = layoutDialogues(scene("a", { dialogues: [{ character: "A", text: "x", voice: "v", startSec: 1, durationSec: 0.5 }] }));
  assert.equal(fixed[0].startSec, 1);
});

test("SRT: formato de tiempos y escape (puro)", () => {
  assert.equal(formatSrtTime(0), "00:00:00,000");
  assert.equal(formatSrtTime(3661.5), "01:01:01,500");
  assert.equal(formatSrtTime(1.9996), "00:00:02,000");
  assert.equal(escapeSrt("a <b> & c\n\nd"), "a &lt;b&gt; &amp; c\nd");
  const srt = buildSrt([{ startSec: 0.5, endSec: 2, text: "Hola" }, { startSec: 2, endSec: 3.25, text: "Adiós\nmundo" }]);
  assert.equal(srt, "1\n00:00:00,500 --> 00:00:02,000\nHola\n\n2\n00:00:02,000 --> 00:00:03,250\nAdiós\nmundo\n");
  assert.throws(() => buildSrt([{ startSec: 2, endSec: 2, text: "x" }]), /inválidos/);
});

test("ASS: formato de tiempos, escape, \\k y \\fad (puro)", () => {
  assert.equal(formatAssTime(0), "0:00:00.00");
  assert.equal(formatAssTime(3661.5), "1:01:01.50");
  assert.equal(escapeAss("a{\\b1}b\nc"), "a\\{\\\u200bb1\\}b\\Nc");
  const ks = karaokeDurations(["hola", "mundo", "ya"], 2);
  assert.equal(ks.reduce((a, b) => a + b, 0), 200);
  const k = buildAss([{ startSec: 1, endSec: 3, text: "hola mundo" }], { width: 540, height: 960, animation: "karaoke" });
  assert.match(k, /Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,\{\\k\d+\}hola \{\\k\d+\}mundo/);
  assert.match(k, /PlayResX: 540/);
  assert.match(buildAss([{ startSec: 0, endSec: 1, text: "x" }], { width: 10, height: 10, animation: "fundido" }), /\\fad\(200,200\)/);
  assert.doesNotMatch(buildAss([{ startSec: 0, endSec: 1, text: "x" }], { width: 10, height: 10, animation: "ninguna" }), /\\fad|\\k/);
  assert.match(assHeader({ width: 100, height: 200 }), /\[V4\+ Styles\]/);
});

test("render: argumentos en arrays, textfile, sin fuente omite drawtext, escape de rutas (puro)", () => {
  const o = { size: { width: 540, height: 960 }, fps: 24, fontFile: "/f/Bold.ttf", titleFiles: ["/t/a b.txt", "/t/c.txt"], assFile: "/t/a:b.ass", audio: { kind: "tono" as const }, sceneIndex: 0, output: "/t/o.mp4" };
  const a = buildSceneArgs(scene("a"), o);
  assert.ok(Array.isArray(a));
  const f = a[a.indexOf("-filter_complex") + 1];
  assert.match(f, /drawtext=fontfile='\/f\/Bold.ttf':textfile='\/t\/a b.txt'/);
  assert.match(f, /min\(t\/0.5,1\)/);
  assert.match(f, /ass=filename='\/t\/a\\:b.ass'/);
  assert.match(a.join(" "), /nullsrc=s=540x960.*geq=r='17\+\(170-17\)\*Y\/959'/);
  assert.equal((f.match(/drawtext=/g) ?? []).length, 2);
  const sinFuente = buildSceneArgs(scene("b", { background: { from: "#cc8800" } }), { ...o, fontFile: null, titleFiles: undefined, audio: { kind: "silencio" } });
  assert.doesNotMatch(sinFuente.join(" "), /drawtext/);
  assert.match(sinFuente.join(" "), /color=c=0xCC8800/);
  assert.match(sinFuente.join(" "), /anullsrc/);
  assert.equal(quoteFilterValue("C:\\x\\y", "win32"), "'C\\:/x/y'");
  assert.match(concatScenesArgs(["1.mp4", "2.mp4"], "o.mp4").join(" "), /concat=n=2:v=1:a=1/);
  assert.throws(() => concatScenesArgs([], "o"), /escenas/);
  assert.equal(wrapTitle("uno dos tres cuatro", 8), "uno dos\ntres\ncuatro");
  assert.match(sceneAss(scene("a"), { size: { width: 540, height: 960 }, withTitleEvent: true, animation: "karaoke" }), /\\move\(270,/);
  assert.doesNotMatch(sceneAss(scene("a"), { size: { width: 540, height: 960 }, withTitleEvent: false, animation: "karaoke" }), /\\move/);
});

test("findFont: fc-list inyectado, rutas típicas y null (simulado)", async () => {
  assert.equal(await findFont(async () => ({ stdout: "/x/A.ttf\n", stderr: "", code: 0 }), async () => true), "/x/A.ttf");
  assert.equal(await findFont(async () => { throw new Error("no fc-list"); }, async (p) => p.includes("Liberation")), "/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf");
  assert.equal(await findFont(async () => ({ stdout: "", stderr: "", code: 1 }), async () => false), null);
});

test("verifyMotion detecta dimensiones, duración y audio (puro)", () => {
  const p = project();
  const ok = { durationSec: 4, fps: 24, frames: 96, width: 540, height: 960, hasAudio: true };
  assert.deepEqual(verifyMotion(p, { width: 540, height: 960 }, ok), []);
  assert.equal(verifyMotion(p, { width: 540, height: 960 }, { ...ok, hasAudio: false, width: 100, durationSec: 9 }).length, 3);
});

const hasTools = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

for (const useFont of [true, false]) {
  test(`real local, CPU: 2 escenas x 2 s en 9:16 (${useFont ? "drawtext + ASS" : "solo ASS, sin fuente"})`, { skip: hasTools ? false : "ffmpeg/ffprobe no disponibles: prueba omitida" }, async (t) => {
    const dir = await mkdtemp(join(tmpdir(), "nexus motion-"));
    try {
      const font = useFont ? await findFont(nodeExec) : null;
      if (useFont && !font) { t.skip("No hay fuente disponible en este sistema"); return; }
      const res = await renderProject({ project: project(), workDir: join(dir, "salida"), exec: nodeExec, fontFile: font });
      assert.deepEqual(res.problems, []);
      assert.equal(res.usedDrawtext, useFont);
      assert.equal(res.info.width, 540);
      assert.equal(res.info.height, 960);
      assert.ok(Math.abs(res.info.durationSec - 4) < 0.25, String(res.info.durationSec));
      assert.equal(res.info.hasAudio, true);
      assert.equal(res.info.fps, 24);
      // Un fotograma por escena (a 1 s de cada una): deben ser distintos.
      const hashes: string[] = [];
      for (const [i, frame] of [24, 72].entries()) {
        const png = join(dir, `f${i}.png`);
        const r = await nodeExec("ffmpeg", extractFrameArgs(res.output, png, frame));
        assert.equal(r.code, 0, r.stderr);
        hashes.push(createHash("sha256").update(await readFile(png)).digest("hex"));
      }
      assert.notEqual(hashes[0], hashes[1]);
      // El primer fotograma de la escena 1 (título aún invisible) difiere del de t=1 s: hay animación.
      const png0 = join(dir, "inicio.png");
      assert.equal((await nodeExec("ffmpeg", extractFrameArgs(res.output, png0, 0))).code, 0);
      assert.notEqual(createHash("sha256").update(await readFile(png0)).digest("hex"), hashes[0]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
}

test("quoteFilterValue: comillas simples y barras (puro)", () => {
  assert.equal(quoteFilterValue("/d/D'An/a.ass", "linux"), "'/d/D'\\\\\\''An/a.ass'");
  assert.equal(quoteFilterValue("/d/a\\b", "linux"), "'/d/a\\\\b'");
  assert.equal(quoteFilterValue("C:\\Users\\D'A\\a.ass", "win32"), "'C\\:/Users/D'\\\\\\''A/a.ass'");
});

test("subtítulos: un \\r suelto no permite inyectar líneas (puro)", () => {
  assert.equal(escapeAss("hola\rDialogue: 0,x"), "hola\\NDialogue: 0,x");
  assert.equal(escapeSrt("a\rb\r\nc"), "a\nb\nc");
});

test("real: título con %, %{pts} y \\ se dibuja literal (expansion=none) y workDir con comilla simple", { skip: hasTools ? false : "ffmpeg/ffprobe no disponibles: prueba omitida" }, async (t) => {
  const font = await findFont(nodeExec);
  if (!font) { t.skip("No hay fuente disponible en este sistema"); return; }
  const dir = await mkdtemp(join(tmpdir(), "nexus d'a motion-"));
  const frame = async (title: string, tag: string): Promise<Buffer> => {
    const p: MotionProject = { ...project(), scenes: [scene("a", { onScreenText: title, dialogues: [] })] };
    const res = await renderProject({ project: p, workDir: join(dir, tag), exec: nodeExec, fontFile: font });
    assert.deepEqual(res.problems, []);
    assert.equal(res.usedDrawtext, true);
    const png = join(dir, `${tag}.png`);
    const r = await nodeExec("ffmpeg", extractFrameArgs(res.output, png, 30));
    assert.equal(r.code, 0, r.stderr);
    return readFile(png);
  };
  try {
    const base = await frame("", "base");
    for (const [i, title] of ["50% de descuento", "Precio %{pts} hoy", "C:\\ruta\\x"].entries()) {
      assert.ok(!(await frame(title, `t${i}`)).equals(base), `el título "${title}" no se dibujó`);
    }
    const lit = await frame("Precio %{pts} hoy", "lit");
    const lit2 = await frame("Precio 0.916667 hoy", "exp");
    assert.ok(!lit.equals(lit2), "%{pts} se expandió");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
