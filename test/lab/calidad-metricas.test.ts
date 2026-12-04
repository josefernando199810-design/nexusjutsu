// Pruebas SIMULADAS: textos de ejemplo de la salida de ffmpeg; no ejecutan ffmpeg (salvo calidad-ffmpeg-real).
import test from "node:test";
import assert from "node:assert/strict";
import {
  blackdetectArgs, freezedetectArgs, sceneArgs, signalstatsArgs, decodeErrorsArgs, frameCountArgs, ssimArgs,
  parseBlackdetect, parseFreezedetect, parseScenes, parseSignalstats, parseIdet, parseSimilitud,
  parseErroresDecodificacion, parseFrameCount, detectarParpadeo, detectarSaltos, medirVideo,
} from "../../lib/lab/calidad/metricas-ffmpeg.ts";
import type { Exec } from "../../lib/lab/video/ffmpeg.ts";

test("[simulado] los constructores devuelven arrays con file: y validan rangos", () => {
  const a = blackdetectArgs("/v/a.mp4");
  assert.ok(Array.isArray(a));
  assert.ok(a.includes("file:/v/a.mp4"));
  assert.ok(a.some((x) => x.startsWith("blackdetect=")));
  assert.ok(freezedetectArgs("/v/a.mp4").some((x) => x.includes("freezedetect=n=-60dB")));
  assert.ok(sceneArgs("/v/a.mp4", 0.3).some((x) => x.includes("gt(scene,0.3)") && x.includes("showinfo")));
  assert.ok(signalstatsArgs("/v/a.mp4").some((x) => x.includes("metadata=print:file=-")));
  assert.ok(decodeErrorsArgs("/v/a.mp4").includes("error"));
  assert.ok(frameCountArgs("/v/a.mp4").includes("-count_frames"));
  assert.ok(ssimArgs("/v/a.mp4").some((x) => x.endsWith("ssim")));
  assert.throws(() => sceneArgs("/v/a.mp4", 2), /fuera de rango/);
  assert.throws(() => blackdetectArgs(""), /ruta/);
});

test("[simulado] parseBlackdetect", () => {
  const log = `[blackdetect @ 0x55d0c8a3f2c0] black_start:1.5 black_end:2.2 black_duration:0.7
frame=  120 fps=0.0 q=-0.0 Lsize=N/A time=00:00:04.80
[blackdetect @ 0x55d0c8a3f2c0] black_start:4 black_end:4.12 black_duration:0.12`;
  assert.deepEqual(parseBlackdetect(log), [{ desde: 1.5, hasta: 2.2 }, { desde: 4, hasta: 4.12 }]);
  assert.deepEqual(parseBlackdetect("nada"), []);
});

test("[simulado] parseFreezedetect con congelado sin cierre", () => {
  const log = `[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 2.04
[freezedetect @ 0x1] lavfi.freezedetect.freeze_duration: 1.2
[freezedetect @ 0x1] lavfi.freezedetect.freeze_end: 3.24
[freezedetect @ 0x1] lavfi.freezedetect.freeze_start: 4.5`;
  assert.deepEqual(parseFreezedetect(log), [{ desde: 2.04, hasta: 3.24 }, { desde: 4.5, hasta: null }]);
});

test("[simulado] parseScenes lee showinfo", () => {
  const log = `[Parsed_showinfo_1 @ 0x7f] n:   0 pts:  60 pts_time:2.4      duration:1 fmt:yuv420p
[Parsed_showinfo_1 @ 0x7f] n:   1 pts: 100 pts_time:4 duration:1
[libx264 @ 0x1] otra linea n: 5 pts_time:9`;
  assert.deepEqual(parseScenes(log), [{ fotograma: 0, t: 2.4 }, { fotograma: 1, t: 4 }]);
});

const STATS = `frame:0    pts:0       pts_time:0
lavfi.signalstats.YDIF=0.000000
lavfi.signalstats.YAVG=100.5
frame:1    pts:1       pts_time:0.04
lavfi.signalstats.YDIF=1.2
lavfi.signalstats.YAVG=100.6
`;

test("[simulado] parseSignalstats", () => {
  const m = parseSignalstats(STATS);
  assert.equal(m.length, 2);
  assert.deepEqual(m[1], { fotograma: 1, t: 0.04, yavg: 100.6, ydif: 1.2 });
});

function serie(yavg: number[], ydif?: number[]): ReturnType<typeof parseSignalstats> {
  return yavg.map((y, i) => ({ fotograma: i, t: i * 0.04, yavg: y, ydif: ydif?.[i] ?? 1 }));
}

test("[simulado] detectarParpadeo exige subida y bajada de más del umbral", () => {
  const limpio = serie([100, 100.5, 101, 101.2, 101.5]);
  assert.equal(detectarParpadeo(limpio, 6).length, 0);
  const parpadeo = serie([100, 100, 125, 100, 100, 99]);
  const r = detectarParpadeo(parpadeo, 6);
  assert.equal(r.length, 1);
  assert.equal(r[0].fotograma, 2);
  // una transición de brillo gradual (fundido) no es parpadeo
  assert.equal(detectarParpadeo(serie([100, 110, 120, 130, 140]), 6).length, 0);
});

test("[simulado] detectarSaltos usa mediana y mínimo", () => {
  const s = serie(new Array(10).fill(100), [0, 1, 1, 1, 60, 1, 1, 1, 1, 1]);
  const r = detectarSaltos(s, 6, 25);
  assert.equal(r.length, 1);
  assert.equal(r[0].fotograma, 4);
  assert.deepEqual(detectarSaltos([], 6, 25), []);
});

test("[simulado] parseIdet, similitud, errores y recuento", () => {
  const idet = "[Parsed_idet_0 @ 0x1] Multi frame detection: TFF:     2 BFF:     0 Progressive:   120 Undetermined:     3";
  assert.deepEqual(parseIdet(idet), { tff: 2, bff: 0, progresivo: 120, indeterminado: 3 });
  assert.equal(parseIdet("nada"), null);
  assert.deepEqual(parseSimilitud("[Parsed_ssim_2 @ 0x1] SSIM Y:0.98 (17.1) U:0.99 (20) V:0.99 (20) All:0.985 (18.2)"), { ssimAll: 0.985, psnrAvg: null });
  assert.deepEqual(parseSimilitud("[Parsed_psnr_2 @ 0x1] PSNR y:40.1 u:42 v:42 average:40.9 min:35 max:inf"), { ssimAll: null, psnrAvg: 40.9 });
  assert.deepEqual(parseErroresDecodificacion("\n[h264 @ 0x1] error while decoding MB 3 4\n  \n[h264 @ 0x1] concealing 100 DC errors\n"), ["[h264 @ 0x1] error while decoding MB 3 4", "[h264 @ 0x1] concealing 100 DC errors"]);
  assert.deepEqual(parseFrameCount(JSON.stringify({ streams: [{ nb_read_frames: "120", nb_frames: "N/A" }] })), { leidos: 120, declarados: null });
  assert.throws(() => parseFrameCount("{"), /JSON/);
  assert.throws(() => parseFrameCount("{}"), /pista/);
});

test("[simulado] medirVideo con ejecutor inyectado; los fallos quedan como no disponibles", async () => {
  const llamadas: string[][] = [];
  const exec: Exec = async (cmd, args) => {
    llamadas.push([cmd, ...args]);
    const vf = args.join(" ");
    if (cmd === "ffprobe") return { stdout: JSON.stringify({ streams: [{ nb_read_frames: "100", nb_frames: "100" }] }), stderr: "", code: 0 };
    if (vf.includes("blackdetect")) return { stdout: "", stderr: "[blackdetect @ 0x1] black_start:1 black_end:2 black_duration:1", code: 0 };
    if (vf.includes("freezedetect")) return { stdout: "", stderr: "", code: 1 };
    if (vf.includes("signalstats")) return { stdout: STATS, stderr: "", code: 0 };
    if (vf.includes("-map")) return { stdout: "", stderr: "[h264 @ 0x1] error while decoding", code: 1 };
    return { stdout: "", stderr: "", code: 0 };
  };
  const m = await medirVideo(exec, "/v/a.mp4");
  assert.deepEqual(m.negro, [{ desde: 1, hasta: 2 }]);
  assert.equal(m.brillo.length, 2);
  assert.equal(m.erroresDecodificacion.length, 1);
  assert.equal(m.fotogramas?.leidos, 100);
  assert.equal(m.noDisponibles.length, 1);
  assert.match(m.noDisponibles[0], /^congelado/);
  assert.ok(llamadas.every((l) => Array.isArray(l)));
});
