// Huellas de archivos de modelo: SHA-256 completo en streaming (con progreso y cancelación), hash rápido PARCIAL
// (solo pista de duplicado, nunca identidad) y AutoV2 de Civitai (10 primeros caracteres del SHA-256, sin red).
// Integración: sustituiría el cálculo de hash del importador/catálogo (lib/lab/importador/, lib/model.ts).
// Solo lectura: no escribe, mueve ni borra nada. Dependencias: solo node:*.
// Por verificar: rendimiento con archivos de decenas de GB en discos Windows; coincidencia de AutoV2 con Civitai real
// (convención: mayúsculas; se compara sin distinguir mayúsculas).
import { createHash } from "node:crypto";
import { abrirArchivoRegular } from "../importador/rutas.ts";

export type ProgresoHash = (bytesLeidos: number, bytesTotales: number) => void;

export class HashCancelado extends Error {
  constructor() {
    super("Cálculo de hash cancelado por el usuario.");
    this.name = "AbortError";
  }
}

export async function sha256Archivo(
  ruta: string, opciones: { signal?: AbortSignal; onProgreso?: ProgresoHash; tamanoTrozo?: number } = {},
): Promise<string> {
  const { signal, onProgreso } = opciones;
  if (signal?.aborted) throw new HashCancelado();
  const h = createHash("sha256");
  let total = 0;
  // Se lee del MISMO descriptor comprobado (archivo regular): sin carrera entre comprobar y leer, y sin colgarse en una tubería.
  const fh = await abrirArchivoRegular(ruta);
  try { total = (await fh.stat()).size; } catch (e) { await fh.close(); throw e; }
  const stream = fh.createReadStream({ highWaterMark: opciones.tamanoTrozo ?? 4 * 1024 * 1024, start: 0 });
  let leidos = 0;
  try {
    for await (const trozo of stream) {
      if (signal?.aborted) throw new HashCancelado();
      const b = trozo as Buffer;
      h.update(b);
      leidos += b.length;
      onProgreso?.(leidos, total);
    }
    if (signal?.aborted) throw new HashCancelado();
    if (total === 0) onProgreso?.(0, 0);
    return h.digest("hex");
  } finally {
    stream.destroy();
  }
}

export type HashParcial = { huella: string; tamano: number; bytesPorExtremo: number; completo: boolean };

/**
 * Hash rápido: tamaño + primeros N bytes + últimos N bytes. SOLO es una pista para detectar posibles duplicados;
 * dos archivos distintos pueden coincidir. Nunca debe usarse como identidad. Si el archivo cabe en 2N se hashea entero
 * (aun así el prefijo "parcial:" recuerda que no es el SHA-256 completo).
 */
export async function hashParcial(ruta: string, bytesPorExtremo: number = 4 * 1024 * 1024): Promise<HashParcial> {
  const fh = await abrirArchivoRegular(ruta);
  try {
    const { size } = await fh.stat();
    const h = createHash("sha256");
    h.update(`tamano:${size};n:${bytesPorExtremo};`);
    const completo = size <= bytesPorExtremo * 2;
    const leer = async (pos: number, n: number): Promise<void> => {
      const buf = Buffer.alloc(n);
      let hecho = 0;
      while (hecho < n) {
        const { bytesRead } = await fh.read(buf, hecho, n - hecho, pos + hecho);
        if (bytesRead === 0) break;
        hecho += bytesRead;
      }
      h.update(buf.subarray(0, hecho));
    };
    if (completo) await leer(0, size);
    else {
      await leer(0, bytesPorExtremo);
      await leer(size - bytesPorExtremo, bytesPorExtremo);
    }
    return { huella: `parcial:${h.digest("hex")}`, tamano: size, bytesPorExtremo, completo };
  } finally {
    await fh.close();
  }
}

/** AutoV2 de Civitai: primeros 10 caracteres hexadecimales (mayúsculas) del SHA-256 completo. Devuelve null si el hash no es válido. */
export function autoV2(sha256Completo: string): string | null {
  return /^[0-9a-fA-F]{64}$/.test(sha256Completo) ? sha256Completo.slice(0, 10).toUpperCase() : null;
}

/** Compara un AutoV2 dado (de Civitai) con un SHA-256 calculado, sin distinguir mayúsculas. */
export function coincideAutoV2(sha256Completo: string, autoV2Civitai: string): boolean {
  const a = autoV2(sha256Completo);
  return a !== null && a === autoV2Civitai.trim().toUpperCase();
}
