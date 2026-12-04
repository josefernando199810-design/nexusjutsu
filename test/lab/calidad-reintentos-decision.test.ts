// [real: ffmpeg] Informe de calidad con decisión, criterios, intentos y reintento selectivo (Prioridad 6).
// El gancho `reintentar` es un doble SIMULADO del motor (no hay GPU): genera el vídeo «reintentado» con ffmpeg real.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { informeCalidadVideo, vistaCalidad } from "../../lib/lab/app/ejecutores/calidad.ts";
import { criteriosDeInforme, decisionDeCalidad, planDeReintento } from "../../lib/lab/calidad/decision.ts";
import { decidirReintento, mejorIntento, type Intento } from "../../lib/lab/calidad/reintentos.ts";

let hayFfmpeg = true;
try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); } catch { hayFfmpeg = false; }
const skip = hayFfmpeg ? false : "ffmpeg no instalado";
const T = "testsrc2=size=320x240:rate=24:duration=";
function video(ruta: string, partes: string[]) {
  const ins = partes.flatMap((p) => ["-f", "lavfi", "-i", p]);
  execFileSync("ffmpeg", ["-y", "-v", "error", ...ins, "-filter_complex", `${partes.map((_, i) => `[${i}:v]`).join("")}concat=n=${partes.length}:v=1:a=0[v]`, "-map", "[v]", "-pix_fmt", "yuv420p", ruta]);
}
const NEGRO = "color=c=black:size=320x240:rate=24:duration=1";
const FIJO = "color=c=0x3080c0:size=320x240:rate=24:duration=1.5";
const nuevaCarpeta = () => mkdtemp(join(tmpdir(), "nx-calr-"));
const leer = async (dir: string) => JSON.parse(await readFile(join(dir, "informe-calidad.json"), "utf8"));

test("[real] vídeo correcto: aceptar, criterios medidos con puntuación y los de modelo «no evaluado» sin número", { skip }, async () => {
  const dir = await nuevaCarpeta();
  video(join(dir, "salida.mp4"), [T + "3"]);
  const r = await informeCalidadVideo(dir, "salida.mp4");
  const j = await leer(dir);
  assert.equal(j.decision.accion, "aceptar");
  assert.match(j.decision.motivo, /no se evaluaron \(requieren modelo\)/);
  assert.equal(j.estadoReintento, "no-necesario");
  assert.equal(r.decision?.plan, null);
  const medidos = j.criterios.filter((c: any) => c.evidencia === "medido-ffmpeg");
  const sinModelo = j.criterios.filter((c: any) => c.evidencia === "no-evaluado");
  assert.ok(medidos.length >= 5 && medidos.every((c: any) => c.puntuacion === 100));
  assert.deepEqual(sinModelo.map((c: any) => c.criterio).sort(), ["cara", "extremidades", "identidad", "personaje-ausente", "personaje-extra", "sincronia-labial"]);
  for (const c of sinModelo) { assert.equal(c.puntuacion, null); assert.match(c.detalle, /requiere modelo.*haría falta/); }
  assert.equal(j.intentos.length, 1);
  assert.equal(j.mejorIntento.numero, 1);
});

test("[real] tramo negro: se propone reintentar SOLO ese tramo; sin motor queda «pendiente de motor», no hecho", { skip }, async () => {
  const dir = await nuevaCarpeta();
  video(join(dir, "salida.mp4"), [T + "1", NEGRO, T + "1"]);
  const r = await informeCalidadVideo(dir, "salida.mp4");
  const j = await leer(dir);
  assert.equal(j.decision.accion, "reintentar-tramo");
  assert.equal(j.estadoReintento, "propuesto-pendiente-motor");
  assert.match(j.decision.motivo, /Reintento propuesto, pendiente de motor: aún no se ha ejecutado/);
  assert.equal(j.planReintento.alcance, "tramo");
  assert.equal(j.planReintento.mantenerCalidadPedida, true);
  const t = j.planReintento.tramos[0];
  assert.ok(t.desde > 0.5 && t.desde < 1 && t.hasta > 2 && t.hasta < 2.5, `tramo ${t.desde}–${t.hasta} alrededor de 1–2 s, no el vídeo entero`);
  assert.ok(t.tipos.includes("negro"));
  assert.equal(j.intentos.length, 1, "no se inventa ningún intento no ejecutado");
  assert.equal(r.decision?.accion, "reintentar-tramo");
});

test("[real] tramo congelado: reintento solo de ese tramo", { skip }, async () => {
  const dir = await nuevaCarpeta();
  video(join(dir, "salida.mp4"), [T + "1", FIJO, T + "1"]);
  await informeCalidadVideo(dir, "salida.mp4");
  const j = await leer(dir);
  assert.equal(j.decision.accion, "reintentar-tramo");
  assert.ok(j.planReintento.tramos[0].tipos.includes("congelado"));
  assert.ok(j.planReintento.tramos[0].desde > 0.5 && j.planReintento.tramos[0].hasta < 3);
});

test("[real] con motor simulado: el reintento se ejecuta, se registra y el mejor se conserva", { skip }, async () => {
  const dir = await nuevaCarpeta();
  video(join(dir, "salida.mp4"), [T + "1", NEGRO, T + "1"]);
  const planes: any[] = [];
  const reintentar = async (plan: any) => { planes.push(plan); video(join(dir, "intento2.mp4"), [T + "3"]); return { nombre: "intento2.mp4" }; };
  await informeCalidadVideo(dir, "salida.mp4", { reintentar, semillaInicial: 7 });
  const j = await leer(dir);
  assert.equal(planes.length, 1);
  assert.equal(planes[0].alcance, "tramo");
  assert.equal(j.estadoReintento, "ejecutado");
  assert.equal(j.decision.accion, "aceptar");
  assert.equal(j.intentos.length, 2);
  assert.equal(j.intentos[0].semilla, 7);
  assert.equal(j.intentos[1].parametros.alcance, "tramo");
  assert.equal(j.intentos[1].parametros.baseIntento, 1);
  assert.ok(j.intentos[1].semilla !== 7 && j.intentos[1].estrategia === "semilla-nueva-mas-solape");
  assert.equal(j.mejorIntento.numero, 2);
  assert.equal(j.mejorIntento.archivo, "intento2.mp4");
  assert.deepEqual(j.intentos.map((i: any) => i.esMejor), [false, true]);
});

test("[real] límite de intentos: nunca pasa de maxReintentos y, si todos son peores, se conserva el primero", { skip }, async () => {
  for (const max of [0, 1, 2]) {
    const dir = await nuevaCarpeta();
    video(join(dir, "salida.mp4"), [T + "1", NEGRO, T + "1"]);
    let llamadas = 0;
    // Peor que el original: dos tramos negros.
    const peor = async () => { llamadas++; video(join(dir, `p${llamadas}.mp4`), [NEGRO, T + "1", NEGRO, T + "1"]); return { nombre: `p${llamadas}.mp4` }; };
    await informeCalidadVideo(dir, "salida.mp4", { reintentar: peor, maxReintentos: max });
    const j = await leer(dir);
    assert.equal(llamadas, max, `max=${max}`);
    assert.equal(j.intentos.length, 1 + max);
    assert.equal(j.mejorIntento.numero, 1, "no se sustituye el original por un intento peor");
    assert.equal(j.decision.accion, "revision-usuario");
    assert.match(j.decision.motivo, /agotaron los reintentos|conserva el mejor/);
    assert.equal(j.limiteReintentos, max);
  }
});

test("[real] el informe no contiene rutas absolutas ni del sistema", { skip }, async () => {
  const dir = await nuevaCarpeta();
  video(join(dir, "salida.mp4"), [T + "1", NEGRO, T + "1"]);
  await informeCalidadVideo(dir, "salida.mp4", { reintentar: async () => { throw new Error(`fallo en ${join(dir, "salida.mp4")} y ${dir}`); } });
  const txt = await readFile(join(dir, "informe-calidad.json"), "utf8");
  assert.ok(!txt.includes(dir) && !txt.includes(tmpdir()), "sin ruta del servidor");
  assert.ok(!/(^|[^\w])\/(tmp|home|root|var|usr)\//.test(txt) && !/[A-Za-z]:\\/.test(txt));
  const j = JSON.parse(txt);
  assert.equal(j.estadoReintento, "no-realizado");
  assert.match(j.decision.motivo, /El motor no pudo ejecutar el reintento/);
  assert.equal(j.intentos.length, 1);
  await assert.rejects(informeCalidadVideo(dir, "salida.mp4", { maxReintentos: -1 }), /maxReintentos/);
  await assert.rejects(informeCalidadVideo(dir, "salida.mp4", { reintentar: async () => ({ nombre: "../x.mp4" }), maxReintentos: 1 }).then(async () => { throw new Error("no debía lanzar"); }), /no debía lanzar/);
  assert.equal((await leer(dir)).estadoReintento, "no-realizado", "un nombre fuera de la carpeta no se acepta");
});

test("[simulado] vídeo ilegible: sin puntuaciones inventadas, revisión del usuario y criterios «no evaluado»", async () => {
  const dir = await nuevaCarpeta();
  await writeFile(join(dir, "salida.mp4"), "no es un vídeo");
  const exec = async () => ({ code: 1, stdout: "", stderr: "Invalid data" });
  const r = await informeCalidadVideo(dir, "salida.mp4", { exec: exec as never });
  assert.equal(r.informe, null);
  const j = await leer(dir);
  assert.equal(j.decision.accion, "revision-usuario");
  assert.ok(j.criterios.every((c: any) => c.evidencia === "no-evaluado" && c.puntuacion === null));
  assert.equal(j.mejorIntento, null);
  assert.deepEqual(j.intentos, []);
});

test("[simulado] mejorIntento y decisión con informes reales: no baja la calidad y planDeReintento solo para «reintentar»", { skip }, async () => {
  const dir = await nuevaCarpeta();
  video(join(dir, "a.mp4"), [T + "1", NEGRO, T + "1"]);
  video(join(dir, "b.mp4"), [T + "3"]);
  const ia = await informeCalidadVideo(dir, "a.mp4"), ib = await informeCalidadVideo(dir, "b.mp4");
  const mal: Intento = { numero: 1, semilla: 1, estrategia: "x", informe: ia.informe! }, bien: Intento = { numero: 2, semilla: 2, estrategia: "y", informe: ib.informe! };
  assert.equal(mejorIntento([mal, bien]).numero, 2);
  assert.equal(mejorIntento([bien, mal]).numero, 2, "aunque el último sea peor, gana el mejor");
  assert.equal(planDeReintento(decidirReintento([bien])), null);
  assert.equal(decisionDeCalidad([bien, mal]).accion, "aceptar");
  assert.equal(decisionDeCalidad([bien, mal]).conservar, 2);
  const p = planDeReintento(decidirReintento([mal]))!;
  assert.equal(p.mantenerCalidadPedida, true);
  assert.equal(p.baseIntento, 1);
  const c = criteriosDeInforme(ia.informe);
  assert.ok(c.find((x) => x.criterio === "negro")!.puntuacion! < 100);
  assert.equal(c.find((x) => x.criterio === "cara")!.puntuacion, null);
  assert.equal(vistaCalidad("{no json"), null);
  assert.equal(vistaCalidad(JSON.stringify({ decision: { accion: "hackeo" } })), null);
});
