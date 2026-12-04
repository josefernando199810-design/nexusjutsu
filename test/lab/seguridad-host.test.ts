// Pruebas REALES (servidor HTTP en 127.0.0.1) de la protección contra DNS rebinding de lib/lab/app/servidor.ts (hallazgo X1).
import { test } from "node:test";
import assert from "node:assert/strict";
import { request } from "node:http";
import { crearAplicacion, hostPermitido } from "../../lib/lab/app/servidor.ts";

test("hostPermitido: solo loopback con el puerto propio", () => {
  assert.equal(hostPermitido("127.0.0.1:4600", 4600), true);
  assert.equal(hostPermitido("localhost:4600", 4600), true);
  assert.equal(hostPermitido("[::1]:4600", 4600), true);
  for (const h of ["evil.example:4600", "127.0.0.1:4601", "127.0.0.1.evil.example:4600", "", "localhost", "0.0.0.0:4600", undefined]) {
    assert.equal(hostPermitido(h as string | undefined, 4600), false, String(h));
  }
});

function pedir(puerto: number, host: string): Promise<number> {
  return new Promise((ok, mal) => {
    const r = request({ host: "127.0.0.1", port: puerto, path: "/bienvenida", headers: { host } }, (res) => { res.resume(); ok(res.statusCode ?? 0); });
    r.on("error", mal); r.end();
  });
}

test("el servidor rechaza con 421 un Host ajeno y atiende el Host loopback", async () => {
  const app = crearAplicacion({} as never, { registro: () => {} });
  const server = await app.escuchar(0);
  try {
    const dir = server.address();
    const puerto = typeof dir === "object" && dir ? dir.port : 0;
    assert.equal(await pedir(puerto, `atacante.example:${puerto}`), 421);
    assert.notEqual(await pedir(puerto, `127.0.0.1:${puerto}`), 421);
  } finally {
    await new Promise((ok) => server.close(ok));
  }
});
