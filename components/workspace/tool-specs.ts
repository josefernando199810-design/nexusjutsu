// Qué pide cada herramienta en el espacio de trabajo: archivos de referencia, instrucciones y controles.

import type { ToolId } from "../../lib/contracts.ts";

export type SlotSpec = {
  id: string; // nombre del campo al enviar (inputs.<id>)
  label: string;
  hint: string;
  accept: "image" | "video";
  required: boolean;
  max: number; // número máximo de archivos
  character?: boolean; // admite un personaje guardado en lugar de fotos
};
export type ToolSpec = {
  output: "image" | "video";
  slots: SlotSpec[];
  prompt: "required" | "optional" | "none";
  promptLabel: string;
  promptPlaceholder: string;
  ideas: string[];
  duration: boolean;
  format: boolean; // permite elegir proporción (las ediciones conservan la original por defecto)
};

const photo = (id: string, label: string, hint: string, required = true, max = 1, character = false): SlotSpec =>
  ({ id, label, hint, accept: "image", required, max, character });
const clip = (id: string, label: string, hint: string, required = true): SlotSpec =>
  ({ id, label, hint, accept: "video", required, max: 1 });

const SCENE_IDEAS = [
  "Retrato cinematográfico al atardecer, luz dorada y fondo desenfocado",
  "Calle de una ciudad futurista bajo la lluvia, neones reflejados en el suelo",
  "Bosque nevado al amanecer con niebla entre los árboles",
];

export const TOOL_SPECS: Record<ToolId, ToolSpec> = {
  "text-to-image": { output: "image", slots: [], prompt: "required", promptLabel: "Describe la imagen", promptPlaceholder: "Ejemplo: una mujer con abrigo rojo en una estación de tren antigua, luz de invierno", ideas: SCENE_IDEAS, duration: false, format: true },
  "image-to-image": { output: "image", slots: [photo("image", "Imagen de partida", "La foto que quieres transformar")], prompt: "required", promptLabel: "¿Cómo quieres transformarla?", promptPlaceholder: "Ejemplo: conviértela en una ilustración de acuarela", ideas: ["Estilo de película de los años 70", "Ilustración de acuarela suave", "Escena nocturna con luces de neón"], duration: false, format: true },
  "image-edit": { output: "image", slots: [photo("image", "Imagen", "La foto que quieres editar")], prompt: "required", promptLabel: "¿Qué quieres cambiar?", promptPlaceholder: "Ejemplo: cambia el cielo por un atardecer", ideas: ["Cambia el cielo por un atardecer", "Añade lluvia y reflejos en el suelo", "Haz que sea de noche"], duration: false, format: false },
  "image-person-swap": { output: "image", slots: [photo("image", "Foto de la escena", "La foto donde aparece la persona"), photo("person", "Persona nueva", "Una foto clara de la cara o elige un personaje", true, 4, true)], prompt: "optional", promptLabel: "Indicaciones (opcional)", promptPlaceholder: "Ejemplo: sustituye a la persona de la izquierda", ideas: [], duration: false, format: false },
  "image-outfit": { output: "image", slots: [photo("image", "Foto de la persona", "Mejor de cuerpo entero"), photo("outfit", "Ropa de referencia", "Foto de la prenda o del conjunto", true, 3)], prompt: "optional", promptLabel: "Indicaciones (opcional)", promptPlaceholder: "Ejemplo: solo la chaqueta", ideas: [], duration: false, format: false },
  "image-background": { output: "image", slots: [photo("image", "Imagen", "La persona u objeto se conserva")], prompt: "required", promptLabel: "Describe el nuevo fondo", promptPlaceholder: "Ejemplo: playa al atardecer con palmeras", ideas: ["Estudio fotográfico con fondo gris", "Playa al atardecer", "Ciudad de noche con luces desenfocadas"], duration: false, format: false },
  "image-object-remove": { output: "image", slots: [photo("image", "Imagen", "La foto que quieres limpiar")], prompt: "required", promptLabel: "¿Qué quieres quitar?", promptPlaceholder: "Ejemplo: el cartel del fondo y la papelera", ideas: [], duration: false, format: false },
  "image-upscale": { output: "image", slots: [photo("image", "Imagen", "Se ampliará conservando los detalles")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "image-face-restore": { output: "image", slots: [photo("image", "Imagen", "Foto con caras borrosas o dañadas")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "text-to-video": { output: "video", slots: [], prompt: "required", promptLabel: "Describe el vídeo", promptPlaceholder: "Ejemplo: travelling lento por una calle con neones bajo la lluvia, de noche", ideas: ["Travelling lento por una calle con neones bajo la lluvia", "Olas rompiendo contra un acantilado al amanecer", "Primer plano de una bailarina girando con luz de escenario"], duration: true, format: true },
  "image-to-video": { output: "video", slots: [photo("image", "Imagen inicial", "El primer fotograma del vídeo")], prompt: "required", promptLabel: "¿Qué debe ocurrir?", promptPlaceholder: "Ejemplo: la cámara se acerca despacio mientras ella sonríe", ideas: ["La cámara se acerca despacio", "El viento mueve el pelo y la ropa", "Las luces de la ciudad se encienden"], duration: true, format: false },
  "video-to-video": { output: "video", slots: [clip("video", "Vídeo", "El vídeo que quieres transformar")], prompt: "required", promptLabel: "¿Cómo quieres transformarlo?", promptPlaceholder: "Ejemplo: estilo de animación japonesa", ideas: ["Estilo de animación", "Película antigua en blanco y negro", "Ambiente nocturno con neones"], duration: false, format: false },
  "motion-transfer": { output: "video", slots: [clip("video", "Vídeo con el movimiento", "La persona cuyos movimientos se copiarán"), photo("person", "Persona que se moverá", "Foto clara de cuerpo entero o un personaje", true, 4, true)], prompt: "optional", promptLabel: "Indicaciones (opcional)", promptPlaceholder: "Ejemplo: mantener el fondo del vídeo", ideas: [], duration: false, format: false },
  "character-swap": { output: "video", slots: [clip("video", "Vídeo", "El vídeo donde aparece la persona"), photo("person", "Personaje nuevo", "Fotos claras de la cara o un personaje guardado", true, 4, true)], prompt: "optional", promptLabel: "Indicaciones (opcional)", promptPlaceholder: "Ejemplo: la persona de la chaqueta azul", ideas: [], duration: false, format: false },
  "multi-character-swap": { output: "video", slots: [clip("video", "Vídeo", "Hasta cuatro personas en escena"), photo("people", "Personajes nuevos", "Una foto por persona, en orden de izquierda a derecha", true, 4, true)], prompt: "optional", promptLabel: "Indicaciones (opcional)", promptPlaceholder: "Ejemplo: de izquierda a derecha", ideas: [], duration: false, format: false },
  "video-object": { output: "video", slots: [clip("video", "Vídeo", "El vídeo con el objeto que quieres cambiar"), photo("object", "Objeto nuevo", "Foto del objeto que aparecerá", false)], prompt: "required", promptLabel: "¿Qué objeto cambias?", promptPlaceholder: "Ejemplo: cambia la taza por una lata de refresco", ideas: [], duration: false, format: false },
  "video-background": { output: "video", slots: [clip("video", "Vídeo", "Las personas se conservan")], prompt: "required", promptLabel: "Describe el nuevo escenario", promptPlaceholder: "Ejemplo: cima de una montaña sobre las nubes", ideas: ["Cima de una montaña sobre las nubes", "Plató de televisión", "Calle de Tokio de noche"], duration: false, format: false },
  "video-extend": { output: "video", slots: [clip("video", "Vídeo", "Se continuará a partir del último fotograma")], prompt: "optional", promptLabel: "¿Qué ocurre después? (opcional)", promptPlaceholder: "Ejemplo: la cámara se aleja y se ve toda la ciudad", ideas: [], duration: true, format: false },
  "video-upscale": { output: "video", slots: [clip("video", "Vídeo", "Se ampliará conservando los detalles")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "video-face-fix": { output: "video", slots: [clip("video", "Vídeo", "Vídeo con caras borrosas o deformadas")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "video-interpolate": { output: "video", slots: [clip("video", "Vídeo", "Se añadirán fotogramas intermedios")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "video-audio": { output: "video", slots: [clip("video", "Vídeo", "El vídeo al que se añadirá sonido")], prompt: "required", promptLabel: "Describe el sonido", promptPlaceholder: "Ejemplo: lluvia suave y tráfico lejano", ideas: ["Lluvia suave y tráfico lejano", "Olas y gaviotas", "Música ambiental tranquila"], duration: false, format: false },
  // La canción (audio) se añade al conectar la herramienta con el motor; hasta entonces la herramienta no está disponible.
  "music-to-dance": { output: "video", slots: [photo("character", "Personaje", "Foto de cuerpo entero de quien bailará", true, 1, true)], prompt: "optional", promptLabel: "Describe el baile (opcional)", promptPlaceholder: "Ejemplo: baile urbano enérgico en un estudio", ideas: ["Baile urbano enérgico", "Vals elegante", "Coreografía de pop"], duration: true, format: true },
};

export const QUALITY_OPTIONS = [
  { value: "draft", label: "Borrador", hint: "Rápido, para probar ideas" },
  { value: "standard", label: "Estándar", hint: "Buen equilibrio" },
  { value: "high", label: "Alta", hint: "Más detalle, tarda más" },
] as const;
export const DURATION_OPTIONS = [
  { value: "3", label: "3 s" }, { value: "5", label: "5 s" }, { value: "8", label: "8 s" }, { value: "10", label: "10 s" },
] as const;
export const FORMAT_OPTIONS = [
  { value: "16:9", label: "16:9" }, { value: "9:16", label: "9:16" }, { value: "1:1", label: "1:1" }, { value: "4:5", label: "4:5" },
] as const;
