// Aplicación de laboratorio — ejecutores REALES de Motion Graphics (cola: "motion-historias", "motion-publicidad", "motion-creativa").
// Qué hace: valida y normaliza los parámetros (lista cerrada de campos, tamaños acotados), construye el plan con las
// herramientas de lib/lab/motion/herramientas y lo renderiza con ffmpeg real (renderizarProyecto) en la carpeta del trabajo.
// Salidas: MP4 (uno, o uno por formato en las variantes de publicidad) + póster PNG con un fotograma (+ voces.json en
// historias). La música y la voz subidas se mezclan sobre el vídeo ya renderizado (ffmpeg, sin GPU).
// Honestidad: NO hay TTS en el laboratorio. Las voces de «Historias» quedan como pistas «pendiente-de-tts» (voces.json) y el
// vídeo se genera sin voz sintética; solo suena la voz que el usuario suba como archivo.
// `disponible()` exige ffmpeg (motor) y una fuente tipográfica (findFont); si faltan devuelve el motivo y la cola no simula.
// Cancelación: cada ffmpeg se lanza con la señal del trabajo, así que cancelar mata el proceso en curso.
// Sin verificar: Windows (rutas y fuentes), resolución final 1080p en equipos lentos, voz sintética real.
import { execFile } from "node:child_process";
import { rename, rm, stat, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { Ejecutor, ArchivoSalida, TrabajoFila } from "../nucleo/trabajos.ts";
import type { ContextoEjecutores } from "./index.ts";
import { findFont } from "../../motion/render.ts";
import { localPath, nodeExec, type Exec } from "../../video/ffmpeg.ts";
import { FORMAT_RESOLUTIONS, type MotionFormat } from "../../motion/escenas.ts";
import {
  MOTORES_PEDIDOS, detectarRemotion, motorDeHerramienta, motorDoodle, propsDoodle, propsTarjetaDesdePublicidad, propsTituloDesdeCreativa, renderizarConRemotion,
  type EstadoRemotion, type Lanzador, type MotorPedido,
} from "../../motion/remotion/index.ts";
import { PLANTILLAS_DOODLE, LIMITES_DOODLE, construirDoodle, renderizarDoodleFfmpeg, validarEntradaDoodle, type EntradaDoodle, type ResultadoDoodle } from "../../motion/herramientas/doodle.ts";
import {
  FORMATOS_PUBLICIDAD, PALETAS, PLANTILLAS_HISTORIA, PLANTILLAS_PUBLICIDAD, PRESETS_CREATIVA, TRANSICIONES,
  comprobarTextoDentro, construirCreativa, construirHistoria, construirPublicidad, duracionProyecto, renderizarProyecto,
  validarEntradaCreativa, validarEntradaHistoria, validarEntradaPublicidad, validarLogotipo,
  type EntradaCreativa, type EntradaHistoria, type EntradaPublicidad, type PistaVoz, type ProyectoCapas, type TipoTransicion,
} from "../../motion/herramientas/index.ts";

export type HerramientaMotion = "historias" | "publicidad" | "creativa";
export const TIPO_TRABAJO: Record<HerramientaMotion, string> = { historias: "motion-historias", publicidad: "motion-publicidad", creativa: "motion-creativa" };
export const CAPACIDAD: Record<HerramientaMotion, string> = { historias: "historias-animadas", publicidad: "publicidad-animada", creativa: "animacion-creativa" };
export const ETIQUETA: Record<HerramientaMotion, string> = { historias: "Historias animadas", publicidad: "Publicidad animada", creativa: "Animación creativa" };
export const AVISO_TTS = "No hay síntesis de voz (TTS) en el laboratorio: las voces quedan como pistas «pendiente-de-tts» y el vídeo se genera sin voz sintética. Solo suena el audio que subas tú.";

/** Límites contra datos hostiles (textos enormes, miles de escenas). */
export const LIMITES = {
  titulo: 120, texto: 400, personajes: 12, escenas: 40, lineasPorEscena: 30, palabras: 64, duracionMaxSec: 300, trabajosActivos: 8,
};

export type ParametrosMotion = {
  herramienta: HerramientaMotion;
  /** Historias: "doodle" = estilo «Doodle 2D» (la entrada es una `EntradaDoodle`); ausente = historia clásica. */
  estilo?: "doodle";
  entrada: EntradaHistoria | EntradaPublicidad | EntradaCreativa | EntradaDoodle;
  /** Publicidad: formato de una sola variante. */
  formato?: MotionFormat;
  /** Publicidad: genera los tres formatos. */
  variantes?: boolean;
  calidad: "borrador" | "final";
  logotipoId?: string;
  musicaId?: string;
  vozId?: string;
  /** Motor de render. Ausente = "ffmpeg" (el render de siempre). "remotion" nunca cae a ffmpeg en silencio; "auto" lo decide el enrutador. */
  motor?: MotorPedido;
};

const ID_SUBIDA = /^[\w-]{1,64}$/;
const cad = (v: unknown, max: number): string => (typeof v === "string" ? v.normalize("NFC").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").slice(0, max) : "");
const opc = (v: unknown, max: number): string | undefined => { const s = cad(v, max).trim(); return s ? s : undefined; };
const numOpc = (v: unknown): number | undefined => (v === undefined || v === null || v === "" ? undefined : Number(v));
const color = (v: unknown): string | undefined => (typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v) ? v : undefined);
const fondo = (v: unknown): { desde: string; hasta?: string } | undefined => {
  const f = v as { desde?: unknown; hasta?: unknown } | undefined;
  if (!f || typeof f !== "object") return undefined;
  const d = color(f.desde);
  return d ? { desde: d, hasta: color(f.hasta) } : undefined;
};

function normalizarHistoria(x: unknown): EntradaHistoria {
  const e = (x ?? {}) as Record<string, unknown>;
  const lista = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  if (lista(e.personajes).length > LIMITES.personajes) throw new Error(`Hay demasiados personajes (máximo ${LIMITES.personajes}).`);
  if (lista(e.escenas).length > LIMITES.escenas) throw new Error(`Hay demasiadas escenas (máximo ${LIMITES.escenas}).`);
  return {
    titulo: cad(e.titulo, LIMITES.titulo),
    formato: e.formato as MotionFormat | undefined,
    fps: numOpc(e.fps),
    plantilla: e.plantilla as EntradaHistoria["plantilla"],
    subtitulos: e.subtitulos as EntradaHistoria["subtitulos"],
    transicion: e.transicion as TipoTransicion | undefined,
    transicionSec: numOpc(e.transicionSec),
    personajes: lista(e.personajes).map((p) => { const q = (p ?? {}) as Record<string, unknown>; return { id: cad(q.id, 32), nombre: cad(q.nombre, 40), color: q.color === undefined ? undefined : (color(q.color) ?? "invalido") }; }),
    escenas: lista(e.escenas).map((s) => {
      const q = (s ?? {}) as Record<string, unknown>;
      if (lista(q.lineas).length > LIMITES.lineasPorEscena) throw new Error(`Una escena tiene demasiadas líneas (máximo ${LIMITES.lineasPorEscena}).`);
      return {
        id: opc(q.id, 32), titulo: opc(q.titulo, LIMITES.titulo), fondo: fondo(q.fondo), pausaFinalSec: numOpc(q.pausaFinalSec),
        lineas: lista(q.lineas).map((l) => { const m = (l ?? {}) as Record<string, unknown>; return { personaje: cad(m.personaje, 32), texto: cad(m.texto, LIMITES.texto) }; }),
      };
    }),
  };
}

/** Estilo «Doodle 2D»: lista cerrada de campos y tamaños acotados (los textos se escapan además al dibujar el SVG). */
function normalizarDoodle(x: unknown): EntradaDoodle {
  const e = (x ?? {}) as Record<string, unknown>;
  const L = LIMITES_DOODLE;
  const lista = (v: unknown, max: number, que: string): unknown[] => { const a = Array.isArray(v) ? v : []; if (a.length > max) throw new Error(`${que} (máximo ${max}).`); return a; };
  const rec = (v: unknown) => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
  return {
    titulo: cad(e.titulo, L.titulo), formato: e.formato as MotionFormat | undefined, fps: numOpc(e.fps),
    personajes: lista(e.personajes, L.personajes, "Hay demasiados personajes").map((p) => { const q = rec(p); return { nombre: cad(q.nombre, L.nombre), ropa: opc(q.ropa, 20), piel: opc(q.piel, 20), pelo: opc(q.pelo, 12) as never, colorPelo: opc(q.colorPelo, 20), accesorio: opc(q.accesorio, 12) as never }; }),
    escenas: lista(e.escenas, L.escenas, "Hay demasiadas escenas").map((s) => {
      const q = rec(s);
      return {
        fondo: opc(q.fondo, 12) as never, rotulo: opc(q.rotulo, L.rotulo), duracionSec: numOpc(q.duracionSec),
        actores: lista(q.actores, L.actoresPorEscena, "Hay demasiados personajes en una escena").map((a) => { const r = rec(a); return { personaje: cad(r.personaje, 40), expresion: opc(r.expresion, 12) as never, accion: opc(r.accion, 12) as never, posicion: opc(r.posicion, 12) as never, efecto: opc(r.efecto, 14) as never }; }),
        lineas: lista(q.lineas, L.lineasPorEscena, "Hay demasiadas líneas de diálogo").map((l) => { const r = rec(l); return { personaje: cad(r.personaje, 40), texto: cad(r.texto, L.texto), tipo: opc(r.tipo, 8) as never }; }),
      };
    }),
  };
}

function normalizarPublicidad(x: unknown): EntradaPublicidad {
  const e = (x ?? {}) as Record<string, unknown>;
  const tf = (e.tarjetaFinal ?? undefined) as Record<string, unknown> | undefined;
  const d = Array.isArray(e.duracionesSec) ? e.duracionesSec.slice(0, 3).map(Number) : undefined;
  return {
    marca: cad(e.marca, 200), producto: cad(e.producto, 200), eslogan: opc(e.eslogan, 200), oferta: opc(e.oferta, 200),
    precio: e.precio === undefined || e.precio === "" ? Number.NaN : Number(e.precio), precioAnterior: numOpc(e.precioAnterior), moneda: opc(e.moneda, 10),
    cta: cad(e.cta, 200), tarjetaFinal: tf ? { texto: opc(tf.texto, 80), subtitulo: opc(tf.subtitulo, 120) } : undefined,
    plantilla: e.plantilla as EntradaPublicidad["plantilla"], fps: numOpc(e.fps), transicion: e.transicion as TipoTransicion | undefined,
    duracionesSec: d && d.length === 3 ? (d as [number, number, number]) : undefined,
  };
}

function normalizarCreativa(x: unknown): EntradaCreativa {
  const e = (x ?? {}) as Record<string, unknown>;
  const palabras = Array.isArray(e.palabras) ? e.palabras.slice(0, LIMITES.palabras + 1).map((p) => cad(p, 60)) : undefined;
  return {
    palabras, frase: opc(e.frase, 2000), formato: e.formato as MotionFormat | undefined, fps: numOpc(e.fps), duracionSec: numOpc(e.duracionSec),
    paleta: opc(e.paleta, 30), estilo: e.estilo as EntradaCreativa["estilo"], preset: e.preset as EntradaCreativa["preset"], bpm: numOpc(e.bpm),
    palabrasPorPulso: numOpc(e.palabrasPorPulso), formasN: numOpc(e.formasN), semilla: numOpc(e.semilla),
  };
}

/** Normaliza parámetros (lista cerrada de campos) y valida con las herramientas. Lanza Error en español. */
export function normalizarParametros(herramienta: HerramientaMotion, crudo: unknown): ParametrosMotion {
  const p = (crudo ?? {}) as Record<string, unknown>;
  const id = (v: unknown, nombre: string): string | undefined => {
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string" || !ID_SUBIDA.test(v)) throw new Error(`El archivo de ${nombre} no es válido.`);
    return v;
  };
  const calidad = p.calidad === "final" ? "final" : "borrador";
  let entrada: ParametrosMotion["entrada"];
  let problemas: string[];
  let formato: MotionFormat | undefined;
  let variantes = false;
  const doodle = herramienta === "historias" && p.estilo === "doodle";
  if (doodle) { const e = normalizarDoodle(p.entrada); entrada = e; problemas = validarEntradaDoodle(e); }
  else if (herramienta === "historias") { const e = normalizarHistoria(p.entrada); entrada = e; problemas = validarEntradaHistoria(e); }
  else if (herramienta === "publicidad") {
    const e = normalizarPublicidad(p.entrada); entrada = e; problemas = validarEntradaPublicidad(e);
    variantes = p.variantes === true;
    formato = typeof p.formato === "string" && (FORMATOS_PUBLICIDAD as string[]).includes(p.formato) ? (p.formato as MotionFormat) : "9:16";
  } else { const e = normalizarCreativa(p.entrada); entrada = e; problemas = validarEntradaCreativa(e); }
  if (problemas.length) throw new Error(problemas.join(" "));
  const motor = typeof p.motor === "string" && (MOTORES_PEDIDOS as string[]).includes(p.motor) ? (p.motor as MotorPedido) : undefined;
  if (p.motor !== undefined && p.motor !== "" && motor === undefined) throw new Error("El motor de render debe ser ffmpeg, remotion o auto.");
  if (herramienta === "historias" && !doodle && motor === "remotion") throw new Error("Historias animadas aún no tiene versión con Remotion; usa el motor ffmpeg.");
  const salida: ParametrosMotion = { herramienta, ...(doodle ? { estilo: "doodle" as const } : {}), entrada, calidad, ...(motor && motor !== "ffmpeg" ? { motor } : {}), ...(formato ? { formato } : {}), ...(variantes ? { variantes } : {}), logotipoId: herramienta === "publicidad" ? id(p.logotipoId, "logotipo") : undefined, musicaId: id(p.musicaId, "música"), vozId: id(p.vozId, "voz") };
  if (doodle) construirDoodle(entrada as EntradaDoodle, { preview: calidad !== "final" }); // lanza si no cabe, dura demasiado, etc.
  else construirPlan(salida, "/logotipo-pendiente.png"); // construir es puro y rápido: detecta textos que no caben, duración excesiva, etc.
  return salida;
}

/** Plan del estilo Doodle (sin ffmpeg ni Remotion): historia compilada, tiempos, pistas de voz y avisos. */
export function construirPlanDoodle(p: ParametrosMotion): ResultadoDoodle {
  const r = construirDoodle(p.entrada as EntradaDoodle, { preview: p.calidad !== "final" });
  if (p.motor === "remotion" || p.motor === "auto") r.avisos.push("Motor Remotion/automático: con Remotion el vídeo se compone con la composición HistoriaDoodle y se codifica con ffmpeg (CRF 16); si Remotion no está y el motor es automático, se usa ffmpeg con librsvg (mismo dibujo) y se avisa. Remotion tiene licencia propia: ver remotion/README.md.");
  if (p.musicaId) r.avisos.push("La música subida se repite en bucle hasta cubrir el vídeo y se desvanece al final.");
  if (p.vozId) r.avisos.push("La voz subida se mezcla sobre el vídeo desde el segundo 0; no se sincroniza con las escenas.");
  return r;
}
export { PLANTILLAS_DOODLE };

export type PlanMotion = {
  proyectos: { formato: MotionFormat; proyecto: ProyectoCapas }[];
  pistasVoz: PistaVoz[];
  avisos: string[];
  duracionSec: number;
};

/** Plan de render (sin ffmpeg). `rutaLogotipo` ya validada (o provisional para validar la forma). */
export function construirPlan(p: ParametrosMotion, rutaLogotipo?: string): PlanMotion {
  const preview = p.calidad !== "final";
  const avisos: string[] = [];
  let proyectos: PlanMotion["proyectos"];
  let pistasVoz: PistaVoz[] = [];
  if (p.herramienta === "historias") {
    const r = construirHistoria(p.entrada as EntradaHistoria, { preview });
    proyectos = [{ formato: r.proyecto.formato, proyecto: r.proyecto }];
    pistasVoz = r.pistasVoz;
    avisos.push(...r.avisos);
  } else if (p.herramienta === "publicidad") {
    const e: EntradaPublicidad = { ...(p.entrada as EntradaPublicidad), logotipo: p.logotipoId ? rutaLogotipo : undefined };
    const formatos = p.variantes ? FORMATOS_PUBLICIDAD : [p.formato ?? "9:16"];
    proyectos = formatos.map((f) => ({ formato: f, proyecto: construirPublicidad(e, f, { preview }) }));
  } else {
    const pr = construirCreativa(p.entrada as EntradaCreativa, { preview });
    proyectos = [{ formato: pr.formato, proyecto: pr }];
  }
  for (const x of proyectos) {
    for (const a of comprobarTextoDentro(x.proyecto)) avisos.push(`${x.formato}: ${a}`);
    if (duracionProyecto(x.proyecto) > LIMITES.duracionMaxSec) throw new Error(`El vídeo dura más de ${LIMITES.duracionMaxSec} s; acórtalo.`);
  }
  if (p.motor === "remotion" || p.motor === "auto") {
    avisos.push("Motor Remotion: el vídeo se compone con Remotion y se codifica al final con ffmpeg (CRF 16). Remotion tiene licencia propia: ver remotion/README.md.");
    if (p.herramienta === "publicidad") avisos.push("Con Remotion se dibuja una sola tarjeta (marca, producto, oferta, precio y llamada a la acción); el logotipo y la tarjeta final solo existen con ffmpeg.");
  }
  if (p.musicaId) avisos.push("La música subida se repite en bucle hasta cubrir el vídeo y se desvanece al final.");
  if (p.vozId) avisos.push("La voz subida se mezcla sobre el vídeo desde el segundo 0; no se sincroniza con las escenas.");
  return { proyectos, pistasVoz, avisos, duracionSec: Math.max(...proyectos.map((x) => duracionProyecto(x.proyecto))) };
}

/** Nombre del MP4 de salida de una variante. */
export const nombreSalida = (p: ParametrosMotion, f: MotionFormat) => (p.variantes ? `motion-${f.replace(":", "x")}.mp4` : "motion.mp4");

function argsMezcla(video: string, salida: string, dur: number, musica?: string, voz?: string): string[] {
  const a = ["-hide_banner", "-loglevel", "error", "-y", "-i", localPath(video)];
  const filtros: string[] = [];
  const etiquetas: string[] = [];
  let i = 1;
  if (musica) {
    a.push("-stream_loop", "-1", "-i", localPath(musica));
    filtros.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=${voz ? 0.3 : 0.8},afade=t=out:st=${Math.max(0, dur - 1).toFixed(2)}:d=1[m]`);
    etiquetas.push("[m]"); i++;
  }
  if (voz) {
    a.push("-i", localPath(voz));
    filtros.push(`[${i}:a]aformat=sample_rates=44100:channel_layouts=stereo,volume=1[v]`);
    etiquetas.push("[v]"); i++;
  }
  let mapa = etiquetas[0];
  if (etiquetas.length === 2) { filtros.push(`${etiquetas.join("")}amix=inputs=2:duration=longest:dropout_transition=0[a]`); mapa = "[a]"; }
  return [...a, "-filter_complex", filtros.join(";"), "-map", "0:v", "-map", mapa, "-c:v", "copy", "-c:a", "aac", "-t", dur.toFixed(3), localPath(salida)];
}

/** Ejecutor de procesos que obedece la señal de cancelación (mata ffmpeg) y notifica cada ffmpeg terminado. */
function execCancelable(senal: AbortSignal, alTerminar: () => void): Exec {
  return (cmd, args) => new Promise((resolve) => {
    if (senal.aborted) return resolve({ stdout: "", stderr: "Cancelado.", code: 1 });
    execFile(cmd, args, { maxBuffer: 64 * 1024 * 1024, signal: senal, timeout: 30 * 60 * 1000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : 1) : 0;
      if (cmd === "ffmpeg" && code === 0) alTerminar();
      resolve({ stdout: String(stdout), stderr: String(stderr), code });
    });
  });
}

const EXT_AUDIO = [".wav", ".mp3", ".m4a", ".ogg"];
const MIME: Record<string, string> = { ".mp4": "video/mp4", ".png": "image/png", ".json": "application/json" };

export type DepsMotion = {
  buscarFuente?: () => Promise<string | null>;
  /** Inyectables para pruebas: detección de Remotion y lanzador del subproceso. */
  detectarRemotion?: () => Promise<EstadoRemotion>;
  lanzarRemotion?: Lanzador;
};

/** Props de la composición Remotion de cada herramienta, con el mismo plan (formato, fps, duración, paleta) que el render ffmpeg. */
function propsRemotion(h: HerramientaMotion, p: ParametrosMotion, x: PlanMotion["proyectos"][number]) {
  if (h === "creativa") return { composicion: "TituloTipografico" as const, props: propsTituloDesdeCreativa(p.entrada as EntradaCreativa, x.proyecto) };
  return { composicion: "TarjetaPublicitaria" as const, props: propsTarjetaDesdePublicidad(p.entrada as EntradaPublicidad, x.proyecto) };
}

export function ejecutoresMotion(c: ContextoEjecutores, deps: DepsMotion = {}): Record<string, Ejecutor> {
  const fuente = deps.buscarFuente ?? (() => findFont(nodeExec));
  const remotion = deps.detectarRemotion ?? (() => detectarRemotion());
  /** Historias · Doodle 2D: SVG por fotograma → MP4 con Remotion (HistoriaDoodle) o ffmpeg (librsvg). Nunca se cambia de motor en silencio. */
  const ejecutarDoodle = async (p: ParametrosMotion, t: TrabajoFila, ctx: Parameters<Ejecutor["ejecutar"]>[1], audio: { musica?: string; voz?: string }): Promise<ArchivoSalida[]> => {
    const plan = construirPlanDoodle(p);
    const estadoRemotion = p.motor && p.motor !== "ffmpeg" ? await remotion() : null;
    const decision = motorDoodle(p.motor ?? "ffmpeg", { remotion: estadoRemotion?.disponible ?? false, motivoRemotion: estadoRemotion?.motivo });
    if (decision.motor === null) throw new Error(decision.motivo ?? "El motor de render elegido no está disponible.");
    const conRemotion = decision.motor === "remotion";
    const etiquetaMotor = conRemotion ? "Remotion + ffmpeg" : "ffmpeg (librsvg)";
    const exec = execCancelable(ctx.senal, () => {});
    const trabajo = join(ctx.dir, "tmp-doodle");
    ctx.progreso(0.01, `Renderizando (motor: ${etiquetaMotor})`);
    if (decision.motivo) ctx.progreso(null, decision.motivo.slice(0, 200));
    let r: { output: string; info: { durationSec: number }; problemas: string[] };
    if (conRemotion) {
      r = await renderizarConRemotion({
        composicion: "HistoriaDoodle", props: propsDoodle(plan.historia, plan.ancho, plan.alto, plan.fps, plan.duracionSec), workDir: trabajo, exec, estado: estadoRemotion!, senal: ctx.senal, lanzar: deps.lanzarRemotion,
        alProgreso: (f) => ctx.progreso(Math.min(0.9, f * 0.9)),
      });
    } else r = await renderizarDoodleFfmpeg({ historia: plan.historia, ancho: plan.ancho, alto: plan.alto, fps: plan.fps, workDir: trabajo, exec, senal: ctx.senal, alProgreso: (f) => ctx.progreso(Math.min(0.9, f)) });
    if (r.problemas.length) throw new Error(`El vídeo no pasó la comprobación: ${r.problemas.join(" ")}`);
    const destino = join(ctx.dir, "motion.mp4");
    if (audio.musica || audio.voz) {
      ctx.progreso(null, "Mezclando audio");
      const m = await exec("ffmpeg", argsMezcla(r.output, destino, r.info.durationSec, audio.musica, audio.voz));
      if (m.code !== 0) throw new Error(`ffmpeg falló al mezclar el audio: ${m.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    } else await rename(r.output, destino);
    await rm(trabajo, { recursive: true, force: true });
    const salidas: ArchivoSalida[] = [{ nombre: "motion.mp4", mime: MIME[".mp4"], bytes: (await stat(destino)).size }];
    ctx.progreso(null, "Creando póster");
    const poster = join(ctx.dir, "poster.png");
    const pr = await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", (r.info.durationSec * 0.2).toFixed(2), "-i", localPath(destino), "-frames:v", "1", localPath(poster)]);
    if (pr.code !== 0) throw new Error(`No se pudo crear el póster: ${pr.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
    salidas.push({ nombre: "poster.png", mime: MIME[".png"], bytes: (await stat(poster)).size });
    const voces = join(ctx.dir, "voces.json");
    await writeFile(voces, JSON.stringify({ aviso: AVISO_TTS, motor: etiquetaMotor, avisoMotor: decision.motivo, estilo: "doodle", pistas: plan.pistasVoz }, null, 2), "utf8");
    salidas.push({ nombre: "voces.json", mime: MIME[".json"], bytes: (await stat(voces)).size });
    ctx.progreso(1, `Terminado (motor: ${etiquetaMotor})`);
    return salidas;
  };

  const hacer = (h: HerramientaMotion): Ejecutor => ({
    async disponible() {
      const caps = await c.motor().capacidades();
      const motivo = caps[CAPACIDAD[h]];
      if (motivo) return `Necesita ffmpeg: ${motivo}`;
      if (!(await fuente())) return "No se encontró ninguna fuente tipográfica en el sistema (necesaria para dibujar los textos). Instala una fuente como DejaVu Sans Bold.";
      return null;
    },
    validar: (parametros) => normalizarParametros(h, parametros),
    async ejecutar(t: TrabajoFila, ctx): Promise<ArchivoSalida[]> {
      const p = normalizarParametros(h, t.parametros);
      const fontFile = await fuente();
      if (!fontFile) throw new Error("No se encontró ninguna fuente tipográfica en el sistema.");
      // Motor: por defecto ffmpeg (render de siempre). Con Remotion pedido y no disponible el trabajo falla con el motivo; no se sustituye.
      const estadoRemotion = p.motor && p.motor !== "ffmpeg" ? await remotion() : null;
      const decision = motorDeHerramienta(h, p.motor ?? "ffmpeg", { remotion: estadoRemotion?.disponible ?? false, motivoRemotion: estadoRemotion?.motivo });
      if (decision.motor === null) throw new Error(decision.motivo ?? "El motor de render elegido no está disponible.");
      const conRemotion = decision.motor === "remotion";
      // Archivos subidos: siempre del dueño del trabajo y dentro de su carpeta de subidas.
      let logotipo: string | undefined;
      if (p.logotipoId) logotipo = await validarLogotipo(await c.rutaSubida(t.ownerId, p.logotipoId), [join(c.datos, "subidas", t.ownerId)]);
      const audio = async (id: string | undefined, nombre: string) => {
        if (!id) return undefined;
        const ruta = await c.rutaSubida(t.ownerId, id);
        if (!EXT_AUDIO.includes(extname(ruta).toLowerCase())) throw new Error(`El archivo de ${nombre} debe ser audio (WAV, MP3, M4A u OGG).`);
        return ruta;
      };
      const musica = await audio(p.musicaId, "música");
      const voz = await audio(p.vozId, "voz");
      if (p.estilo === "doodle") return await ejecutarDoodle(p, t, ctx, { musica, voz });
      const plan = construirPlan(p, logotipo);
      const total = plan.proyectos.reduce((a, x) => a + x.proyecto.escenas.length + 1 + (musica || voz ? 1 : 0), 0) + 1;
      let hechos = 0;
      // Con Remotion el progreso lo marca el render (lectura de «Rendered N/M»); con ffmpeg, cada proceso terminado.
      const exec = execCancelable(ctx.senal, () => { if (conRemotion) return; hechos++; ctx.progreso(Math.min(0.99, hechos / total)); });
      const nProy = plan.proyectos.length;
      let iProy = 0;
      const salidas: ArchivoSalida[] = [];
      ctx.progreso(0.01, "Renderizando");
      let primero: string | null = null;
      let durPrimero = 0;
      for (const x of plan.proyectos) {
        if (ctx.senal.aborted) throw new Error("cancelado");
        const trabajo = join(ctx.dir, `tmp-${x.formato.replace(":", "x")}`);
        ctx.progreso(null, `Renderizando ${x.formato}`);
        let r: { output: string; info: { durationSec: number }; problemas: string[] };
        if (conRemotion) {
          const rem = propsRemotion(h, p, x);
          const idx = iProy++;
          ctx.progreso(null, `Renderizando ${x.formato} (motor: Remotion + ffmpeg)`);
          r = await renderizarConRemotion({
            ...rem, workDir: trabajo, exec, estado: estadoRemotion!, senal: ctx.senal, lanzar: deps.lanzarRemotion,
            alProgreso: (f) => ctx.progreso(Math.min(0.9, ((idx + f) / nProy) * 0.9)),
          });
        } else r = await renderizarProyecto({ proyecto: x.proyecto, workDir: trabajo, exec, fontFile });
        if (r.problemas.length) throw new Error(`El vídeo no pasó la comprobación: ${r.problemas.join(" ")}`);
        const destino = join(ctx.dir, nombreSalida(p, x.formato));
        if (musica || voz) {
          ctx.progreso(null, "Mezclando audio");
          const m = await exec("ffmpeg", argsMezcla(r.output, destino, r.info.durationSec, musica, voz));
          if (m.code !== 0) throw new Error(`ffmpeg falló al mezclar el audio: ${m.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
        } else await rename(r.output, destino);
        await rm(trabajo, { recursive: true, force: true });
        if (!primero) { primero = destino; durPrimero = r.info.durationSec; }
        salidas.push({ nombre: nombreSalida(p, x.formato), mime: MIME[".mp4"], bytes: (await stat(destino)).size });
      }
      // Póster: un fotograma real del primer vídeo.
      ctx.progreso(null, "Creando póster");
      const poster = join(ctx.dir, "poster.png");
      const pr = await exec("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", (durPrimero * 0.35).toFixed(2), "-i", localPath(primero!), "-frames:v", "1", localPath(poster)]);
      if (pr.code !== 0) throw new Error(`No se pudo crear el póster: ${pr.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
      hechos++;
      salidas.push({ nombre: "poster.png", mime: MIME[".png"], bytes: (await stat(poster)).size });
      if (h === "historias") {
        const voces = join(ctx.dir, "voces.json");
        await writeFile(voces, JSON.stringify({ aviso: AVISO_TTS, pistas: plan.pistasVoz }, null, 2), "utf8");
        salidas.push({ nombre: "voces.json", mime: MIME[".json"], bytes: (await stat(voces)).size });
      }
      ctx.progreso(1, conRemotion ? "Terminado (motor: Remotion + ffmpeg)" : "Terminado");
      return salidas;
    },
  });
  return { [TIPO_TRABAJO.historias]: hacer("historias"), [TIPO_TRABAJO.publicidad]: hacer("publicidad"), [TIPO_TRABAJO.creativa]: hacer("creativa") };
}

// Reexportes de catálogos para las páginas.
export { FORMAT_RESOLUTIONS, FORMATOS_PUBLICIDAD, PALETAS, PLANTILLAS_HISTORIA, PLANTILLAS_PUBLICIDAD, PRESETS_CREATIVA, TRANSICIONES };
