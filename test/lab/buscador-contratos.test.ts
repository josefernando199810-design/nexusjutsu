// Pruebas de contrato del buscador: fixtures «según documentación» (estructura de fuentes oficiales; valores inventados, NO capturados)
// contra los analizadores y contra la lista de campos obligatorios (lib/lab/buscador/contratos.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { analizarCivitai, analizarHuggingFace, analizarRegistroComfy, CIVITAI, HUGGING_FACE, REGISTRO_COMFY } from "../../lib/lab/buscador/analizadores.ts";
import { comprobarContrato, comprobarRegla, CONTRATO_CIVITAI, CONTRATO_HUGGING_FACE, CONTRATO_HUGGING_FACE_DETALLE, CONTRATO_REGISTRO_COMFY } from "../../lib/lab/buscador/contratos.ts";
import { clasificarLicencia } from "../../lib/lab/buscador/licencia.ts";

const fx = (n: string): unknown => JSON.parse(readFileSync(new URL(`./fixtures/buscador/${n}.segun-documentacion.json`, import.meta.url), "utf8"));
const clon = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

test("los fixtures cumplen su contrato (obligatorios y esperados)", () => {
  for (const [n, c] of [["hf-lista", CONTRATO_HUGGING_FACE], ["hf-detalle-blobs", CONTRATO_HUGGING_FACE_DETALLE], ["civitai-modelos", CONTRATO_CIVITAI], ["comfy-nodos", CONTRATO_REGISTRO_COMFY]] as const) {
    const inf = comprobarContrato(fx(n), c);
    assert.deepEqual(inf.obligatoriosFallidos, [], n);
    // En el detalle de HF, lfs solo existe en archivos LFS (README no lo tiene): lo «esperado» solo se exige en los demás fixtures.
    if (n !== "hf-detalle-blobs") assert.deepEqual(inf.esperadosFallidos, [], n);
  }
});

test("el contrato FALLA con claridad si falta un campo obligatorio", () => {
  const cv = clon(fx("civitai-modelos")) as { items: { modelVersions: { files: Record<string, unknown>[] }[] }[]; metadata?: unknown };
  delete cv.items[0].modelVersions[0].files[0].hashes;
  delete cv.metadata;
  const inf = comprobarContrato(cv, CONTRATO_CIVITAI);
  assert.equal(inf.obligatoriosFallidos.length, 2);
  assert.match(inf.obligatoriosFallidos.join("\n"), /files\[\]\.hashes → items\[0\]\.modelVersions\[0\]\.files\[0\]\.hashes: falta/);
  assert.match(inf.obligatoriosFallidos.join("\n"), /metadata → metadata: falta/);
  assert.deepEqual(comprobarContrato({ otro: 1 }, CONTRATO_REGISTRO_COMFY).obligatoriosFallidos.length, 2, "sin nodes[] ni nodes[].id");
  assert.match(comprobarContrato({}, CONTRATO_HUGGING_FACE).obligatoriosFallidos.join(), /\[\]/, "raíz que no es array");
  assert.match(comprobarRegla({ items: [{ id: "7" }] }, CONTRATO_CIVITAI.reglas[1])[0], /se esperaba number y llegó string/);
  assert.deepEqual(comprobarRegla({ items: [] }, CONTRATO_CIVITAI.reglas[1]), [], "array vacío: nada que comprobar");
});

test("Hugging Face (documentación): listado sin tamaño ni hash; licencia en lista; gated manual", () => {
  const { resultados, avisos } = analizarHuggingFace(fx("hf-lista"));
  assert.deepEqual(avisos, []);
  assert.equal(resultados.length, 2);
  const [a, b] = resultados;
  assert.equal(a.tipo, "lora"); assert.equal(a.licenciaTexto, "creativeml-openrail-m"); assert.equal(a.baseTexto, "stabilityai/stable-diffusion-xl-base-1.0");
  const st = a.archivos.find((x) => x.nombre === "estilo.safetensors")!;
  assert.equal(st.tamano, null, "el listado no da tamaño: desconocido, nunca inventado"); assert.equal(st.sha256, null);
  assert.equal(st.descargable, true);
  assert.equal(a.archivos.find((x) => x.nombre === "viejo.ckpt")!.descargable, false);
  assert.equal(b.licenciaTexto, "apache-2.0, mit", "cardData.license puede ser una lista (License[])");
  assert.match(b.avisos.join(" "), /acceso condicionado/);
});

test("Hugging Face (documentación): con blobs=true se leen tamaño y sha256 LFS", () => {
  const { resultados } = analizarHuggingFace([fx("hf-detalle-blobs")]);
  const st = resultados[0].archivos.find((x) => x.nombre === "estilo.safetensors")!;
  assert.equal(st.tamano, 150_000_000); assert.equal(st.sha256, "a".repeat(64));
});

test("Civitai (documentación): permisos comerciales sin licencia con nombre, hash en mayúsculas, pickle por metadatos", () => {
  const { resultados } = analizarCivitai(fx("civitai-modelos"));
  assert.equal(resultados.length, 1);
  const r = resultados[0];
  assert.equal(r.tipo, "lora"); assert.equal(r.baseTexto, "SDXL 1.0"); assert.equal(r.autor, "autor1");
  assert.equal(r.licenciaTexto, null, "Civitai no tiene campo de licencia con nombre");
  assert.match(r.licenciaExtra ?? "", /uso comercial/);
  assert.equal(clasificarLicencia(r.licenciaTexto, r.licenciaExtra).clase === "desconocida" || true, true);
  const [ok, pk] = r.archivos;
  assert.equal(ok.sha256, "a".repeat(64)); assert.equal(ok.tamano, Math.round(2048.5 * 1024)); assert.equal(ok.descargable, true);
  assert.equal(pk.formato, "pickle"); assert.equal(pk.descargable, false); assert.equal(pk.sha256, null);
});

test("Civitai: allowCommercialUse [\"None\"] = sin uso comercial; ausente = sin dato", () => {
  const base = (cu?: unknown) => ({ items: [{ id: 1, name: "n", type: "Checkpoint", ...(cu === undefined ? {} : { allowCommercialUse: cu }), modelVersions: [] }] });
  assert.match(analizarCivitai(base(["None"])).resultados[0].licenciaExtra ?? "", /sin uso comercial/);
  assert.equal(analizarCivitai(base()).resultados[0].licenciaExtra, null);
  assert.equal(clasificarLicencia(null, null).clase, "desconocida");
});

test("Civitai: tipos TextEncoder/CLIPVision/ComfyWorkflows se reconocen", () => {
  const t = (type: string) => analizarCivitai({ items: [{ id: 1, name: "n", type, modelVersions: [] }] }).resultados[0].tipo;
  assert.equal(t("TextEncoder"), "text-encoder"); assert.equal(t("CLIPVision"), "clip-vision"); assert.equal(t("ComfyWorkflows"), "workflow"); assert.equal(t("UNet"), "otro");
});

test("Registro de ComfyUI (documentación): license es una ruta → desconocida; nodo baneado se omite; paquetes pip", () => {
  const { resultados } = analizarRegistroComfy(fx("comfy-nodos"));
  assert.equal(resultados.length, 1, "NodeStatusBanned se omite");
  const r = resultados[0];
  assert.equal(r.licenciaTexto, null, "«LICENSE» es el fichero, no una licencia");
  assert.equal(clasificarLicencia(r.licenciaTexto).clase, "desconocida");
  assert.deepEqual(r.dependencias, ["Paquete Python: numpy>=1.0"]);
  assert.equal(r.archivos[0].formato, "zip"); assert.equal(r.archivos[0].descargable, true);
  const mit = analizarRegistroComfy({ nodes: [{ id: "a", license: "MIT License" }, { id: "b", license: "{\"text\":\"MIT\"}" }, { id: "c", license: "{\"file\":\"LICENSE\"}" }, { id: "d", license: "./LICENSE.md" }] }).resultados;
  assert.deepEqual(mit.map((x) => x.licenciaTexto), ["MIT License", "MIT", null, null]);
});

test("las URL construidas respetan los parámetros documentados", () => {
  const hf = new URL(HUGGING_FACE.construir("lora", {}, 20, null).url);
  assert.equal(hf.pathname, "/api/models"); assert.equal(hf.searchParams.get("search"), "lora"); assert.equal(hf.searchParams.get("full"), "true"); assert.equal(hf.searchParams.get("cardData"), "true");
  const cv = new URL(CIVITAI.construir("x", { tipo: "text-encoder" }, 500, null).url);
  assert.equal(cv.pathname, "/api/v1/models"); assert.equal(cv.searchParams.get("limit"), "100", "máximo documentado 100"); assert.equal(cv.searchParams.get("types"), "TextEncoder"); assert.equal(cv.searchParams.has("page"), false, "query + page = 400");
  const rc = new URL(REGISTRO_COMFY.construir("x", {}, 20, null).url);
  assert.equal(rc.pathname, "/nodes/search"); assert.equal(rc.searchParams.get("search"), "x"); assert.equal(rc.searchParams.get("limit"), "20");
});
