// Fase 9: secuencia cinematográfica REAL (7 imágenes → mejora a Ultra → secuencia-video) por la app de laboratorio en 127.0.0.1 con ComfyUI real.
// Sin ComfyUI se OMITE con motivo → la auditoría la marca «pendiente». Los tres pasos comparten estado (la secuencia creada en el primero).
import test from "node:test";
import assert from "node:assert/strict";
import { leer } from "../../../lib/lab/secuencia/almacen.ts";
import { esperarCondicion } from "../ayudantes/esperar.ts";
import { COMFY_URL, MOTIVO_SIN_COMFY, arrancarApp, esperarTrabajo, motorVivo, type App, type Sesion } from "./ayudantes-pc.ts";

const vivo = await motorVivo(COMFY_URL, "/system_stats");
const skip = vivo ? false : MOTIVO_SIN_COMFY;
const BASE = "/secuencia-cinematografica";
let app: App | null = null, ana: Sesion | null = null, id = "";
const MAX = 60 * 60_000;

test.after(async () => { if (app) { await app.cerrar(); await app.limpiar(); } });

test("REAL ComfyUI: crear secuencia y generar 7 imágenes", { skip, timeout: MAX + 60_000 }, async () => {
  app = await arrancarApp({ comfyUrl: COMFY_URL });
  ana = await app.entrar("auditor");
  const r = await app.pedir(ana, BASE, { post: { titulo: "Auditoría", prompt: "Un faro en la tormenta y su guardián", cantidad: "7", aspecto: "16:9", estilo: "Auto" } });
  assert.equal(r.status, 303);
  id = /\/secuencia-cinematografica\/([\w-]+)$/.exec(r.headers.get("location") ?? "")?.[1] ?? "";
  assert.ok(id, "no se creó la secuencia");
  assert.equal((await app.pedir(ana, `${BASE}/${id}/generar`, { post: { calidad: "Normal" } })).status, 303);
  const s = await esperarCondicion("7 imágenes generadas", async () => { const x = (await leer(app!.datos, ana!.id, id))!; return x.escenas.length === 7 && x.escenas.every((e) => e.versiones.length > 0) ? x : null; }, MAX, 2000);
  assert.equal(s.escenas.length, 7);
});

test("REAL ComfyUI: mejora a Ultra", { skip, timeout: MAX + 60_000 }, async (t) => {
  if (!id) return t.skip("La generación previa no se completó.");
  const antes = (await leer(app!.datos, ana!.id, id))!.escenas.map((e) => e.versiones.length);
  assert.equal((await app!.pedir(ana, `${BASE}/${id}/mejorar`, { post: { calidad: "Ultra" } })).status, 303);
  await esperarCondicion("mejora a Ultra", async () => { const x = (await leer(app!.datos, ana!.id, id))!; return x.escenas.every((e, i) => e.versiones.length > antes[i]) ? x : null; }, MAX, 2000);
});

test("REAL ComfyUI: secuencia-video (montaje) sobre las escenas", { skip, timeout: MAX + 60_000 }, async (t) => {
  if (!id) return t.skip("La generación previa no se completó.");
  const s = (await leer(app!.datos, ana!.id, id))!;
  const post: Record<string, string> = { duracionGeneral: "2", transicion: "corte", transicionS: "0.5", movimiento: "ninguno", intensidad: "0.3", color: "ninguno", resolucion: "720p", aspectoVideo: "16:9", fps: "24", motor: "ffmpeg" };
  for (const e of s.escenas) post[`inc_${e.id}`] = "on";
  const r = await app!.pedir(ana, `${BASE}/${id}/montaje`, { post });
  assert.equal(r.status, 303);
  await esperarTrabajo(app!, ana!, "secuencia-video", MAX);
});
