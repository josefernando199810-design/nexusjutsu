// Bloque I — LightX2V: rutas y argumentos de arranque contrastados con ModelTC/LightX2V commit 0e5e721 (código leído, no ejecutado).
// SIMULADO: no hay servidor LightX2V; el fetch es falso.
import test from "node:test";
import assert from "node:assert/strict";
import { argumentosServidor, crearClienteLightX2V, RUTAS_LIGHTX2V } from "../../lib/lab/motores/lightx2v-cliente.ts";

test("rutas fijas del servidor (router.py, tasks/*.py, service_routes.py, files.py, openai_images.py)", () => {
  assert.equal(RUTAS_LIGHTX2V.salud, "/health");
  assert.equal(RUTAS_LIGHTX2V.tarea.imagen, "/v1/tasks/image/");
  assert.equal(RUTAS_LIGHTX2V.tarea.video, "/v1/tasks/video/");
  assert.equal(RUTAS_LIGHTX2V.tarea.generica, "/v1/tasks/");
  assert.equal(RUTAS_LIGHTX2V.sincrona.generica, "/v1/tasks/sync");
  assert.equal(RUTAS_LIGHTX2V.sincrona.imagen, "/v1/tasks/image/sync");
  assert.equal(RUTAS_LIGHTX2V.imagenesOpenAI.generar, "/v1/images/generations");
  assert.equal(RUTAS_LIGHTX2V.imagenesOpenAI.editar, "/v1/images/edits");
  assert.equal(RUTAS_LIGHTX2V.cancelarTodas, "/v1/tasks/all/running");
  assert.equal(RUTAS_LIGHTX2V.estado("a"), "/v1/tasks/a/status");
  assert.equal(RUTAS_LIGHTX2V.resultado("a"), "/v1/tasks/a/result");
  assert.equal(RUTAS_LIGHTX2V.resultados("a"), "/v1/tasks/a/results");
  assert.equal(RUTAS_LIGHTX2V.resultadoNombrado("a", "x y.png"), "/v1/tasks/a/results/x%20y.png");
  assert.equal(RUTAS_LIGHTX2V.descarga("d/e f.mp4"), "/v1/files/download/d/e%20f.mp4");
  assert.equal(RUTAS_LIGHTX2V.cancelar("a"), "/v1/tasks/a");
});

test("arranque: --task es opcional y --model-variant lleva guion; 127.0.0.1 siempre al final", () => {
  const sin = argumentosServidor({ modelCls: "z_image", modelPath: "m", configJson: "c.json" });
  assert.ok(!sin.includes("--task"));
  assert.deepEqual(sin.slice(-2), ["--host", "127.0.0.1"]);
  const con = argumentosServidor({ modelCls: "wan2.1", task: "i2v", modelVariant: "ref2av", modelPath: "m", configJson: "c.json" });
  assert.equal(con[con.indexOf("--task") + 1], "i2v");
  assert.equal(con[con.indexOf("--model-variant") + 1], "ref2av");
  assert.ok(!con.includes("--model_variant"));
  assert.throws(() => argumentosServidor({ modelCls: "w", modelVariant: "--host=0.0.0.0", modelPath: "m", configJson: "c" }));
});

test("el cliente sigue usando las rutas y no sale de loopback", async () => {
  const urls: string[] = [];
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: async (u: string) => { urls.push(u); return { ok: true, status: 200, json: async () => ({ status: "ok" }), text: async () => "" }; } } as never);
  await c.comprobarDisponibilidad();
  assert.match(urls[0], /^http:\/\/127\.0\.0\.1:8000\/health$/);
  assert.throws(() => crearClienteLightX2V({ baseUrl: "http://192.168.1.5:8000", fetch: async () => ({}) } as never));
});
