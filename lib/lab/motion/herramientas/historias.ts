/*
 * Fase 13 (herramientas): «Historias animadas» (capacidad `historias-animadas`).
 *
 * Qué hace: contrato de entrada validado (personajes, narrador, escenas con líneas de diálogo), plantillas
 * (cuento, noche, aventura) y constructor `construirHistoria` que produce (a) un `ProyectoCapas` renderizable
 * por ./capas.ts (fondo, título de escena animado, etiqueta del hablante, formas decorativas, subtítulos ASS
 * con karaoke opcional y transiciones entre escenas), (b) el `MotionProject` equivalente del motor
 * (../escenas.ts) y (c) el contrato de pistas de voz.
 *
 * Voces: NO hay TTS aquí. Cada línea genera una `PistaVoz` con estado "pendiente-de-tts" y duración
 * ESTIMADA por caracteres (cps según plantilla); si el llamador aporta `archivoVoz` + `duracionSec` reales la
 * pista queda "lista" y manda esa duración. El vídeo resultante NO mezcla las voces (audio en silencio).
 * Integración: al conectar Kokoro/Piper, rellenar `archivo`/`duracionSec` de cada PistaVoz y reconstruir;
 * persistir con el almacén de Nexusjutsu. Falta verificar: audio sincronizado con voz real, personajes ilustrados.
 */
import { FORMAT_RESOLUTIONS, validateMotionProject } from "../escenas.ts";
import type { MotionFormat, MotionProject, MotionScene } from "../escenas.ts";
import { buildAss } from "../subtitulos.ts";
import type { AssAnimation, Cue } from "../subtitulos.ts";
import { obtenerPaleta } from "./paletas.ts";
import { ajustarTexto } from "./texto.ts";
import { TRANSICIONES, validarProyectoCapas, comprobarTextoDentro } from "./capas.ts";
import type { Capa, EscenaCapas, ProyectoCapas, TipoTransicion } from "./capas.ts";

export const NARRADOR = "narrador";

export interface Personaje { id: string; nombre: string; color?: string; voz?: string }
export interface LineaHistoria { personaje: string; texto: string; duracionSec?: number; archivoVoz?: string }
export interface EscenaHistoria {
  id?: string;
  titulo?: string;
  fondo?: { desde: string; hasta?: string };
  lineas: LineaHistoria[];
  pausaFinalSec?: number;
}
export type IdPlantillaHistoria = "cuento" | "noche" | "aventura";
export interface EntradaHistoria {
  titulo: string;
  formato?: MotionFormat;
  fps?: number;
  plantilla?: IdPlantillaHistoria;
  personajes: Personaje[];
  escenas: EscenaHistoria[];
  narradorVoz?: string;
  subtitulos?: AssAnimation;
  transicion?: TipoTransicion;
  transicionSec?: number;
}

export interface PlantillaHistoria {
  id: IdPlantillaHistoria;
  nombre: string;
  paleta: string;
  /** Caracteres hablados por segundo (ritmo). */
  cps: number;
  pausaEntreLineasSec: number;
  transicion: TipoTransicion;
  subtitulos: AssAnimation;
}

export const PLANTILLAS_HISTORIA: Record<IdPlantillaHistoria, PlantillaHistoria> = {
  cuento: { id: "cuento", nombre: "Cuento tranquilo", paleta: "cuento", cps: 13, pausaEntreLineasSec: 0.25, transicion: "fundido", subtitulos: "fundido" },
  noche: { id: "noche", nombre: "Noche de misterio", paleta: "neon", cps: 12, pausaEntreLineasSec: 0.35, transicion: "disolver", subtitulos: "fundido" },
  aventura: { id: "aventura", nombre: "Aventura dinámica", paleta: "bosque", cps: 16, pausaEntreLineasSec: 0.15, transicion: "deslizar", subtitulos: "karaoke" },
};

export type EstadoPista = "pendiente-de-tts" | "lista";
/** Contrato de la pista de voz de una línea (el TTS real la rellenará). */
export interface PistaVoz {
  id: string;
  escenaId: string;
  personajeId: string;
  personaje: string;
  voz: string;
  texto: string;
  /** Inicio dentro de la escena (s). */
  inicioSec: number;
  duracionSec: number;
  /** "estimada" = por caracteres; "real" = aportada con archivoVoz. */
  duracionOrigen: "estimada" | "real";
  estado: EstadoPista;
  archivo?: string;
}

export const VOZ_PENDIENTE = "pendiente-tts";
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ID_RE = /^[A-Za-z0-9_-]+$/;

/** Duración estimada de una línea hablada: caracteres / cps, con mínimo de 1 s. */
export function estimarDuracionVoz(texto: string, cps: number): number {
  const chars = Array.from(texto.trim()).length;
  return Math.max(1, Math.round((chars / cps + 0.3) * 100) / 100);
}

export function validarEntradaHistoria(e: EntradaHistoria): string[] {
  const p: string[] = [];
  if (!e.titulo?.trim()) p.push("La historia necesita un título.");
  if (e.formato !== undefined && !(e.formato in FORMAT_RESOLUTIONS)) p.push(`Formato no admitido: ${e.formato} (use 9:16, 16:9 o 1:1).`);
  if (e.plantilla !== undefined && !(e.plantilla in PLANTILLAS_HISTORIA)) p.push(`Plantilla desconocida: ${e.plantilla}. Opciones: ${Object.keys(PLANTILLAS_HISTORIA).join(", ")}.`);
  if (e.transicion !== undefined && !TRANSICIONES.includes(e.transicion)) p.push(`Transición desconocida: ${e.transicion}.`);
  if (e.fps !== undefined && !(e.fps >= 1 && e.fps <= 120)) p.push("Los fotogramas por segundo deben estar entre 1 y 120.");
  if (e.subtitulos !== undefined && !["ninguna", "fundido", "karaoke"].includes(e.subtitulos)) p.push(`Estilo de subtítulos desconocido: ${e.subtitulos}.`);
  const ids = new Set<string>([NARRADOR]);
  (e.personajes ?? []).forEach((c, i) => {
    if (!ID_RE.test(c.id ?? "")) p.push(`Personaje ${i + 1}: el identificador solo admite letras, números, guion y guion bajo.`);
    else if (ids.has(c.id)) p.push(`Personaje ${i + 1}: identificador repetido o reservado (${c.id}).`);
    ids.add(c.id);
    if (!c.nombre?.trim()) p.push(`Personaje ${i + 1}: falta el nombre.`);
    if (c.color !== undefined && !COLOR_RE.test(c.color)) p.push(`Personaje ${i + 1}: el color debe ser #RRGGBB.`);
  });
  if (!e.escenas?.length) p.push("La historia necesita al menos una escena.");
  const escIds = new Set<string>();
  (e.escenas ?? []).forEach((s, i) => {
    const n = i + 1;
    if (s.id !== undefined) {
      if (!ID_RE.test(s.id)) p.push(`Escena ${n}: el identificador solo admite letras, números, guion y guion bajo.`);
      if (escIds.has(s.id)) p.push(`Escena ${n}: identificador repetido (${s.id}).`);
      escIds.add(s.id);
    }
    if (!s.lineas?.length) p.push(`Escena ${n}: necesita al menos una línea de narración o diálogo.`);
    if (s.fondo && (!COLOR_RE.test(s.fondo.desde) || (s.fondo.hasta !== undefined && !COLOR_RE.test(s.fondo.hasta)))) p.push(`Escena ${n}: los colores de fondo deben ser #RRGGBB.`);
    (s.lineas ?? []).forEach((l, j) => {
      const m = `Escena ${n}, línea ${j + 1}`;
      if (!l.texto?.trim()) p.push(`${m}: falta el texto.`);
      if (!ids.has(l.personaje)) p.push(`${m}: el personaje «${l.personaje}» no existe (use «${NARRADOR}» o un personaje declarado).`);
      if (l.duracionSec !== undefined && !(l.duracionSec > 0)) p.push(`${m}: la duración debe ser mayor que 0 s.`);
      if (l.archivoVoz !== undefined && l.duracionSec === undefined) p.push(`${m}: con archivoVoz hay que indicar también duracionSec (duración real de la voz).`);
    });
  });
  return p;
}

export interface OpcionesHistoria { preview?: boolean }
export interface ResultadoHistoria {
  proyecto: ProyectoCapas;
  motion: MotionProject;
  pistasVoz: PistaVoz[];
  avisos: string[];
  duracionSec: number;
}

export function construirHistoria(e: EntradaHistoria, opts: OpcionesHistoria = {}): ResultadoHistoria {
  const problemas = validarEntradaHistoria(e);
  if (problemas.length) throw new Error(`La historia no es válida: ${problemas.join(" ")}`);
  const pl = PLANTILLAS_HISTORIA[e.plantilla ?? "cuento"];
  const pal = obtenerPaleta(pl.paleta);
  const formato = e.formato ?? "9:16";
  const fps = e.fps ?? 24;
  const res = FORMAT_RESOLUTIONS[formato];
  const size = opts.preview === false ? res.final : res.preview;
  const { width: W, height: H } = size;
  const min = Math.min(W, H);
  const margen = Math.round(W * 0.06);
  const anim = e.subtitulos ?? pl.subtitulos;
  const porId = new Map(e.personajes.map((c) => [c.id, c]));
  const pistasVoz: PistaVoz[] = [];
  const avisos: string[] = ["Voces pendientes de TTS: las duraciones son estimadas por caracteres y el vídeo se genera sin voz."];
  const escenas: EscenaCapas[] = [];
  const motionScenes: MotionScene[] = [];

  e.escenas.forEach((s, i) => {
    const id = s.id ?? `escena-${i + 1}`;
    const intro = s.titulo?.trim() ? 0.9 : 0.3;
    const capas: Capa[] = [];
    // Formas decorativas (ambientación).
    capas.push({ tipo: "forma", forma: "circulo", ancho: min * 0.5, alto: min * 0.5, color: pal.suave, opacidad: 0.25, x: W * (i % 2 ? 0.2 : 0.8), y: H * 0.4, mov: "oscilar", dx: W * 0.05, dy: H * 0.03, periodoSec: 6, inicio: 0, fin: 1e4 });
    capas.push({ tipo: "forma", forma: "circulo", ancho: min * 0.22, alto: min * 0.22, color: pal.acento2, opacidad: 0.3, x: W * 0.5, y: H * 0.45, mov: "orbita", radio: min * 0.12, periodoSec: 8, fase: i, inicio: 0, fin: 1e4 });
    let t = intro;
    const cues: Cue[] = [];
    const dialogos: MotionScene["dialogues"] = [];
    const lineasTimed: { personajeId: string; nombre: string; color: string; texto: string; ini: number; dur: number; l: LineaHistoria; k: number }[] = [];
    s.lineas.forEach((l, k) => {
      const dur = l.duracionSec ?? estimarDuracionVoz(l.texto, pl.cps);
      const c = porId.get(l.personaje);
      lineasTimed.push({ personajeId: l.personaje, nombre: c?.nombre ?? "Narrador", color: c?.color ?? (l.personaje === NARRADOR ? pal.suave : pal.acento), texto: l.texto.trim(), ini: t, dur, l, k });
      t += dur + pl.pausaEntreLineasSec;
    });
    const duracion = Math.round((t - pl.pausaEntreLineasSec + (s.pausaFinalSec ?? 0.5)) * 100) / 100;
    for (const x of lineasTimed) {
      cues.push({ startSec: x.ini, endSec: x.ini + x.dur, text: x.texto });
      const voz = (x.personajeId === NARRADOR ? e.narradorVoz : porId.get(x.personajeId)?.voz) ?? VOZ_PENDIENTE;
      dialogos.push({ character: x.nombre, text: x.texto, voice: voz, startSec: x.ini, durationSec: x.dur });
      pistasVoz.push({ id: `${id}-l${x.k + 1}`, escenaId: id, personajeId: x.personajeId, personaje: x.nombre, voz, texto: x.texto, inicioSec: x.ini, duracionSec: x.dur, duracionOrigen: x.l.duracionSec !== undefined && x.l.archivoVoz ? "real" : "estimada", estado: x.l.archivoVoz ? "lista" : "pendiente-de-tts", archivo: x.l.archivoVoz });
      const tag = ajustarTexto(x.nombre, W - 2 * margen, { tamanoMax: min * 0.05, tamanoMin: 14, maxLineas: 1 });
      capas.push({ tipo: "texto", lineas: tag.lineas, tamano: tag.tamano, color: x.color, x: W / 2, y: H * 0.66, anim: "aparecer", inicio: x.ini, fin: x.ini + x.dur, entradaSec: 0.2 });
    }
    if (s.titulo?.trim()) {
      const tt = ajustarTexto(s.titulo, W - 2 * margen, { tamanoMax: min * 0.08, tamanoMin: 16, maxLineas: 3 });
      capas.push({ tipo: "texto", lineas: tt.lineas, tamano: tt.tamano, color: pal.texto, x: W / 2, y: H * 0.1, anim: "subir", inicio: 0.1, fin: duracion, entradaSec: 0.6 });
      capas.push({ tipo: "forma", forma: "rect", ancho: Math.min(tt.ancho, W - 2 * margen) * 0.5, alto: Math.max(4, min * 0.008), color: pal.acento, opacidad: 1, x: W / 2, y: H * 0.1 + tt.lineas.length * tt.tamano * 1.25 + min * 0.02, mov: "pulso", amp: 0.15, periodoSec: 2, inicio: 0.3, fin: duracion });
    }
    const fondo = s.fondo ?? (i % 2 ? { desde: pal.fondoHasta, hasta: pal.fondoDesde } : { desde: pal.fondoDesde, hasta: pal.fondoHasta });
    escenas.push({
      id, duracionSec: duracion, fondo, capas,
      ass: anim === "ninguna" && cues.length === 0 ? undefined : buildAss(cues, { width: W, height: H, animation: anim, fontName: "DejaVu Sans", fontSize: Math.round(min / 16) }),
    });
    motionScenes.push({ id, durationSec: duracion, onScreenText: s.titulo ?? "", dialogues: dialogos, effects: anim === "karaoke" ? ["karaoke"] : anim === "fundido" ? ["fundido"] : [], background: { from: fondo.desde, to: fondo.hasta } });
  });

  const proyecto: ProyectoCapas = {
    area: "historias", titulo: e.titulo.trim(), formato, fps, size,
    zonaSegura: { izq: margen, der: margen, arriba: Math.round(H * 0.04), abajo: Math.round(H * 0.04) },
    escenas, transicion: { tipo: e.transicion ?? pl.transicion, duracionSec: e.transicionSec ?? 0.5 },
  };
  const motion: MotionProject = { id: `historia-${e.titulo.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "sin-titulo"}`, area: "historias", title: e.titulo.trim(), format: formato, fps, scenes: motionScenes };
  const malo = [...validarProyectoCapas(proyecto), ...validateMotionProject(motion), ...comprobarTextoDentro(proyecto)];
  if (malo.length) throw new Error(`No se pudo construir la historia: ${malo.join(" ")}`);
  return { proyecto, motion, pistasVoz, avisos, duracionSec: escenas.reduce((a, s) => a + s.duracionSec, 0) };
}
