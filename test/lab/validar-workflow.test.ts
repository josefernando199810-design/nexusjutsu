// Bloque I — validador de grafos contra un /object_info (FALSO, construido de los INPUT_TYPES de ComfyUI d57b9d0). Pruebas SIMULADAS.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { validarGrafoAntesDeEnviar } from "../../lib/lab/motores/validar-workflow.ts";

const FIX = JSON.parse(readFileSync(new URL("./fixtures/object-info/comfyui-d57b9d0-imagen.json", import.meta.url), "utf8")) as Record<string, any>;
const esquema = () => {
  const e = structuredClone(FIX);
  e.UNETLoader.input.required.unet_name = [["u.safetensors"]].flat().length ? [["u.safetensors"]] : [];
  e.CLIPLoader.input.required.clip_name = [["te.safetensors"]];
  e.VAELoader.input.required.vae_name = [["v.safetensors"]];
  return e;
};
/** Un grafo sin nodo de salida se rechaza; esto añade una (LoadImage → SaveImage) para probar solo lo demás. */
const conSalida = (g: Record<string, unknown>) => ({ ...g, img0: { class_type: "LoadImage", inputs: { image: "x.png" } }, out0: { class_type: "SaveImage", inputs: { images: ["img0", 0], filename_prefix: "t" } } });
const grafo = () => ({
  unet: { class_type: "UNETLoader", inputs: { unet_name: "u.safetensors", weight_dtype: "default" } },
  clip: { class_type: "CLIPLoader", inputs: { clip_name: "te.safetensors", type: "lumina2" } },
  vae: { class_type: "VAELoader", inputs: { vae_name: "v.safetensors" } },
});

test("grafo correcto → ok; contraEsquema = true", () => {
  const r = validarGrafoAntesDeEnviar(conSalida(grafo()), esquema());
  assert.equal(r.ok, true, r.errores.join(" | "));
  assert.equal(r.contraEsquema, true);
});

test("clase de nodo inexistente → error; si es de ComfyUI-GGUF se dice el paquete", () => {
  const g: any = grafo(); g.unet = { class_type: "UnetLoaderGGUF", inputs: { unet_name: "u.gguf" } };
  const r = validarGrafoAntesDeEnviar(g, esquema());
  assert.equal(r.ok, false);
  assert.match(r.errores.join(" "), /UnetLoaderGGUF/);
  assert.match(r.errores.join(" "), /ComfyUI-GGUF \(city96\)/);
  const h: any = grafo(); h.x = { class_type: "NodoQueNoExiste", inputs: {} };
  assert.doesNotMatch(validarGrafoAntesDeEnviar(h, esquema()).errores.join(" "), /Pertenece al paquete/);
});

test("entrada obligatoria ausente y valor de combo inexistente → error", () => {
  const g: any = grafo(); delete g.clip.inputs.type;
  assert.equal(validarGrafoAntesDeEnviar(g, esquema()).ok, false);
  const m: any = grafo(); m.vae.inputs.vae_name = "otro.safetensors";
  const r = validarGrafoAntesDeEnviar(m, esquema());
  assert.equal(r.ok, false);
  assert.match(r.errores.join(" "), /otro\.safetensors/);
});

test("valor_invalido: número fuera de rango y texto donde va un número", () => {
  const e = esquema();
  const g: any = {
    lat: { class_type: "EmptySD3LatentImage", inputs: { width: 0, height: 1024, batch_size: 1 } },
  };
  const r = validarGrafoAntesDeEnviar(conSalida(g), e);
  assert.equal(r.ok, false);
  assert.ok(r.informe.incidencias.some((i) => i.codigo === "valor_invalido"));
  const h: any = { lat: { class_type: "EmptySD3LatentImage", inputs: { width: "ancho", height: 1024, batch_size: 1 } } };
  assert.equal(validarGrafoAntesDeEnviar(h, e).ok, false);
  const bien: any = { lat: { class_type: "EmptySD3LatentImage", inputs: { width: 1024, height: 1024, batch_size: 1 } } };
  assert.equal(validarGrafoAntesDeEnviar(conSalida(bien), e).ok, true);
});

test("sin /object_info solo se valida la estructura y se avisa", () => {
  for (const sin of [undefined, {}]) {
    const r = validarGrafoAntesDeEnviar(grafo(), sin as never);
    assert.equal(r.contraEsquema, false);
    assert.match(r.avisos.join(" "), /No se pudo comprobar el grafo/);
  }
  assert.equal(validarGrafoAntesDeEnviar({ a: { class_type: "X", inputs: { y: ["zzz", 0] } } }, undefined).ok, false, "un enlace a un nodo inexistente falla aunque no haya esquema");
});

test("imágenes que se suben justo antes de ejecutar no se marcan como inexistentes; los modelos sí", () => {
  const e = esquema();
  const g: any = { img: { class_type: "LoadImage", inputs: { image: "recien-subida.png" } } };
  assert.equal(validarGrafoAntesDeEnviar({ ...g, out0: { class_type: "SaveImage", inputs: { images: ["img", 0], filename_prefix: "t" } } }, e).ok, true);
  assert.deepEqual(e.LoadImage.input.required.image[0].includes("recien-subida.png"), false, "no muta el esquema original");
  const m: any = grafo(); m.unet.inputs.unet_name = "no-instalado.safetensors";
  assert.equal(validarGrafoAntesDeEnviar(m, e).ok, false);
});
