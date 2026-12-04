// Contratos de las respuestas de los proveedores: lista de campos que el analizador espera, con su nivel de certeza y su fuente.
// Sin E/S. Lo usan las pruebas de contrato (fixtures «según documentación») y el modo opcional de comprobación en vivo
// (test/lab/buscador-vivo.test.ts, NX_BUSCADOR_VIVO=1). Detalle y fuentes: docs/lab/cierre/BUSCADOR_CONTRATOS_API.md.
export type TipoCampo = "string" | "number" | "boolean" | "array" | "object" | "cualquiera";
export type ReglaContrato = {
  /** Ruta con «[]» para recorrer arrays: «items[].modelVersions[].files[].name». «[]» a solas = la raíz es un array. */
  ruta: string;
  tipo: TipoCampo;
  /** true = sin este campo el analizador no puede funcionar (la prueba FALLA). false = esperado: si falta se avisa, no se inventa. */
  obligatorio: boolean;
  fuente: string;
};
export type Contrato = { proveedor: "huggingface" | "civitai" | "comfy-registry"; endpoint: string; reglas: readonly ReglaContrato[] };

const tipoDe = (v: unknown): TipoCampo | "null" => (v === null ? "null" : Array.isArray(v) ? "array" : typeof v === "object" ? "object" : typeof v === "string" ? "string" : typeof v === "number" ? "number" : typeof v === "boolean" ? "boolean" : "cualquiera");

/** Devuelve los problemas de una regla: [] = cumple. Los arrays vacíos no producen error en sus campos hijos (no hay elementos que mirar). */
export function comprobarRegla(json: unknown, regla: ReglaContrato): string[] {
  const segs = regla.ruta.split(".");
  const fallos: string[] = [];
  const andar = (valor: unknown, i: number, traza: string): void => {
    if (i === segs.length) {
      const t = tipoDe(valor);
      if (regla.tipo !== "cualquiera" && t !== regla.tipo) fallos.push(`${traza}: se esperaba ${regla.tipo} y llegó ${t}`);
      return;
    }
    const seg = segs[i];
    const esArray = seg.endsWith("[]");
    const clave = esArray ? seg.slice(0, -2) : seg;
    let v = valor;
    let t = traza;
    if (clave) {
      if (valor === null || typeof valor !== "object" || Array.isArray(valor) || !(clave in (valor as Record<string, unknown>))) { fallos.push(`${traza ? `${traza}.` : ""}${clave}: falta`); return; }
      v = (valor as Record<string, unknown>)[clave];
      t = `${traza ? `${traza}.` : ""}${clave}`;
    }
    if (esArray) {
      if (!Array.isArray(v)) { fallos.push(`${t || "(raíz)"}: se esperaba un array y llegó ${tipoDe(v)}`); return; }
      v.forEach((el, k) => andar(el, i + 1, `${t}[${k}]`));
      return;
    }
    andar(v, i + 1, t);
  };
  andar(json, 0, "");
  return fallos;
}

export type InformeContrato = { obligatoriosFallidos: string[]; esperadosFallidos: string[] };
export function comprobarContrato(json: unknown, contrato: Contrato): InformeContrato {
  const inf: InformeContrato = { obligatoriosFallidos: [], esperadosFallidos: [] };
  for (const r of contrato.reglas) {
    const f = comprobarRegla(json, r);
    if (f.length) (r.obligatorio ? inf.obligatoriosFallidos : inf.esperadosFallidos).push(`${r.ruta} → ${f[0]}${f.length > 1 ? ` (+${f.length - 1})` : ""}`);
  }
  return inf;
}

const HF_CLIENTE = "huggingface_hub/hf_api.py (RepoSibling, BlobLfsInfo, list_models) y huggingface.js/packages/hub (ApiModelInfo, list-models.ts)";
export const CONTRATO_HUGGING_FACE: Contrato = {
  proveedor: "huggingface", endpoint: "GET https://huggingface.co/api/models?search=&limit=&full=true&cardData=true",
  reglas: [
    { ruta: "[]", tipo: "object", obligatorio: true, fuente: "huggingface.js list-models.ts: «const items: ApiModelInfo[] = await res.json()»" },
    { ruta: "[].id", tipo: "string", obligatorio: true, fuente: `${HF_CLIENTE}: ApiModelInfo.id` },
    { ruta: "[].tags", tipo: "array", obligatorio: false, fuente: "huggingface.js: ApiModelInfo.tags (el prefijo «license:»/«base_model:» de las etiquetas NO está verificado)" },
    { ruta: "[].pipeline_tag", tipo: "string", obligatorio: false, fuente: "huggingface.js: ApiModelInfo.pipeline_tag" },
    { ruta: "[].private", tipo: "boolean", obligatorio: false, fuente: "huggingface.js: ApiModelInfo.private" },
    { ruta: "[].siblings[].rfilename", tipo: "string", obligatorio: false, fuente: "hf_api.py RepoSibling: solo rfilename en el listado (size/lfs requieren model_info con blobs=true)" },
    { ruta: "[].cardData", tipo: "object", obligatorio: false, fuente: "huggingface.js: ApiModelInfo.cardData (list_models: parámetro cardData=True)" },
  ],
};
export const CONTRATO_HUGGING_FACE_DETALLE: Contrato = {
  proveedor: "huggingface", endpoint: "GET https://huggingface.co/api/models/{id}?blobs=true (no lo usa el buscador; solo para contrastar tamaño y sha256)",
  reglas: [
    { ruta: "id", tipo: "string", obligatorio: true, fuente: HF_CLIENTE },
    { ruta: "siblings[].rfilename", tipo: "string", obligatorio: true, fuente: "hf_api.py RepoSibling" },
    { ruta: "siblings[].size", tipo: "number", obligatorio: false, fuente: "hf_api.py RepoSibling.size (con files_metadata → blobs=True)" },
    { ruta: "siblings[].lfs.sha256", tipo: "string", obligatorio: false, fuente: "hf_api.py BlobLfsInfo.sha256 (solo archivos LFS)" },
    { ruta: "siblings[].lfs.size", tipo: "number", obligatorio: false, fuente: "hf_api.py BlobLfsInfo.size" },
  ],
};
const CV = "civitai/civitai: src/pages/api/v1/models/index.ts, model-search.service.ts, schema/model.schema.ts, schema.prisma";
export const CONTRATO_CIVITAI: Contrato = {
  proveedor: "civitai", endpoint: "GET https://civitai.com/api/v1/models?query=&limit=&types=",
  reglas: [
    { ruta: "items[]", tipo: "object", obligatorio: true, fuente: `${CV}: «const body = { items, metadata }»` },
    { ruta: "items[].id", tipo: "number", obligatorio: true, fuente: `${CV}: Model.id Int` },
    { ruta: "items[].name", tipo: "string", obligatorio: true, fuente: `${CV}: Model.name` },
    { ruta: "items[].type", tipo: "string", obligatorio: true, fuente: `${CV}: enum ModelType (Checkpoint, LORA, LoCon, DoRA, VAE, Controlnet, Upscaler, TextEncoder, CLIPVision…)` },
    { ruta: "items[].modelVersions[].files[].name", tipo: "string", obligatorio: true, fuente: `${CV}: files[].name` },
    { ruta: "items[].modelVersions[].files[].downloadUrl", tipo: "string", obligatorio: true, fuente: `${CV}: files[].downloadUrl = origen + createModelFileDownloadUrl()` },
    { ruta: "items[].modelVersions[].files[].hashes", tipo: "object", obligatorio: true, fuente: `${CV}: hashesAsObject(hashes) → {SHA256:…, AutoV2:…}` },
    { ruta: "items[].modelVersions[].files[].sizeKB", tipo: "number", obligatorio: true, fuente: `${CV}: ModelFile.sizeKB Float (¿KB = 1024 B? NO verificado)` },
    { ruta: "metadata", tipo: "object", obligatorio: true, fuente: `${CV}: metadata {nextCursor, nextPage, currentPage?, pageSize?}` },
    { ruta: "items[].nsfw", tipo: "boolean", obligatorio: false, fuente: `${CV}: Model.nsfw` },
    { ruta: "items[].allowCommercialUse", tipo: "array", obligatorio: false, fuente: `${CV}: CommercialUse[] (None|Image|RentCivit|Rent|Sell|SellMerge); su presencia en la respuesta pública NO está verificada` },
    { ruta: "items[].creator.username", tipo: "string", obligatorio: false, fuente: `${CV}: creator {username, image}` },
    { ruta: "items[].modelVersions[].baseModel", tipo: "string", obligatorio: false, fuente: `${CV}: ModelVersion.baseModel` },
    { ruta: "items[].modelVersions[].files[].type", tipo: "string", obligatorio: false, fuente: `${CV}: ModelFile.type (default «Model»)` },
    { ruta: "items[].modelVersions[].files[].metadata", tipo: "object", obligatorio: false, fuente: `${CV}: publicFileMetadata(type, metadata) (¿metadata.format? NO verificado)` },
  ],
};
const RC = "Comfy-Org/registry-backend: openapi.yml (GET /nodes/search, schemas Node y NodeVersion)";
export const CONTRATO_REGISTRO_COMFY: Contrato = {
  proveedor: "comfy-registry", endpoint: "GET https://api.comfy.org/nodes/search?search=&limit=&page=",
  reglas: [
    { ruta: "nodes[]", tipo: "object", obligatorio: true, fuente: `${RC}: respuesta 200 {total, nodes, page, limit, totalPages}` },
    { ruta: "nodes[].id", tipo: "string", obligatorio: true, fuente: `${RC}: Node.id` },
    { ruta: "total", tipo: "number", obligatorio: false, fuente: `${RC}: respuesta 200` },
    { ruta: "totalPages", tipo: "number", obligatorio: false, fuente: `${RC}: respuesta 200` },
    { ruta: "nodes[].name", tipo: "string", obligatorio: false, fuente: `${RC}: Node.name` },
    { ruta: "nodes[].description", tipo: "string", obligatorio: false, fuente: `${RC}: Node.description` },
    { ruta: "nodes[].author", tipo: "string", obligatorio: false, fuente: `${RC}: Node.author` },
    { ruta: "nodes[].license", tipo: "string", obligatorio: false, fuente: `${RC}: Node.license = «ruta al fichero LICENSE» (contenido real NO verificado)` },
    { ruta: "nodes[].repository", tipo: "string", obligatorio: false, fuente: `${RC}: Node.repository` },
    { ruta: "nodes[].status", tipo: "string", obligatorio: false, fuente: `${RC}: NodeStatus (NodeStatusActive|NodeStatusDeleted|NodeStatusBanned)` },
    { ruta: "nodes[].latest_version.version", tipo: "string", obligatorio: false, fuente: `${RC}: NodeVersion.version` },
    { ruta: "nodes[].latest_version.dependencies", tipo: "array", obligatorio: false, fuente: `${RC}: NodeVersion.dependencies (dependencias pip)` },
    { ruta: "nodes[].latest_version.downloadUrl", tipo: "string", obligatorio: false, fuente: `${RC}: NodeVersion.downloadUrl («[Output Only]»)` },
  ],
};
