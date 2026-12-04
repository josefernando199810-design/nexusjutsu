// Lectura ACOTADA de archivos para el análisis de adjuntos: nunca se carga un archivo entero si solo hace falta el principio.
// `leerInicio` abre el archivo y lee como máximo `max` bytes (texto/CSV/JSON grandes, cabeceras de imagen); `leerPorTrozos` recorre un
// archivo de texto por trozos con un tope de bytes y de líneas guardadas (memoria constante: ni el archivo ni las líneas se acumulan).
// Los formatos que por estructura necesitan el archivo completo (ZIP/DOCX/XLSX: directorio central al final; workflow JSON) ya tienen
// su tope por tipo en formatos.ts (máx. 25 MB) y se leen una sola vez; ver docs/lab/asistente/ARQUITECTURA_MEMORIA.md §6.
import { open } from "node:fs/promises";

export async function leerInicio(ruta: string, max: number): Promise<{ datos: Buffer; tamano: number; truncado: boolean }> {
  const fh = await open(ruta, "r");
  try {
    const { size } = await fh.stat();
    const b = Buffer.alloc(Math.min(size, max));
    const { bytesRead } = await fh.read(b, 0, b.length, 0);
    return { datos: b.subarray(0, bytesRead), tamano: size, truncado: size > bytesRead };
  } finally { await fh.close(); }
}

/** Cuenta líneas de TODO el archivo por trozos de 64 KB (memoria constante) y devuelve las primeras `maxBytes` como texto. */
export async function resumenPorTrozos(ruta: string, maxBytes: number): Promise<{ texto: string; lineas: number; bytes: number; truncado: boolean }> {
  const fh = await open(ruta, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    const partes: Buffer[] = [];
    let leidos = 0, lineas = 0, pos = 0, ultimo = 10, guardados = 0;
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, pos);
      if (!bytesRead) break;
      pos += bytesRead; leidos += bytesRead;
      for (let i = 0; i < bytesRead; i++) if (buf[i] === 10) lineas++;
      ultimo = buf[bytesRead - 1];
      if (guardados < maxBytes) { const toma = Math.min(bytesRead, maxBytes - guardados); partes.push(Buffer.from(buf.subarray(0, toma))); guardados += toma; }
      if (leidos >= 64 * 1024 * 1024) break; // red de seguridad: ningún adjunto pasa de 30 MB
    }
    if (leidos > 0 && ultimo !== 10) lineas++;
    return { texto: new TextDecoder("utf-8").decode(Buffer.concat(partes)), lineas, bytes: leidos, truncado: leidos > guardados };
  } finally { await fh.close(); }
}
