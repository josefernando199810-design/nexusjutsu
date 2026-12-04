// Adaptador de lectura de CABECERA de archivos de modelo: detecta el formato por FIRMA (no por extensión) y delega la
// lectura de safetensors y GGUF en el importador existente (../importador/safetensors.ts y gguf.ts), que ya aplica
// los límites (100 MB de cabecera, cadenas/arrays/entradas acotados). Aquí SOLO se añade lo nuevo:
//   - detección de formatos inseguros (ZIP/pickle: .ckpt/.pt/.pth/.bin) SIN deserializar: "formato-inseguro" + aviso;
//   - resultado que nunca lanza (formato "invalido"/"desconocido" con mensaje en español) para el inventario;
//   - tabla de bytes por dtype safetensors usada por clasificar.ts.
// Diferencia con el importador: no se repite aquí ningún lector propio; los errores ImportadorError se convierten en
// resultados. El importador no valida que offsets/shape cuadren con el dtype (aquí tampoco: no se pierde nada respecto a él).
// Integración: requiere ../importador/{safetensors,gguf,errores}.ts de la rama lab/nube-fases-5-17 (en el worktree de
// pruebas se copiaron temporalmente). Por verificar: archivos reales grandes en Windows.
import type { FileHandle } from "node:fs/promises";
import { abrirArchivoRegular } from "../importador/rutas.ts";
import { leerCabeceraGguf } from "../importador/gguf.ts";
import type { ValorGguf } from "../importador/gguf.ts";
import { leerCabeceraSafetensors } from "../importador/safetensors.ts";
import type { TensorInfo } from "../importador/safetensors.ts";

export const EXTENSIONES_PICKLE = [".ckpt", ".pt", ".pth", ".bin"] as const;

export type TensorSafetensors = TensorInfo;
export type CabeceraSafetensors = {
  formato: "safetensors";
  tamanoArchivo: number;
  tamanoCabecera: number;
  tensores: TensorInfo[];
  metadata: Record<string, string>;
};
export type TensorGguf = { nombre: string; tipo: string; dims: number[] };
export type CabeceraGguf = {
  formato: "gguf";
  tamanoArchivo: number;
  version: number;
  nTensores: number;
  metadatos: Record<string, ValorGguf>;
  tensores: TensorGguf[];
  arquitectura: string | null;
  nombre: string | null;
  /** Cuantización según el importador: general.file_type (p. ej. Q4_K_M) o el tipo de tensor dominante. */
  cuantizacion: string | null;
};
export type CabeceraInsegura = {
  formato: "formato-inseguro";
  tamanoArchivo: number;
  deteccion: "zip-pickle" | "pickle" | "extension";
  aviso: string;
};
export type CabeceraNoValida = { formato: "invalido" | "desconocido"; tamanoArchivo: number; error: string };
export type LecturaCabecera = CabeceraSafetensors | CabeceraGguf | CabeceraInsegura | CabeceraNoValida;

export const BYTES_DTYPE_SAFETENSORS: Record<string, number> = {
  F64: 8, F32: 4, F16: 2, BF16: 2, F8_E4M3: 1, F8_E5M2: 1, F8_E8M0: 1,
  I64: 8, I32: 4, I16: 2, I8: 1, U64: 8, U32: 4, U16: 2, U8: 1, BOOL: 1,
};

const AVISO_PICKLE =
  "Formato inseguro (pickle/PyTorch): puede ejecutar código al cargarse. No se abre ni se deserializa; conviene una versión safetensors de confianza.";

async function viaSafetensors(ruta: string, size: number, limite?: number): Promise<CabeceraSafetensors | CabeceraNoValida> {
  try {
    const c = await leerCabeceraSafetensors(ruta, limite ? { maxCabecera: limite } : {});
    return { formato: "safetensors", tamanoArchivo: c.tamanoArchivo, tamanoCabecera: c.tamanoCabecera, tensores: c.tensores, metadata: c.metadatos };
  } catch (e) {
    return { formato: "invalido", tamanoArchivo: size, error: (e as Error).message };
  }
}

async function viaGguf(ruta: string, size: number): Promise<CabeceraGguf | CabeceraNoValida> {
  try {
    // El importador guarda por defecto 5000 tensores; para clasificar bien se piden todos (el límite duro sigue vigente).
    const c = await leerCabeceraGguf(ruta, { maxTensoresGuardados: 200_000 });
    return {
      formato: "gguf", tamanoArchivo: c.tamanoArchivo, version: c.version, nTensores: c.nTensores, metadatos: c.metadatos,
      tensores: c.tensores, arquitectura: c.arquitectura, nombre: c.nombre, cuantizacion: c.cuantizacion,
    };
  } catch (e) {
    return { formato: "invalido", tamanoArchivo: size, error: (e as Error).message };
  }
}

/** Lee solo la cabecera del archivo y detecta el formato por FIRMA. Nunca lanza: devuelve "invalido". */
export async function leerCabecera(ruta: string, opciones: { limiteSafetensors?: number } = {}): Promise<LecturaCabecera> {
  let fh: FileHandle | null = null;
  let size = 0;
  let ini: Buffer;
  try {
    fh = await abrirArchivoRegular(ruta); // tuberías/dispositivos se rechazan sin bloquear
    size = (await fh.stat()).size;
    if (size === 0) return { formato: "invalido", tamanoArchivo: 0, error: "El archivo está vacío." };
    ini = Buffer.alloc(Math.min(16, size));
    await fh.read(ini, 0, ini.length, 0);
  } catch (e) {
    return { formato: "invalido", tamanoArchivo: 0, error: `No se pudo abrir el archivo: ${(e as Error).message}` };
  } finally {
    await fh?.close().catch(() => undefined);
  }
  const ext = ruta.toLowerCase().slice(ruta.lastIndexOf("."));
  if (ini.length >= 4 && ini.toString("latin1", 0, 4) === "GGUF") return viaGguf(ruta, size);
  if (ini.length >= 4 && ini[0] === 0x50 && ini[1] === 0x4b && (ini[2] === 3 || ini[2] === 5) && (ini[3] === 4 || ini[3] === 6)) {
    return { formato: "formato-inseguro", tamanoArchivo: size, deteccion: "zip-pickle", aviso: AVISO_PICKLE };
  }
  if (ini[0] === 0x80 && ini.length > 1 && ini[1] >= 2 && ini[1] <= 5) {
    return { formato: "formato-inseguro", tamanoArchivo: size, deteccion: "pickle", aviso: AVISO_PICKLE };
  }
  if ((ini.length >= 9 && ini[8] === 0x7b) || ext === ".safetensors" || ext === ".sft") return viaSafetensors(ruta, size, opciones.limiteSafetensors);
  if ((EXTENSIONES_PICKLE as readonly string[]).includes(ext)) {
    return { formato: "formato-inseguro", tamanoArchivo: size, deteccion: "extension", aviso: `${AVISO_PICKLE} (Detectado solo por la extensión: la firma no es reconocible.)` };
  }
  return { formato: "desconocido", tamanoArchivo: size, error: "Formato no reconocido por su cabecera." };
}
