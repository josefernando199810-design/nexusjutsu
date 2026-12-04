// Pruebas SIMULADAS: métricas construidas a mano; umbrales iniciales sin calibrar.
import test from "node:test";
import assert from "node:assert/strict";
import { evaluarFragmento, evaluarVideo, ESTADO_NO_EVALUADO, TIPOS_REQUIEREN_MODELO, UMBRALES_INICIALES } from "../../lib/lab/calidad/evaluar.ts";
import type { MetricasCrudas } from "../../lib/lab/calidad/metricas-ffmpeg.ts";
import type { Exec } from "../../lib/lab/video/ffmpeg.ts";

const ESP = { fps: 25, fotogramas: 125 };
function vacias(): MetricasCrudas {
  return { negro: [], congelado: [], escenas: [], brillo: [], idet: null, erroresDecodificacion: [], fotogramas: { leidos: 125, declarados: 125 }, similitud: null, noDisponibles: [] };
}

test("[simulado] fragmento limpio: aprobado, 100 puntos y detectores de modelo NO evaluados", () => {
  const r = evaluarFragmento("f1", vacias(), ESP);
  assert.equal(r.puntuacion, 100);
  assert.equal(r.aprobadoAutomatico, true);
  assert.deepEqual(r.defectos, []);
  assert.deepEqual(r.noEvaluados.map((d) => d.tipo), [...TIPOS_REQUIEREN_MODELO]);
  assert.ok(r.noEvaluados.every((d) => d.estado === ESTADO_NO_EVALUADO));
  assert.ok(r.resumen.some((l) => l.includes("NO garantiza")));
});

test("[simulado] negro, congelado, dañado y duración incorrecta con severidad e intervalo", () => {
  const m = vacias();
  m.negro = [{ desde: 1, hasta: 1.8 }, { desde: 3, hasta: 3.05 }];
  m.congelado = [{ desde: 2, hasta: 2.6 }, { desde: 3, hasta: null }];
  m.erroresDecodificacion = ["[h264 @ 0x1] error while decoding MB 1 2"];
  m.fotogramas = { leidos: 100, declarados: 125 };
  const r = evaluarFragmento("f2", m, ESP);
  const tipos = r.defectos.map((d) => d.tipo);
  assert.equal(tipos.filter((t) => t === "negro").length, 1); // el de 0,05 s se ignora
  assert.deepEqual(r.defectos.find((d) => d.tipo === "negro"), { tipo: "negro", severidad: "grave", desde: 1, hasta: 1.8, detalle: "Tramo negro de 0.80 s." });
  const cong = r.defectos.filter((d) => d.tipo === "congelado");
  assert.equal(cong.length, 2);
  assert.equal(cong[1].hasta, 5); // sin cierre: hasta el final (125/25 s)
  assert.equal(cong[1].severidad, "grave");
  assert.ok(tipos.includes("danado"));
  assert.ok(tipos.includes("duracion-incorrecta"));
  assert.equal(r.aprobadoAutomatico, false);
  assert.ok(r.puntuacion < 40);
});

test("[simulado] los cortes de escena esperados no son defecto; los demás sí", () => {
  const m = vacias();
  m.escenas = [{ fotograma: 50, t: 2 }, { fotograma: 90, t: 3.6 }];
  const r = evaluarFragmento("f3", m, { ...ESP, cortesEsperados: [2.05] });
  assert.deepEqual(r.defectos.map((d) => [d.tipo, d.desde]), [["corte-escena-inesperado", 3.6]]);
});

test("[simulado] parpadeo y salto; un salto en un corte de escena no se duplica", () => {
  const m = vacias();
  const y = new Array(30).fill(100);
  y[10] = 130; y[28] = 70;
  const ydif = new Array(30).fill(1);
  ydif[25] = 80;
  m.brillo = y.map((v, i) => ({ fotograma: i, t: i * 0.04, yavg: v, ydif: i === 0 ? 0 : ydif[i] }));
  const r = evaluarFragmento("f4", m, ESP);
  assert.equal(r.defectos.filter((d) => d.tipo === "parpadeo").length, 2);
  assert.equal(r.defectos.filter((d) => d.tipo === "salto").length, 1);
  m.escenas = [{ fotograma: 25, t: 1 }];
  const r2 = evaluarFragmento("f4", m, ESP);
  assert.equal(r2.defectos.filter((d) => d.tipo === "salto").length, 0);
  assert.equal(r2.defectos.filter((d) => d.tipo === "corte-escena-inesperado").length, 1);
});

test("[simulado] medidas no disponibles impiden aprobar y quedan en el informe", () => {
  const m = vacias(); m.noDisponibles = ["congelado (código de salida 1)"];
  const r = evaluarFragmento("f5", m, ESP);
  assert.equal(r.aprobadoAutomatico, false);
  assert.deepEqual(r.medidasNoDisponibles, ["congelado (código de salida 1)"]);
  assert.ok(r.resumen.some((l) => l.includes("incompleto")));
});

test("[simulado] umbrales configurables y validación de esperado", () => {
  const m = vacias(); m.negro = [{ desde: 0, hasta: 0.3 }];
  assert.equal(evaluarFragmento("a", m, ESP).defectos.length, 1);
  assert.equal(evaluarFragmento("a", m, ESP, { ...UMBRALES_INICIALES, negroMinSeg: 1 }).defectos.length, 0);
  assert.throws(() => evaluarFragmento("a", m, { fps: 0, fotogramas: 10 }), /positivos/);
});

test("[simulado] evaluarVideo con ejecutor inyectado", async () => {
  const exec: Exec = async (cmd, args) => {
    const s = args.join(" ");
    if (cmd === "ffprobe") return { stdout: JSON.stringify({ streams: [{ nb_read_frames: "125", nb_frames: "125" }] }), stderr: "", code: 0 };
    if (s.includes("blackdetect")) return { stdout: "", stderr: "[blackdetect @ 0x1] black_start:0 black_end:1 black_duration:1", code: 0 };
    return { stdout: "", stderr: "", code: 0 };
  };
  const r = await evaluarVideo(exec, "f6", "/v/a.mp4", ESP);
  assert.equal(r.defectos.length, 1);
  assert.equal(r.defectos[0].tipo, "negro");
});
