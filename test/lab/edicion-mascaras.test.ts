import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  rasterRect, rasterPolygon, rasterStrokes, rasterShape, grow, feather, countWhite, encodePGM, encodePNG, shapeAt, maskAt, validateKeyframes, union,
  type Keyframe,
} from "../../lib/lab/edicion/mascaras.ts";

const hasFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0;

test("rectángulo: recuento exacto", () => {
  const m = rasterRect(100, 50, { x: 0.1, y: 0.2, w: 0.5, h: 0.4 });
  assert.equal(countWhite(m), 50 * 20);
  assert.throws(() => rasterRect(100, 50, { x: 0.8, y: 0, w: 0.5, h: 0.4 }), /no válido/);
});
test("polígono: triángulo ≈ área; lazo = polígono; <3 puntos falla", () => {
  const tri = [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
  const n = countWhite(rasterPolygon(200, 200, tri));
  assert.ok(Math.abs(n - 20000) < 400, String(n));
  assert.equal(countWhite(rasterShape(200, 200, { kind: "lazo", points: tri })), n);
  assert.throws(() => rasterPolygon(10, 10, tri.slice(0, 2)));
});
test("trazos: pincel pinta, borrador borra, grosor respeta el diámetro", () => {
  const st = { mode: "pincel" as const, size: 0.2, points: [{ x: 0.5, y: 0.5 }] };
  const n = countWhite(rasterStrokes(100, 100, [st]));
  assert.ok(Math.abs(n - Math.PI * 100) < 25, String(n)); // r = 10 px
  const horiz = { mode: "pincel" as const, size: 0.1, points: [{ x: 0.1, y: 0.5 }, { x: 0.9, y: 0.5 }] };
  const a = countWhite(rasterStrokes(100, 100, [horiz]));
  assert.ok(a > 10 * 80 && a < 10 * 80 + 100, String(a));
  assert.equal(countWhite(rasterStrokes(100, 100, [horiz, { ...horiz, mode: "borrador", size: 0.5 }])), 0);
  assert.throws(() => rasterStrokes(10, 10, [{ mode: "pincel", size: 0, points: [{ x: 0, y: 0 }] }]));
});
test("dilatación, erosión y feather", () => {
  const m = rasterRect(100, 100, { x: 0.4, y: 0.4, w: 0.2, h: 0.2 }); // 20x20
  assert.equal(countWhite(grow(m, 0)), 400);
  const g = grow(m, 5);
  assert.ok(countWhite(g) > 400 + 4 * 20 * 5 && countWhite(g) < 30 * 30); // cuadrado + esquinas redondeadas
  assert.equal(g.data[50 * 100 + 35], 255);
  assert.equal(g.data[50 * 100 + 34], 0);
  const e = grow(m, -3);
  assert.equal(countWhite(e), 14 * 14);
  assert.equal(countWhite(grow(m, -10)), 0);
  const f = feather(m, 4);
  assert.ok(f.data.some((v) => v > 0 && v < 255));
  assert.equal(f.data[50 * 100 + 50], 255);
  assert.ok(countWhite(f, 1) > 400);
  assert.throws(() => feather(m, 999));
});
test("codificadores: cabecera PGM y firma/CRC PNG", () => {
  const m = rasterRect(8, 4, { x: 0, y: 0, w: 0.5, h: 1 });
  const pgm = Buffer.from(encodePGM(m));
  assert.equal(pgm.subarray(0, 11).toString("ascii"), "P5\n8 4\n255\n");
  assert.equal(pgm.length, 11 + 32);
  const png = Buffer.from(encodePNG(m));
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(png.subarray(12, 16).toString("ascii"), "IHDR");
  assert.equal(png.readUInt32BE(16), 8);
  assert.equal(png.subarray(png.length - 8, png.length - 4).toString("ascii"), "IEND");
});
test("fotogramas clave: interpola rect y polígono; incompatibles mantienen la previa", () => {
  const keys: Keyframe[] = [
    { t: 0, shape: { kind: "rect", x: 0, y: 0, w: 0.2, h: 0.2 } },
    { t: 2, shape: { kind: "rect", x: 0.6, y: 0.4, w: 0.2, h: 0.2 } },
    { t: 4, shape: { kind: "poligono", points: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }] } },
  ];
  const mid = shapeAt(keys, 1);
  assert.equal(mid.kind, "rect");
  assert.ok(mid.kind === "rect" && Math.abs(mid.x - 0.3) < 1e-9 && Math.abs(mid.y - 0.2) < 1e-9);
  assert.equal(shapeAt(keys, -1), keys[0].shape);
  assert.equal(shapeAt(keys, 9), keys[2].shape);
  assert.equal(shapeAt(keys, 3), keys[1].shape); // rect→polígono: mantiene
  const poly: Keyframe[] = [
    { t: 0, shape: { kind: "poligono", points: [{ x: 0, y: 0 }, { x: 0.2, y: 0 }, { x: 0, y: 0.2 }] } },
    { t: 1, shape: { kind: "poligono", points: [{ x: 0.5, y: 0.5 }, { x: 0.7, y: 0.5 }, { x: 0.5, y: 0.7 }] } },
  ];
  const s = shapeAt(poly, 0.5);
  assert.ok(s.kind === "poligono" && Math.abs(s.points[0].x - 0.25) < 1e-9);
  assert.ok(validateKeyframes([keys[1], keys[0]], 10).some((e) => /crecientes/.test(e)));
  assert.ok(validateKeyframes(keys, 3).some((e) => /fuera del vídeo/.test(e)));
  assert.ok(validateKeyframes([], 3).length);
  assert.equal(countWhite(maskAt(100, 100, keys, 1, { grow: 2 })) > 400, true);
});
test("unión exige misma resolución", () => {
  assert.throws(() => union(rasterRect(10, 10, { x: 0, y: 0, w: 1, h: 1 }), rasterRect(5, 5, { x: 0, y: 0, w: 1, h: 1 })));
});

// ---------- REAL: ffmpeg 6.1 en CPU (sin GPU, sin modelos) ----------
const W = 160, H = 90;
function ff(args: string[], opts: { input?: Buffer } = {}) {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], { input: opts.input, maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, r.stderr?.toString());
  return r.stdout as Buffer;
}
/** Media de luma (YAVG) de una zona del primer fotograma, vía signalstats. */
function yavg(file: string, crop: string): number {
  const r = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", file, "-frames:v", "1", "-vf", `crop=${crop},signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-`, "-f", "null", "-"], { maxBuffer: 1 << 24 });
  assert.equal(r.status, 0, r.stderr.toString());
  const m = /YAVG=([\d.]+)/.exec(r.stdout.toString());
  assert.ok(m, r.stdout.toString());
  return Number(m[1]);
}

test("REAL ffmpeg: lee la máscara PGM y PNG y el recuento de blancos coincide", { skip: !hasFfmpeg }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nx-mask-"));
  try {
    const mask = feather(grow(rasterStrokes(W, H, [{ mode: "pincel", size: 0.15, points: [{ x: 0.3, y: 0.3 }, { x: 0.6, y: 0.6 }] }]), 2), 0);
    const white = countWhite(mask);
    assert.ok(white > 500);
    for (const [name, bytes] of [["m.pgm", encodePGM(mask)], ["m.png", encodePNG(mask)]] as const) {
      const f = join(dir, name);
      writeFileSync(f, bytes);
      const raw = ff(["-i", f, "-f", "rawvideo", "-pix_fmt", "gray", "-"]);
      assert.equal(raw.length, W * H, name);
      assert.deepEqual(new Uint8Array(raw), mask.data, `${name}: los píxeles deben coincidir exactamente`);
      let n = 0; for (const v of raw) if (v === 255) n++;
      assert.equal(n, white, name);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("REAL ffmpeg: la máscara PNG se aplica con alphamerge+overlay; cambia dentro y no fuera (signalstats)", { skip: !hasFfmpeg }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nx-mask-"));
  try {
    const rect = { x: 0.5, y: 0.5, w: 0.25, h: 0.4 };
    const mask = rasterRect(W, H, rect);
    writeFileSync(join(dir, "mask.png"), encodePNG(mask));
    const src = join(dir, "src.mp4"), out = join(dir, "out.mp4");
    ff(["-f", "lavfi", "-i", `testsrc2=size=${W}x${H}:rate=10:duration=1`, "-pix_fmt", "yuv420p", src]);
    // Capa roja plana con la máscara como alfa, superpuesta al original.
    ff(["-i", src, "-f", "lavfi", "-i", `color=c=red:size=${W}x${H}:rate=10`, "-i", join(dir, "mask.png"),
      "-filter_complex", "[1:v][2:v]alphamerge[ov];[0:v][ov]overlay=shortest=1[o]", "-map", "[o]", "-frames:v", "5", "-pix_fmt", "yuv420p", "-c:v", "libx264", "-crf", "0", out]);
    const x0 = Math.round(rect.x * W), y0 = Math.round(rect.y * H), cw = Math.round(rect.w * W), ch = Math.round(rect.h * H);
    const inside = `${cw - 4}:${ch - 4}:${x0 + 2}:${y0 + 2}`;
    const outside = `${x0 - 4}:${H}:0:0`; // franja a la izquierda, sin tocar la máscara
    const dIn = Math.abs(yavg(out, inside) - yavg(src, inside));
    const dOut = Math.abs(yavg(out, outside) - yavg(src, outside));
    assert.ok(dIn > 5, `dentro debe cambiar (Δ=${dIn})`);
    assert.ok(dOut < 1, `fuera no debe cambiar (Δ=${dOut})`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
