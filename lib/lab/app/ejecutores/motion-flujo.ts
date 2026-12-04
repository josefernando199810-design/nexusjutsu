// Aplicación de laboratorio — ejecutor REAL «motion-flujo» (cola): ejecuta los nodos «listo» de un flujo guardado de Automatización.
// Qué hace: lee el flujo guardado (tabla `flujos-motion`, SOLO si es del dueño del trabajo; lo ajeno = «no encontrado»), lo vuelve a
// validar (`cargarFlujo`) y planificar (`planificar`/`ordenTopologico`), lo traduce (lib/lab/motion/flujos/ejecucion.ts) y delega el
// render en el ejecutor de Motion Graphics de la herramienta del flujo (ejecutores/motion.ts → construirHistoria/Publicidad/Creativa
// + renderizarProyecto con ffmpeg real). Si hay nodo «Metadatos» listo escribe `metadatos.json` (texto local). Siempre escribe
// `informe-flujo.json` con el estado de CADA nodo: ejecutado, contexto, omitido o bloqueado con su motivo (IA/voz/3D sin motor).
// Nunca simula un nodo bloqueado y no existe ningún nodo ni salida de publicación (PUBLICA_EN_REDES = false).
// Parámetros del trabajo: { flujoId }. El dueño lo comprueba tanto la pantalla (filaPropia) como este ejecutor (defensa doble).
// Clasificación de recursos: LIGERO. Motivo: el render es ffmpeg en CPU (sin GPU ni modelos), igual que motion-historias/-publicidad/
// -creativa, que no figuran en NECESIDADES_POR_TIPO (nucleo/recursos.ts) y por tanto son «ligero»; este tipo hereda lo mismo.
// Si algún día un nodo usara GPU (imágenes IA, vídeo IA), ese nodo seguiría bloqueado y habría que declarar el tipo como «pesado».
// `disponible()` pide lo mismo que el render (ffmpeg + fuente), aunque un flujo solo de metadatos no lo necesitaría.
// Sin verificar: Windows; flujos con varias «Animación 2D» (solo se renderiza la primera); voz sintética (no existe).
import { writeFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type { Ejecutor, ArchivoSalida, TrabajoFila } from "../nucleo/trabajos.ts";
import { crearAlmacenArchivo } from "../nucleo/almacen.ts";
import type { ContextoEjecutores } from "./index.ts";
import { ejecutoresMotion, normalizarParametros, TIPO_TRABAJO, type DepsMotion } from "./motion.ts";
import { cargarFlujo, generarMetadatos, planificar, traducirFlujo, type TraduccionFlujo } from "../../motion/flujos/index.ts";

export const TIPO_FLUJO = "motion-flujo";
export const TABLA_FLUJOS = "flujos-motion";
/** `version`: contador de guardados del editor visual (ausente = 0); sirve para no pisar ediciones concurrentes. */
export type FilaFlujoGuardado = { id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string; version?: number };
export type ParametrosFlujo = { flujoId: string };
const ID_FLUJO_FILA = /^[\w-]{1,80}$/;

export const tablaFlujos = (datos: string) => crearAlmacenArchivo<FilaFlujoGuardado>(join(datos, "tablas"), TABLA_FLUJOS);

export function normalizarParametrosFlujo(crudo: unknown): ParametrosFlujo {
  const id = (crudo as { flujoId?: unknown } | null | undefined)?.flujoId;
  if (typeof id !== "string" || !ID_FLUJO_FILA.test(id)) throw new Error("Indica el flujo que quieres ejecutar.");
  return { flujoId: id };
}

const MIME_JSON = "application/json";
async function escribirJson(dir: string, nombre: string, valor: unknown): Promise<ArchivoSalida> {
  const ruta = join(dir, nombre);
  await writeFile(ruta, JSON.stringify(valor, null, 2), "utf8");
  return { nombre, mime: MIME_JSON, bytes: (await stat(ruta)).size };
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
        const { flujoId } = normalizarParametrosFlujo(t.parametros);
        const fila = await tablaFlujos(c.datos).get(flujoId);
        if (!fila || fila.ownerId !== t.ownerId) throw new Error("Flujo no encontrado (puede que lo hayas borrado).");
        const flujo = cargarFlujo(fila.json);
        const plan = planificar(flujo);
        if (plan.listos === 0) throw new Error(`Ningún nodo del flujo está listo: ${plan.nodos.map((n) => `${n.etiqueta} (${n.motivos[0] ?? "bloqueado"})`).join("; ")}`);
        const tr: TraduccionFlujo = traducirFlujo(flujo, plan);
        if (!tr.render && !tr.metadatos) throw new Error(`Este flujo no produce ningún resultado ejecutable hoy. ${tr.motivoSinRender ?? ""}`.trim());
        if (tr.render && tr.problemas.length) throw new Error(`No se puede renderizar el flujo: ${tr.problemas.join(" ")}`);
        ctx.progreso(0.02, "Preparando el flujo");
        const salidas: ArchivoSalida[] = [];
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
        }));
        ctx.progreso(1, "Terminado");
        return salidas;
      },
    },
  };
}
