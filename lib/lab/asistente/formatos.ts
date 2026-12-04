// Formatos de adjuntos del asistente (chat completo y flotante): detección por FIRMA (bytes mágicos), coherencia con la extensión
// y límites por tipo. Nunca se confía en la extensión ni en el content-type que diga el navegador; un .png con contenido de .exe se
// rechaza. Los ZIP solo se inspeccionan en memoria (analisis/zip.ts): rutas peligrosas o bombas de compresión se rechazan.
// Texto/código/JSON no tienen firma: se admiten por extensión de una lista cerrada Y contenido sin bytes nulos, UTF-8 válido y sin
// firma de ejecutable. Ejecutables (MZ, ELF, Mach-O) se rechazan siempre. Tipos del contrato: docs/lab/asistente/CONTRATO_CHAT.md.
import { detectFormat } from "../workflows/formato.ts";
import { esEjecutable, LIMITES_ZIP, listarZip, rutaPeligrosa } from "./analisis/zip.ts";

export type TipoAdjunto = "imagen" | "video" | "audio" | "pdf" | "word" | "excel" | "texto" | "json" | "workflow" | "zip" | "codigo" | "otro";
export type FormatoAdjunto = { tipo: TipoAdjunto; formato: string; mime: string; ext: string };
export type ResultadoFormato = { ok: true; formato: FormatoAdjunto } | { ok: false; motivo: string };

export const MAX_ADJUNTOS_POR_MENSAJE = 10;
/** Tope absoluto de un adjunto: el cuerpo HTTP del laboratorio admite como máximo 30 MB. */
export const MAX_ADJUNTO_TOTAL = 30 * 1024 * 1024;
const MB = 1024 * 1024;
export const LIMITE_POR_TIPO: Record<TipoAdjunto, number> = {
  imagen: 20 * MB, video: 30 * MB, audio: 30 * MB, pdf: 25 * MB, word: 15 * MB, excel: 15 * MB,
  texto: 2 * MB, json: 5 * MB, workflow: 5 * MB, zip: 25 * MB, codigo: 2 * MB, otro: 0,
};

const TEXTO_EXT = new Set(["txt", "md", "csv", "tsv", "log"]);
const CODIGO_EXT = new Set(["js", "mjs", "cjs", "ts", "tsx", "jsx", "py", "html", "htm", "css", "java", "c", "h", "cpp", "hpp", "cs", "go", "rs", "php", "rb", "sql", "sh", "bat", "ps1", "yml", "yaml", "toml", "ini", "xml", "cfg", "lua", "kt", "swift"]);
const MIME_TEXTO: Record<string, string> = { csv: "text/csv", md: "text/markdown", html: "text/plain", htm: "text/plain", xml: "text/plain" };

const extDe = (nombre: string) => { const i = nombre.lastIndexOf("."); return i >= 0 ? nombre.slice(i + 1).toLowerCase() : ""; };
const asc = (b: Uint8Array, i: number, s: string) => b.length >= i + s.length && [...s].every((c, k) => b[i + k] === c.charCodeAt(0));
const bytes = (b: Uint8Array, i: number, ...v: number[]) => b.length >= i + v.length && v.every((x, k) => b[i + k] === x);

type Firma = { tipo: TipoAdjunto; formato: string; mime: string; exts: string[] };
function firmaBinaria(b: Uint8Array): Firma | "zip" | "ejecutable" | null {
  if (bytes(b, 0, 0x4d, 0x5a) || bytes(b, 0, 0x7f, 0x45, 0x4c, 0x46) || bytes(b, 0, 0xcf, 0xfa, 0xed, 0xfe) || bytes(b, 0, 0xfe, 0xed, 0xfa, 0xce) || bytes(b, 0, 0xfe, 0xed, 0xfa, 0xcf) || bytes(b, 0, 0xca, 0xfe, 0xba, 0xbe)) return "ejecutable";
  if (bytes(b, 0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { tipo: "imagen", formato: "png", mime: "image/png", exts: ["png"] };
  if (bytes(b, 0, 0xff, 0xd8, 0xff)) return { tipo: "imagen", formato: "jpeg", mime: "image/jpeg", exts: ["jpg", "jpeg"] };
  if (asc(b, 0, "GIF87a") || asc(b, 0, "GIF89a")) return { tipo: "imagen", formato: "gif", mime: "image/gif", exts: ["gif"] };
  if (asc(b, 0, "RIFF") && asc(b, 8, "WEBP")) return { tipo: "imagen", formato: "webp", mime: "image/webp", exts: ["webp"] };
  if (asc(b, 0, "RIFF") && asc(b, 8, "WAVE")) return { tipo: "audio", formato: "wav", mime: "audio/wav", exts: ["wav"] };
  if (asc(b, 0, "RIFF") && asc(b, 8, "AVI ")) return { tipo: "video", formato: "avi", mime: "video/x-msvideo", exts: ["avi"] };
  if (asc(b, 4, "ftyp")) {
    const marca = String.fromCharCode(...b.slice(8, 12));
    if (/^M4A/.test(marca)) return { tipo: "audio", formato: "m4a", mime: "audio/mp4", exts: ["m4a"] };
    if (marca.startsWith("qt")) return { tipo: "video", formato: "mov", mime: "video/quicktime", exts: ["mov"] };
    return { tipo: "video", formato: "mp4", mime: "video/mp4", exts: ["mp4", "m4v", "mov"] };
  }
  if (bytes(b, 0, 0x1a, 0x45, 0xdf, 0xa3)) return { tipo: "video", formato: "webm", mime: "video/webm", exts: ["webm", "mkv"] };
  if (asc(b, 0, "ID3") || bytes(b, 0, 0xff, 0xfb) || bytes(b, 0, 0xff, 0xf3) || bytes(b, 0, 0xff, 0xf2)) return { tipo: "audio", formato: "mp3", mime: "audio/mpeg", exts: ["mp3"] };
  if (asc(b, 0, "OggS")) return { tipo: "audio", formato: "ogg", mime: "audio/ogg", exts: ["ogg", "oga", "opus"] };
  if (asc(b, 0, "fLaC")) return { tipo: "audio", formato: "flac", mime: "audio/flac", exts: ["flac"] };
  if (asc(b, 0, "%PDF-")) return { tipo: "pdf", formato: "pdf", mime: "application/pdf", exts: ["pdf"] };
  if (bytes(b, 0, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1)) return { tipo: "otro", formato: "ole", mime: "application/octet-stream", exts: ["doc", "xls"] };
  if (asc(b, 0, "PK\x03\x04") || asc(b, 0, "PK\x05\x06")) return "zip";
  return null;
}

/** Detecta tipo y formato REAL del adjunto. `motivo` en español cuando se rechaza (415). */
export function detectarAdjunto(nombre: string, datos: Uint8Array): ResultadoFormato {
  const ext = extDe(String(nombre ?? ""));
  if (!(datos instanceof Uint8Array) || datos.length === 0) return { ok: false, motivo: "El archivo está vacío." };
  const f = firmaBinaria(datos);
  if (f === "ejecutable") return { ok: false, motivo: "Los ejecutables no se admiten como adjunto." };
  if (f === "zip") return detectarZip(ext, datos);
  if (f) {
    if (f.formato === "ole") {
      if (ext !== "doc" && ext !== "xls") return { ok: false, motivo: "Documento antiguo de Office con una extensión no admitida (usa .doc o .xls)." };
      return { ok: true, formato: { tipo: ext === "doc" ? "word" : "excel", formato: ext, mime: ext === "doc" ? "application/msword" : "application/vnd.ms-excel", ext } };
    }
    if (ext && !f.exts.includes(ext)) return { ok: false, motivo: `La extensión .${ext} no coincide con el contenido (${f.formato}).` };
    return { ok: true, formato: { tipo: f.tipo, formato: f.formato, mime: f.mime, ext: ext || f.exts[0] } };
  }
  // Sin firma binaria conocida: solo texto con extensión de la lista cerrada.
  const esJson = ext === "json";
  if (!TEXTO_EXT.has(ext) && !CODIGO_EXT.has(ext) && !esJson) {
    return { ok: false, motivo: ext ? `Formato no admitido (.${ext}): el contenido no coincide con ningún formato conocido.` : "Formato no admitido: sin extensión y sin firma reconocible." };
  }
  const motivo = rechazoTexto(datos);
  if (motivo) return { ok: false, motivo: `El contenido no es texto válido (${motivo}), aunque la extensión sea .${ext}.` };
  if (esJson) {
    let valor: unknown;
    try { valor = JSON.parse(new TextDecoder("utf-8").decode(datos)); } catch { return { ok: false, motivo: "El archivo .json no es JSON válido." }; }
    const comfy = detectFormat(valor) !== "desconocido";
    return { ok: true, formato: { tipo: comfy ? "workflow" : "json", formato: comfy ? "workflow-comfyui" : "json", mime: "application/json", ext } };
  }
  if (TEXTO_EXT.has(ext)) return { ok: true, formato: { tipo: "texto", formato: ext, mime: MIME_TEXTO[ext] ?? "text/plain", ext } };
  return { ok: true, formato: { tipo: "codigo", formato: ext, mime: MIME_TEXTO[ext] ?? "text/plain", ext } };
}

/** null si parece texto UTF-8 legible; si no, el motivo. */
function rechazoTexto(datos: Uint8Array): string | null {
  const muestra = datos.subarray(0, 65536);
  if (muestra.includes(0)) return "contiene bytes nulos";
  try { new TextDecoder("utf-8", { fatal: true }).decode(muestra, { stream: datos.length > muestra.length }); } catch { return "no es UTF-8"; }
  return null;
}

function detectarZip(ext: string, datos: Uint8Array): ResultadoFormato {
  const l = listarZip(datos, LIMITES_ZIP);
  if (!l.ok) return { ok: false, motivo: l.motivo };
  const mala = l.entradas.find((e) => rutaPeligrosa(e.nombre));
  if (mala) return { ok: false, motivo: `ZIP rechazado: la entrada «${mala.nombre.slice(0, 60).replace(/[^\p{L}\p{N} ._/\\()-]/gu, "_")}» tiene una ruta peligrosa.` };
  const nombres = new Set(l.entradas.map((e) => e.nombre));
  const office = nombres.has("[Content_Types].xml");
  if (ext === "docx") {
    return nombres.has("word/document.xml") && office ? { ok: true, formato: { tipo: "word", formato: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext } } : { ok: false, motivo: "El archivo .docx no es un documento de Word válido." };
  }
  if (ext === "xlsx") {
    return nombres.has("xl/workbook.xml") && office ? { ok: true, formato: { tipo: "excel", formato: "xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext } } : { ok: false, motivo: "El archivo .xlsx no es una hoja de Excel válida." };
  }
  if (ext && ext !== "zip") return { ok: false, motivo: `La extensión .${ext} no coincide con el contenido (ZIP).` };
  return { ok: true, formato: { tipo: "zip", formato: "zip", mime: "application/zip", ext: "zip" } };
}

export { esEjecutable };
export const limiteDe = (tipo: TipoAdjunto) => LIMITE_POR_TIPO[tipo] ?? 0;
/** Nombre de la clase de contenido que puede mostrarse en línea en el navegador (solo imágenes; el resto se descarga). */
export const esImagen = (tipo: string | undefined) => tipo === "imagen";
