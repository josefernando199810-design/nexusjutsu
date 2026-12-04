/**
 * Importador de modelos (Fase 6.1): lectura SOLO de la cabecera de un .safetensors.
 *
 * Formato: 8 bytes little-endian (u64) con la longitud N de la cabecera + N bytes de JSON.
 * Solo se leen 8 + N bytes mediante lectura parcial; el archivo nunca se carga entero.
 * Integración: independiente; el catálogo/almacén de Codex debería llamar a `leerCabeceraSafetensors`.
 * Sin verificar: archivos reales de varios GB (las pruebas usan archivos sintéticos pequeños).
 */
import { ImportadorError } from "./errores.ts";
import { abrirArchivoRegular } from "./rutas.ts";

export const MAX_CABECERA_SAFETENSORS = 100 * 1024 * 1024;

export interface TensorInfo {
  nombre: string;
  dtype: string;
  shape: number[];
}

export interface CabeceraSafetensors {
  tensores: TensorInfo[];
  metadatos: Record<string, string>;
  tamanoCabecera: number;
  tamanoArchivo: number;
}

export interface OpcionesSafetensors {
  /** Límite de la longitud declarada de la cabecera (por defecto 100 MB). */
  maxCabecera?: number;
}

export async function leerCabeceraSafetensors(
  ruta: string,
  opciones: OpcionesSafetensors = {},
): Promise<CabeceraSafetensors> {
  const maxCabecera = opciones.maxCabecera ?? MAX_CABECERA_SAFETENSORS;
  const fh = await abrirArchivoRegular(ruta);
  try {
    const { size } = await fh.stat();
    if (size < 8) {
      throw new ImportadorError(
        "cabecera_truncada",
        "Archivo safetensors truncado: tiene menos de 8 bytes y no incluye la longitud de la cabecera.",
      );
    }
    const prefijo = Buffer.alloc(8);
    await fh.read(prefijo, 0, 8, 0);
    const longitudBig = prefijo.readBigUInt64LE(0);
    if (longitudBig > BigInt(maxCabecera)) {
      throw new ImportadorError(
        "cabecera_demasiado_grande",
        `Cabecera safetensors demasiado grande (${longitudBig} bytes; límite ${maxCabecera}). Se rechaza por seguridad.`,
      );
    }
    const longitud = Number(longitudBig);
    if (longitud === 0) {
      throw new ImportadorError("cabecera_invalida", "Cabecera safetensors vacía: el archivo no es válido.");
    }
    if (8 + longitud > size) {
      throw new ImportadorError(
        "cabecera_truncada",
        "Archivo safetensors truncado: la cabecera declarada es mayor que el archivo.",
      );
    }
    const buf = Buffer.alloc(longitud);
    const { bytesRead } = await fh.read(buf, 0, longitud, 8);
    if (bytesRead !== longitud) {
      throw new ImportadorError("cabecera_truncada", "Archivo safetensors truncado: no se pudo leer la cabecera completa.");
    }
    if (buf[0] !== 0x7b) {
      throw new ImportadorError("cabecera_invalida", "Cabecera safetensors malformada: no empieza por un objeto JSON.");
    }
    let json: unknown;
    try {
      json = JSON.parse(buf.toString("utf8"));
    } catch {
      throw new ImportadorError("cabecera_invalida", "Cabecera safetensors malformada: el JSON no se puede interpretar.");
    }
    if (json === null || typeof json !== "object" || Array.isArray(json)) {
      throw new ImportadorError("cabecera_invalida", "Cabecera safetensors malformada: se esperaba un objeto JSON.");
    }
    const tensores: TensorInfo[] = [];
    const metadatos: Record<string, string> = {};
    let finMax = 0;
    for (const [nombre, valor] of Object.entries(json as Record<string, unknown>)) {
      if (nombre === "__metadata__") {
        if (valor && typeof valor === "object" && !Array.isArray(valor)) {
          for (const [k, v] of Object.entries(valor as Record<string, unknown>)) {
            if (k === "__proto__") continue;
            // El formato exige cadenas; un valor anidado a gran profundidad haría desbordar la pila de JSON.stringify.
            let texto: string;
            try {
              texto = typeof v === "string" ? v : JSON.stringify(v);
            } catch {
              throw new ImportadorError("cabecera_invalida", "Cabecera safetensors malformada: un metadato no es una cadena válida.");
            }
            metadatos[k] = texto;
          }
        } else if (valor !== null && valor !== undefined) {
          throw new ImportadorError("cabecera_invalida", "Cabecera safetensors malformada: __metadata__ no es un objeto.");
        }
        continue;
      }
      const t = valor as { dtype?: unknown; shape?: unknown; data_offsets?: unknown } | null;
      if (
        !t ||
        typeof t !== "object" ||
        typeof t.dtype !== "string" ||
        !Array.isArray(t.shape) ||
        !t.shape.every((d) => Number.isSafeInteger(d) && d >= 0) ||
        !Array.isArray(t.data_offsets) ||
        t.data_offsets.length !== 2 ||
        !t.data_offsets.every((d) => Number.isSafeInteger(d) && d >= 0) ||
        t.data_offsets[0] > t.data_offsets[1]
      ) {
        throw new ImportadorError("cabecera_invalida", `Cabecera safetensors malformada: el tensor «${nombre}» tiene una entrada inválida.`);
      }
      finMax = Math.max(finMax, t.data_offsets[1] as number);
      tensores.push({ nombre, dtype: t.dtype, shape: t.shape as number[] });
    }
    if (8 + longitud + finMax > size) {
      throw new ImportadorError(
        "cabecera_truncada",
        "Archivo safetensors truncado: los datos de los tensores terminan antes de lo declarado.",
      );
    }
    return { tensores, metadatos, tamanoCabecera: longitud, tamanoArchivo: size };
  } finally {
    await fh.close();
  }
}
