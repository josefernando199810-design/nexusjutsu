// [simulado] Endurecimiento del cliente LightX2V: campos de ruta (save_result_path/image_path) y arranque solo en loopback.
import { test } from "node:test";
import assert from "node:assert/strict";
import { argumentosServidor, crearClienteLightX2V, ErrorLightX2V, revisarRuta } from "../../lib/lab/motores/lightx2v-cliente.ts";

const fetchOk = async () => ({ ok: true, status: 200, json: async () => ({ task_id: "t1", task_status: "pending", save_result_path: "x.mp4" }), text: async () => "" });

test("[simulado] rutas con .. o absolutas fuera de las raíces se rechazan", () => {
  assert.throws(() => revisarRuta("../../Windows/x.mp4", "save_result_path", []), ErrorLightX2V);
  assert.throws(() => revisarRuta("C:\\Windows\\System32\\x.mp4", "save_result_path", ["D:\\NexusjutsuData\\temp"]), ErrorLightX2V);
  assert.throws(() => revisarRuta("/etc/passwd", "image_path", ["/datos"]), ErrorLightX2V);
  assert.throws(() => revisarRuta("D:\\NexusjutsuDataX\\a.png", "image_path", ["D:\\NexusjutsuData"]), ErrorLightX2V);
  revisarRuta("D:\\NexusjutsuData\\temp\\job1\\in.png", "image_path", ["d:/nexusjutsudata/temp"]);
  revisarRuta("salida.mp4", "save_result_path", []);
});

test("[simulado] enviarTarea aplica la revisión de rutas antes de cualquier petición", async () => {
  let llamadas = 0;
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: async () => { llamadas++; return fetchOk(); }, raicesPermitidas: ["D:\\NexusjutsuData\\temp"] } as never);
  await assert.rejects(() => c.enviarTarea("video", { prompt: "x", save_result_path: "C:\\Users\\a\\x.mp4" }), /fuera de las carpetas permitidas/);
  await assert.rejects(() => c.enviarTarea("video", { prompt: "x", image_path: "..\\..\\secreto.png" }), /«\.\.»/);
  assert.equal(llamadas, 0);
  const r = await c.enviarTarea("video", { prompt: "x", image_path: "D:\\NexusjutsuData\\temp\\j\\a.png", save_result_path: "j.mp4" });
  assert.equal(r.task_id, "t1");
});

test("[simulado] argumentos de arranque fuerzan 127.0.0.1 y cola de 1", () => {
  const a = argumentosServidor({ modelCls: "wan2.1", task: "i2v", modelPath: "D:\\m", configJson: "c.json" });
  assert.equal(a[a.indexOf("--host") + 1], "127.0.0.1");
  assert.equal(a[a.indexOf("--max_queue_size") + 1], "1");
  assert.ok(!a.includes("0.0.0.0"));
  assert.throws(() => argumentosServidor({ modelCls: "w", task: "t", modelPath: "m", configJson: "c", port: 80 }));
});
