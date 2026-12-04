// Aplicación de laboratorio — informe automático de calidad de cada vídeo generado con IA (conecta lib/lab/calidad).
// Qué hace: tras crear-video y las plantillas de vídeo (editar-video-ia, GENJUTSU), mide la salida con ffmpeg real
// (negro, congelado, parpadeo, saltos, cortes de escena, errores de decodificación, fotogramas declarados vs decodificados)
// y escribe «informe-calidad.json» junto al vídeo. Los detectores que necesitan modelos (caras, extremidades, identidad,
// sincronía labial, personajes extra/ausentes) salen como «no-evaluado (requiere modelo)»: nunca se fingen.
// El informe NO bloquea ni regenera: si no aprueba, el trabajo se completa igual con el aviso, y la decisión de reintentar
// solo los tramos afectados (calidad/reintentos.ts: decidirReintento) queda para cuando haya GPU (pendiente en CONEXIONES.md).
// Si la medición falla, el informe lo dice (medidasNoDisponibles) y el vídeo se entrega igual: medir no rompe un trabajo.
// Umbrales: UMBRALES_INICIALES (sin calibrar con vídeos reales de Wan/LTX).
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { evaluarVideo, type InformeCalidad } from "../../calidad/evaluar.ts";
import { nodeExec, probeVideo, type Exec } from "../../video/ffmpeg.ts";
import type { ArchivoSalida } from "../nucleo/trabajos.ts";

export const ARCHIVO_INFORME = "informe-calidad.json";

/**
 * Evalúa `dir/nombre`. `cortesEsperados` = instantes (s) de uniones planificadas (un cambio de escena ahí es legítimo).
 * Devuelve la salida del informe y el informe (o null si ni siquiera se pudo leer el vídeo).
 */
export async function informeCalidadVideo(dir: string, nombre: string, opciones: { cortesEsperados?: number[]; exec?: Exec } = {}): Promise<{ salida: ArchivoSalida; informe: InformeCalidad | null }> {
  const exec = opciones.exec ?? nodeExec;
  // Solo un nombre simple dentro de la carpeta del trabajo (nunca «..», barras ni algo que ffmpeg lea como opción).
  if (!/^[\w][\w.-]{0,99}$/.test(nombre) || nombre.includes("..")) throw new Error("Nombre de archivo de vídeo no válido para el informe de calidad.");
  const ruta = join(dir, nombre);
  let informe: InformeCalidad | null = null;
  let error: string | null = null;
  try {
    const info = await probeVideo(exec, ruta);
    informe = await evaluarVideo(exec, nombre, ruta, { fps: info.fps, fotogramas: info.frames, cortesEsperados: opciones.cortesEsperados ?? [] });
  } catch (e) {
    // El informe lo descarga el usuario: sin rutas internas del servidor (ffprobe las repite en stderr) y con tamaño acotado.
    const detalle = String((e as Error)?.message ?? e).split(ruta).join(nombre).split(dir).join("…").slice(0, 500);
    error = `No se pudo medir la calidad: ${detalle}`;
  }
  const contenido = JSON.stringify({ archivo: nombre, generadoEn: new Date().toISOString(), informe, error,
    nota: "Medición automática con ffmpeg (umbrales iniciales sin calibrar). Caras, extremidades, identidad y labios requieren modelos y no se evaluaron." }, null, 1);
  await writeFile(join(dir, ARCHIVO_INFORME), contenido);
  return { salida: { nombre: ARCHIVO_INFORME, mime: "application/json", bytes: Buffer.byteLength(contenido) }, informe };
}
