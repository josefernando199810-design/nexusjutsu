// Analizadores aislados por proveedor (JSON ya decodificado → resultados crudos). Defensivos: todo campo puede faltar o venir con
// otro tipo; nunca lanzan. ESTADO DE LOS FORMATOS (sin validación real: en esta sesión no se llamó a ninguna API):
//  - Hugging Face  GET /api/models?search=&limit=&full=true → array de {id, author, downloads, likes, tags[], pipeline_tag,
//    library_name, gated, cardData{license, license_name, base_model}, siblings[{rfilename, size?, lfs?{sha256,size}}]}.
//    FORMATO SUPUESTO desde memoria; el tamaño y el sha256 solo aparecen si la respuesta los trae (el listado normalmente no).
//  - Civitai       GET /api/v1/models?query=&limit=&types= → {items:[{id, name, type, nsfw, allowCommercialUse, creator{username},
//    modelVersions:[{name, baseModel, downloadUrl, files:[{name, sizeKB, type, metadata{format}, hashes{SHA256}, downloadUrl}]}]}]}.
//    FORMATO SUPUESTO desde memoria (allowCommercialUse puede ser lista o texto según la versión de la API).
//  - ComfyUI Registry  GET https://api.comfy.org/nodes/search?search=&limit= → {nodes:[{id, name, description, author, license,
//    repository, downloads, latest_version{version, dependencies[], downloadUrl}}]}.  FORMATO SUPUESTO: es el menos seguro.
// Cuando Codex tenga una respuesta real, solo hay que ajustar estas tres funciones y sus ejemplos en test/lab/buscador-analizadores.
import type { ArchivoRemoto, FormatoArchivo, Proveedor, ResultadoCrudo, TipoRecurso } from "./tipos.ts";

const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);
const txt = (x: unknown, max = 300): string | null => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : null);
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : null);
const sha = (x: unknown): string | null => (typeof x === "string" && /^[0-9a-fA-F]{64}$/.test(x.trim()) ? x.trim().toLowerCase() : null);

/** Formato por extensión (pickle = lo que puede ejecutar código al cargarse: nunca se descarga). */
export function formatoDeNombre(nombre: string): FormatoArchivo {
  const n = nombre.toLowerCase();
  if (n.endsWith(".safetensors")) return "safetensors";
  if (n.endsWith(".gguf")) return "gguf";
  if (n.endsWith(".onnx")) return "onnx";
  if (n.endsWith(".json")) return "json";
  if (n.endsWith(".zip")) return "zip";
  if (/\.(ckpt|pt|pth|bin|pkl|pickle)$/.test(n)) return "pickle";
  return "otro";
}

const MOTIVO_PICKLE = "Formato pickle (puede ejecutar código al cargarse): no se descargará.";
export function archivoRemoto(nombre: string, url: string | null, tamano: number | null, sha256: string | null, formato?: FormatoArchivo): ArchivoRemoto {
  const f = formato ?? formatoDeNombre(nombre);
  const noSeguro = f === "pickle";
  const sinUrl = !url;
  // Lo descargable en un buscador de modelos son pesos seguros; zip solo para nodos (lo decide el analizador al construirlo).
  const tipoNoPermitido = f === "otro" || f === "json";
  return {
    nombre: nombre.slice(0, 200), tamano, sha256, formato: f, url,
    descargable: !noSeguro && !sinUrl && !tipoNoPermitido,
    motivoNoDescarga: noSeguro ? MOTIVO_PICKLE : sinUrl ? "El proveedor no da un enlace directo." : tipoNoPermitido ? "Formato no reconocido como pesos de modelo." : null,
  };
}

const sinNada = (): { resultados: ResultadoCrudo[]; avisos: string[] } => ({ resultados: [], avisos: [] });

// ---------- Hugging Face ----------
function tipoHF(id: string, tags: string[], pipeline: string | null, nombres: string[]): TipoRecurso {
  const t = tags.map((x) => x.toLowerCase());
  const n = `${id} ${nombres.join(" ")}`.toLowerCase();
  if (t.includes("lora") || /(^|[-_/ ])lora([-_. /]|$)/.test(n)) return "lora";
  if (t.includes("controlnet") || /controlnet/.test(n)) return "controlnet";
  if (/(^|[-_/ ])vae([-_. /]|$)/.test(n)) return "vae";
  if (/esrgan|upscal|swinir/.test(n)) return "upscaler";
  if (/text[-_]?encoder|(^|[-_/ ])(t5|umt5|clip-l|clip_l)/.test(n)) return "text-encoder";
  if (/clip[-_]?vision/.test(n)) return "clip-vision";
  if (pipeline && /text-to-video|image-to-video/.test(pipeline)) return "diffusion-video";
  if (pipeline && /text-to-image|image-to-image/.test(pipeline)) return "checkpoint";
  return "otro";
}

export function analizarHuggingFace(json: unknown, limite = 20): { resultados: ResultadoCrudo[]; avisos: string[] } {
  const out = sinNada();
  const lista = Array.isArray(json) ? json : arr(obj(json).models);
  if (!Array.isArray(json) && !Array.isArray(obj(json).models)) { out.avisos.push("Respuesta de Hugging Face con un formato inesperado."); return out; }
  for (const bruto of lista) {
    if (out.resultados.length >= limite) break;
    const m = obj(bruto);
    const id = txt(m.id ?? m.modelId, 200);
    if (!id || m.private === true) continue;
    const tags = arr(m.tags).filter((x): x is string => typeof x === "string").slice(0, 100);
    const card = obj(m.cardData);
    const licTag = tags.find((x) => x.startsWith("license:"))?.slice(8) ?? null;
    const licencia = txt(card.license) ?? licTag;
    const licExtra = [txt(card.license_name), txt(card.license_link)].filter(Boolean).join(" ") || null;
    const baseTag = tags.find((x) => x.startsWith("base_model:"));
    const baseTxt = (() => {
      const b = card.base_model;
      if (typeof b === "string") return txt(b);
      if (Array.isArray(b) && typeof b[0] === "string") return txt(b[0]);
      return baseTag ? txt(baseTag.replace(/^base_model:(\w+:)?/, "")) : null;
    })();
    const siblings = arr(m.siblings).map(obj).slice(0, 300);
    const archivos: ArchivoRemoto[] = [];
    for (const s of siblings) {
      const nombre = txt(s.rfilename, 300);
      if (!nombre) continue;
      const f = formatoDeNombre(nombre);
      if (f === "otro" || f === "json" || f === "zip") continue; // README, config, imágenes…: no son pesos
      const lfs = obj(s.lfs);
      const url = `https://huggingface.co/${id}/resolve/main/${nombre.split("/").map(encodeURIComponent).join("/")}`;
      archivos.push(archivoRemoto(nombre, url, num(lfs.size) ?? num(s.size), sha(lfs.sha256) ?? sha(lfs.oid), f));
    }
    const avisos: string[] = [];
    if (m.gated === true || txt(m.gated)) avisos.push("Repositorio con acceso condicionado: hay que aceptar su licencia con una cuenta y un token en el proveedor.");
    if (!siblings.length) avisos.push("La respuesta no lista archivos: abre la ficha del proveedor para elegir uno.");
    out.resultados.push({
      idProveedor: id, proveedor: "huggingface", nombre: id.split("/").pop() ?? id, autor: txt(m.author) ?? (id.includes("/") ? id.split("/")[0] : null),
      urlPagina: `https://huggingface.co/${id}`, descripcion: txt(m.pipeline_tag), tipo: tipoHF(id, tags, txt(m.pipeline_tag), archivos.map((a) => a.nombre)),
      baseTexto: baseTxt, licenciaTexto: licencia, licenciaExtra: licExtra, archivos, dependencias: baseTxt ? [`Modelo base: ${baseTxt}`] : [], avisos,
    });
  }
  return out;
}

// ---------- Civitai ----------
const TIPO_CIVITAI: Record<string, TipoRecurso> = {
  checkpoint: "checkpoint", lora: "lora", locon: "lora", dora: "lora", vae: "vae", controlnet: "controlnet", upscaler: "upscaler", workflows: "workflow",
};

export function analizarCivitai(json: unknown, limite = 20): { resultados: ResultadoCrudo[]; avisos: string[] } {
  const out = sinNada();
  const raiz = obj(json);
  if (!Array.isArray(raiz.items)) { out.avisos.push("Respuesta de Civitai con un formato inesperado."); return out; }
  for (const bruto of raiz.items) {
    if (out.resultados.length >= limite) break;
    const m = obj(bruto);
    const idNum = typeof m.id === "number" || typeof m.id === "string" ? String(m.id) : null;
    const nombre = txt(m.name, 200);
    if (!idNum || !nombre || !/^\d{1,12}$/.test(idNum)) continue;
    const versiones = arr(m.modelVersions).map(obj);
    const v = versiones[0] ?? {};
    const archivos: ArchivoRemoto[] = [];
    for (const f of arr(v.files).map(obj).slice(0, 30)) {
      const n = txt(f.name, 200);
      if (!n) continue;
      const tipoArchivo = (txt(f.type) ?? "").toLowerCase();
      if (tipoArchivo && !["model", "pruned model", "vae"].includes(tipoArchivo)) continue; // «Training Data», «Config»…
      const meta = obj(f.metadata);
      const fmtMeta = (txt(meta.format) ?? "").toLowerCase();
      const formato: FormatoArchivo = fmtMeta === "safetensor" || fmtMeta === "safetensors" ? "safetensors" : fmtMeta === "gguf" ? "gguf" : fmtMeta.includes("pickle") ? "pickle" : formatoDeNombre(n);
      const kb = num(f.sizeKB);
      const hashes = obj(f.hashes);
      const url = txt(f.downloadUrl, 500) ?? txt(v.downloadUrl, 500);
      archivos.push(archivoRemoto(n, url && /^https:\/\//.test(url) ? url : null, kb === null ? null : Math.round(kb * 1024), sha(hashes.SHA256) ?? sha(hashes.sha256), formato));
    }
    const cu = m.allowCommercialUse;
    const usoCom = Array.isArray(cu) ? cu.filter((x): x is string => typeof x === "string") : typeof cu === "string" ? [cu] : [];
    const comercial = usoCom.some((x) => /sell|rent|image/i.test(x)) ? "permite uso comercial (según Civitai)" : cu === undefined ? "" : "sin uso comercial según Civitai";
    const avisos: string[] = [];
    if (m.nsfw === true) avisos.push("Marcado como contenido adulto por el proveedor.");
    const tipoRaw = (txt(m.type) ?? "").toLowerCase();
    const tipo = TIPO_CIVITAI[tipoRaw] ?? "otro";
    if (tipoRaw === "textualinversion" || tipoRaw === "hypernetwork") avisos.push(`Tipo «${tipoRaw}» no gestionado por la biblioteca.`);
    out.resultados.push({
      idProveedor: idNum, proveedor: "civitai", nombre, autor: txt(obj(m.creator).username), urlPagina: `https://civitai.com/models/${idNum}`,
      descripcion: txt(v.name), tipo, baseTexto: txt(v.baseModel),
      // Civitai no da un identificador de licencia: solo permisos. Sin licencia nombrada = desconocida (con el matiz comercial como texto extra).
      licenciaTexto: txt(m.licence ?? m.license), licenciaExtra: comercial || null, archivos, dependencias: [], avisos, nsfw: m.nsfw === true,
    });
  }
  return out;
}

// ---------- ComfyUI Registry ----------
export function analizarRegistroComfy(json: unknown, limite = 20): { resultados: ResultadoCrudo[]; avisos: string[] } {
  const out = sinNada();
  const raiz = obj(json);
  if (!Array.isArray(raiz.nodes)) { out.avisos.push("Respuesta del registro de ComfyUI con un formato inesperado."); return out; }
  for (const bruto of raiz.nodes) {
    if (out.resultados.length >= limite) break;
    const n = obj(bruto);
    const id = txt(n.id, 120);
    if (!id) continue;
    const ver = obj(n.latest_version);
    // `license` puede venir como texto JSON ({"file":"LICENSE"} o {"text":"MIT"}) o como texto plano.
    let lic = txt(n.license);
    if (lic && lic.startsWith("{")) { try { const o = obj(JSON.parse(lic)); lic = txt(o.text) ?? (txt(o.file) ? null : lic); } catch { /* texto plano raro */ } }
    const url = txt(ver.downloadUrl, 500);
    const deps = arr(ver.dependencies).filter((x): x is string => typeof x === "string").slice(0, 40).map((x) => `Paquete Python: ${x.slice(0, 80)}`);
    const archivo: ArchivoRemoto = {
      nombre: `${id}${txt(ver.version) ? `-${txt(ver.version)}` : ""}.zip`, tamano: null, sha256: null, formato: "zip", url: url && /^https:\/\//.test(url) ? url : null,
      descargable: Boolean(url && /^https:\/\//.test(url)), motivoNoDescarga: url ? null : "El registro no da enlace de descarga.",
    };
    out.resultados.push({
      idProveedor: id, proveedor: "comfy-registry", nombre: txt(n.name, 200) ?? id, autor: txt(n.author), urlPagina: txt(n.repository, 300) ?? `https://registry.comfy.org/nodes/${encodeURIComponent(id)}`,
      descripcion: txt(n.description, 400), tipo: "custom-node", baseTexto: null, licenciaTexto: lic, archivos: [archivo], dependencias: deps,
      avisos: ["Un nodo personalizado es CÓDIGO que se ejecuta en tu equipo: instálalo solo si confías en su autor."],
    });
  }
  return out;
}

// ---------- Definición de proveedores ----------
const ENCABEZADOS_BASE = { accept: "application/json", "user-agent": "nexusjutsu-buscador" };
const conToken = (h: Record<string, string>, token: string | null) => (token ? { ...h, authorization: `Bearer ${token}` } : h);
const TIPOS_CIVITAI: Partial<Record<TipoRecurso, string>> = { checkpoint: "Checkpoint", lora: "LORA", vae: "VAE", controlnet: "Controlnet", upscaler: "Upscaler" };

export const HUGGING_FACE: Proveedor = {
  id: "huggingface", nombre: "Hugging Face", hosts: ["huggingface.co"],
  construir(consulta, _f, limite, token) {
    const q = new URLSearchParams({ search: consulta, limit: String(limite), full: "true" });
    return { url: `https://huggingface.co/api/models?${q}`, headers: conToken(ENCABEZADOS_BASE, token) };
  },
  analizar: analizarHuggingFace,
};
export const CIVITAI: Proveedor = {
  id: "civitai", nombre: "Civitai", hosts: ["civitai.com"],
  construir(consulta, f, limite, token) {
    const q = new URLSearchParams({ query: consulta, limit: String(limite) });
    const t = f.tipo ? TIPOS_CIVITAI[f.tipo] : undefined;
    if (t) q.set("types", t);
    return { url: `https://civitai.com/api/v1/models?${q}`, headers: conToken(ENCABEZADOS_BASE, token) };
  },
  analizar: analizarCivitai,
};
export const REGISTRO_COMFY: Proveedor = {
  id: "comfy-registry", nombre: "Registro de ComfyUI", hosts: ["api.comfy.org"],
  construir(consulta, _f, limite, token) {
    const q = new URLSearchParams({ search: consulta, limit: String(limite) });
    return { url: `https://api.comfy.org/nodes/search?${q}`, headers: conToken(ENCABEZADOS_BASE, token) };
  },
  analizar: analizarRegistroComfy,
};
export const PROVEEDORES_INTEGRADOS: readonly Proveedor[] = [HUGGING_FACE, CIVITAI, REGISTRO_COMFY];
