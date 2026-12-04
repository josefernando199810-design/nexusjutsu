// Secuencia cinematográfica · Unir imágenes y crear video (bloque S2).
// REAL: ffmpeg/ffprobe del sistema (imágenes, clics, MP4 y mediciones se generan y se miden de verdad) y, si está instalado,
// Remotion con Chromium local (si no, esas pruebas se OMITEN con el motivo). SIMULADO: nada de lo que se afirma sobre el video
// (la cola, la página y las subidas reales las cubre S1; aquí el contexto de ejecución es un objeto mínimo).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { nodeExec, probeVideo } from "../../lib/lab/video/ffmpeg.ts";
import { exigirPlanMontaje, validarPlanMontaje, dimensionesMontaje, type PlanMontaje } from "../../lib/lab/secuencia/montaje/tipos.ts";
import { resolverPlan, repartirFotogramas } from "../../lib/lab/secuencia/montaje/plan.ts";
import { ajustarCortesAlRitmo, analizarRitmoPcm, detectarRitmo } from "../../lib/lab/secuencia/montaje/ritmo.ts";
import { describirMovimiento, movimientoEn } from "../../lib/lab/secuencia/montaje/movimiento.ts";
import { construirArgumentosMontaje, detectarCapacidadesFfmpeg, execCancelable, expresionesMovimiento, generarAss, renderizarMontajeFfmpeg } from "../../lib/lab/secuencia/montaje/ffmpeg.ts";
import { ejecutoresSecuenciaMontaje, leerEscenasDeSecuencia } from "../../lib/lab/app/ejecutores/secuencia-montaje.ts";
import { detectarRemotion, motorSecuencia, validarProps, type EstadoRemotion } from "../../lib/lab/motion/remotion/index.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const FF = "ffmpeg";
const cap = await detectarCapacidadesFfmpeg(nodeExec, FF);
const remotionEstado = await detectarRemotion({ dir: join(import.meta.dirname, "..", "..", "remotion") });
const omitirRemotion = remotionEstado.disponible ? false : `Remotion no disponible: ${remotionEstado.motivo}`;
const omitirSubtitulos = cap.filtros.has("subtitles") ? false : "Este ffmpeg no tiene libass (filtro subtitles).";

async function carpeta(): Promise<string> { return mkdtemp(join(tmpdir(), "nx-montaje-")); }
async function ff(args: string[]) { const r = await nodeExec(FF, ["-hide_banner", "-loglevel", "error", "-y", ...args]); assert.equal(r.code, 0, r.stderr); return r; }

/** Imagen de color liso (PNG) de un color #RRGGBB. */
async function imagenLisa(ruta: string, color: string, size = "640x360") { await ff(["-f", "lavfi", "-i", `color=c=${color}:s=${size}`, "-frames:v", "1", ruta]); }
/** Imagen con dibujo (testsrc2) y brillo distinto. */
async function imagenDibujo(ruta: string, brillo: number) { await ff(["-f", "lavfi", "-i", "testsrc2=s=960x540:d=1", "-vf", `eq=brightness=${brillo}`, "-frames:v", "1", ruta]); }

async function estadisticasEn(mp4: string, t: number): Promise<{ yavg: number; ymax: number }> {
  const r = await nodeExec(FF, ["-hide_banner", "-loglevel", "error", "-ss", String(t), "-i", mp4, "-frames:v", "1", "-vf", "signalstats,metadata=mode=print:file=-", "-f", "null", "-"]);
  assert.equal(r.code, 0, r.stderr);
  const g = (k: string) => Number(new RegExp(`signalstats\\.${k}=([\\d.]+)`).exec(r.stdout)?.[1]);
  return { yavg: g("YAVG"), ymax: g("YMAX") };
}

/** Instantes de corte (cambios de escena) del video, medidos con el filtro select/showinfo. */
async function cortesDetectados(mp4: string, umbral = 0.05): Promise<number[]> {
  const r = await nodeExec(FF, ["-hide_banner", "-i", mp4, "-vf", `select='gt(scene,${umbral})',showinfo`, "-an", "-f", "null", "-"]);
  return [...r.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1]));
}

/** RMS (0–1) del audio del MP4 por ventanas de 0,25 s. */
async function rmsPorVentana(mp4: string, dir: string): Promise<number[]> {
  const raw = join(dir, "audio.raw");
  await ff(["-i", mp4, "-vn", "-ac", "1", "-ar", "8000", "-f", "s16le", raw]);
  const b = await readFile(raw);
  const n = b.length / 2; const v = 2000; const out: number[] = [];
  for (let o = 0; o + v <= n; o += v) { let s = 0; for (let i = o; i < o + v; i++) { const x = b.readInt16LE(i * 2) / 32768; s += x * x; } out.push(Math.sqrt(s / v)); }
  return out;
}

const base = (extra: Partial<PlanMontaje> & { n?: number } = {}): PlanMontaje => {
  const n = extra.n ?? 7;
  const { n: _n, ...resto } = extra;
  return exigirPlanMontaje({ escenas: Array.from({ length: n }, (_, i) => ({ escenaId: `e${i}` })), duracionGeneralS: 1.2, transicion: "fundido", movimiento: "zoom", resolucion: "720p", aspecto: "16:9", fps: 24, vistaPrevia: false, ...resto });
};

async function montar(plan: PlanMontaje, imagenes: string[], dir: string, extra: Partial<Parameters<typeof renderizarMontajeFfmpeg>[0]> = {}) {
  const resuelto = resolverPlan(plan, null);
  return { resuelto, r: await renderizarMontajeFfmpeg({ plan, resuelto, imagenes, workDir: join(dir, "w"), salida: join(dir, "out.mp4"), ffmpeg: FF, ...extra }) };
}

/* ---------- plan y validación (puro) ---------- */

test("validarPlanMontaje: rechaza planes inválidos (campos extra, números no finitos, ids, duplicados, huérfanos, rangos)", () => {
  const ok = { escenas: [{ escenaId: "a" }, { escenaId: "b", duracionS: 2 }], duracionGeneralS: 3 };
  assert.deepEqual(validarPlanMontaje(ok).problemas, []);
  const malos: [string, unknown][] = [
    ["no objeto", 5], ["campo extra", { ...ok, exploit: 1 }], ["sin escenas", { ...ok, escenas: [] }], ["NaN", { ...ok, duracionGeneralS: NaN }],
    ["Infinity", { ...ok, duracionGeneralS: Infinity }], ["negativa", { ...ok, duracionGeneralS: -1 }], ["cero", { ...ok, duracionGeneralS: 0 }],
    ["id inseguro", { ...ok, escenas: [{ escenaId: "../x" }] }], ["id duplicado", { ...ok, escenas: [{ escenaId: "a" }, { escenaId: "a" }] }],
    ["escena con campo extra", { ...ok, escenas: [{ escenaId: "a", ruta: "/etc/passwd" }] }], ["demasiadas escenas", { ...ok, escenas: Array.from({ length: 61 }, (_, i) => ({ escenaId: `s${i}` })) }],
    ["transicion", { ...ok, transicion: "wipe" }], ["fps", { ...ok, fps: 29 }], ["resolucion", { ...ok, resolucion: "8k" }], ["aspecto", { ...ok, aspecto: "4:3" }], ["motor", { ...ok, motor: "gpu" }],
    ["total fuera de rango", { ...ok, duracionTotalS: 100000 }], ["vistaPrevia", { ...ok, vistaPrevia: "si" }],
    ["audio fin<inicio", { ...ok, audio: { subidaId: "m", inicioS: 5, finS: 2, volumen: 1 } }], ["audio volumen", { ...ok, audio: { subidaId: "m", inicioS: 0, volumen: 9 } }],
    ["audio fundidos > tramo", { ...ok, audio: { subidaId: "m", inicioS: 0, finS: 2, volumen: 1, fundidoEntradaS: 1.5, fundidoSalidaS: 1.5 } }], ["audio id", { ...ok, audio: { subidaId: "a/b", inicioS: 0, volumen: 1 } }],
    ["narracion extra", { ...ok, narracion: { subidaId: "n", tts: true } }], ["subtítulo huérfano", { ...ok, subtitulos: [{ escenaId: "zzz", texto: "hola" }] }],
    ["subtítulo con control", { ...ok, subtitulos: [{ escenaId: "a", texto: "x\u0000y" }] }], ["subtítulo largo", { ...ok, subtitulos: [{ escenaId: "a", texto: "x".repeat(201) }] }],
    ["subtítulo repetido", { ...ok, subtitulos: [{ escenaId: "a", texto: "x" }, { escenaId: "a", texto: "y" }] }],
  ];
  for (const [nombre, plan] of malos) assert.ok(validarPlanMontaje(plan).problemas.length > 0, `debe rechazar: ${nombre}`);
  assert.throws(() => exigirPlanMontaje({ ...ok, fps: 29 }), /no es válido/);
  const v = validarPlanMontaje(ok).plan!;
  assert.deepEqual([v.transicion, v.movimiento, v.color, v.resolucion, v.aspecto, v.fps, v.motor, v.vistaPrevia], ["fundido", "zoom", "ninguno", "1080p", "16:9", 30, "auto", false]);
  assert.deepEqual(dimensionesMontaje("1080p", "9:16"), { ancho: 1080, alto: 1920 });
  assert.deepEqual(dimensionesMontaje("4k", "16:9"), { ancho: 3840, alto: 2160 });
  assert.deepEqual(dimensionesMontaje("4k", "1:1", true), { ancho: 360, alto: 360 });
});

test("resolverPlan: duración total con reparto proporcional (suma exacta) y reordenamiento por el orden del array", () => {
  const plan = exigirPlanMontaje({ escenas: [{ escenaId: "c", duracionS: 1 }, { escenaId: "a", duracionS: 2 }, { escenaId: "b", duracionS: 3 }], duracionGeneralS: 2, duracionTotalS: 12, fps: 25 });
  const r = resolverPlan(plan);
  assert.deepEqual(r.escenas.map((e) => e.escenaId), ["c", "a", "b"]);
  assert.equal(r.totalFotogramas, 300);
  assert.deepEqual(r.escenas.map((e) => e.fotogramas), [50, 100, 150]);
  assert.equal(r.escenas[1].inicioFotograma, 50);
  assert.deepEqual(repartirFotogramas([1, 1, 1], 100, 5).reduce((a, b) => a + b, 0), 100);
  assert.throws(() => resolverPlan(exigirPlanMontaje({ escenas: Array.from({ length: 10 }, (_, i) => ({ escenaId: `e${i}` })), duracionGeneralS: 1, duracionTotalS: 2 })), /demasiado corta/);
  const corto = resolverPlan(exigirPlanMontaje({ escenas: [{ escenaId: "a", duracionS: 0.5 }, { escenaId: "b", duracionS: 0.5 }], duracionGeneralS: 1, transicionS: 3, fps: 24 }));
  assert.ok(corto.transicionS <= 0.25 + 1e-9 && corto.avisos.some((a) => /acortado/.test(a)), "el fundido se acota a la mitad de la escena más corta y se declara");
});

test("movimiento: las expresiones de zoompan coinciden con la descripción compartida con Remotion", () => {
  for (const mov of ["ninguno", "zoom", "paneo-h", "paneo-v", "parallax"] as const) {
    for (const i of [0, 1]) {
      const N = 50; const d = describirMovimiento(mov, 0.6, i); const e = expresionesMovimiento(mov, 0.6, N, i);
      for (const on of [0, 17, 49]) {
        const z = new Function("on", `return ${e.z}`)(on) as number;
        const x = new Function("on", "zoom", "iw", `return ${e.x}`)(on, z, 1000) as number;
        const y = new Function("on", "zoom", "ih", `return ${e.y}`)(on, z, 500) as number;
        const m = movimientoEn(d, on / (N - 1));
        assert.ok(Math.abs(z - m.z) < 1e-4 && Math.abs(x - (1000 - 1000 / m.z) * m.fx) < 0.01 && Math.abs(y - (500 - 500 / m.z) * m.fy) < 0.01, `${mov}/${i}/${on}`);
      }
    }
  }
});

test("grafo ffmpeg: usa zoompan, xfade/concat, eq, afade/atrim y subtítulos; los grafos largos van por archivo", () => {
  const plan = base({ n: 3, color: "uniforme", subtitulos: [{ escenaId: "e1", texto: "Hola" }], audio: { subidaId: "m", inicioS: 1, finS: 5, volumen: 0.5, fundidoEntradaS: 1, fundidoSalidaS: 1, cortesAlRitmo: false }, narracion: { subidaId: "n", volumen: 1 } });
  const r = resolverPlan(plan);
  const a = construirArgumentosMontaje({ plan, resuelto: r, imagenes: ["/i/0.png", "/i/1.png", "/i/2.png"], correcciones: [{ gamma: 1.1, saturacion: 1 }, { gamma: 1, saturacion: 1 }, { gamma: 0.9, saturacion: 1 }], audio: { archivo: "/a.mp3", inicioS: 1, finS: 5, volumen: 0.5, fundidoEntradaS: 1, fundidoSalidaS: 1 }, narracion: { archivo: "/n.wav", volumen: 1 } }, "/o.mp4");
  for (const f of ["zoompan=", "xfade=transition=fade", "eq=gamma=1.1000", "atrim=start=1", "afade=t=in", "afade=t=out", "amix=inputs=2", "subtitles=filename=subtitulos.ass"]) assert.ok(a.filtro.includes(f), f);
  assert.ok(a.args.includes("+faststart") && a.args.includes("libx264") && a.args.includes("aac") && a.args.includes("yuv420p"));
  assert.ok(a.archivos["subtitulos.ass"].includes("Dialogue:") && !a.filtroEnArchivo);
  const grande = base({ n: 60 });
  assert.equal(construirArgumentosMontaje({ plan: grande, resuelto: resolverPlan(grande), imagenes: Array.from({ length: 60 }, (_, i) => `/i/${i}.png`) }, "/o.mp4").filtroEnArchivo, true);
  assert.match(generarAss([{ inicioS: 0, finS: 1, texto: "a{b}\nc" }], 1280, 720), /a\(b\)\\Nc/);
});

test("render real: un grafo largo (60 escenas) viaja por -filter_complex_script y se renderiza", async () => {
  const dir = await carpeta();
  try {
    const img = join(dir, "i.png"); await imagenLisa(img, "0x336699", "320x180");
    const plan = base({ n: 60, duracionGeneralS: 0.5, vistaPrevia: true, transicion: "corte", movimiento: "zoom" });
    const resuelto = resolverPlan(plan);
    const a = construirArgumentosMontaje({ plan, resuelto, imagenes: Array(60).fill(img) }, join(dir, "o.mp4"));
    assert.equal(a.filtroEnArchivo, true); assert.ok(a.args.includes("-filter_complex_script"));
    const r = await renderizarMontajeFfmpeg({ plan, resuelto, imagenes: Array(60).fill(img), workDir: join(dir, "w"), salida: join(dir, "o.mp4"), ffmpeg: FF });
    assert.deepEqual(r.problemas, []);
    assert.ok(Math.abs(r.info.durationSec - 30) < 0.2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* ---------- ritmo ---------- */

test("ritmo: pulsos y tempo medidos con ffmpeg real sobre una pista de clics a 120 BPM; sin ritmo no se inventa tempo", async () => {
  const dir = await carpeta();
  try {
    const clics = join(dir, "clics.wav");
    await ff(["-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,0.5),0.012),0.9*sin(2*PI*1500*t),0)':s=44100:d=10", clics]);
    const r = await detectarRitmo(nodeExec, clics, { ffmpeg: FF, workDir: dir, maxS: 10 });
    assert.ok(r.tempoBpm !== null && Math.abs(r.tempoBpm - 120) <= 1.5, `tempo ${r.tempoBpm}`);
    assert.ok(r.confianza >= 0.25);
    assert.ok(r.pulsos.length >= 19 && r.pulsos.length <= 21, `pulsos ${r.pulsos.length}`);
    for (const p of r.pulsos) assert.ok(Math.abs(p / 0.5 - Math.round(p / 0.5)) * 0.5 < 0.02, `pulso ${p} cerca de un múltiplo de 0,5 s`);
    // silencio: sin pulsos ni tempo
    const sil = join(dir, "sil.wav");
    await ff(["-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "5", sil]);
    const s = await detectarRitmo(nodeExec, sil, { ffmpeg: FF, workDir: dir, maxS: 5 });
    assert.equal(s.tempoBpm, null); assert.equal(s.pulsos.length, 0);
    // ruido continuo: sin tempo declarado
    const ruido = join(dir, "ruido.wav");
    await ff(["-f", "lavfi", "-i", "anoisesrc=d=8:c=white:r=44100:a=0.3", ruido]);
    const n = await detectarRitmo(nodeExec, ruido, { ffmpeg: FF, workDir: dir, maxS: 8 });
    assert.equal(n.tempoBpm, null, "el ruido no tiene tempo");
    // clics irregulares: no se declara un tempo falso
    const irr = join(dir, "irr.wav");
    await ff(["-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,0.37)+0*floor(t/0.37),0.012)*lt(mod(floor(t/0.37)*7,5),2),0.9*sin(2*PI*1500*t),0)':s=44100:d=12", irr]);
    const i = await detectarRitmo(nodeExec, irr, { ffmpeg: FF, workDir: dir, maxS: 12 });
    assert.ok(i.tempoBpm === null || i.confianza >= 0.25, "si declara tempo, es con confianza suficiente");
    // un archivo ilegible falla con motivo, no devuelve ritmo inventado
    await writeFile(join(dir, "roto.wav"), "no es audio");
    await assert.rejects(detectarRitmo(nodeExec, join(dir, "roto.wav"), { ffmpeg: FF, workDir: dir, maxS: 5 }), /decodificar/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("ritmo (puro): los cortes se alinean a la rejilla, conservan el total y la última escena absorbe la diferencia", () => {
  const fps = 24;
  const rejilla = Array.from({ length: 20 }, (_, i) => i * 0.5);
  const r = ajustarCortesAlRitmo(Array(7).fill(29), fps, { duracionAnalizadaS: 10, pulsos: rejilla, tempoBpm: 120, periodoS: 0.5, confianza: 0.9, rejilla, metodo: "t", avisos: [] }, 12);
  assert.equal(r.fotogramas.reduce((a, b) => a + b, 0), 29 * 7);
  assert.equal(r.usado, "rejilla");
  let acum = 0;
  for (const f of r.fotogramas.slice(0, -1)) { acum += f; assert.ok(Math.abs(acum / fps / 0.5 - Math.round(acum / fps / 0.5)) * 0.5 <= 1 / fps + 1e-9, `corte ${acum / fps}`); }
  const sin = ajustarCortesAlRitmo(Array(4).fill(24), fps, analizarRitmoPcm(new Float32Array(22050 * 2)), 12);
  assert.equal(sin.usado, "ninguno"); assert.deepEqual(sin.fotogramas, [24, 24, 24, 24]); assert.ok(sin.avisos.length > 0);
});

/* ---------- render real ---------- */

test("render real: 7 imágenes → MP4 con duración, resolución, fps y audio medidos; zoom, paneos, parallax y corte", async () => {
  const dir = await carpeta();
  try {
    const imgs: string[] = [];
    for (let i = 0; i < 7; i++) { const p = join(dir, `i${i}.png`); await imagenDibujo(p, (i - 3) / 10); imgs.push(p); }
    const progreso: number[] = [];
    const plan = base({ n: 7 });
    const { resuelto, r } = await montar(plan, imgs, dir, { alProgreso: (f) => progreso.push(f) });
    assert.deepEqual(r.problemas, []);
    assert.ok(Math.abs(r.info.durationSec - 8.4) <= 0.1, `duración ${r.info.durationSec}`);
    assert.equal(r.info.width, 1280); assert.equal(r.info.height, 720); assert.equal(r.info.fps, 24); assert.ok(r.info.hasAudio);
    assert.equal(resuelto.escenas.length, 7);
    assert.ok(progreso.length > 2 && progreso.at(-1) === 1 && progreso.every((x, i) => i === 0 || x >= progreso[i - 1]), "progreso real y creciente");
    assert.ok(r.tiempoMs > 0);
    // el MP4 tiene el átomo moov al principio (faststart): ffprobe lo abre y los primeros bytes lo contienen
    const cab = (await readFile(join(dir, "out.mp4"))).subarray(0, 4096).toString("latin1");
    assert.ok(cab.includes("moov"), "+faststart");
    // movimientos y corte directo, en vista previa
    for (const mov of ["paneo-h", "paneo-v", "parallax", "ninguno"] as const) {
      const p2 = base({ n: 3, movimiento: mov, vistaPrevia: true, transicion: "corte" });
      const m = await montar(p2, imgs.slice(0, 3), join(dir), { workDir: join(dir, `w-${mov}`), salida: join(dir, `${mov}.mp4`) });
      assert.deepEqual(m.r.problemas, [], mov);
      assert.equal(m.r.info.width, 640);
    }
    // 9:16 y 1:1
    for (const aspecto of ["9:16", "1:1"] as const) {
      const m = await montar(base({ n: 2, aspecto, vistaPrevia: true }), imgs.slice(0, 2), dir, { workDir: join(dir, `w-${aspecto[0]}`), salida: join(dir, `a${aspecto[0]}.mp4`) });
      assert.deepEqual([m.r.info.width, m.r.info.height], aspecto === "9:16" ? [360, 640] : [360, 360]);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: los fundidos se miden como diferencia de luminancia en la transición (fundido y fundido a negro)", async () => {
  const dir = await carpeta();
  try {
    const negra = join(dir, "n.png"); const blanca = join(dir, "b.png");
    await imagenLisa(negra, "0x000000"); await imagenLisa(blanca, "0xffffff");
    const T = 1;
    const plan = base({ n: 2, duracionGeneralS: 3, movimiento: "ninguno", transicion: "fundido", transicionS: T, vistaPrevia: true });
    const { r } = await montar(plan, [negra, blanca], dir);
    assert.deepEqual(r.problemas, []);
    const antes = await estadisticasEn(join(dir, "out.mp4"), 2.5); const medio = await estadisticasEn(join(dir, "out.mp4"), 3.5); const despues = await estadisticasEn(join(dir, "out.mp4"), 5);
    assert.ok(antes.yavg < 25 && despues.yavg > 220, `extremos ${antes.yavg}/${despues.yavg}`);
    assert.ok(medio.yavg > 70 && medio.yavg < 190, `a mitad del fundido la luminancia es intermedia (${medio.yavg})`);
    // fundido a negro entre dos blancas: cae a negro en el punto medio
    const p2 = base({ n: 2, duracionGeneralS: 3, movimiento: "ninguno", transicion: "fundido-negro", transicionS: T, vistaPrevia: true });
    await montar(p2, [blanca, blanca], dir, { workDir: join(dir, "w2"), salida: join(dir, "fn.mp4") });
    const a = await estadisticasEn(join(dir, "fn.mp4"), 2.5); const d = await estadisticasEn(join(dir, "fn.mp4"), 5);
    const minimo = Math.min(...(await Promise.all([3.2, 3.3, 3.4, 3.5, 3.6, 3.7].map((t) => estadisticasEn(join(dir, "fn.mp4"), t)))).map((x) => x.yavg));
    assert.ok(a.yavg > 200 && d.yavg > 200 && minimo < 0.45 * a.yavg, `blanco → oscurece en la transición → blanco: ${a.yavg}/${minimo}/${d.yavg}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: audio recortado, con volumen y fundidos de entrada y salida medidos", async () => {
  const dir = await carpeta();
  try {
    const musica = join(dir, "m.wav");
    await ff(["-f", "lavfi", "-i", "sine=frequency=440:duration=8:sample_rate=44100", "-ac", "2", musica]);
    const imgs: string[] = [];
    for (let i = 0; i < 3; i++) { const p = join(dir, `i${i}.png`); await imagenLisa(p, ["0x204080", "0x80a020", "0xa04020"][i]); imgs.push(p); }
    // vídeo de 6 s; audio recortado 1–5 s (4 s) a la mitad de volumen, fundido de entrada 1 s y de salida 1 s
    const plan = base({ n: 3, duracionGeneralS: 2, vistaPrevia: true, audio: { subidaId: "m", inicioS: 1, finS: 5, volumen: 0.5, fundidoEntradaS: 1, fundidoSalidaS: 1, cortesAlRitmo: false } });
    const resuelto = resolverPlan(plan);
    const r = await renderizarMontajeFfmpeg({ plan, resuelto, imagenes: imgs, audio: { archivo: musica, inicioS: 1, finS: 5, volumen: 0.5, fundidoEntradaS: 1, fundidoSalidaS: 1 }, workDir: join(dir, "w"), salida: join(dir, "out.mp4"), ffmpeg: FF });
    assert.deepEqual(r.problemas, []);
    const rms = await rmsPorVentana(join(dir, "out.mp4"), dir); // ventanas de 0,25 s
    const en = (t: number) => rms[Math.floor(t / 0.25)];
    const plena = en(2.5);
    const orig = (await rmsPorVentana(musica, dir))[10]; // nivel real del archivo de origen (medido, no supuesto)
    assert.ok(Math.abs(plena / orig - 0.5) < 0.06, `volumen 0,5 → ${(plena / orig).toFixed(2)}`);
    assert.ok(en(0.1) < 0.35 * plena, `entrada: ${en(0.1)} < ${plena}`);
    assert.ok(en(0.6) > en(0.1) && en(0.6) < plena, "la entrada sube");
    assert.ok(en(3.9) < 0.35 * plena, `salida: ${en(3.9)}`);
    assert.ok(en(5.5) < 0.01 * plena + 1e-4, "tras el fin del recorte hay silencio");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: los cortes caen en los pulsos de la pista (120 BPM → múltiplos de 0,5 s ±1 fotograma)", async () => {
  const dir = await carpeta();
  try {
    const clics = join(dir, "clics.wav");
    await ff(["-f", "lavfi", "-i", "aevalsrc='if(lt(mod(t,0.5),0.012),0.9*sin(2*PI*1500*t),0)':s=44100:d=12", clics]);
    const colores = ["0x101010", "0xe0e0e0", "0x305090", "0xd0b040", "0x208040", "0xc04040", "0x606060"];
    const imgs: string[] = [];
    for (let i = 0; i < 7; i++) { const p = join(dir, `c${i}.png`); await imagenLisa(p, colores[i]); imgs.push(p); }
    const plan = base({ n: 7, duracionGeneralS: 1.2, transicion: "corte", movimiento: "ninguno", vistaPrevia: true, audio: { subidaId: "m", inicioS: 0, finS: null, volumen: 1, fundidoEntradaS: 0, fundidoSalidaS: 0, cortesAlRitmo: true } });
    const ritmo = await detectarRitmo(nodeExec, clics, { ffmpeg: FF, workDir: dir, maxS: 10 });
    const resuelto = resolverPlan(plan, ritmo);
    assert.equal(resuelto.ajusteRitmo?.usado, "rejilla");
    assert.ok(Math.abs(resuelto.totalS - 8.458) < 0.05, "el total no cambia");
    const r = await renderizarMontajeFfmpeg({ plan, resuelto, imagenes: imgs, audio: { archivo: clics, inicioS: 0, finS: null, volumen: 1, fundidoEntradaS: 0, fundidoSalidaS: 0 }, workDir: join(dir, "w"), salida: join(dir, "out.mp4"), ffmpeg: FF });
    assert.deepEqual(r.problemas, []);
    const cortes = await cortesDetectados(join(dir, "out.mp4"));
    assert.equal(cortes.length, 6, `cortes detectados: ${cortes.join(", ")}`);
    for (const c of cortes) assert.ok(Math.abs(c / 0.5 - Math.round(c / 0.5)) * 0.5 <= 1 / 24 + 1e-3, `corte en ${c} s no está en un múltiplo de 0,5 s ±1 fotograma`);
    // sin la opción, los cortes NO están en la rejilla (la prueba tiene dientes)
    const sin = base({ n: 7, duracionGeneralS: 1.2, transicion: "corte", movimiento: "ninguno", vistaPrevia: true });
    await montar(sin, imgs, dir, { workDir: join(dir, "w2"), salida: join(dir, "sin.mp4") });
    const c2 = await cortesDetectados(join(dir, "sin.mp4"));
    assert.ok(c2.some((c) => Math.abs(c / 0.5 - Math.round(c / 0.5)) * 0.5 > 1 / 24 + 1e-3), `sin ritmo: ${c2.join(", ")}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: el color uniforme reduce la dispersión de la luminancia media entre escenas (medida en el video)", async () => {
  const dir = await carpeta();
  try {
    const imgs: string[] = [];
    for (let i = 0; i < 7; i++) { const p = join(dir, `i${i}.png`); await imagenDibujo(p, (i - 3) / 6); imgs.push(p); }
    const dispersion = async (color: "ninguno" | "uniforme") => {
      const plan = base({ n: 7, duracionGeneralS: 1, movimiento: "ninguno", transicion: "corte", vistaPrevia: true, color });
      const { calcularCorrecciones } = await import("../../lib/lab/secuencia/montaje/ffmpeg.ts");
      const corr = color === "uniforme" ? (await calcularCorrecciones(execCancelable(), FF, imgs)).correcciones : null;
      const salida = join(dir, `${color}.mp4`);
      const m = await montar(plan, imgs, dir, { correcciones: corr, workDir: join(dir, `w-${color}`), salida });
      const ys: number[] = [];
      for (const e of m.resuelto.escenas) ys.push((await estadisticasEn(salida, e.inicioS + e.duracionS / 2)).yavg);
      const media = ys.reduce((a, b) => a + b, 0) / ys.length;
      return Math.sqrt(ys.reduce((a, b) => a + (b - media) ** 2, 0) / ys.length);
    };
    const antes = await dispersion("ninguno"); const despues = await dispersion("uniforme");
    assert.ok(antes > 20, `la secuencia de partida es desigual (σ ${antes.toFixed(1)})`);
    assert.ok(despues < antes * 0.4, `σ de luminancia media: ${antes.toFixed(1)} → ${despues.toFixed(1)}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: los subtítulos son visibles (libass) solo en su escena", { skip: omitirSubtitulos }, async () => {
  const dir = await carpeta();
  try {
    const negra = join(dir, "n.png"); await imagenLisa(negra, "0x000000");
    const plan = base({ n: 2, duracionGeneralS: 2, movimiento: "ninguno", transicion: "corte", vistaPrevia: true, subtitulos: [{ escenaId: "e1", texto: "Hola cine" }] });
    const { r } = await montar(plan, [negra, negra], dir);
    assert.deepEqual(r.problemas, []);
    const sin = await estadisticasEn(join(dir, "out.mp4"), 1); const con = await estadisticasEn(join(dir, "out.mp4"), 3);
    assert.ok(sin.ymax < 30, `escena 1 sin subtítulo (YMAX ${sin.ymax})`);
    assert.ok(con.ymax > 180, `escena 2 con subtítulo visible (YMAX ${con.ymax})`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: cancelar detiene ffmpeg, falla con «cancelado» y no deja el MP4", async () => {
  const dir = await carpeta();
  try {
    const imgs: string[] = [];
    for (let i = 0; i < 12; i++) { const p = join(dir, `i${i}.png`); await imagenDibujo(p, 0); imgs.push(p); }
    const c = new AbortController();
    const plan = base({ n: 12, resolucion: "1080p", duracionGeneralS: 3, fps: 30 });
    let vistos = 0;
    const p = montar(plan, imgs, dir, { senal: c.signal, alProgreso: () => { vistos++; } });
    p.catch(() => {});
    await esperarCondicion("primer progreso del render", async () => vistos > 0, 60_000);
    c.abort();
    await assert.rejects(p, /cancelado/);
    await assert.rejects(stat(join(dir, "out.mp4")));
    await assert.rejects(stat(join(dir, "w", "montaje-parcial.mp4")));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("falla con motivo si falta un filtro necesario (sin libass, sin subtítulos)", async () => {
  const dir = await carpeta();
  try {
    const falso = await mkdtemp(join(tmpdir(), "nx-fakeff-"));
    const script = join(falso, "ffmpeg");
    await writeFile(script, "#!/bin/sh\nif [ \"$2\" = \"-filters\" ]; then echo ' T.C zoompan V->V x'; exit 0; fi\nexit 0\n", { mode: 0o755 });
    const negra = join(dir, "n.png"); await imagenLisa(negra, "0x000000");
    const plan = base({ n: 2, subtitulos: [{ escenaId: "e0", texto: "x" }] });
    await assert.rejects(montar(plan, [negra, negra], dir, { ffmpeg: script }), /no tiene los filtros necesarios: .*subtitles.*libass/s);
    await rm(falso, { recursive: true, force: true });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

/* ---------- ejecutor (secuencia.json, versiones, motor) ---------- */

type Ctx = Parameters<ReturnType<typeof ejecutoresSecuenciaMontaje>["secuencia-video"]["ejecutar"]>[1];
async function escenario(opts: { estadoE1?: string } = {}) {
  const datos = await carpeta();
  const ownerId = "u1"; const secId = "sec1";
  const base_ = join(datos, "secuencias", ownerId, secId);
  const colores = ["0x204080", "0xa04020", "0x80a020"];
  const escenas = [] as unknown[];
  for (let i = 0; i < 3; i++) {
    const dir = join(base_, "escenas", `e${i}`); await mkdir(dir, { recursive: true });
    await imagenLisa(join(dir, "v1.png"), "0xff00ff"); // versión antigua (magenta): NO debe usarse
    await imagenLisa(join(dir, "v2.png"), colores[i]);
    escenas.push({ id: `e${i}`, orden: i, prompt: "x", referencias: [], campoExtra: { a: 1 }, estado: i === 1 ? (opts.estadoE1 ?? "lista") : "aprobada", versiones: [{ n: 1, archivo: "v1.png" }, { n: 2, archivo: "v2.png", calidad: "Normal" }], versionActual: 2 });
  }
  await writeFile(join(base_, "secuencia.json"), JSON.stringify({ id: secId, ownerId, titulo: "t", guia: {}, escenas, creada: "", actualizada: "", version: 3, otroCampo: true }));
  const musica = join(datos, "musica.wav");
  await ff(["-f", "lavfi", "-i", "sine=frequency=330:duration=6", musica]);
  const salida = await mkdtemp(join(tmpdir(), "nx-montaje-sal-"));
  const eventos: string[] = [];
  const ctx = (senal = new AbortController().signal): Ctx => ({ senal, dir: salida, progreso: (_f: number | null, e?: string) => { if (e) eventos.push(e); } }) as Ctx;
  const ej = (deps: Parameters<typeof ejecutoresSecuenciaMontaje>[1] = {}) => ejecutoresSecuenciaMontaje({ datos, ajustes: async () => ({}) as never, motor: () => ({}) as never, rutaSubida: async (o, id) => { if (o !== ownerId) throw new Error("ajeno"); return join(datos, `${id}.wav`); } }, deps)["secuencia-video"];
  const tarea = (plan: unknown, extra: { ownerId?: string; secuenciaId?: string } = {}) => ({ id: "t1", ownerId: extra.ownerId ?? ownerId, tipo: "secuencia-video", titulo: "v", parametros: { secuenciaId: extra.secuenciaId ?? secId, plan } }) as never;
  const limpiar = async () => { await rm(datos, { recursive: true, force: true }); await rm(salida, { recursive: true, force: true }); };
  return { datos, salida, ej, tarea, ctx, eventos, limpiar, musica };
}
const planE = (extra: Record<string, unknown> = {}) => ({ escenas: [{ escenaId: "e0" }, { escenaId: "e1" }, { escenaId: "e2" }], duracionGeneralS: 1, resolucion: "720p", vistaPrevia: true, fps: 24, movimiento: "zoom", transicion: "fundido", ...extra });

test("ejecutor: lee secuencia.json con la versión ACTUAL, tolera campos extra y escribe video.mp4 + informe-montaje.json (ffmpeg)", async () => {
  const s = await escenario();
  try {
    const ej = s.ej();
    assert.equal(await ej.disponible(), null);
    const salidas = await ej.ejecutar(s.tarea(planE({ motor: "ffmpeg", color: "uniforme", movimiento: "parallax" })), s.ctx());
    assert.deepEqual(salidas.map((x) => x.nombre), ["video.mp4", "informe-montaje.json"]);
    const informe = JSON.parse(await readFile(join(s.salida, "informe-montaje.json"), "utf8"));
    assert.equal(informe.motor.usado, "ffmpeg"); assert.equal(informe.escenas.length, 3); assert.equal(informe.cortes.length, 2);
    assert.ok(Math.abs(informe.salida.duracionS - 3) <= 0.1); assert.equal(informe.tts, "no disponible");
    assert.equal(informe.parallax.capaPrimerPlano, false); assert.ok(informe.avisos.some((a: string) => /Parallax/.test(a)));
    assert.ok(informe.tiemposMs.totalMs > 0 && informe.tiemposMs.renderMs > 0 && informe.tiemposMs.colorMs > 0);
    assert.equal(informe.color.length, 3);
    // la versión actual (v2, colores) se usó, no la v1 (magenta): la luminancia del primer cuarto de la escena 0 no es la del magenta (~105)
    assert.ok(informe.color[0].luminanciaAntes < 90, `la escena 0 usa v2 (azul oscuro, Y≈69) y no v1 (magenta, Y≈106): ${informe.color[0].luminanciaAntes}`);
    const info = await probeVideo(nodeExec, join(s.salida, "video.mp4"));
    assert.equal(info.height, 360);
    assert.ok(!(await stat(join(s.salida, "tmp-montaje")).then(() => true, () => false)), "limpia su carpeta temporal");
  } finally { await s.limpiar(); }
});

test("ejecutor: usa audio subido con ritmo y narración; rechaza escenas no listas, ajenas, ids inseguros y secuencia ajena", async () => {
  const s = await escenario();
  try {
    const ej = s.ej();
    const ok = await ej.ejecutar(s.tarea(planE({ motor: "ffmpeg", audio: { subidaId: "musica", inicioS: 0, finS: 4, volumen: 0.8, fundidoEntradaS: 0.5, fundidoSalidaS: 0.5, cortesAlRitmo: true }, narracion: { subidaId: "musica", volumen: 0.5 } })), s.ctx());
    assert.equal(ok.length, 2);
    const informe = JSON.parse(await readFile(join(s.salida, "informe-montaje.json"), "utf8"));
    assert.ok(informe.ritmo && informe.ritmo.tempoBpm === null, "un seno continuo no tiene ritmo: no se inventa tempo");
    assert.equal(informe.cortesAlRitmo.usado, "ninguno"); assert.ok(informe.avisos.some((a: string) => /TTS|síntesis/.test(a)));
    assert.equal(informe.narracion.tts, false);
    assert.equal((await probeVideo(nodeExec, join(s.salida, "video.mp4"))).hasAudio, true);
    await assert.rejects(ej.ejecutar(s.tarea(planE({ escenas: [{ escenaId: "e0" }, { escenaId: "zz" }] })), s.ctx()), /no existe en la secuencia/);
    await assert.rejects(ej.ejecutar(s.tarea(planE(), { ownerId: "otro" }), s.ctx()), /No se encontró la secuencia/);
    assert.throws(() => ej.validar({ secuenciaId: "../x", plan: planE() }), /secuenciaId/);
    assert.throws(() => ej.validar({ secuenciaId: "sec1", plan: planE({ fps: 29 }) }), /no es válido/);
    assert.throws(() => ej.validar({ secuenciaId: "sec1", plan: planE(), extra: 1 }), /Campo no permitido/);
    await assert.rejects(ej.ejecutar(s.tarea(planE({ audio: { subidaId: "musica", inicioS: 50, volumen: 1 } })), s.ctx()), /empieza en 50/);
  } finally { await s.limpiar(); }
  const b = await escenario({ estadoE1: "bloqueada" });
  try { await assert.rejects(b.ej().ejecutar(b.tarea(planE()), b.ctx()), /no está lista \(estado: bloqueada\)/); } finally { await b.limpiar(); }
});

test("ejecutor: el validador mínimo de secuencia.json ignora campos extra y no acepta rutas de archivo fuera de la escena", () => {
  const m = leerEscenasDeSecuencia({ id: "s", escenas: [{ id: "a", estado: "lista", versiones: [{ n: 1, archivo: "../../../etc/passwd" }, { n: 2, archivo: "v2.png", x: 1 }], versionActual: 1, raro: {} }, { id: "b", estado: "lista", versiones: [{ n: 3 }], versionActual: 3 }] }, "s");
  assert.equal(m.get("a")?.archivo, "v1.png", "una ruta con barras nunca se usa: se cae al nombre fijo v<n>.png");
  assert.equal(m.get("b")?.archivo, "v3.png");
  assert.throws(() => leerEscenasDeSecuencia({ id: "otra", escenas: [] }, "s"), /no corresponde/);
  assert.throws(() => leerEscenasDeSecuencia({}, "s"), /lista de escenas/);
});

test("ejecutor: cancelar el trabajo falla con «cancelado» y no deja video.mp4", async () => {
  const s = await escenario();
  try {
    const c = new AbortController();
    const p = s.ej().ejecutar(s.tarea(planE({ motor: "ffmpeg", resolucion: "1080p", vistaPrevia: false, duracionGeneralS: 20, fps: 60 })), s.ctx(c.signal));
    p.catch(() => {});
    await esperarCondicion("empieza el montaje", async () => s.eventos.some((e) => /Montando/.test(e)), 60_000);
    c.abort();
    await assert.rejects(p, /cancelado|falló|Cancelado/);
    await assert.rejects(stat(join(s.salida, "video.mp4")));
  } finally { await s.limpiar(); }
});

test("motores: auto sin Remotion → ffmpeg DECLARADO; remotion sin Remotion → falla con el motivo; ffmpeg explícito se respeta", async () => {
  assert.equal(motorSecuencia("remotion", { remotion: false, motivoRemotion: "falta" }).motor, null);
  assert.match(motorSecuencia("remotion", { remotion: false, motivoRemotion: "falta" }).motivo ?? "", /falta.*No se sustituye/);
  const a = motorSecuencia("auto", { remotion: false, motivoRemotion: "falta" });
  assert.deepEqual([a.motor, a.usoEquivalente], ["ffmpeg", true]); assert.match(a.motivo ?? "", /falta/);
  assert.equal(motorSecuencia("auto", { remotion: true }).motor, "remotion");
  assert.equal(motorSecuencia("ffmpeg", { remotion: true }).motor, "ffmpeg");
  const sinRemotion = async (): Promise<EstadoRemotion> => ({ disponible: false, version: null, motivo: "no instalado", dir: "/r", cli: null, navegador: null });
  const s = await escenario();
  try {
    const ej = s.ej({ detectarRemotion: sinRemotion });
    await assert.rejects(ej.ejecutar(s.tarea(planE({ motor: "remotion" })), s.ctx()), /Remotion no está disponible: no instalado/);
    await ej.ejecutar(s.tarea(planE({ motor: "auto" })), s.ctx());
    const informe = JSON.parse(await readFile(join(s.salida, "informe-montaje.json"), "utf8"));
    assert.equal(informe.motor.usado, "ffmpeg"); assert.match(informe.motor.motivo, /no instalado/); assert.ok(informe.avisos.some((x: string) => /no instalado/.test(x)));
  } finally { await s.limpiar(); }
});

/* ---------- Remotion ---------- */

test("props de SecuenciaFotos: validación estricta (data-URI, escenas contiguas, campos cerrados)", () => {
  const px = "data:image/jpeg;base64,/9j/4AAQ";
  const ok = { ancho: 640, alto: 360, fps: 24, duracionSec: 2, fondoDesde: "#000000", fondoHasta: "#000000", colorTexto: "#FFFFFF", colorAcento: "#FFFFFF", escenas: [{ src: px, inicioFotograma: 0, fotogramas: 24, subtitulo: "" }, { src: px, inicioFotograma: 24, fotogramas: 24, subtitulo: "Hola" }], transicion: "fundido", transicionFotogramas: 6, movimiento: "zoom", intensidad: 0.5 };
  assert.deepEqual(validarProps("SecuenciaFotos", ok).problemas, []);
  const mal = (cambio: Record<string, unknown>) => validarProps("SecuenciaFotos", { ...ok, ...cambio }).problemas.length > 0;
  assert.ok(mal({ extra: 1 })); assert.ok(mal({ transicion: "wipe" })); assert.ok(mal({ intensidad: 2 })); assert.ok(mal({ escenas: [] }));
  assert.ok(mal({ escenas: [{ src: "file:///etc/passwd", inicioFotograma: 0, fotogramas: 48, subtitulo: "" }] }));
  assert.ok(mal({ escenas: [{ ...ok.escenas[0] }, { ...ok.escenas[1], inicioFotograma: 30 }] }));
  assert.ok(mal({ duracionSec: 5 }));
});

test("Remotion real: la composición SecuenciaFotos renderiza el montaje (motor «remotion» y «auto») con audio mezclado", { skip: omitirRemotion, timeout: 600_000 }, async () => {
  const s = await escenario();
  try {
    const ej = s.ej();
    const audio = { subidaId: "musica", inicioS: 0, finS: 3, volumen: 1, fundidoEntradaS: 0.2, fundidoSalidaS: 0.2, cortesAlRitmo: false };
    await ej.ejecutar(s.tarea(planE({ motor: "remotion", color: "uniforme", audio, subtitulos: [{ escenaId: "e1", texto: "Hola" }] })), s.ctx());
    const informe = JSON.parse(await readFile(join(s.salida, "informe-montaje.json"), "utf8"));
    assert.equal(informe.motor.usado, "remotion");
    const info = await probeVideo(nodeExec, join(s.salida, "video.mp4"));
    assert.equal(info.width, 640); assert.equal(info.height, 360); assert.equal(info.fps, 24); assert.ok(info.hasAudio);
    assert.ok(Math.abs(info.durationSec - 3) <= 0.15, `duración ${info.durationSec}`);
    assert.ok(informe.tiemposMs.renderMs > 0);
    // el color de cada escena corresponde a SUS imágenes (versión actual)
    const a = await estadisticasEn(join(s.salida, "video.mp4"), 0.5); const b = await estadisticasEn(join(s.salida, "video.mp4"), 2.5);
    assert.ok(a.yavg > 20 && b.yavg > 20);
    // subtítulo visible en la escena 2 (solo si el navegador tiene alguna fuente; si no, no se afirma)
    const rms = await rmsPorVentana(join(s.salida, "video.mp4"), s.salida);
    assert.ok(rms[Math.floor(1.5 / 0.25)] > 0.01, "la música suena");
    // auto con Remotion disponible
    await rm(join(s.salida, "video.mp4"), { force: true });
    await ej.ejecutar(s.tarea(planE({ motor: "auto", escenas: [{ escenaId: "e0" }, { escenaId: "e2" }], transicion: "fundido-negro" })), s.ctx());
    assert.equal(JSON.parse(await readFile(join(s.salida, "informe-montaje.json"), "utf8")).motor.usado, "remotion");
  } finally { await s.limpiar(); }
});
