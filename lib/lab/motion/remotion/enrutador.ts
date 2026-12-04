/*
 * Enrutador de operaciones ffmpeg ↔ Remotion (decisión del usuario: «Utiliza Remotion y FFmpeg de manera complementaria,
 * según la operación»).
 *
 * Reparto: Remotion para animación tipográfica, composiciones con capas/plantillas React, gráficos animados y transiciones
 * complejas; ffmpeg para cortar, concatenar, audio, codificar, multiplexar, subtítulos simples y el ENCODE FINAL (también
 * cuando el origen es Remotion: la salida de Remotion es un intermedio de calidad alta que ffmpeg codifica).
 *
 * Regla de honestidad: una operación de Remotion SIN Remotion disponible devuelve «no disponible» con el motivo. Solo pasa a
 * ffmpeg si la tabla declara `ffmpegEquivalente: true` (misma calidad de resultado); hoy ninguna lo declara, porque un
 * resorte tipográfico o una capa React no se reproducen igual con drawtext. NUNCA se degrada la calidad en silencio.
 * El motor pedido explícitamente por el usuario ("ffmpeg") se respeta: es una elección suya, no una sustitución.
 */

export type Motor = "ffmpeg" | "remotion";
export type MotorPedido = "ffmpeg" | "remotion" | "auto";
export const MOTORES_PEDIDOS: MotorPedido[] = ["ffmpeg", "remotion", "auto"];

export type Operacion =
  | "animacion-tipografica" | "composicion-capas" | "grafico-animado" | "transicion-compleja"
  | "cortar" | "concatenar" | "audio" | "codificar" | "multiplexar" | "subtitulos-simples" | "encode-final" | "transicion-simple";

export interface InfoOperacion { motor: Motor; etiqueta: string; ffmpegEquivalente: boolean }
export type TablaOperaciones = Record<Operacion, InfoOperacion>;

export const OPERACIONES: TablaOperaciones = {
  "animacion-tipografica": { motor: "remotion", etiqueta: "Animación tipográfica", ffmpegEquivalente: false },
  "composicion-capas": { motor: "remotion", etiqueta: "Composición con capas o plantillas", ffmpegEquivalente: false },
  "grafico-animado": { motor: "remotion", etiqueta: "Gráfico animado", ffmpegEquivalente: false },
  "transicion-compleja": { motor: "remotion", etiqueta: "Transición compleja", ffmpegEquivalente: false },
  cortar: { motor: "ffmpeg", etiqueta: "Cortar", ffmpegEquivalente: true },
  concatenar: { motor: "ffmpeg", etiqueta: "Concatenar", ffmpegEquivalente: true },
  audio: { motor: "ffmpeg", etiqueta: "Audio", ffmpegEquivalente: true },
  codificar: { motor: "ffmpeg", etiqueta: "Codificar", ffmpegEquivalente: true },
  multiplexar: { motor: "ffmpeg", etiqueta: "Multiplexar", ffmpegEquivalente: true },
  "subtitulos-simples": { motor: "ffmpeg", etiqueta: "Subtítulos simples", ffmpegEquivalente: true },
  "encode-final": { motor: "ffmpeg", etiqueta: "Encode final", ffmpegEquivalente: true },
  "transicion-simple": { motor: "ffmpeg", etiqueta: "Transición simple (xfade)", ffmpegEquivalente: true },
};

export interface DisponibilidadMotores { remotion: boolean; motivoRemotion?: string | null }

export interface DecisionMotor {
  operacion: Operacion;
  /** null = no se puede ejecutar (ver `motivo`). */
  motor: Motor | null;
  motivo: string | null;
  /** true si la operación iría a Remotion pero se resolvió con ffmpeg equivalente (misma calidad). */
  usoEquivalente: boolean;
  /** true si el motor lo eligió el usuario explícitamente. */
  explicito: boolean;
}

/** Decide el motor de una operación según la tabla y la disponibilidad. Función pura. */
export function decidirMotor(op: Operacion, disp: DisponibilidadMotores, tabla: TablaOperaciones = OPERACIONES): DecisionMotor {
  const info = tabla[op];
  if (!info) throw new RangeError(`Operación desconocida: ${String(op)}.`);
  if (info.motor === "ffmpeg") return { operacion: op, motor: "ffmpeg", motivo: null, usoEquivalente: false, explicito: false };
  if (disp.remotion) return { operacion: op, motor: "remotion", motivo: null, usoEquivalente: false, explicito: false };
  const porQue = disp.motivoRemotion || "Remotion no está instalado.";
  if (info.ffmpegEquivalente) return { operacion: op, motor: "ffmpeg", motivo: null, usoEquivalente: true, explicito: false };
  return { operacion: op, motor: null, motivo: `«${info.etiqueta}» necesita Remotion, que no está disponible: ${porQue} No se sustituye por ffmpeg porque la calidad no sería la misma.`, usoEquivalente: false, explicito: false };
}

/** Operación principal de cada herramienta de Motion cuando se renderiza con Remotion. null = la herramienta no tiene versión Remotion. */
export const OPERACION_DE_HERRAMIENTA: Record<"historias" | "publicidad" | "creativa", Operacion | null> = {
  historias: null,
  publicidad: "composicion-capas",
  creativa: "animacion-tipografica",
};

/**
 * Motor de una herramienta según lo pedido: "ffmpeg" (por defecto, el render actual), "remotion" (sin Remotion → no disponible,
 * nunca se cambia a ffmpeg) o "auto" (lo decide la tabla de operaciones).
 */
export function motorDeHerramienta(herramienta: "historias" | "publicidad" | "creativa", pedido: MotorPedido, disp: DisponibilidadMotores, tabla: TablaOperaciones = OPERACIONES): DecisionMotor {
  const op = OPERACION_DE_HERRAMIENTA[herramienta];
  if (pedido === "ffmpeg") return { operacion: op ?? "concatenar", motor: "ffmpeg", motivo: null, usoEquivalente: false, explicito: true };
  if (op === null) {
    if (pedido === "remotion") return { operacion: "concatenar", motor: null, motivo: "Historias animadas aún no tiene versión con Remotion; usa el motor ffmpeg.", usoEquivalente: false, explicito: true };
    return { operacion: "concatenar", motor: "ffmpeg", motivo: null, usoEquivalente: false, explicito: false };
  }
  if (pedido === "remotion") {
    if (disp.remotion) return { operacion: op, motor: "remotion", motivo: null, usoEquivalente: false, explicito: true };
    return { operacion: op, motor: null, motivo: `Remotion no está disponible: ${disp.motivoRemotion || "no está instalado."} No se sustituye por ffmpeg sin tu permiso: elige el motor ffmpeg si quieres el render actual.`, usoEquivalente: false, explicito: true };
  }
  return decidirMotor(op, disp, tabla);
}

/**
 * Motor del estilo «Doodle 2D» de Historias animadas. El dibujo es un SVG único: Remotion (Chromium) y ffmpeg (librsvg) lo
 * rasterizan igual, así que ffmpeg es un equivalente real de la operación «composicion-capas» para este estilo.
 * - "ffmpeg": ffmpeg (elección explícita).  - "remotion": Remotion o NO disponible con el motivo (nunca se cambia sin permiso).
 * - "auto": Remotion si está; si no, ffmpeg DECLARÁNDOLO (`usoEquivalente` y `motivo` dicen qué se usa y por qué).
 */
export function motorDoodle(pedido: MotorPedido, disp: DisponibilidadMotores): DecisionMotor {
  const op: Operacion = "composicion-capas";
  if (pedido === "ffmpeg") return { operacion: op, motor: "ffmpeg", motivo: null, usoEquivalente: false, explicito: true };
  if (disp.remotion) return { operacion: op, motor: "remotion", motivo: null, usoEquivalente: false, explicito: pedido === "remotion" };
  const porQue = disp.motivoRemotion || "Remotion no está instalado.";
  if (pedido === "remotion") return { operacion: op, motor: null, motivo: `Remotion no está disponible: ${porQue} No se sustituye por ffmpeg sin tu permiso: elige el motor ffmpeg o automático.`, usoEquivalente: false, explicito: true };
  return { operacion: op, motor: "ffmpeg", motivo: `Remotion no está disponible (${porQue}); se usa ffmpeg con librsvg, que dibuja el mismo SVG del estilo Doodle.`, usoEquivalente: true, explicito: false };
}

/**
 * Motor del montaje «Unir imágenes y crear video» (Secuencia cinematográfica). La composición `SecuenciaFotos` de Remotion y el
 * render con ffmpeg (zoompan + xfade) dan el mismo resultado de montaje, así que ffmpeg es un equivalente real de «composicion-capas».
 * - "ffmpeg": ffmpeg (elección explícita).  - "remotion": Remotion o NO disponible con el motivo (nunca se cambia sin permiso).
 * - "auto": Remotion si está; si no, ffmpeg DECLARÁNDOLO (`usoEquivalente` y `motivo`).
 */
export function motorSecuencia(pedido: MotorPedido, disp: DisponibilidadMotores): DecisionMotor {
  const op: Operacion = "composicion-capas";
  if (pedido === "ffmpeg") return { operacion: op, motor: "ffmpeg", motivo: null, usoEquivalente: false, explicito: true };
  if (disp.remotion) return { operacion: op, motor: "remotion", motivo: null, usoEquivalente: false, explicito: pedido === "remotion" };
  const porQue = disp.motivoRemotion || "Remotion no está instalado.";
  if (pedido === "remotion") return { operacion: op, motor: null, motivo: `Remotion no está disponible: ${porQue} No se sustituye por ffmpeg sin tu permiso: elige el motor ffmpeg o automático.`, usoEquivalente: false, explicito: true };
  return { operacion: op, motor: "ffmpeg", motivo: `Remotion no está disponible (${porQue}); se usa ffmpeg (zoompan + xfade), que produce el mismo montaje.`, usoEquivalente: true, explicito: false };
}
