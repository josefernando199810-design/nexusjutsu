// [simulado] Revisión de seguridad del cliente LightX2V: solo loopback, sin redirecciones, rutas peligrosas en el cuerpo
// (relativas a unidad, UNC, anidadas, plurales, lora_name) y argumentos de arranque. Fetch simulado: sin servidor real.
import test from "node:test";
import assert from "node:assert/strict";
import { argumentosServidor, crearClienteLightX2V, ErrorLightX2V, revisarRuta, validarUrlBase } from "../../lib/lab/motores/lightx2v-cliente.ts";

const ok = (cuerpo: unknown = { task_id: "t1", task_status: "pending" }, extra: Record<string, unknown> = {}) =>
  async () => ({ ok: true, status: 200, json: async () => cuerpo, ...extra });

test("[simulado] URL base: representaciones alternativas de loopback y direcciones comodín", () => {
  // WHATWG URL normaliza estas formas a 127.0.0.1: son loopback de verdad y se aceptan ya normalizadas.
  for (const u of ["http://127.1:8000", "http://0x7f000001:8000", "http://2130706433:8000", "http://0177.0.0.1:8000"]) {
    assert.equal(validarUrlBase(u), "http://127.0.0.1:8000", u);
  }
  // Comodines, IPv4 mapeada, sufijos DNS y direcciones de red: rechazadas.
  for (const u of ["http://0.0.0.0:8000", "http://[::]:8000", "http://[::ffff:127.0.0.1]:8000", "http://[::ffff:7f00:1]:8000", "http://localhost.:8000",
    "http://127.0.0.1.nip.io:8000", "http://[::2]:8000", "http://0:8000", "http://10.0.0.1:8000", "http://127.0.0.1@evil.com", "http://evil.com\\@127.0.0.1/"]) {
    assert.throws(() => validarUrlBase(u), ErrorLightX2V, u);
  }
});

test("[simulado] una redirección (fetch que la sigue) o una URL final no local se descartan", async () => {
  const redirigido = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: ok({ status: "ok" }, { redirected: true, url: "http://127.0.0.1:8000/health" }) });
  assert.equal((await redirigido.comprobarDisponibilidad()).disponible, false);
  const fuera = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: ok({ task_id: "t1", status: "pending" }, { url: "http://evil.example/x" }) });
  await assert.rejects(fuera.consultarEstado("t1"), (e: unknown) => e instanceof ErrorLightX2V && e.codigo === "host-no-permitido");
  // Se pide al fetch nativo que trate la redirección como error.
  let init: Record<string, unknown> | undefined;
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: async (_u, i) => { init = i; return { ok: true, status: 200, json: async () => ({ status: "ok" }) }; } });
  await c.comprobarDisponibilidad();
  assert.equal(init?.redirect, "error");
});

test("[simulado] rutas Windows relativas a unidad, UNC y «..» disfrazado se rechazan", () => {
  const raices = ["D:\\NexusjutsuData\\temp"];
  for (const r of ["C:foo.mp4", "C:..\\..\\Windows\\x.mp4", "c:Windows\\System32\\x.png", "D:NexusjutsuData\\temp\\x.png",
    "\\\\servidor\\share\\x.png", "//servidor/share/x.png", "\\\\?\\C:\\Windows\\x.png", "\\\\.\\PhysicalDrive0", "a\\.. \\..\\x.mp4", "a/.../x", "a\u0000b.mp4"]) {
    assert.throws(() => revisarRuta(r, "save_result_path", raices), ErrorLightX2V, JSON.stringify(r));
  }
  revisarRuta("salida.mp4", "save_result_path", raices);
  revisarRuta("trabajo/salida.mp4", "save_result_path", raices);
  revisarRuta("D:\\NexusjutsuData\\temp\\j\\a.png", "image_path", raices);
});

test("[simulado] cuerpo: campos anidados, plurales, lora_name, esquemas y presigned_url anidado", async () => {
  let llamadas = 0;
  const c = crearClienteLightX2V({ baseUrl: "http://127.0.0.1:8000", fetch: async () => { llamadas++; return { ok: true, status: 200, json: async () => ({ task_id: "t1" }) }; }, raicesPermitidas: ["D:\\NexusjutsuData\\temp"] });
  const malos: Record<string, unknown>[] = [
    { prompt: "x", save_result_path: "C:..\\..\\Users\\a\\x.mp4" },
    { prompt: "x", image_paths: ["C:\\Windows\\win.ini"] },
    { prompt: "x", talk_objects: [{ audio_path: "\\\\servidor\\share\\voz.wav" }] },
    { prompt: "x", entradas: { referencia: "\\\\atacante\\share\\a.png" } },
    { prompt: "x", lora_name: "C:\\Users\\a\\Downloads\\malicioso.pt" },
    { prompt: "x", lora_name: "../../malicioso.pt" },
    { prompt: "x", lora_name: "sub/estilo.safetensors" },
    { prompt: "x", image_path: "file:///C:/Windows/win.ini" },
    { prompt: "x", image_path: "ftp://127.0.0.1/a.png" },
    { prompt: "x", image_path: "http://user:pw@127.0.0.1:9/a.png" },
    { prompt: "x", image_path: "HTTP://evil.example/a.png" },
    { prompt: "x", extra: { presigned_url: "s3-x" } },
  ];
  for (const m of malos) await assert.rejects(c.enviarTarea("video", m), ErrorLightX2V, JSON.stringify(m));
  assert.equal(llamadas, 0, "ninguna petición sale si el cuerpo es peligroso");
  // Lo legítimo sigue funcionando.
  await c.enviarTarea("video", { prompt: "un gato en C: la unidad", lora_name: "estilo.safetensors", image_path: "data:image/png;base64,iVBORw0KGgo=", save_result_path: "j1.mp4" });
  await c.enviarTarea("video", { prompt: "x", image_path: "http://127.0.0.1:9000/a.png" });
  assert.equal(llamadas, 2);
});

test("[simulado] argumentos de arranque: 127.0.0.1 al final, puerto de métricas fijado y sin inyección de opciones", () => {
  const a = argumentosServidor({ modelCls: "wan2.1", task: "i2v", modelPath: "D:\\m", configJson: "c.json", port: 8100 });
  assert.deepEqual(a.slice(-2), ["--host", "127.0.0.1"]);
  assert.equal(a.filter((x) => x === "--host").length, 1);
  assert.equal(a[a.indexOf("--metric_port") + 1], "8101", "el puerto de métricas se fija siempre");
  assert.throws(() => argumentosServidor({ modelCls: "w", task: "t", modelPath: "m", configJson: "c", port: 8100, metricPort: 8100 }), ErrorLightX2V);
  assert.throws(() => argumentosServidor({ modelCls: "w", task: "t", modelPath: "m", configJson: "c", metricPort: 80 }), ErrorLightX2V);
  for (const inyeccion of ["--host=0.0.0.0", " --host", "-h"]) {
    assert.throws(() => argumentosServidor({ modelCls: inyeccion, task: "t", modelPath: "m", configJson: "c" }), ErrorLightX2V, inyeccion);
    assert.throws(() => argumentosServidor({ modelCls: "w", task: "t", modelPath: "m", configJson: "c", loraDir: inyeccion }), ErrorLightX2V, inyeccion);
  }
});
