// Ayudas SINTÉTICAS para las pruebas de lib/lab/modelos: crean archivos pequeños (o dispersos) en un directorio temporal.
import { mkdtemp, open, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export type TensorDef = { nombre: string; dtype: string; shape: number[] };
const BYTES: Record<string, number> = { F32: 4, F16: 2, BF16: 2, F8_E4M3: 1, F8_E5M2: 1, I8: 1, U8: 1 };

export const dirTemporal = (): Promise<string> => mkdtemp(join(tmpdir(), "nexus-modelos-"));

/** Escribe un safetensors válido; el área de datos es dispersa (truncate), no ocupa disco real. */
export async function escribirSafetensors(ruta: string, tensores: TensorDef[], metadata?: Record<string, string>): Promise<void> {
  const cab: Record<string, unknown> = {};
  if (metadata) cab["__metadata__"] = metadata;
  let off = 0;
  for (const t of tensores) {
    const n = t.shape.reduce((a, b) => a * b, 1) * BYTES[t.dtype];
    cab[t.nombre] = { dtype: t.dtype, shape: t.shape, data_offsets: [off, off + n] };
    off += n;
  }
  const json = Buffer.from(JSON.stringify(cab), "utf8");
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(BigInt(json.length));
  const fh = await open(ruta, "w");
  try {
    await fh.write(Buffer.concat([len, json]), 0, 8 + json.length, 0);
    await fh.truncate(8 + json.length + off);
  } finally { await fh.close(); }
}

/** Safetensors con cabecera de longitud arbitraria declarada (para casos maliciosos). */
export async function escribirCabeceraCruda(ruta: string, declarada: bigint, cuerpo: Buffer): Promise<void> {
  const len = Buffer.alloc(8);
  len.writeBigUInt64LE(declarada);
  await writeFile(ruta, Buffer.concat([len, cuerpo]));
}

export type KV = { clave: string; tipo: number; valor: Buffer };
const u32 = (n: number): Buffer => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
const u64 = (n: number | bigint): Buffer => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
export const cadenaGguf = (s: string): Buffer => Buffer.concat([u64(Buffer.byteLength(s)), Buffer.from(s, "utf8")]);
export const kvCadena = (clave: string, v: string): KV => ({ clave, tipo: 8, valor: cadenaGguf(v) });
export const kvU32 = (clave: string, v: number): KV => ({ clave, tipo: 4, valor: u32(v) });

export async function escribirGguf(
  ruta: string, kvs: KV[], tensores: { nombre: string; dims: number[]; tipo: number }[], version = 3,
): Promise<void> {
  const partes: Buffer[] = [Buffer.from("GGUF"), u32(version), u64(tensores.length), u64(kvs.length)];
  for (const kv of kvs) partes.push(cadenaGguf(kv.clave), u32(kv.tipo), kv.valor);
  let off = 0;
  for (const t of tensores) {
    partes.push(cadenaGguf(t.nombre), u32(t.dims.length), ...t.dims.map((d) => u64(d)), u32(t.tipo), u64(off));
    off += 32;
  }
  await writeFile(ruta, Buffer.concat([...partes, Buffer.alloc(64)]));
}

export { u32, u64 };
