/*
 * Movimiento de cámara de cada escena (Ken Burns), común a ffmpeg (zoompan) y Remotion (CSS transform). SIN dependencias de Node
 * (lo importa el bundle de Remotion). Todo es lineal en el progreso P (0→1): z = z0 + (z1−z0)·P, y la posición de la ventana de
 * recorte es fx/fy ∈ [0,1] del margen disponible (0 = izquierda/arriba, 1 = derecha/abajo).
 * «parallax»: NO hay capa de primer plano (no hay segmentación) → zoom diferencial (zoom más fuerte + deriva diagonal), declarado.
 */
export type TipoMovimiento = "ninguno" | "zoom" | "paneo-h" | "paneo-v" | "parallax";

export interface DescripcionMovimiento { z0: number; z1: number; fx0: number; fx1: number; fy0: number; fy1: number }

/** Fuerza k = 0,04 + 0,20·intensidad (intensidad 0–1). Escenas pares avanzan y las impares retroceden. */
export function describirMovimiento(mov: TipoMovimiento, intensidad: number, indice: number): DescripcionMovimiento {
  const k = 0.04 + 0.2 * intensidad;
  const par = indice % 2 === 0;
  switch (mov) {
    case "ninguno": return { z0: 1, z1: 1, fx0: 0.5, fx1: 0.5, fy0: 0.5, fy1: 0.5 };
    case "zoom": return par ? { z0: 1, z1: 1 + k, fx0: 0.5, fx1: 0.5, fy0: 0.5, fy1: 0.5 } : { z0: 1 + k, z1: 1, fx0: 0.5, fx1: 0.5, fy0: 0.5, fy1: 0.5 };
    case "paneo-h": return { z0: 1 + k, z1: 1 + k, fx0: par ? 0 : 1, fx1: par ? 1 : 0, fy0: 0.5, fy1: 0.5 };
    case "paneo-v": return { z0: 1 + k, z1: 1 + k, fx0: 0.5, fx1: 0.5, fy0: par ? 0 : 1, fy1: par ? 1 : 0 };
    case "parallax": return par
      ? { z0: 1, z1: 1 + 1.6 * k, fx0: 0.35, fx1: 0.65, fy0: 0.4, fy1: 0.6 }
      : { z0: 1 + 1.6 * k, z1: 1, fx0: 0.65, fx1: 0.35, fy0: 0.6, fy1: 0.4 };
  }
}

/** Valores en el progreso P (para Remotion y para las pruebas). */
export function movimientoEn(d: DescripcionMovimiento, p: number): { z: number; fx: number; fy: number } {
  return { z: d.z0 + (d.z1 - d.z0) * p, fx: d.fx0 + (d.fx1 - d.fx0) * p, fy: d.fy0 + (d.fy1 - d.fy0) * p };
}
