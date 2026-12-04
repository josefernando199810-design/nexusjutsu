// Pruebas de hash.ts con archivos sintéticos pequeños.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { autoV2, coincideAutoV2, hashParcial, sha256Archivo } from "../../lib/lab/modelos/hash.ts";
import { dirTemporal } from "./modelos-ayuda.ts";

let dir = "";
before(async () => { dir = await dirTemporal(); });
after(async () => { await rm(dir, { recursive: true, force: true }); });

describe("hash", () => {
  it("sha256 en streaming coincide con el de node y reporta progreso", async () => {
    const datos = Buffer.alloc(300_000, 7);
    const r = join(dir, "a.bin");
    await writeFile(r, datos);
    const vistos: number[] = [];
    const h = await sha256Archivo(r, { tamanoTrozo: 65536, onProgreso: (b, t) => { vistos.push(b); assert.equal(t, 300_000); } });
    assert.equal(h, createHash("sha256").update(datos).digest("hex"));
    assert.ok(vistos.length > 1);
    assert.equal(vistos.at(-1), 300_000);
  });

  it("se puede cancelar con AbortSignal", async () => {
    const r = join(dir, "b.bin");
    await writeFile(r, Buffer.alloc(400_000, 1));
    const ac = new AbortController();
    await assert.rejects(sha256Archivo(r, { tamanoTrozo: 65536, signal: ac.signal, onProgreso: () => ac.abort() }), (e: Error) => e.name === "AbortError");
    const ya = new AbortController();
    ya.abort();
    await assert.rejects(sha256Archivo(r, { signal: ya.signal }), /cancelado/);
  });

  it("el hash parcial detecta igualdad, se distingue por tamaño y no es el sha256", async () => {
    const base = Buffer.alloc(100_000, 3);
    const a = join(dir, "p1.bin"), b = join(dir, "p2.bin"), c = join(dir, "p3.bin");
    await writeFile(a, base);
    await writeFile(b, base);
    await writeFile(c, Buffer.concat([base, Buffer.from([1])]));
    const pa = await hashParcial(a, 1000), pb = await hashParcial(b, 1000), pc = await hashParcial(c, 1000);
    assert.equal(pa.huella, pb.huella);
    assert.notEqual(pa.huella, pc.huella);
    assert.match(pa.huella, /^parcial:/);
    assert.equal(pa.completo, false);
    // Limitación documentada: una diferencia en el centro NO se ve con el hash parcial.
    const d = Buffer.from(base);
    d[50_000] = 9;
    const dd = join(dir, "p4.bin");
    await writeFile(dd, d);
    assert.equal((await hashParcial(dd, 1000)).huella, pa.huella);
    assert.notEqual(await sha256Archivo(dd), await sha256Archivo(a));
  });

  it("AutoV2 son los 10 primeros caracteres del sha256 completo en mayúsculas", () => {
    const h = createHash("sha256").update("x").digest("hex");
    assert.equal(autoV2(h), h.slice(0, 10).toUpperCase());
    assert.equal(autoV2("abc"), null);
    assert.equal(coincideAutoV2(h, h.slice(0, 10)), true);
    assert.equal(coincideAutoV2(h, "0000000000"), false);
  });
});
