// Fase 12. Pruebas puras/simuladas de planificación, calidades y reanudación + una prueba REAL con ffmpeg en CPU
// (12 s sintéticos). Los 5 minutos NO están verificados.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { detectCutsArgs, detectSceneCuts, parseShowinfoCuts, planLongVideo } from "../../lib/lab/largos/escenas.ts";
import type { ModelLimits } from "../../lib/lab/largos/escenas.ts";
import { planUpscaleJob, previewSettings, qualitiesUpTo, resolveFps, sizeForQuality } from "../../lib/lab/largos/calidades.ts";
import {
  attemptOf, completeFragment, createLongState, failFragment, longProgress, nextFragment, parseState, requestCancel, requestPause,
  resumeAfterRestart, resumePaused, retryFragments, serializeState, startFragment,
} from "../../lib/lab/largos/reanudar.ts";
import { cutSegmentArgs, extractAudioArgs, joinSegmentsArgs, muxAudioArgs, nodeExec, probeVideo, verifyJoin } from "../../lib/lab/video/ffmpeg.ts";
import { isValidFrameCount } from "../../lib/lab/video/fragmentos.ts";

const limits: ModelLimits = { model: "wan-test", version: "1.0", maxFrames: 81, frameMultiple: 4, overlapFrames: 8 };

test("parseShowinfoCuts extrae pts_time ordenados y sin duplicados (simulado)", () => {
  const log = [
    "[Parsed_showinfo_1 @ 0x1] n:   0 pts:  96 pts_time:4 duration: 1",
    "[Parsed_showinfo_1 @ 0x1] n:   1 pts: 192 pts_time:8.041667 duration: 1",
    "[Parsed_showinfo_1 @ 0x1] n:   1 pts: 192 pts_time:8.041667 duration: 1",
    "otra línea pts_time:99",
  ].join("\n");
  assert.deepEqual(parseShowinfoCuts(log), [4, 8.041667]);
  assert.match(detectCutsArgs("a b.mp4", 0.4).join(" "), /select='gt\(scene,0.4\)',showinfo/);
  assert.throws(() => detectCutsArgs("a", 1), /umbral/);
});

test("detectSceneCuts con ejecutor inyectado y error en español (simulado)", async () => {
  const ok = await detectSceneCuts(async () => ({ stdout: "", stderr: "[Parsed_showinfo_1 @ x] pts_time:3.5", code: 0 }), "v.mp4");
  assert.deepEqual(ok, [3.5]);
  await assert.rejects(detectSceneCuts(async () => ({ stdout: "", stderr: "boom", code: 1 }), "v.mp4"), /cortes de escena/);
});

test("planLongVideo corta en escenas, respeta 4k+1 y solapa solo dentro de la misma escena (puro)", () => {
  const plan = planLongVideo({ duration: 12, fps: 24, cuts: [4, 8], modelLimits: limits, memoryProfile: "alto", baseSeed: 100, references: ["ref.png"], hasAudio: true });
  assert.equal(plan.totalFrames, 288);
  assert.deepEqual(plan.sceneBoundaries, [0, 96, 192, 288]);
  const f = plan.fragments;
  for (const x of f) assert.ok(isValidFrameCount(x.frames, 4), `${x.id} ${x.frames}`);
  // Cada escena empieza en su corte, sin solapamiento ni referencia.
  for (const b of [0, 96, 192]) {
    const first = f.find((x) => x.startFrame === b)!;
    assert.equal(first.overlapFrames, 0);
    assert.equal(first.reference, null);
    assert.equal(first.continuesScene, false);
  }
  const cont = f.filter((x) => x.continuesScene);
  assert.ok(cont.length > 0);
  for (const x of cont) {
    assert.equal(x.overlapFrames, 8);
    assert.equal(x.reference!.fromSegmentId, f[x.index - 1].id);
    assert.equal(x.sceneIndex, f[x.index - 1].sceneIndex);
  }
  // Cobertura exacta sin huecos: los tramos útiles (sin solapamiento) encadenan.
  let pos = 0;
  for (const x of f) { assert.equal(x.startFrame + x.overlapFrames, pos); pos = x.endFrame; }
  assert.equal(pos, 288);
  assert.deepEqual(f.map((x) => x.checkpoint.seed), f.map((_, i) => 100 + i));
  assert.equal(f[0].model, "wan-test");
  assert.equal(f[0].modelVersion, "1.0");
  assert.deepEqual(f[0].references, ["ref.png"]);
  assert.equal(f[0].audio.present, true);
  assert.equal(f[0].audio.startSec, 0);
});

test("planLongVideo: perfil bajo reduce el fragmento, escenas diminutas se fusionan, duraciones largas planifican (puro)", () => {
  const alto = planLongVideo({ duration: 20, fps: 24, cuts: [], modelLimits: limits, memoryProfile: "alto" });
  const bajo = planLongVideo({ duration: 20, fps: 24, cuts: [], modelLimits: limits, memoryProfile: "bajo" });
  assert.ok(bajo.fragments.length > alto.fragments.length);
  assert.ok(bajo.effectiveMaxFrames < alto.effectiveMaxFrames);
  const merged = planLongVideo({ duration: 10, fps: 24, cuts: [0.1, 5, 9.99, 50, -1], modelLimits: limits, memoryProfile: "alto" });
  assert.deepEqual(merged.sceneBoundaries, [0, 120, 240]);
  // 5 min: SOLO aritmética (no verifica generación).
  const long = planLongVideo({ duration: 300, fps: 24, cuts: [], modelLimits: limits, memoryProfile: "medio" });
  assert.equal(long.totalFrames, 7200);
  assert.throws(() => planLongVideo({ duration: 0, fps: 24, cuts: [], modelLimits: limits, memoryProfile: "alto" }), /duración/);
});

test("escalera de calidades, FPS, vista previa y ampliación (puro)", () => {
  assert.deepEqual(sizeForQuality({ width: 1920, height: 1080 }, 720), { width: 1280, height: 720 });
  assert.deepEqual(sizeForQuality({ width: 1080, height: 1920 }, 1080), { width: 1080, height: 1920 });
  assert.deepEqual(sizeForQuality({ width: 1000, height: 1000 }, 360), { width: 360, height: 360 });
  const odd = sizeForQuality({ width: 1366, height: 768 }, 360);
  assert.equal(odd.width % 2, 0);
  assert.throws(() => sizeForQuality({ width: 10, height: 10 }, 500), /Calidad/);
  assert.deepEqual(qualitiesUpTo(1080), [360, 480, 720, 1080]);
  assert.equal(resolveFps("original", 24).interpolated, false);
  assert.equal(resolveFps(60, 24).interpolated, true);
  assert.match(resolveFps(60, 24).label, /interpolación/);
  assert.equal(resolveFps(30, 60).decimated, true);
  assert.equal(resolveFps(30, 30).interpolated, false);
  const pv = previewSettings({ width: 1920, height: 1080 }, 30);
  assert.deepEqual(pv.size, { width: 640, height: 360 });
  assert.equal(pv.fps, 24);
  const job = planUpscaleJob({ sourcePath: "g/prev.mp4", outputPath: "g/prev_1080.mp4", source: { width: 640, height: 360 }, sourceFps: 24, quality: 1080 });
  assert.equal(job.keepsOriginal, true);
  assert.ok(job.args.includes("file:g/prev.mp4") && job.args[job.args.length - 1] === "file:g/prev_1080.mp4");
  assert.match(job.args.join(" "), /scale=1920:1080/);
  assert.throws(() => planUpscaleJob({ sourcePath: "a.mp4", outputPath: "a.mp4", source: { width: 640, height: 360 }, sourceFps: 24, quality: 1080 }), /original/);
  assert.throws(() => planUpscaleJob({ sourcePath: "a.mp4", outputPath: "b.mp4", source: { width: 1920, height: 1080 }, sourceFps: 24, quality: 720 }), /mayor/);
});

function mkState() {
  const plan = planLongVideo({ duration: 12, fps: 24, cuts: [4, 8], modelLimits: limits, memoryProfile: "alto" });
  return { plan, state: createLongState("job-1", plan) };
}

test("reanudar: pausa y cancelación solo entre fragmentos (puro)", () => {
  let { state } = mkState();
  const first = nextFragment(state)!;
  state = startFragment(state, first.id);
  assert.equal(nextFragment(state), null);
  assert.throws(() => startFragment(state, state.fragments[1].id), /en curso/);
  state = requestPause(state);
  assert.equal(state.status, "pausa_solicitada"); // aún hay uno en curso
  state = completeFragment(state, first.id, "h1", attemptOf(state, first.id));
  assert.equal(state.status, "pausado"); // punto seguro alcanzado
  assert.equal(nextFragment(state), null);
  state = resumePaused(state);
  assert.equal(nextFragment(state)!.id, state.fragments[1].id);
  const second = nextFragment(state)!;
  state = startFragment(state, second.id);
  state = requestCancel(state);
  assert.equal(state.status, "cancelacion_solicitada");
  state = failFragment(state, second.id, "sin memoria", attemptOf(state, second.id));
  assert.equal(state.status, "cancelado");
  assert.equal(requestPause(state).status, "cancelado");
});

test("reanudar: tras reinicio no duplica, repite solo defectuosos y es idempotente (puro)", () => {
  let { plan, state } = mkState();
  const ids = state.fragments.map((f) => f.id);
  // completa los 3 primeros; el 4º queda en curso al "caer" la aplicación
  for (const id of ids.slice(0, 3)) { state = startFragment(state, id); state = completeFragment(state, id, `h-${id}`, attemptOf(state, id)); }
  state = startFragment(state, ids[3]);
  assert.equal(completeFragment(state, ids[0], `h-${ids[0]}`, 1), state); // mismo hash: sin cambios
  assert.throws(() => completeFragment(state, ids[0], "otro", 1), /otro resultado/);
  const restored = parseState(serializeState(state));
  const hashes: Record<string, string> = { [ids[0]]: `h-${ids[0]}`, [ids[1]]: "CORRUPTO", [ids[2]]: `h-${ids[2]}` };
  const rep = resumeAfterRestart(restored, hashes, state.planHash);
  assert.deepEqual(rep.interrupted, [ids[3]]);
  assert.deepEqual(rep.defective, [ids[1]]);
  assert.ok(rep.toRun.includes(ids[1]) && rep.toRun.includes(ids[3]));
  assert.ok(!rep.toRun.includes(ids[0]) && !rep.toRun.includes(ids[2]));
  const byId = (id: string) => rep.state.fragments.find((f) => f.id === id)!;
  assert.equal(byId(ids[0]).checkpoint.state, "completado");
  assert.equal(byId(ids[1]).checkpoint.outputHash, null);
  // el dependiente directo del defectuoso pasa a revisar (sin cascada)
  assert.equal(byId(ids[2]).checkpoint.state, byId(ids[2]).reference?.fromSegmentId === ids[1] ? "a_revisar" : "completado");
  assert.throws(() => resumeAfterRestart(restored, hashes, "otro-hash"), /plan/);
  assert.throws(() => parseState("{"), /JSON/);
  assert.throws(() => parseState('{"version":9}'), /formato/);
  void plan;
});

test("reanudar: completar todo da 'completado' y retryFragments reabre solo lo indicado (puro)", () => {
  let { state } = mkState();
  for (const f of state.fragments) { state = startFragment(state, f.id); state = completeFragment(state, f.id, `h-${f.id}`, attemptOf(state, f.id)); }
  assert.equal(state.status, "completado");
  const target = state.fragments[1].id;
  const r = retryFragments(state, [target]);
  assert.deepEqual(r.retry, [target]);
  assert.equal(r.state.status, "en_curso");
  assert.equal(nextFragment(r.state)!.id, target);
  assert.throws(() => retryFragments(state, ["nope"]), /desconocidos/);
  const p = longProgress(r.state, { kind: "estimado", remainingMs: 1000, msPerStep: 100, percent: 50 } as never, [2000]);
  assert.equal(p.pending, 1);
  assert.equal(p.done, state.fragments.length - 1);
});

test("reanudar: rechaza resultados tardíos, de otro intento, no iniciados o con el trabajo cancelado (puro)", () => {
  let { state } = mkState();
  const id = state.fragments[0].id;
  assert.throws(() => completeFragment(state, id, "h", 0), /no está en curso/); // no iniciado
  state = startFragment(state, id);
  assert.equal(attemptOf(state, id), 1);
  assert.throws(() => completeFragment(state, id, "h", 7), /no es el vigente/);
  // reinicio: el proceso viejo (intento 1) entrega tarde su hash
  const rep = resumeAfterRestart(parseState(serializeState(state)), {}, state.planHash);
  assert.throws(() => completeFragment(rep.state, id, "viejo", 1), /no está en curso/);
  let again = startFragment(rep.state, id);
  assert.equal(attemptOf(again, id), 2);
  assert.throws(() => completeFragment(again, id, "viejo", 1), /no es el vigente/);
  assert.throws(() => failFragment(again, id, "x", 1), /no es el vigente/);
  // cancelado: no acepta nada
  const cancelled = requestCancel(rep.state);
  assert.equal(cancelled.status, "cancelado");
  assert.throws(() => completeFragment(cancelled, id, "h", 1), /cancelado/);
  again = completeFragment(again, id, "nuevo", 2);
  assert.equal(again.fragments[0].checkpoint.outputHash, "nuevo");
});

test("reanudar: verifica archivos a_revisar y el hash del plan al leer/reanudar (puro)", () => {
  let { state } = mkState();
  const ids = state.fragments.map((f) => f.id);
  for (const id of ids) { state = startFragment(state, id); state = completeFragment(state, id, `h-${id}`, attemptOf(state, id)); }
  const dep = state.fragments.find((f) => f.reference)!;
  const r = retryFragments(state, [dep.reference!.fromSegmentId]);
  const review = r.state.fragments.find((f) => f.checkpoint.state === "a_revisar");
  assert.ok(review && review.id === dep.id, "debe haber un dependiente a_revisar");
  const hashes: Record<string, string> = Object.fromEntries(ids.map((i) => [i, `h-${i}`]));
  assert.deepEqual(resumeAfterRestart(r.state, hashes).defective, []);
  delete hashes[review!.id];
  const rep = resumeAfterRestart(r.state, hashes);
  assert.deepEqual(rep.defective, [review!.id]);
  assert.ok(rep.toRun.includes(review!.id));
  // planHash manipulado o fragmentos alterados
  const tampered = JSON.parse(serializeState(state));
  tampered.fragments[0].checkpoint.seed = 999;
  assert.throws(() => parseState(JSON.stringify(tampered)), /dañado/);
  assert.throws(() => resumeAfterRestart({ ...state, fragments: JSON.parse(JSON.stringify(tampered.fragments)) }, {}), /dañado/);
});

test("calidades: misma ruta con alias se rechaza y los argumentos usan -n y file: (puro)", () => {
  const base = { source: { width: 640, height: 360 }, sourceFps: 24, quality: 1080 };
  assert.throws(() => planUpscaleJob({ ...base, sourcePath: "a.mp4", outputPath: "./a.mp4" }), /original/);
  assert.throws(() => planUpscaleJob({ ...base, sourcePath: "x/../a.mp4", outputPath: "a.mp4" }), /original/);
  const job = planUpscaleJob({ ...base, sourcePath: "a.mp4", outputPath: "b.mp4" });
  assert.ok(job.args.includes("-n") && !job.args.includes("-y"));
  assert.ok(job.args.includes("file:a.mp4") && job.args.includes("file:b.mp4"));
  assert.match(resolveFps(60, 24).label, /duplicación de fotogramas/);
});

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;

test("real local, CPU: 12 s con 3 escenas, detectar cortes, planificar, cortar, unir y verificar", { skip: hasFfmpeg ? false : "ffmpeg/ffprobe no disponibles: prueba omitida" }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nexus-largos-"));
  try {
    const run = async (args: string[]) => { const r = await nodeExec("ffmpeg", args); assert.equal(r.code, 0, r.stderr); };
    const src = join(dir, "src.mp4");
    const fr = "rate=24:duration=4";
    await run(["-hide_banner", "-loglevel", "error", "-y",
      "-f", "lavfi", "-i", `testsrc=size=320x180:${fr}`,
      "-f", "lavfi", "-i", `color=c=red:size=320x180:${fr}`,
      "-f", "lavfi", "-i", `smptebars=size=320x180:${fr}`,
      "-f", "lavfi", "-i", "sine=frequency=440:duration=12",
      "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]",
      "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-c:a", "aac", "-shortest", src]);
    const original = await probeVideo(nodeExec, src);
    assert.equal(original.hasAudio, true);
    assert.equal(original.frames, 288);

    const cuts = await detectSceneCuts(nodeExec, src, 0.3);
    assert.equal(cuts.length, 2, `cortes: ${cuts}`);
    assert.ok(Math.abs(cuts[0] - 4) < 0.2 && Math.abs(cuts[1] - 8) < 0.2, `cortes: ${cuts}`);

    // Modelo ficticio de 49 fotogramas máx.: las escenas de 96 fotogramas se parten con solapamiento.
    const plan = planLongVideo({ duration: original.durationSec, fps: original.fps, cuts, modelLimits: { ...limits, maxFrames: 49 }, memoryProfile: "alto", hasAudio: true });
    assert.equal(plan.totalFrames, 288);
    assert.deepEqual(plan.sceneBoundaries, [0, 96, 192, 288]);
    assert.ok(plan.fragments.some((f) => f.continuesScene));

    // Simula la salida del modelo: cada fragmento tiene `frames` (4k+1) fotogramas, aunque sean más que los útiles.
    // El original se prolonga (clon del último fotograma) para poder cortar f.frames completos.
    const padded = join(dir, "padded.mp4");
    await run(["-hide_banner", "-loglevel", "error", "-y", "-i", src, "-vf", "tpad=stop_mode=clone:stop_duration=3", "-an",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", padded]);
    assert.ok(plan.fragments.some((f) => f.frames > f.usefulFrames), "el plan debe tener un fragmento con cola sobrante");
    const parts = [];
    for (const f of plan.fragments) {
      const p = join(dir, `${f.id}.mp4`);
      await run(cutSegmentArgs(padded, p, f.startFrame, f.frames));
      assert.equal((await probeVideo(nodeExec, p)).frames, f.frames);
      parts.push({ path: p, overlapFrames: f.overlapFrames, usefulFrames: f.usefulFrames });
    }
    const joined = join(dir, "joined.mp4");
    await run(joinSegmentsArgs(parts, joined));
    const audio = join(dir, "audio.mka");
    await run(extractAudioArgs(src, audio));
    assert.equal((await probeVideo(nodeExec, joined)).frames, 288);
    const final = join(dir, "final.mp4");
    await run(muxAudioArgs(joined, audio, final));
    const result = await probeVideo(nodeExec, final);
    const v = verifyJoin(original, result);
    assert.deepEqual(v.problems, []);
    assert.equal(result.frames, 288);
    assert.equal(result.fps, 24);
    assert.equal(result.hasAudio, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
