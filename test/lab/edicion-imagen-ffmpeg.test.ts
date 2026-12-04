// REAL con ffmpeg/ffprobe en CPU. Sin modelos ni GPU: la «edición» es un filtro de color, no un modelo de difusión.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { argsLienzoOutpaint, argsPegar, argsRecortarYEscalar, cajaDeMascara, calcularRecorte, mascaraDePegado, pegarConMascara, planificarOutpaint, type Rgb } from "../../lib/lab/edicion/imagen-editar.ts";
import { agregarVersion, crearHistorial, deshacer, sha256, verificarIntegridad, type Historial } from "../../lib/lab/edicion/imagen-historial.ts";
import { encodePNG, rasterRect } from "../../lib/lab/edicion/mascaras.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const ff = (...a: string[]) => { const r = spawnSync("ffmpeg", ["-v", "error", "-nostdin", ...a], { encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); return r; };
const raw = (f: string): Rgb => {
  const p = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { encoding: "utf8" });
  const [width, height] = p.stdout.trim().split(",").map(Number);
  const r = spawnSync("ffmpeg", ["-v", "error", "-i", f, "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { maxBuffer: 1 << 28 });
  assert.equal(r.status, 0);
  return { width, height, data: new Uint8Array(r.stdout) };
};
const psnr = (a: string, b: string, filtro = ""): string => {
  const r = spawnSync("ffmpeg", ["-nostdin", "-i", a, "-i", b, "-filter_complex", `${filtro}psnr`, "-f", "null", "-"], { encoding: "utf8" });
  return /average:(\S+)/.exec(r.stderr)?.[1] ?? "";
};
const yavg = (f: string, filtro: string): number => {
  const r = spawnSync("ffmpeg", ["-nostdin", "-i", f, "-vf", `${filtro},signalstats,metadata=print:file=-`, "-f", "null", "-"], { encoding: "utf8" });
  return Number(/YAVG=([\d.]+)/.exec(r.stdout)?.[1]);
};

test("REAL: inpainting con recorte de contexto, filtro de color y pegado con feather (fuera idéntico, dentro cambia)", { skip: !hay }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nx-inpaint-"));
  try {
    const W = 320, H = 240, o = join(dir, "orig.png");
    ff("-f", "lavfi", "-i", `testsrc2=size=${W}x${H}:rate=1`, "-frames:v", "1", "-pix_fmt", "rgb24", o);
    const mask = rasterRect(W, H, { x: 0.4, y: 0.35, w: 0.25, h: 0.3 });
    const caja = cajaDeMascara(mask)!;
    const plan = calcularRecorte(W, H, caja, "sd15");
    if ("error" in plan) throw new Error(plan.error);
    const crop = join(dir, "crop.png"), editado = join(dir, "editado.png"), mp = join(dir, "mascara.png"), salida = join(dir, "salida.png");
    ff(...argsRecortarYEscalar(o, crop, plan));
    const rc = raw(crop);
    assert.equal(rc.width, plan.destino.w); assert.equal(rc.height, plan.destino.h);
    ff("-i", crop, "-vf", "hue=h=120:s=2,format=rgb24", "-frames:v", "1", editado); // «edición» simulada
    const FEATHER = 4;
    const mf = mascaraDePegado(mask, plan.recorte, FEATHER);
    writeFileSync(mp, encodePNG(mf));
    ff(...argsPegar(o, editado, mp, salida, plan));

    const ro = raw(o), rs = raw(salida);
    assert.equal(rs.width, W); assert.equal(rs.height, H);
    // 1) Fuera del recorte: bit a bit idéntico (PSNR infinito) en una tira a la izquierda y otra abajo.
    const { recorte: r } = plan;
    const izq = `[0:v]crop=${Math.max(8, r.x - 2)}:${H}:0:0[a];[1:v]crop=${Math.max(8, r.x - 2)}:${H}:0:0[b];[a][b]`;
    assert.equal(psnr(o, salida, izq), "inf");
    const abajo = `[0:v]crop=${W}:${H - (r.y + r.h) - 1}:0:${r.y + r.h + 1}[a];[1:v]crop=${W}:${H - (r.y + r.h) - 1}:0:${r.y + r.h + 1}[b];[a][b]`;
    assert.equal(psnr(o, salida, abajo), "inf");
    // 2) Píxel a píxel: donde la máscara suavizada vale 0 la imagen no cambia; en el núcleo sí.
    let fueraCambiados = 0, nucleo = 0, nucleoCambiados = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dentroRecorte = x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h;
      const a = dentroRecorte ? mf.data[(y - r.y) * r.w + (x - r.x)] : 0;
      const i = (y * W + x) * 3;
      const cambia = ro.data[i] !== rs.data[i] || ro.data[i + 1] !== rs.data[i + 1] || ro.data[i + 2] !== rs.data[i + 2];
      if (a === 0 && cambia) fueraCambiados++;
      if (a === 255) { nucleo++; if (cambia) nucleoCambiados++; }
    }
    assert.equal(fueraCambiados, 0);
    assert.ok(nucleo > 1000);
    assert.ok(nucleoCambiados / nucleo > 0.9, `núcleo cambiado ${nucleoCambiados}/${nucleo}`);
    // 3) Dentro: el filtro de color cambia el contenido (PSNR finito y bajo; el croma medio cambia).
    const nuc = `[0:v]crop=${caja.w - 12}:${caja.h - 12}:${caja.x + 6}:${caja.y + 6}[a];[1:v]crop=${caja.w - 12}:${caja.h - 12}:${caja.x + 6}:${caja.y + 6}[b];[a][b]`;
    const pn = Number(psnr(o, salida, nuc));
    assert.ok(Number.isFinite(pn) && pn < 30, `PSNR del núcleo ${pn}`);
    const cx = `crop=${caja.w - 12}:${caja.h - 12}:${caja.x + 6}:${caja.y + 6}`;
    assert.notEqual(yavg(o, cx).toFixed(1), yavg(salida, cx).toFixed(1));
    // 4) El pegado puro (TS) coincide con ffmpeg (tolerancia por redondeo del mezclador).
    const back = join(dir, "back.png");
    ff("-i", editado, "-vf", `scale=${r.w}:${r.h}:flags=lanczos,format=rgb24`, "-frames:v", "1", back);
    const puro = pegarConMascara(ro, raw(back), mf, r);
    let maxDif = 0; for (let i = 0; i < puro.data.length; i++) maxDif = Math.max(maxDif, Math.abs(puro.data[i] - rs.data[i]));
    assert.ok(maxDif <= 2, `diferencia pegado puro vs ffmpeg: ${maxDif}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("REAL: outpainting (lienzo ampliado, original intacto) e historial no destructivo con hashes de archivos reales", { skip: !hay }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nx-outpaint-"));
  try {
    const W = 200, H = 150, o = join(dir, "orig.png"), amp = join(dir, "v001.png"), cuad = join(dir, "v002.png");
    ff("-f", "lavfi", "-i", `testsrc2=size=${W}x${H}:rate=1`, "-frames:v", "1", "-pix_fmt", "rgb24", o);
    const hOrig = sha256(readFileSync(o));
    const p = planificarOutpaint(W, H, { izquierda: 30, arriba: 0, derecha: 40, abajo: 20 }, "sd15", 8);
    if ("error" in p) throw new Error(p.error);
    ff(...argsLienzoOutpaint(o, amp, p, "gray"));
    const dim = spawnSync("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", amp], { encoding: "utf8" }).stdout.trim();
    assert.equal(dim, `${p.lienzo.w},${p.lienzo.h}`);
    assert.equal(p.lienzo.w % 8, 0);
    // El original queda idéntico dentro del lienzo nuevo.
    const sub = `[0:v]crop=${W}:${H}:${p.origen.x}:${p.origen.y}[b];[b][1:v]`;
    assert.equal(psnr(amp, o, sub), "inf");
    // La máscara marca el borde nuevo y deja el centro protegido.
    const m = p.mascara;
    assert.equal(m.data[(p.origen.y + 70) * m.width + 5], 255);
    assert.equal(m.data[(p.origen.y + 70) * m.width + p.origen.x + 100], 0);
    // «Edición» posterior (filtro) como nueva versión.
    ff("-i", amp, "-vf", "eq=brightness=0.1,format=rgb24", "-frames:v", "1", cuad);
    const hAmp = sha256(readFileSync(amp)), hCuad = sha256(readFileSync(cuad));
    assert.notEqual(hAmp, hCuad);
    let h: Historial = crearHistorial("img", hOrig, "orig.png", "2026-12-03T00:00:00Z");
    for (const [op, hash] of [["outpaint", hAmp], ["filtro", hCuad]] as const) {
      const r = agregarVersion(h, { hash, operacion: op, parametros: { op }, creada: "2026-12-03T00:00:01Z" });
      if ("error" in r) throw new Error(r.error);
      h = r;
    }
    const archivos = new Map<string, string>([["orig.png", sha256(readFileSync(o))], [h.versiones[1].archivo, hAmp], [h.versiones[2].archivo, hCuad]]);
    assert.deepEqual(verificarIntegridad(h, (a) => archivos.get(a)), []);
    assert.equal(sha256(readFileSync(o)), hOrig); // el original nunca se sobrescribió
    const d = deshacer(h) as Historial;
    assert.equal(d.actualId, h.versiones[1].id);
    assert.equal(d.versiones.length, 3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
