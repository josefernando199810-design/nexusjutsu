// Analizadores del buscador, clasificación de licencias y base compatible. Las respuestas de ejemplo son «FORMATO SUPUESTO»
// (escritas desde memoria, sin llamar a ninguna API real): verifican la robustez del analizador, no el formato real del proveedor.
import test from "node:test";
import assert from "node:assert/strict";
import { analizarCivitai, analizarHuggingFace, analizarRegistroComfy, formatoDeNombre } from "../../lib/lab/buscador/analizadores.ts";
import { clasificarLicencia, exigeCasillaLicencia } from "../../lib/lab/buscador/licencia.ts";
import { baseLocalPara, interpretarBase } from "../../lib/lab/buscador/base.ts";

const SHA = "a".repeat(64);

test("Hugging Face (formato supuesto): LoRA con safetensors y pickle", () => {
  const { resultados, avisos } = analizarHuggingFace([{
    id: "ejemplo/estilo-lora-sdxl", author: "ejemplo", tags: ["lora", "license:creativeml-openrail-m", "base_model:adapter:stabilityai/stable-diffusion-xl-base-1.0"], pipeline_tag: "text-to-image",
    siblings: [{ rfilename: "README.md" }, { rfilename: "estilo.safetensors", lfs: { sha256: SHA, size: 150_000_000 } }, { rfilename: "estilo.bin" }, { rfilename: "sub dir/otro.ckpt" }],
  }]);
  assert.deepEqual(avisos, []);
  assert.equal(resultados.length, 1);
  const r = resultados[0];
  assert.equal(r.tipo, "lora");
  assert.equal(r.licenciaTexto, "creativeml-openrail-m");
  assert.equal(r.baseTexto, "stabilityai/stable-diffusion-xl-base-1.0");
  assert.equal(r.archivos.length, 3, "README no cuenta como pesos");
  const [st, bin, ckpt] = r.archivos;
  assert.equal(st.formato, "safetensors"); assert.equal(st.descargable, true); assert.equal(st.sha256, SHA); assert.equal(st.tamano, 150_000_000);
  assert.equal(st.url, "https://huggingface.co/ejemplo/estilo-lora-sdxl/resolve/main/estilo.safetensors");
  for (const p of [bin, ckpt]) { assert.equal(p.formato, "pickle"); assert.equal(p.descargable, false); assert.match(p.motivoNoDescarga ?? "", /no se descargará/); }
  assert.match(ckpt.url!, /sub%20dir\/otro\.ckpt$/);
});

test("Hugging Face: repos privados y entradas rotas se ignoran; respuesta inesperada = aviso, nunca excepción", () => {
  const raros: unknown[] = [null, undefined, 5, "texto", [], {}, { models: "no" }, [null, 3, {}, { id: 7 }, { id: "a/b", private: true }, { id: "a/c", tags: "no", siblings: "no", cardData: 4 }]];
  for (const x of raros) assert.doesNotThrow(() => analizarHuggingFace(x));
  assert.equal(analizarHuggingFace({}).resultados.length, 0);
  assert.match(analizarHuggingFace({}).avisos[0], /formato inesperado/);
  const r = analizarHuggingFace([{ id: "a/c", tags: "no", siblings: "no", cardData: 4 }]).resultados;
  assert.equal(r.length, 1); assert.equal(r[0].archivos.length, 0); assert.equal(r[0].licenciaTexto, null); assert.equal(r[0].baseTexto, null);
  assert.match(r[0].avisos.join(" "), /no lista archivos/);
});

test("Hugging Face: el límite de resultados se respeta y gated avisa", () => {
  const muchos = Array.from({ length: 30 }, (_, i) => ({ id: `u/m${i}`, gated: i === 0 }));
  const { resultados } = analizarHuggingFace(muchos, 5);
  assert.equal(resultados.length, 5);
  assert.match(resultados[0].avisos.join(" "), /acceso condicionado/);
});

test("Civitai (formato supuesto): checkpoint, hash SHA-256, pickle por metadatos y contenido adulto", () => {
  const { resultados } = analizarCivitai({ items: [{
    id: 4242, name: "Modelo Ejemplo", type: "Checkpoint", nsfw: true, creator: { username: "autor1" }, allowCommercialUse: ["Image"],
    modelVersions: [{ name: "v1", baseModel: "Pony", downloadUrl: "https://civitai.com/api/download/models/9", files: [
      { name: "ej.safetensors", type: "Model", sizeKB: 2048, metadata: { format: "SafeTensor" }, hashes: { SHA256: SHA.toUpperCase() }, downloadUrl: "https://civitai.com/api/download/models/9" },
      { name: "ej.ckpt", type: "Pruned Model", sizeKB: 100, metadata: { format: "PickleTensor" }, downloadUrl: "https://civitai.com/api/download/models/10" },
      { name: "datos.zip", type: "Training Data", sizeKB: 1 },
    ] }],
  }] });
  assert.equal(resultados.length, 1);
  const r = resultados[0];
  assert.equal(r.tipo, "checkpoint"); assert.equal(r.baseTexto, "Pony"); assert.equal(r.nsfw, true); assert.equal(r.autor, "autor1");
  assert.equal(r.archivos.length, 2, "«Training Data» no es un modelo");
  assert.equal(r.archivos[0].sha256, SHA); assert.equal(r.archivos[0].tamano, 2048 * 1024); assert.equal(r.archivos[0].descargable, true);
  assert.equal(r.archivos[1].formato, "pickle"); assert.equal(r.archivos[1].descargable, false);
  assert.match(r.avisos.join(" "), /adulto/);
});

test("Civitai: campos ausentes y enlaces no https", () => {
  for (const x of [null, [], { items: "no" }, { items: [null, { id: "x" }, { id: 1 }, { id: 2, name: "n", modelVersions: [{ files: [{ name: "a.safetensors", downloadUrl: "http://inseguro/x" }] }] }] }])
    assert.doesNotThrow(() => analizarCivitai(x));
  const r = analizarCivitai({ items: [{ id: 2, name: "n", type: "LORA", modelVersions: [{ files: [{ name: "a.safetensors", downloadUrl: "http://inseguro/x" }] }] }] }).resultados;
  assert.equal(r.length, 1); assert.equal(r[0].tipo, "lora");
  assert.equal(r[0].archivos[0].url, null); assert.equal(r[0].archivos[0].descargable, false);
});

test("Registro de ComfyUI (formato supuesto, el menos seguro): nodo con licencia JSON y dependencias", () => {
  const { resultados } = analizarRegistroComfy({ nodes: [{ id: "comfyui-ejemplo", name: "Ejemplo", author: "yo", license: "{\"text\":\"MIT\"}", description: "Nodos de ejemplo", repository: "https://github.com/ejemplo/nodos",
    latest_version: { version: "1.2.0", dependencies: ["numpy>=1.0", "opencv-python"], downloadUrl: "https://cdn.comfy.org/ejemplo-1.2.0.zip" } }, { id: "sin-version" }] });
  assert.equal(resultados.length, 2);
  const r = resultados[0];
  assert.equal(r.tipo, "custom-node"); assert.equal(r.licenciaTexto, "MIT");
  assert.deepEqual(r.dependencias, ["Paquete Python: numpy>=1.0", "Paquete Python: opencv-python"]);
  assert.equal(r.archivos[0].descargable, true); assert.equal(r.archivos[0].formato, "zip");
  assert.match(r.avisos[0], /CÓDIGO/);
  assert.equal(resultados[1].archivos[0].descargable, false);
  for (const x of [null, {}, { nodes: [null, 1, { id: 5 }] }]) assert.doesNotThrow(() => analizarRegistroComfy(x));
});

test("formatoDeNombre: pickle por extensión", () => {
  for (const [n, f] of [["a.safetensors", "safetensors"], ["A.GGUF", "gguf"], ["a.onnx", "onnx"], ["a.ckpt", "pickle"], ["a.pt", "pickle"], ["a.pth", "pickle"], ["pytorch_model.bin", "pickle"], ["a.pkl", "pickle"], ["a.txt", "otro"]] as const)
    assert.equal(formatoDeNombre(n), f, n);
});

test("clasificarLicencia: permisiva / no comercial / restringida / desconocida", () => {
  const casos: [string | null, string][] = [
    ["apache-2.0", "permisiva"], ["MIT", "permisiva"], ["cc0-1.0", "permisiva"], ["cc-by-4.0", "permisiva"], ["gpl-3.0", "permisiva"],
    ["cc-by-nc-4.0", "no-comercial"], ["flux-1-dev-non-commercial-license", "no-comercial"],
    ["creativeml-openrail-m", "restringida"], ["openrail++", "restringida"], ["llama3", "restringida"], ["gemma", "restringida"],
    [null, "desconocida"], ["", "desconocida"], ["other", "desconocida"], ["algo-inventado-xyz", "desconocida"], ["mitigacion-rara", "desconocida"],
  ];
  for (const [t, esperada] of casos) assert.equal(clasificarLicencia(t).clase, esperada, String(t));
  assert.equal(clasificarLicencia("gpl-3.0").avisos.length, 1, "copyleft avisa");
  assert.equal(clasificarLicencia(null, "sin uso comercial según Civitai").clase, "no-comercial");
  assert.equal(exigeCasillaLicencia(clasificarLicencia("creativeml-openrail-m")), true);
  assert.equal(exigeCasillaLicencia(clasificarLicencia(null)), true);
  assert.equal(exigeCasillaLicencia(clasificarLicencia("mit")), false);
  assert.equal(exigeCasillaLicencia(clasificarLicencia("cc-by-nc-4.0")), false);
});

test("clasificarLicencia: restricción regional con acceso/licencias.ts (decidir)", () => {
  const config = { paisEjecucion: "US", entorno: "local" as const, modoRevision: "automatica" as const };
  const bloqueada = clasificarLicencia("MiniMax H3 Community License Agreement", null, { config });
  assert.deepEqual(bloqueada.regionesExcluidas, ["EU", "US", "UK", "KR"]);
  assert.equal(bloqueada.bloqueadaPorPais, true);
  assert.match(bloqueada.decision?.motivo ?? "", /no permite usarlo en US/);
  const otroPais = clasificarLicencia("MiniMax H3 Community License Agreement", null, { config: { ...config, paisEjecucion: "MX" } });
  assert.equal(otroPais.bloqueadaPorPais, false);
  const conAut = clasificarLicencia("MiniMax H3 Community License Agreement", null, { config, recursoId: "r1", autorizaciones: [{
    recursoId: "r1", titular: "t", beneficiario: "b", alcance: "a", paises: ["US"], referencia: "contrato-1", concedidaEl: "2020-01-01T00:00:00Z", registradaPor: "admin" }] });
  assert.equal(conAut.bloqueadaPorPais, false);
  const sinPais = clasificarLicencia("MiniMax H3 Community License Agreement");
  assert.equal(sinPais.bloqueadaPorPais, false); assert.match(sinPais.avisos.join(" "), /No hay país de ejecución/);
  assert.deepEqual(clasificarLicencia("apache-2.0", null, { config }).regionesExcluidas, []);
});

test("interpretarBase: contrasta con las familias existentes y devuelve «desconocida» sin datos", () => {
  const casos: [string | null, string | null][] = [
    ["SDXL 1.0", "sdxl"], ["Pony", "sdxl-pony"], ["Illustrious", "sdxl-illustrious"], ["NoobAI", "sdxl-illustrious"], ["SD 1.5", "sd15"], ["Flux.1 D", "flux1"], ["Flux.1 Dev", "flux1"],
    ["FLUX.2 [dev]", "flux2"], ["Qwen-Image", "qwen-image"], ["Z-Image Turbo", "z-image"], ["Wan Video 2.2 I2V-A14B", "wan2.2"], ["Wan Video 14B t2v", "wan"], ["HiDream", "hidream"],
    ["stabilityai/stable-diffusion-xl-base-1.0", "sdxl"], ["Otro modelo raro", null], [null, null], ["", null],
  ];
  for (const [t, id] of casos) {
    const b = interpretarBase(t);
    assert.equal(b.id, id, String(t));
    if (!id) assert.equal(b.etiqueta, "desconocida");
  }
});

test("baseLocalPara: LoRA ↔ base de la biblioteca (compatibilidadFamilia)", () => {
  const local = [{ id: "1", nombre: "base", clase: "checkpoint", familiaId: "sdxl" }, { id: "2", nombre: "flux", clase: "modelo-imagen", familiaId: "flux1" }];
  assert.equal(baseLocalPara("lora", "sdxl", local), "si");
  assert.equal(baseLocalPara("lora", "sdxl-pony", local), "parcial");
  assert.equal(baseLocalPara("lora", "wan2.2", local), "no");
  assert.equal(baseLocalPara("lora", null, local), "desconocida");
  assert.equal(baseLocalPara("checkpoint", "sdxl", local), "no-aplica");
  assert.equal(baseLocalPara("lora", "sdxl", [{ id: "3", nombre: "lora", clase: "lora", familiaId: "sdxl" }]), "no", "un LoRA no es una base");
});
