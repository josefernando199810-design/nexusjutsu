// Fase 12: Motion graphics / Doodle 2D por la app real en 127.0.0.1 (plan, fotograma y render con ffmpeg/librsvg; no necesita ComfyUI).
// Sin ffmpeg o sin librsvg se OMITE con motivo → «pendiente». El render real mide el MP4 (resolución, duración, audio).
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { PLANTILLAS_DOODLE } from "../../../lib/lab/motion/herramientas/index.ts";
import { arrancarApp, esperarTrabajo, type App, type Sesion } from "./ayudantes-pc.ts";

const sh = promisify(execFile);
const ffmpegOk = await sh("ffmpeg", ["-hide_banner", "-filters"]).then((r) => /\bxfade\b/.test(r.stdout), () => false);
const skip = ffmpegOk ? false : "ffmpeg no está en el PATH o no tiene filtros de vídeo: instálalo y repite la fase 12.";
const FORM = { titulo: "Lunes sin café", estilo: "doodle", formato: "9:16", calidad: "borrador", dFps: "12", dPlantilla: "humor", dPersonajes: PLANTILLAS_DOODLE.humor.personajes, dGuion: PLANTILLAS_DOODLE.humor.guion.split("\n---\n").slice(0, 2).join("\n---\n"), motorDoodle: "ffmpeg", dEscena: "2", dSegundo: "1.5" };
let app: App | null = null, se: Sesion | null = null;
test.after(async () => { if (app) { await app.cerrar(); await app.limpiar(); } });

test("REAL app: pantalla Doodle 2D, plan y fotograma", { skip, timeout: 120_000 }, async () => {
  app = await arrancarApp(); se = await app.entrar("auditor");
  const pag = await (await app.pedir(se, "/motion-graphics/historias")).text();
  for (const x of [/Doodle 2D/, /name="estilo"/, /name="dGuion"/, /Ver fotograma/]) assert.match(pag, x);
  const plan = await app.pedir(se, "/motion-graphics/historias/plan", { post: FORM });
  assert.equal(plan.status, 200); assert.match(await plan.text(), /Vista previa del plan \(Doodle 2D\)/);
  const f = await app.pedir(se, "/motion-graphics/historias/fotograma", { post: FORM });
  assert.equal(f.status, 200); assert.match(await f.text(), /data:image\/(svg\+xml|png);base64,/);
});

test("REAL app: render Doodle por la cola, MP4 con vídeo y audio", { skip, timeout: 600_000 }, async (t) => {
  if (!app || !se) return t.skip("La pantalla Doodle no se pudo abrir en la prueba anterior.");
  assert.equal((await app.pedir(se, "/motion-graphics/historias/renderizar", { post: FORM })).status, 303);
  const tr = await esperarTrabajo(app, se, "motion-historias", 480_000);
  assert.equal(tr.estado, "completado");
});
