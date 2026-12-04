// Destinos de los borradores del asistente (Bloque E): qué pantalla/capacidad/trabajo corresponde a cada uno y cómo se traduce un borrador
// confirmado. Hay DOS modos, porque no todos los módulos admiten un envío «desde un texto»:
//   · «encolar» (crear-imagen, crear-video): el borrador confirmado crea un trabajo REAL con parámetros que pasan el validador del ejecutor
//     (antes se enviaba {prompt, estilo, calidad, referencias} tal cual y la cola lo rechazaba: «Indica entre 1 y 16 variantes»).
//   · «abrir» (editar-imagen, editar-video, genjutsu-control, motion-historias, secuencia-cinematografica): esos módulos necesitan algo más
//     que un prompt (máscaras/regiones sobre un archivo, un vídeo de entrada, un guion estructurado, una secuencia con escenas). Confirmar
//     NO encola nada: deja el destino listo (enlace; o crea la secuencia si hay creador conectado) y el usuario completa el resto allí.
// Todo el texto del borrador es dato del usuario/modelo: nunca se interpreta como instrucción. Sin verificar contra un ComfyUI real.
import { ESTILOS, type Borrador, type Destino, type Referencia } from "./borradores.ts";

export type InfoDestino = {
  /** Clave de `capacidades` (nucleo/motor.ts) que debe estar a null para que el destino esté disponible. */
  capacidad: string;
  modo: "encolar" | "abrir";
  /** Tipo de trabajo de la cola (solo modo «encolar»). */
  tipoTrabajo?: string;
  ruta: string;
  etiqueta: string;
};

export const INFO_DESTINO: Readonly<Record<Destino, InfoDestino>> = Object.freeze({
  "crear-imagen": { capacidad: "crear-imagen", modo: "encolar", tipoTrabajo: "crear-imagen", ruta: "/crear-imagen", etiqueta: "Crear imagen" },
  "crear-video": { capacidad: "crear-video", modo: "encolar", tipoTrabajo: "crear-video", ruta: "/crear-video", etiqueta: "Crear video" },
  "editar-imagen": { capacidad: "editar-imagen", modo: "abrir", ruta: "/editar-imagen", etiqueta: "Editar imagen" },
  "editar-video": { capacidad: "editar-video", modo: "abrir", ruta: "/editar-video", etiqueta: "Editar video" },
  "genjutsu-control": { capacidad: "video-referencia", modo: "abrir", ruta: "/genjutsu-control/video-referencia", etiqueta: "Genjutsu Control" },
  "motion-historias": { capacidad: "historias-animadas", modo: "abrir", ruta: "/motion-graphics/historias", etiqueta: "Motion Graphics · Historias animadas" },
  // La secuencia usa el MISMO motor de imagen (contrato): depende de la capacidad «crear-imagen».
  "secuencia-cinematografica": { capacidad: "crear-imagen", modo: "abrir", ruta: "/secuencia-cinematografica", etiqueta: "Secuencia cinematográfica" },
});

const ROLES_IMAGEN = ["personaje", "estilo", "pose", "objeto", "fondo", "otro"] as const;
/** Papel libre del borrador → uno de los papeles que entiende Crear imagen (por palabra clave; «otro» si ninguno). */
export function rolDeReferencia(papel: string): string {
  const p = papel.toLowerCase();
  for (const r of ROLES_IMAGEN) if (r !== "otro" && p.includes(r)) return r;
  if (/identidad|protagonista|actor|retrato/.test(p)) return "personaje";
  if (/ambiente|paleta|mirada|look/.test(p)) return "estilo";
  return "otro";
}

/** Calidad de la pantalla de vídeo (360/480/720/1080) para la calidad del borrador: Normal 480, Medio 720, Ultra 1080. DECISIÓN de diseño (no medida). */
export const CALIDAD_VIDEO: Record<string, number> = { Normal: 480, Medio: 720, Ultra: 1080 };

export class ErrorDestino extends Error { constructor(m: string) { super(m); this.name = "ErrorDestino"; } }

/**
 * Parámetros del trabajo para los destinos «encolar». `refs` ya son referencias de SUBIDA del usuario (el llamador copia los adjuntos de
 * la conversación). Una referencia de personaje de la biblioteca no es una imagen subida: se rechaza con un mensaje claro (antes la cola
 * fallaba sin explicación). `semilla` la elige el llamador (no determinista) para no repetir imágenes.
 */
export function parametrosEncolar(b: Borrador, refs: readonly Referencia[], semilla: number): Record<string, unknown> {
  const info = INFO_DESTINO[b.destino];
  if (info.modo !== "encolar") throw new ErrorDestino(`«${info.etiqueta}» no se encola desde el asistente: se abre para completarlo allí.`);
  const personajes = refs.filter((r) => r.tipo === "personaje");
  if (personajes.length) throw new ErrorDestino(`La referencia @${personajes[0].numero} es un personaje de la biblioteca: usa una imagen adjunta, o abre «${info.etiqueta}» y elígelo allí.`);
  if (!(ESTILOS as readonly string[]).includes(b.estilo)) throw new ErrorDestino("Estilo no válido.");
  if (b.destino === "crear-imagen") {
    return {
      prompt: b.prompt, negativo: "", estilo: b.estilo, calidad: b.calidad, aspecto: "1:1", ancho: null, alto: null, semillas: [semilla], pasos: 25, cfg: 7,
      // Selección de modelo DIFERIDA (como la pantalla sin modelo utilizable): el ejecutor elige al correr y, si no hay, queda «pendiente de validación».
      modeloId: null, loras: [], referencias: refs.map((r, i) => ({ indice: i + 1, id: r.id, rol: rolDeReferencia(r.papel) })),
    };
  }
  return {
    prompt: b.prompt, negativo: "", estilo: b.estilo, calidad: CALIDAD_VIDEO[b.calidad] ?? 720, duracion: 5, fps: 24, escenas: [],
    referencias: refs.slice(0, 4).map((r) => r.id), memoria: "medio", semilla,
  };
}

/** Enlace del destino para el modo «abrir» y para «Revisar». Solo Crear imagen/video entienden `prompt` por la URL (prellenado ya validado allí). */
export function enlaceDestino(b: Borrador): string {
  const info = INFO_DESTINO[b.destino];
  if (b.destino === "crear-imagen" || b.destino === "crear-video") return `${info.ruta}?${new URLSearchParams({ prompt: b.prompt.slice(0, 2000), estilo: b.estilo }).toString()}`;
  return info.ruta;
}
