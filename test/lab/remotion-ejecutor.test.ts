// Ejecutor de Motion con el motor elegido: ffmpeg por defecto sin cambios, Remotion bajo petición, sin sustitución silenciosa.
// SIMULADO: detección y lanzador de Remotion (el intermedio ProRes lo escribe ffmpeg real). REAL: ffmpeg/ffprobe y disco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ejecutoresMotion, normalizarParametros, TIPO_TRABAJO } from "../../lib/lab/app/ejecutores/motion.ts";
import type { ContextoEjecutores } from "../../lib/lab/app/ejecutores/index.ts";
import type { TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import type { EstadoRemotion, Lanzador } from "../../lib/lab/motion/remotion/index.ts";
import { nodeExec, probeVideo } from "../../lib/lab/video/ffmpeg.ts";
import { esperarCondicion } from "./ayudantes/esperar.ts";

const CREATIVA = { frase: "Mueve el ritmo", formato: "1:1", fps: 12, duracionSec: 2, preset: "pulso" };
const PUB = { marca: "Aurora", producto: "Café", oferta: "-30%", precio: 9.9, cta: "Pídelo", fps: 12, duracionesSec: [1, 1, 1] };
const OK: EstadoRemotion = { disponible: true, version: "4.0.548", motivo: null, dir: tmpdir(), cli: "/r/cli.js", navegador: "/usr/bin/chromium" };
const NO: EstadoRemotion = { disponible: false, version: null, motivo: "Remotion no está instalado (prueba).", dir: tmpdir(), cli: null, navegador: null };

const contexto = (datos: string) => ({ datos, motor: async () => ({ capacidades: async () => ({}) }), rutaSubida: async () => { throw new Error("sin subidas"); } }) as unknown as ContextoEjecutores;
const fila = (parametros: unknown) => ({ parametros, ownerId: "u1" }) as unknown as TrabajoFila;

const lanzadorSimulado = (llamadas: { n: number; args: string[][] }): Lanzador => async (_cmd, args, o) => {
  llamadas.n++; llamadas.args.push(args);
  const props = JSON.parse(await readFile(args.find((a) => a.startsWith("--props="))!.slice(8), "utf8")) as { ancho: number; alto: number; fps: number; duracionSec: number };
  o.alTexto("Rendered 5/10\n");
  const r = await nodeExec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-f", "lavfi", "-i", `color=c=0x336699:s=${props.ancho}x${props.alto}:r=${props.fps}:d=${props.duracionSec}`, "-c:v", "prores_ks", "-profile:v", "3", args[4]]);
  return { code: r.code, salida: r.stderr, cancelado: false, tiempoAgotado: false };
};

function ctxTrabajo(dir: string, senal = new AbortController().signal) {
  const marcas: { f: number | null; m?: string }[] = [];
  return { marcas, ctx: { dir, senal, progreso: (f: number | null, m?: string) => { marcas.push({ f, m }); } } as never };
}

test("sin motor, los parámetros no cambian (ffmpeg es el render de siempre) y el motor se valida", () => {
  const p = normalizarParametros("creativa", { entrada: CREATIVA });
  assert.equal("motor" in p, false);
  assert.equal("motor" in normalizarParametros("creativa", { entrada: CREATIVA, motor: "ffmpeg" }), false);
  assert.equal(normalizarParametros("creativa", { entrada: CREATIVA, motor: "remotion" }).motor, "remotion");
  assert.equal(normalizarParametros("publicidad", { entrada: PUB, motor: "auto" }).motor, "auto");
  assert.throws(() => normalizarParametros("creativa", { entrada: CREATIVA, motor: "otro" }), /ffmpeg, remotion o auto/);
  assert.throws(() => normalizarParametros("historias", { entrada: { titulo: "x", escenas: [{ lineas: [{ personaje: "narrador", texto: "Hola" }] }] }, motor: "remotion" }), /Historias animadas aún no tiene versión con Remotion/);
});

test("Remotion pedido y no disponible → el trabajo falla con el motivo y no se usa ffmpeg ni Remotion", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ej-"));
  try {
    const llamadas = { n: 0, args: [] as string[][] };
    const e = ejecutoresMotion(contexto(dir), { buscarFuente: async () => "/f.ttf", detectarRemotion: async () => NO, lanzarRemotion: lanzadorSimulado(llamadas) })[TIPO_TRABAJO.creativa];
    const { ctx } = ctxTrabajo(dir);
    await assert.rejects(e.ejecutar(fila({ herramienta: "creativa", entrada: CREATIVA, calidad: "borrador", motor: "remotion" }), ctx), /Remotion no está disponible: Remotion no está instalado \(prueba\)\..*No se sustituye por ffmpeg/);
    assert.equal(llamadas.n, 0);
    await assert.rejects(stat(join(dir, "motion.mp4")), /ENOENT/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("creativa con Remotion (lanzador simulado): MP4 final por ffmpeg, póster y mensaje del motor", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ej-"));
  try {
    const llamadas = { n: 0, args: [] as string[][] };
    const e = ejecutoresMotion(contexto(dir), { buscarFuente: async () => "/f.ttf", detectarRemotion: async () => OK, lanzarRemotion: lanzadorSimulado(llamadas) })[TIPO_TRABAJO.creativa];
    const { ctx, marcas } = ctxTrabajo(dir);
    const salidas = await e.ejecutar(fila({ herramienta: "creativa", entrada: CREATIVA, calidad: "borrador", motor: "remotion" }), ctx);
    assert.deepEqual(salidas.map((s) => s.nombre), ["motion.mp4", "poster.png"]);
    assert.equal(llamadas.n, 1);
    assert.equal(llamadas.args[0][3], "TituloTipografico");
    const info = await probeVideo(nodeExec, join(dir, "motion.mp4"));
    assert.equal(info.hasAudio, true); assert.equal(info.fps, 12); assert.ok(Math.abs(info.durationSec - 2) < 0.3);
    assert.equal(marcas.at(-1)?.f, 1); assert.match(marcas.at(-1)?.m ?? "", /Remotion \+ ffmpeg/);
    assert.ok(marcas.some((m) => m.f !== null && m.f > 0 && m.f < 0.9), "el progreso sale de la lectura de Remotion");
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("publicidad con Remotion y variantes: una tarjeta por formato", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ej-"));
  try {
    const llamadas = { n: 0, args: [] as string[][] };
    const e = ejecutoresMotion(contexto(dir), { buscarFuente: async () => "/f.ttf", detectarRemotion: async () => OK, lanzarRemotion: lanzadorSimulado(llamadas) })[TIPO_TRABAJO.publicidad];
    const { ctx } = ctxTrabajo(dir);
    const salidas = await e.ejecutar(fila({ herramienta: "publicidad", entrada: PUB, calidad: "borrador", motor: "remotion", variantes: true }), ctx);
    assert.deepEqual(salidas.map((s) => s.nombre), ["motion-9x16.mp4", "motion-1x1.mp4", "motion-16x9.mp4", "poster.png"]);
    assert.equal(llamadas.n, 3);
    assert.ok(llamadas.args.every((a) => a[3] === "TarjetaPublicitaria"));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("cancelar durante Remotion detiene el trabajo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ej-"));
  try {
    let en = false;
    const lanzar: Lanzador = (_c, _a, o) => new Promise((res) => { en = true; o.senal?.addEventListener("abort", () => res({ code: null, salida: "", cancelado: true, tiempoAgotado: false })); });
    const e = ejecutoresMotion(contexto(dir), { buscarFuente: async () => "/f.ttf", detectarRemotion: async () => OK, lanzarRemotion: lanzar })[TIPO_TRABAJO.creativa];
    const c = new AbortController();
    const { ctx } = ctxTrabajo(dir, c.signal);
    const p = e.ejecutar(fila({ herramienta: "creativa", entrada: CREATIVA, calidad: "borrador", motor: "remotion" }), ctx);
    await esperarCondicion("Remotion en curso", async () => en);
    c.abort();
    await assert.rejects(p, /cancelado/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("el motor ffmpeg por defecto sigue produciendo el mismo MP4 (render real, sin Remotion)", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-ej-"));
  try {
    let detecciones = 0;
    const e = ejecutoresMotion(contexto(dir), { buscarFuente: async () => (await import("../../lib/lab/motion/render.ts")).findFont(nodeExec), detectarRemotion: async () => { detecciones++; return NO; } })[TIPO_TRABAJO.creativa];
    const { ctx, marcas } = ctxTrabajo(dir);
    const salidas = await e.ejecutar(fila({ herramienta: "creativa", entrada: { ...CREATIVA, duracionSec: 1 }, calidad: "borrador" }), ctx);
    assert.deepEqual(salidas.map((s) => s.nombre), ["motion.mp4", "poster.png"]);
    assert.equal(detecciones, 0, "ni siquiera se consulta Remotion");
    assert.equal(marcas.at(-1)?.m, "Terminado");
  } finally { await rm(dir, { recursive: true, force: true }); }
});
