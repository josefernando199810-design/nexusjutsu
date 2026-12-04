/*
 * Genjutsu Control · CPU de la pose: lectura del JSON de DWPose/AnimalPose, asignación persona -> personaje, transferencia y dibujo.
 *
 * Qué hace (todo puro o con disco, sin GPU): (1) `parsearOpenposeJson` convierte el `openpose_json` que devuelve ComfyUI
 * (DWPreprocessor: «people» con pose_keypoints_2d de 18 puntos OpenPose-COCO normalizados 0..1; AnimalPosePreprocessor: «animals» con 17
 * puntos AP-10K en píxeles; verificado en Fannovel16/comfyui_controlnet_aux, src/custom_controlnet_aux/dwpose/__init__.py y animalpose.py)
 * en poses con los nombres de esqueletos.ts; (2) `cajaDeMascara`/`cajasDeMascaras` miden la caja de una máscara; (3) `asignarPersonas` empareja
 * cada persona detectada con el personaje cuya caja la contiene; (4) `dibujarPoses` dibuja el esqueleto de DESTINO (humano, cuadrúpedo, ave,
 * serpiente con mapeo explícito) en fotogramas RGB crudos que ffmpeg codifica. Nunca se dibuja un esqueleto humano para un destino que no
 * lo es. Sin verificar: calidad del control con VACE (necesita GPU); el orden de los 18 puntos es el estándar OpenPose-COCO.
 */
import { createWriteStream } from "node:fs";
import { once } from "node:events";
import type { Pose, Punto } from "./esqueletos.ts";
import type { Caja } from "./seguimiento.ts";

/** Orden OpenPose-COCO-18 (índice -> nombre de esqueletos.ts). El 1 (cuello) no existe en COCO-17. */
export const OPENPOSE18_A_COCO17: ReadonlyArray<string | null> = [
  "nariz", null, "hombro_der", "codo_der", "muneca_der", "hombro_izq", "codo_izq", "muneca_izq",
  "cadera_der", "rodilla_der", "tobillo_der", "cadera_izq", "rodilla_izq", "tobillo_izq", "ojo_der", "ojo_izq", "oreja_der", "oreja_izq",
];
/** Orden AP-10K (AnimalPose) = PUNTOS_AP10K17 de esqueletos.ts. */
export const AP10K_ORDEN: readonly string[] = [
  "ojo_izq", "ojo_der", "nariz", "cuello", "raiz_cola", "hombro_izq", "codo_izq", "pata_del_izq", "hombro_der", "codo_der",
  "pata_del_der", "cadera_izq", "rodilla_izq", "pata_tras_izq", "cadera_der", "rodilla_der", "pata_tras_der",
];

export type FotogramaPoses = { personas: Pose[] };
const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function puntosDe(lista: unknown, nombres: ReadonlyArray<string | null>, escalaX: number, escalaY: number): Pose | null {
  if (!Array.isArray(lista) || lista.length < 3 || lista.length % 3 !== 0) return null;
  const pose: Pose = {};
  let validos = 0;
  for (let i = 0; i < nombres.length && i * 3 + 2 < lista.length; i++) {
    const nombre = nombres[i];
    if (!nombre) continue;
    const x = Number(lista[i * 3]), y = Number(lista[i * 3 + 1]), c = Number(lista[i * 3 + 2]);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !(c > 0)) continue;
    pose[nombre] = { x: x * escalaX, y: y * escalaY, c: Math.min(1, c) };
    validos++;
  }
  return validos > 0 ? pose : null;
}

/**
 * Convierte el texto de `openpose_json` (lista, un dict por fotograma) en poses con coordenadas NORMALIZADAS 0..1.
 * `tipo` "humano" lee «people» (ya normalizadas); «animal» lee «animals» (píxeles de canvas_width/height).
 */
export function parsearOpenposeJson(texto: string, tipo: "humano" | "animal"): FotogramaPoses[] {
  let d: unknown;
  try { d = JSON.parse(texto); } catch { throw new Error("El JSON de poses que devolvió ComfyUI no es válido."); }
  const lista = Array.isArray(d) ? d : [d];
  return lista.map((f, i) => {
    if (!esObj(f)) throw new Error(`El fotograma ${i} del JSON de poses no es válido.`);
    const personas: Pose[] = [];
    if (tipo === "humano") {
      for (const p of Array.isArray(f.people) ? f.people : []) { const ps = esObj(p) ? puntosDe(p.pose_keypoints_2d, OPENPOSE18_A_COCO17, 1, 1) : null; if (ps) personas.push(ps); }
    } else {
      const W = Number(f.canvas_width), H = Number(f.canvas_height);
      if (!(W > 0) || !(H > 0)) throw new Error(`El fotograma ${i} del JSON de animales no trae canvas_width/canvas_height.`);
      for (const a of Array.isArray(f.animals) ? f.animals : []) { const ps = puntosDe(a, AP10K_ORDEN, 1 / W, 1 / H); if (ps) personas.push(ps); }
    }
    return { personas };
  });
}

/** Caja (normalizada 0..1) de los píxeles > 127 de un fotograma gris; null si no hay máscara. */
export function cajaDeMascara(gris: Uint8Array, ancho: number, alto: number): Caja | null {
  let x0 = ancho, y0 = alto, x1 = -1, y1 = -1;
  for (let y = 0; y < alto; y++) for (let x = 0; x < ancho; x++) if (gris[y * ancho + x] > 127) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return null;
  return { x: x0 / ancho, y: y0 / alto, w: (x1 - x0 + 1) / ancho, h: (y1 - y0 + 1) / alto };
}
/** Cajas por fotograma de un bloque de fotogramas grises consecutivos (rawvideo gray). */
export function cajasDeMascaras(raw: Uint8Array, ancho: number, alto: number): Array<Caja | null> {
  const n = ancho * alto, out: Array<Caja | null> = [];
  for (let i = 0; i + n <= raw.length; i += n) out.push(cajaDeMascara(raw.subarray(i, i + n), ancho, alto));
  return out;
}

/** Cuántos puntos de la pose caen dentro de la caja (con un margen del 10 %). */
function puntosDentro(p: Pose, c: Caja): number {
  const mx = c.w * 0.1, my = c.h * 0.1;
  let n = 0;
  for (const v of Object.values(p)) if (v && v.x >= c.x - mx && v.x <= c.x + c.w + mx && v.y >= c.y - my && v.y <= c.y + c.h + my) n++;
  return n;
}
/**
 * Empareja personas y personajes en UN fotograma: cada personaje elige la persona con más puntos dentro de su caja (mínimo 3 puntos o
 * la mitad de los suyos), sin repetir persona. Devuelve, por personaje, la pose o null (sin caja, oculto o sin persona dentro).
 */
export function asignarPersonas(personas: Pose[], cajas: Record<string, Caja | null>): Record<string, Pose | null> {
  const usadas = new Set<number>();
  const out: Record<string, Pose | null> = {};
  const candidatos: Array<{ id: string; i: number; n: number }> = [];
  for (const [id, caja] of Object.entries(cajas)) {
    out[id] = null;
    if (!caja) continue;
    personas.forEach((p, i) => { const n = puntosDentro(p, caja); if (n >= Math.min(3, Object.keys(p).length) && n >= Object.keys(p).length / 2) candidatos.push({ id, i, n }); });
  }
  candidatos.sort((a, b) => b.n - a.n);
  for (const c of candidatos) {
    if (out[c.id] || usadas.has(c.i)) continue;
    out[c.id] = personas[c.i]; usadas.add(c.i);
  }
  return out;
}

// ------------------------------------------------------------------------------------------------ dibujo
const COLORES: Array<[number, number, number]> = [[255, 85, 0], [255, 170, 0], [255, 255, 0], [85, 255, 0], [0, 255, 85], [0, 255, 255], [0, 85, 255], [170, 0, 255], [255, 0, 170]];

function linea(buf: Uint8Array, W: number, H: number, x0: number, y0: number, x1: number, y1: number, rgb: [number, number, number], grosor: number): void {
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
  let err = dx - dy, x = x0, y = y0;
  const r = Math.max(0, Math.floor(grosor / 2));
  for (let guard = 0; guard < 100000; guard++) {
    for (let oy = -r; oy <= r; oy++) for (let ox = -r; ox <= r; ox++) {
      const px = x + ox, py = y + oy;
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const o = (py * W + px) * 3; buf[o] = rgb[0]; buf[o + 1] = rgb[1]; buf[o + 2] = rgb[2];
    }
    if (x === x1 && y === y1) break;
    const e2 = 2 * err;
    if (e2 > -dy) { err -= dy; x += sx; }
    if (e2 < dx) { err += dx; y += sy; }
  }
}

export type EsqueletoDibujable = { huesos: Array<[string, string]>; pose: Record<string, Punto | null | undefined> };
/** Dibuja huesos (segmentos entre dos puntos con confianza ≥ 0,2) de varios esqueletos en un fotograma RGB. */
export function dibujarFotograma(buf: Uint8Array, W: number, H: number, esqueletos: EsqueletoDibujable[], umbral = 0.2): void {
  buf.fill(0);
  const grosor = Math.max(2, Math.round(Math.min(W, H) / 100));
  for (const e of esqueletos) {
    e.huesos.forEach(([a, b], i) => {
      const pa = e.pose[a], pb = e.pose[b];
      if (!pa || !pb || pa.c < umbral || pb.c < umbral) return;
      linea(buf, W, H, Math.round(pa.x * (W - 1)), Math.round(pa.y * (H - 1)), Math.round(pb.x * (W - 1)), Math.round(pb.y * (H - 1)), COLORES[i % COLORES.length], grosor);
    });
    for (const p of Object.values(e.pose)) {
      if (!p || p.c < umbral) continue;
      const cx = Math.round(p.x * (W - 1)), cy = Math.round(p.y * (H - 1));
      linea(buf, W, H, cx, cy, cx, cy, [255, 255, 255], grosor + 1);
    }
  }
}

/** Escribe `fotogramas` (uno por entrada de `esqueletosPorFotograma`) como RGB crudo (W*H*3 bytes por fotograma) en `ruta`. */
export async function escribirRawPoses(ruta: string, W: number, H: number, esqueletosPorFotograma: EsqueletoDibujable[][]): Promise<void> {
  const ws = createWriteStream(ruta);
  const buf = new Uint8Array(W * H * 3);
  try {
    for (const esq of esqueletosPorFotograma) {
      dibujarFotograma(buf, W, H, esq);
      if (!ws.write(Buffer.from(buf))) await once(ws, "drain");
    }
  } finally { await new Promise<void>((ok, mal) => { ws.end((e?: Error | null) => (e ? mal(e) : ok())); }); }
}
