/*
 * Secuencia cinematográfica · «Unir imágenes y crear video» (bloque S2). Contrato del plan de montaje y su validación.
 * Contrato: docs/lab/secuencia/CONTRATO_SECUENCIA.md. Parámetros y límites: docs/lab/secuencia/MONTAJE.md.
 *
 * Honestidad declarada en el propio plan:
 *  - NO existe síntesis de voz (TTS): la «narración» es SIEMPRE un archivo de audio subido por el usuario.
 *  - «parallax» NO tiene capa de primer plano (no hay segmentación): se hace un zoom diferencial con deriva y se declara en el informe.
 * `validarPlanMontaje` es estricta: lista cerrada de campos, números finitos y acotados, ids seguros, sin duplicados.
 */

export const TRANSICIONES_MONTAJE = ["corte", "fundido", "fundido-negro"] as const;
export const MOVIMIENTOS_MONTAJE = ["ninguno", "zoom", "paneo-h", "paneo-v", "parallax"] as const;
export const COLORES_MONTAJE = ["ninguno", "uniforme"] as const;
export const RESOLUCIONES_MONTAJE = ["720p", "1080p", "4k"] as const;
export const ASPECTOS_MONTAJE = ["16:9", "9:16", "1:1"] as const;
export const FPS_MONTAJE = [24, 25, 30, 60] as const;
export const MOTORES_MONTAJE = ["auto", "ffmpeg", "remotion"] as const;

export type TransicionMontaje = (typeof TRANSICIONES_MONTAJE)[number];
export type MovimientoMontaje = (typeof MOVIMIENTOS_MONTAJE)[number];
export type ColorMontaje = (typeof COLORES_MONTAJE)[number];
export type ResolucionMontaje = (typeof RESOLUCIONES_MONTAJE)[number];
export type AspectoMontaje = (typeof ASPECTOS_MONTAJE)[number];
export type FpsMontaje = (typeof FPS_MONTAJE)[number];
export type MotorMontaje = (typeof MOTORES_MONTAJE)[number];

export interface EscenaMontaje {
  escenaId: string;
  /** Segundos que dura la escena. Ausente = `duracionGeneralS`. */
  duracionS?: number;
}

export interface AudioMontaje {
  /** Id de un archivo de audio SUBIDO por el usuario (carpeta de subidas). */
  subidaId: string;
  /** Recorte del audio original, en segundos. `finS` ausente/null = hasta donde dure el vídeo. */
  inicioS: number;
  finS?: number | null;
  /** 0 – 1,5 (1 = nivel original). */
  volumen: number;
  fundidoEntradaS: number;
  fundidoSalidaS: number;
  /** Alinear los cortes entre escenas a los pulsos detectados en el audio (solo si se detecta ritmo fiable). */
  cortesAlRitmo: boolean;
}

export interface NarracionMontaje {
  /** Archivo de audio SUBIDO (no hay TTS). Suena desde el segundo 0. */
  subidaId: string;
  volumen: number;
}

export interface SubtituloMontaje { escenaId: string; texto: string }

export interface PlanMontaje {
  /** El orden del array ES el orden del montaje (reordenar = reordenar el array). */
  escenas: EscenaMontaje[];
  /** Duración por defecto de cada foto. */
  duracionGeneralS: number;
  /** Si se indica, las duraciones se reparten proporcionalmente para sumar exactamente esto. */
  duracionTotalS?: number;
  transicion: TransicionMontaje;
  /** Duración de cada fundido (se acota a la mitad de la escena más corta). */
  transicionS: number;
  movimiento: MovimientoMontaje;
  /** 0 – 1: fuerza del zoom/paneo. */
  intensidadMovimiento: number;
  color: ColorMontaje;
  audio?: AudioMontaje;
  narracion?: NarracionMontaje;
  subtitulos?: SubtituloMontaje[];
  /** Borrador de baja resolución (lado corto 360 px, calidad reducida): solo para revisar. */
  vistaPrevia: boolean;
  resolucion: ResolucionMontaje;
  aspecto: AspectoMontaje;
  fps: FpsMontaje;
  motor: MotorMontaje;
}

export const LIMITES_MONTAJE = {
  escenas: 60,
  duracionEscenaS: [0.5, 60] as const,
  duracionTotalS: [1, 600] as const,
  transicionS: [0.1, 3] as const,
  audioMaxS: 6 * 3600,
  fundidoS: 30,
  volumen: [0, 1.5] as const,
  subtituloCaracteres: 200,
} as const;

export const ID_SEGURO = /^[\w-]{1,64}$/;
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

const CAMPOS_PLAN = ["escenas", "duracionGeneralS", "duracionTotalS", "transicion", "transicionS", "movimiento", "intensidadMovimiento", "color", "audio", "narracion", "subtitulos", "vistaPrevia", "resolucion", "aspecto", "fps", "motor"];
const CAMPOS_ESCENA = ["escenaId", "duracionS"];
const CAMPOS_AUDIO = ["subidaId", "inicioS", "finS", "volumen", "fundidoEntradaS", "fundidoSalidaS", "cortesAlRitmo"];
const CAMPOS_NARRACION = ["subidaId", "volumen"];
const CAMPOS_SUBTITULO = ["escenaId", "texto"];

const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Dimensiones de salida (siempre pares, H.264 yuv420p). La vista previa usa lado corto 360. */
export function dimensionesMontaje(resolucion: ResolucionMontaje, aspecto: AspectoMontaje, vistaPrevia = false): { ancho: number; alto: number } {
  const lado = vistaPrevia ? 360 : resolucion === "720p" ? 720 : resolucion === "1080p" ? 1080 : 2160;
  if (aspecto === "1:1") return { ancho: lado, alto: lado };
  const largo = Math.round((lado * 16) / 9 / 2) * 2;
  return aspecto === "16:9" ? { ancho: largo, alto: lado } : { ancho: lado, alto: largo };
}

/**
 * Valida y normaliza un plan (rellena los valores por omisión de los campos opcionales). Estricta: campos desconocidos,
 * tipos erróneos, números no finitos o fuera de rango, ids inseguros o repetidos y subtítulos huérfanos producen problemas.
 * `problemas` vacío = válido y `plan` trae la versión normalizada.
 */
export function validarPlanMontaje(x: unknown): { problemas: string[]; plan?: PlanMontaje } {
  const p: string[] = [];
  if (!obj(x)) return { problemas: ["El plan de montaje debe ser un objeto."] };
  for (const k of Object.keys(x)) if (!CAMPOS_PLAN.includes(k)) p.push(`Campo no permitido en el plan: «${k}».`);

  const L = LIMITES_MONTAJE;
  const rango = (v: unknown, nombre: string, [min, max]: readonly [number, number]): v is number => {
    if (!num(v) || v < min || v > max) { p.push(`«${nombre}» debe ser un número entre ${min} y ${max}.`); return false; }
    return true;
  };
  const lista = <T extends string | number>(v: unknown, nombre: string, validos: readonly T[], porDefecto: T): T => {
    if (v === undefined) return porDefecto;
    if (!validos.includes(v as T)) { p.push(`«${nombre}» debe ser uno de: ${validos.join(", ")}.`); return porDefecto; }
    return v as T;
  };

  // duración general
  const duracionGeneralS = x.duracionGeneralS;
  rango(duracionGeneralS, "duracionGeneralS", L.duracionEscenaS);

  // escenas
  const escenas: EscenaMontaje[] = [];
  if (!Array.isArray(x.escenas) || x.escenas.length < 1) p.push("«escenas» debe ser una lista con al menos una escena.");
  else if (x.escenas.length > L.escenas) p.push(`«escenas» admite como máximo ${L.escenas} escenas.`);
  else {
    const vistos = new Set<string>();
    x.escenas.forEach((e, i) => {
      if (!obj(e)) { p.push(`La escena ${i + 1} debe ser un objeto.`); return; }
      for (const k of Object.keys(e)) if (!CAMPOS_ESCENA.includes(k)) p.push(`Campo no permitido en la escena ${i + 1}: «${k}».`);
      if (typeof e.escenaId !== "string" || !ID_SEGURO.test(e.escenaId)) { p.push(`La escena ${i + 1} tiene un escenaId no válido.`); return; }
      if (vistos.has(e.escenaId)) p.push(`La escena «${e.escenaId}» aparece repetida (duplícala en el editor para usarla dos veces).`);
      vistos.add(e.escenaId);
      if (e.duracionS !== undefined && !rango(e.duracionS, `escenas[${i}].duracionS`, L.duracionEscenaS)) return;
      escenas.push({ escenaId: e.escenaId, ...(e.duracionS !== undefined ? { duracionS: e.duracionS as number } : {}) });
    });
  }

  // total objetivo
  let duracionTotalS: number | undefined;
  if (x.duracionTotalS !== undefined && x.duracionTotalS !== null) { if (rango(x.duracionTotalS, "duracionTotalS", L.duracionTotalS)) duracionTotalS = x.duracionTotalS; }

  const transicion = lista(x.transicion, "transicion", TRANSICIONES_MONTAJE, "fundido");
  const movimiento = lista(x.movimiento, "movimiento", MOVIMIENTOS_MONTAJE, "zoom");
  const color = lista(x.color, "color", COLORES_MONTAJE, "ninguno");
  const resolucion = lista(x.resolucion, "resolucion", RESOLUCIONES_MONTAJE, "1080p");
  const aspecto = lista(x.aspecto, "aspecto", ASPECTOS_MONTAJE, "16:9");
  const fps = lista(x.fps, "fps", FPS_MONTAJE, 30 as FpsMontaje);
  const motor = lista(x.motor, "motor", MOTORES_MONTAJE, "auto");

  let transicionS = 0.6;
  if (x.transicionS !== undefined) { if (rango(x.transicionS, "transicionS", L.transicionS)) transicionS = x.transicionS; }
  let intensidadMovimiento = 0.5;
  if (x.intensidadMovimiento !== undefined) { if (rango(x.intensidadMovimiento, "intensidadMovimiento", [0, 1])) intensidadMovimiento = x.intensidadMovimiento; }
  let vistaPrevia = false;
  if (x.vistaPrevia !== undefined) { if (typeof x.vistaPrevia !== "boolean") p.push("«vistaPrevia» debe ser verdadero o falso."); else vistaPrevia = x.vistaPrevia; }

  // audio
  let audio: AudioMontaje | undefined;
  if (x.audio !== undefined && x.audio !== null) {
    const a = x.audio;
    if (!obj(a)) p.push("«audio» debe ser un objeto.");
    else {
      for (const k of Object.keys(a)) if (!CAMPOS_AUDIO.includes(k)) p.push(`Campo no permitido en «audio»: «${k}».`);
      if (typeof a.subidaId !== "string" || !ID_SEGURO.test(a.subidaId)) p.push("«audio.subidaId» no es un id válido.");
      const inicioS = a.inicioS === undefined ? 0 : a.inicioS;
      const okIni = rango(inicioS, "audio.inicioS", [0, L.audioMaxS]);
      let finS: number | null = null;
      let okFin = true;
      if (a.finS !== undefined && a.finS !== null) {
        okFin = rango(a.finS, "audio.finS", [0, L.audioMaxS]);
        if (okFin) finS = a.finS as number;
        if (okFin && okIni && (a.finS as number) <= (inicioS as number)) { p.push("«audio.finS» debe ser mayor que «audio.inicioS»."); okFin = false; }
      }
      const volumen = a.volumen === undefined ? 1 : a.volumen;
      rango(volumen, "audio.volumen", L.volumen);
      const fe = a.fundidoEntradaS === undefined ? 0 : a.fundidoEntradaS;
      const fs = a.fundidoSalidaS === undefined ? 0 : a.fundidoSalidaS;
      rango(fe, "audio.fundidoEntradaS", [0, L.fundidoS]);
      rango(fs, "audio.fundidoSalidaS", [0, L.fundidoS]);
      if (num(fe) && num(fs) && finS !== null && okIni && okFin && fe + fs > finS - (inicioS as number) + 1e-9) p.push("Los fundidos de entrada y salida suman más que el tramo de audio recortado.");
      if (a.cortesAlRitmo !== undefined && typeof a.cortesAlRitmo !== "boolean") p.push("«audio.cortesAlRitmo» debe ser verdadero o falso.");
      if (typeof a.subidaId === "string" && ID_SEGURO.test(a.subidaId) && okIni && okFin && num(volumen) && num(fe) && num(fs)) {
        audio = { subidaId: a.subidaId, inicioS: inicioS as number, finS, volumen, fundidoEntradaS: fe, fundidoSalidaS: fs, cortesAlRitmo: a.cortesAlRitmo === true };
      }
    }
  }

  // narración
  let narracion: NarracionMontaje | undefined;
  if (x.narracion !== undefined && x.narracion !== null) {
    const n = x.narracion;
    if (!obj(n)) p.push("«narracion» debe ser un objeto (archivo de audio subido; no hay síntesis de voz).");
    else {
      for (const k of Object.keys(n)) if (!CAMPOS_NARRACION.includes(k)) p.push(`Campo no permitido en «narracion»: «${k}».`);
      if (typeof n.subidaId !== "string" || !ID_SEGURO.test(n.subidaId)) p.push("«narracion.subidaId» no es un id válido.");
      const volumen = n.volumen === undefined ? 1 : n.volumen;
      if (rango(volumen, "narracion.volumen", L.volumen) && typeof n.subidaId === "string" && ID_SEGURO.test(n.subidaId)) narracion = { subidaId: n.subidaId, volumen };
    }
  }

  // subtítulos
  let subtitulos: SubtituloMontaje[] | undefined;
  if (x.subtitulos !== undefined && x.subtitulos !== null) {
    if (!Array.isArray(x.subtitulos)) p.push("«subtitulos» debe ser una lista.");
    else if (x.subtitulos.length > L.escenas) p.push(`«subtitulos» admite como máximo ${L.escenas} elementos.`);
    else {
      const ids = new Set(escenas.map((e) => e.escenaId));
      const vistos = new Set<string>();
      const out: SubtituloMontaje[] = [];
      x.subtitulos.forEach((s, i) => {
        if (!obj(s)) { p.push(`El subtítulo ${i + 1} debe ser un objeto.`); return; }
        for (const k of Object.keys(s)) if (!CAMPOS_SUBTITULO.includes(k)) p.push(`Campo no permitido en el subtítulo ${i + 1}: «${k}».`);
        if (typeof s.escenaId !== "string" || !ID_SEGURO.test(s.escenaId)) { p.push(`El subtítulo ${i + 1} tiene un escenaId no válido.`); return; }
        if (escenas.length && !ids.has(s.escenaId)) p.push(`El subtítulo ${i + 1} apunta a una escena que no está en el montaje («${s.escenaId}»).`);
        if (vistos.has(s.escenaId)) p.push(`Hay dos subtítulos para la escena «${s.escenaId}».`);
        vistos.add(s.escenaId);
        if (typeof s.texto !== "string") { p.push(`El texto del subtítulo ${i + 1} debe ser texto.`); return; }
        if (CONTROL.test(s.texto)) p.push(`El subtítulo ${i + 1} contiene caracteres de control.`);
        if (s.texto.length > L.subtituloCaracteres) p.push(`El subtítulo ${i + 1} supera ${L.subtituloCaracteres} caracteres.`);
        if (s.texto.trim()) out.push({ escenaId: s.escenaId, texto: s.texto.normalize("NFC").trim() });
      });
      subtitulos = out;
    }
  }

  if (p.length) return { problemas: p };
  const plan: PlanMontaje = {
    escenas, duracionGeneralS: duracionGeneralS as number, ...(duracionTotalS !== undefined ? { duracionTotalS } : {}),
    transicion, transicionS, movimiento, intensidadMovimiento, color,
    ...(audio ? { audio } : {}), ...(narracion ? { narracion } : {}), ...(subtitulos && subtitulos.length ? { subtitulos } : {}),
    vistaPrevia, resolucion, aspecto, fps, motor,
  };
  return { problemas: [], plan };
}

/** Como `validarPlanMontaje` pero lanza un Error en español con todos los problemas (para `Ejecutor.validar`). */
export function exigirPlanMontaje(x: unknown): PlanMontaje {
  const v = validarPlanMontaje(x);
  if (!v.plan) throw new Error(`El plan de montaje no es válido: ${v.problemas.join(" ")}`);
  return v.plan;
}
