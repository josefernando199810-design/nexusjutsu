// Qué pide cada herramienta en el espacio de trabajo: archivos de referencia, instrucciones y controles.

import type { ToolId } from "../../lib/contracts.ts";

export type SlotSpec = {
  id: string; // nombre del campo al enviar (inputs.<id>)
  label: string;
  hint: string;
  accept: "image" | "video" | "audio";
  required: boolean;
  max: number; // número máximo de archivos
  character?: boolean; // admite un personaje guardado en lugar de fotos
};
/** Opción propia de la herramienta: solo las que el grafo controla de verdad (lib/tools/bindings.ts). */
export type OptionSpec =
  | { type: "choice"; key: "upscaleFactor" | "multiplier" | "danceStyle" | "amplitude"; label: string; hint?: string; choices: { value: string; label: string }[]; initial: string }
  | { type: "toggle"; key: "keepAudio" | "slowMotion" | "replaceMode"; label: string; hint?: string; initial: boolean };

export type ToolSpec = {
  output: "image" | "video";
  slots: SlotSpec[];
  prompt: "required" | "optional" | "none";
  promptLabel: string;
  promptPlaceholder: string;
  ideas: string[];
  duration: boolean;
  format: boolean; // permite elegir proporción; si no, se conserva la del archivo de entrada
  options?: OptionSpec[];
  durations?: { value: string; label: string }[]; // si la herramienta usa otras duraciones que las comunes
  people?: "one" | "many"; // permite detectar personas en el vídeo y elegir a quién
  disclaimer?: string; // aviso honesto sobre lo que se puede esperar
};

const photo = (id: string, label: string, hint: string, required = true, max = 1, character = false): SlotSpec =>
  ({ id, label, hint, accept: "image", required, max, character });
const clip = (id: string, label: string, hint: string, required = true): SlotSpec =>
  ({ id, label, hint, accept: "video", required, max: 1 });
const song = (id: string, label: string, hint: string): SlotSpec => ({ id, label, hint, accept: "audio", required: true, max: 1 });

const KEEP_AUDIO: OptionSpec = { type: "toggle", key: "keepAudio", label: "Conservar el audio original", hint: "El vídeo resultante lleva el sonido del vídeo de entrada.", initial: true };
const SWAP_DISCLAIMER = "El resultado intenta conservar la identidad, la ropa y los movimientos; puede no ser perfecto.";
const VIDEO_DURATIONS = [{ value: "3", label: "3 s" }, { value: "5", label: "5 s" }, { value: "8", label: "8 s" }, { value: "10", label: "10 s" }];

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
  "image-background": { output: "image", slots: [photo("image", "Imagen", "La persona u objeto se conserva")], prompt: "optional", promptLabel: "Describe el nuevo fondo; déjalo vacío para quitarlo (PNG transparente con BiRefNet)", promptPlaceholder: "Ejemplo: playa al atardecer con palmeras", ideas: ["Estudio fotográfico con fondo gris", "Playa al atardecer", "Ciudad de noche con luces desenfocadas"], duration: false, format: false },
  "image-object-remove": { output: "image", slots: [photo("image", "Imagen", "La foto que quieres limpiar")], prompt: "required", promptLabel: "¿Qué quieres quitar?", promptPlaceholder: "Ejemplo: el cartel del fondo y la papelera", ideas: [], duration: false, format: false },
  "image-upscale": { output: "image", slots: [photo("image", "Imagen", "Se ampliará conservando los detalles")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false, options: [{ type: "choice", key: "upscaleFactor", label: "Ampliación", choices: [{ value: "2", label: "×2" }, { value: "4", label: "×4" }], initial: "4" }] },
  "image-face-restore": { output: "image", slots: [photo("image", "Imagen", "Foto con caras borrosas o dañadas")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "text-to-video": { output: "video", slots: [], prompt: "required", promptLabel: "Describe el vídeo", promptPlaceholder: "Ejemplo: travelling lento por una calle con neones bajo la lluvia, de noche", ideas: ["Travelling lento por una calle con neones bajo la lluvia", "Olas rompiendo contra un acantilado al amanecer", "Primer plano de una bailarina girando con luz de escenario"], duration: true, format: true },
  "image-to-video": { output: "video", slots: [photo("image", "Imagen inicial", "El primer fotograma del vídeo")], prompt: "required", promptLabel: "¿Qué debe ocurrir?", promptPlaceholder: "Ejemplo: la cámara se acerca despacio mientras ella sonríe", ideas: ["La cámara se acerca despacio", "El viento mueve el pelo y la ropa", "Las luces de la ciudad se encienden"], duration: true, format: false },
  "video-to-video": { output: "video", slots: [clip("video", "Vídeo", "El vídeo que quieres transformar")], prompt: "required", promptLabel: "¿Cómo quieres transformarlo?", promptPlaceholder: "Ejemplo: estilo de animación japonesa", ideas: ["Estilo de animación", "Película antigua en blanco y negro", "Ambiente nocturno con neones"], duration: false, format: false },
  "motion-transfer": { output: "video", slots: [clip("video", "Vídeo con el movimiento", "La persona cuyos movimientos se copiarán"), photo("person", "Persona que se moverá", "Foto clara de cuerpo entero o un personaje", true, 1, true)], prompt: "optional", promptLabel: "Describe el movimiento (opcional)", promptPlaceholder: "Ejemplo: una persona bailando con energía", ideas: [], duration: true, durations: VIDEO_DURATIONS, format: true, people: "one", disclaimer: SWAP_DISCLAIMER, options: [KEEP_AUDIO, { type: "toggle", key: "replaceMode", label: "Conservar el fondo del vídeo", hint: "Solo con SCAIL-2: activado, la persona de tu foto entra en la escena del vídeo; desactivado, se anima tu foto con su propio fondo.", initial: false }] },
  "character-swap": { output: "video", slots: [clip("video", "Vídeo", "El vídeo donde aparece la persona"), photo("person", "Personaje nuevo", "Una foto clara de cuerpo entero o un personaje guardado", true, 1, true)], prompt: "optional", promptLabel: "Describe el resultado (opcional)", promptPlaceholder: "Ejemplo: una mujer con chaqueta azul caminando por la calle", ideas: [], duration: true, durations: VIDEO_DURATIONS, format: true, people: "one", disclaimer: SWAP_DISCLAIMER, options: [KEEP_AUDIO, { type: "toggle", key: "replaceMode", label: "Conservar el fondo y la cámara del vídeo", hint: "Activado (sustitución): cambia solo a la persona. Desactivado (animación): tu foto se mueve como la persona del vídeo, con el fondo de tu foto.", initial: true }] },
  "multi-character-swap": { output: "video", slots: [clip("video", "Vídeo", "Varias personas en escena")], prompt: "optional", promptLabel: "Describe el resultado (opcional)", promptPlaceholder: "Ejemplo: dos amigos bailando en una terraza", ideas: [], duration: true, durations: VIDEO_DURATIONS, format: true, people: "many", disclaimer: SWAP_DISCLAIMER, options: [KEEP_AUDIO] },
  "video-object": { output: "video", slots: [clip("video", "Vídeo", "El vídeo con el objeto que quieres cambiar"), photo("object", "Objeto nuevo", "Foto del objeto que aparecerá", false)], prompt: "required", promptLabel: "¿Qué objeto cambias?", promptPlaceholder: "Ejemplo: cambia la taza por una lata de refresco", ideas: [], duration: false, format: false },
  "video-background": { output: "video", slots: [clip("video", "Vídeo", "Las personas se conservan")], prompt: "required", promptLabel: "Describe el nuevo escenario", promptPlaceholder: "Ejemplo: cima de una montaña sobre las nubes", ideas: ["Cima de una montaña sobre las nubes", "Plató de televisión", "Calle de Tokio de noche"], duration: false, format: false },
  "video-extend": { output: "video", slots: [clip("video", "Vídeo", "Se continuará a partir del último fotograma")], prompt: "optional", promptLabel: "¿Qué ocurre después? (opcional)", promptPlaceholder: "Ejemplo: la cámara se aleja y se ve toda la ciudad", ideas: [], duration: true, format: false },
  "video-upscale": { output: "video", slots: [clip("video", "Vídeo", "Se ampliará conservando los detalles")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false, options: [{ type: "choice", key: "upscaleFactor", label: "Ampliación", choices: [{ value: "2", label: "×2" }, { value: "4", label: "×4" }], initial: "2" }, KEEP_AUDIO] },
  "video-face-fix": { output: "video", slots: [clip("video", "Vídeo", "Vídeo con caras borrosas o deformadas")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false },
  "video-interpolate": { output: "video", slots: [clip("video", "Vídeo", "Se añadirán fotogramas intermedios")], prompt: "none", promptLabel: "", promptPlaceholder: "", ideas: [], duration: false, format: false, options: [{ type: "choice", key: "multiplier", label: "Fotogramas", hint: "Cuántos fotogramas hay por cada original", choices: [{ value: "2", label: "×2" }, { value: "3", label: "×3" }, { value: "4", label: "×4" }], initial: "2" }, { type: "toggle", key: "slowMotion", label: "Cámara lenta", hint: "Mantiene los fps: el vídeo dura más. Desactivado, sube los fps y el movimiento es más fluido.", initial: false }, KEEP_AUDIO] },
  "video-audio": { output: "video", slots: [clip("video", "Vídeo", "El vídeo al que se añadirá sonido")], prompt: "required", promptLabel: "Describe el sonido", promptPlaceholder: "Ejemplo: lluvia suave y tráfico lejano", ideas: ["Lluvia suave y tráfico lejano", "Olas y gaviotas", "Música ambiental tranquila"], duration: false, format: false },
  "music-to-dance": { output: "video", slots: [photo("character", "Personaje", "Foto de cuerpo entero de quien bailará", true, 1, true), song("audio", "Canción", "MP3, WAV o M4A; se usa desde el principio")], prompt: "optional", promptLabel: "Detalles del baile (opcional)", promptPlaceholder: "Ejemplo: en un estudio con luces de colores", ideas: [], duration: true, durations: ["5", "10", "15", "20", "25", "30"].map((v) => ({ value: v, label: `${v} s` })), format: true, options: [{ type: "choice", key: "danceStyle", label: "Estilo de baile", choices: ["Clásico chino", "K-Pop", "Urbano", "Latino", "Claqué"].map((label, i) => ({ value: String(i), label })), initial: "3" }, { type: "choice", key: "amplitude", label: "Amplitud del movimiento", choices: ["Baja", "Media", "Alta", "Máxima"].map((label, i) => ({ value: String(i), label })), initial: "1" }] },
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
