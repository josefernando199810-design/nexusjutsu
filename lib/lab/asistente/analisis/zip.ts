// Lector de ZIP EN MEMORIA para los adjuntos del asistente (nunca escribe ni extrae nada a disco).
// Qué hace: lista las entradas del directorio central (nombre, tamaño, comprimido), detecta rutas peligrosas (absolutas, «..»,
// unidades, NUL), ejecutables y bombas de compresión por los tamaños DECLARADOS, y lee en memoria una entrada pequeña con
// inflateRaw y `maxOutputLength` (un tamaño declarado falso no sirve: la descompresión real se corta en el límite).
// No soporta ZIP64 ni cifrado: se informa, no se simula. Los nombres y contenidos son datos NO confiables.
import { inflateRawSync } from "node:zlib";

export type EntradaZip = { nombre: string; tamano: number; comprimido: number; metodo: number; cifrado: boolean; desplazamiento: number; directorio: boolean };
export type LimitesZip = { maxEntradas: number; maxEntradaBytes: number; maxTotalBytes: number };
export const LIMITES_ZIP: LimitesZip = { maxEntradas: 5000, maxEntradaBytes: 100 * 1024 * 1024, maxTotalBytes: 500 * 1024 * 1024 };
export type ListadoZip = { ok: true; entradas: EntradaZip[]; totalDescomprimido: number } | { ok: false; motivo: string };

const EXT_EJECUTABLE = /\.(exe|dll|bat|cmd|com|ps1|psm1|vbs|vbe|wsf|scr|msi|msc|jar|lnk|sh|app|apk|pif|cpl|hta|reg)$/i;

/** Ruta de entrada peligrosa (se rechaza el ZIP): absoluta, con «..», con unidad o con NUL. */
export function rutaPeligrosa(nombre: string): boolean {
  if (nombre.includes("\0")) return true;
  const n = nombre.replace(/\\/g, "/");
  if (n.startsWith("/") || /^[a-zA-Z]:/.test(n)) return true;
  return n.split("/").some((p) => p === "..");
}
export const esEjecutable = (nombre: string) => EXT_EJECUTABLE.test(nombre);

const u16 = (b: Uint8Array, i: number) => b[i] | (b[i + 1] << 8);
const u32 = (b: Uint8Array, i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;

export function listarZip(datos: Uint8Array, lim: LimitesZip = LIMITES_ZIP): ListadoZip {
  if (datos.length < 22) return { ok: false, motivo: "El ZIP está incompleto." };
  let eocd = -1;
  for (let i = datos.length - 22; i >= Math.max(0, datos.length - 22 - 65535); i--) if (u32(datos, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return { ok: false, motivo: "No es un ZIP válido (falta el directorio central)." };
  const total = u16(datos, eocd + 10), tamCd = u32(datos, eocd + 12), offCd = u32(datos, eocd + 16);
  if (total === 0xffff || tamCd === 0xffffffff || offCd === 0xffffffff) return { ok: false, motivo: "ZIP64 no admitido." };
  if (total > lim.maxEntradas) return { ok: false, motivo: `El ZIP tiene demasiadas entradas (${total}; máximo ${lim.maxEntradas}).` };
  if (offCd + tamCd > datos.length) return { ok: false, motivo: "El directorio central del ZIP está dañado." };
  const entradas: EntradaZip[] = [];
  let p = offCd, suma = 0;
  const dec = new TextDecoder("utf-8");
  for (let k = 0; k < total; k++) {
    if (p + 46 > datos.length || u32(datos, p) !== 0x02014b50) return { ok: false, motivo: "El directorio central del ZIP está dañado." };
    const flags = u16(datos, p + 8), metodo = u16(datos, p + 10), comprimido = u32(datos, p + 20), tamano = u32(datos, p + 24);
    const nn = u16(datos, p + 28), ne = u16(datos, p + 30), nc = u16(datos, p + 32), desplazamiento = u32(datos, p + 42);
    if (p + 46 + nn > datos.length) return { ok: false, motivo: "El directorio central del ZIP está dañado." };
    const nombre = dec.decode(datos.subarray(p + 46, p + 46 + nn));
    entradas.push({ nombre, tamano, comprimido, metodo, cifrado: (flags & 1) !== 0, desplazamiento, directorio: nombre.endsWith("/") });
    suma += tamano;
    if (tamano > lim.maxEntradaBytes) return { ok: false, motivo: `Posible bomba de compresión: «${nombre.slice(0, 60)}» declara ${Math.round(tamano / 1048576)} MB descomprimidos.` };
    p += 46 + nn + ne + nc;
  }
  if (suma > lim.maxTotalBytes) return { ok: false, motivo: `Posible bomba de compresión: ${Math.round(suma / 1048576)} MB descomprimidos declarados.` };
  return { ok: true, entradas, totalDescomprimido: suma };
}

export type LecturaEntrada = { ok: true; datos: Uint8Array } | { ok: false; motivo: string };
/** Lee UNA entrada en memoria con un tope de salida. Cifradas, métodos raros y entradas que exceden el tope devuelven motivo. */
export function leerEntradaZip(datos: Uint8Array, e: EntradaZip, maxSalida: number): LecturaEntrada {
  if (e.directorio) return { ok: false, motivo: "es un directorio" };
  if (e.cifrado) return { ok: false, motivo: "está cifrada" };
  if (e.tamano > maxSalida) return { ok: false, motivo: `supera el límite de lectura (${Math.round(maxSalida / 1024)} KB)` };
  const o = e.desplazamiento;
  if (o + 30 > datos.length || u32(datos, o) !== 0x04034b50) return { ok: false, motivo: "cabecera local dañada" };
  const ini = o + 30 + u16(datos, o + 26) + u16(datos, o + 28);
  if (ini + e.comprimido > datos.length) return { ok: false, motivo: "datos incompletos" };
  const crudo = datos.subarray(ini, ini + e.comprimido);
  if (e.metodo === 0) return crudo.length <= maxSalida ? { ok: true, datos: crudo } : { ok: false, motivo: "supera el límite de lectura" };
  if (e.metodo !== 8) return { ok: false, motivo: `método de compresión ${e.metodo} no admitido` };
  try { return { ok: true, datos: new Uint8Array(inflateRawSync(crudo, { maxOutputLength: maxSalida })) }; }
  catch (x) { return { ok: false, motivo: (x as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" || x instanceof RangeError ? "excede el límite de lectura (posible bomba de compresión)" : "datos comprimidos dañados" }; }
}
