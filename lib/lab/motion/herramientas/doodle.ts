/*
 * «Doodle 2D» (estilo dentro de Historias animadas): entrada, plantillas, guion de texto, compilación y render con ffmpeg.
 *
 * Qué hace: (1) `EntradaDoodle` (personajes + escenas con personajes en pantalla, expresión, acción, diálogo y duración) y su
 * validación con mensajes en español; (2) tres plantillas de 5 escenas (humor, romance, cotidiano); (3) lector del guion
 * de texto del formulario; (4) `construirDoodle`: valida y compila a `HistoriaDoodle` (tiempos de cada globo, duración de cada
 * escena) + pistas de voz «pendiente-de-tts» como el resto de Historias; (5) `renderizarDoodleFfmpeg`: escribe un SVG por
 * fotograma (dibujo de ./doodle-dibujo.ts), los rasteriza con el decodificador librsvg de ffmpeg y codifica MP4 H.264 con pista
 * de audio silenciosa. El mismo dibujo lo usa la composición Remotion `HistoriaDoodle` (motor alternativo/complementario).
 *
 * Honestidad: sin modelos de vídeo, sin GPU, sin TTS (las voces quedan pendientes). Si este ffmpeg NO incluye librsvg el
 * render falla con ese motivo (no se inventa otro rasterizador). Sin verificar: Windows, calidad artística según el usuario.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Exec, ProbeInfo } from "../../video/ffmpeg.ts";
import { localPath, probeVideo } from "../../video/ffmpeg.ts";
import { FORMAT_RESOLUTIONS } from "../escenas.ts";
import {
  ACCESORIOS, ACCIONES, EFECTOS, EXPRESIONES, FONDOS, LIMITES_DOODLE, PALETA_DOODLE, PELOS, PIELES, POSICIONES, COLORES_PELO, TIPOS_GLOBO,
  duracionHistoriaDoodle, resolverColor, svgFotograma, validarHistoriaDoodle,
  type Accesorio, type Accion, type ActorDoodle, type Efecto, type EscenaDoodle, type Expresion, type FormatoDoodle, type Fondo, type HistoriaDoodle,
  type LineaDoodle, type PersonajeDoodle, type Pelo, type Posicion, type TipoGlobo,
} from "./doodle-dibujo.ts";
import { NARRADOR, VOZ_PENDIENTE, type PistaVoz } from "./historias.ts";

export * from "./doodle-dibujo.ts";

/* ---------- entrada ---------- */
export interface PersonajeEntradaDoodle { nombre: string; ropa?: string; piel?: string; pelo?: Pelo; colorPelo?: string; accesorio?: Accesorio }
export interface ActorEntradaDoodle { personaje: string; expresion?: Expresion; accion?: Accion; posicion?: Posicion; efecto?: Efecto }
export interface LineaEntradaDoodle { personaje: string; texto: string; tipo?: TipoGlobo }
export interface EscenaEntradaDoodle { fondo?: Fondo; rotulo?: string; duracionSec?: number; actores?: ActorEntradaDoodle[]; lineas?: LineaEntradaDoodle[] }
/** `personaje` de actores y líneas = nombre del personaje (sin distinguir mayúsculas ni acentos). */
export interface EntradaDoodle { titulo: string; formato?: FormatoDoodle; fps?: number; personajes: PersonajeEntradaDoodle[]; escenas: EscenaEntradaDoodle[] }

export type IdPlantillaDoodle = "humor" | "romance" | "cotidiano";
export interface PlantillaDoodle { id: IdPlantillaDoodle; nombre: string; titulo: string; personajes: string; guion: string }

export const PLANTILLAS_DOODLE: Record<IdPlantillaDoodle, PlantillaDoodle> = {
  humor: {
    id: "humor", nombre: "Humor: lunes sin café", titulo: "Lunes sin café",
    personajes: "Marta (rojo, largo, gafas)\nPepe (azul, pinchos)",
    guion: `# Lunes, 7:00 de la mañana
fondo: interior
Marta (triste, entrar, izquierda): Ay... ¿ya es lunes otra vez?
---
fondo: interior
Pepe (alegre, saltar, derecha): ¡Buenos días! ¡Hoy va a ser un gran día!
Marta (enfado, quieto, izquierda, ira): Dímelo después del café.
---
# La cocina
fondo: cafe
Marta (sorpresa, quieto, izquierda): ¿¡Se ha acabado el café!?
Pepe (verguenza, quieto, derecha, sudor): Eh... puede que me lo bebiera ayer.
---
fondo: cafe
Marta (enfado, temblar, izquierda, ira) grita: ¡¡PEPE!!
Pepe (miedo, temblar, derecha): ¡Corro a comprar más!
---
# Tres minutos después
fondo: calle
Pepe (risa, caminar, izquierda): ¡Aquí tienes tu café, jefa!
Marta (alegre, saltar, derecha, corazon): Eres un desastre... pero un desastre con café.`,
  },
  romance: {
    id: "romance", nombre: "Romance: cita en el parque", titulo: "Una cita en el parque",
    personajes: "Lucía (rosa, largo, lazo)\nDaniel (verde, corto)",
    guion: `# Sábado por la tarde
fondo: parque
Lucía (alegre, entrar, izquierda): ¿Llevas mucho rato esperando?
Daniel (verguenza, quieto, derecha, sudor): No... bueno, desde las cuatro.
---
fondo: parque
Lucía (sorpresa, quieto, izquierda, exclamacion): ¡Pero si son las seis!
Daniel (enamorado, quieto, derecha, corazon): Quería verte antes de que llegaras.
---
fondo: parque
Daniel (verguenza, saludar, derecha) piensa: ¿Le doy la flor ahora o me escondo bajo el banco?
Lucía (neutral, quieto, izquierda)
---
fondo: parque
Daniel (alegre, quieto, derecha): Toma, una margarita para ti.
Lucía (enamorado, saltar, izquierda, corazon): ¡Me encantan las margaritas!
---
# Y las estrellas hicieron el resto
fondo: noche
Lucía (enamorado, quieto, izquierda, corazon): Quédate un ratito más.
Daniel (enamorado, quieto, derecha, corazon): Toda la noche, si quieres.`,
  },
  cotidiano: {
    id: "cotidiano", nombre: "Cotidiano: mañana de prisas", titulo: "Mañana de prisas",
    personajes: "Carmen (naranja, moño)\nHugo (turquesa, corto, gafas)",
    guion: `# Siete y media
fondo: interior
Carmen (sorpresa, saltar, izquierda, exclamacion): ¡Llego tarde! ¿Dónde están las llaves?
---
fondo: interior
Hugo (neutral, quieto, derecha): Tranquila. Las he visto en la nevera.
Carmen (sorpresa, quieto, izquierda, interrogacion): ¿En la nevera?
---
fondo: interior
Hugo (alegre, saludar, derecha): Junto a la leche. Ya sabes, para que no se pierdan.
Carmen (enfado, quieto, izquierda, ira): Hugo...
---
# Corriendo a la parada
fondo: calle
Carmen (miedo, caminar, izquierda, sudor): ¡Corre, que se va el autobús!
Hugo (alegre, caminar, derecha): ¡Voy, voy!
---
# El autobús ya se había ido
fondo: calle
Carmen (triste, quieto, izquierda): Otra vez tarde...
Hugo (alegre, saludar, derecha): Mejor paseamos juntos, ¿no?`,
  },
};

/* ---------- vocabulario de texto (sin acentos) ---------- */
const sinAcentos = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
/** Busca sin distinguir mayúsculas ni acentos (`moño` y `mono` coinciden; el id devuelto conserva la «ñ»). */
const buscarEn = <T extends string>(lista: readonly T[], t: string): T | undefined => lista.find((x) => sinAcentos(x) === sinAcentos(t));

/** Normaliza un nombre para compararlo (sin acentos ni mayúsculas ni espacios extra). */
export const claveNombre = (s: string) => sinAcentos(s).replace(/\s+/g, " ");

/** Lee una línea de personaje: «Nombre» o «Nombre (rojo, largo, gafas, clara, rubio)». Sin etiquetas: el vocabulario lo decide. */
export function leerPersonajeDoodle(linea: string): { personaje?: PersonajeEntradaDoodle; problema?: string } {
  const m = /^([^()]{1,60}?)\s*(?:\(([^)]*)\))?\s*$/.exec(linea.trim());
  if (!m || !m[1].trim()) return { problema: `Personaje no entendido: «${linea.trim().slice(0, 60)}».` };
  const p: PersonajeEntradaDoodle = { nombre: m[1].trim() };
  for (const tok of (m[2] ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
    const k = sinAcentos(tok);
    const pelo = buscarEn(PELOS, tok);
    const acc = buscarEn(ACCESORIOS, tok);
    if (/^#[0-9a-f]{6}$/i.test(tok)) p.ropa = tok;
    else if (pelo) p.pelo = pelo;
    else if (acc && acc !== "ninguno") p.accesorio = acc;
    else if (PIELES[k]) p.piel = PIELES[k];
    else if (COLORES_PELO[k]) p.colorPelo = COLORES_PELO[k];
    else if (PALETA_DOODLE[k]) p.ropa = PALETA_DOODLE[k];
    else return { problema: `«${tok}» no es un color, peinado, accesorio ni tono de piel conocido (personaje «${p.nombre}»).` };
  }
  return { personaje: p };
}

/**
 * Lee el guion de texto. Escenas separadas por «---». Dentro de una escena:
 *   «# Rótulo»  ·  «fondo: cafe»  ·  «duracion: 5»  ·  «Ana (alegre, entrar, izquierda, corazon): ¡Hola!»  ·  «Ana piensa: …»  ·  «Ana grita: …»
 * Los términos entre paréntesis (expresión, acción, posición, efecto) pueden ir en cualquier orden. Sin texto tras «:» el
 * personaje solo aparece en escena. Devuelve problemas en español sin lanzar.
 */
export function leerGuionDoodle(personajesTxt: string, guionTxt: string): { entrada?: Pick<EntradaDoodle, "personajes" | "escenas">; problemas: string[] } {
  const problemas: string[] = [];
  const personajes: PersonajeEntradaDoodle[] = [];
  for (const l of personajesTxt.split("\n").map((x) => x.trim()).filter(Boolean)) {
    const r = leerPersonajeDoodle(l);
    if (r.problema) problemas.push(r.problema); else personajes.push(r.personaje!);
  }
  const conocidos = new Set(personajes.map((p) => claveNombre(p.nombre)));
  const escenas: EscenaEntradaDoodle[] = [];
  const bloques = guionTxt.split(/^\s*-{3,}\s*$/m).map((b) => b.trim()).filter(Boolean);
  bloques.forEach((b, i) => {
    const n = i + 1;
    const e: EscenaEntradaDoodle = { actores: [], lineas: [] };
    for (const l of b.split("\n").map((x) => x.trim()).filter(Boolean)) {
      if (l.startsWith("#")) { e.rotulo = l.replace(/^#+\s*/, ""); continue; }
      const kv = /^(fondo|duracion|duración|rotulo|rótulo)\s*:\s*(.*)$/i.exec(l);
      if (kv) {
        const k = sinAcentos(kv[1]);
        if (k === "fondo") { const f = buscarEn(FONDOS, kv[2]); if (f) e.fondo = f; else problemas.push(`Escena ${n}: fondo «${kv[2]}» desconocido (${FONDOS.join(", ")}).`); }
        else if (k === "duracion") { const d = Number(kv[2].replace(",", ".")); if (Number.isFinite(d)) e.duracionSec = d; else problemas.push(`Escena ${n}: la duración debe ser un número de segundos.`); }
        else e.rotulo = kv[2];
        continue;
      }
      const m = /^([^():]{1,40}?)\s*(?:\(([^)]*)\))?\s*(piensa|grita)?\s*(?::\s*(.*))?$/i.exec(l);
      if (!m || (m[2] === undefined && m[4] === undefined)) { problemas.push(`Escena ${n}: línea no entendida «${l.slice(0, 60)}». Usa «Nombre (expresión, acción): texto».`); continue; }
      const nombre = m[1].trim();
      if (!conocidos.has(claveNombre(nombre))) { problemas.push(`Escena ${n}: el personaje «${nombre}» no está en la lista de personajes.`); continue; }
      const a: ActorEntradaDoodle = e.actores!.find((x) => claveNombre(x.personaje) === claveNombre(nombre)) ?? { personaje: nombre };
      if (!e.actores!.includes(a)) e.actores!.push(a);
      for (const tok of (m[2] ?? "").split(",").map((x) => x.trim()).filter(Boolean)) {
        const ex = buscarEn(EXPRESIONES, tok), ac = buscarEn(ACCIONES, tok), po = buscarEn(POSICIONES, tok), ef = buscarEn(EFECTOS, tok);
        if (ex) a.expresion = ex; else if (ac) a.accion = ac; else if (po) a.posicion = po; else if (ef) a.efecto = ef;
        else problemas.push(`Escena ${n}: «${tok}» no es una expresión, acción, posición ni efecto conocido (personaje «${nombre}»).`);
      }
      const texto = (m[4] ?? "").trim();
      if (texto) e.lineas!.push({ personaje: nombre, texto, tipo: (m[3]?.toLowerCase() as TipoGlobo | undefined) ?? "habla" });
    }
    escenas.push(e);
  });
  return problemas.length ? { problemas } : { entrada: { personajes, escenas }, problemas };
}

/* ---------- validación y compilación ---------- */
const textoLimpio = (s: unknown) => (typeof s === "string" ? s.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim() : "");
const RITMO_CPS = 13;
/** Duración de un globo: caracteres / cps + margen, mínimo 1,4 s. */
export const duracionLineaDoodle = (texto: string, tipo: TipoGlobo = "habla") => Math.max(1.4, Math.round(((Array.from(texto).length / RITMO_CPS) + 0.5 + (tipo === "grita" ? 0.2 : 0)) * 100) / 100);

export function validarEntradaDoodle(e: EntradaDoodle): string[] {
  const p: string[] = [];
  const L = LIMITES_DOODLE;
  if (!textoLimpio(e.titulo)) p.push("La historia necesita un título.");
  else if (textoLimpio(e.titulo).length > L.titulo) p.push(`El título supera ${L.titulo} caracteres.`);
  if (e.formato !== undefined && !(e.formato in FORMAT_RESOLUTIONS)) p.push(`Formato no admitido: ${e.formato} (use 9:16, 16:9 o 1:1).`);
  if (e.fps !== undefined && !(Number.isFinite(e.fps) && e.fps >= L.fps[0] && e.fps <= L.fps[1])) p.push(`Los fotogramas por segundo del estilo Doodle deben estar entre ${L.fps[0]} y ${L.fps[1]}.`);
  if (!Array.isArray(e.personajes) || e.personajes.length < 1) p.push("Añade al menos un personaje.");
  else if (e.personajes.length > L.personajes) p.push(`Hay demasiados personajes (máximo ${L.personajes}).`);
  const nombres = new Set<string>();
  (e.personajes ?? []).forEach((c, i) => {
    const n = textoLimpio(c?.nombre);
    if (!n) p.push(`Personaje ${i + 1}: falta el nombre.`);
    else if (n.length > L.nombre) p.push(`Personaje ${i + 1}: el nombre supera ${L.nombre} caracteres.`);
    else if (n.toLowerCase() === NARRADOR) p.push(`Personaje ${i + 1}: «${NARRADOR}» es un nombre reservado.`);
    else if (nombres.has(claveNombre(n))) p.push(`Personaje ${i + 1}: nombre repetido (${n}).`); else nombres.add(claveNombre(n));
    if (c?.ropa !== undefined && !resolverColor(c.ropa)) p.push(`Personaje ${i + 1}: color de ropa no válido (#RRGGBB o ${Object.keys(PALETA_DOODLE).join(", ")}).`);
    if (c?.piel !== undefined && !resolverColor(c.piel, PIELES)) p.push(`Personaje ${i + 1}: tono de piel no válido (#RRGGBB o ${Object.keys(PIELES).join(", ")}).`);
    if (c?.colorPelo !== undefined && !resolverColor(c.colorPelo, COLORES_PELO)) p.push(`Personaje ${i + 1}: color de pelo no válido.`);
    if (c?.pelo !== undefined && !PELOS.includes(c.pelo)) p.push(`Personaje ${i + 1}: peinado desconocido (${PELOS.join(", ")}).`);
    if (c?.accesorio !== undefined && !ACCESORIOS.includes(c.accesorio)) p.push(`Personaje ${i + 1}: accesorio desconocido (${ACCESORIOS.join(", ")}).`);
  });
  if (!Array.isArray(e.escenas) || e.escenas.length < 1) p.push("La historia necesita al menos una escena.");
  else if (e.escenas.length > L.escenas) p.push(`Hay demasiadas escenas (máximo ${L.escenas}).`);
  (e.escenas ?? []).forEach((s, i) => {
    const n = i + 1;
    if (s.fondo !== undefined && !FONDOS.includes(s.fondo)) p.push(`Escena ${n}: fondo desconocido (${FONDOS.join(", ")}).`);
    if (s.rotulo !== undefined && textoLimpio(s.rotulo).length > L.rotulo) p.push(`Escena ${n}: el rótulo supera ${L.rotulo} caracteres.`);
    if (s.duracionSec !== undefined && !(Number.isFinite(s.duracionSec) && s.duracionSec >= L.duracionEscena[0] && s.duracionSec <= L.duracionEscena[1])) p.push(`Escena ${n}: la duración debe estar entre ${L.duracionEscena[0]} y ${L.duracionEscena[1]} s.`);
    const actores = s.actores ?? [], lineas = s.lineas ?? [];
    if (actores.length > L.actoresPorEscena) p.push(`Escena ${n}: máximo ${L.actoresPorEscena} personajes en pantalla.`);
    if (lineas.length > L.lineasPorEscena) p.push(`Escena ${n}: máximo ${L.lineasPorEscena} líneas de diálogo.`);
    if (actores.length === 0 && lineas.length === 0) p.push(`Escena ${n}: pon al menos un personaje en escena.`);
    const vistos = new Set<string>();
    for (const a of actores) {
      if (!nombres.has(claveNombre(String(a?.personaje ?? "")))) p.push(`Escena ${n}: el personaje «${textoLimpio(a?.personaje).slice(0, 30)}» no existe.`);
      else if (vistos.has(claveNombre(a.personaje))) p.push(`Escena ${n}: «${textoLimpio(a.personaje)}» aparece dos veces.`); else vistos.add(claveNombre(a.personaje));
      if (a?.expresion !== undefined && !EXPRESIONES.includes(a.expresion)) p.push(`Escena ${n}: expresión desconocida (${EXPRESIONES.join(", ")}).`);
      if (a?.accion !== undefined && !ACCIONES.includes(a.accion)) p.push(`Escena ${n}: acción desconocida (${ACCIONES.join(", ")}).`);
      if (a?.posicion !== undefined && !POSICIONES.includes(a.posicion)) p.push(`Escena ${n}: posición desconocida (${POSICIONES.join(", ")}).`);
      if (a?.efecto !== undefined && !EFECTOS.includes(a.efecto)) p.push(`Escena ${n}: efecto desconocido (${EFECTOS.join(", ")}).`);
    }
    lineas.forEach((l, j) => {
      const m = `Escena ${n}, diálogo ${j + 1}`;
      if (!nombres.has(claveNombre(String(l?.personaje ?? "")))) p.push(`${m}: el personaje «${textoLimpio(l?.personaje).slice(0, 30)}» no existe.`);
      const t = textoLimpio(l?.texto);
      if (!t) p.push(`${m}: falta el texto.`); else if (t.length > L.texto) p.push(`${m}: el texto supera ${L.texto} caracteres.`);
      if (l?.tipo !== undefined && !TIPOS_GLOBO.includes(l.tipo)) p.push(`${m}: tipo de globo desconocido (${TIPOS_GLOBO.join(", ")}).`);
    });
  });
  return p;
}

export interface ResultadoDoodle {
  historia: HistoriaDoodle;
  fps: number;
  /** Resolución de salida (borrador = mitad). */
  ancho: number;
  alto: number;
  duracionSec: number;
  pistasVoz: PistaVoz[];
  avisos: string[];
}
export interface OpcionesDoodle { preview?: boolean }

const ROPAS = ["rojo", "azul", "verde", "morado", "naranja", "turquesa"];
const CICLO_PELO: Pelo[] = ["corto", "largo", "pinchos", "moño", "corto", "largo"];
const CICLO_PELO_COLOR = ["negro", "castano", "rubio", "pelirrojo", "negro", "canoso"];
const CICLO_PIEL = ["clara", "media", "morena", "clara", "oscura", "media"];

function posiciones(n: number): Posicion[] { return n === 1 ? ["centro"] : n === 2 ? ["izquierda", "derecha"] : ["izquierda", "centro", "derecha"]; }

/** Valida, rellena valores por defecto y compila la historia con todos los tiempos. Lanza Error en español si no es válida. */
export function construirDoodle(e: EntradaDoodle, opts: OpcionesDoodle = {}): ResultadoDoodle {
  const problemas = validarEntradaDoodle(e);
  if (problemas.length) throw new Error(`La historia doodle no es válida: ${problemas.join(" ")}`);
  const avisos: string[] = ["Voces pendientes de TTS: las duraciones son estimadas por caracteres y el vídeo se genera sin voz."];
  const personajes: PersonajeDoodle[] = e.personajes.map((c, i) => ({
    id: `p${i + 1}`, nombre: textoLimpio(c.nombre),
    ropa: resolverColor(c.ropa ?? ROPAS[i % ROPAS.length])!, piel: resolverColor(c.piel ?? CICLO_PIEL[i % CICLO_PIEL.length], PIELES)!,
    pelo: c.pelo ?? CICLO_PELO[i % CICLO_PELO.length], colorPelo: resolverColor(c.colorPelo ?? CICLO_PELO_COLOR[i % CICLO_PELO_COLOR.length], COLORES_PELO)!,
    accesorio: c.accesorio ?? "ninguno",
  }));
  const idDe = new Map(personajes.map((p) => [claveNombre(p.nombre), p.id]));
  const pistasVoz: PistaVoz[] = [];
  const escenas: EscenaDoodle[] = e.escenas.map((s, i) => {
    const nombres: string[] = [];
    for (const a of s.actores ?? []) nombres.push(claveNombre(a.personaje));
    for (const l of s.lineas ?? []) if (!nombres.includes(claveNombre(l.personaje))) nombres.push(claveNombre(l.personaje));
    if (nombres.length > LIMITES_DOODLE.actoresPorEscena) throw new Error(`Escena ${i + 1}: máximo ${LIMITES_DOODLE.actoresPorEscena} personajes en pantalla (incluidos los que solo hablan).`);
    const pos = posiciones(nombres.length);
    const usadas = new Set((s.actores ?? []).map((a) => a.posicion).filter(Boolean));
    const actores: ActorDoodle[] = nombres.map((nm, k) => {
      const a = (s.actores ?? []).find((x) => claveNombre(x.personaje) === nm);
      const libre = pos.find((q) => !usadas.has(q) || a?.posicion === q) ?? pos[k];
      const posicion = a?.posicion ?? libre;
      usadas.add(posicion);
      return { personaje: idDe.get(nm)!, expresion: a?.expresion ?? "neutral", accion: a?.accion ?? "quieto", posicion, efecto: a?.efecto ?? "auto" };
    });
    if (new Set(actores.map((a) => a.posicion)).size !== actores.length) avisos.push(`Escena ${i + 1}: dos personajes comparten posición; ajusta «izquierda/centro/derecha».`);
    let t = 0.5;
    const lineas: LineaDoodle[] = (s.lineas ?? []).map((l) => {
      const tipo = l.tipo ?? "habla";
      const texto = textoLimpio(l.texto);
      const dur = duracionLineaDoodle(texto, tipo);
      const x: LineaDoodle = { personaje: idDe.get(claveNombre(l.personaje))!, texto, tipo, inicioSec: Math.round(t * 100) / 100, duracionSec: dur };
      t += dur + 0.2;
      return x;
    });
    const necesaria = Math.max(lineas.length ? t + 0.5 : 2.5, 2.5);
    let duracion = Math.round(Math.max(necesaria, s.duracionSec ?? 0) * 100) / 100;
    if (s.duracionSec !== undefined && s.duracionSec + 0.01 < necesaria) avisos.push(`Escena ${i + 1}: la duración pedida (${s.duracionSec} s) era menor que el diálogo; se amplía a ${necesaria.toFixed(1)} s.`);
    duracion = Math.min(LIMITES_DOODLE.duracionEscena[1], duracion);
    for (const [k, l] of lineas.entries()) {
      const p = personajes.find((x) => x.id === l.personaje)!;
      pistasVoz.push({ id: `escena-${i + 1}-l${k + 1}`, escenaId: `escena-${i + 1}`, personajeId: p.id, personaje: p.nombre, voz: VOZ_PENDIENTE, texto: l.texto, inicioSec: l.inicioSec, duracionSec: l.duracionSec, duracionOrigen: "estimada", estado: "pendiente-de-tts" });
    }
    return { fondo: s.fondo ?? "liso", rotulo: textoLimpio(s.rotulo), duracionSec: duracion, actores, lineas };
  });
  const historia: HistoriaDoodle = { titulo: textoLimpio(e.titulo), formato: e.formato ?? "9:16", personajes, escenas };
  const malo = validarHistoriaDoodle(historia);
  if (malo.length) throw new Error(`No se pudo construir la historia doodle: ${malo.join(" ")}`);
  const duracionSec = duracionHistoriaDoodle(historia);
  if (duracionSec > LIMITES_DOODLE.duracionTotalSec) throw new Error(`La historia dura ${duracionSec.toFixed(1)} s; el máximo es ${LIMITES_DOODLE.duracionTotalSec} s.`);
  const res = FORMAT_RESOLUTIONS[historia.formato][opts.preview === false ? "final" : "preview"];
  return { historia, fps: e.fps ?? 12, ancho: res.width, alto: res.height, duracionSec, pistasVoz, avisos };
}

/** Número de fotogramas de una historia a `fps`. */
export const fotogramasDoodle = (duracionSec: number, fps: number) => Math.max(1, Math.round(duracionSec * fps));

/* ---------- render con ffmpeg (librsvg) ---------- */
export interface OpcionesRenderDoodle {
  historia: HistoriaDoodle; ancho: number; alto: number; fps: number; workDir: string; exec: Exec;
  ffmpeg?: string; ffprobe?: string; senal?: AbortSignal; alProgreso?: (fraccion: number) => void;
}
export interface ResultadoRenderDoodle { output: string; info: ProbeInfo; problemas: string[]; fotogramas: number; motor: "ffmpeg+librsvg" }

/** ¿Este ffmpeg sabe decodificar SVG (librsvg)? Devuelve el motivo si no. */
export async function comprobarLibrsvg(exec: Exec, ffmpeg = "ffmpeg"): Promise<string | null> {
  const r = await exec(ffmpeg, ["-hide_banner", "-decoders"]);
  if (r.code !== 0) return `No se pudo ejecutar ffmpeg: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`;
  return /\blibrsvg\b/.test(r.stdout) ? null : "Este ffmpeg no incluye librsvg (decodificador de SVG), necesario para rasterizar el estilo Doodle sin Remotion. Usa una compilación de ffmpeg con librsvg o elige el motor Remotion.";
}

export function argumentosDoodleFfmpeg(carpetaFrames: string, salida: string, fps: number, ancho: number, alto: number, duracionSec: number): string[] {
  return ["-hide_banner", "-loglevel", "error", "-y", "-framerate", String(fps), "-f", "image2", "-c:v", "librsvg", "-i", localPath(join(carpetaFrames, "f%05d.svg")),
    "-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo", "-map", "0:v:0", "-map", "1:a:0", "-t", duracionSec.toFixed(3),
    "-vf", `scale=${ancho}:${alto}:flags=bicubic,format=yuv420p`, "-r", String(fps),
    "-c:v", "libx264", "-preset", "veryfast", "-crf", "17", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", "-ar", "44100", "-ac", "2", localPath(salida)];
}

export function verificarSalidaDoodle(p: { ancho: number; alto: number; fps: number; duracionSec: number }, info: ProbeInfo): string[] {
  const out: string[] = [];
  if (info.width !== p.ancho || info.height !== p.alto) out.push(`Dimensiones ${info.width}x${info.height}; se esperaban ${p.ancho}x${p.alto}.`);
  if (Math.abs(info.fps - p.fps) > 0.01) out.push(`FPS ${info.fps}; se esperaban ${p.fps}.`);
  if (Math.abs(info.durationSec - p.duracionSec) > 2 / p.fps + 0.1) out.push(`Duración ${info.durationSec.toFixed(2)} s; se esperaban ${p.duracionSec.toFixed(2)} s.`);
  if (!info.hasAudio) out.push("El vídeo no tiene pista de audio.");
  return out;
}

export async function renderizarDoodleFfmpeg(o: OpcionesRenderDoodle): Promise<ResultadoRenderDoodle> {
  const malo = validarHistoriaDoodle(o.historia);
  if (malo.length) throw new Error(`La historia doodle no es válida: ${malo.join(" ")}`);
  const ff = o.ffmpeg ?? "ffmpeg";
  const sin = await comprobarLibrsvg(o.exec, ff);
  if (sin) throw new Error(sin);
  const duracionSec = duracionHistoriaDoodle(o.historia);
  const n = fotogramasDoodle(duracionSec, o.fps);
  const frames = join(o.workDir, "frames");
  await mkdir(frames, { recursive: true });
  for (let i = 0; i < n; i++) {
    if (o.senal?.aborted) throw new Error("cancelado");
    await writeFile(join(frames, `f${String(i + 1).padStart(5, "0")}.svg`), svgFotograma(o.historia, i / o.fps, o.ancho, o.alto), "utf8");
    if (i % 12 === 0) o.alProgreso?.((i / n) * 0.4);
  }
  const output = join(o.workDir, "motion.mp4");
  const r = await o.exec(ff, argumentosDoodleFfmpeg(frames, output, o.fps, o.ancho, o.alto, duracionSec));
  if (r.code !== 0) throw new Error(`ffmpeg falló al rasterizar y codificar el Doodle: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  o.alProgreso?.(0.95);
  const info = await probeVideo(o.exec, output, o.ffprobe ?? "ffprobe");
  return { output, info, problemas: verificarSalidaDoodle({ ancho: o.ancho, alto: o.alto, fps: o.fps, duracionSec }, info), fotogramas: n, motor: "ffmpeg+librsvg" };
}
