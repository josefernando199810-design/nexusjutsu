// Fase 9 (prioridad 5) — «Editar imagen»: inpainting por máscara con recorte de contexto, pegado con feather y
// outpainting. Todo son funciones PURAS (geometría, píxeles RGB en memoria y argumentos de ffmpeg); no ejecutan nada.
// Depende al integrarse de: lib/lab/edicion/mascaras.ts (Raster, feather, grow), imagen-arquitectura.ts (múltiplos y
// megapíxeles del modelo), el ejecutor de ffmpeg de Codex (los argumentos aquí construidos) y el motor ComfyUI, que sería
// quien haga la edición real entre el recorte y el pegado.
// Falta verificar: calidad real de un inpainting con modelo (sin GPU aquí: en las pruebas la «edición» es un filtro de color),
// rendimiento con imágenes > 16 MP y el mismo flujo en Windows.
import { feather, newRaster, type Raster } from "./mascaras.ts";
import { PERFILES, estimarMemoriaEtapa, type Arquitectura, type EstimacionMemoria } from "./imagen-arquitectura.ts";

export type Caja = { x: number; y: number; w: number; h: number };

/** Caja mínima de los píxeles con valor >= umbral; null si la máscara está vacía. */
export function cajaDeMascara(m: Raster, umbral = 128): Caja | null {
  let x0 = m.width, y0 = m.height, x1 = -1, y1 = -1;
  for (let y = 0; y < m.height; y++) for (let x = 0; x < m.width; x++) {
    if (m.data[y * m.width + x] >= umbral) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

export type PlanRecorte = {
  /** Región de la imagen original (con margen de contexto, recortada a los bordes). */
  recorte: Caja;
  /** Tamaño al que se escala el recorte para el modelo (múltiplos válidos). */
  destino: { w: number; h: number };
  escalaX: number; escalaY: number;
  /** Caja de la máscara relativa al recorte. */
  cajaEnRecorte: Caja;
  avisos: string[];
};
export type OpcionesRecorte = { margenPct?: number; margenMinPx?: number; megapixeles?: number };

/**
 * Recorte de contexto: caja de la máscara + margen (porcentaje del lado mayor, mínimo margenMinPx), recortada a la imagen,
 * y escalada para que ocupe ~los megapíxeles del modelo con lados múltiplos de su paso.
 */
export function calcularRecorte(imgW: number, imgH: number, caja: Caja, arq: Arquitectura, o: OpcionesRecorte = {}): PlanRecorte | { error: string } {
  if (caja.w < 1 || caja.h < 1 || caja.x < 0 || caja.y < 0 || caja.x + caja.w > imgW || caja.y + caja.h > imgH)
    return { error: "La caja de la máscara queda fuera de la imagen." };
  const p = PERFILES[arq], avisos: string[] = [];
  const margen = Math.max(o.margenMinPx ?? 32, Math.round(Math.max(caja.w, caja.h) * (o.margenPct ?? 0.25)));
  const x0 = Math.max(0, caja.x - margen), y0 = Math.max(0, caja.y - margen);
  const x1 = Math.min(imgW, caja.x + caja.w + margen), y1 = Math.min(imgH, caja.y + caja.h + margen);
  const recorte = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  const objetivo = (o.megapixeles ?? p.megapixeles) * 1_000_000;
  const k = Math.sqrt(objetivo / (recorte.w * recorte.h));
  const ajusta = (v: number) => Math.min(p.ladoMax, Math.max(p.ladoMin, Math.max(p.multiplo, Math.round((v * k) / p.multiplo) * p.multiplo)));
  const destino = { w: ajusta(recorte.w), h: ajusta(recorte.h) };
  const escalaX = destino.w / recorte.w, escalaY = destino.h / recorte.h;
  if (Math.abs(escalaX / escalaY - 1) > 0.05) avisos.push("El redondeo a múltiplos del modelo deforma ligeramente el recorte (>5 %); al volver a escalar se compensa.");
  if (Math.max(escalaX, escalaY) > 4) avisos.push("La zona es muy pequeña: se ampliará más de 4 veces; el modelo inventará detalle que no estaba.");
  if (Math.min(escalaX, escalaY) < 0.5) avisos.push("El recorte es grande y se reduce a menos de la mitad: se perderá detalle en la zona editada.");
  return { recorte, destino, escalaX, escalaY, cajaEnRecorte: { x: caja.x - x0, y: caja.y - y0, w: caja.w, h: caja.h }, avisos };
}

/** Máscara de pegado: recorte de la máscara a la región de contexto, suavizada con feather (radio px del ORIGINAL). */
export function mascaraDePegado(mascara: Raster, recorte: Caja, radioFeather: number): Raster {
  const out = newRaster(recorte.w, recorte.h);
  for (let y = 0; y < recorte.h; y++) {
    const o = (recorte.y + y) * mascara.width + recorte.x;
    out.data.set(mascara.data.subarray(o, o + recorte.w), y * recorte.w);
  }
  return feather(out, radioFeather);
}

export type Rgb = { width: number; height: number; data: Uint8Array }; // rgb24 empaquetado

/** Mezcla pura: salida = original + (editado - original) * máscara/255, pegando `editado` (tamaño del recorte) en `recorte`. */
export function pegarConMascara(original: Rgb, editado: Rgb, mascaraPegado: Raster, recorte: Caja): Rgb {
  if (editado.width !== recorte.w || editado.height !== recorte.h || mascaraPegado.width !== recorte.w || mascaraPegado.height !== recorte.h)
    throw new Error("El trozo editado y su máscara deben tener el tamaño del recorte.");
  if (recorte.x < 0 || recorte.y < 0 || recorte.x + recorte.w > original.width || recorte.y + recorte.h > original.height)
    throw new Error("El recorte queda fuera de la imagen original.");
  const out = { width: original.width, height: original.height, data: original.data.slice() }; // el original nunca se modifica
  for (let y = 0; y < recorte.h; y++) for (let x = 0; x < recorte.w; x++) {
    const a = mascaraPegado.data[y * recorte.w + x]; if (a === 0) continue;
    const io = ((recorte.y + y) * original.width + recorte.x + x) * 3, ie = (y * recorte.w + x) * 3;
    for (let c = 0; c < 3; c++) out.data[io + c] = Math.round(original.data[io + c] + ((editado.data[ie + c] - original.data[io + c]) * a) / 255);
  }
  return out;
}

// --- Argumentos de ffmpeg (sin ejecutarlos) ---
export function argsRecortarYEscalar(entrada: string, salida: string, p: PlanRecorte): string[] {
  const { recorte: r, destino: d } = p;
  return ["-y", "-i", entrada, "-vf", `crop=${r.w}:${r.h}:${r.x}:${r.y},scale=${d.w}:${d.h}:flags=lanczos,format=rgb24`, "-frames:v", "1", salida];
}
/** Escala el trozo editado al tamaño del recorte y lo pega sobre el original con la máscara suavizada (alphamerge + overlay). */
export function argsPegar(original: string, editado: string, mascaraPegado: string, salida: string, p: PlanRecorte): string[] {
  const { recorte: r } = p;
  const fc = `[1:v]scale=${r.w}:${r.h}:flags=lanczos,format=rgb24[e];[2:v]format=gray[m];[e][m]alphamerge[ea];[0:v]format=rgb24[o];[o][ea]overlay=${r.x}:${r.y}:format=rgb,format=rgb24`;
  return ["-y", "-i", original, "-i", editado, "-i", mascaraPegado, "-filter_complex", fc, "-frames:v", "1", salida];
}

// --- Outpainting ---
export type Ampliacion = { izquierda: number; arriba: number; derecha: number; abajo: number };
export type PlanOutpaint = {
  lienzo: { w: number; h: number };
  /** Posición del original dentro del lienzo nuevo. */
  origen: { x: number; y: number };
  /** Máscara del borde nuevo (255) más `solape` px hacia dentro del original para fundir la unión. */
  mascara: Raster;
  avisos: string[];
};
export function planificarOutpaint(imgW: number, imgH: number, a: Ampliacion, arq: Arquitectura, solape = 16): PlanOutpaint | { error: string } {
  const p = PERFILES[arq];
  for (const [n, v] of Object.entries(a)) if (!Number.isInteger(v) || v < 0) return { error: `La ampliación «${n}» debe ser un entero de 0 o más píxeles.` };
  if (a.izquierda + a.arriba + a.derecha + a.abajo === 0) return { error: "Indica al menos un borde que ampliar." };
  if (!Number.isInteger(solape) || solape < 0 || solape > 128) return { error: "El solape debe estar entre 0 y 128 px." };
  let w = imgW + a.izquierda + a.derecha, h = imgH + a.arriba + a.abajo;
  const avisos: string[] = [];
  const ext = { ...a };
  // Ajusta al múltiplo del modelo añadiendo el sobrante en el lado derecho/inferior (nunca recorta el original).
  const sobraW = (p.multiplo - (w % p.multiplo)) % p.multiplo, sobraH = (p.multiplo - (h % p.multiplo)) % p.multiplo;
  if (sobraW || sobraH) { ext.derecha += sobraW; ext.abajo += sobraH; w += sobraW; h += sobraH; avisos.push(`El lienzo se amplió ${sobraW} px a la derecha y ${sobraH} px abajo para que sea múltiplo de ${p.multiplo}.`); }
  if (w > p.ladoMax || h > p.ladoMax) return { error: `El lienzo resultante (${w}×${h}) supera el máximo de ${p.nombre} (${p.ladoMax} px por lado). Reduce la ampliación o repítela por pasos.` };
  const mascara = newRaster(w, h);
  mascara.data.fill(255);
  const ox = ext.izquierda, oy = ext.arriba;
  for (let y = 0; y < imgH; y++) for (let x = 0; x < imgW; x++) {
    // Un píxel del original queda protegido salvo la franja de solape junto a un borde ampliado.
    const cerca = (ext.izquierda > 0 && x < solape) || (ext.derecha > 0 && x >= imgW - solape) || (ext.arriba > 0 && y < solape) || (ext.abajo > 0 && y >= imgH - solape);
    mascara.data[(oy + y) * w + ox + x] = cerca ? 255 : 0;
  }
  const nuevo = (w * h) / (imgW * imgH);
  if (nuevo > 4) avisos.push("El lienzo es más de 4 veces mayor que el original: casi todo será inventado por el modelo.");
  return { lienzo: { w, h }, origen: { x: ox, y: oy }, mascara, avisos };
}
/** Relleno inicial con color sólido bajo la zona a inventar (ffmpeg pad). Nunca toca el archivo original. */
export function argsLienzoOutpaint(entrada: string, salida: string, p: PlanOutpaint, color = "gray"): string[] {
  if (!/^[a-zA-Z0-9#@.]+$/.test(color)) throw new Error("Color de relleno no válido.");
  return ["-y", "-i", entrada, "-vf", `pad=${p.lienzo.w}:${p.lienzo.h}:${p.origen.x}:${p.origen.y}:color=${color},format=rgb24`, "-frames:v", "1", salida];
}

// --- Validaciones y memoria ---
export type EntradaValidacion = { imgW: number; imgH: number; mascara: Raster; arquitectura: Arquitectura };
export function validarEdicion(e: EntradaValidacion): { errores: string[]; avisos: string[]; caja: Caja | null } {
  const errores: string[] = [], avisos: string[] = [];
  if (e.mascara.width !== e.imgW || e.mascara.height !== e.imgH)
    errores.push(`La máscara (${e.mascara.width}×${e.mascara.height}) no tiene el tamaño de la imagen (${e.imgW}×${e.imgH}).`);
  const caja = errores.length ? null : cajaDeMascara(e.mascara);
  if (!errores.length && !caja) errores.push("La máscara está vacía: marca la zona que quieres editar.");
  if (caja) {
    const total = e.imgW * e.imgH;
    let blancos = 0; for (const v of e.mascara.data) if (v >= 128) blancos++;
    if (blancos / total > 0.9) avisos.push("La máscara cubre más del 90 % de la imagen: quizá te convenga crear la imagen de nuevo en lugar de editarla.");
    if (Math.min(caja.w, caja.h) < 8) avisos.push("La zona marcada es muy fina (menos de 8 px): el resultado puede no notarse.");
  }
  if ((e.imgW * e.imgH) / 1_000_000 > 16) avisos.push("La imagen supera 16 MP: la edición se hará sobre el recorte de contexto, pero el pegado final será lento.");
  return { errores, avisos, caja };
}
export function estimarMemoriaEdicion(arq: Arquitectura, plan: PlanRecorte, pesosMB?: number | null): EstimacionMemoria {
  return estimarMemoriaEtapa(arq, "inpainting-recorte", plan.destino.w * plan.destino.h, { pesosMB });
}
