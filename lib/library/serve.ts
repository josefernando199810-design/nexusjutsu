import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname } from "node:path";
import { Readable } from "node:stream";

// SVG se deja fuera a propósito: puede llevar scripts.
const TYPES: Record<string, string> = {
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".json": "application/json",
};

export function contentTypeOf(name: string) {
  return TYPES[extname(name).toLowerCase()] ?? null;
}

export function kindOf(name: string): "image" | "video" | "json" | null {
  const type = contentTypeOf(name);
  return type?.startsWith("video/") ? "video" : type?.startsWith("image/") ? "image" : type === "application/json" ? "json" : null;
}

// Un solo rango: bytes=a-b, bytes=a- o bytes=-n. null = sin rango válido que aplicar (se sirve entero); "invalid" = 416.
function parseRange(header: string | null, size: number): { start: number; end: number } | "invalid" | null {
  const match = header?.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match || (match[1] === "" && match[2] === "")) return null;
  let start: number, end: number;
  if (match[1] === "") {
    const suffix = Number(match[2]);
    if (suffix === 0) return "invalid";
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  }
  return start >= size || start > end ? "invalid" : { start, end };
}

export async function serveFile(request: Request, path: string, name: string, extraHeaders: Record<string, string> = {}) {
  let size: number;
  try {
    const info = await stat(path);
    if (!info.isFile()) throw new Error("no es un archivo");
    size = info.size;
  } catch {
    return Response.json({ error: "El archivo ya no está en la biblioteca." }, { status: 404 });
  }
  const type = contentTypeOf(name);
  const headers = new Headers({
    "Content-Type": type ?? "application/octet-stream", "Accept-Ranges": "bytes", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=300", ...extraHeaders,
  });
  // Lo que no es vídeo, imagen o JSON conocido se descarga, nunca se muestra.
  if (!type) headers.set("Content-Disposition", `attachment; filename="${name.replace(/[^\w.\- ]+/g, "_")}"`);
  const range = parseRange(request.headers.get("Range"), size);
  if (range === "invalid") {
    headers.set("Content-Range", `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  headers.set("Content-Length", String(size === 0 ? 0 : end - start + 1));
  if (range) headers.set("Content-Range", `bytes ${start}-${end}/${size}`);
  if (size === 0) return new Response(null, { status: 200, headers });
  const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
  return new Response(body, { status: range ? 206 : 200, headers });
}
