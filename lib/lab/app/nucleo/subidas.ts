// Aplicación de laboratorio — archivos subidos por cada usuario (imágenes, vídeos, audio, referencias, logotipos).
// El tipo se decide por los PRIMEROS BYTES (no por la extensión ni por lo que diga el navegador); el nombre en disco lo
// genera el servidor (<id>.<ext>), el nombre original solo se guarda como metadato saneado. Límite de tamaño por archivo.
// Lo ajeno (también para la administración) responde «no encontrado». Al integrarse en Codex: equivale a los adjuntos/entradas de lib/library.
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Almacen } from "./almacen.ts";

export type TipoSubida = "imagen" | "video" | "audio";
export type SubidaFila = { id: string; ownerId: string; nombre: string; tipo: TipoSubida; mime: string; ext: string; bytes: number; creadoEn: string };
export const MAX_SUBIDA_BYTES = 200 * 1024 * 1024;

export class ErrorSubida extends Error {
  codigo: "no_encontrado" | "invalido";
  constructor(codigo: ErrorSubida["codigo"], mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorSubida"; }
}

/** Detecta el formato por la firma del archivo. null si no es un formato admitido. */
export function detectarFormato(b: Uint8Array): { tipo: TipoSubida; mime: string; ext: string } | null {
  const a = (i: number, ...v: number[]) => v.every((x, k) => b[i + k] === x);
  const txt = (i: number, s: string) => [...s].every((ch, k) => b[i + k] === ch.charCodeAt(0));
  if (b.length < 12) return null;
  if (a(0, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return { tipo: "imagen", mime: "image/png", ext: "png" };
  if (a(0, 0xff, 0xd8, 0xff)) return { tipo: "imagen", mime: "image/jpeg", ext: "jpg" };
  if (txt(0, "RIFF") && txt(8, "WEBP")) return { tipo: "imagen", mime: "image/webp", ext: "webp" };
  if (txt(0, "RIFF") && txt(8, "WAVE")) return { tipo: "audio", mime: "audio/wav", ext: "wav" };
  if (txt(4, "ftyp")) {
    const marca = String.fromCharCode(...b.slice(8, 12));
    if (marca.startsWith("qt")) return { tipo: "video", mime: "video/quicktime", ext: "mov" };
    if (/^M4A/.test(marca)) return { tipo: "audio", mime: "audio/mp4", ext: "m4a" };
    return { tipo: "video", mime: "video/mp4", ext: "mp4" };
  }
  if (a(0, 0x1a, 0x45, 0xdf, 0xa3)) return { tipo: "video", mime: "video/webm", ext: "webm" };
  if (txt(0, "ID3") || a(0, 0xff, 0xfb) || a(0, 0xff, 0xf3)) return { tipo: "audio", mime: "audio/mpeg", ext: "mp3" };
  if (txt(0, "OggS")) return { tipo: "audio", mime: "audio/ogg", ext: "ogg" };
  return null;
}

const limpiarNombre = (n: string) => String(n ?? "").split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N} ._()-]/gu, "_").slice(0, 100) || "archivo";

export function crearSubidas(deps: { almacen: Almacen<SubidaFila>; dir: string; maxBytes?: number; ahora?: () => Date }) {
  const base = resolve(deps.dir);
  const ruta = (f: SubidaFila) => join(base, f.ownerId, `${f.id}.${f.ext}`);
  async function propia(actor: { id: string; rol: string }, id: string) {
    const f = await deps.almacen.get(id);
    // Solo el dueño (como las conversaciones): la administración tampoco abre los archivos privados de otros.
    if (!f || f.ownerId !== actor.id) throw new ErrorSubida("no_encontrado", "Archivo no encontrado.");
    return f;
  }
  return {
    async guardar(actor: { id: string }, nombre: string, datos: Uint8Array, aceptar?: readonly TipoSubida[]): Promise<SubidaFila> {
      if (datos.byteLength > (deps.maxBytes ?? MAX_SUBIDA_BYTES)) throw new ErrorSubida("invalido", "El archivo es demasiado grande.");
      const fmt = detectarFormato(datos);
      if (!fmt) throw new ErrorSubida("invalido", "Formato no admitido. Usa PNG, JPEG, WebP, MP4, MOV, WebM, WAV, MP3, M4A u OGG.");
      if (aceptar && !aceptar.includes(fmt.tipo)) throw new ErrorSubida("invalido", `Aquí se espera ${aceptar.join(" o ")}.`);
      const id = randomUUID();
      const fila: SubidaFila = { id, ownerId: actor.id, nombre: limpiarNombre(nombre), ...fmt, bytes: datos.byteLength, creadoEn: (deps.ahora ?? (() => new Date()))().toISOString() };
      await mkdir(join(base, actor.id), { recursive: true });
      await writeFile(ruta(fila), datos, { flag: "wx" });
      return deps.almacen.insert(fila); // si el proceso muere aquí queda un archivo sin fila (inofensivo; lo limpia `huerfanos`)
    },
    obtener: propia,
    async ruta(actor: { id: string; rol: string }, id: string) { return ruta(await propia(actor, id)); },
    /** Para ejecutores: ruta de una subida de `ownerId` (el trabajo ya pertenece a ese dueño). */
    async rutaDeDueno(ownerId: string, id: string) {
      const f = await deps.almacen.get(id);
      if (!f || f.ownerId !== ownerId) throw new ErrorSubida("no_encontrado", "Archivo de entrada no encontrado.");
      return ruta(f);
    },
    async listar(actor: { id: string }, tipo?: TipoSubida) {
      return (await deps.almacen.list()).filter((f) => f.ownerId === actor.id && (!tipo || f.tipo === tipo)).sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
    },
    async borrar(actor: { id: string; rol: string }, id: string) {
      const f = await propia(actor, id);
      await deps.almacen.remove(id);
      await rm(ruta(f), { force: true });
    },
  };
}
export type Subidas = ReturnType<typeof crearSubidas>;
