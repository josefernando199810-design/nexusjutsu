// Fase 10 (prioridad 6) — Selección de regiones: rasterizado de rectángulo, polígono, lazo y trazos de pincel a
// máscara en resolución del vídeo (TS puro), con dilatación/erosión/feather, escritura PGM/PNG (node:zlib) y
// máscaras animadas por fotogramas clave con interpolación de la forma.
// Depende al integrarse de: lib/lab/edicion/video.ts (Stroke/Point normalizados 0–1; aquí se reutiliza su tipo) y del
// ejecutor de ffmpeg/ComfyUI que consuma el PNG/PGM (alphamerge/overlay o nodo de máscara).
// Falta verificar: rendimiento a 4K (bucles TS puros), interpolación entre formas de distinto nº de vértices (se mantiene
// la forma anterior, no se morfa), y el uso de la máscara en un modelo real (GPU).
import { deflateSync } from "node:zlib";
import type { Point, Stroke } from "./video.ts";

/** Máscara en escala de grises 8 bits (0 = fuera, 255 = dentro; valores intermedios tras feather). */
export type Raster = { width: number; height: number; data: Uint8Array };
export type Shape =
  | { kind: "rect"; x: number; y: number; w: number; h: number }
  | { kind: "poligono"; points: Point[] }
  | { kind: "lazo"; points: Point[] }
  | { kind: "trazos"; strokes: Stroke[] };

export function newRaster(width: number, height: number): Raster {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 64_000_000)
    throw new Error("Resolución de máscara no válida.");
  return { width, height, data: new Uint8Array(width * height) };
}
const inUnit = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;

// Límites de coste (evitan que una forma o un radio hostiles cuelguen el servidor).
export const MAX_VERTICES = 2000;
export const MAX_STROKES = 500;
export const MAX_STROKE_POINTS = 5000;
export const MAX_TOTAL_STROKE_POINTS = 20_000;
export const MAX_KEYFRAMES = 256;
/** Presupuesto de coste (área × radio) de grow; el feather es O(1) por píxel y no lo necesita. */
export const MAX_GROW_COST = 1_500_000_000;
/** Presupuesto de píxeles estampados por los trazos (puntos × área de pincel acotada al fotograma). */
export const MAX_STROKE_COST = 1_000_000_000;

export function rasterRect(w: number, h: number, r: { x: number; y: number; w: number; h: number }): Raster {
  if (![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.w <= 0 || r.h <= 0 || !inUnit(r.x) || !inUnit(r.y) || r.x + r.w > 1 + 1e-9 || r.y + r.h > 1 + 1e-9)
    throw new Error("Rectángulo no válido: usa coordenadas normalizadas 0–1 dentro del fotograma.");
  const out = newRaster(w, h);
  const x0 = Math.round(r.x * w), x1 = Math.round((r.x + r.w) * w), y0 = Math.round(r.y * h), y1 = Math.round((r.y + r.h) * h);
  for (let y = y0; y < y1; y++) out.data.fill(255, y * w + x0, y * w + x1);
  return out;
}

/** Relleno par-impar evaluado en el centro de cada píxel. Sirve para polígono y lazo (lazo = polígono cerrado a mano alzada). */
export function rasterPolygon(w: number, h: number, pts: Point[]): Raster {
  if (!Array.isArray(pts)) throw new Error("Un polígono necesita una lista de puntos.");
  if (pts.length > MAX_VERTICES) throw new Error(`Demasiados vértices en el polígono (máx. ${MAX_VERTICES}).`);
  if (pts.length < 3 || pts.some((p) => !inUnit(p.x) || !inUnit(p.y))) throw new Error("Un polígono necesita al menos 3 puntos en coordenadas 0–1.");
  const out = newRaster(w, h);
  const px = pts.map((p) => p.x * w), py = pts.map((p) => p.y * h);
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    const xs: number[] = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const yi = py[i], yj = py[j];
      if ((yi <= cy && yj > cy) || (yj <= cy && yi > cy)) xs.push(px[i] + ((cy - yi) / (yj - yi)) * (px[j] - px[i]));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const a = Math.max(0, Math.ceil(xs[k] - 0.5)), b = Math.min(w, Math.ceil(xs[k + 1] - 0.5));
      if (b > a) out.data.fill(255, y * w + a, y * w + b);
    }
  }
  return out;
}

function stampSegment(out: Raster, a: Point, b: Point, radiusPx: number, value: number) {
  const { width: w, height: h, data } = out;
  const ax = a.x * w, ay = a.y * h, bx = b.x * w, by = b.y * h;
  const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - radiusPx)), x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + radiusPx));
  const y0 = Math.max(0, Math.floor(Math.min(ay, by) - radiusPx)), y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + radiusPx));
  const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy, r2 = radiusPx * radiusPx;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const cx = x + 0.5 - ax, cy = y + 0.5 - ay;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, (cx * dx + cy * dy) / len2));
    const ex = cx - t * dx, ey = cy - t * dy;
    if (ex * ex + ey * ey <= r2) data[y * w + x] = value;
  }
}
/** Trazos en orden: pincel pinta 255, borrador pinta 0. `size` es el diámetro como fracción de la anchura del vídeo. */
export function rasterStrokes(w: number, h: number, strokes: Stroke[]): Raster {
  const out = newRaster(w, h);
  if (!Array.isArray(strokes)) throw new Error("Trazo no válido.");
  if (strokes.length > MAX_STROKES) throw new Error(`Demasiados trazos (máx. ${MAX_STROKES}).`);
  let totalPoints = 0, cost = 0;
  for (const s of strokes) {
    if (!s || !Array.isArray(s.points)) throw new Error("Trazo no válido.");
    if (s.points.length > MAX_STROKE_POINTS) throw new Error(`Demasiados puntos en un trazo (máx. ${MAX_STROKE_POINTS}).`);
    totalPoints += s.points.length;
    if (totalPoints > MAX_TOTAL_STROKE_POINTS) throw new Error(`Demasiados puntos de pincel en total (máx. ${MAX_TOTAL_STROKE_POINTS}).`);
    const lado = typeof s.size === "number" ? 2 * s.size * w + 1 : 0;
    cost += s.points.length * Math.min(w * h, lado * lado);
    if (cost > MAX_STROKE_COST) throw new Error("Los trazos son demasiado costosos de rasterizar (reduce los puntos o el tamaño del pincel).");
  }
  for (const s of strokes) {
    if (!(s.size > 0 && s.size <= 1) || !s.points.length || s.points.some((p) => !inUnit(p.x) || !inUnit(p.y))) throw new Error("Trazo no válido.");
    const r = (s.size * w) / 2, v = s.mode === "pincel" ? 255 : 0;
    if (s.points.length === 1) stampSegment(out, s.points[0], s.points[0], r, v);
    for (let i = 1; i < s.points.length; i++) stampSegment(out, s.points[i - 1], s.points[i], r, v);
  }
  return out;
}
export function rasterShape(w: number, h: number, s: Shape): Raster {
  switch (s.kind) {
    case "rect": return rasterRect(w, h, s);
    case "poligono": case "lazo": return rasterPolygon(w, h, s.points);
    case "trazos": return rasterStrokes(w, h, s.strokes);
    default: throw new Error("Tipo de selección no válido.");
  }
}

// --- Morfología y suavizado ---
/** Dilata (radio>0) o erosiona (radio<0) con disco de |radio| px sobre la máscara binarizada (>=128). */
export function grow(m: Raster, radius: number): Raster {
  const r = Math.round(Math.abs(radius));
  if (!Number.isFinite(radius) || r > 256) throw new Error("Radio de expansión no válido (máx. 256 px).");
  if (r === 0) return { ...m, data: m.data.slice() };
  if (m.width * m.height * r > MAX_GROW_COST) throw new Error("La expansión es demasiado costosa para esta resolución (reduce el radio o la resolución).");
  const dilate = radius > 0, { width: w, height: h } = m;
  const offs: number[] = [];
  const r2 = r * r + 1e-9;
  for (let dy = -r; dy <= r; dy++) { const hx = Math.floor(Math.sqrt(r2 - dy * dy)); offs.push(dy, hx); }
  const out = newRaster(w, h);
  // dilatación = unión de filas; la erosión es la dilatación del complemento
  const src = new Uint8Array(w * h);
  for (let i = 0; i < src.length; i++) src[i] = (m.data[i] >= 128) === dilate ? 1 : 0;
  const hit = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!src[y * w + x]) continue;
    for (let k = 0; k < offs.length; k += 2) {
      const yy = y + offs[k]; if (yy < 0 || yy >= h) continue;
      const a = Math.max(0, x - offs[k + 1]), b = Math.min(w - 1, x + offs[k + 1]);
      hit.fill(1, yy * w + a, yy * w + b + 1);
    }
  }
  for (let i = 0; i < hit.length; i++) out.data[i] = (dilate ? hit[i] : 1 - hit[i]) ? 255 : 0;
  return out;
}
/** Feather: desenfoque de caja separable (2 pasadas) de radio px; devuelve valores en escala de grises. */
export function feather(m: Raster, radius: number): Raster {
  const r = Math.round(radius);
  if (!Number.isFinite(radius) || r < 0 || r > 256) throw new Error("Radio de suavizado no válido (0–256 px).");
  if (r === 0) return { ...m, data: m.data.slice() };
  const { width: w, height: h } = m, n = 2 * r + 1;
  // Ventana deslizante con bordes replicados: O(1) por píxel, independiente del radio. Sumas enteras exactas.
  const tmp = new Float64Array(w * h), out = newRaster(w, h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    let s = 0; for (let k = -r; k <= r; k++) s += m.data[row + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = s;
      s += m.data[row + Math.min(w - 1, x + r + 1)] - m.data[row + Math.max(0, x - r)];
    }
  }
  const n2 = n * n;
  for (let x = 0; x < w; x++) {
    let s = 0; for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      out.data[y * w + x] = Math.round(s / n2);
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
export function binarize(m: Raster, threshold = 128): Raster {
  return { ...m, data: m.data.map((v) => (v >= threshold ? 255 : 0)) };
}
export function countWhite(m: Raster, threshold = 255): number {
  let n = 0; for (const v of m.data) if (v >= threshold) n++; return n;
}
/** Unión de máscaras (máximo por píxel). */
export function union(a: Raster, b: Raster): Raster {
  if (a.width !== b.width || a.height !== b.height) throw new Error("Las máscaras tienen distinta resolución.");
  return { ...a, data: a.data.map((v, i) => Math.max(v, b.data[i])) };
}

// --- Codificadores ---
export function encodePGM(m: Raster): Uint8Array {
  const head = Buffer.from(`P5\n${m.width} ${m.height}\n255\n`, "ascii");
  return Buffer.concat([head, m.data]);
}
let crcTable: Uint32Array | undefined;
function crc32(buf: Uint8Array): number {
  if (!crcTable) { crcTable = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcTable[n] = c >>> 0; } }
  let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Buffer {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
/** PNG en escala de grises de 8 bits, sin entrelazado, filtro 0. */
export function encodePNG(m: Raster): Uint8Array {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(m.width, 0); ihdr.writeUInt32BE(m.height, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((m.width + 1) * m.height);
  for (let y = 0; y < m.height; y++) { raw[y * (m.width + 1)] = 0; raw.set(m.data.subarray(y * m.width, (y + 1) * m.width), y * (m.width + 1) + 1); }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array(0))]);
}

// --- Máscaras por intervalo de tiempo (fotogramas clave) ---
export type Keyframe = { t: number; shape: Shape };
/** Valida tipo, nº de puntos y coordenadas 0–1 de una forma (datos no confiables). Devuelve un mensaje en español o undefined. */
export function validateShape(sh: unknown): string | undefined {
  if (typeof sh !== "object" || sh === null) return "la forma no es válida.";
  const f = sh as Record<string, unknown>;
  if (f.kind === "rect") {
    if (![f.x, f.y, f.w, f.h].every((v) => typeof v === "number" && Number.isFinite(v)) || (f.w as number) <= 0 || (f.h as number) <= 0 || !inUnit(f.x) || !inUnit(f.y) || (f.x as number) + (f.w as number) > 1 + 1e-9 || (f.y as number) + (f.h as number) > 1 + 1e-9)
      return "rectángulo no válido: usa coordenadas normalizadas 0–1 dentro del fotograma.";
    return undefined;
  }
  if (f.kind === "poligono" || f.kind === "lazo") {
    if (!Array.isArray(f.points) || f.points.length < 3) return "un polígono necesita al menos 3 puntos.";
    if (f.points.length > MAX_VERTICES) return `demasiados vértices (máx. ${MAX_VERTICES}).`;
    if (f.points.some((p) => typeof p !== "object" || p === null || !inUnit((p as Point).x) || !inUnit((p as Point).y))) return "los puntos deben tener coordenadas entre 0 y 1.";
    return undefined;
  }
  if (f.kind === "trazos") {
    if (!Array.isArray(f.strokes) || f.strokes.length > MAX_STROKES) return `los trazos deben ser una lista de como máximo ${MAX_STROKES}.`;
    let total = 0;
    for (const st of f.strokes) {
      if (typeof st !== "object" || st === null) return "trazo no válido.";
      const t = st as Record<string, unknown>;
      if ((t.mode !== "pincel" && t.mode !== "borrador") || typeof t.size !== "number" || !(t.size > 0 && t.size <= 1) || !Array.isArray(t.points) || !t.points.length) return "trazo no válido.";
      if (t.points.length > MAX_STROKE_POINTS) return `demasiados puntos en un trazo (máx. ${MAX_STROKE_POINTS}).`;
      total += t.points.length;
      if (total > MAX_TOTAL_STROKE_POINTS) return `demasiados puntos de pincel en total (máx. ${MAX_TOTAL_STROKE_POINTS}).`;
      if (t.points.some((p) => typeof p !== "object" || p === null || !inUnit((p as Point).x) || !inUnit((p as Point).y))) return "los puntos del trazo deben estar entre 0 y 1.";
    }
    return undefined;
  }
  return "tipo de selección no válido.";
}
export function validateKeyframes(keys: Keyframe[], duration: number): string[] {
  const errors: string[] = [];
  if (!Array.isArray(keys)) return ["Los fotogramas clave deben ser una lista."];
  if (!keys.length) errors.push("Define al menos un fotograma clave de máscara.");
  if (keys.length > MAX_KEYFRAMES) return [...errors, `Demasiados fotogramas clave (máx. ${MAX_KEYFRAMES}).`];
  keys.forEach((k, i) => {
    if (typeof k !== "object" || k === null || typeof k.t !== "number") { errors.push(`Fotograma clave ${i + 1}: formato no válido.`); return; }
    const e = validateShape(k.shape);
    if (e) errors.push(`Fotograma clave ${i + 1}: ${e}`);
    if (!(k.t >= 0 && k.t <= duration)) errors.push(`Fotograma clave ${i + 1}: el instante ${k.t} s está fuera del vídeo (0–${duration} s).`);
    if (i > 0 && !(k.t > keys[i - 1].t)) errors.push(`Fotograma clave ${i + 1}: los instantes deben ser estrictamente crecientes.`);
  });
  return errors;
}
const lerp = (a: number, b: number, f: number) => a + (b - a) * f;
const lerpPts = (a: Point[], b: Point[], f: number): Point[] => a.map((p, i) => ({ x: lerp(p.x, b[i].x, f), y: lerp(p.y, b[i].y, f) }));
/** Forma en el instante t: interpola vértices entre claves compatibles (mismo tipo y nº de vértices/trazos); si no, mantiene la clave previa. Fuera del rango, extremo más cercano. */
export function shapeAt(keys: Keyframe[], t: number): Shape {
  if (!keys.length) throw new Error("No hay fotogramas clave.");
  if (t <= keys[0].t) return keys[0].shape;
  const last = keys[keys.length - 1];
  if (t >= last.t) return last.shape;
  let i = 0; while (keys[i + 1].t < t) i++;
  const a = keys[i], b = keys[i + 1], f = (t - a.t) / (b.t - a.t), sa = a.shape, sb = b.shape;
  if (sa.kind === "rect" && sb.kind === "rect") return { kind: "rect", x: lerp(sa.x, sb.x, f), y: lerp(sa.y, sb.y, f), w: lerp(sa.w, sb.w, f), h: lerp(sa.h, sb.h, f) };
  if ((sa.kind === "poligono" && sb.kind === "poligono") || (sa.kind === "lazo" && sb.kind === "lazo"))
    return sa.points.length === sb.points.length ? { kind: sa.kind, points: lerpPts(sa.points, sb.points, f) } : sa;
  if (sa.kind === "trazos" && sb.kind === "trazos" && sa.strokes.length === sb.strokes.length &&
    sa.strokes.every((s, k) => s.points.length === sb.strokes[k].points.length && s.mode === sb.strokes[k].mode))
    return { kind: "trazos", strokes: sa.strokes.map((s, k) => ({ ...s, size: lerp(s.size, sb.strokes[k].size, f), points: lerpPts(s.points, sb.strokes[k].points, f) })) };
  return sa;
}
export type MaskPostProcess = { grow?: number; feather?: number };
export function maskAt(w: number, h: number, keys: Keyframe[], t: number, post: MaskPostProcess = {}): Raster {
  let m = rasterShape(w, h, shapeAt(keys, t));
  if (post.grow) m = grow(m, post.grow);
  if (post.feather) m = feather(m, post.feather);
  return m;
}
