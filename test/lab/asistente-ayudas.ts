// Ayudas de las pruebas del asistente ampliado (no es una prueba): constructores de archivos mínimos REALES (PNG, PDF, DOCX, XLSX,
// ZIP con datos arbitrarios, WAV/MP4 por ffmpeg lavfi) y un Ollama FALSO (servidor local que imita /api/tags, /api/show, /api/chat y
// /v1/chat/completions, además de un ComfyUI mínimo) que cuenta las llamadas y guarda lo que recibe.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { deflateRawSync, deflateSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TABLA = (() => { const t: number[] = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = TABLA[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };

export function png(ancho: number, alto: number, rgb: [number, number, number] = [200, 30, 30]): Uint8Array {
  const fila = Buffer.alloc(1 + ancho * 3); for (let x = 0; x < ancho; x++) { fila[1 + x * 3] = rgb[0]; fila[2 + x * 3] = rgb[1]; fila[3 + x * 3] = rgb[2]; }
  const crudo = Buffer.concat(Array.from({ length: alto }, () => fila));
  const trozo = (tipo: string, datos: Buffer) => { const cab = Buffer.alloc(8); cab.writeUInt32BE(datos.length, 0); cab.write(tipo, 4, "ascii"); const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(tipo), datos])), 0); return Buffer.concat([cab, datos, crc]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(ancho, 0); ihdr.writeUInt32BE(alto, 4); ihdr[8] = 8; ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), trozo("IHDR", ihdr), trozo("IDAT", deflateSync(crudo)), trozo("IEND", Buffer.alloc(0))]));
}

export type EntradaZipPrueba = { nombre: string; datos: Uint8Array; metodo?: 0 | 8; /** tamaño declarado (para simular cabeceras mentirosas) */ declarado?: number; comprimidoYa?: Uint8Array };
export function zip(entradas: EntradaZipPrueba[]): Uint8Array {
  const partes: Buffer[] = []; const central: Buffer[] = []; let off = 0;
  for (const e of entradas) {
    const metodo = e.metodo ?? 8;
    const cuerpo = e.comprimidoYa ? Buffer.from(e.comprimidoYa) : metodo === 8 ? deflateRawSync(e.datos) : Buffer.from(e.datos);
    const nombre = Buffer.from(e.nombre, "utf8"); const crc = crc32(e.datos); const tam = e.declarado ?? e.datos.length;
    const loc = Buffer.alloc(30); loc.writeUInt32LE(0x04034b50, 0); loc.writeUInt16LE(20, 4); loc.writeUInt16LE(0x0800, 6); loc.writeUInt16LE(metodo, 8); loc.writeUInt32LE(crc, 14); loc.writeUInt32LE(cuerpo.length, 18); loc.writeUInt32LE(tam, 22); loc.writeUInt16LE(nombre.length, 26);
    partes.push(loc, nombre, cuerpo);
    const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(metodo, 10); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(cuerpo.length, 20); cen.writeUInt32LE(tam, 24); cen.writeUInt16LE(nombre.length, 28); cen.writeUInt32LE(off, 42);
    central.push(cen, nombre);
    off += 30 + nombre.length + cuerpo.length;
  }
  const dc = Buffer.concat(central); const fin = Buffer.alloc(22); fin.writeUInt32LE(0x06054b50, 0); fin.writeUInt16LE(entradas.length, 8); fin.writeUInt16LE(entradas.length, 10); fin.writeUInt32LE(dc.length, 12); fin.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...partes, dc, fin]));
}
const T = (s: string) => new TextEncoder().encode(s);
export const docx = (parrafos: string[]) => zip([
  { nombre: "[Content_Types].xml", datos: T('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
  { nombre: "word/document.xml", datos: T(`<?xml version="1.0"?><w:document xmlns:w="x"><w:body>${parrafos.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join("")}</w:body></w:document>`) },
]);
export const xlsx = (hoja: string, filas: string[][]) => zip([
  { nombre: "[Content_Types].xml", datos: T('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
  { nombre: "xl/workbook.xml", datos: T(`<?xml version="1.0"?><workbook xmlns:r="r"><sheets><sheet name="${hoja}" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
  { nombre: "xl/_rels/workbook.xml.rels", datos: T('<?xml version="1.0"?><Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>') },
  { nombre: "xl/sharedStrings.xml", datos: T(`<?xml version="1.0"?><sst>${filas.flat().map((t) => `<si><t>${t}</t></si>`).join("")}</sst>`) },
  { nombre: "xl/worksheets/sheet1.xml", datos: T(`<?xml version="1.0"?><worksheet><sheetData>${filas.map((f, i) => `<row r="${i + 1}">${f.map((_, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="s"><v>${filas.slice(0, i).flat().length + j}</v></c>`).join("")}</row>`).join("")}</sheetData></worksheet>`) },
]);

/** PDF mínimo VÁLIDO escrito a mano (tabla xref con desplazamientos exactos). */
export function pdf(texto: string): Uint8Array {
  const objs = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>", "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>", "", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"];
  const flujo = `BT /F1 18 Tf 20 100 Td (${texto}) Tj ET`;
  objs[3] = `<< /Length ${flujo.length} >>\nstream\n${flujo}\nendstream`;
  let s = "%PDF-1.4\n"; const offs: number[] = [];
  objs.forEach((o, i) => { offs.push(s.length); s += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = s.length;
  s += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(s);
}

/** Genera un archivo multimedia REAL con ffmpeg (lavfi) y devuelve sus bytes. */
export function multimedia(args: string[], ext: string): Uint8Array {
  const dir = mkdtempSync(join(tmpdir(), "nx-test-media-"));
  try { const f = join(dir, `m.${ext}`); execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args, f]); return new Uint8Array(readFileSync(f)); }
  finally { rmSync(dir, { recursive: true, force: true }); }
}
/** Vídeo de 2 s con un corte de escena claro (rojo → azul, 10 fps, 160×120), con o sin audio. */
export const videoDosEscenas = (conAudio = false) => multimedia([
  "-f", "lavfi", "-i", "color=c=red:s=160x120:d=1:r=10", "-f", "lavfi", "-i", "color=c=blue:s=160x120:d=1:r=10",
  ...(conAudio ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=2"] : []),
  "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", ...(conAudio ? ["-map", "2:a"] : []), "-pix_fmt", "yuv420p",
], "mp4");
export const audioSeno = () => multimedia(["-f", "lavfi", "-i", "sine=frequency=330:duration=1.5"], "wav");

// ---- Ollama falso + ComfyUI mínimo ----------------------------------------------------------------------------------------
export type OllamaFalso = {
  server: Server; url: string; puerto: string;
  /** Llamadas recibidas (por ruta) */ llamadas: { tags: number; show: number; chatNativo: number; chatOpenAi: number };
  /** Cuerpos de /api/chat nativo (visión) y de /v1/chat/completions (asistente) */
  cuerposVision: { model: string; keep_alive?: unknown; stream?: unknown; messages: { content: string; images?: string[] }[] }[];
  mensajesAsistente: { role: string; content: string }[][];
  cerrar: () => Promise<void>;
};
export function ollamaFalso(op: { modelos?: { name: string; vision: boolean }[]; descripcion?: string; respuestaAsistente?: string } = {}): Promise<OllamaFalso> {
  const modelos = op.modelos ?? [{ name: "llava-falso:latest", vision: true }, { name: "texto-falso:latest", vision: false }];
  const o = { llamadas: { tags: 0, show: 0, chatNativo: 0, chatOpenAi: 0 }, cuerposVision: [] as OllamaFalso["cuerposVision"], mensajesAsistente: [] as OllamaFalso["mensajesAsistente"] };
  const server = createServer((req, res) => {
    const url = req.url ?? "";
    const json = (d: unknown) => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify(d)); };
    let cuerpo = ""; req.on("data", (d) => (cuerpo += d));
    req.on("end", () => {
      if (url === "/api/tags") { o.llamadas.tags++; return json({ models: modelos.map((m) => ({ name: m.name, model: m.name })) }); }
      if (url === "/api/show") { o.llamadas.show++; const m = modelos.find((x) => x.name === (JSON.parse(cuerpo) as { model: string }).model); return m ? json({ capabilities: m.vision ? ["completion", "vision"] : ["completion"] }) : (res.statusCode = 404, res.end("{}")); }
      if (url === "/api/chat" && req.method === "POST") { o.llamadas.chatNativo++; const b = JSON.parse(cuerpo); o.cuerposVision.push(b); return json({ message: { role: "assistant", content: op.descripcion ?? "Una figura roja sobre fondo azul." }, done: true }); }
      if (url === "/system_stats") return json({ system: { comfyui_version: "falso" }, devices: [] });
      if (url === "/object_info") return json({});
      if (url === "/v1/models") return json({ data: [{ id: "falso" }] });
      if (url === "/v1/chat/completions" && req.method === "POST") {
        o.llamadas.chatOpenAi++; o.mensajesAsistente.push((JSON.parse(cuerpo) as { messages: { role: string; content: string }[] }).messages);
        res.setHeader("content-type", "text/event-stream");
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: op.respuestaAsistente ?? "Entendido." } }] })}\n\n`); res.write("data: [DONE]\n\n"); res.end(); return;
      }
      res.statusCode = 404; res.end();
    });
  });
  return new Promise((ok) => server.listen(0, "127.0.0.1", () => {
    const puerto = String((server.address() as AddressInfo).port);
    ok({ server, url: `http://127.0.0.1:${puerto}`, puerto, ...o, cerrar: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) });
  }));
}
