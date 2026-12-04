// Pruebas SIMULADAS del cliente LightX2V: fetch falso, no hay servidor real.
import test from "node:test";
import assert from "node:assert/strict";
import { crearClienteLightX2V, ErrorLightX2V, RUTAS_LIGHTX2V } from "../../lib/lab/motores/lightx2v-cliente.ts";
import type { FetchLike } from "../../lib/lab/motores/lightx2v-cliente.ts";

type Llamada = { url: string; init?: Record<string, unknown> };
function falso(respuestas: Record<string, { status?: number; cuerpo: unknown }>) {
  const llamadas: Llamada[] = [];
  const f: FetchLike = async (url, init) => {
    llamadas.push({ url, init });
    const clave = `${init?.method} ${new URL(url).pathname}`;
    const r = respuestas[clave];
    if (!r) return { ok: false, status: 404, json: async () => ({}) };
    const status = r.status ?? 200;
    return { ok: status < 400, status, json: async () => r.cuerpo };
  };
  return { f, llamadas };
}

test("rechaza hosts que no son loopback", () => {
  const { f } = falso({});
  for (const u of ["http://192.168.1.5:8000", "http://example.com", "https://8.8.8.8", "http://127.0.0.1.evil.com", "http://user:pw@127.0.0.1", "ftp://127.0.0.1", "nada"]) {
    assert.throws(() => crearClienteLightX2V({ baseUrl: u, fetch: f }), ErrorLightX2V, u);
  }
  for (const u of ["http://127.0.0.1:8000", "http://localhost:8000", "http://[::1]:8000"]) {
    assert.doesNotThrow(() => crearClienteLightX2V({ baseUrl: u, fetch: f }), u);
  }
});

test("usa las rutas del servidor (verificadas en el código leído)", async () => {
  const { f, llamadas } = falso({
    "GET /health": { cuerpo: { status: "ok" } },
    "POST /v1/tasks/video/": { cuerpo: { task_id: "t-1", task_status: "pending", save_result_path: null } },
    "GET /v1/tasks/t-1/status": { cuerpo: { task_id: "t-1", status: "processing", error: null, error_type: "" } },
    "DELETE /v1/tasks/t-1": { cuerpo: { stop_status: "success", reason: "ok" } },
    "GET /v1/tasks/t-1/results": { cuerpo: { task_id: "t-1", results: [] } },
  });
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000/", fetch: f, raicesPermitidas: ["/tmp"] });
  assert.equal((await c.comprobarDisponibilidad()).disponible, true);
  const t = await c.enviarTarea("video", { prompt: "un gato", image_path: "/tmp/a.png" });
  assert.equal(t.task_id, "t-1");
  assert.equal((await c.consultarEstado("t-1")).status, "processing");
  assert.equal((await c.cancelar("t-1")).stop_status, "success");
  await c.listarResultados("t-1");
  assert.deepEqual(llamadas.map((l) => l.url), [
    "http://127.0.0.1:8000/health", "http://127.0.0.1:8000/v1/tasks/video/", "http://127.0.0.1:8000/v1/tasks/t-1/status",
    "http://127.0.0.1:8000/v1/tasks/t-1", "http://127.0.0.1:8000/v1/tasks/t-1/results",
  ]);
  assert.ok(llamadas.every((l) => l.init?.redirect === "error"));
  assert.equal(RUTAS_LIGHTX2V.tarea.imagen, "/v1/tasks/image/");
});

test("tiempo máximo: aunque el fetch ignore la señal, se corta", async () => {
  const colgado: FetchLike = () => new Promise(() => {});
  const c = crearClienteLightX2V({ baseUrl: "http://localhost:8000", fetch: colgado, timeoutMs: 20 });
  await assert.rejects(c.consultarEstado("t-1"), (e: unknown) => e instanceof ErrorLightX2V && e.codigo === "tiempo-agotado" && /20 ms/.test(e.message));
  const d = await c.comprobarDisponibilidad();
  assert.equal(d.disponible, false);
});

test("servidor caído o error HTTP: no disponible, y errores claros", async () => {
  const caido: FetchLike = async () => { throw new Error("ECONNREFUSED"); };
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: caido });
  const d = await c.comprobarDisponibilidad();
  assert.equal(d.disponible, false);
  assert.match(d.motivo, /LightX2V/);
  const { f } = falso({ "GET /v1/tasks/x1/status": { status: 404, cuerpo: {} } });
  const c2 = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: f });
  await assert.rejects(c2.consultarEstado("x1"), /HTTP 404/);
});

test("no envía datos fuera del equipo: URLs externas, presigned_url e ids raros", async () => {
  const { f, llamadas } = falso({ "POST /v1/tasks/video/": { cuerpo: { task_id: "a" } } });
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: f });
  await assert.rejects(c.enviarTarea("video", { image_path: "https://example.com/a.png" }), /URL externa/);
  await assert.rejects(c.enviarTarea("video", { listas: [{ x: "http://10.0.0.2/a" }] }), /URL externa/);
  await assert.rejects(c.enviarTarea("video", { presigned_url: "https://s3/x" }), /URL externa/);
  await assert.rejects(c.enviarTarea("video", { presigned_url: "s3-x" }), /presigned_url/);
  await assert.rejects(c.consultarEstado("../../etc"), /identificador/);
  assert.equal(llamadas.length, 0);
  await c.enviarTarea("video", { image_path: "http://127.0.0.1:9000/a.png" });
  assert.equal(llamadas.length, 1);
});

test("respuesta con estado desconocido se rechaza", async () => {
  const { f } = falso({ "GET /v1/tasks/t/status": { cuerpo: { status: "raro" } } });
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: f });
  await assert.rejects(c.consultarEstado("t"), /estado de tarea desconocido/);
});
