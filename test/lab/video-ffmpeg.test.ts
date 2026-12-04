// Pruebas de constructores de argumentos (puras/simuladas) y prueba "real local, CPU" con ffmpeg.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import {
  nodeExec, localPath, probeArgs, cutSegmentArgs, extractAudioArgs, extractFrameArgs, joinSegmentsArgs, muxAudioArgs,
  parseProbe, probeVideo, verifyJoin,
} from "../../lib/lab/video/ffmpeg.ts";
import type { ProbeInfo } from "../../lib/lab/video/ffmpeg.ts";
import { planSegments } from "../../lib/lab/video/fragmentos.ts";

test("constructores devuelven arrays sin shell y validan entradas (simulado)", () => {
  assert.ok(Array.isArray(cutSegmentArgs("a b.mp4", "o.mp4", 10, 5)));
  assert.ok(cutSegmentArgs("a b.mp4", "o.mp4", 10, 5).includes("file:a b.mp4"));
  assert.ok(cutSegmentArgs("a.mp4", "o.mp4", 10, 5).join(" ").includes("trim=start_frame=10:end_frame=15"));
  assert.throws(() => cutSegmentArgs("a", "b", -1, 5), /fotograma/);
  assert.throws(() => cutSegmentArgs("a", "b", 0, 0), /fotogramas/);
  assert.ok(extractAudioArgs("a.mp4", "a.mka").includes("copy"));
  assert.ok(extractFrameArgs("a.mp4", "f.png", 7).join(" ").includes("eq(n\\,7)"));
  assert.ok(muxAudioArgs("v.mp4", "a.mka", "o.mp4").includes("-shortest"));
  const j = joinSegmentsArgs([{ path: "1.mp4", overlapFrames: 0 }, { path: "2.mp4", overlapFrames: 8 }], "o.mp4").join(" ");
  assert.match(j, /\[1:v\]trim=start_frame=8,setpts/);
  assert.match(j, /concat=n=2/);
  assert.throws(() => joinSegmentsArgs([], "o.mp4"), /segmentos/);
  const t = joinSegmentsArgs([{ path: "1.mp4", overlapFrames: 0, usefulFrames: 49 }, { path: "2.mp4", overlapFrames: 8, usefulFrames: 30 }], "o.mp4").join(" ");
  assert.match(t, /\[0:v\]trim=start_frame=0:end_frame=49,setpts/);
  assert.match(t, /\[1:v\]trim=start_frame=8:end_frame=30,setpts/);
  assert.throws(() => joinSegmentsArgs([{ path: "1.mp4", overlapFrames: 8, usefulFrames: 8 }], "o.mp4"), /superar/);
});

test("rutas de entrada y salida llevan prefijo file: (no activan protocolos) (simulado)", () => {
  const evil = "concat:a.mp4|b.mp4";
  assert.equal(localPath("a.mp4"), "file:a.mp4");
  for (const args of [
    extractAudioArgs(evil, "o.mka"), cutSegmentArgs(evil, "o.mp4", 0, 5), extractFrameArgs(evil, "o.png", 1),
    joinSegmentsArgs([{ path: evil, overlapFrames: 0 }], "o.mp4"), muxAudioArgs(evil, "http://x/a.mka", "o.mp4"), probeArgs(evil),
  ]) {
    assert.ok(args.includes(`file:${evil}`), args.join(" "));
    assert.ok(!args.includes(evil));
    assert.ok(args.every((a) => !/^(concat|http|subfile)/.test(a)), args.join(" "));
  }
});

test("parseProbe y probeVideo con ejecutor inyectado (simulado)", async () => {
  const json = JSON.stringify({
    streams: [{ codec_type: "video", avg_frame_rate: "24/1", nb_frames: "144", width: 480, height: 270 }, { codec_type: "audio" }],
    format: { duration: "6.0" },
  });
  const info = parseProbe(json);
  assert.deepEqual(info, { durationSec: 6, fps: 24, frames: 144, width: 480, height: 270, hasAudio: true });
  const calls: Array<[string, string[]]> = [];
  const got = await probeVideo(async (c, a) => { calls.push([c, a]); return { stdout: json, stderr: "", code: 0 }; }, "x.mp4");
  assert.equal(got.fps, 24);
  assert.equal(calls[0][0], "ffprobe");
  await assert.rejects(probeVideo(async () => ({ stdout: "", stderr: "boom", code: 1 }), "x.mp4"), /ffprobe falló/);
  assert.throws(() => parseProbe("no json"), /JSON/);
});

test("verifyJoin: tolerancia de 1 fotograma, fps y audio (simulado)", () => {
  const o: ProbeInfo = { durationSec: 6, fps: 24, frames: 144, width: 480, height: 270, hasAudio: true };
  assert.equal(verifyJoin(o, { ...o, durationSec: 6.04 }).ok, true);
  assert.equal(verifyJoin(o, { ...o, durationSec: 6.2 }).ok, false);
  assert.equal(verifyJoin(o, { ...o, fps: 25 }).ok, false);
  const r = verifyJoin(o, { ...o, hasAudio: false });
  assert.equal(r.ok, false);
  assert.match(r.problems[0], /audio/);
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

test("real local, CPU: cortar, unir sin solapamiento y reinsertar audio con ffmpeg", { skip: hasFfmpeg ? false : "ffmpeg/ffprobe no disponibles: prueba omitida" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nexus-video-"));
  try {
    const run = async (args: string[]) => {
      const r = await nodeExec("ffmpeg", args);
      assert.equal(r.code, 0, r.stderr);
    };
    const src = join(dir, "src.mp4");
    await run(["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=480x270:rate=24:duration=6.25",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=6.25", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", src]);
    const original = await probeVideo(nodeExec, src);
    assert.equal(original.hasAudio, true);
    assert.equal(original.fps, 24);

    const plan = planSegments({ durationSec: original.durationSec, fps: original.fps, maxFramesPerSegment: 49, overlapFrames: 8 });
    assert.ok(plan.segments.length >= 3);
    // Los segmentos se cortan del original (con solapamiento real) y se unen recortándolo.
    // Simula la salida del modelo (s.frames, puede exceder usefulFrames): se corta de un original prolongado.
    const padded = join(dir, "padded.mp4");
    await run(["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-vf", "tpad=stop_mode=clone:stop_duration=3", "-an",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", padded]);
    assert.ok(plan.segments.some((s) => s.frames > s.usefulFrames));
    const parts = [];
    for (const s of plan.segments) {
      const p = join(dir, `${s.id}.mp4`);
      await run(cutSegmentArgs(padded, p, s.startFrame, s.frames));
      const pi = await probeVideo(nodeExec, p);
      assert.equal(pi.frames, s.frames);
      parts.push({ path: p, overlapFrames: s.overlapFrames, usefulFrames: s.usefulFrames });
    }
    const joined = join(dir, "joined.mp4");
    await run(joinSegmentsArgs(parts, joined));
    const jInfo = await probeVideo(nodeExec, joined);
    assert.equal(jInfo.hasAudio, false);
    assert.equal(jInfo.frames, plan.totalFrames);

    const audio = join(dir, "audio.mka");
    await run(extractAudioArgs(src, audio));
    const final = join(dir, "final.mp4");
    await run(muxAudioArgs(joined, audio, final));
    const result = await probeVideo(nodeExec, final);
    const v = verifyJoin(original, result);
    assert.deepEqual(v.problems, []);
    assert.equal(result.hasAudio, true);
    assert.equal(result.fps, 24);
    assert.ok(Math.abs(result.durationSec - original.durationSec) <= 1 / 24 + 1e-6);

    const png = join(dir, "last.png");
    await run(extractFrameArgs(src, png, plan.totalFrames - 1));
    const st = await import("node:fs/promises").then((f) => f.stat(png));
    assert.ok(st.size > 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
