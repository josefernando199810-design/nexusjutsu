// Integridad ESTRUCTURAL de un archivo de modelo (no es verificación de contenido): detecta TRUNCADOS e incoherencias que la
// lectura de cabecera del importador no comprueba (no valida offsets ni tamaño de datos).
//  - safetensors: tamaño esperado = 8 + longitud de cabecera + máximo `data_offsets[1]`. Archivo menor → incompleto; mayor → danado
//    (datos de más/incoherente); cabecera ilegible → danado.
//  - GGUF: se leen los metadatos y la tabla de tensores (offset + dims + tipo); el fin esperado de los datos es
//    inicioDatos + max(offset + bytes(tensor)). Tipos ggml con tamaño de bloque conocido (tabla de ggml.h); con un tipo
//    desconocido solo se comprueba la cota inferior (offset del último tensor dentro del archivo).
// Solo lectura, con límites (cabecera ≤ 100 MB, ≤ 1 M tensores). Nunca deserializa pickle. Verificado con archivos sintéticos;
// la tabla de tipos ggml cubre los tipos habituales (F32/F16/BF16/Q*_0/Q*_K/I*): otros → cota inferior.
import type { FileHandle } from "node:fs/promises";
import { abrirArchivoRegular } from "../importador/rutas.ts";
import type { EstadoIntegridad } from "./tipos.ts";

export type ResultadoIntegridad = { estado: EstadoIntegridad; motivo: string | null; esperado: number | null; real: number };

const MAX_CABECERA = 100 * 1024 * 1024;
const BYTES_DTYPE: Record<string, number> = { F64: 8, F32: 4, F16: 2, BF16: 2, F8_E4M3: 1, F8_E5M2: 1, F8_E8M0: 1, I64: 8, I32: 4, I16: 2, I8: 1, U64: 8, U32: 4, U16: 2, U8: 1, BOOL: 1 };

async function leerEn(fh: FileHandle, pos: number, n: number): Promise<Buffer> {
  const b = Buffer.alloc(n);
  let hecho = 0;
  while (hecho < n) { const { bytesRead } = await fh.read(b, hecho, n - hecho, pos + hecho); if (!bytesRead) break; hecho += bytesRead; }
  return b.subarray(0, hecho);
}

export async function integridadSafetensors(ruta: string): Promise<ResultadoIntegridad> {
  const fh = await abrirArchivoRegular(ruta);
  try {
    const real = (await fh.stat()).size;
    const mal = (motivo: string, estado: EstadoIntegridad = "danado", esperado: number | null = null): ResultadoIntegridad => ({ estado, motivo, esperado, real });
    if (real < 8) return mal("Menos de 8 bytes: falta la longitud de la cabecera.", "incompleto");
    const pre = await leerEn(fh, 0, 8);
    const largo = pre.readBigUInt64LE(0);
    if (largo === 0n || largo > BigInt(MAX_CABECERA)) return mal("Longitud de cabecera safetensors inválida.");
    const n = Number(largo);
    if (8 + n > real) return mal("La cabecera declarada es mayor que el archivo: truncado.", "incompleto", null);
    const cab = await leerEn(fh, 8, n);
    if (cab[0] !== 0x7b) return mal("La cabecera no empieza por un objeto JSON.");
    let json: Record<string, unknown>;
    try { json = JSON.parse(cab.toString("utf8")) as Record<string, unknown>; } catch { return mal("La cabecera JSON no se puede interpretar."); }
    if (typeof json !== "object" || json === null || Array.isArray(json)) return mal("La cabecera JSON no es un objeto.");
    let fin = 0;
    for (const [k, v] of Object.entries(json)) {
      if (k === "__metadata__") continue;
      const t = v as { dtype?: unknown; shape?: unknown; data_offsets?: unknown };
      if (typeof t !== "object" || t === null || !Array.isArray(t.data_offsets) || t.data_offsets.length !== 2) return mal(`El tensor «${k.slice(0, 60)}» no tiene data_offsets válidos.`);
      const [a, b] = t.data_offsets as unknown[];
      if (typeof a !== "number" || typeof b !== "number" || a < 0 || b < a) return mal(`Offsets incoherentes en «${k.slice(0, 60)}».`);
      if (Array.isArray(t.shape) && typeof t.dtype === "string" && BYTES_DTYPE[t.dtype]) {
        const elems = (t.shape as number[]).reduce((x, y) => x * y, 1);
        if (Number.isFinite(elems) && elems * BYTES_DTYPE[t.dtype] !== b - a) return mal(`El tamaño de «${k.slice(0, 60)}» no cuadra con su forma y tipo.`);
      }
      fin = Math.max(fin, b);
    }
    const esperado = 8 + n + fin;
    if (real < esperado) return mal(`Truncado: faltan ${esperado - real} bytes (esperado ${esperado}, real ${real}).`, "incompleto", esperado);
    if (real > esperado) return mal(`Tamaño incoherente: sobran ${real - esperado} bytes respecto a la cabecera.`, "danado", esperado);
    return { estado: "completo", motivo: null, esperado, real };
  } finally { await fh.close().catch(() => undefined); }
}

// [elementos por bloque, bytes por bloque] de ggml.h (tipos habituales).
const GGML: Record<number, [number, number]> = {
  0: [1, 4], 1: [1, 2], 2: [32, 18], 3: [32, 20], 6: [32, 22], 7: [32, 24], 8: [32, 34], 9: [32, 36],
  10: [256, 84], 11: [256, 110], 12: [256, 144], 13: [256, 176], 14: [256, 210], 15: [256, 292],
  24: [1, 1], 25: [1, 2], 26: [1, 4], 27: [1, 8], 28: [1, 8], 30: [1, 2],
};
const TAM_ESCALAR: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

class Lector {
  pos = 0;
  private buf: Buffer = Buffer.alloc(0);
  private ini = 0;
  private fh: FileHandle;
  private tam: number;
  constructor(fh: FileHandle, tam: number) { this.fh = fh; this.tam = tam; }
  async necesitar(n: number): Promise<Buffer> {
    if (this.pos + n > this.tam) throw new Error("fin de archivo");
    if (this.pos < this.ini || this.pos + n > this.ini + this.buf.length) {
      this.buf = await leerEn(this.fh, this.pos, Math.max(n, 1 << 20));
      this.ini = this.pos;
      if (this.buf.length < n) throw new Error("fin de archivo");
    }
    const r = this.buf.subarray(this.pos - this.ini, this.pos - this.ini + n);
    this.pos += n;
    return r;
  }
  saltar(n: number): void { if (this.pos + n > this.tam) throw new Error("fin de archivo"); this.pos += n; }
  async u32(): Promise<number> { return (await this.necesitar(4)).readUInt32LE(0); }
  async u64(): Promise<number> { const v = (await this.necesitar(8)).readBigUInt64LE(0); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("valor enorme"); return Number(v); }
  async cadena(): Promise<string> { const n = await this.u64(); if (n > 16 * 1024 * 1024) throw new Error("cadena enorme"); return (await this.necesitar(n)).toString("utf8"); }
}

async function saltarValor(l: Lector, tipo: number, prof = 0): Promise<number | null> {
  if (prof > 2) throw new Error("anidamiento excesivo");
  if (tipo === 8) { await l.cadena(); return null; }
  if (tipo === 9) {
    const t = await l.u32(); const n = await l.u64();
    if (n > 50_000_000) throw new Error("array enorme");
    if (t === 8) { for (let i = 0; i < n; i++) await l.cadena(); return null; }
    if (t === 9) { for (let i = 0; i < n; i++) await saltarValor(l, 9, prof + 1); return null; }
    const e = TAM_ESCALAR[t]; if (!e) throw new Error("tipo de array desconocido");
    l.saltar(e * n); return null;
  }
  const e = TAM_ESCALAR[tipo]; if (!e) throw new Error(`tipo de valor GGUF desconocido (${tipo})`);
  const b = await l.necesitar(e);
  return tipo === 4 ? b.readUInt32LE(0) : null;
}

export async function integridadGguf(ruta: string): Promise<ResultadoIntegridad> {
  const fh = await abrirArchivoRegular(ruta);
  try {
    const real = (await fh.stat()).size;
    const mal = (motivo: string, estado: EstadoIntegridad = "danado", esperado: number | null = null): ResultadoIntegridad => ({ estado, motivo, esperado, real });
    const l = new Lector(fh, real);
    try {
      if ((await l.necesitar(4)).toString("latin1") !== "GGUF") return mal("No empieza por la firma GGUF.");
      const version = await l.u32();
      if (version < 2 || version > 3) return mal(`Versión GGUF no soportada (${version}).`);
      const nT = await l.u64(); const nKv = await l.u64();
      if (nT > 1_000_000 || nKv > 1_000_000) return mal("Recuentos GGUF inverosímiles.");
      let alineacion = 32;
      for (let i = 0; i < nKv; i++) {
        const clave = await l.cadena(); const tipo = await l.u32();
        const v = await saltarValor(l, tipo);
        if (clave === "general.alignment" && typeof v === "number" && v > 0) alineacion = v;
      }
      const tensores: { dims: number[]; tipo: number; off: number }[] = [];
      for (let i = 0; i < nT; i++) {
        await l.cadena(); const nd = await l.u32();
        if (nd > 8) return mal("Un tensor GGUF declara demasiadas dimensiones.");
        const dims: number[] = []; for (let d = 0; d < nd; d++) dims.push(await l.u64());
        const tipo = await l.u32(); const off = await l.u64();
        tensores.push({ dims, tipo, off });
      }
      const inicio = Math.ceil(l.pos / alineacion) * alineacion;
      let esperado = inicio, exacto = true;
      for (const t of tensores) {
        const info = GGML[t.tipo];
        if (!info) { exacto = false; esperado = Math.max(esperado, inicio + t.off); continue; }
        const elems = t.dims.reduce((a, b) => a * b, 1);
        esperado = Math.max(esperado, inicio + t.off + Math.ceil(elems / info[0]) * info[1]);
      }
      if (real < esperado) return mal(`Truncado: faltan ${esperado - real} bytes${exacto ? "" : " (como mínimo)"}.`, "incompleto", exacto ? esperado : null);
      if (exacto && real > esperado && tensores.length) return mal(`Tamaño incoherente: sobran ${real - esperado} bytes.`, "danado", esperado);
      return { estado: "completo", motivo: null, esperado: exacto ? esperado : null, real };
    } catch (e) {
      const m = (e as Error).message;
      return mal(m === "fin de archivo" ? "Truncado: la cabecera GGUF termina antes de lo declarado." : `Cabecera GGUF inválida: ${m}.`, m === "fin de archivo" ? "incompleto" : "danado");
    }
  } finally { await fh.close().catch(() => undefined); }
}
