// Comprobación del motor con un servidor de chat local que acepta la conexión y nunca responde: `estado()` no debe colgarse
// (si se colgaba, se colgaba cada petición autenticada). REAL: servidor HTTP en 127.0.0.1:0; sin ComfyUI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { crearMotor } from "../../lib/lab/app/nucleo/motor.ts";

test("estado() termina con el servidor de chat colgado y explica que no responde", async () => {
  const colgadas: import("node:http").ServerResponse[] = [];
  const srv = createServer((_req, res) => { colgadas.push(res); }); // acepta y nunca contesta
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const puerto = (srv.address() as { port: number }).port;
  try {
    const m = crearMotor({ ajustes: async () => ({ comfyUrl: "http://127.0.0.1:1", llmUrl: `http://127.0.0.1:${puerto}`, llmModelo: null }), exec: async () => ({ stdout: "", stderr: "", code: 1 }), cacheMs: 0 });
    const t0 = Date.now();
    const e = await m.estado();
    assert.ok(Date.now() - t0 < 6000, `tardó ${Date.now() - t0} ms`);
    assert.equal(e.llm.ok, false);
  } finally { for (const r of colgadas) r.destroy(); srv.close(); }
});
