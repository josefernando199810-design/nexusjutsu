/*
 * Fase 13 (herramientas): punto de entrada de las tres herramientas de motion graphics y registro por
 * capacidad del menú (lib/lab/interfaz/menu.ts): historias-animadas, publicidad-animada, animacion-creativa.
 *
 * Integración: el worker/API de Nexusjutsu debe validar la entrada con el `validar` de la herramienta, construir
 * con `construir*` y llamar a `renderizarProyecto` (./capas.ts) con `nodeExec` y `findFont` (../render.ts).
 * Falta verificar: conexión con la cola real, la interfaz y el TTS.
 */
export * from "./paletas.ts";
export * from "./texto.ts";
export * from "./capas.ts";
export * from "./historias.ts";
export * from "./doodle.ts";
export * from "./publicidad.ts";
export * from "./creativa.ts";

export interface HerramientaMotion { capacidad: string; etiqueta: string; area: "historias" | "publicidad" | "animacion"; plantillas: string[] }
export const HERRAMIENTAS_MOTION: HerramientaMotion[] = [
  { capacidad: "historias-animadas", etiqueta: "Historias animadas", area: "historias", plantillas: ["cuento", "noche", "aventura"] },
  { capacidad: "publicidad-animada", etiqueta: "Publicidad animada", area: "publicidad", plantillas: ["impacto", "elegante", "fresca"] },
  { capacidad: "animacion-creativa", etiqueta: "Animación creativa", area: "animacion", plantillas: ["pulso", "neon-loop", "minimal"] },
];
