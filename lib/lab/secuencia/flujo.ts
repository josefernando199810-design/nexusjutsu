// Secuencia cinematográfica — plantilla de FLUJO de la secuencia (etapas, no nodos del editor de Motion). Módulo PURO.
// Decisión (2026-12-04): NO se añaden tipos a `lib/lab/motion/flujos/tipos.ts`: ese catálogo es del editor visual de Motion Graphics
//   (20+ tipos con puertos de guion/escenas/clips, 23 esperados por sus pruebas) y mezclar etapas de imagen secuencial rompería su
//   semántica de puertos. Aquí queda el flujo declarado como datos: lo pinta la pantalla («Flujo de la secuencia») con el estado real
//   de cada etapa y lo puede importar el editor visual cuando se unifiquen los catálogos (docs/lab/secuencia/ARQUITECTURA_SECUENCIA.md).
// Cada etapa dice qué parte es automática (código real) y qué parte es manual (revisión del usuario). Nada se declara hecho sin evidencia.
import { resumen } from "./escenas.ts";
import type { Secuencia } from "./tipos.ts";

export type EtapaFlujo = {
  id: string; etiqueta: string; descripcion: string;
  /** Qué hace la máquina (`tipoTrabajo`) o «manual» si la decide la persona. */
  modo: "automatica" | "manual" | "parcial"; tipoTrabajo: string | null; accion: string;
};
export const FLUJO_SECUENCIA: readonly EtapaFlujo[] = [
  { id: "planificacion", etiqueta: "Planificación", descripcion: "Del prompt general a N escenas (asistente local si existe; si no, reglas).", modo: "automatica", tipoTrabajo: null, accion: "Planificar escenas" },
  { id: "prompts", etiqueta: "Prompts por escena", descripcion: "Un prompt editable por escena; la guía se añade al generar.", modo: "parcial", tipoTrabajo: null, accion: "Editar prompt" },
  { id: "referencias", etiqueta: "Referencias", descripcion: "Personajes de Mis personajes, referencias de estilo/ambiente y escenas aprobadas.", modo: "parcial", tipoTrabajo: null, accion: "Guía visual" },
  { id: "paleta", etiqueta: "Paleta y estilo", descripcion: "Paleta, iluminación y dirección fijas para todas las escenas.", modo: "parcial", tipoTrabajo: null, accion: "Guía visual" },
  { id: "generacion", etiqueta: "Generación secuencial", descripcion: "Una escena a la vez; cada imagen se guarda al terminar y se puede reanudar.", modo: "automatica", tipoTrabajo: "secuencia-imagenes", accion: "Generar" },
  { id: "evaluacion", etiqueta: "Evaluación", descripcion: "Revisión visual de cada escena y aprobación. No hay evaluador automático de imagen: no se finge.", modo: "manual", tipoTrabajo: null, accion: "Aprobar" },
  { id: "regeneracion", etiqueta: "Regeneración", descripcion: "Rehacer solo las escenas elegidas; las aprobadas no se tocan.", modo: "automatica", tipoTrabajo: "secuencia-imagenes", accion: "Regenerar" },
  { id: "mejora", etiqueta: "Mejora a Medio/Ultra", descripcion: "Escalado y refinado con denoise bajo; conserva la composición y la versión original.", modo: "automatica", tipoTrabajo: "secuencia-mejora", accion: "Mejorar" },
  { id: "organizacion", etiqueta: "Organización", descripcion: "Mover, duplicar, insertar, reemplazar y eliminar escenas.", modo: "manual", tipoTrabajo: null, accion: "Editor de escenas" },
  { id: "montaje", etiqueta: "Montaje de vídeo", descripcion: "Unir las imágenes en un vídeo con transiciones, movimiento, audio y subtítulos.", modo: "automatica", tipoTrabajo: "secuencia-video", accion: "Crear video secuencial" },
  { id: "exportacion", etiqueta: "Exportación", descripcion: "Imágenes en Mis generaciones, vídeo en la cola; todo queda en este equipo.", modo: "automatica", tipoTrabajo: null, accion: "Descargar" },
];

export type EstadoEtapa = "hecha" | "en-curso" | "pendiente" | "manual";
/** Estado real de cada etapa a partir de la secuencia y de si hay trabajos vivos (sin inventar: se deduce de los datos). */
export function estadoFlujo(s: Secuencia, trabajosVivos: { imagenes: boolean; mejora: boolean; video: boolean }, hayVideo: boolean): Record<string, EstadoEtapa> {
  const r = resumen(s);
  const conPrompts = s.escenas.length > 0;
  return {
    planificacion: conPrompts ? "hecha" : "pendiente",
    prompts: conPrompts ? "hecha" : "pendiente",
    referencias: s.guia.referencias.length || s.guia.personajes.length || s.escenas.some((e) => e.referencias.length) ? "hecha" : "pendiente",
    paleta: s.guia.paleta.length || s.guia.estilo || s.guia.iluminacion ? "hecha" : "pendiente",
    generacion: trabajosVivos.imagenes ? "en-curso" : r.total && r.conImagen === r.total ? "hecha" : "pendiente",
    evaluacion: r.total && r.aprobada === r.total ? "hecha" : "manual",
    regeneracion: trabajosVivos.imagenes ? "en-curso" : "manual",
    mejora: trabajosVivos.mejora ? "en-curso" : s.escenas.some((e) => e.versiones.some((v) => v.origen === "mejorada")) ? "hecha" : "pendiente",
    organizacion: "manual",
    montaje: trabajosVivos.video ? "en-curso" : hayVideo ? "hecha" : "pendiente",
    exportacion: hayVideo || r.conImagen ? "hecha" : "pendiente",
  };
}
