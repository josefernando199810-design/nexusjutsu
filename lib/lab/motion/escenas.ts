/*
 * Fase 13: contrato de proyecto de motion graphics (Historias animadas, Publicidad animada,
 * Animación creativa).
 *
 * Qué hace: tipos del guion por escenas (duración, texto en pantalla, diálogos con personaje/texto/voz,
 * música, efectos, fondo), formatos 9:16 / 16:9 / 1:1 con resoluciones, validación en español,
 * reparto de tiempos de diálogo y edición inmutable por escenas (añadir, actualizar, mover, borrar).
 *
 * Integración: módulo puro. Debe persistirse con el almacén de Nexusjutsu; la voz (Kokoro/Piper) y la
 * transcripción (Whisper) NO están conectadas aquí: el campo `voice` es solo un identificador.
 * Falta verificar: cómo encaja con la interfaz y con la cola real; el campo `effects` es texto libre
 * que render.ts solo interpreta en parte (ver EFFECTS_SUPPORTED).
 */
export type MotionArea = "historias" | "publicidad" | "animacion";
export const MOTION_AREAS: Record<MotionArea, string> = {
  historias: "Historias animadas",
  publicidad: "Publicidad animada",
  animacion: "Animación creativa",
};

export type MotionFormat = "9:16" | "16:9" | "1:1";
export interface Resolution { width: number; height: number }
export const FORMAT_RESOLUTIONS: Record<MotionFormat, { final: Resolution; preview: Resolution }> = {
  "9:16": { final: { width: 1080, height: 1920 }, preview: { width: 540, height: 960 } },
  "16:9": { final: { width: 1920, height: 1080 }, preview: { width: 960, height: 540 } },
  "1:1": { final: { width: 1080, height: 1080 }, preview: { width: 540, height: 540 } },
};

export interface DialogueLine {
  character: string;
  text: string;
  /** Identificador de voz (p. ej. de Kokoro/Piper); no se sintetiza aquí. */
  voice: string;
  /** Inicio dentro de la escena (s). Si falta, layoutDialogues lo reparte. */
  startSec?: number;
  durationSec?: number;
}

export interface MotionScene {
  id: string;
  durationSec: number;
  /** Texto en pantalla (título animado). */
  onScreenText: string;
  dialogues: DialogueLine[];
  music?: { track: string; volume: number };
  /** Efectos pedidos (etiquetas). */
  effects: string[];
  background: { from: string; to?: string };
}

export const EFFECTS_SUPPORTED = ["fundido", "desplazamiento", "karaoke"] as const;

export interface MotionProject {
  id: string;
  area: MotionArea;
  title: string;
  format: MotionFormat;
  fps: number;
  scenes: MotionScene[];
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function validateMotionProject(p: MotionProject): string[] {
  const problems: string[] = [];
  if (!p.title.trim()) problems.push("El proyecto necesita un título.");
  if (!(p.area in MOTION_AREAS)) problems.push(`Área desconocida: ${p.area}.`);
  if (!(p.format in FORMAT_RESOLUTIONS)) problems.push(`Formato no admitido: ${p.format} (use 9:16, 16:9 o 1:1).`);
  if (!Number.isFinite(p.fps) || p.fps < 1 || p.fps > 120) problems.push("Los fotogramas por segundo deben estar entre 1 y 120.");
  if (p.scenes.length === 0) problems.push("El proyecto no tiene escenas.");
  const ids = new Set<string>();
  p.scenes.forEach((s, i) => {
    const n = i + 1;
    if (!/^[A-Za-z0-9_-]+$/.test(s.id)) problems.push(`Escena ${n}: el identificador solo admite letras, números, guion y guion bajo.`);
    if (ids.has(s.id)) problems.push(`Escena ${n}: identificador repetido (${s.id}).`);
    ids.add(s.id);
    if (!Number.isFinite(s.durationSec) || s.durationSec <= 0) problems.push(`Escena ${n}: la duración debe ser mayor que 0 s.`);
    if (!COLOR_RE.test(s.background.from) || (s.background.to !== undefined && !COLOR_RE.test(s.background.to))) {
      problems.push(`Escena ${n}: los colores de fondo deben ser #RRGGBB.`);
    }
    if (s.music && !(s.music.volume >= 0 && s.music.volume <= 1)) problems.push(`Escena ${n}: el volumen de la música debe estar entre 0 y 1.`);
    s.dialogues.forEach((d, j) => {
      if (!d.character.trim() || !d.text.trim()) problems.push(`Escena ${n}, diálogo ${j + 1}: faltan personaje o texto.`);
      if (!d.voice.trim()) problems.push(`Escena ${n}, diálogo ${j + 1}: falta la voz.`);
      if (d.startSec !== undefined && d.durationSec !== undefined && d.startSec + d.durationSec > s.durationSec + 1e-9) {
        problems.push(`Escena ${n}, diálogo ${j + 1}: termina después de la escena.`);
      }
    });
  });
  return problems;
}

export function projectDuration(p: MotionProject): number {
  return p.scenes.reduce((a, s) => a + s.durationSec, 0);
}

/** Inicio global (s) de cada escena. */
export function sceneOffsets(p: MotionProject): number[] {
  let t = 0;
  return p.scenes.map((s) => { const o = t; t += s.durationSec; return o; });
}

export interface TimedDialogue extends DialogueLine { startSec: number; durationSec: number }

/**
 * Tiempos de diálogo dentro de la escena. Respeta los explícitos; reparte el resto por nº de palabras
 * (con un mínimo por línea), en orden, dentro del hueco disponible [0.2 s, duración - 0.2 s]. Si lo
 * pedido no cabe, se escala proporcionalmente.
 */
export function layoutDialogues(scene: MotionScene): TimedDialogue[] {
  const margin = Math.min(0.2, scene.durationSec / 10);
  const avail = Math.max(0.1, scene.durationSec - 2 * margin);
  const words = (t: string) => Math.max(1, t.trim().split(/\s+/).length);
  const want = scene.dialogues.map((d) => d.durationSec ?? Math.max(0.8, words(d.text) / 2.5));
  const sum = want.reduce((a, b) => a + b, 0);
  const k = sum > avail ? avail / sum : 1;
  let t = margin;
  return scene.dialogues.map((d, i) => {
    const dur = want[i] * k;
    const start = d.startSec ?? t;
    t = Math.max(t, start + dur);
    return { ...d, startSec: start, durationSec: dur };
  });
}

/* ---------- Edición por escenas (inmutable) ---------- */

function find(p: MotionProject, id: string): number {
  const i = p.scenes.findIndex((s) => s.id === id);
  if (i < 0) throw new Error(`Escena desconocida: ${id}.`);
  return i;
}

export function addScene(p: MotionProject, scene: MotionScene, atIndex = p.scenes.length): MotionProject {
  if (p.scenes.some((s) => s.id === scene.id)) throw new Error(`Ya existe una escena con el identificador ${scene.id}.`);
  const scenes = [...p.scenes];
  scenes.splice(Math.max(0, Math.min(atIndex, scenes.length)), 0, scene);
  return { ...p, scenes };
}

export function updateScene(p: MotionProject, id: string, patch: Partial<Omit<MotionScene, "id">>): MotionProject {
  const i = find(p, id);
  return { ...p, scenes: p.scenes.map((s, j) => (j === i ? { ...s, ...patch } : s)) };
}

export function moveScene(p: MotionProject, id: string, toIndex: number): MotionProject {
  const i = find(p, id);
  const scenes = [...p.scenes];
  const [s] = scenes.splice(i, 1);
  scenes.splice(Math.max(0, Math.min(toIndex, scenes.length)), 0, s);
  return { ...p, scenes };
}

export function removeScene(p: MotionProject, id: string): MotionProject {
  find(p, id);
  if (p.scenes.length === 1) throw new Error("No se puede borrar la única escena del proyecto.");
  return { ...p, scenes: p.scenes.filter((s) => s.id !== id) };
}
