// Aplicación de laboratorio — ejecutor REAL «motion-flujo» (cola): ejecuta los nodos «listo» de un flujo guardado de Automatización.
// Qué hace: lee el flujo guardado (tabla `flujos-motion`, SOLO si es del dueño del trabajo; lo ajeno = «no encontrado»), lo vuelve a
// validar (`cargarFlujo`) y planificar (`planificar`/`ordenTopologico`), lo traduce (lib/lab/motion/flujos/ejecucion.ts) y delega el
// render en el ejecutor de Motion Graphics de la herramienta del flujo (ejecutores/motion.ts → construirHistoria/Publicidad/Creativa
// + renderizarProyecto con ffmpeg real). Si hay nodo «Metadatos» listo escribe `metadatos.json` (texto local). Siempre escribe
// `informe-flujo.json` con el estado de CADA nodo: ejecutado, contexto, omitido o bloqueado con su motivo (IA/voz/3D sin motor).
// Nunca simula un nodo bloqueado y no existe ningún nodo ni salida de publicación (PUBLICA_EN_REDES = false).
// Parámetros del trabajo: { flujoId, entrada? } (`entrada` solo la pone el vigilante de carpetas; se valida, se resuelve a un archivo REAL del dueño con sha256 comprobado y la consumen los nodos «Archivo de entrada: vídeo/imagen/audio», que ffmpeg recorta/reencuadra). El dueño lo comprueba tanto la pantalla (filaPropia) como este ejecutor (defensa doble).
// Clasificación de recursos: LIGERO. Motivo: el render es ffmpeg en CPU (sin GPU ni modelos), igual que motion-historias/-publicidad/
// -creativa, que no figuran en NECESIDADES_POR_TIPO (nucleo/recursos.ts) y por tanto son «ligero»; este tipo hereda lo mismo.
// Si algún día un nodo usara GPU (imágenes IA, vídeo IA), ese nodo seguiría bloqueado y habría que declarar el tipo como «pesado».
// `disponible()` pide lo mismo que el render (ffmpeg + fuente), aunque un flujo solo de metadatos no lo necesitaría.
// Sin verificar: Windows; flujos con varias «Animación 2D» (solo se renderiza la primera); voz sintética (no existe).
import { writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import type { Ejecutor, ArchivoSalida, TrabajoFila } from "../nucleo/trabajos.ts";
import { crearAlmacenArchivo } from "../nucleo/almacen.ts";
import type { ContextoEjecutores } from "./index.ts";
import { ejecutoresMotion, normalizarParametros, TIPO_TRABAJO, type DepsMotion } from "./motion.ts";
import { correrFfmpeg } from "./video.ts";
import { cargarFlujo, generarMetadatos, planificar, traducirFlujo, type TraduccionFlujo, type UsoEntrada } from "../../motion/flujos/index.ts";
import { normalizarEntradaCarpeta, resolverRutaEntrada, tipoMedioDe, type EntradaCarpeta } from "../../automatizacion/entradas.ts";
import { sha256Archivo } from "../../modelos/hash.ts";
import { localPath } from "../../video/ffmpeg.ts";

export const TIPO_FLUJO = "motion-flujo";
export const TABLA_FLUJOS = "flujos-motion";
/** `version`: contador de guardados del editor visual (ausente = 0); sirve para no pisar ediciones concurrentes. */
export type FilaFlujoGuardado = { id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string; version?: number };
/** Archivo que una carpeta vigilada entrega al flujo (lo rellena el vigilante, lib/lab/automatizacion/servicio.ts; nunca el usuario). */
export type EntradaFlujo = EntradaCarpeta;
export type ParametrosFlujo = { flujoId: string; entrada?: EntradaFlujo };
const ID_FLUJO_FILA = /^[\w-]{1,80}$/;

export const tablaFlujos = (datos: string) => crearAlmacenArchivo<FilaFlujoGuardado>(join(datos, "tablas"), TABLA_FLUJOS);

export function normalizarParametrosFlujo(crudo: unknown): ParametrosFlujo {
  const c = crudo as { flujoId?: unknown; entrada?: unknown } | null | undefined;
  const id = c?.flujoId;
  if (typeof id !== "string" || !ID_FLUJO_FILA.test(id)) throw new Error("Indica el flujo que quieres ejecutar.");
  return c?.entrada === undefined ? { flujoId: id } : { flujoId: id, entrada: normalizarEntradaCarpeta(c.entrada) };
}

const MIME_JSON = "application/json";
async function escribirJson(dir: string, nombre: string, valor: unknown): Promise<ArchivoSalida> {
  const ruta = join(dir, nombre);
  await writeFile(ruta, JSON.stringify(valor, null, 2), "utf8");
  return { nombre, mime: MIME_JSON, bytes: (await stat(ruta)).size };
}

const ASPECTO: Record<string, [number, number]> = { "9:16": [9, 16], "1:1": [1, 1], "16:9": [16, 9] };
const MIME_SALIDA: Record<UsoEntrada["tipo"], string> = { video: "video/mp4", imagen: "image/png", audio: "audio/mp4" };
/** Recorte centrado a la relación pedida (lados pares); «original» no toca la geometría. */
const filtroReencuadre = (formato: string): string[] => {
  const a = ASPECTO[formato];
  return a ? [`crop=w='min(iw,ih*${a[0]}/${a[1]})':h='min(ih,iw*${a[1]}/${a[0]})',scale=trunc(iw/2)*2:trunc(ih/2)*2`] : ["scale=trunc(iw/2)*2:trunc(ih/2)*2"];
};
function duracionMedio(ruta: string, senal?: AbortSignal): Promise<number> {
  return new Promise((ok, mal) => {
    execFile("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", localPath(ruta)], { signal: senal }, (e, o) => {
      const d = Number(String(o).trim());
      if (e || !Number.isFinite(d) || d <= 0) return mal(new Error("No se pudo leer la duración del archivo de entrada (¿está dañado?)."));
      ok(d);
    });
  });
}
/** Procesa el archivo REAL de entrada con ffmpeg según el nodo (recorte / reencuadre). Devuelve el archivo de salida y lo medido. */
export async function procesarEntrada(uso: UsoEntrada, ruta: string, dir: string, senal: AbortSignal): Promise<{ salida: ArchivoSalida; duracionEntradaSeg: number | null; duracionSalidaSeg: number | null }> {
  const destino = join(dir, uso.salida);
  const duracion = uso.tipo === "imagen" ? 0 : await duracionMedio(ruta, senal); // una imagen no tiene duración
  if (uso.tipo !== "imagen" && uso.inicio >= duracion) throw new Error(`El inicio del recorte (${uso.inicio} s) está fuera del archivo de entrada (${duracion.toFixed(2)} s).`);
  const recorte = uso.tipo === "imagen" ? [] : ["-ss", String(uso.inicio), ...(uso.fin > 0 ? ["-t", String(Math.min(uso.fin, duracion) - uso.inicio)] : [])];
  const entrada = ["-i", localPath(ruta)];
  if (uso.tipo === "video") await correrFfmpeg([...entrada, ...recorte, "-map", "0:v:0", "-map", "0:a:0?", "-vf", `${filtroReencuadre(uso.formato)[0]},format=yuv420p`, "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-c:a", "aac", "-b:a", "160k", localPath(destino)], senal);
  else if (uso.tipo === "imagen") await correrFfmpeg([...entrada, "-frames:v", "1", "-vf", filtroReencuadre(uso.formato)[0], localPath(destino)], senal);
  else await correrFfmpeg([...entrada, ...recorte, "-vn", "-c:a", "aac", "-b:a", "192k", localPath(destino)], senal);
  const bytes = (await stat(destino)).size;
  if (!bytes) throw new Error("ffmpeg no produjo ningún resultado a partir del archivo de entrada.");
  return { salida: { nombre: uso.salida, mime: MIME_SALIDA[uso.tipo], bytes }, duracionEntradaSeg: uso.tipo === "imagen" ? null : duracion, duracionSalidaSeg: uso.tipo === "imagen" ? null : await duracionMedio(destino, senal) };
}

export function ejecutoresMotionFlujo(c: ContextoEjecutores, deps: DepsMotion = {}): Record<string, Ejecutor> {
  const interno = ejecutoresMotion(c, deps);
  return {
    [TIPO_FLUJO]: {
      async disponible() {
        // Mismo requisito que el render (ffmpeg + fuente): se toma del ejecutor de la herramienta, sin duplicar la lógica.
        return (await interno[TIPO_TRABAJO.creativa].disponible()) ?? null;
      },
      validar: (parametros) => normalizarParametrosFlujo(parametros),
      async ejecutar(t: TrabajoFila, ctx): Promise<ArchivoSalida[]> {
        const { flujoId, entrada } = normalizarParametrosFlujo(t.parametros);
        const fila = await tablaFlujos(c.datos).get(flujoId);
        if (!fila || fila.ownerId !== t.ownerId) throw new Error("Flujo no encontrado (puede que lo hayas borrado).");
        const flujo = cargarFlujo(fila.json);
        const plan = planificar(flujo);
        if (plan.listos === 0) throw new Error(`Ningún nodo del flujo está listo: ${plan.nodos.map((n) => `${n.etiqueta} (${n.motivos[0] ?? "bloqueado"})`).join("; ")}`);
        const tipoEntrada = entrada ? tipoMedioDe(entrada) : null;
        const tr: TraduccionFlujo = traducirFlujo(flujo, plan, { entrada: entrada ? { tipo: tipoEntrada, subidaId: entrada.subidaId, nombre: entrada.nombre } : undefined });
        if (tr.entradasEsperadas.length && !entrada) throw new Error("Este flujo tiene un nodo «Archivo de entrada», pero el trabajo no trae ningún archivo: ejecútalo desde una regla de «Carpetas vigiladas» (o quita el nodo).");
        if (entrada && tr.entradasEsperadas.length && !tr.usosEntrada.length) throw new Error(`El flujo espera ${[...new Set(tr.entradasEsperadas)].join(" o ")} como archivo de entrada, pero la carpeta entregó «${entrada.nombre}» (${tipoEntrada ?? "tipo no multimedia"}).`);
        if (tr.problemasEntrada.length) throw new Error(`No se puede usar el archivo de entrada: ${tr.problemasEntrada.join(" ")}`);
        const avisoEntrada = entrada && !tr.usosEntrada.length ? "El flujo no tiene ningún nodo «Archivo de entrada» listo: el archivo de la carpeta vigilada solo queda registrado como contexto y no se procesa." : null;
        if (avisoEntrada) tr.avisos.push(avisoEntrada);
        if (!tr.render && !tr.metadatos && !tr.usosEntrada.length) throw new Error(`Este flujo no produce ningún resultado ejecutable hoy. ${tr.motivoSinRender ?? ""}`.trim());
        if (tr.render && tr.problemas.length) throw new Error(`No se puede renderizar el flujo: ${tr.problemas.join(" ")}`);
        ctx.progreso(0.02, "Preparando el flujo");
        const salidas: ArchivoSalida[] = [];
        const entradaUsada: Record<string, unknown>[] = [];
        if (entrada && tr.usosEntrada.length) {
          // Ruta verificada (dueño, área de entradas, sha256 registrado): el archivo es EXACTAMENTE el que detectó la carpeta.
          const ruta = await resolverRutaEntrada(c.datos, t.ownerId, entrada, c.rutaSubida);
          for (const [i, uso] of tr.usosEntrada.entries()) {
            ctx.progreso(0.05 + (0.35 * i) / tr.usosEntrada.length, `Procesando el archivo de entrada (${uso.tipo})`);
            const r = await procesarEntrada(uso, ruta, ctx.dir, ctx.senal);
            salidas.push(r.salida);
            entradaUsada.push({ nodo: uso.nodoId, tipo: uso.tipo, salida: r.salida.nombre, bytesSalida: r.salida.bytes, sha256Salida: await sha256Archivo(join(ctx.dir, r.salida.nombre)), duracionEntradaSeg: r.duracionEntradaSeg === null ? null : Number(r.duracionEntradaSeg.toFixed(3)), duracionSalidaSeg: r.duracionSalidaSeg === null ? null : Number(r.duracionSalidaSeg.toFixed(3)), sha256Entrada: entrada.sha256, bytesEntrada: entrada.bytes });
          }
        }
        if (tr.render) {
          const h = tr.render.herramienta;
          const p = normalizarParametros(h, tr.render.parametros); // misma validación que el render directo (mensajes en español)
          salidas.push(...(await interno[TIPO_TRABAJO[h]].ejecutar({ ...t, parametros: p }, ctx)));
        }
        if (tr.metadatos) {
          ctx.progreso(null, "Generando metadatos");
          salidas.push(await escribirJson(ctx.dir, "metadatos.json", { aviso: "Texto para copiar; no se publica nada.", ...generarMetadatos(tr.metadatos) }));
        }
        salidas.push(await escribirJson(ctx.dir, "informe-flujo.json", {
          flujoId: fila.id, nombre: flujo.nombre, herramienta: flujo.herramienta ?? null, nodos: tr.pasos, avisos: tr.avisos,
          sinRender: tr.render ? null : tr.motivoSinRender, publica: false,
          // Archivo que entregó una carpeta vigilada (solo metadatos, nunca rutas) y qué nodos lo procesaron (con sha256 de entrada y de salida).
          ...(entrada ? { entrada, entradaUsada, ...(avisoEntrada ? { avisoEntrada } : {}) } : {}),
        }));
        ctx.progreso(1, "Terminado");
        return salidas;
      },
    },
  };
}
