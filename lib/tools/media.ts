// Lectura mínima de medios sin dependencias: cabecera de MP4/MOV (fotogramas, fps, tamaño) y decodificación de PNG
// de 8 bits (para medir las máscaras que guarda ComfyUI). Si un archivo no se entiende, se devuelve null.
import { open } from "node:fs/promises";
import { inflateSync } from "node:zlib";

export type VideoInfo = { frames: number; fps: number; seconds: number; width: number; height: number };

type Box = { type: string; start: number; size: number; header: number };

function boxes(buffer: Buffer, start: number, end: number): Box[] {
  const list: Box[] = [];
  let at = start;
  while (at + 8 <= end) {
    let size = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    let header = 8;
    if (size === 1) {
      if (at + 16 > end) break;
      size = Number(buffer.readBigUInt64BE(at + 8));
      header = 16;
    } else if (size === 0) size = end - at;
    if (size < header || at + size > end) break;
    list.push({ type, start: at, size, header });
    at += size;
  }
  return list;
}
const child = (buffer: Buffer, box: Box, type: string) => boxes(buffer, box.start + box.header, box.start + box.size).find((b) => b.type === type);

/** Lee la caja moov de un MP4/MOV (esté al principio o al final) y saca la pista de vídeo. */
export async function probeVideo(path: string): Promise<VideoInfo | null> {
  const handle = await open(path, "r").catch(() => null);
  if (!handle) return null;
  try {
    const { size } = await handle.stat();
    let at = 0;
    const head = Buffer.alloc(16);
    while (at + 8 <= size) {
      const { bytesRead } = await handle.read(head, 0, 16, at);
      if (bytesRead < 8) return null;
      let boxSize = head.readUInt32BE(0);
      const type = head.toString("latin1", 4, 8);
      if (boxSize === 1) boxSize = Number(head.readBigUInt64BE(8));
      else if (boxSize === 0) boxSize = size - at;
      if (boxSize < 8) return null;
      if (type === "moov") {
        if (boxSize > 64 * 1024 * 1024) return null;
        const moov = Buffer.alloc(boxSize);
        await handle.read(moov, 0, boxSize, at);
        return parseMoov(moov);
      }
      at += boxSize;
    }
    return null;
  } finally {
    await handle.close();
  }
}

export function parseMoov(moov: Buffer): VideoInfo | null {
  const [root] = boxes(moov, 0, moov.length);
  if (!root || root.type !== "moov") return null;
  for (const trak of boxes(moov, root.start + root.header, root.start + root.size).filter((b) => b.type === "trak")) {
    const mdia = child(moov, trak, "mdia");
    const hdlr = mdia && child(moov, mdia, "hdlr");
    if (!mdia || !hdlr || moov.toString("latin1", hdlr.start + hdlr.header + 8, hdlr.start + hdlr.header + 12) !== "vide") continue;
    const mdhd = child(moov, mdia, "mdhd");
    const tkhd = child(moov, trak, "tkhd");
    const minf = child(moov, mdia, "minf");
    const stbl = minf && child(moov, minf, "stbl");
    const stts = stbl && child(moov, stbl, "stts");
    if (!mdhd || !tkhd || !stts) return null;
    const m = mdhd.start + mdhd.header;
    const v1 = moov[m] === 1;
    const timescale = moov.readUInt32BE(m + (v1 ? 20 : 12));
    const duration = v1 ? Number(moov.readBigUInt64BE(m + 24)) : moov.readUInt32BE(m + 16);
    const s = stts.start + stts.header;
    const entries = moov.readUInt32BE(s + 4);
    let frames = 0;
    for (let i = 0; i < entries; i++) frames += moov.readUInt32BE(s + 8 + i * 8);
    const t = tkhd.start + tkhd.size;
    const width = moov.readUInt32BE(t - 8) / 65536;
    const height = moov.readUInt32BE(t - 4) / 65536;
    const seconds = timescale ? duration / timescale : 0;
    if (!frames || !seconds) return null;
    return { frames, fps: Math.round((frames / seconds) * 1000) / 1000, seconds, width: Math.round(width), height: Math.round(height) };
  }
  return null;
}

// ---------- PNG ----------
export type Png = { width: number; height: number; channels: number; data: Buffer };
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 4: 2, 6: 4 };

/** PNG de 8 bits sin entrelazar (lo que escribe SaveImage de ComfyUI). */
export function decodePng(file: Buffer): Png | null {
  if (file.length < 33 || !file.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  let at = 8;
  let width = 0, height = 0, channels = 0;
  const idat: Buffer[] = [];
  while (at + 8 <= file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString("latin1", at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === "IHDR") {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8], colorType = body[9], interlace = body[12];
      channels = CHANNELS[colorType] ?? 0;
      if (depth !== 8 || !channels || interlace !== 0) return null;
    } else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    at += 12 + length;
  }
  if (!width || !height || !idat.length) return null;
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? data[y * stride + x - channels] : 0;
      const up = y > 0 ? data[(y - 1) * stride + x] : 0;
      const upLeft = y > 0 && x >= channels ? data[(y - 1) * stride + x - channels] : 0;
      let value = line[x];
      if (filter === 1) value += left;
      else if (filter === 2) value += up;
      else if (filter === 3) value += (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left), pb = Math.abs(p - up), pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      data[y * stride + x] = value & 0xff;
    }
  }
  return { width, height, channels, data };
}

export type MaskStats = { area: number; box: { x: number; y: number; width: number; height: number } | null };

/** Píxeles encendidos (primer canal > 127) y su rectángulo, en píxeles. */
export function maskStats(png: Png): MaskStats {
  let area = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < png.height; y++) {
    for (let x = 0; x < png.width; x++) {
      if (png.data[(y * png.width + x) * png.channels] > 127) {
        area++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { area, box: area ? { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 } : null };
}
