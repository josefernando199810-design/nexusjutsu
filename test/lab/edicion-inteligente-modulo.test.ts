// Edición inteligente (Prioridad 8). REAL = ffmpeg/ffprobe instalados (vídeos lavfi generados al vuelo, medidos con ffprobe).
// SIMULADO = solo el parser con texto de stderr escrito a mano y la lógica pura (proponerCortes/proponerClips con datos dados).
// Bloqueado (no probable aquí): transcripción Whisper y seguimiento automático de personajes.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, mkdir, symlink, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { nodeExec, probeVideo } from "../../lib/lab/video/ffmpeg.ts";
import {
  parseSilencios, detectarSilencios, detectSilenceArgs, proponerCortes, aplicarCortes, reencuadreVertical, proponerClips,
  detectarClipsCompleto, extraerClips, subtitulosAutomaticos, mezclarMusica, resolverRuta, validarTramos, ESTADO_MULETILLAS,
  ESTADO_WHISPER, ESTADO_SEGUIMIENTO, sondaAudio,
} from "../../lib/lab/edicion-inteligente/index.ts";

const hay = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const skip = hay ? false : "ffmpeg/ffprobe no está instalado: prueba omitida";
const casi = (a: number, b: number, tol: number, msg = "") => assert.ok(Math.abs(a - b) <= tol, `${msg} esperado ≈${b} (±${tol}), real ${a}`);
const ff = async (args: string[]) => { const r = await nodeExec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args]); assert.equal(r.code, 0, r.stderr); };

let raiz = "";
let video10 = ""; // 10 s: voz 0–2, silencio 2–4, voz 4–6, silencio 6–8, voz 8–10
let video60 = ""; // 60 s con 3 escenas (0–20, 20–40, 40–60) y pausas alrededor de los cambios de escena
let musica = "";

before(async () => {
  if (!hay) return;
  raiz = await mkdtemp(join(tmpdir(), "nx-ei-"));
  video10 = join(raiz, "v10.mp4");
  await ff(["-f", "lavfi", "-i", "testsrc2=s=320x240:r=25:d=10", "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*440*t)*(lt(t\\,2)+between(t\\,4\\,6)+gte(t\\,8)):s=44100:d=10",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", video10]);
  video60 = join(raiz, "v60.mp4");
  await ff(["-f", "lavfi", "-i", "testsrc2=s=160x120:r=10:d=20", "-f", "lavfi", "-i", "smptebars=s=160x120:r=10:d=20", "-f", "lavfi", "-i", "rgbtestsrc=s=160x120:r=10:d=20",
    "-f", "lavfi", "-i", "aevalsrc=0.5*sin(2*PI*330*t)*(1-between(t\\,19\\,21)-between(t\\,39\\,41)-between(t\\,9.5\\,10.5)-between(t\\,29.5\\,30.5)):s=44100:d=60",
    "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]", "-map", "[v]", "-map", "3:a", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", video60]);
  musica = join(raiz, "musica.wav");
  await ff(["-f", "lavfi", "-i", "sine=frequency=880:duration=4", "-ac", "2", musica]);
});
after(async () => { if (raiz) await rm(raiz, { recursive: true, force: true }); });

/** PSNR medio entre dos vídeos en el instante t (misma resolución). */
async function psnr(a: string, b: string, t: number): Promise<number> {
  const r = await nodeExec("ffmpeg", ["-hide_banner", "-nostats", "-ss", String(t), "-i", `file:${a}`, "-ss", String(t), "-i", `file:${b}`, "-frames:v", "1", "-lavfi", "[0:v][1:v]scale2ref[x][y];[x][y]psnr", "-f", "null", "-"]);
  const m = /average:(inf|[0-9.]+)/.exec(r.stderr);
  assert.ok(m, r.stderr);
  return m[1] === "inf" ? 999 : Number(m[1]);
}
const sonda = (p: string) => probeVideo(nodeExec, p);

// ---------- SIMULADO: parser ----------
test("[simulado] parseSilencios: formato real, CR, valor negativo mínimo y silencio abierto al final", () => {
  const txt = "[silencedetect @ 0x55d] silence_start: -0.0014\r\n[silencedetect @ 0x55d] silence_end: 1.5 | silence_duration: 1.5014\nruido cualquiera\n[silencedetect @ 0x55d] silence_start: 8.25\n";
  assert.deepEqual(parseSilencios(txt, 10), [{ inicio: 0, fin: 1.5 }, { inicio: 8.25, fin: 10 }]);
  assert.deepEqual(parseSilencios("", 10), []);
  assert.deepEqual(parseSilencios("silence_end: 3\n", 10), []); // fin sin inicio: se ignora
});

test("[simulado] argumentos de silencedetect son un array y validan umbral y duración", () => {
  const a = detectSilenceArgs("/x/y.mp4", { umbralDb: -35, minSeg: 0.4 });
  assert.ok(a.includes("silencedetect=noise=-35dB:d=0.4"));
  assert.ok(a.includes("file:/x/y.mp4"));
  assert.throws(() => detectSilenceArgs("/x", { umbralDb: 5 }), /umbral/i);
  assert.throws(() => detectSilenceArgs("/x", { minSeg: NaN }), /finito/);
});

// ---------- REAL: silencios, propuesta y aplicación ----------
test("[real ffmpeg] detecta los dos silencios en 2–4 s y 6–8 s", { skip }, async () => {
  const r = await detectarSilencios(nodeExec, raiz, video10, { umbralDb: -30, minSeg: 0.5 });
  assert.equal(r.silencios.length, 2, JSON.stringify(r.silencios));
  casi(r.silencios[0].inicio, 2, 0.15, "inicio 1"); casi(r.silencios[0].fin, 4, 0.15, "fin 1");
  casi(r.silencios[1].inicio, 6, 0.15, "inicio 2"); casi(r.silencios[1].fin, 8, 0.15, "fin 2");
  casi(r.duracionSeg, 10, 0.1);
});

test("[real ffmpeg] propuesta revisable + aplicar cortes aprobados: duración y audio sincronizado", { skip }, async () => {
  const det = await detectarSilencios(nodeExec, raiz, video10);
  const prop = proponerCortes(det.silencios, det.duracionSeg, { relleno: 0.2 });
  assert.equal(prop.requiereConfirmacion, true);
  assert.equal(prop.muletillas.estado, ESTADO_MULETILLAS);
  assert.equal(prop.conservar.length, 3);
  assert.equal(prop.eliminar.length, 2);
  // el acolchado conserva 0,2 s de silencio a cada lado de la pausa
  casi(prop.eliminar[0].inicio, det.silencios[0].inicio + 0.2, 0.02);
  const salida = join(raiz, "sin-pausas.mp4");
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, salida, prop.conservar, { confirmado: false }), /no están aprobados/);
  await assert.rejects(sonda(salida)); // nada se aplicó sin confirmación
  const r = await aplicarCortes(nodeExec, raiz, video10, salida, prop.conservar, { confirmado: true });
  const info = await sonda(salida);
  casi(info.durationSec, prop.duracionResultanteSeg, 0.15, "duración tras cortes");
  casi(info.durationSec, r.duracionEsperadaSeg, 0.15);
  assert.equal(info.hasAudio, true);
  assert.ok(info.durationSec < 8, "debe ser más corto que el original");
  // sincronía A/V: duración de la pista de audio ≈ duración del vídeo
  const p = spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_type,duration", "-of", "json", salida]);
  const ds = (JSON.parse(String(p.stdout)).streams as Array<{ codec_type: string; duration: string }>).map((s) => Number(s.duration));
  casi(ds[0], ds[1], 0.15, "audio vs vídeo");
  // las pausas largas ya no existen (quedan 0,4 s de acolchado < 0,5 s)
  const de = await detectarSilencios(nodeExec, raiz, salida, { umbralDb: -30, minSeg: 0.5 });
  assert.equal(de.silencios.length, 0, JSON.stringify(de.silencios));
});

test("[simulado] proponerCortes: silencio inicial/final sin acolchado exterior y avisos", () => {
  const p = proponerCortes([{ inicio: 0, fin: 1 }, { inicio: 9, fin: 10 }], 10, { relleno: 0.2 });
  assert.deepEqual(p.eliminar.map((e) => [e.inicio, e.fin]), [[0, 0.8], [9.2, 10]]);
  assert.deepEqual(p.conservar, [{ inicio: 0.8, fin: 9.2 }]);
  const todo = proponerCortes([{ inicio: 0, fin: 10 }], 10);
  assert.equal(todo.conservar.length, 0);
  assert.ok(todo.advertencias.some((a) => /silencio/.test(a)));
  assert.equal(proponerCortes([], 10).eliminar.length, 0);
});

// ---------- REAL: reencuadre vertical ----------
test("[real ffmpeg] reencuadre vertical 1080x1920, proporcional y con punto de interés manual", { skip }, async () => {
  const c = join(raiz, "v-centro.mp4"), m = join(raiz, "v-manual.mp4"), p = join(raiz, "v-prop.mp4");
  const r = await reencuadreVertical(nodeExec, raiz, video10, c, { seguimientoAutomatico: true });
  assert.equal(r.seguimiento.estado, ESTADO_SEGUIMIENTO);
  const ic = await sonda(c);
  assert.deepEqual([ic.width, ic.height], [1080, 1920]);
  casi(ic.durationSec, 10, 0.2); assert.equal(ic.hasAudio, true);
  await reencuadreVertical(nodeExec, raiz, video10, m, { puntos: [{ inicio: 0, fin: 5, x: 0 }] });
  const im = await sonda(m);
  assert.deepEqual([im.width, im.height], [1080, 1920]);
  const huella = async (f: string, t: number) => (await nodeExec("ffmpeg", ["-v", "error", "-ss", String(t), "-i", `file:${f}`, "-frames:v", "1", "-f", "md5", "-"])).stdout.trim();
  assert.notEqual(await huella(c, 1), await huella(m, 1), "con x=0 el recorte debe ser distinto del centrado");
  assert.ok(await psnr(c, m, 7) > 30, "fuera del tramo manual el recorte vuelve al centro (PSNR alto)");
  assert.ok(await psnr(c, m, 1) < 25, "dentro del tramo manual el recorte es distinto (PSNR bajo)");
  const rp = await reencuadreVertical(nodeExec, raiz, video10, p, { ancho: 540 });
  assert.deepEqual([rp.ancho, rp.alto], [540, 960]);
  const ip = await sonda(p);
  assert.deepEqual([ip.width, ip.height], [540, 960]);
  assert.equal(rp.seguimiento.estado, "centrado");
});

// ---------- REAL: clips ----------
test("[real ffmpeg] propone 2 clips alineados a escenas/pausas y los extrae con la duración esperada", { skip }, async () => {
  const prop = await detectarClipsCompleto(nodeExec, raiz, video60, { cantidad: 2, minSeg: 15, maxSeg: 25, objetivoSeg: 20 });
  assert.equal(prop.requiereConfirmacion, true);
  assert.ok(prop.cortesEscena.some((c) => Math.abs(c - 20) < 0.3) && prop.cortesEscena.some((c) => Math.abs(c - 40) < 0.3), `cortes: ${prop.cortesEscena}`);
  assert.equal(prop.candidatos.length, 2, JSON.stringify(prop.candidatos));
  for (const c of prop.candidatos) {
    assert.ok(c.duracionSeg >= 15 - 0.01 && c.duracionSeg <= 25 + 0.01, `duración ${c.duracionSeg}`);
    assert.equal(c.alineadoEscena.inicio && c.alineadoEscena.fin, true, JSON.stringify(c));
    assert.deepEqual(c.advertencias, []);
  }
  assert.ok(prop.candidatos[0].fin <= prop.candidatos[1].inicio + 1e-6, "no deben solaparse");
  await assert.rejects(extraerClips(nodeExec, raiz, video60, join(raiz, "clips"), prop.candidatos, { confirmado: false }), /no están aprobados/);
  const r = await extraerClips(nodeExec, raiz, video60, join(raiz, "clips"), prop.candidatos, { confirmado: true });
  assert.equal(r.clips.length, 2);
  for (let i = 0; i < 2; i++) {
    const info = await sonda(r.clips[i].archivo);
    casi(info.durationSec, prop.candidatos[i].duracionSeg, 0.3, `clip ${i + 1}`);
    assert.equal(info.hasAudio, true);
  }
});

test("[simulado] proponerClips: evita empezar/terminar en mitad de una frase usando los silencios", () => {
  // sin cortes de escena; habla continua salvo pausas en 10, 30 y 50 s
  const sil = [{ inicio: 9.5, fin: 10.5 }, { inicio: 29.5, fin: 30.5 }, { inicio: 49.5, fin: 50.5 }];
  const p = proponerClips(60, [], sil, { cantidad: 2, minSeg: 15, maxSeg: 25, objetivoSeg: 20 });
  assert.equal(p.candidatos.length, 2);
  for (const c of p.candidatos) {
    assert.deepEqual(c.enPausa, { inicio: true, fin: true }, JSON.stringify(c));
    assert.ok(c.advertencias.length === 0);
  }
  const sinSil = proponerClips(60, [], null, { cantidad: 1 });
  assert.ok(sinSil.advertencias.some((a) => /silencios/.test(a)));
  assert.equal(proponerClips(5, [], null).candidatos.length, 0);
  assert.throws(() => proponerClips(60, [], null, { minSeg: 30, maxSeg: 10 }), /máxima/);
});

// ---------- Subtítulos ----------
test("[simulado] sin segmentos los subtítulos automáticos quedan bloqueados por Whisper", async () => {
  const r = await subtitulosAutomaticos(nodeExec, "/tmp", {});
  assert.equal(r.estado, ESTADO_WHISPER);
});

test("[real ffmpeg] con segmentos ya transcritos: SRT/ASS y quemado con ffmpeg", { skip }, async () => {
  const seg = [{ inicio: 0.2, fin: 1.8, texto: "Hola a todos" }, { inicio: 4.2, fin: 5.8, texto: "Segunda frase" }];
  const base = join(raiz, "subs", "sub");
  const r = await subtitulosAutomaticos(nodeExec, raiz, { segmentos: seg, entrada: video10, baseSalida: base, videoSalida: join(raiz, "subs", "quemado.mp4") });
  assert.equal(r.estado, "generado");
  if (r.estado !== "generado") return;
  assert.match(r.srt, /00:00:00,200 --> 00:00:01,800/);
  assert.match(await readFile(r.archivoAss!, "utf8"), /Dialogue:/);
  const q = await sonda(r.videoConSubtitulos!);
  casi(q.durationSec, 10, 0.2);
  const huella = async (f: string, t: number) => (await nodeExec("ffmpeg", ["-v", "error", "-ss", String(t), "-i", `file:${f}`, "-frames:v", "1", "-f", "md5", "-"])).stdout.trim();
  assert.notEqual(await huella(r.videoConSubtitulos!, 1), await huella(video10, 1), "el fotograma con subtítulo debe diferir del original");
  const [conSub, sinSub] = [await psnr(r.videoConSubtitulos!, video10, 1), await psnr(r.videoConSubtitulos!, video10, 3)];
  assert.ok(sinSub > conSub + 2, `sin subtítulo (t=3, ${sinSub} dB) debe parecerse más al original que con subtítulo (t=1, ${conSub} dB)`);
});

// ---------- Música ----------
test("[real ffmpeg] mezcla música del usuario: volumen fijo y ducking (la música baja mientras habla la voz)", { skip }, async () => {
  const fijo = join(raiz, "mix-fijo.mp4"), duck = join(raiz, "mix-duck.mp4");
  await mezclarMusica(nodeExec, raiz, video10, musica, fijo, { modo: "fijo", volumenMusica: 1 });
  const rd = await mezclarMusica(nodeExec, raiz, video10, musica, duck, { modo: "ducking", volumenMusica: 1 });
  assert.equal(rd.modo, "ducking");
  for (const f of [fijo, duck]) { const i = await sonda(f); assert.equal(i.hasAudio, true); casi(i.durationSec, 10, 0.3, "duración"); assert.equal((await sonda(f)).width, 320); }
  const media = async (f: string, ini: number, dur: number) => {
    const r = await nodeExec("ffmpeg", ["-hide_banner", "-nostats", "-ss", String(ini), "-t", String(dur), "-i", `file:${f}`, "-vn", "-af", "bandpass=f=880:width_type=h:w=60,volumedetect", "-f", "null", "-"]);
    return Number(/mean_volume:\s*(-?[0-9.]+) dB/.exec(r.stderr)![1]);
  };
  // 0,5–1,5 s hay voz: con ducking el nivel medio debe ser menor que con volumen fijo
  assert.ok(await media(duck, 0.5, 1) < await media(fijo, 0.5, 1) - 1, "el ducking debe bajar la música durante la voz");
  const aud = await sondaAudio(nodeExec, musica); casi(aud.durationSec, 4, 0.1);
});

// ---------- Validación (errores en español) ----------
test("[real/simulado] entradas inválidas dan error en español y no tocan nada", { skip }, async () => {
  // rutas fuera de la raíz
  await assert.rejects(detectarSilencios(nodeExec, raiz, "/etc/passwd"), /fuera de las carpetas permitidas/);
  await assert.rejects(detectarSilencios(nodeExec, raiz, join(raiz, "..", "x.mp4")), /fuera de las carpetas permitidas/);
  await assert.rejects(resolverRuta(raiz, "", "La ruta"), /no es válida/);
  await assert.rejects(resolverRuta(raiz, "a\0b"), /no es válida/);
  // enlace simbólico que escapa de la raíz
  const fuera = await mkdtemp(join(tmpdir(), "nx-ei-fuera-"));
  try {
    await writeFile(join(fuera, "s.mp4"), "x");
    await symlink(fuera, join(raiz, "enlace"));
    await assert.rejects(resolverRuta(raiz, join(raiz, "enlace", "s.mp4")), /enlace simbólico/);
  } finally { await rm(fuera, { recursive: true, force: true }); }
  // tramos
  const s = join(raiz, "x.mp4");
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, s, [{ inicio: 5, fin: 3 }], { confirmado: true }), /termina antes de empezar/);
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, s, [{ inicio: 0, fin: 99 }], { confirmado: true }), /fuera del vídeo/);
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, s, [{ inicio: 0, fin: 5 }, { inicio: 4, fin: 6 }], { confirmado: true }), /desordenado o se solapa/);
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, s, [{ inicio: NaN, fin: 5 }], { confirmado: true }), /finito/);
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, s, [], { confirmado: true }), /al menos un tramo/);
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, video10, [{ inicio: 0, fin: 1 }], { confirmado: true }), /mismo archivo/);
  await assert.rejects(aplicarCortes(nodeExec, raiz, video10, join(raiz, "x.avi"), [{ inicio: 0, fin: 1 }], { confirmado: true }), /debe terminar en \.mp4/);
  await assert.rejects(reencuadreVertical(nodeExec, raiz, video10, s, { puntos: [{ inicio: 0, fin: 2, x: 1.5 }] }), /entre 0 y 1/);
  await assert.rejects(reencuadreVertical(nodeExec, raiz, video10, s, { puntos: [{ inicio: 20, fin: 22, x: 0.5 }] }), /fuera del vídeo/);
  await assert.rejects(mezclarMusica(nodeExec, raiz, video10, "/etc/passwd", s), /fuera de las carpetas permitidas/);
  await assert.rejects(mezclarMusica(nodeExec, raiz, video10, musica, s, { volumenMusica: 9 }), /entre 0 y 2/);
  await assert.rejects(mezclarMusica(nodeExec, raiz, video10, video10.replace("v10", "no-existe"), s), /No se pudo leer|fuera/);
  await assert.rejects(subtitulosAutomaticos(nodeExec, raiz, { segmentos: [{ inicio: 3, fin: 1, texto: "x" }] }), /termina antes de empezar/);
  await assert.rejects(subtitulosAutomaticos(nodeExec, raiz, { segmentos: [{ inicio: 0, fin: 1, texto: "  " }] }), /no tiene texto/);
  await assert.rejects(detectarClipsCompleto(nodeExec, raiz, video10, { minSeg: 30, maxSeg: 10 }), /máxima/);
  assert.throws(() => validarTramos([{ inicio: 0, fin: 1 }], 0.5), /fuera del vídeo/);
  const noExiste = join(raiz, "x.mp4");
  await assert.rejects(sonda(noExiste)); // ningún error de validación dejó archivos
});

test("[simulado] lectura de tramos y puntos escritos como texto", async () => {
  const { parsearTramosTexto, parsearPuntosTexto } = await import("../../lib/lab/edicion-inteligente/texto.ts");
  assert.deepEqual(parsearTramosTexto("0-2,5\n3.5 – 6\n# comentario\n"), [{ inicio: 0, fin: 2.5 }, { inicio: 3.5, fin: 6 }]);
  assert.throws(() => parsearTramosTexto(""), /al menos un tramo/);
  assert.throws(() => parsearTramosTexto("a-b"), /no es un número/);
  assert.throws(() => parsearTramosTexto("-1-2"), /negativos/);
  assert.throws(() => parsearTramosTexto("1-2-3"), /inicio-fin/);
  assert.deepEqual(parsearPuntosTexto("0 5 0,25"), [{ inicio: 0, fin: 5, x: 0.25 }]);
  assert.throws(() => parsearPuntosTexto("1 2"), /inicio fin x/);
});
