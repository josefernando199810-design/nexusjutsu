// Aplicación de laboratorio — servir archivos del disco con tipo, descarga opcional y Range (saltar en <video>/<audio>).
// Origen: paginas/cola.ts (se movió a la base para que lo usen subidas, vídeo y motion). Se envía en flujo (createReadStream):
// nunca se carga el archivo entero en memoria, aunque sea un vídeo de varios GB. Un Range mal formado se ignora (200, RFC 9110).
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { binario, json, SEGURIDAD, type Peticion, type Respuesta } from "./http.ts";

const MIME_EN_LINEA = /^(image\/(png|jpeg|webp|gif)|video\/(mp4|webm|quicktime)|audio\/(wav|mpeg|ogg|mp4))$/;

/** Sirve un archivo del disco con mime, Range (vídeo) y descarga opcional. Los tipos no multimedia siempre se descargan. */
export async function servirArchivo(p: Peticion, ruta: string, mime: string, nombre: string, extraBase: Record<string, string> = {}): Promise<Respuesta> {
  const info = await stat(ruta).catch(() => null);
  if (!info?.isFile()) return json({ error: "Archivo no encontrado." }, 404);
  const descargar = p.query.get("descargar") === "1" || !MIME_EN_LINEA.test(mime);
  const extra: Record<string, string> = { ...extraBase, "content-disposition": `${descargar ? "attachment" : "inline"}; filename="${nombre.replace(/[^\w.-]/g, "_")}"`, "accept-ranges": "bytes" };
  const flujo = (desde: number, hasta: number, cab: Record<string, string>, estado: number): Respuesta => {
    const r = binario(new Uint8Array(0), mime, { ...cab, "content-length": String(hasta - desde + 1) });
    return { ...r, estado, cuerpo: hasta < desde ? "" : (createReadStream(ruta, { start: desde, end: hasta }) as AsyncIterable<Uint8Array>) };
  };
  const rango = /^bytes=(\d*)-(\d*)$/.exec(String(p.cabeceras.range ?? ""));
  const valido = rango && (rango[1] || rango[2]) && !(rango[1] && rango[2] && Number(rango[1]) > Number(rango[2]));
  if (valido && info.size > 0) {
    const desde = rango![1] ? Number(rango![1]) : Math.max(0, info.size - Number(rango![2]));
    const hasta = Math.min(rango![1] && rango![2] ? Number(rango![2]) : info.size - 1, info.size - 1);
    if (desde > hasta || desde >= info.size) return { estado: 416, cabeceras: { ...SEGURIDAD, "content-range": `bytes */${info.size}` }, cuerpo: null };
    return flujo(desde, hasta, { ...extra, "content-range": `bytes ${desde}-${hasta}/${info.size}` }, 206);
  }
  return flujo(0, info.size - 1, extra, 200);
}
