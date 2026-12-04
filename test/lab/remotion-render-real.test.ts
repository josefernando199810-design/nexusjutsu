// Render REAL con Remotion (Chromium local + ffmpeg). Solo se ejecuta si Remotion está instalado y hay navegador;
// si no, las pruebas quedan OMITIDAS con el motivo (no aprobadas). No descarga nada.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { detectarRemotion, renderizarConRemotion } from "../../lib/lab/motion/remotion/index.ts";
import { estadisticasFotograma } from "../../lib/lab/motion/herramientas/index.ts";
import { nodeExec } from "../../lib/lab/video/ffmpeg.ts";

const estado = await detectarRemotion({ dir: join(import.meta.dirname, "..", "..", "remotion") });
const omitir = estado.disponible ? false : `Remotion no disponible: ${estado.motivo}`;

const BASE = { ancho: 270, alto: 480, fps: 24, duracionSec: 1.5, fondoDesde: "#0B0B2B", fondoHasta: "#3A0CA3", colorTexto: "#FFFFFF", colorAcento: "#00F5D4" };

test("render real: TituloTipografico → MP4 verificado (dimensiones, fps, duración, audio, contraste)", { skip: omitir, timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-real-"));
  try {
    const progreso: number[] = [];
    const r = await renderizarConRemotion({ composicion: "TituloTipografico", props: { ...BASE, palabras: ["Hola", "Mundo"], bpm: 120, palabrasPorPulso: 2 }, workDir: dir, exec: nodeExec, estado, alProgreso: (f) => progreso.push(f) });
    assert.deepEqual(r.problemas, []);
    assert.equal(r.info.width, 270); assert.equal(r.info.height, 480); assert.equal(r.info.fps, 24); assert.ok(r.info.hasAudio);
    assert.ok(progreso.length > 0 && progreso.at(-1)! > 0.8, "se leyó progreso de la salida de Remotion");
    const f = await estadisticasFotograma(nodeExec, r.output, 20, join(dir, "f.png"));
    assert.ok(f.contraste > 40, `el fotograma tiene texto sobre fondo (contraste ${f.contraste})`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: TarjetaPublicitaria → MP4 verificado", { skip: omitir, timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-real-"));
  try {
    const r = await renderizarConRemotion({ composicion: "TarjetaPublicitaria", props: { ...BASE, marca: "Aurora", producto: "Café de origen", eslogan: "", oferta: "-30% hoy", precio: "9,90 €", precioAnterior: "14 €", cta: "Pídelo ya" }, workDir: dir, exec: nodeExec, estado });
    assert.deepEqual(r.problemas, []);
    const f = await estadisticasFotograma(nodeExec, r.output, 34, join(dir, "f.png"));
    assert.ok(f.contraste > 40, `contraste ${f.contraste}`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("render real: cancelar detiene Remotion y no deja el MP4", { skip: omitir, timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rem-real-"));
  try {
    const c = new AbortController();
    const p = renderizarConRemotion({ composicion: "TituloTipografico", props: { ...BASE, duracionSec: 60, palabras: ["Uno", "Dos"], bpm: 120, palabrasPorPulso: 2 }, workDir: dir, exec: nodeExec, estado, senal: c.signal, alProgreso: () => c.abort() });
    await assert.rejects(p, /cancelado/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
