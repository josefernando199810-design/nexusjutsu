// [sintético] Revisión de seguridad de lectores de cabecera (safetensors/GGUF), hash e inventario: cabeceras maliciosas,
// tuberías (FIFO) que colgarían la lectura, metadatos anidados que desbordan la pila y enlaces que salen de las raíces.
// Los casos FIFO/enlaces solo se ejecutan en POSIX (en Windows no hay mkfifo; las uniones NTFS no se prueban aquí).
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { leerCabeceraSafetensors } from "../../lib/lab/importador/safetensors.ts";
import { leerCabeceraGguf } from "../../lib/lab/importador/gguf.ts";
import { clasificarArchivo } from "../../lib/lab/importador/clasificar.ts";
import { ImportadorError } from "../../lib/lab/importador/errores.ts";
import { leerCabecera } from "../../lib/lab/modelos/cabeceras.ts";
import { clasificar } from "../../lib/lab/modelos/clasificar.ts";
import { escanearInventario } from "../../lib/lab/modelos/inventario.ts";
import { dirTemporal, escribirCabeceraCruda, escribirGguf } from "./modelos-ayuda.ts";

const posix = process.platform !== "win32";

test("[sintético] metadatos anidados a gran profundidad: error controlado, no RangeError que tumbe a quien llama", async () => {
  const dir = await dirTemporal();
  const prof = 200_000;
  const json = Buffer.from(`{"__metadata__":{"a":${"[".repeat(prof)}${"]".repeat(prof)}}}`);
  const ruta = join(dir, "profundo.safetensors");
  await escribirCabeceraCruda(ruta, BigInt(json.length), json);
  await assert.rejects(leerCabeceraSafetensors(ruta), (e: unknown) => e instanceof ImportadorError);
  const c = await clasificarArchivo(ruta); // antes lanzaba RangeError (no ImportadorError) y rompía la petición
  assert.equal(c.seguro, false);
  assert.equal((await leerCabecera(ruta)).formato, "invalido");
});

test("[sintético] longitudes y offsets absurdos se rechazan sin reservar memoria", async () => {
  const dir = await dirTemporal();
  const r1 = join(dir, "enorme.safetensors");
  await escribirCabeceraCruda(r1, 0xffff_ffff_ffff_ffffn, Buffer.from("{}"));
  await assert.rejects(leerCabeceraSafetensors(r1), (e: unknown) => e instanceof ImportadorError && e.code === "cabecera_demasiado_grande");
  const cuerpo = Buffer.from(JSON.stringify({ t: { dtype: "F32", shape: [1e300], data_offsets: [0, 4] } }));
  const r2 = join(dir, "forma.safetensors");
  await escribirCabeceraCruda(r2, BigInt(cuerpo.length), Buffer.concat([cuerpo, Buffer.alloc(4)]));
  await assert.rejects(leerCabeceraSafetensors(r2), (e: unknown) => e instanceof ImportadorError && e.code === "cabecera_invalida");
  const cuerpo3 = Buffer.from(JSON.stringify({ t: { dtype: "F32", shape: [1], data_offsets: [0, 1e300] } }));
  const r3 = join(dir, "offset.safetensors");
  await escribirCabeceraCruda(r3, BigInt(cuerpo3.length), cuerpo3);
  await assert.rejects(leerCabeceraSafetensors(r3), ImportadorError);
  // Formas enteras «seguras» pero imposibles: la estimación de parámetros no inventa cifras gigantes.
  const m = Number.MAX_SAFE_INTEGER;
  const cuerpo4 = Buffer.from(JSON.stringify({ "model.diffusion_model.x.weight": { dtype: "F32", shape: [m, m], data_offsets: [0, 4] } }));
  const r4 = join(dir, "imposible.safetensors");
  await escribirCabeceraCruda(r4, BigInt(cuerpo4.length), Buffer.concat([cuerpo4, Buffer.alloc(4)]));
  assert.equal(clasificar(await leerCabecera(r4)).parametros.valor, null);
  // GGUF con nº de tensores enorme declarado: rechazado antes de iterar.
  const r5 = join(dir, "muchos.gguf");
  await escribirGguf(r5, [], []);
  const b = Buffer.from(await import("node:fs/promises").then((f) => f.readFile(r5)));
  b.writeBigUInt64LE(10_000_000n, 8);
  await writeFile(r5, b);
  await assert.rejects(leerCabeceraGguf(r5), ImportadorError);
});

test("[sintético] una tubería (FIFO) con extensión de modelo no cuelga los lectores", { skip: !posix && "sin mkfifo en Windows" }, async () => {
  const dir = await dirTemporal();
  const fifo = join(dir, "trampa.safetensors");
  const fifoG = join(dir, "trampa.gguf");
  for (const f of [fifo, fifoG]) assert.equal(spawnSync("mkfifo", [f]).status, 0, "mkfifo disponible");
  // Se ejecuta en un proceso hijo con tiempo máximo: si se cuelga (fallo), el hijo se mata y la prueba falla sin bloquear.
  const raiz = new URL("../../", import.meta.url).pathname;
  const guion = `
    const m = (p) => import(${JSON.stringify(raiz)} + p);
    const { leerCabecera } = await m("lib/lab/modelos/cabeceras.ts");
    const { leerCabeceraSafetensors } = await m("lib/lab/importador/safetensors.ts");
    const { leerCabeceraGguf } = await m("lib/lab/importador/gguf.ts");
    const { sha256Archivo, hashParcial } = await m("lib/lab/modelos/hash.ts");
    const { calcularSha256 } = await m("lib/lab/importador/escanear.ts");
    const res = {};
    res.cabecera = (await leerCabecera(${JSON.stringify(fifo)})).formato;
    for (const [k, f, a] of [["st", leerCabeceraSafetensors, ${JSON.stringify(fifo)}], ["gguf", leerCabeceraGguf, ${JSON.stringify(fifoG)}],
      ["sha", sha256Archivo, ${JSON.stringify(fifo)}], ["parcial", hashParcial, ${JSON.stringify(fifo)}], ["imp", calcularSha256, ${JSON.stringify(fifo)}]]) {
      try { await f(a); res[k] = "leido"; } catch (e) { res[k] = "rechazado"; }
    }
    console.log(JSON.stringify(res));`;
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", guion], { timeout: 15_000, killSignal: "SIGKILL", encoding: "utf8" });
  assert.notEqual(r.signal, "SIGKILL", "un lector se quedó colgado en la tubería");
  const res = JSON.parse(r.stdout.trim().split("\n").pop()!);
  assert.deepEqual(res, { cabecera: "invalido", st: "rechazado", gguf: "rechazado", sha: "rechazado", parcial: "rechazado", imp: "rechazado" });
});

test("[sintético] inventario: enlaces que salen de la raíz y tuberías no se leen", { skip: !posix && "enlaces/FIFO POSIX" }, async () => {
  const dir = await dirTemporal();
  const raiz = join(dir, "modelos");
  const fuera = join(dir, "fuera");
  await mkdir(raiz); await mkdir(fuera);
  await writeFile(join(fuera, "secreto.safetensors"), "x".repeat(64));
  await symlink(join(fuera, "secreto.safetensors"), join(raiz, "enlace.safetensors"));
  await symlink(fuera, join(raiz, "carpeta-enlace"));
  assert.equal(spawnSync("mkfifo", [join(raiz, "tuberia.gguf")]).status, 0);
  const r = await escanearInventario({ raices: [raiz], hash: "completo" });
  assert.equal(r.entradas.length, 0);
  assert.ok(r.omitidos.some((o) => o.ruta.endsWith("enlace.safetensors")));
  assert.ok(r.omitidos.some((o) => o.ruta.endsWith("carpeta-enlace")));
});
