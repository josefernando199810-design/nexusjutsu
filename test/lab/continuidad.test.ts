// Pruebas de continuidad entre fragmentos: unitarias puras (simuladas) y REALES con ffmpeg en CPU
// sobre vídeos sintéticos (testsrc2 + salto de brillo artificial). NO prueban calidad con modelos reales.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { nodeExec, probeVideo, cutSegmentArgs } from "../../lib/lab/video/ffmpeg.ts";
import { planLongVideo } from "../../lib/lab/largos/escenas.ts";
import {
  parseSignalstats, parseSsimStats, parsePsnrStats, pairArgs, statsArgs, summarizePairs, measureFragmentSeam, measureJoinedSeam, PSNR_MAX,
} from "../../lib/lab/continuidad/costura.ts";
import { buildUnionArgs, framesResultantes, transicionPorFragmento } from "../../lib/lab/continuidad/union.ts";
import type { PartePlan } from "../../lib/lab/continuidad/union.ts";
import { decideCorrection, applyToStats, correctionFilter, planColorChain } from "../../lib/lab/continuidad/color.ts";
import {
  planContinuidad, serializarContratos, parsearContratos, extractReferenceFrames, nombreFotograma,
} from "../../lib/lab/continuidad/plan.ts";

const FFMPEG = spawnSync("ffmpeg", ["-version"]).status === 0;
const FPS = 24;
const OV = 8;
const N = 33; // 4k+1

// ---------- unitarias puras (simuladas) ----------

test("parsers de signalstats, ssim y psnr (simulado)", () => {
  const st = parseSignalstats("frame:0    pts:0       pts_time:0\nlavfi.signalstats.YLOW=41\nlavfi.signalstats.YAVG=111.5\nlavfi.signalstats.YHIGH=210\nlavfi.signalstats.UAVG=131.2\nlavfi.signalstats.VAVG=120\nframe:1    pts:1       pts_time:0.04\nlavfi.signalstats.YLOW=40\nlavfi.signalstats.YAVG=112\nlavfi.signalstats.YHIGH=211\nlavfi.signalstats.UAVG=131\nlavfi.signalstats.VAVG=121\n");
  assert.equal(st.length, 2);
  assert.equal(st[0].yavg, 111.5);
  assert.equal(st[1].yhigh, 211);
  assert.deepEqual(parseSsimStats("n:1 Y:0.9 U:0.9 V:0.9 All:0.913955 (10.65)\nn:2 Y:1 U:1 V:1 All:1.000000 (inf)\n"), [0.913955, 1]);
  assert.deepEqual(parsePsnrStats("n:1 mse_avg:0.00 psnr_avg:inf psnr_y:inf\nn:2 mse_avg:2 psnr_avg:24.86 psnr_y:1\n"), [PSNR_MAX, 24.86]);
});

test("argumentos de medida validan y usan file: (simulado)", () => {
  const a = pairArgs("ssim", "a b.mp4", 3, "c.mp4", 0, 4);
  assert.ok(a.includes("file:a b.mp4"));
  assert.match(a.join(" "), /trim=start_frame=3:end_frame=7/);
  assert.match(statsArgs("x.mp4", 2, 3).join(" "), /signalstats/);
  assert.throws(() => pairArgs("psnr", "a", -1, "b", 0, 1), /fotograma/);
  assert.throws(() => statsArgs("a", 0, 0), /fotogramas/);
  const s = summarizePairs({ ssim: [0.9, 0.5], psnr: [30, 10], lumaDiff: [1, 5], chromaDiff: [0, 2] });
  assert.equal(s.ssimMin, 0.5);
  assert.equal(s.lumaDiffMax, 5);
  assert.equal(s.lumaDiffMean, 3);
});

test("unión: fotogramas resultantes, fundido/corte y validaciones (simulado)", () => {
  const partes: PartePlan[] = [
    { path: "a.mp4", frames: 33, overlapFrames: 0, transicion: "corte" },
    { path: "b.mp4", frames: 33, overlapFrames: 8, transicion: "fundido" },
    { path: "c.mp4", frames: 33, usefulFrames: 20, overlapFrames: 0, transicion: "corte", colorFilter: "eq=brightness=0.1" },
  ];
  assert.equal(framesResultantes(partes), 33 + 25 + 20);
  const u = buildUnionArgs(partes, "o.mp4", 24);
  assert.equal(u.totalFrames, 78);
  assert.match(u.filter, /xfade=transition=fade:duration=0\.333333:offset=1\.041667/);
  assert.match(u.filter, /concat=n=2/);
  assert.match(u.filter, /\[2:v\]trim=start_frame=0:end_frame=20/);
  assert.match(u.filter, /eq=brightness=0\.1/);
  assert.ok(u.args.includes("file:o.mp4"));
  assert.throws(() => buildUnionArgs([], "o", 24), /fragmentos/);
  assert.throws(() => buildUnionArgs([partes[0], { ...partes[1], overlapFrames: 0 }], "o", 24), /al menos 1/);
  assert.throws(() => buildUnionArgs([partes[0], { ...partes[1], overlapFrames: 40 }], "o", 24), /superar/);
  assert.throws(() => buildUnionArgs([{ ...partes[0], usefulFrames: 99 }], "o", 24), /no pueden superar/);
  assert.equal(transicionPorFragmento({ overlapFrames: 8, continuesScene: true }), "fundido");
  assert.equal(transicionPorFragmento({ overlapFrames: 8, continuesScene: false }), "corte");
  assert.equal(transicionPorFragmento({ overlapFrames: 0, continuesScene: true }), "corte");
});

test("igualación de color solo sobre umbral y registra el motivo (simulado)", () => {
  const ref = { y: 100, u: 128, v: 128, ySpread: 100 };
  const poco = decideCorrection("a", "b", ref, { y: 101.5, u: 128.5, v: 127, ySpread: 98 });
  assert.equal(poco.aplicado, false);
  assert.equal(poco.filtro, null);
  const mucho = decideCorrection("a", "b", ref, { y: 126, u: 128, v: 128, ySpread: 100 });
  assert.equal(mucho.aplicado, true);
  assert.match(mucho.motivo, /luma/);
  assert.equal(mucho.parametros?.gainY, 1);
  assert.ok(Math.abs((mucho.parametros?.offsetY ?? 0) + 26) < 1e-9);
  assert.match(mucho.filtro ?? "", /^lutyuv=y='clip\(val\*1\+\(-26\),16,235\)'/);
  const contraste = decideCorrection("a", "b", ref, { y: 100, u: 128, v: 128, ySpread: 50 });
  assert.equal(contraste.parametros?.gainY, 1.25); // 2 limitado a 1.25
  const efectivo = applyToStats({ y: 126, u: 128, v: 128, ySpread: 100 }, mucho.parametros!);
  assert.ok(Math.abs(efectivo.y - 100) < 1e-9);
  assert.match(correctionFilter({ gainY: 1.1, offsetY: -3, offsetU: 2, offsetV: 0 }), /val\*1\.1\+\(-3\)/);
});

test("plan de continuidad: contrato serializable, índices locales y corte en cambio de escena (simulado)", () => {
  const plan = planLongVideo({
    duration: 10, fps: 24, cuts: [5], baseSeed: 100, references: ["personaje.png"],
    modelLimits: { model: "wan", version: "2.1", maxFrames: 81, overlapFrames: 8 }, memoryProfile: "medio",
  });
  const c = planContinuidad(plan.fragments, { prompt: "un bosque", sufijoContinuidad: "(continúa el plano)", maxFotogramasReferencia: 3 });
  assert.equal(c.length, plan.fragments.length);
  assert.equal(c[0].modo, "inicio");
  assert.equal(c[0].imagenInicial, null);
  const cont = c.find((x) => x.modo === "continuar")!;
  const f = plan.fragments.find((x) => x.id === cont.fragmentoId)!;
  const prev = plan.fragments[f.index - 1];
  assert.equal(cont.referencias.length, 3);
  assert.equal(cont.referencias.at(-1)!.indiceLocal, prev.frames - 1);
  assert.equal(cont.referencias[0].indiceGlobal, f.reference!.endFrame - 3);
  assert.equal(cont.imagenInicial, nombreFotograma(prev.id, prev.frames - 3));
  assert.equal(cont.transicion, "fundido");
  assert.equal(cont.solapamiento, 8);
  assert.equal(cont.igualarColor, true);
  assert.match(cont.prompt, /continúa el plano/);
  assert.deepEqual(cont.referenciasEstaticas, ["personaje.png"]);
  const corte = c.find((x) => x.modo === "corte")!;
  assert.equal(corte.transicion, "corte");
  assert.equal(corte.referencias.length, 0);
  assert.equal(corte.igualarColor, false);
  assert.deepEqual(parsearContratos(serializarContratos(c)), c);
  assert.throws(() => parsearContratos("{"), /JSON/);
  assert.throws(() => parsearContratos("{}"), /formato/);
  const re = planContinuidad(plan.fragments, { politicaSemilla: "reutilizar" });
  assert.equal(re[cont.indice].semilla, re[cont.indice - 1].semilla);
  assert.throws(() => planContinuidad(plan.fragments, { maxFotogramasReferencia: 0 }), /máximo/);
});

test("extractReferenceFrames llama a ffmpeg con el índice local (ejecutor simulado)", async () => {
  const plan = planLongVideo({ duration: 6, fps: 24, cuts: [], modelLimits: { model: "m", version: "1", maxFrames: 49, overlapFrames: 8 }, memoryProfile: "alto" });
  const c = planContinuidad(plan.fragments, { maxFotogramasReferencia: 2 }).find((x) => x.modo === "continuar")!;
  const llamadas: string[][] = [];
  const hechos = await extractReferenceFrames(async (_cmd, args) => { llamadas.push(args); return { stdout: "", stderr: "", code: 0 }; }, c, (id) => `/v/${id}.mp4`, (n) => `/r/${n}`);
  assert.equal(hechos.length, 2);
  assert.ok(llamadas[0].includes("file:/v/frag-001.mp4"));
  assert.ok(llamadas[0].join(" ").includes(`eq(n\\,${c.referencias[0].indiceLocal})`));
  await assert.rejects(extractReferenceFrames(async () => ({ stdout: "", stderr: "boom", code: 1 }), c, (id) => id, (n) => n), /No se pudo extraer/);
});

// ---------- REALES con ffmpeg en CPU (vídeos sintéticos) ----------

function ff(args: string[]): void {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]);
  assert.equal(r.status, 0, String(r.stderr));
}

/** Fuente continua testsrc2; A = [0,33), B = [25,58) con salto de brillo artificial (mismo contenido en el solapamiento). */
async function crearFragmentos(dir: string, brillo: number): Promise<{ a: string; b: string }> {
  const full = join(dir, "full.mp4");
  ff(["-f", "lavfi", "-i", `testsrc2=size=160x120:rate=${FPS}`, "-frames:v", "64", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", full]);
  const a = join(dir, "a.mp4");
  const b = join(dir, "b.mp4");
  ff(cutSegmentArgs(full, a, 0, N).slice(4));
  const startB = N - OV; // el fragmento B arranca OV fotogramas antes del final de A
  const vf = `trim=start_frame=${startB}:end_frame=${startB + N},setpts=PTS-STARTPTS${brillo ? `,eq=brightness=${brillo}` : ""}`;
  ff(["-i", `file:${full}`, "-vf", vf, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", b]);
  return { a, b };
}

const unir = (dir: string, nombre: string, trans: "fundido" | "corte", a: string, b: string, colorFilter?: string | null) => {
  const out = join(dir, nombre);
  const partes: PartePlan[] = [
    { path: a, frames: N, overlapFrames: 0, transicion: "corte" },
    { path: b, frames: N, overlapFrames: OV, transicion: trans, colorFilter },
  ];
  const u = buildUnionArgs(partes, out, FPS);
  ff(u.args.slice(4));
  return { out, total: u.totalFrames };
};

test("REAL (ffmpeg CPU): fundido cruzado reduce el salto de la costura frente al corte seco", { skip: !FFMPEG }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cont-fundido-"));
  try {
    const { a, b } = await crearFragmentos(dir, 0.12);
    const corte = unir(dir, "corte.mp4", "corte", a, b);
    const fundido = unir(dir, "fundido.mp4", "fundido", a, b);
    const total = N + N - OV;
    assert.equal(corte.total, total);
    assert.equal((await probeVideo(nodeExec, corte.out)).frames, total);
    assert.equal((await probeVideo(nodeExec, fundido.out)).frames, total, "recorte exacto de fotogramas con xfade");
    const mCorte = await measureJoinedSeam(nodeExec, corte.out, N, 10);
    const mFundido = await measureJoinedSeam(nodeExec, fundido.out, N - OV, 10);
    console.log(`[REAL] salto de luma máx. corte=${mCorte.maxLumaJump.toFixed(2)} fundido=${mFundido.maxLumaJump.toFixed(2)}; peor SSIM corte=${mCorte.worstSsim.toFixed(4)} fundido=${mFundido.worstSsim.toFixed(4)}; luma en la costura corte=${mCorte.seamLumaJump.toFixed(2)}`);
    assert.ok(mCorte.maxLumaJump > 15, "el salto artificial debe verse en el corte seco");
    assert.ok(mFundido.maxLumaJump < mCorte.maxLumaJump / 3, "el fundido reparte el salto en varios fotogramas");
    assert.ok(mFundido.worstSsim > mCorte.worstSsim, "mejor SSIM en el peor par adyacente");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL (ffmpeg CPU): igualar color mejora la métrica en el solapamiento y en el corte seco", { skip: !FFMPEG }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cont-color-"));
  try {
    const { a, b } = await crearFragmentos(dir, 0.12);
    // Antes: A contra B en el solapamiento (mismo instante, distinto brillo).
    const antes = await measureFragmentSeam(nodeExec, { fileA: a, aStart: N - OV, fileB: b, bStart: 0, count: OV });
    const [reg] = (await planColorChain(nodeExec, [
      { id: "f1", file: a, frames: N, overlapFrames: 0, continuesScene: false },
      { id: "f2", file: b, frames: N, overlapFrames: OV, continuesScene: true },
    ])).slice(1);
    assert.ok(reg && reg.aplicado, "la diferencia supera el umbral");
    assert.ok(Math.abs(reg!.diferencia.y) > 15);
    const bFix = join(dir, "b_fix.mp4");
    ff(["-i", `file:${b}`, "-vf", reg!.filtro!, "-an", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", bFix]);
    const despues = await measureFragmentSeam(nodeExec, { fileA: a, aStart: N - OV, fileB: bFix, bStart: 0, count: OV });
    console.log(`[REAL] solapamiento: lumaDiff antes=${antes.lumaDiffMean.toFixed(2)} después=${despues.lumaDiffMean.toFixed(2)}; SSIM antes=${antes.ssimMean.toFixed(4)} después=${despues.ssimMean.toFixed(4)}; PSNR antes=${antes.psnrMean.toFixed(2)} después=${despues.psnrMean.toFixed(2)}; filtro=${reg!.filtro}`);
    assert.ok(despues.lumaDiffMean < antes.lumaDiffMean / 4);
    assert.ok(despues.ssimMean > antes.ssimMean);
    assert.ok(despues.psnrMean > antes.psnrMean);
    // Corte seco en la unión, con y sin igualación de color.
    const sin = unir(dir, "sin.mp4", "corte", a, b);
    const con = unir(dir, "con.mp4", "corte", a, b, reg!.filtro);
    const mSin = await measureJoinedSeam(nodeExec, sin.out, N, 6);
    const mCon = await measureJoinedSeam(nodeExec, con.out, N, 6);
    console.log(`[REAL] corte seco: salto luma sin=${mSin.seamLumaJump.toFixed(2)} con=${mCon.seamLumaJump.toFixed(2)}; SSIM costura sin=${mSin.seamSsim.toFixed(4)} con=${mCon.seamSsim.toFixed(4)}`);
    assert.ok(mCon.seamLumaJump < mSin.seamLumaJump / 3);
    assert.ok(mCon.seamSsim > mSin.seamSsim);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL (ffmpeg CPU): sin salto de brillo no se corrige nada; cambio de escena no se iguala", { skip: !FFMPEG }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "cont-nocorr-"));
  try {
    const { a, b } = await crearFragmentos(dir, 0);
    const reg = await planColorChain(nodeExec, [
      { id: "f1", file: a, frames: N, overlapFrames: 0, continuesScene: false },
      { id: "f2", file: b, frames: N, overlapFrames: OV, continuesScene: true },
      { id: "f3", file: b, frames: N, overlapFrames: 0, continuesScene: false },
    ]);
    assert.equal(reg[0], null);
    assert.equal(reg[1]?.aplicado, false);
    assert.equal(reg[1]?.filtro, null);
    assert.equal(reg[2], null);
    console.log(`[REAL] sin salto: diferencia luma=${reg[1]!.diferencia.y.toFixed(3)} (umbral 3) -> no se aplica`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
