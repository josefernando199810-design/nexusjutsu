// Pruebas de inventario.ts y carpetas-conocidas.ts con árboles SINTÉTICOS en un directorio temporal.
import assert from "node:assert/strict";
import { access, copyFile, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { expandirPinokio, pistaTipoPorCarpeta, plantillasCarpetas } from "../../lib/lab/modelos/carpetas-conocidas.ts";
import { dentroDeRaiz, escanearInventario } from "../../lib/lab/modelos/inventario.ts";
import { dirTemporal, escribirSafetensors } from "./modelos-ayuda.ts";

let dir = "", raiz = "", fuera = "";
const sd15 = [{ nombre: "model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight", dtype: "F16", shape: [4, 768] },
  { nombre: "model.diffusion_model.middle_block.1.transformer_blocks.0.attn2.to_k.weight", dtype: "F16", shape: [4, 768] }];
const lora = [{ nombre: "lora_unet_down_blocks_0_a.lora_down.weight", dtype: "F16", shape: [4, 8] }, { nombre: "lora_unet_down_blocks_0_a.lora_up.weight", dtype: "F16", shape: [8, 4] }];

before(async () => {
  dir = await dirTemporal();
  raiz = join(dir, "raiz");
  fuera = join(dir, "fuera");
  await mkdir(join(raiz, "checkpoints"), { recursive: true });
  await mkdir(join(raiz, "loras", "sub"), { recursive: true });
  await mkdir(fuera, { recursive: true });
  await escribirSafetensors(join(raiz, "checkpoints", "modelo.safetensors"), sd15);
  await copyFile(join(raiz, "checkpoints", "modelo.safetensors"), join(raiz, "loras", "copia-de-modelo.safetensors"));
  await escribirSafetensors(join(raiz, "loras", "sub", "mi-lora.safetensors"), lora);
  await writeFile(join(raiz, "loras", "viejo.ckpt"), Buffer.from([0x80, 0x02, 0x7d, 0x71]));
  await writeFile(join(raiz, "loras", "notas.txt"), "no es modelo");
  await escribirSafetensors(join(fuera, "secreto.safetensors"), sd15);
  await escribirSafetensors(join(raiz, "loras", "raro.safetensors"), [{ nombre: "foo", dtype: "F16", shape: [2] }]);
});
after(async () => { await rm(dir, { recursive: true, force: true }); });

describe("inventario", () => {
  it("clasifica por cabecera, marca inseguros/pendientes y propone solo registrar en sitio", async () => {
    const r = await escanearInventario({ raices: [raiz], hash: "ninguno" });
    assert.equal(r.entradas.length, 5);
    const por = (n: string) => r.plan.find((p) => p.ruta.endsWith(n))!;
    assert.equal(por("mi-lora.safetensors").tipo, "lora");
    assert.equal(por("mi-lora.safetensors").estado, "verificado");
    assert.equal(por("modelo.safetensors").tipo, "modelo-base");
    assert.equal(por("viejo.ckpt").estado, "inseguro");
    assert.equal(por("raro.safetensors").estado, "pendiente");
    assert.ok(r.plan.every((p) => p.accion === "registrar-en-sitio"));
    assert.ok(!JSON.stringify(r.plan).match(/mover|borrar|eliminar/i));
  });

  it("la cabecera manda sobre la carpeta: avisa de la discrepancia", async () => {
    const r = await escanearInventario({ raices: [raiz], hash: "ninguno" });
    const e = r.entradas.find((x) => x.ruta.endsWith("copia-de-modelo.safetensors"))!;
    assert.equal(e.pistaCarpeta, "lora");
    assert.equal(e.clasificacion.tipo.valor, "modelo-base");
    assert.ok(e.avisos.some((a) => /manda la cabecera/.test(a)));
  });

  it("agrupa duplicados: confirmados con sha256, posibles con hash parcial; no toca archivos", async () => {
    const completo = await escanearInventario({ raices: [raiz], hash: "completo" });
    const g = completo.duplicados.filter((d) => d.criterio === "sha256");
    assert.equal(g.length, 1);
    assert.equal(g[0].certeza, "confirmado");
    assert.equal(g[0].rutas.length, 2);
    assert.match(completo.entradas[0].autoV2 ?? "", /^[0-9A-F]{10}$/);
    const parcial = await escanearInventario({ raices: [raiz], hash: "parcial" });
    const p = parcial.duplicados.filter((d) => d.criterio === "hash-parcial");
    assert.equal(p.length, 1);
    assert.equal(p[0].certeza, "posible-duplicado");
    assert.equal(parcial.plan.find((x) => x.ruta.endsWith("modelo.safetensors") && x.ruta.includes("checkpoints"))!.duplicadoCon.length, 1);
    await access(join(raiz, "checkpoints", "modelo.safetensors"));
    await access(join(raiz, "loras", "copia-de-modelo.safetensors"));
  });

  it("no sigue enlaces que salen de la raíz y sí los internos (sin duplicar entradas)", async (ctx) => {
    try {
      await symlink(join(fuera, "secreto.safetensors"), join(raiz, "loras", "enlace-fuera.safetensors"));
      await symlink(fuera, join(raiz, "dir-fuera"));
      await symlink(join(raiz, "loras", "sub", "mi-lora.safetensors"), join(raiz, "checkpoints", "enlace-interno.safetensors"));
    } catch { ctx.skip("No se pueden crear enlaces simbólicos en este entorno."); return; }
    const r = await escanearInventario({ raices: [raiz], hash: "ninguno" });
    assert.ok(!r.entradas.some((e) => e.ruta.includes("secreto")));
    assert.equal(r.omitidos.filter((o) => /fuera de las raíces/.test(o.motivo)).length, 2);
    const lora = r.entradas.find((e) => e.ruta.endsWith("mi-lora.safetensors"))!;
    assert.ok(lora.rutasAlternativas.some((a) => a.endsWith("enlace-interno.safetensors")));
    assert.equal(r.entradas.length, 5);
  });

  it("respeta límites de archivos y profundidad, y raíces inválidas", async () => {
    const lim = await escanearInventario({ raices: [raiz], hash: "ninguno", maxArchivos: 2 });
    assert.equal(lim.entradas.length, 2);
    assert.equal(lim.truncado, true);
    const prof = await escanearInventario({ raices: [raiz], hash: "ninguno", profundidadMax: 0 });
    assert.equal(prof.entradas.length, 0);
    assert.ok(prof.omitidos.some((o) => /profundidad/.test(o.motivo)));
    const mal = await escanearInventario({ raices: ["relativa/ruta", join(dir, "no-existe")], hash: "ninguno" });
    assert.equal(mal.entradas.length, 0);
    assert.equal(mal.avisos.length, 2);
  });

  it("se puede cancelar", async () => {
    const ac = new AbortController();
    ac.abort();
    const r = await escanearInventario({ raices: [raiz], signal: ac.signal });
    assert.equal(r.cancelado, true);
    assert.equal(r.entradas.length, 0);
  });

  it("dentroDeRaiz rechaza prefijos parecidos y ..", () => {
    assert.equal(dentroDeRaiz("/a/b/c", "/a/b"), true);
    assert.equal(dentroDeRaiz("/a/bc/c", "/a/b"), false);
    assert.equal(dentroDeRaiz("/a/x", "/a/b"), false);
  });
});

describe("carpetas conocidas", () => {
  it("genera plantillas marcadas sin verificar y configurables", () => {
    const p = plantillasCarpetas();
    assert.ok(p.every((x) => x.estado === "sin verificar en el PC"));
    assert.ok(p.some((x) => x.ruta === "D:\\lora" && x.tipoEsperado === "lora"));
    assert.ok(p.some((x) => x.ruta === "D:\\text_encoders"));
    assert.ok(p.some((x) => x.ruta === "D:\\ComfyUI\\models\\diffusion_models" && x.tipoEsperado === "modelo-base"));
    const c = plantillasCarpetas({ comfyui: "E:\\Comfy", origenes: ["comfyui"] });
    assert.ok(c.every((x) => x.ruta.startsWith("E:\\Comfy\\models")));
  });

  it("expande Pinokio sin aceptar nombres peligrosos y da pistas por carpeta", () => {
    const e = expandirPinokio({}, ["comfy.git", "..", "a\\b", "forge"]);
    assert.deepEqual(e.map((x) => x.ruta), ["D:\\pinokio\\api\\comfy.git\\app\\models", "D:\\pinokio\\api\\forge\\app\\models"]);
    assert.equal(pistaTipoPorCarpeta("D:\\ComfyUI\\models\\upscale_models\\x.pth"), "upscaler");
    assert.equal(pistaTipoPorCarpeta("D:\\Forge-Neo\\models\\Lora\\x.safetensors"), "lora");
    assert.equal(pistaTipoPorCarpeta("D:\\otra\\x.safetensors"), null);
  });
});
