/**
 * Importador de modelos (Fase 6.1): lectura SOLO de la cabecera GGUF (versiones 2 y 3).
 *
 * Lee magic, versión, nº de tensores y metadatos clave-valor, y las descripciones de tensores
 * (no los datos). Límites estrictos (cadenas, elementos de arrays, nº de entradas, bytes de
 * cabecera) para que un archivo malicioso no pueda agotar memoria ni tiempo.
 * Integración: independiente. Sin verificar: archivos GGUF reales grandes (solo sintéticos).
 */
import type { FileHandle } from "node:fs/promises";
import { ImportadorError } from "./errores.ts";
import { abrirArchivoRegular } from "./rutas.ts";

export interface LimitesGguf {
  maxClave: number;
  maxCadena: number;
  /** Máximo de caracteres que se conservan de cada cadena escalar de metadatos (el resto se descarta). */
  maxCadenaGuardada: number;
  maxElementosArray: number;
  maxEntradas: number;
  maxTensores: number;
  maxBytesCabecera: number;
  maxTensoresGuardados: number;
}

export const LIMITES_GGUF: LimitesGguf = {
  maxClave: 1024,
  maxCadena: 1024 * 1024,
  maxCadenaGuardada: 64 * 1024,
  maxElementosArray: 2_000_000,
  maxEntradas: 100_000,
  maxTensores: 200_000,
  // 64 MB: suficiente para cabeceras reales (metadatos + tokenizador); acota la memoria de un GGUF malicioso.
  maxBytesCabecera: 64 * 1024 * 1024,
  maxTensoresGuardados: 5000,
};

export type ValorGguf = string | number | boolean | ArrayGguf;
export interface ArrayGguf {
  tipoElemento: number;
  longitud: number;
  muestra: Array<string | number | boolean>;
}

export interface TensorGguf {
  nombre: string;
  tipo: string;
  dims: number[];
}

export interface CabeceraGguf {
  version: number;
  nTensores: number;
  metadatos: Record<string, ValorGguf>;
  arquitectura: string | null;
  nombre: string | null;
  /** Cuantización (p. ej. Q4_K_M, F16): de general.file_type o, si falta, el tipo dominante. */
  cuantizacion: string | null;
  tiposTensor: Record<string, number>;
  tensores: TensorGguf[];
  tamanoArchivo: number;
}

const TIPOS_GGML: Record<number, string> = {
  0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 6: "Q5_0", 7: "Q5_1", 8: "Q8_0", 9: "Q8_1",
  10: "Q2_K", 11: "Q3_K", 12: "Q4_K", 13: "Q5_K", 14: "Q6_K", 15: "Q8_K",
  16: "IQ2_XXS", 17: "IQ2_XS", 18: "IQ3_XXS", 19: "IQ1_S", 20: "IQ4_NL", 21: "IQ3_S",
  22: "IQ2_S", 23: "IQ4_XS", 24: "I8", 25: "I16", 26: "I32", 27: "I64", 28: "F64",
  29: "IQ1_M", 30: "BF16",
};

const FILE_TYPES: Record<number, string> = {
  0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q5_0", 9: "Q5_1",
  10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M", 13: "Q3_K_L", 14: "Q4_K_S", 15: "Q4_K_M",
  16: "Q5_K_S", 17: "Q5_K_M", 18: "Q6_K", 32: "BF16",
};

const TAM_ESCALAR: Record<number, number> = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };

const TRUNCADO = () =>
  new ImportadorError("cabecera_truncada", "Archivo GGUF truncado: la cabecera termina antes de lo declarado.");

class Lector {
  pos = 0;
  size: number;
  limite: number;
  fh: FileHandle;
  buf: Buffer = Buffer.alloc(0);
  bufInicio = 0;
  constructor(fh: FileHandle, size: number, limite: number) {
    this.fh = fh;
    this.size = size;
    this.limite = limite;
  }
  async tomar(n: number): Promise<Buffer> {
    if (n < 0 || this.pos + n > this.size) throw TRUNCADO();
    if (this.pos + n > this.limite) {
      throw new ImportadorError("limite_superado", "Cabecera GGUF demasiado grande: se rechaza por seguridad.");
    }
    const fin = this.bufInicio + this.buf.length;
    if (this.pos < this.bufInicio || this.pos + n > fin) {
      const len = Math.min(Math.max(n, 1024 * 1024), this.size - this.pos);
      const b = Buffer.alloc(len);
      const { bytesRead } = await this.fh.read(b, 0, len, this.pos);
      if (bytesRead < n) throw TRUNCADO();
      this.buf = b.subarray(0, bytesRead);
      this.bufInicio = this.pos;
    }
    const ini = this.pos - this.bufInicio;
    this.pos += n;
    return this.buf.subarray(ini, ini + n);
  }
  saltar(n: number): void {
    if (n < 0 || this.pos + n > this.size) throw TRUNCADO();
    if (this.pos + n > this.limite) {
      throw new ImportadorError("limite_superado", "Cabecera GGUF demasiado grande: se rechaza por seguridad.");
    }
    this.pos += n;
  }
  async u32(): Promise<number> {
    return (await this.tomar(4)).readUInt32LE(0);
  }
  async u64(): Promise<number> {
    const v = (await this.tomar(8)).readBigUInt64LE(0);
    if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new ImportadorError("cabecera_invalida", "Cabecera GGUF inválida: un valor de 64 bits es absurdamente grande.");
    }
    return Number(v);
  }
  async cadena(max: number): Promise<string> {
    const len = await this.u64();
    if (len > max) {
      throw new ImportadorError("limite_superado", `Cabecera GGUF sospechosa: una cadena de ${len} bytes supera el límite de ${max}.`);
    }
    return (await this.tomar(len)).toString("utf8");
  }
}

async function leerEscalar(l: Lector, tipo: number): Promise<number | boolean> {
  switch (tipo) {
    case 0: return (await l.tomar(1)).readUInt8(0);
    case 1: return (await l.tomar(1)).readInt8(0);
    case 2: return (await l.tomar(2)).readUInt16LE(0);
    case 3: return (await l.tomar(2)).readInt16LE(0);
    case 4: return l.u32();
    case 5: return (await l.tomar(4)).readInt32LE(0);
    case 6: return (await l.tomar(4)).readFloatLE(0);
    case 7: return (await l.tomar(1)).readUInt8(0) !== 0;
    case 10: return Number((await l.tomar(8)).readBigUInt64LE(0));
    case 11: return Number((await l.tomar(8)).readBigInt64LE(0));
    case 12: return (await l.tomar(8)).readDoubleLE(0);
    default:
      throw new ImportadorError("cabecera_invalida", `Cabecera GGUF inválida: tipo de valor desconocido (${tipo}).`);
  }
}

async function leerValor(l: Lector, tipo: number, lim: LimitesGguf, profundidad: number): Promise<ValorGguf> {
  if (tipo === 8) {
    const c = await l.cadena(lim.maxCadena);
    return c.length > lim.maxCadenaGuardada ? `${c.slice(0, lim.maxCadenaGuardada)}… [truncado]` : c;
  }
  if (tipo === 9) {
    if (profundidad >= 1) {
      throw new ImportadorError("cabecera_invalida", "Cabecera GGUF sospechosa: arrays anidados a demasiada profundidad.");
    }
    const tipoElemento = await l.u32();
    const longitud = await l.u64();
    if (longitud > lim.maxElementosArray) {
      throw new ImportadorError("limite_superado", `Cabecera GGUF sospechosa: array de ${longitud} elementos supera el límite.`);
    }
    const muestra: Array<string | number | boolean> = [];
    const tam = TAM_ESCALAR[tipoElemento];
    if (tam !== undefined) {
      const tomar = Math.min(longitud, 16);
      for (let i = 0; i < tomar; i++) muestra.push((await leerEscalar(l, tipoElemento)) as number | boolean);
      l.saltar((longitud - tomar) * tam);
    } else if (tipoElemento === 8) {
      for (let i = 0; i < longitud; i++) {
        const s = await l.cadena(lim.maxCadena);
        if (i < 16) muestra.push(s.length > 200 ? s.slice(0, 200) : s);
      }
    } else if (tipoElemento === 9) {
      for (let i = 0; i < longitud; i++) await leerValor(l, 9, lim, profundidad + 1);
    } else {
      throw new ImportadorError("cabecera_invalida", `Cabecera GGUF inválida: tipo de elemento de array desconocido (${tipoElemento}).`);
    }
    return { tipoElemento, longitud, muestra };
  }
  return leerEscalar(l, tipo);
}

export async function leerCabeceraGguf(ruta: string, limites: Partial<LimitesGguf> = {}): Promise<CabeceraGguf> {
  const lim: LimitesGguf = { ...LIMITES_GGUF, ...limites };
  const fh = await abrirArchivoRegular(ruta);
  try {
    const { size } = await fh.stat();
    const l = new Lector(fh, size, lim.maxBytesCabecera);
    if (size < 24) throw TRUNCADO();
    const magic = (await l.tomar(4)).toString("latin1");
    if (magic !== "GGUF") {
      throw new ImportadorError("cabecera_invalida", "No es un archivo GGUF válido: falta la firma «GGUF».");
    }
    const version = await l.u32();
    if (version !== 2 && version !== 3) {
      throw new ImportadorError("formato_no_soportado", `Versión de GGUF no soportada (${version}); solo se leen las versiones 2 y 3.`);
    }
    const nTensores = await l.u64();
    const nEntradas = await l.u64();
    if (nTensores > lim.maxTensores) {
      throw new ImportadorError("limite_superado", `Cabecera GGUF sospechosa: ${nTensores} tensores superan el límite de ${lim.maxTensores}.`);
    }
    if (nEntradas > lim.maxEntradas) {
      throw new ImportadorError("limite_superado", `Cabecera GGUF sospechosa: ${nEntradas} metadatos superan el límite de ${lim.maxEntradas}.`);
    }
    // Mínimos por entrada: 12 bytes por clave-valor y 24 por tensor; evita bucles gigantes en archivos falsos.
    if (nEntradas * 12 + nTensores * 24 > size - 24) throw TRUNCADO();

    const metadatos: Record<string, ValorGguf> = {};
    for (let i = 0; i < nEntradas; i++) {
      const clave = await l.cadena(lim.maxClave);
      const tipo = await l.u32();
      const valor = await leerValor(l, tipo, lim, 0);
      if (!Object.hasOwn(metadatos, clave) && clave !== "__proto__") metadatos[clave] = valor;
    }

    const tiposTensor: Record<string, number> = {};
    const tensores: TensorGguf[] = [];
    for (let i = 0; i < nTensores; i++) {
      const nombre = await l.cadena(4096);
      const nDims = await l.u32();
      if (nDims > 8) throw new ImportadorError("cabecera_invalida", "Cabecera GGUF inválida: un tensor declara más de 8 dimensiones.");
      const dims: number[] = [];
      for (let d = 0; d < nDims; d++) dims.push(await l.u64());
      const tipoNum = await l.u32();
      await l.u64(); // offset de datos (no se usa)
      const tipo = TIPOS_GGML[tipoNum] ?? `tipo_${tipoNum}`;
      if (nDims >= 2) tiposTensor[tipo] = (tiposTensor[tipo] ?? 0) + 1;
      if (tensores.length < lim.maxTensoresGuardados) tensores.push({ nombre, tipo, dims });
    }

    const str = (k: string): string | null => (typeof metadatos[k] === "string" ? (metadatos[k] as string) : null);
    let cuantizacion: string | null = null;
    const ft = metadatos["general.file_type"];
    if (typeof ft === "number" && FILE_TYPES[ft]) cuantizacion = FILE_TYPES[ft];
    if (!cuantizacion) {
      const orden = Object.entries(tiposTensor).sort((a, b) => b[1] - a[1]);
      if (orden.length > 0) cuantizacion = orden[0][0];
    }
    return {
      version,
      nTensores,
      metadatos,
      arquitectura: str("general.architecture"),
      nombre: str("general.name"),
      cuantizacion,
      tiposTensor,
      tensores,
      tamanoArchivo: size,
    };
  } finally {
    await fh.close();
  }
}
