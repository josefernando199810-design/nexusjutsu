// Secuencia cinematográfica — métricas REALES de imagen para el nodo «Evaluar escenas» del editor visual.
// Qué hace: ffmpeg DECODIFICA cada imagen (un fotograma, reducido a 256×256 con promedio de área, RGB de 8 bits) y desde esos píxeles reales
//   se calculan en TypeScript: luminosidad media y porcentaje de píxeles casi negros / quemados (exposición), nitidez (varianza del
//   laplaciano de la luminosidad), color medio, colores dominantes (histograma de 4 bits por canal) y distancias de color ΔE (CIE76 en Lab)
//   entre escenas consecutivas y respecto a la paleta de la guía.
// Honestidad: son medidas objetivas sobre píxeles, no un juicio de calidad. No miden rostros, anatomía, identidad ni coherencia narrativa
//   (eso requiere un modelo de visión que no existe aquí): el informe lo declara en `noEvaluado`. Los umbrales por defecto son valores de
//   partida ESTIMADOS (no calibrados con imágenes de ComfyUI reales) y el usuario los ajusta en el nodo. La nitidez se mide a 256 px: compara
//   escenas entre sí y detecta imágenes borrosas o planas, no sustituye una revisión visual.
// Seguridad: la ruta la construye el almacén (rutaArchivo) y se pasa con `file:` (localPath) para que ffmpeg no abra otros protocolos.
import { execFile } from "node:child_process";
import { localPath } from "../video/ffmpeg.ts";

export const LADO_MEDIDA = 256;
export type Rgb = [number, number, number];
export interface ColorDominante { hex: string; peso: number }
export interface MetricasImagen {
  nitidez: number; luma: number; oscuroPct: number; claroPct: number; rgbMedio: Rgb; dominantes: ColorDominante[];
}

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");
export const aHex = (c: Rgb): string => `#${hex2(c[0])}${hex2(c[1])}${hex2(c[2])}`;
export function deHex(h: string): Rgb {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(h);
  if (!m) throw new Error(`Color no válido: ${h}`);
  return [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)];
}

/** sRGB → CIE Lab (D65). */
export function aLab(c: Rgb): [number, number, number] {
  const lin = (v: number) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = [lin(c[0]), lin(c[1]), lin(c[2])];
  const X = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047, Y = 0.2126729 * r + 0.7151522 * g + 0.072175 * b, Z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = [f(X), f(Y), f(Z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
/** Diferencia de color ΔE (CIE76) entre dos colores sRGB: 0 = idénticos; ~2,3 = apenas perceptible; > 50 = colores muy distintos. */
export function deltaE(a: Rgb, b: Rgb): number {
  const [l1, a1, b1] = aLab(a), [l2, a2, b2] = aLab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

/** Métricas desde píxeles RGB (3 bytes por píxel, `lado`×`lado`). Pura: se prueba con matrices construidas a mano. */
export function metricasDePixeles(rgb: Uint8Array, lado = LADO_MEDIDA): MetricasImagen {
  const n = lado * lado;
  if (rgb.length !== n * 3) throw new Error("El tamaño de la imagen medida no es el esperado.");
  const y = new Float64Array(n);
  let sr = 0, sg = 0, sb = 0, sy = 0, osc = 0, cla = 0;
  const cubos = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < n; i++) {
    const r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
    const l = 0.299 * r + 0.587 * g + 0.114 * b;
    y[i] = l; sr += r; sg += g; sb += b; sy += l;
    if (l < 10) osc++; else if (l > 245) cla++;
    const k = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const c = cubos.get(k);
    if (c) { c.n++; c.r += r; c.g += g; c.b += b; } else cubos.set(k, { n: 1, r, g, b });
  }
  // Varianza del laplaciano (4-vecinos) sobre el interior de la imagen.
  let s1 = 0, s2 = 0, m = 0;
  for (let j = 1; j < lado - 1; j++) for (let i = 1; i < lado - 1; i++) {
    const p = j * lado + i;
    const lap = 4 * y[p] - y[p - 1] - y[p + 1] - y[p - lado] - y[p + lado];
    s1 += lap; s2 += lap * lap; m++;
  }
  const nitidez = m ? s2 / m - (s1 / m) ** 2 : 0;
  const dominantes = [...cubos.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((c) => ({ hex: aHex([c.r / c.n, c.g / c.n, c.b / c.n]), peso: c.n / n }));
  return { nitidez, luma: sy / n, oscuroPct: (100 * osc) / n, claroPct: (100 * cla) / n, rgbMedio: [sr / n, sg / n, sb / n], dominantes };
}

/** Decodifica la imagen con ffmpeg y mide sus píxeles. Lanza Error en español si ffmpeg falta o la imagen no se puede leer. */
export function medirImagen(ruta: string, o: { ffmpeg?: string; senal?: AbortSignal } = {}): Promise<MetricasImagen> {
  const args = ["-v", "error", "-nostdin", "-i", localPath(ruta), "-frames:v", "1", "-vf", `scale=${LADO_MEDIDA}:${LADO_MEDIDA}:flags=area`, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"];
  return new Promise((ok, mal) => {
    execFile(o.ffmpeg ?? "ffmpeg", args, { encoding: "buffer", maxBuffer: LADO_MEDIDA * LADO_MEDIDA * 3 + 4096, signal: o.senal, timeout: 60_000 }, (e, salida) => {
      if (e) return mal(new Error((e as NodeJS.ErrnoException).code === "ENOENT" ? "ffmpeg no está instalado: no se pueden medir las imágenes." : "ffmpeg no pudo leer la imagen (¿archivo dañado?)."));
      try { ok(metricasDePixeles(new Uint8Array(salida), LADO_MEDIDA)); } catch (x) { mal(x as Error); }
    });
  });
}

export interface UmbralesEvaluacion { nitidezMin: number; exposicionMin: number; exposicionMax: number; saltoPaletaMax: number; desvioPaletaMax: number }
export const UMBRALES_EVALUACION: UmbralesEvaluacion = { nitidezMin: 5, exposicionMin: 25, exposicionMax: 230, saltoPaletaMax: 60, desvioPaletaMax: 70 };
export interface EntradaEvaluacion { id: string; orden: number; aprobada: boolean; metricas: MetricasImagen }
export interface ResultadoEscena {
  id: string; orden: number; ok: boolean; aprobada: boolean; motivos: string[];
  medidas: { nitidez: number; luma: number; oscuroPct: number; claroPct: number; saltoPaleta: number | null; desvioPaleta: number | null; colorMedio: string };
}
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Desvío medio (ponderado por peso) de los colores dominantes respecto al color más cercano de la paleta; null si no hay paleta. */
export function desvioPaleta(m: MetricasImagen, paleta: readonly string[]): number | null {
  if (!paleta.length) return null;
  const pal = paleta.map(deHex);
  let acum = 0, peso = 0;
  for (const d of m.dominantes) { acum += d.peso * Math.min(...pal.map((p) => deltaE(deHex(d.hex), p))); peso += d.peso; }
  return peso ? acum / peso : null;
}

/** Aplica los umbrales a las métricas medidas (escenas en orden). Nunca inventa: cada motivo cita el número medido y el umbral. */
export function evaluarMedidas(entradas: EntradaEvaluacion[], paleta: readonly string[], u: UmbralesEvaluacion): ResultadoEscena[] {
  const ordenadas = [...entradas].sort((a, b) => a.orden - b.orden);
  return ordenadas.map((e, i) => {
    const m = e.metricas, motivos: string[] = [];
    if (m.nitidez < u.nitidezMin) motivos.push(`Nitidez ${r2(m.nitidez)} por debajo del mínimo ${u.nitidezMin} (imagen borrosa o plana).`);
    if (m.luma < u.exposicionMin) motivos.push(`Subexpuesta: luminosidad media ${r2(m.luma)} por debajo de ${u.exposicionMin}.`);
    if (m.luma > u.exposicionMax) motivos.push(`Sobreexpuesta: luminosidad media ${r2(m.luma)} por encima de ${u.exposicionMax}.`);
    const previa = i > 0 ? ordenadas[i - 1] : null;
    const salto = previa ? deltaE(previa.metricas.rgbMedio, m.rgbMedio) : null;
    if (salto !== null && salto > u.saltoPaletaMax) motivos.push(`Salto de color de ${r2(salto)} ΔE respecto a la escena ${previa!.orden} (máximo ${u.saltoPaletaMax}).`);
    const desvio = desvioPaleta(m, paleta);
    if (desvio !== null && desvio > u.desvioPaletaMax) motivos.push(`Desvío de ${r2(desvio)} ΔE respecto a la paleta de la guía (máximo ${u.desvioPaletaMax}).`);
    return {
      id: e.id, orden: e.orden, ok: motivos.length === 0, aprobada: e.aprobada, motivos,
      medidas: { nitidez: r2(m.nitidez), luma: r2(m.luma), oscuroPct: r2(m.oscuroPct), claroPct: r2(m.claroPct), saltoPaleta: salto === null ? null : r2(salto), desvioPaleta: desvio === null ? null : r2(desvio), colorMedio: aHex(m.rgbMedio) },
    };
  });
}
export const NO_EVALUADO = "Identidad, rostro, anatomía, manos y coherencia narrativa: no se evalúan (requieren un modelo de visión que no está disponible). Revísalos a mano y aprueba o regenera esas escenas.";
