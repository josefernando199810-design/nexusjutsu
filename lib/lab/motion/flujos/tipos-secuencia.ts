/*
 * Flujos de nodos — catálogo de la categoría «Secuencia» (Secuencia cinematográfica en el editor visual).
 * Qué hace: declara los 15 tipos de nodo de secuencia con sus puertos tipados y parámetros. Cada nodo se EJECUTA DE VERDAD con las
 *   funciones del módulo de secuencia (lib/lab/secuencia/nodos.ts): crear/continuar, planificar, prompts, guía y bloqueos, paleta,
 *   referencias, generar escenas (trabajo `secuencia-imagenes` de la cola), evaluar (métricas medidas con ffmpeg), regenerar
 *   seleccionadas, mejorar a Medio/Ultra (`secuencia-mejora`), ordenar, montaje (`secuencia-video`) y exportar.
 *   Se reutilizan los nodos existentes: Idea/Tema/Guion (texto del prompt), Música y Archivo de entrada: imagen/audio (referencias y
 *   audio del montaje) y Exportación (vídeo final). Documento: docs/lab/secuencia/NODOS_SECUENCIA.md.
 * Reglas: lógica PURA sin E/S; este archivo solo importa TIPOS de tipos.ts (la dependencia real va en sentido contrario: tipos.ts
 *   importa este catálogo) y constantes puras de lib/lab/secuencia. Ningún nodo publica ni envía nada fuera del equipo.
 * Motor «comfyui»: el nodo es ejecutable, pero si ComfyUI/el modelo no están, el trabajo de la cola queda «pendiente de validación» y el
 *   flujo se PAUSA con el motivo (se reanuda al volver el motor); nunca se simula una imagen.
 */
import { ASPECTOS, CALIDADES, ESTILOS, MAX_ESCENAS } from "../../secuencia/tipos.ts";
import { COLORES_MONTAJE, FPS_MONTAJE, MOTORES_MONTAJE, MOVIMIENTOS_MONTAJE, RESOLUCIONES_MONTAJE, TRANSICIONES_MONTAJE } from "../../secuencia/montaje/tipos.ts";
import type { ParametroDef, PuertoDef, TipoNodoDef, TipoPuerto } from "./tipos.ts";

const ent = (id: string, tipo: TipoPuerto, etiqueta: string, requerido = false): PuertoDef => ({ id, tipo, etiqueta, requerido });
const txt = (id: string, etiqueta: string, o: Partial<ParametroDef> = {}): ParametroDef => ({ id, etiqueta, tipo: "texto", max: 4000, ...o });
const num = (id: string, etiqueta: string, min: number, maxNumero: number, o: Partial<ParametroDef> = {}): ParametroDef => ({ id, etiqueta, tipo: "numero", min, maxNumero, ...o });
const opc = (id: string, etiqueta: string, opciones: readonly string[], porDefecto: string): ParametroDef => ({ id, etiqueta, tipo: "opcion", opciones: [...opciones], porDefecto });
const bool = (id: string, etiqueta: string, porDefecto: boolean): ParametroDef => ({ id, etiqueta, tipo: "booleano", porDefecto });
const SEC_IN = ent("secuencia", "secuencia", "Secuencia", true);
const SEC_OUT = ent("secuencia", "secuencia", "Secuencia");
const def = (d: Omit<TipoNodoDef, "categoria">): TipoNodoDef => ({ ...d, categoria: "Secuencia" });

/** Prefijo de los tipos de la categoría: el ejecutor de flujos de secuencia los reconoce por él. */
export const PREFIJO_NODO_SECUENCIA = "sq-";

export const TIPOS_SECUENCIA: TipoNodoDef[] = [
  def({ id: "sq-crear", etiqueta: "Crear secuencia", descripcion: "Crea una secuencia nueva (propia) con el prompt general, la relación de aspecto y el estilo visual.",
    entradas: [ent("prompt", "texto", "Prompt general")], salidas: [SEC_OUT],
    parametros: [txt("titulo", "Título", { max: 120 }), txt("prompt", "Prompt general (si no hay entrada)", { max: 4000 }), opc("aspecto", "Relación de aspecto", ASPECTOS, "16:9"), opc("estilo", "Estilo visual", ESTILOS, "Auto")], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-abrir", etiqueta: "Secuencia existente", descripcion: "Usa una secuencia que ya tienes (solo propias: una ajena se rechaza).",
    entradas: [], salidas: [SEC_OUT], parametros: [txt("secuenciaId", "Id de la secuencia", { requerido: true, max: 64 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-continuar", etiqueta: "Continuar secuencia", descripcion: "Crea la continuación: hereda la guía visual y las últimas escenas aprobadas como referencias (las originales no se tocan).",
    entradas: [SEC_IN], salidas: [SEC_OUT], parametros: [num("aprobadas", "Escenas aprobadas que se heredan", 0, 4, { porDefecto: 4 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-planificar", etiqueta: "Planificar escenas", descripcion: "Del prompt general a un prompt por escena (asistente local si existe; si no, reglas, y se avisa). No toca las escenas aprobadas.",
    entradas: [SEC_IN, ent("prompt", "texto", "Prompt general")], salidas: [SEC_OUT],
    parametros: [num("cantidad", "Número de escenas", 1, MAX_ESCENAS, { porDefecto: 7 }), bool("reemplazar", "Reemplazar los prompts de escenas ya existentes (no aprobadas)", false)], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-prompt-escena", etiqueta: "Prompt de una escena", descripcion: "Fija a mano el prompt de una escena (por su número).",
    entradas: [SEC_IN], salidas: [SEC_OUT], parametros: [num("escena", "Número de escena", 1, MAX_ESCENAS, { requerido: true }), txt("prompt", "Prompt", { requerido: true, max: 4000 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-guia", etiqueta: "Guía visual y bloqueos", descripcion: "Estilo, iluminación y dirección compartidos; bloqueos de consistencia (identidad, rostro, vestimenta, paleta…) y semilla.",
    entradas: [SEC_IN], salidas: [SEC_OUT],
    parametros: [txt("estilo", "Estilo de la guía", { max: 400 }), txt("iluminacion", "Iluminación", { max: 300 }), txt("direccion", "Dirección", { max: 300 }), txt("bloqueos", "Bloqueos (separados por comas)", { max: 300 }),
      txt("negativo", "Negativo", { max: 2000 }), num("semilla", "Semilla base", 0, 2 ** 48 - 1)], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-paleta", etiqueta: "Control de paleta", descripcion: "Fija la paleta de colores (#RRGGBB) para todas las escenas; «Evaluar» mide después cuánto se desvían.",
    entradas: [SEC_IN], salidas: [SEC_OUT], parametros: [txt("colores", "Colores (#RRGGBB separados por comas)", { requerido: true, max: 200 }), bool("bloquear", "Bloquear la paleta", true)], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-referencias", etiqueta: "Referencias de personaje y estilo", descripcion: "Añade referencias múltiples a la guía: imágenes propias (personaje, estilo o ambiente) y personajes de «Mis personajes».",
    entradas: [SEC_IN, ent("imagenes", "imagenes", "Imagen de entrada")], salidas: [SEC_OUT],
    parametros: [txt("subidas", "Ids de imágenes subidas (separados por comas)", { max: 800 }), opc("rol", "Papel de las imágenes", ["personaje", "estilo", "ambiente"], "estilo"), txt("personajes", "Ids de personajes de «Mis personajes» (comas)", { max: 400 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-generar", etiqueta: "Generar escenas", descripcion: "Genera las escenas pendientes una a una con ComfyUI (trabajo «secuencia-imagenes» de la cola y del gestor de recursos). Las aprobadas no se regeneran.",
    entradas: [SEC_IN], salidas: [SEC_OUT], parametros: [opc("calidad", "Calidad", CALIDADES, "Normal")], ejecutable: true, motor: "comfyui" }),
  def({ id: "sq-evaluar", etiqueta: "Evaluar escenas", descripcion: "Mide con ffmpeg cada imagen real: nitidez, exposición y diferencia de paleta entre escenas y con la guía. No juzga rostros ni anatomía (eso no se mide aquí).",
    entradas: [SEC_IN], salidas: [SEC_OUT, ent("evaluacion", "evaluacion", "Informe de evaluación")],
    parametros: [num("nitidezMin", "Nitidez mínima (varianza del laplaciano)", 0, 100000, { porDefecto: 5 }), num("exposicionMin", "Luminosidad media mínima (0-255)", 0, 255, { porDefecto: 25 }), num("exposicionMax", "Luminosidad media máxima (0-255)", 0, 255, { porDefecto: 230 }),
      num("saltoPaletaMax", "Salto máximo de color entre escenas (ΔE)", 0, 200, { porDefecto: 60 }), num("desvioPaletaMax", "Desvío máximo respecto a la paleta (ΔE)", 0, 200, { porDefecto: 70 }), bool("aprobar", "Aprobar las escenas que superan las medidas", true)], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "sq-regenerar", etiqueta: "Regenerar seleccionadas", descripcion: "Rehace solo las escenas que elijas o las rechazadas por «Evaluar». Las aprobadas y el resto no se tocan.",
    entradas: [SEC_IN, ent("evaluacion", "evaluacion", "Informe de evaluación")], salidas: [SEC_OUT],
    parametros: [txt("escenas", "Números de escena (comas; vacío = las rechazadas)", { max: 100 }), opc("calidad", "Calidad", CALIDADES, "Normal")], ejecutable: true, motor: "comfyui" }),
  def({ id: "sq-mejorar", etiqueta: "Mejorar a Medio/Ultra", descripcion: "Escala y refina conservando la composición (trabajo «secuencia-mejora»). La versión original se conserva.",
    entradas: [SEC_IN], salidas: [SEC_OUT], parametros: [opc("calidad", "Calidad", ["Medio", "Ultra"], "Ultra"), bool("soloAprobadas", "Solo las escenas aprobadas", true)], ejecutable: true, motor: "comfyui" }),
  def({ id: "sq-ordenar", etiqueta: "Ordenar escenas", descripcion: "Reordena las escenas según una lista de números; las no nombradas siguen después en su orden.",
    entradas: [SEC_IN], salidas: [SEC_OUT], parametros: [txt("orden", "Nuevo orden (p. ej. 3,1,2)", { requerido: true, max: 200 })], ejecutable: true, motor: "ninguno" }),
  def({ id: "sq-montaje", etiqueta: "Montaje de vídeo", descripcion: "Une las imágenes en un vídeo (trabajo «secuencia-video»): transiciones, movimiento, audio opcional. Se mide el vídeo resultante.",
    entradas: [SEC_IN, ent("audio", "audio", "Música")], salidas: [SEC_OUT, ent("video", "video", "Vídeo")],
    parametros: [num("duracionEscena", "Segundos por escena", 0.5, 60, { porDefecto: 3 }), opc("transicion", "Transición", TRANSICIONES_MONTAJE, "fundido"), opc("movimiento", "Movimiento", MOVIMIENTOS_MONTAJE, "zoom"), opc("color", "Color", COLORES_MONTAJE, "ninguno"),
      opc("resolucion", "Resolución", RESOLUCIONES_MONTAJE, "1080p"), opc("aspectoVideo", "Aspecto del vídeo", ["16:9", "9:16", "1:1"], "16:9"), opc("fps", "Fotogramas por segundo", FPS_MONTAJE.map(String), "30"), opc("motor", "Motor", MOTORES_MONTAJE, "auto"),
      num("volumenAudio", "Volumen del audio (%)", 0, 150, { porDefecto: 30 }), bool("cortesAlRitmo", "Cortes al ritmo del audio", false), bool("soloAprobadas", "Solo las escenas aprobadas", false)], ejecutable: true, motor: "ffmpeg" }),
  def({ id: "sq-exportar", etiqueta: "Exportar secuencia", descripcion: "Deja todo en este equipo: lista las imágenes y el vídeo (en «Mis generaciones») y, si quieres, los reúne en un Proyecto propio.",
    entradas: [SEC_IN, ent("video", "video", "Vídeo")], salidas: [], parametros: [bool("imagenes", "Incluir las imágenes en el informe", true), bool("proyecto", "Crear un Proyecto con las generaciones", false)], ejecutable: true, motor: "ninguno" }),
];

/** Un tipo es de la categoría «Secuencia» si empieza por «sq-». */
export const esTipoSecuencia = (tipo: string): boolean => tipo.startsWith(PREFIJO_NODO_SECUENCIA);
/** ¿Es un flujo de secuencia? (tiene al menos un nodo de la categoría «Secuencia»). Estos flujos no se ejecutan como «motion-flujo». */
export const esFlujoSecuencia = (f: { nodos: { tipo: string }[] }): boolean => f.nodos.some((n) => esTipoSecuencia(n.tipo));
