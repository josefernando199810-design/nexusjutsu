// Análisis local de documentos: PDF (pdftotext), Word .docx y Excel .xlsx (ZIP leído EN MEMORIA con zlib y límites). .doc/.xls antiguos
// → «no-disponible» (formato binario sin lector local). Defensas: tamaño de entrada y de salida acotados (zip bombs), nº de entradas,
// solo se leen partes concretas del paquete (nunca se extrae a disco), el XML se trata con expresiones acotadas (sin parser con entidades
// externas). El texto resultante es contenido NO CONFIABLE del archivo del usuario.
import type { Herramientas } from "./herramientas.ts";
import { leerEntradaZip, listarZip, type EntradaZip } from "./zip.ts";
import type { ResultadoAnalisis } from "./tipos.ts";
import { recortar } from "./tipos.ts";

const MAX_XML = 6 * 1024 * 1024;
const entidades = (s: string) => s.replace(/&(lt|gt|amp|quot|apos|#\d{1,6}|#x[0-9a-f]{1,5});/gi, (_m, e: string) => {
  const t = e.toLowerCase();
  if (t === "lt") return "<"; if (t === "gt") return ">"; if (t === "amp") return "&"; if (t === "quot") return '"'; if (t === "apos") return "'";
  const n = t.startsWith("#x") ? parseInt(t.slice(2), 16) : parseInt(t.slice(1), 10);
  return n > 0 && n < 0x110000 && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : "";
});

export async function analizarPdf(ruta: string, h: Herramientas, signal?: AbortSignal): Promise<ResultadoAnalisis> {
  const est = (await h.estado()).pdftotext;
  if (!est.disponible) return { estado: "no-disponible", resumen: "PDF adjunto: no se pudo leer su texto.", motivo: est.motivo };
  const r = await h.ejecutar("pdftotext", ["-enc", "UTF-8", "-l", "40", "-nopgbrk", ruta, "-"], { timeoutMs: 60_000, maxBuffer: 4 * 1024 * 1024, signal });
  if (r.agotado) return { estado: "error", resumen: "PDF adjunto: la lectura tardó demasiado.", motivo: "pdftotext superó el tiempo máximo." };
  if (r.code !== 0) return { estado: "error", resumen: "PDF adjunto: no se pudo leer.", motivo: "pdftotext no pudo leer el archivo (¿PDF cifrado o dañado?)." };
  const texto = r.stdout.toString("utf8").replace(/\r/g, "").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!texto) return { estado: "listo", resumen: "PDF sin texto extraíble (puede ser un documento escaneado: no hay OCR local)." };
  return { estado: "listo", resumen: `Texto del PDF (primeras 40 páginas):\n${recortar(texto, 8000)}` };
}

function parte(datos: Uint8Array, entradas: EntradaZip[], nombre: string): string | null {
  const e = entradas.find((x) => x.nombre === nombre);
  if (!e) return null;
  const l = leerEntradaZip(datos, e, MAX_XML);
  return l.ok ? new TextDecoder("utf-8").decode(l.datos) : null;
}

export function analizarDocx(datos: Uint8Array): ResultadoAnalisis {
  const l = listarZip(datos);
  if (!l.ok) return { estado: "error", resumen: "Documento Word no legible.", motivo: l.motivo };
  const xml = parte(datos, l.entradas, "word/document.xml");
  if (xml === null) return { estado: "error", resumen: "Documento Word no legible.", motivo: "No se pudo leer word/document.xml (dañado o demasiado grande)." };
  const parrafos: string[] = [];
  for (const p of xml.split(/<\/w:p>/)) {
    const t = entidades(p.replace(/<w:tab\s*\/>/g, "\t").replace(/<w:br\s*\/>/g, "\n").replace(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g, "$1\u0001").replace(/<[^>]*>/g, "").replace(/\u0001/g, "")).trim();
    if (t) parrafos.push(t);
    if (parrafos.length >= 2000) break;
  }
  if (!parrafos.length) return { estado: "listo", resumen: "Documento Word sin texto." };
  return { estado: "listo", resumen: `Texto del documento Word (${parrafos.length} párrafos):\n${recortar(parrafos.join("\n"), 8000)}` };
}

const colNum = (ref: string) => { let n = 0; for (const ch of ref.replace(/\d+/g, "")) n = n * 26 + (ch.charCodeAt(0) - 64); return n; };

export function analizarXlsx(datos: Uint8Array): ResultadoAnalisis {
  const l = listarZip(datos);
  if (!l.ok) return { estado: "error", resumen: "Hoja de Excel no legible.", motivo: l.motivo };
  const libro = parte(datos, l.entradas, "xl/workbook.xml");
  if (libro === null) return { estado: "error", resumen: "Hoja de Excel no legible.", motivo: "No se pudo leer xl/workbook.xml." };
  const rels = parte(datos, l.entradas, "xl/_rels/workbook.xml.rels") ?? "";
  const destinos = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /\bId="([^"]{1,64})"/.exec(m[0])?.[1], t = /\bTarget="([^"]{1,200})"/.exec(m[0])?.[1];
    if (id && t) destinos.set(id, t.startsWith("/") ? t.slice(1) : `xl/${t}`);
  }
  const compartidas: string[] = [];
  const ss = parte(datos, l.entradas, "xl/sharedStrings.xml");
  if (ss) for (const si of ss.split(/<\/si>/)) {
    if (compartidas.length >= 20000) break;
    if (!/<si\b/.test(si)) continue;
    compartidas.push(entidades([...si.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join("")));
  }
  const hojas = [...libro.matchAll(/<sheet\b[^>]*>/g)].slice(0, 5).map((m) => ({ nombre: entidades(/\bname="([^"]{0,100})"/.exec(m[0])?.[1] ?? "Hoja"), rid: /\br:id="([^"]{1,64})"/.exec(m[0])?.[1] ?? "" }));
  const salida: string[] = [`Libro de Excel con ${hojas.length} hoja(s) leída(s) (máximo 5; 50 filas y 20 columnas por hoja).`];
  let leidas = 0;
  for (const [i, h] of hojas.entries()) {
    const xml = parte(datos, l.entradas, destinos.get(h.rid) ?? `xl/worksheets/sheet${i + 1}.xml`);
    if (xml === null) { salida.push(`Hoja «${h.nombre}»: no se pudo leer.`); continue; }
    leidas++;
    salida.push(`Hoja «${h.nombre}»:`);
    let filas = 0;
    for (const fila of xml.split(/<\/row>/)) {
      if (filas >= 50) { salida.push("… (más filas omitidas)"); break; }
      const celdas: string[] = [];
      for (const c of fila.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /\br="([A-Z]{1,3}\d{1,7})"/.exec(c[1])?.[1];
        if (!ref || !c[2]) continue;
        const col = colNum(ref);
        if (col > 20) continue;
        const tipo = /\bt="([a-zA-Z]+)"/.exec(c[1])?.[1];
        let v: string;
        if (tipo === "inlineStr") v = entidades([...c[2].matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(""));
        else { const raw = /<v>([^<]*)<\/v>/.exec(c[2])?.[1] ?? ""; v = tipo === "s" ? (compartidas[Number(raw)] ?? "") : entidades(raw); }
        while (celdas.length < col - 1) celdas.push("");
        celdas[col - 1] = v;
      }
      if (celdas.some((x) => x !== "")) { salida.push(celdas.join("\t")); filas++; }
    }
  }
  if (!leidas) return { estado: "error", resumen: "Hoja de Excel sin hojas legibles.", motivo: "No se pudo leer ninguna hoja." };
  return { estado: "listo", resumen: recortar(salida.join("\n"), 8000) };
}

export const analizarOffice97 = (que: "Word" | "Excel"): ResultadoAnalisis => ({
  estado: "no-disponible", resumen: `Documento antiguo de ${que} (.${que === "Word" ? "doc" : "xls"}): no se pudo leer su contenido.`,
  motivo: `Los formatos antiguos de Office (.doc/.xls) no se leen en local. Guárdalo como ${que === "Word" ? ".docx" : ".xlsx"} y vuelve a adjuntarlo.`,
});
