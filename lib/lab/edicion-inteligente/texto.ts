/*
 * Edición inteligente: lectura de tramos y puntos escritos como texto (formularios de la app), con errores en español.
 *
 * Qué hace: convierte líneas «inicio-fin» / «inicio fin» (segundos, coma o punto decimal) en tramos, y «inicio fin x»
 * en puntos de interés. Solo sintaxis y números finitos; el orden y la duración los valida validacion.ts con el vídeo.
 * Integración: la app (paginas/video.ts y ejecutores/video.ts). Sin verificar: nada más allá de las pruebas unitarias.
 */
import type { Tramo } from "./validacion.ts";
import type { PuntoInteres } from "./reencuadre.ts";

const numero = (s: string, linea: number): number => {
  const n = Number(s.replace(",", "."));
  if (!Number.isFinite(n)) throw new RangeError(`Línea ${linea}: «${s}» no es un número válido.`);
  return n;
};
const lineas = (t: string) => String(t).split(/\r?\n/).map((l, i) => ({ l: l.trim(), n: i + 1 })).filter((x) => x.l !== "" && !x.l.startsWith("#"));

export function parsearTramosTexto(texto: string): Tramo[] {
  const out = lineas(texto).map(({ l, n }) => {
    if (/^[-–]/.test(l)) throw new RangeError(`Línea ${n}: los tiempos no pueden ser negativos.`);
    const p = l.split(/\s*(?:-|–|→|\s)\s*/).filter(Boolean);
    if (p.length !== 2) throw new RangeError(`Línea ${n}: escribe «inicio-fin» en segundos (por ejemplo 0-3,5).`);
    return { inicio: numero(p[0], n), fin: numero(p[1], n) };
  });
  if (!out.length) throw new RangeError("Escribe al menos un tramo (una línea «inicio-fin» en segundos).");
  return out;
}

export function parsearPuntosTexto(texto: string): PuntoInteres[] {
  return lineas(texto).map(({ l, n }) => {
    const p = l.split(/\s+/);
    if (p.length !== 3) throw new RangeError(`Línea ${n}: escribe «inicio fin x» (segundos y posición x entre 0 y 1).`);
    return { inicio: numero(p[0], n), fin: numero(p[1], n), x: numero(p[2], n) };
  });
}
