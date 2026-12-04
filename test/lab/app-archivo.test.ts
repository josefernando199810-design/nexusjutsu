// servirArchivo (lib/lab/app/nucleo/archivo.ts): Range y envío en flujo. REAL: disco y HTTP real en 127.0.0.1.
import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { servirArchivo } from "../../lib/lab/app/nucleo/archivo.ts";
import { escribirRespuesta, peticionDesdeNode } from "../../lib/lab/app/nucleo/http.ts";

test("REAL HTTP: Range normal, sufijo, abierto, mal formado (200), fuera de rango (416), vacío y descarga", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-arch-"));
  const datos = Buffer.alloc(3 * 1024 * 1024 + 7); for (let i = 0; i < datos.length; i++) datos[i] = i % 251;
  await writeFile(join(dir, "v.mp4"), datos); await writeFile(join(dir, "vacio.mp4"), "");
  const srv = createServer((q, r) => { const p = peticionDesdeNode(q, new AbortController().signal); void servirArchivo(p, join(dir, p.query.get("f") ?? "v.mp4"), p.query.get("m") ?? "video/mp4", "v.mp4").then((x) => escribirRespuesta(r, x)); });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const base = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`;
  const pedir = (range?: string, q = "") => fetch(base + q, { headers: range ? { range } : {} });
  try {
    let r = await pedir("bytes=10-19");
    assert.equal(r.status, 206); assert.equal(r.headers.get("content-range"), `bytes 10-19/${datos.length}`);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), datos.subarray(10, 20));
    r = await pedir("bytes=-5"); assert.equal(r.status, 206); assert.deepEqual(Buffer.from(await r.arrayBuffer()), datos.subarray(datos.length - 5));
    r = await pedir("bytes=0-"); assert.equal(r.status, 206); assert.equal(Number(r.headers.get("content-length")), datos.length);
    assert.ok(Buffer.from(await r.arrayBuffer()).equals(datos), "el archivo entero llega íntegro en flujo");
    r = await pedir("bytes=5-2"); assert.equal(r.status, 200, "Range mal formado se ignora"); assert.equal((await r.arrayBuffer()).byteLength, datos.length);
    r = await pedir(`bytes=${datos.length}-`); assert.equal(r.status, 416); assert.equal(r.headers.get("content-range"), `bytes */${datos.length}`); assert.equal(r.headers.get("x-content-type-options"), "nosniff"); await r.arrayBuffer();
    r = await pedir(undefined, "?f=vacio.mp4"); assert.equal(r.status, 200); assert.equal((await r.arrayBuffer()).byteLength, 0);
    r = await pedir(undefined, "?m=application/json"); assert.match(r.headers.get("content-disposition")!, /^attachment/); await r.arrayBuffer();
    r = await pedir(undefined, "?f=no-existe.mp4"); assert.equal(r.status, 404); await r.arrayBuffer();
  } finally { srv.closeAllConnections(); srv.close(); }
});
