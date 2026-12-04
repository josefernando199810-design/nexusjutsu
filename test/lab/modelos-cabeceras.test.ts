// Pruebas SINTÉTICAS de cabeceras.ts (archivos pequeños generados en un directorio temporal).
import assert from "node:assert/strict";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { leerCabecera } from "../../lib/lab/modelos/cabeceras.ts";
import { cadenaGguf, dirTemporal, escribirCabeceraCruda, escribirGguf, escribirSafetensors, kvCadena, kvU32, u32, u64 } from "./modelos-ayuda.ts";

let dir = "";
before(async () => { dir = await dirTemporal(); await mkdir(dir, { recursive: true }); });
after(async () => { await rm(dir, { recursive: true, force: true }); });

describe("safetensors", () => {
  it("lee tensores y __metadata__ solo de la cabecera", async () => {
    const ruta = join(dir, "a.safetensors");
    await escribirSafetensors(ruta, [{ nombre: "w", dtype: "F16", shape: [2, 3] }, { nombre: "b", dtype: "F32", shape: [4] }], { "modelspec.architecture": "x", ss_network_dim: "16" });
    const l = await leerCabecera(ruta);
    assert.equal(l.formato, "safetensors");
    if (l.formato !== "safetensors") return;
    assert.equal(l.tensores.length, 2);
    assert.deepEqual(l.tensores[0].shape, [2, 3]);
    assert.equal(l.metadata.ss_network_dim, "16");
  });

  it("rechaza una cabecera gigante declarada sin leerla", async () => {
    const ruta = join(dir, "gigante.safetensors");
    await escribirCabeceraCruda(ruta, 5_000_000_000n, Buffer.from("{}"));
    const l = await leerCabecera(ruta);
    assert.equal(l.formato, "invalido");
    if (l.formato === "invalido") assert.match(l.error, /demasiado grande/);
  });

  it("rechaza longitud mayor que el archivo, JSON roto y offsets fuera de rango", async () => {
    const a = join(dir, "corta.safetensors");
    await escribirCabeceraCruda(a, 5000n, Buffer.from("{}"));
    assert.equal((await leerCabecera(a)).formato, "invalido");
    const j = Buffer.from("{ no es json ");
    const b = join(dir, "rota.safetensors");
    await escribirCabeceraCruda(b, BigInt(j.length), j);
    const lb = await leerCabecera(b);
    assert.equal(lb.formato, "invalido");
    const o = Buffer.from(JSON.stringify({ t: { dtype: "F32", shape: [2], data_offsets: [0, 8000] } }));
    const c = join(dir, "offsets.safetensors");
    await escribirCabeceraCruda(c, BigInt(o.length), o);
    const lc = await leerCabecera(c);
    assert.equal(lc.formato, "invalido");
    if (lc.formato === "invalido") assert.match(lc.error, /truncado/);
  });

  it("archivo vacío o ilegible no lanza", async () => {
    const v = join(dir, "vacio.safetensors");
    await writeFile(v, "");
    assert.equal((await leerCabecera(v)).formato, "invalido");
    assert.equal((await leerCabecera(join(dir, "no-existe.safetensors"))).formato, "invalido");
  });
});

describe("GGUF", () => {
  it("lee un GGUF v3 mínimo con metadatos y tipos de tensor", async () => {
    const ruta = join(dir, "m.gguf");
    await escribirGguf(ruta, [kvCadena("general.architecture", "flux"), kvCadena("general.name", "Demo"), kvU32("general.file_type", 15)], [
      { nombre: "a.weight", dims: [64, 32], tipo: 12 }, { nombre: "b.weight", dims: [8], tipo: 30 },
    ]);
    const l = await leerCabecera(ruta);
    assert.equal(l.formato, "gguf");
    if (l.formato !== "gguf") return;
    assert.equal(l.version, 3);
    assert.equal(l.arquitectura, "flux");
    assert.equal(l.nombre, "Demo");
    assert.equal(l.cuantizacion, "Q4_K_M");
    assert.deepEqual(l.tensores.map((t) => t.tipo), ["Q4_K", "BF16"]);
  });

  it("muestrea arrays largos sin cargarlos y rechaza versión 1", async () => {
    const ruta = join(dir, "arr.gguf");
    const items = Array.from({ length: 1000 }, (_, i) => cadenaGguf(`tok${i}`));
    const arr = Buffer.concat([u32(8), u64(1000), ...items]);
    await escribirGguf(ruta, [{ clave: "tokenizer.ggml.tokens", tipo: 9, valor: arr }], []);
    const l = await leerCabecera(ruta);
    assert.equal(l.formato, "gguf");
    if (l.formato === "gguf") {
      const v = l.metadatos["tokenizer.ggml.tokens"] as { longitud: number; muestra: string[] };
      assert.equal(v.longitud, 1000);
      assert.equal(v.muestra.length, 16);
    }
    const v1 = join(dir, "v1.gguf");
    await escribirGguf(v1, [], [], 1);
    assert.equal((await leerCabecera(v1)).formato, "invalido");
  });

  it("rechaza cadenas, arrays y recuentos maliciosos", async () => {
    const cad = join(dir, "cadena.gguf");
    const malo = Buffer.concat([Buffer.from("GGUF"), u32(3), u64(0), u64(1), u64(4_000_000_000_000)]);
    await writeFile(cad, malo);
    assert.equal((await leerCabecera(cad)).formato, "invalido");
    const arr = join(dir, "bomba.gguf");
    await escribirGguf(arr, [{ clave: "x", tipo: 9, valor: Buffer.concat([u32(4), u64(40_000_000_000)]) }], []);
    assert.equal((await leerCabecera(arr)).formato, "invalido");
    const n = join(dir, "recuentos.gguf");
    await writeFile(n, Buffer.concat([Buffer.from("GGUF"), u32(3), u64(90_000_000), u64(10)]));
    assert.equal((await leerCabecera(n)).formato, "invalido");
    const trunc = join(dir, "trunc.gguf");
    await writeFile(trunc, Buffer.concat([Buffer.from("GGUF"), u32(3), u64(5), u64(0)]));
    assert.equal((await leerCabecera(trunc)).formato, "invalido");
  });
});

describe("formatos inseguros", () => {
  it("marca ZIP/pickle por firma, sin deserializar, aunque la extensión engañe", async () => {
    const zip = join(dir, "falso.safetensors");
    await writeFile(zip, Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(100)]));
    const l = await leerCabecera(zip);
    assert.equal(l.formato, "formato-inseguro");
    if (l.formato === "formato-inseguro") { assert.equal(l.deteccion, "zip-pickle"); assert.match(l.aviso, /inseguro/); }
    const pk = join(dir, "modelo.pt");
    await writeFile(pk, Buffer.from([0x80, 0x02, 0x8a, 0x0a, 0x6c, 0xfc, 0x9c, 0x46, 0xf9, 0x20]));
    const l2 = await leerCabecera(pk);
    assert.equal(l2.formato, "formato-inseguro");
    if (l2.formato === "formato-inseguro") assert.equal(l2.deteccion, "pickle");
  });

  it("una extensión pickle con firma irreconocible también se marca insegura; .txt queda desconocido", async () => {
    const x = join(dir, "raro.ckpt");
    await writeFile(x, "contenido cualquiera");
    const l = await leerCabecera(x);
    assert.equal(l.formato, "formato-inseguro");
    if (l.formato === "formato-inseguro") assert.equal(l.deteccion, "extension");
    const t = join(dir, "nota.txt");
    await writeFile(t, "hola mundo, esto no es un modelo");
    assert.equal((await leerCabecera(t)).formato, "desconocido");
  });
});
