/*
 * Flujos de nodos — plantillas listas de la categoría «Secuencia».
 * Qué hace: construye, con las mismas reglas del grafo (tipos de puerto, ciclos, parámetros), dos flujos que el usuario puede copiar a «Mis
 *   flujos», editar en el editor visual, guardar, duplicar, exportar (JSON versionado) e importar:
 *   · «Secuencia cinematográfica completa»: prompt → crear → planificar → generar (Normal) → evaluar → mejorar a Ultra las aprobadas →
 *     montaje con música → exportar.
 *   · «Continuar secuencia»: abre una secuencia propia → crea su continuación (guía y escenas aprobadas heredadas) → planifica → genera →
 *     evalúa → regenera las rechazadas → montaje → exportar.
 * Cada plantilla lleva un número de `version`: sube cuando cambia su estructura. Una copia guarda de qué plantilla y versión nació
 * (`origen` en la fila del flujo; ver paginas/motion-automatizacion.ts). Las plantillas nacen INCOMPLETAS a propósito (el prompt, la secuencia a
 * continuar): el editor marca lo que falta y no se ejecuta nada hasta que el usuario lo rellena. Lógica pura, sin E/S.
 */
import { agregarConexion, agregarNodo, crearFlujo, ErrorFlujo, type Flujo } from "./grafo.ts";
import type { Parametros } from "./tipos.ts";

export interface PlantillaSecuencia {
  id: string; nombre: string; descripcion: string;
  /** Sube cuando cambia la estructura de la plantilla. */
  version: number;
  construir(o: { id: string; creadoEn: string; nombre?: string; plantilla?: boolean }): Flujo;
}

type N = [id: string, tipo: string, col: number, fila: number, parametros?: Parametros];
type C = [desde: string, ps: string, hasta: string, pe: string];
function armar(o: { id: string; nombre: string; creadoEn: string; plantilla: boolean }, nodos: N[], conexiones: C[]): Flujo {
  let f = crearFlujo({ id: o.id, nombre: o.nombre, plantilla: o.plantilla, creadoEn: o.creadoEn });
  for (const [id, tipo, col, fila, parametros] of nodos) f = agregarNodo(f, { id, tipo, x: 40 + col * 300, y: 40 + fila * 300, parametros });
  for (const [desde, puertoSalida, hasta, puertoEntrada] of conexiones) f = agregarConexion(f, { desde, puertoSalida, hasta, puertoEntrada });
  return f;
}

export const PLANTILLAS_SECUENCIA: readonly PlantillaSecuencia[] = [
  {
    id: "secuencia-completa", nombre: "Secuencia cinematográfica completa", version: 1,
    descripcion: "Del prompt al vídeo: planifica, genera en Normal, evalúa con medidas reales, mejora a Ultra las aprobadas, monta con música y exporta.",
    construir: (o) => armar({ id: o.id, nombre: o.nombre ?? "Secuencia cinematográfica completa", creadoEn: o.creadoEn, plantilla: o.plantilla ?? true }, [
      ["idea", "idea", 0, 0], ["crear", "sq-crear", 1, 0, { aspecto: "16:9", estilo: "Auto" }], ["planificar", "sq-planificar", 2, 0, { cantidad: 7 }],
      ["generar", "sq-generar", 3, 0, { calidad: "Normal" }], ["evaluar", "sq-evaluar", 0, 1, { aprobar: true }], ["mejorar", "sq-mejorar", 1, 1, { calidad: "Ultra", soloAprobadas: true }],
      ["musica", "musica", 2, 1], ["montaje", "sq-montaje", 3, 1, { transicion: "fundido", movimiento: "zoom" }], ["exportar", "sq-exportar", 4, 1],
    ], [
      ["idea", "texto", "crear", "prompt"], ["crear", "secuencia", "planificar", "secuencia"], ["planificar", "secuencia", "generar", "secuencia"], ["generar", "secuencia", "evaluar", "secuencia"],
      ["evaluar", "secuencia", "mejorar", "secuencia"], ["mejorar", "secuencia", "montaje", "secuencia"], ["musica", "audio", "montaje", "audio"],
      ["montaje", "secuencia", "exportar", "secuencia"], ["montaje", "video", "exportar", "video"],
    ]),
  },
  {
    id: "continuar-secuencia", nombre: "Continuar secuencia", version: 1,
    descripcion: "Continúa una secuencia tuya: hereda su guía y sus escenas aprobadas como referencias, planifica la siguiente parte, genera, evalúa, regenera las rechazadas, monta y exporta.",
    construir: (o) => armar({ id: o.id, nombre: o.nombre ?? "Continuar secuencia", creadoEn: o.creadoEn, plantilla: o.plantilla ?? true }, [
      ["abrir", "sq-abrir", 0, 0], ["continuar", "sq-continuar", 1, 0, { aprobadas: 4 }], ["idea", "idea", 1, 1], ["planificar", "sq-planificar", 2, 0, { cantidad: 7 }], ["generar", "sq-generar", 3, 0, { calidad: "Normal" }],
      ["evaluar", "sq-evaluar", 0, 2, { aprobar: true }], ["regenerar", "sq-regenerar", 1, 2, { calidad: "Normal" }], ["montaje", "sq-montaje", 2, 2, { transicion: "fundido", movimiento: "zoom" }], ["exportar", "sq-exportar", 3, 2],
    ], [
      ["abrir", "secuencia", "continuar", "secuencia"], ["continuar", "secuencia", "planificar", "secuencia"], ["idea", "texto", "planificar", "prompt"], ["planificar", "secuencia", "generar", "secuencia"],
      ["generar", "secuencia", "evaluar", "secuencia"], ["evaluar", "secuencia", "regenerar", "secuencia"], ["evaluar", "evaluacion", "regenerar", "evaluacion"], ["regenerar", "secuencia", "montaje", "secuencia"],
      ["montaje", "secuencia", "exportar", "secuencia"], ["montaje", "video", "exportar", "video"],
    ]),
  },
];

export const plantillaSecuencia = (id: string): PlantillaSecuencia | undefined => PLANTILLAS_SECUENCIA.find((p) => p.id === id);
/** Origen anotado en una copia: «plantilla@versión». */
export const origenDePlantilla = (p: Pick<PlantillaSecuencia, "id" | "version">): string => `${p.id}@${p.version}`;

/** Flujo nuevo (no plantilla) a partir de una plantilla de secuencia. Lanza ErrorFlujo si no existe. */
export function instanciarPlantilla(plantillaId: string, o: { id: string; creadoEn: string; nombre?: string }): Flujo {
  const p = plantillaSecuencia(plantillaId);
  if (!p) throw new ErrorFlujo("Esa plantilla de secuencia no existe.");
  return p.construir({ ...o, plantilla: false });
}
