// Fase 13 (herramientas). Renders REALES con ffmpeg/ffprobe en CPU (vista previa, 3-4 s) de las tres herramientas.
// Se omiten con aviso si no hay ffmpeg o ninguna fuente.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";
import { findFont } from "../../lib/lab/motion/render.ts";
import {
  anchoTexto, construirCreativa, construirHistoria, construirPublicidad, construirVariantesPublicidad, estadisticasFotograma, renderizarProyecto, validarLogotipo,
} from "../../lib/lab/motion/herramientas/index.ts";
import type { ProyectoCapas } from "../../lib/lab/motion/herramientas/index.ts";

const hayFfmpeg = spawnSync("ffmpeg", ["-version"]).status === 0 && spawnSync("ffprobe", ["-version"]).status === 0;
const fuente = hayFfmpeg ? await findFont(nodeExec) : null;
const opts = { skip: !hayFfmpeg ? "ffmpeg no disponible" : !fuente ? "no hay ninguna fuente" : false };

async function verificar(p: ProyectoCapas, dir: string, nombre: string) {
  const r = await renderizarProyecto({ proyecto: p, workDir: join(dir, nombre), exec: nodeExec, fontFile: fuente });
  assert.deepEqual(r.problemas, [], `${nombre}: ${r.problemas.join(" ")}`);
  assert.equal(r.info.width, p.size.width);
  assert.equal(r.info.height, p.size.height);
  assert.equal(r.info.fps, p.fps);
  assert.ok(r.info.hasAudio);
  const esperado = p.escenas.reduce((a, e) => a + e.duracionSec, 0);
  assert.ok(Math.abs(r.info.durationSec - esperado) < 0.4, `${nombre}: duración ${r.info.durationSec} vs ${esperado}`);
  assert.ok(esperado >= 2 && esperado <= 4.5);
  // Fotogramas no negros/uniformes y que cambian en el tiempo (hay animación).
  const f1 = join(dir, `${nombre}-a.png`);
  const f2 = join(dir, `${nombre}-b.png`);
  const a = await estadisticasFotograma(nodeExec, r.output, Math.round(p.fps * esperado * 0.45), f1);
  await estadisticasFotograma(nodeExec, r.output, Math.round(p.fps * esperado * 0.8), f2);
  assert.ok(a.contraste > 40, `${nombre}: fotograma casi uniforme (contraste ${a.contraste})`);
  assert.ok(a.yAvg > 10, `${nombre}: fotograma casi negro (YAVG ${a.yAvg})`);
  const h = async (f: string) => createHash("sha256").update(await readFile(f)).digest("hex");
  assert.notEqual(await h(f1), await h(f2), `${nombre}: los fotogramas son idénticos`);
  return r;
}

test("REAL historias animadas: 2 escenas con título, subtítulos karaoke y transición xfade (CPU)", opts, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-hist-"));
  try {
    const r = construirHistoria({
      titulo: "El zorro", plantilla: "aventura", personajes: [{ id: "zorro", nombre: "Zorro", color: "#FFAA33" }], transicion: "fundido", transicionSec: 0.4,
      escenas: [
        { titulo: "La luna", pausaFinalSec: 0.3, lineas: [{ personaje: "narrador", texto: "Una noche clara.", duracionSec: 1 }] },
        { pausaFinalSec: 0.3, lineas: [{ personaje: "zorro", texto: "¡Hola, luna!", duracionSec: 1 }] },
      ],
    });
    assert.ok(r.duracionSec >= 3 && r.duracionSec <= 4.5);
    const res = await verificar(r.proyecto, dir, "historia");
    assert.equal(res.clips.length, 2);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL publicidad animada: variantes 9:16, 1:1 y 16:9 con logotipo y las tres resoluciones (CPU)", opts, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-pub-"));
  try {
    const png = join(dir, "logo.png");
    const g = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", "color=c=0xFFD60A:s=240x96", "-vf", "drawbox=x=10:y=10:w=60:h=76:color=0x222222:t=fill", "-frames:v", "1", png]);
    assert.equal(g.status, 0);
    const logo = await validarLogotipo(png, [dir]);
    const v = construirVariantesPublicidad({
      marca: "Cafés Aurora", producto: "Café de especialidad", oferta: "-30% hoy", precio: 12.9, precioAnterior: 18.5, cta: "Compra ahora", logotipo: logo, duracionesSec: [1.2, 1.2, 1.2],
    });
    const esperadas = { "9:16": [540, 960], "1:1": [540, 540], "16:9": [960, 540] } as const;
    for (const f of ["9:16", "1:1", "16:9"] as const) {
      const r = await verificar(v[f], dir, `pub-${f.replace(":", "x")}`);
      assert.deepEqual([r.info.width, r.info.height], esperadas[f]);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL animación creativa: tipografía cinética + formas a 120 BPM con texto con % (CPU)", opts, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-cre-"));
  try {
    const p = construirCreativa({ palabras: ["50%", "RITMO", "Vive", "ahora", "mismo", "ya"], bpm: 120, duracionSec: 3, estilo: "mixto", paleta: "neon", formato: "1:1", semilla: 3 });
    await verificar(p, dir, "creativa");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("REAL estimación de ancho: nunca subestima el ancho dibujado por ffmpeg y no se pasa de 1,35x", opts, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ancho-"));
  try {
    const casos = ["Compra ahora", "OFERTA ESPECIAL", "WWWW MMMM", "Fill il Jiji", "12,90 € 50%", "Café de especialidad"];
    for (const [i, texto] of casos.entries()) {
      const tamano = 60;
      const tf = join(dir, `t${i}.txt`);
      spawnSync("sh", ["-c", `printf '%s' "$1" > "$2"`, "sh", texto, tf]);
      const r = spawnSync("ffmpeg", ["-hide_banner", "-y", "-f", "lavfi", "-i", "color=c=black:s=1600x200:d=2:r=5", "-vf",
        `drawtext=fontfile=${fuente}:textfile=${tf}:expansion=none:fontsize=${tamano}:fontcolor=white:x=40:y=60,cropdetect=limit=40:round=2:reset=1`, "-frames:v", "5", "-f", "null", "-"], { encoding: "utf8" });
      const m = [...r.stderr.matchAll(/x1:(\d+) x2:(\d+)/g)].at(-1);
      assert.ok(m, `sin cropdetect para «${texto}»`);
      const real = Number(m[2]) - Number(m[1]) + 1;
      const est = anchoTexto(texto, tamano);
      assert.ok(est >= real, `«${texto}»: estimado ${est.toFixed(0)} < real ${real}`);
      assert.ok(est <= real * 1.35, `«${texto}»: estimado ${est.toFixed(0)} > 1,35 x real ${real}`);
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
