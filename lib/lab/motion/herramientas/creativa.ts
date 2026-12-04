/*
 * Fase 13 (herramientas): «Animación creativa» (capacidad `animacion-creativa`).
 *
 * Qué hace: contrato de entrada validado (palabras o frase, paleta, estilo, BPM opcional), presets
 * (pulso, neón-loop, minimal) y constructor que genera UNA escena con tipografía cinética (cada palabra entra
 * con una animación distinta, rotando por: aparecer, subir, bajar, izquierda, derecha, zoom, rebote) y
 * formas geométricas animadas (círculos y rectángulos con órbita, oscilación y pulso, como sprites lavfi con
 * geq). Con `bpm` el ritmo manda: una palabra cada `palabrasPorPulso` pulsos y los pulsos de las formas
 * usan el periodo del pulso; sin `bpm` el tiempo se reparte a partes iguales. `semilla` hace reproducible
 * la disposición de las formas (PRNG mulberry32).
 *
 * Integración: devuelve un `ProyectoCapas` para ./capas.ts. Falta verificar: sincronía con música real
 * (la mezcla no existe aquí; el audio es silencio), rendimiento con muchas formas en 1080p.
 */
import { FORMAT_RESOLUTIONS } from "../escenas.ts";
import type { MotionFormat } from "../escenas.ts";
import { PALETAS, obtenerPaleta } from "./paletas.ts";
import { ajustarTexto } from "./texto.ts";
import { ANIMS_TEXTO, alturaLinea, comprobarTextoDentro, validarProyectoCapas } from "./capas.ts";
import type { Capa, ProyectoCapas } from "./capas.ts";

export type EstiloCreativo = "cinetica" | "formas" | "mixto";
export type IdPresetCreativo = "pulso" | "neon-loop" | "minimal";
export interface EntradaCreativa {
  /** Palabras en orden; si falta, se usa `frase`. */
  palabras?: string[];
  frase?: string;
  formato?: MotionFormat;
  fps?: number;
  duracionSec?: number;
  paleta?: string;
  estilo?: EstiloCreativo;
  preset?: IdPresetCreativo;
  bpm?: number;
  palabrasPorPulso?: number;
  formasN?: number;
  semilla?: number;
}

export interface PresetCreativo { id: IdPresetCreativo; nombre: string; paleta: string; estilo: EstiloCreativo; bpm?: number; formasN: number; palabrasPorPulso: number }
export const PRESETS_CREATIVA: Record<IdPresetCreativo, PresetCreativo> = {
  pulso: { id: "pulso", nombre: "Pulso rítmico", paleta: "neon", estilo: "mixto", bpm: 120, formasN: 6, palabrasPorPulso: 1 },
  "neon-loop": { id: "neon-loop", nombre: "Neón en bucle", paleta: "oceano", estilo: "formas", formasN: 9, palabrasPorPulso: 2 },
  minimal: { id: "minimal", nombre: "Minimal tipográfico", paleta: "mono", estilo: "cinetica", bpm: 90, formasN: 2, palabrasPorPulso: 1 },
};

export const MAX_PALABRAS = 64;
export const BPM_MIN = 30;
export const BPM_MAX = 240;

export function dividirFrase(frase: string): string[] {
  return frase.trim().split(/\s+/).filter(Boolean);
}

export function validarEntradaCreativa(e: EntradaCreativa): string[] {
  const p: string[] = [];
  const palabras = e.palabras ?? (e.frase ? dividirFrase(e.frase) : []);
  const estilo = e.estilo ?? (e.preset ? PRESETS_CREATIVA[e.preset]?.estilo : undefined) ?? "mixto";
  if (e.preset !== undefined && !(e.preset in PRESETS_CREATIVA)) p.push(`Preset desconocido: ${e.preset}. Opciones: ${Object.keys(PRESETS_CREATIVA).join(", ")}.`);
  if (estilo !== "formas" && palabras.length === 0) p.push("Indique palabras o una frase para la tipografía cinética.");
  if (palabras.length > MAX_PALABRAS) p.push(`Hay demasiadas palabras (máximo ${MAX_PALABRAS}).`);
  if (palabras.some((w) => !w.trim() || w.length > 30)) p.push("Cada palabra debe tener entre 1 y 30 caracteres.");
  if (!["cinetica", "formas", "mixto"].includes(estilo)) p.push(`Estilo desconocido: ${estilo}.`);
  if (e.formato !== undefined && !(e.formato in FORMAT_RESOLUTIONS)) p.push(`Formato no admitido: ${e.formato} (use 9:16, 16:9 o 1:1).`);
  if (e.paleta !== undefined && !(e.paleta in PALETAS)) p.push(`Paleta desconocida: ${e.paleta}. Opciones: ${Object.keys(PALETAS).join(", ")}.`);
  if (e.bpm !== undefined && !(e.bpm >= BPM_MIN && e.bpm <= BPM_MAX)) p.push(`El BPM debe estar entre ${BPM_MIN} y ${BPM_MAX}.`);
  if (e.duracionSec !== undefined && !(e.duracionSec >= 1 && e.duracionSec <= 120)) p.push("La duración debe estar entre 1 y 120 s.");
  if (e.fps !== undefined && !(e.fps >= 1 && e.fps <= 120)) p.push("Los fotogramas por segundo deben estar entre 1 y 120.");
  if (e.palabrasPorPulso !== undefined && !(Number.isInteger(e.palabrasPorPulso) && e.palabrasPorPulso >= 1 && e.palabrasPorPulso <= 8)) p.push("Los pulsos por palabra deben ser un entero entre 1 y 8.");
  if (e.formasN !== undefined && !(Number.isInteger(e.formasN) && e.formasN >= 0 && e.formasN <= 24)) p.push("El número de formas debe ser un entero entre 0 y 24.");
  if (e.semilla !== undefined && !Number.isInteger(e.semilla)) p.push("La semilla debe ser un número entero.");
  return p;
}

/** PRNG determinista (mulberry32). */
export function crearAleatorio(semilla: number): () => number {
  let a = semilla >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface OpcionesCreativa { preview?: boolean }

/** Intervalo (s) entre palabras: por BPM si lo hay; si no, reparto uniforme de la duración. */
export function intervaloPalabra(duracionSec: number, nPalabras: number, bpm: number | undefined, palabrasPorPulso: number): number {
  return bpm ? (60 / bpm) * palabrasPorPulso : duracionSec / Math.max(1, nPalabras);
}

export function construirCreativa(e: EntradaCreativa, opts: OpcionesCreativa = {}): ProyectoCapas {
  const bad = validarEntradaCreativa(e);
  if (bad.length) throw new Error(`La animación no es válida: ${bad.join(" ")}`);
  const pr = e.preset ? PRESETS_CREATIVA[e.preset] : undefined;
  const pal = obtenerPaleta(e.paleta ?? pr?.paleta ?? "neon");
  const estilo = e.estilo ?? pr?.estilo ?? "mixto";
  const bpm = e.bpm ?? pr?.bpm;
  const ppp = e.palabrasPorPulso ?? pr?.palabrasPorPulso ?? 1;
  const formato = e.formato ?? "9:16";
  const res = FORMAT_RESOLUTIONS[formato];
  const size = opts.preview === false ? res.final : res.preview;
  const { width: W, height: H } = size;
  const min = Math.min(W, H);
  const dur = e.duracionSec ?? 4;
  const palabras = e.palabras ?? (e.frase ? dividirFrase(e.frase) : []);
  const rnd = crearAleatorio(e.semilla ?? 1);
  const margen = Math.round(W * 0.06);
  const capas: Capa[] = [];
  const periodo = bpm ? 60 / bpm : 1.5;

  // Formas de fondo (antes del texto para quedar detrás).
  if (estilo !== "cinetica") {
    const n = e.formasN ?? pr?.formasN ?? 6;
    const colores = [pal.acento, pal.acento2, pal.suave];
    for (let i = 0; i < n; i++) {
      const lado = min * (0.12 + rnd() * 0.3);
      const circ = rnd() < 0.55;
      const movs = ["orbita", "oscilar", "pulso"] as const;
      const mov = movs[i % 3];
      capas.push({
        tipo: "forma", forma: circ ? "circulo" : "rect", ancho: lado, alto: circ ? lado : lado * (0.4 + rnd() * 0.6), color: colores[i % 3], opacidad: 0.3 + rnd() * 0.3,
        x: W * (0.15 + rnd() * 0.7), y: H * (0.15 + rnd() * 0.7), mov, radio: min * (0.05 + rnd() * 0.12), dx: W * (0.04 + rnd() * 0.1), dy: H * (0.03 + rnd() * 0.08),
        periodoSec: periodo * (mov === "pulso" ? 1 : 4 + (i % 3)), fase: rnd() * 6.28, amp: 0.25, inicio: 0, fin: dur,
      });
    }
  }

  // Tipografía cinética: una palabra por ventana, animación rotatoria.
  if (estilo !== "formas" && palabras.length > 0) {
    const iv = intervaloPalabra(dur, palabras.length, bpm, ppp);
    const total = Math.max(1, Math.floor((dur + 1e-9) / iv));
    const desfase = Math.floor(rnd() * ANIMS_TEXTO.length);
    for (let i = 0; i < total; i++) {
      const ini = Math.round(i * iv * 1000) / 1000;
      const fin = Math.min(dur, Math.round((i + 1) * iv * 1000) / 1000);
      const palabra = palabras[i % palabras.length];
      const a = ajustarTexto(palabra, W - 2 * margen, { tamanoMax: min * 0.2, tamanoMin: 14, maxLineas: 1 });
      const alto = a.lineas.length * alturaLinea(a.tamano);
      capas.push({
        tipo: "texto", lineas: a.lineas, tamano: a.tamano, color: i % 2 ? pal.acento : pal.texto, x: W / 2, y: Math.round(H / 2 - alto / 2),
        anim: ANIMS_TEXTO[(i + desfase) % ANIMS_TEXTO.length], inicio: ini, fin, entradaSec: Math.min(0.4, iv * 0.6), salidaSec: Math.min(0.1, iv * 0.2),
      });
    }
  }

  const proyecto: ProyectoCapas = {
    area: "animacion", titulo: palabras.slice(0, 4).join(" ") || "Animación creativa", formato, fps: e.fps ?? 25, size,
    zonaSegura: { izq: margen, der: margen, arriba: Math.round(H * 0.04), abajo: Math.round(H * 0.04) },
    escenas: [{ id: "animacion", duracionSec: dur, fondo: { desde: pal.fondoDesde, hasta: pal.fondoHasta }, capas }],
    transicion: { tipo: "ninguna", duracionSec: 0 },
  };
  const malo = [...validarProyectoCapas(proyecto), ...comprobarTextoDentro(proyecto)];
  if (malo.length) throw new Error(`No se pudo construir la animación: ${malo.join(" ")}`);
  return proyecto;
}
