/*
 * Flujos de nodos de Motion Graphics — catálogo de tipos de nodo, puertos tipados y parámetros con validación.
 * Qué hace: declara los 23 tipos de nodo de Motion Graphics (Prioridad 9) + los 15 de la categoría «Secuencia» (tipos-secuencia.ts), sus puertos de entrada/salida, sus
 * parámetros y si el nodo es ejecutable HOY en este entorno. «Ejecutable» significa que existe una implementación real
 * (datos manuales, texto, ffmpeg programado). Lo que necesita un motor local ausente (imágenes IA, voz, 3D, investigación
 * web) se declara «requiere motor local no disponible» y NUNCA se simula como hecho.
 * Integración: lógica pura, sin E/S. El grafo (grafo.ts) la usa para validar; la pantalla (app/paginas/motion.ts) la lista.
 * Un editor visual (@xyflow/react en la app Next.js) o la lista editable del laboratorio consumen el mismo modelo
 * (ver docs/lab/investigacion/MOTION_NODOS.md). No hay ningún tipo de nodo que publique o envíe contenido fuera.
 * Sin verificar: ejecución real de los nodos (aquí solo se planifica); el render ffmpeg ya existe en lib/lab/motion/render.ts.
 */

export type TipoPuerto =
  | "proyecto" | "texto" | "guion" | "estilo" | "personajes" | "escenas" | "imagenes" | "clips" | "audio" | "subtitulos" | "video" | "metadatos"
  // Categoría «Secuencia» (lib/lab/secuencia/nodos.ts): una secuencia cinematográfica propia del usuario y el informe de su evaluación.
  | "secuencia" | "evaluacion";

/** Un puerto de salida `guion` también sirve donde se pide `texto`. */
const ASIGNABLE: Partial<Record<TipoPuerto, TipoPuerto[]>> = { guion: ["texto"] };
export function puertosCompatibles(salida: TipoPuerto, entrada: TipoPuerto): boolean {
  return salida === entrada || (ASIGNABLE[salida] ?? []).includes(entrada);
}

export interface PuertoDef { id: string; tipo: TipoPuerto; etiqueta: string; requerido: boolean }
export interface ParametroDef {
  id: string; etiqueta: string; tipo: "texto" | "numero" | "booleano" | "opcion";
  requerido?: boolean; max?: number; min?: number; maxNumero?: number; opciones?: string[]; porDefecto?: string | number | boolean;
}
/** «comfyui»: se ejecuta de verdad con ComfyUI vía la cola; si el motor no está, el trabajo queda «pendiente de validación» (el nodo se pausa, nunca se simula). */
export type Motor = "ninguno" | "ffmpeg" | "comfyui" | "local-no-disponible";
export type CategoriaNodo = "Motion Graphics" | "Secuencia";
export interface TipoNodoDef {
  id: string; etiqueta: string; descripcion: string;
  /** Grupo de la paleta del editor (ausente = «Motion Graphics»). */
  categoria?: CategoriaNodo;
  entradas: PuertoDef[]; salidas: PuertoDef[]; parametros: ParametroDef[];
  ejecutable: boolean; motor: Motor; motivoNoEjecutable?: string;
}

import { TIPOS_SECUENCIA } from "./tipos-secuencia.ts";

export type ValorParametro = string | number | boolean;
export type Parametros = Record<string, ValorParametro>;

const ent = (id: string, tipo: TipoPuerto, etiqueta: string, requerido = false): PuertoDef => ({ id, tipo, etiqueta, requerido });
const txt = (id: string, etiqueta: string, o: Partial<ParametroDef> = {}): ParametroDef => ({ id, etiqueta, tipo: "texto", max: 4000, ...o });
const NO_MOTOR = (m: string) => `Requiere ${m}: motor local no disponible en este entorno. No se simula.`;

const def = (d: TipoNodoDef): TipoNodoDef => d;
const TIPOS_MOTION: TipoNodoDef[] = [
  def({ id: "proyecto", etiqueta: "Proyecto / canal", descripcion: "Nombre del proyecto, canal e idioma.", entradas: [], salidas: [ent("proyecto", "proyecto", "Proyecto")],
    parametros: [txt("nombre", "Nombre del proyecto", { requerido: true, max: 120 }), txt("canal", "Canal o marca", { max: 120 }), { id: "idioma", etiqueta: "Idioma", tipo: "opcion", opciones: ["es", "en"], porDefecto: "es" }], ejecutable: true, motor: "ninguno" }),
  def({ id: "nicho", etiqueta: "Nicho", descripcion: "Temática general del canal.", entradas: [ent("proyecto", "proyecto", "Proyecto")], salidas: [ent("texto", "texto", "Nicho")],
    parametros: [txt("nicho", "Nicho", { requerido: true, max: 200 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "investigacion", etiqueta: "Investigación", descripcion: "Búsqueda de tendencias y referencias.", entradas: [ent("nicho", "texto", "Nicho", true)], salidas: [ent("texto", "texto", "Hallazgos")],
    parametros: [txt("consulta", "Consulta", { max: 300 })], ejecutable: false, motor: "local-no-disponible", motivoNoEjecutable: NO_MOTOR("acceso a la web o un asistente local para investigar") }),
  def({ id: "idea", etiqueta: "Idea", descripcion: "Idea del vídeo escrita a mano.", entradas: [ent("contexto", "texto", "Contexto")], salidas: [ent("texto", "texto", "Idea")],
    parametros: [txt("idea", "Idea", { requerido: true })], ejecutable: true, motor: "ninguno" }),
  def({ id: "tema", etiqueta: "Tema", descripcion: "Tema concreto del vídeo.", entradas: [ent("contexto", "texto", "Contexto")], salidas: [ent("texto", "texto", "Tema")],
    parametros: [txt("tema", "Tema", { requerido: true, max: 300 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "guion", etiqueta: "Guion", descripcion: "Guion manual (formato de Historias: «# Escena», «personaje: frase», «---»).", entradas: [ent("tema", "texto", "Tema")], salidas: [ent("guion", "guion", "Guion")],
    parametros: [txt("texto", "Texto del guion", { requerido: true, max: 20000 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "estilo", etiqueta: "Estilo", descripcion: "Plantilla y paleta de las herramientas de Motion Graphics.", entradas: [], salidas: [ent("estilo", "estilo", "Estilo")],
    parametros: [txt("plantilla", "Plantilla", { max: 40, porDefecto: "cuento" }), txt("paleta", "Paleta", { max: 40 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "personajes", etiqueta: "Personajes", descripcion: "Lista de personajes con color opcional.", entradas: [], salidas: [ent("personajes", "personajes", "Personajes")],
    parametros: [txt("lista", "Personajes (uno por línea, «Nombre #color»)", { max: 2000 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "escenas", etiqueta: "Escenas", descripcion: "Divide el guion en escenas con duración.", entradas: [ent("guion", "guion", "Guion", true), ent("estilo", "estilo", "Estilo"), ent("personajes", "personajes", "Personajes")], salidas: [ent("escenas", "escenas", "Escenas")],
    parametros: [{ id: "duracionEscena", etiqueta: "Segundos por escena", tipo: "numero", min: 1, maxNumero: 60, porDefecto: 4 }], ejecutable: true, motor: "ninguno" }),
  def({ id: "imagenes-ia", etiqueta: "Imágenes IA", descripcion: "Ilustraciones generadas por IA para cada escena.", entradas: [ent("escenas", "escenas", "Escenas", true), ent("estilo", "estilo", "Estilo")], salidas: [ent("imagenes", "imagenes", "Imágenes")],
    parametros: [txt("modelo", "Modelo", { max: 100 })], ejecutable: false, motor: "local-no-disponible", motivoNoEjecutable: NO_MOTOR("ComfyUI y un modelo de imagen") }),
  def({ id: "clips", etiqueta: "Clips de vídeo", descripcion: "Clips generados por IA a partir de escenas o imágenes.", entradas: [ent("escenas", "escenas", "Escenas", true), ent("imagenes", "imagenes", "Imágenes")], salidas: [ent("clips", "clips", "Clips")],
    parametros: [txt("modelo", "Modelo", { max: 100 })], ejecutable: false, motor: "local-no-disponible", motivoNoEjecutable: NO_MOTOR("un modelo de vídeo y GPU") }),
  def({ id: "animacion-2d", etiqueta: "Animación 2D", descripcion: "Render programado con ffmpeg (tipografía, formas, transiciones).", entradas: [ent("escenas", "escenas", "Escenas", true), ent("estilo", "estilo", "Estilo")], salidas: [ent("clips", "clips", "Animación")],
    parametros: [{ id: "formato", etiqueta: "Formato", tipo: "opcion", opciones: ["9:16", "1:1", "16:9"], porDefecto: "9:16" }, { id: "calidad", etiqueta: "Calidad", tipo: "opcion", opciones: ["borrador", "final"], porDefecto: "borrador" }], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "animacion-3d", etiqueta: "Animación 3D", descripcion: "Escenas 3D (Blender / Three.js).", entradas: [ent("escenas", "escenas", "Escenas", true)], salidas: [ent("clips", "clips", "Animación 3D")],
    parametros: [txt("motor", "Motor", { max: 40 })], ejecutable: false, motor: "local-no-disponible", motivoNoEjecutable: NO_MOTOR("Blender o un renderizador 3D") }),
  def({ id: "voz", etiqueta: "Voz", descripcion: "Narración sintética (TTS).", entradas: [ent("guion", "guion", "Guion", true)], salidas: [ent("audio", "audio", "Voz")],
    parametros: [txt("voz", "Voz", { max: 60 })], ejecutable: false, motor: "local-no-disponible", motivoNoEjecutable: NO_MOTOR("un motor de voz (TTS)") }),
  def({ id: "musica", etiqueta: "Música", descripcion: "Música de fondo a partir de un archivo subido por el usuario.", entradas: [], salidas: [ent("audio", "audio", "Música")],
    parametros: [txt("archivo", "Id de la subida de audio", { max: 80 }), { id: "volumen", etiqueta: "Volumen (%)", tipo: "numero", min: 0, maxNumero: 100, porDefecto: 30 }], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "entrada-video", etiqueta: "Archivo de entrada: vídeo", descripcion: "El vídeo que entrega una carpeta vigilada (el archivo real, ya copiado entero). Se recorta y/o reencuadra y queda como «entrada-video.mp4».", entradas: [], salidas: [ent("video", "video", "Vídeo de entrada")],
    parametros: [{ id: "formato", etiqueta: "Reencuadre", tipo: "opcion", opciones: ["original", "9:16", "1:1", "16:9"], porDefecto: "original" }, { id: "inicio", etiqueta: "Inicio del recorte (s)", tipo: "numero", min: 0, maxNumero: 86400, porDefecto: 0 }, { id: "fin", etiqueta: "Fin del recorte (s, 0 = hasta el final)", tipo: "numero", min: 0, maxNumero: 86400, porDefecto: 0 }], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "entrada-imagen", etiqueta: "Archivo de entrada: imagen", descripcion: "La imagen que entrega una carpeta vigilada (el archivo real). Se reencuadra con ffmpeg y queda como «entrada-imagen.png».", entradas: [], salidas: [ent("imagenes", "imagenes", "Imagen de entrada")],
    parametros: [{ id: "formato", etiqueta: "Reencuadre", tipo: "opcion", opciones: ["original", "9:16", "1:1", "16:9"], porDefecto: "original" }], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "entrada-audio", etiqueta: "Archivo de entrada: audio", descripcion: "El audio que entrega una carpeta vigilada (el archivo real). Se recorta y queda como «entrada-audio.m4a»; si el flujo tiene render, suena como música.", entradas: [], salidas: [ent("audio", "audio", "Audio de entrada")],
    parametros: [{ id: "inicio", etiqueta: "Inicio del recorte (s)", tipo: "numero", min: 0, maxNumero: 86400, porDefecto: 0 }, { id: "fin", etiqueta: "Fin del recorte (s, 0 = hasta el final)", tipo: "numero", min: 0, maxNumero: 86400, porDefecto: 0 }], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "efectos", etiqueta: "Efectos y transiciones", descripcion: "Transiciones entre escenas (ffmpeg).", entradas: [ent("clips", "clips", "Clips", true)], salidas: [ent("clips", "clips", "Clips con efectos")],
    parametros: [txt("transicion", "Transición", { max: 40, porDefecto: "fundido" })], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "subtitulos", etiqueta: "Subtítulos", descripcion: "Subtítulos animados a partir del texto del guion.", entradas: [ent("texto", "texto", "Guion o texto", true)], salidas: [ent("subtitulos", "subtitulos", "Subtítulos")],
    parametros: [txt("estilo", "Estilo", { max: 40, porDefecto: "palabra" })], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "produccion", etiqueta: "Producción", descripcion: "Une clips, audio y subtítulos en un vídeo.", entradas: [ent("clips", "clips", "Clips", true), ent("audio", "audio", "Audio"), ent("subtitulos", "subtitulos", "Subtítulos")], salidas: [ent("video", "video", "Vídeo")],
    parametros: [], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "exportacion", etiqueta: "Exportación", descripcion: "Guarda el vídeo en «Mis generaciones» (solo local).", entradas: [ent("video", "video", "Vídeo", true)], salidas: [],
    parametros: [{ id: "calidad", etiqueta: "Calidad", tipo: "opcion", opciones: ["borrador", "final"], porDefecto: "borrador" }], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "metadatos", etiqueta: "Metadatos para redes", descripcion: "Títulos, descripción y hashtags sugeridos (texto local; no se publica nada).", entradas: [ent("guion", "texto", "Guion o texto", true), ent("proyecto", "proyecto", "Proyecto")], salidas: [ent("metadatos", "metadatos", "Metadatos")],
    parametros: [{ id: "red", etiqueta: "Red de destino", tipo: "opcion", opciones: ["youtube", "tiktok", "instagram"], porDefecto: "youtube" }], ejecutable: true, motor: "ninguno" }),
];

/** Catálogo completo: los 23 tipos de Motion Graphics + los nodos de «Secuencia cinematográfica» (tipos-secuencia.ts). */
export const TIPOS_NODO: TipoNodoDef[] = [...TIPOS_MOTION, ...TIPOS_SECUENCIA];

export const MAPA_TIPOS: ReadonlyMap<string, TipoNodoDef> = new Map(TIPOS_NODO.map((t) => [t.id, t]));
export const tipoNodo = (id: string): TipoNodoDef | undefined => MAPA_TIPOS.get(id);

/** Garantía de diseño: ningún nodo publica ni envía contenido fuera; todo queda en el equipo (el usuario sube a mano). */
export const PUBLICA_EN_REDES = false as const;
export const PALABRAS_PROHIBIDAS_EN_TIPOS = ["publicar", "publish", "subir", "upload", "enviar", "send", "post", "compartir"];

/** Valida parámetros contra el esquema del tipo (claves desconocidas rechazadas). Devuelve errores en español. */
export function validarParametros(def: TipoNodoDef, parametros: unknown): string[] {
  const errores: string[] = [];
  if (parametros === null || typeof parametros !== "object" || Array.isArray(parametros)) return ["Los parámetros deben ser un objeto."];
  const p = parametros as Record<string, unknown>;
  const claves = new Set(def.parametros.map((x) => x.id));
  for (const k of Object.keys(p)) if (!claves.has(k)) errores.push(`Parámetro desconocido «${k}» en ${def.etiqueta}.`);
  for (const d of def.parametros) {
    const v = Object.prototype.hasOwnProperty.call(p, d.id) ? p[d.id] : undefined;
    if (v === undefined || v === "") {
      if (d.requerido) errores.push(`Falta «${d.etiqueta}» en ${def.etiqueta}.`);
      continue;
    }
    if (d.tipo === "texto") {
      if (typeof v !== "string") errores.push(`«${d.etiqueta}» debe ser texto.`);
      else if (v.length > (d.max ?? 4000)) errores.push(`«${d.etiqueta}» supera ${d.max ?? 4000} caracteres.`);
      else if (d.requerido && v.trim() === "") errores.push(`Falta «${d.etiqueta}» en ${def.etiqueta}.`);
    } else if (d.tipo === "numero") {
      if (typeof v !== "number" || !Number.isFinite(v)) errores.push(`«${d.etiqueta}» debe ser un número.`);
      else if ((d.min !== undefined && v < d.min) || (d.maxNumero !== undefined && v > d.maxNumero)) errores.push(`«${d.etiqueta}» debe estar entre ${d.min ?? "-∞"} y ${d.maxNumero ?? "∞"}.`);
    } else if (d.tipo === "booleano") {
      if (typeof v !== "boolean") errores.push(`«${d.etiqueta}» debe ser sí/no.`);
    } else if (typeof v !== "string" || !(d.opciones ?? []).includes(v)) errores.push(`«${d.etiqueta}» debe ser una de: ${(d.opciones ?? []).join(", ")}.`);
  }
  return errores;
}
