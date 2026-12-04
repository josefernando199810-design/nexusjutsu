// Pantallas GENJUTSU CONTROL: /genjutsu-control (explicación y flujos), /genjutsu-control/video-referencia y
// /genjutsu-control/intercambio-movimiento (mismo flujo con su modo). Flujo de lib/lab/edicion/genjutsu-control.ts:
// subir vídeo → detectar → asignar/controles → consentimiento → clip de prueba ("genjutsu", IA) → aprobación → render completo.
// Honestidad: la detección REAL de identidades necesita un modelo (pendiente): aquí las identidades se asignan A MANO sobre un
// fotograma; el clip de prueba y el render son trabajos de IA que quedan «pendientes de validación» sin ComfyUI y modelo.
// Estado propio: tabla «genjutsu-flujos» (persistida; sobrevive a reinicios). Lo ajeno = no encontrado (también para administración).
import { ANATOMIAS, type Anatomia } from "../../genjutsu/personajes.ts";
import { PUNTOS_ORIGEN_EDITOR, filasDelEditor, mapeoDeFormulario, mapeoExplicitoDe, tieneEditorDeMapeo, type MapeoGuardado } from "../../genjutsu/anatomia/formulario.ts";
import { N_POR_DEFECTO_SERPIENTE } from "../../genjutsu/anatomia/topologias.ts";
import { avisoModoFlujo, usaModoFlujo, type AvisoAnatomia } from "../../genjutsu/anatomia/avisos.ts";
const ANATOMIA_ES: Record<Anatomia, string> = { humanoide: "humanoide (persona o personaje bípedo)", cuadrupedo: "cuadrúpedo (gato, perro, caballo…)", ave: "ave", serpentiforme: "serpentiforme", otro: "otro" };
import { createHash } from "node:crypto";
import { join } from "node:path";
import { binario, esc, ErrorHttp } from "../nucleo/http.ts";
import { crearAlmacenArchivo, type Almacen } from "../nucleo/almacen.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Servicios } from "../servicios.ts";
import {
  allowSharedReference, approveTest, assignReference, buildPanel, cancelFlow, completeRender, confirmDetection, DEFAULT_INTENSITY, panelToRequest,
  registerTestClip, requestTest, setIntensity, startFlow, startRender, TRANSITIONS, updatePanel, validateConsent,
  type Approval, type ConsentRecord, type ControlPanel, type FlowDeps, type FlowSession, type FlowState,
} from "../../edicion/genjutsu-control.ts";
import { planGenjutsu, resolvePreserve, TEST_CLIP_MAX_SECONDS, validateGenjutsu, type GenjutsuPlan, type Identity, type VideoReferenceRequest } from "../../edicion/genjutsu.ts";
import { correrFfmpeg, motivoSinIA, sonda } from "../ejecutores/video.ts";
import { ctxEjecutores, listaTrabajos } from "./video.ts";
import { localPath } from "../../video/ffmpeg.ts";
import { readFile, rm, mkdir, lstat } from "node:fs/promises";
import { TOPOLOGIAS, planearTransferencia, type TopologiaId } from "../../genjutsu/esqueletos.ts";
import { mensajeSinRutas } from "../ejecutores/genjutsu-etapas.ts";

type Modo = "video-referencia" | "intercambio-movimiento";
const MODOS: Record<Modo, { activa: string; titulo: string; ruta: string; resumen: string }> = {
  "video-referencia": { activa: "video-referencia", titulo: "Crear video con referencia", ruta: "/genjutsu-control/video-referencia", resumen: "Reinterpreta un vídeo tuyo con un prompt y, si quieres, imágenes de referencia, conservando ritmo, gestos, cámara y audio." },
  "intercambio-movimiento": { activa: "intercambio-movimiento", titulo: "Intercambio de movimiento", ruta: "/genjutsu-control/intercambio-movimiento", resumen: "Sustituye a personajes o sujetos de un vídeo por otros a partir de referencias, conservando su movimiento. Cada identidad lleva una sola referencia." },
};
const esModo = (m: unknown): m is Modo => m === "video-referencia" || m === "intercambio-movimiento";

type Flujo = {
  id: string; ownerId: string; modo: Modo; nombre: string; videoId: string; duracion: number; fps: number;
  estado: FlowState; panel: ControlPanel | null;
  /** Solo «video-referencia». */
  refVideo: { prompt: string; referencias: string[]; preserve: { ritmo: boolean; gestos: boolean; camara: boolean; audio: boolean }; testClip: { start: number; end: number } } | null;
  consentimientos: ConsentRecord[];
  testClipId?: string; aprobacion?: Approval; plan?: GenjutsuPlan; historial: { from: FlowState; to: FlowState }[];
  pruebaTrabajoId: string | null; renderTrabajoId: string | null; creadoEn: string; actualizadoEn: string;
  /** Solo «intercambio-movimiento»: anatomía del destino por identidad (lib/lab/genjutsu: transferencia exacta o adaptada). */
  anatomias?: Record<string, Anatomia>;
  /** Solo «intercambio-movimiento»: mapeo explícito de huesos humano -> ave/serpentiforme por identidad (validado en el servidor). */
  mapeos?: Record<string, MapeoGuardado>;
  /** Opciones de las etapas de GENJUTSU (bloque U1): topología de pose del origen, punto inicial de SAM 2 por personaje, interpolación (RIFE) y restauración (SeedVR2). */
  opciones?: OpcionesEtapas;
};
/** `puntos`: por identidad (en «video-referencia», «video»), coordenadas 0..1 del PRIMER fotograma (x → derecha, y → abajo). */
export type OpcionesEtapas = { topologiaOrigen?: TopologiaId; puntos?: Record<string, { x: number; y: number }[]>; interpolar?: boolean; fpsInterpolado?: number; restaurar?: boolean };
const tablas = new WeakMap<Servicios, Almacen<Flujo>>();
const tabla = (s: Servicios) => { let t = tablas.get(s); if (!t) { t = crearAlmacenArchivo<Flujo>(join(s.datos, "tablas"), "genjutsu-flujos"); tablas.set(s, t); } return t; };

const err400 = (errores: string[]) => new ErrorHttp(400, errores.join(" "));
const num = (f: URLSearchParams, k: string) => { const v = f.get(k); return v === null || v.trim() === "" ? NaN : Number(v); };

async function propio(c: Ctx, id: string | null | undefined): Promise<Flujo> {
  const f = id && /^[\w-]{1,64}$/.test(id) ? await tabla(c.s).get(id) : null;
  if (!f || f.ownerId !== c.v.usuario!.id) throw new ErrorHttp(404, "Flujo no encontrado.");
  return f;
}
async function miVideo(c: Ctx, id: string | null | undefined) {
  const f = id && /^[\w-]{1,64}$/.test(id) ? await c.s.subidas.obtener(actores(c.v.usuario!).trabajos, id).catch(() => null) : null;
  if (!f || f.ownerId !== c.v.usuario!.id || f.tipo !== "video") throw new ErrorHttp(404, "Vídeo no encontrado.");
  return f;
}
/** Imágenes del usuario (únicas referencias que puede usar). */
async function misImagenes(c: Ctx) { return c.s.subidas.listar(c.v.usuario!, "imagen"); }
async function dependencias(c: Ctx, f: Flujo): Promise<FlowDeps> {
  const ids = new Set((await misImagenes(c)).map((i) => i.id));
  return {
    access: { userId: f.ownerId, canUseReference: (u, id) => u === f.ownerId && ids.has(id) },
    consent: { find: (u, i, r) => (u === f.ownerId ? f.consentimientos.find((x) => x.identityId === i && x.referenceId === r) : undefined) },
    now: () => new Date().toISOString(),
  };
}
const sesionDe = (f: Flujo): FlowSession => ({ state: f.estado, panel: f.panel as ControlPanel, userId: f.ownerId, testClipId: f.testClipId, approval: f.aprobacion, plan: f.plan, history: f.historial });
function volcar(f: Flujo, s: FlowSession): Flujo {
  return { ...f, estado: s.state, panel: s.panel, testClipId: s.testClipId, aprobacion: s.approval, plan: s.plan, historial: s.history, actualizadoEn: new Date().toISOString() };
}
async function guardar(c: Ctx, f: Flujo) { await tabla(c.s).update(f.id, { ...f, actualizadoEn: new Date().toISOString() }); }
const mover = (f: Flujo, a: FlowState, patch: Partial<Flujo> = {}): Flujo => {
  if (!TRANSITIONS[f.estado].includes(a)) throw new ErrorHttp(409, `No se puede pasar de «${f.estado}» a «${a}».`);
  return { ...f, ...patch, estado: a, historial: [...f.historial, { from: f.estado, to: a }] };
};
const resultado = <T,>(r: { ok: true; value: T } | { ok: false; errors: string[] }): T => { if (!r.ok) throw err400(r.errors); return r.value; };

/** Petición validable (genjutsu.ts) de un flujo, según su modo. */
function peticion(f: Flujo) {
  if (f.modo === "intercambio-movimiento") return { ...panelToRequest(f.panel!), anatomias: f.anatomias ?? {}, mapeos: mapeosEfectivos(f), ...extrasPeticion(f) };
  const r = f.refVideo!;
  return { tool: "video-referencia", videoId: f.videoId, duration: f.duracion, prompt: r.prompt, referenceIds: r.referencias, preserve: r.preserve, ...extrasPeticion(f) } as VideoReferenceRequest;
}
/** Sujetos del flujo a los que se les pide un punto inicial: identidades con referencia (intercambio) o «video» (con referencia). */
function sujetosPunto(f: Flujo): { id: string; etiqueta: string; asignado: boolean }[] {
  if (f.modo !== "intercambio-movimiento") return [{ id: "video", etiqueta: "El sujeto del vídeo", asignado: true }];
  return (f.panel?.controls ?? []).map((x) => ({ id: x.identityId, etiqueta: `Identidad ${x.number}`, asignado: !!x.referenceId }));
}
/** Campos de etapas que viajan en la petición del trabajo (los lee ejecutores/genjutsu-etapas.ts: topologiaOrigen, puntos, interpolar, fpsInterpolado, restaurar). */
function extrasPeticion(f: Flujo): Record<string, unknown> {
  const o = f.opciones;
  if (!o) return {};
  const out: Record<string, unknown> = {};
  if (o.topologiaOrigen) out.topologiaOrigen = o.topologiaOrigen;
  const vigentes = new Set(sujetosPunto(f).filter((x) => x.asignado).map((x) => x.id));
  const pts = Object.fromEntries(Object.entries(o.puntos ?? {}).filter(([k, v]) => vigentes.has(k) && v.length > 0));
  if (Object.keys(pts).length) out.puntos = pts;
  if (o.interpolar) { out.interpolar = true; if (o.fpsInterpolado) out.fpsInterpolado = o.fpsInterpolado; }
  if (o.restaurar) out.restaurar = true;
  return out;
}
/** Personajes con referencia a los que les falta el punto inicial cuando hay varios (SAM 2 los necesita: la etapa 2 queda bloqueada con su motivo, no se inventa uno). */
function sinPunto(f: Flujo): string[] {
  const asignados = sujetosPunto(f).filter((x) => x.asignado);
  if (f.modo !== "intercambio-movimiento" || asignados.length < 2) return [];
  return asignados.filter((x) => !(f.opciones?.puntos?.[x.id]?.length)).map((x) => x.etiqueta);
}
/** La topología del origen debe tener transferencia posible a la anatomía de cada personaje con referencia (p. ej. un origen animal no mueve a un humano). */
function comprobarTopologia(f: Flujo, topo: TopologiaId | undefined): void {
  if (!topo) return;
  for (const sj of sujetosPunto(f).filter((x) => x.asignado)) {
    const anat = f.modo === "intercambio-movimiento" ? f.anatomias?.[sj.id] ?? "humanoide" : "humanoide";
    const r = planearTransferencia(topo, anat);
    if (!r.ok) throw new ErrorHttp(400, `${sj.etiqueta}: ${r.error}`);
  }
}
/** Valida el formulario de opciones de etapas (servidor). Los puntos van en % del fotograma (0 a 100) y se guardan como 0..1. */
function opcionesDeFormulario(f: Flujo, form: URLSearchParams): OpcionesEtapas {
  const out: OpcionesEtapas = {};
  const topo = (form.get("topologia") ?? "").trim();
  if (topo) {
    if (!Object.hasOwn(TOPOLOGIAS, topo)) throw new ErrorHttp(400, "La topología de pose del origen no es válida.");
    out.topologiaOrigen = topo as TopologiaId;
  }
  const puntos: Record<string, { x: number; y: number }[]> = {};
  const sujetos = sujetosPunto(f);
  for (const k of form.keys()) {
    const m = /^pt_(.+)_[xy]$/.exec(k);
    if (m && !sujetos.some((x) => x.id === m[1])) throw new ErrorHttp(400, "Hay un punto para un personaje que no existe en este flujo.");
  }
  for (const sj of sujetos) {
    const xs = (form.get(`pt_${sj.id}_x`) ?? "").trim(), ys = (form.get(`pt_${sj.id}_y`) ?? "").trim();
    if (!xs && !ys) continue;
    const x = xs ? Number(xs) : NaN, y = ys ? Number(ys) : NaN;
    if (!xs || !ys) throw new ErrorHttp(400, `${sj.etiqueta}: indica la X y la Y del punto (o deja las dos vacías).`);
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 100 || y < 0 || y > 100) throw new ErrorHttp(400, `${sj.etiqueta}: el punto debe estar dentro del fotograma (valores entre 0 y 100 %).`);
    puntos[sj.id] = [{ x: Math.round(x * 100) / 10000, y: Math.round(y * 100) / 10000 }];
  }
  if (Object.keys(puntos).length) out.puntos = puntos;
  if (form.has("interpolar")) {
    const fps = num(form, "fps_interp");
    if (!Number.isFinite(fps) || fps > 240) throw new ErrorHttp(400, "Indica los fotogramas por segundo objetivo de la interpolación (hasta 240).");
    if (fps <= f.fps) throw new ErrorHttp(400, `El objetivo (${fps} fps) debe superar los ${Math.round(f.fps * 100) / 100} fps del vídeo: si no, no hay nada que interpolar.`);
    out.interpolar = true; out.fpsInterpolado = fps;
  }
  if (form.has("restaurar")) out.restaurar = true;
  return out;
}

/** Mapeos explícitos vigentes (solo identidades cuya anatomía actual admite editor y con alguna pareja). */
function mapeosEfectivos(f: Flujo): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [id, g] of Object.entries(f.mapeos ?? {})) {
    const a = f.anatomias?.[id];
    if (a && g.pares.length > 0) { const m = mapeoExplicitoDe(a, g); if (m) out[id] = m; }
  }
  return out;
}
const paresConsentimiento = (f: Flujo): { identityId: string; referenceId: string }[] =>
  f.modo === "intercambio-movimiento" ? f.panel!.controls.filter((x) => x.referenceId).map((x) => ({ identityId: x.identityId, referenceId: x.referenceId! })) : f.refVideo!.referencias.map((r) => ({ identityId: "video", referenceId: r }));
const ventanaPrueba = (f: Flujo) => (f.modo === "intercambio-movimiento" ? f.panel!.testClip : f.refVideo!.testClip);

/** Sincroniza el flujo con sus trabajos (prueba terminada → clip registrado; render terminado → completado). */
async function sincronizar(c: Ctx, f: Flujo): Promise<Flujo> {
  const tr = c.s.almacenes.trabajos;
  const hecho = async (id: string | null) => { const t = id ? await tr.get(id) : null; return t && t.estado === "completado" && t.salidas.some((s) => s.mime === "video/mp4") ? t : null; };
  if (f.estado === "probar" && !f.testClipId) {
    const t = await hecho(f.pruebaTrabajoId);
    if (t) { f = f.modo === "intercambio-movimiento" ? volcar(f, resultado(registerTestClip(sesionDe(f), t.id))) : { ...f, testClipId: t.id }; await guardar(c, f); }
  } else if (f.estado === "renderizar") {
    const t = await hecho(f.renderTrabajoId);
    if (t) { f = f.modo === "intercambio-movimiento" ? volcar(f, resultado(completeRender(sesionDe(f)))) : mover(f, "completado"); await guardar(c, f); }
  }
  return f;
}

const PASOS_SWAP: [FlowState, string][] = [["detectar", "1. Identidades"], ["asignar", "2. Referencias y controles"], ["probar", "3. Clip de prueba"], ["aprobar", "4. Aprobación"], ["renderizar", "5. Render completo"], ["completado", "Listo"]];
const PASOS_REF = PASOS_SWAP.filter(([e]) => e !== "detectar").map(([e, t], i) => [e, t.replace(/^\d/, String(i + 1))] as [FlowState, string]);
const ETIQUETA_ESTADO: Record<FlowState, string> = { detectar: "Identidades", asignar: "Controles", probar: "Prueba", aprobar: "Aprobado", renderizar: "Renderizando", completado: "Completado", cancelado: "Cancelado" };

const pasos = (f: Flujo) => `<ol class="nx-pasos" aria-label="Pasos del flujo">${(f.modo === "intercambio-movimiento" ? PASOS_SWAP : PASOS_REF).map(([e, t]) => `<li${e === f.estado ? ` aria-current="step" class="nx-paso nx-paso--actual"` : ` class="nx-paso"`}>${esc(t)}</li>`).join("")}</ol>`;

async function listarFlujos(c: Ctx, modo?: Modo) {
  return (await tabla(c.s).list()).filter((f) => f.ownerId === c.v.usuario!.id && (!modo || f.modo === modo)).sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
}
const filaFlujo = (f: Flujo) => `<li><a href="${esc(MODOS[f.modo].ruta)}?f=${esc(f.id)}">${esc(f.nombre)}</a> ${insignia(ETIQUETA_ESTADO[f.estado], f.estado === "completado" ? "ok" : f.estado === "cancelado" ? "error" : "info")} <span class="nx-texto-2 nx-pequeno">${esc(MODOS[f.modo].titulo)} · ${esc(fecha(f.creadoEn))}</span></li>`;

// ---------- páginas ----------
async function paginaPortada(c: Ctx) {
  const flujos = await listarFlujos(c);
  const tarj = (m: Modo) => `<section class="nx-tarjeta"><h2>${esc(MODOS[m].titulo)}</h2><p>${esc(MODOS[m].resumen)}</p><p><a class="nx-boton nx-boton--primario" href="${esc(MODOS[m].ruta)}">Abrir</a></p></section>`;
  return pagina(c.v, {
    titulo: "GENJUTSU CONTROL", activa: "genjutsu", cuerpo: `<link rel="stylesheet" href="/estatico/genjutsu.css">
<p>Dos herramientas para transformar vídeos tuyos con control de identidades. Siempre se genera primero un <strong>clip de prueba</strong> (máx. ${TEST_CLIP_MAX_SECONDS} s) y el render completo solo empieza cuando tú lo apruebas. Cada referencia necesita tu <strong>consentimiento</strong> registrado.</p>
<div class="nx-rejilla nx-rejilla--2">${tarj("video-referencia")}${tarj("intercambio-movimiento")}</div>
${tarjeta("Tus flujos", flujos.length ? `<ul class="nx-lista-flujos">${flujos.map(filaFlujo).join("")}</ul>` : `<p class="nx-vacio">Aún no has empezado ningún flujo.</p>`)}`,
  });
}

async function paginaModo(c: Ctx, modo: Modo, idFlujo: string | null) {
  const M = MODOS[modo];
  const motivo = await motivoSinIA(ctxEjecutores(c));
  let cuerpo = `<link rel="stylesheet" href="/estatico/genjutsu.css"><script src="/estatico/genjutsu.js" defer></script><p>${esc(M.resumen)}</p>${motivo ? pendiente(motivo, "Puedes preparar todo el flujo; la prueba y el render quedarán pendientes de validación hasta que haya motor y modelo.") : ""}`;
  if (idFlujo) {
    const f = await sincronizar(c, await propio(c, idFlujo));
    if (f.modo !== modo) throw new ErrorHttp(404, "Flujo no encontrado.");
    return pagina(c.v, { titulo: M.titulo, activa: M.activa, cuerpo: cuerpo + `<p><a href="${esc(M.ruta)}">← Todos los flujos de esta herramienta</a></p>` + (await vistaFlujo(c, f)) });
  }
  const videos = await c.s.subidas.listar(c.v.usuario!, "video");
  const flujos = await listarFlujos(c, modo);
  cuerpo += tarjeta("Nuevo flujo", formulario(c.v, "/genjutsu-control/nuevo", `<input type="hidden" name="modo" value="${modo}">
<label>Nombre del flujo <input name="nombre" maxlength="80" placeholder="p. ej. Gatos bailando"></label>
<label>Vídeo de origen <select name="v" id="gj-video" required>${videos.length ? videos.map((v) => `<option value="${esc(v.id)}">${esc(v.nombre)}</option>`).join("") : `<option value="">(sube un vídeo)</option>`}</select></label>
<label>Subir un vídeo nuevo (MP4, MOV o WebM) <input type="file" id="gj-subir" accept="video/mp4,video/quicktime,video/webm" data-subir="video" data-destino="gj-nuevo"></label><input type="hidden" id="gj-nuevo"><span id="gj-subir-estado" class="nx-pequeno" role="status"></span>
<button class="nx-boton nx-boton--primario" type="submit">Empezar flujo</button>`, `class="nx-form"`));
  cuerpo += tarjeta("Tus flujos", flujos.length ? `<ul class="nx-lista-flujos">${flujos.map(filaFlujo).join("")}</ul>` : `<p class="nx-vacio">Aún no hay flujos de esta herramienta.</p>`);
  return pagina(c.v, { titulo: M.titulo, activa: M.activa, cuerpo });
}

async function vistaFlujo(c: Ctx, f: Flujo): Promise<string> {
  const a = (accion: string, texto: string, o: { clase?: string; campos?: Record<string, string>; confirmar?: string } = {}) => botonAccion(c.v, `/genjutsu-control/${f.id}/${accion}`, texto, { clase: o.clase, campos: { ...o.campos }, confirmar: o.confirmar });
  const imgs = await misImagenes(c);
  const u = actores(c.v.usuario!).trabajos;
  const trabajo = async (id: string | null) => (id ? (await c.s.trabajos.obtener(u, id).catch(() => null)) : null);
  let h = `<h2 class="nx-h2">${esc(f.nombre)}</h2>${pasos(f)}`;
  h += `<video controls preload="metadata" class="nx-medio" src="/subidas/${esc(f.videoId)}" aria-label="Vídeo de origen"></video><p class="nx-pequeno nx-texto-2">Vídeo de origen · ${f.duracion.toFixed(1)} s</p>`;
  if (f.estado === "cancelado") return h + `<p>${insignia("Cancelado", "error")} Este flujo se canceló.</p>` + a("eliminar", "Eliminar flujo", { clase: "nx-boton--peligro", confirmar: "¿Eliminar este flujo?" });
  const swap = f.modo === "intercambio-movimiento";
  const panel = f.panel;

  // Paso 1: identidades (solo intercambio de movimiento).
  if (swap && f.estado === "detectar") {
    h += tarjeta("1. Identidades del vídeo", `${pendiente("La detección automática de identidades necesita un modelo de visión en ComfyUI (pendiente de validación en el PC). Mientras tanto asígnalas a mano: elige un fotograma y dibuja un recuadro alrededor de cada persona o sujeto.")}
<div class="nx-editor" data-editor-ident data-video="${esc(f.videoId)}" data-duracion="${f.duracion}">
<div class="nx-lienzo-caja"><canvas id="gj-lienzo" class="nx-lienzo" width="960" height="540" aria-label="Fotograma para dibujar el recuadro de una identidad" tabindex="0"></canvas></div>
<div class="nx-fila"><label>Instante (s) <input type="number" id="gj-t" min="0" max="${f.duracion}" step="0.1" value="0"></label><button type="button" class="nx-boton" id="gj-cargar">Cargar fotograma</button></div></div>
${formulario(c.v, `/genjutsu-control/${f.id}/identidad`, `<input type="hidden" name="t" id="gj-f-t" value="0"><div class="nx-rejilla nx-rejilla--2"><label>Izquierda (% del ancho) <input type="number" name="x" id="gj-f-x" min="0" max="100" step="0.1" required></label><label>Arriba (% del alto) <input type="number" name="y" id="gj-f-y" min="0" max="100" step="0.1" required></label><label>Ancho (%) <input type="number" name="w" id="gj-f-w" min="1" max="100" step="0.1" required></label><label>Alto (%) <input type="number" name="h" id="gj-f-h" min="1" max="100" step="0.1" required></label></div><button class="nx-boton nx-boton--primario" type="submit">Añadir identidad</button>`, `class="nx-form"`)}
${panel!.identities.length ? `<ul class="nx-lista-ident">${panel!.identities.map((i) => `<li><img class="nx-miniatura" src="/genjutsu-control/miniatura/${esc(f.id)}/${esc(i.id)}" alt="Identidad ${i.number}" width="64" height="64"> <strong>Identidad ${i.number}</strong> <span class="nx-texto-2 nx-pequeno">asignada a mano · ${esc(i.id)}</span> ${a("quitar-identidad", "Quitar", { clase: "nx-boton--pequeno", campos: { identidad: i.id } })}</li>`).join("")}</ul>${a("confirmar", "Confirmar identidades y continuar", { clase: "nx-boton--primario" })}` : `<p class="nx-vacio">Aún no has añadido ninguna identidad.</p>`}`);
  }

  // Paso 2: controles.
  const editable = f.estado === "asignar" || f.estado === "probar" || f.estado === "aprobar";
  if (editable) {
    const opcRef = (sel?: string) => `<option value="">(sin referencia: se conserva)</option>${imgs.map((i) => `<option value="${esc(i.id)}"${i.id === sel ? " selected" : ""}>${esc(i.nombre)}</option>`).join("")}`;
    const pres = swap ? panel!.preserve : { ...f.refVideo!.preserve, labios: false };
    const chk = (n: string, t: string, v: boolean) => `<label class="nx-check"><input type="checkbox" name="p_${n}" value="1"${v ? " checked" : ""}> ${t}</label>`;
    const ven = ventanaPrueba(f);
    let campos = "";
    if (swap) {
      const usos = new Map<string, number>(); for (const x of panel!.controls) if (x.referenceId) usos.set(x.referenceId, (usos.get(x.referenceId) ?? 0) + 1);
      campos += panel!.controls.map((x) => `<fieldset class="nx-identidad"><legend><img class="nx-miniatura" src="/genjutsu-control/miniatura/${esc(f.id)}/${esc(x.identityId)}" alt="" width="48" height="48"> Identidad ${x.number}</legend>
<label>Referencia <select name="ref_${esc(x.identityId)}">${opcRef(x.referenceId)}</select></label>
<label>El sustituto es <select name="anat_${esc(x.identityId)}">${ANATOMIAS.map((a) => `<option value="${a}"${(f.anatomias?.[x.identityId] ?? "humanoide") === a ? " selected" : ""}>${esc(ANATOMIA_ES[a])}</option>`).join("")}</select></label>
${editorMapeo(x.identityId, f.anatomias?.[x.identityId] ?? "humanoide", f.mapeos?.[x.identityId])}
${avisosFlujoSelector(f.anatomias?.[x.identityId] ?? "humanoide", (mapeosEfectivos(f) as Record<string, unknown>)[x.identityId] !== undefined)}
<label>Intensidad del cambio (0 a 1) <input type="number" name="int_${esc(x.identityId)}" min="0" max="1" step="0.05" value="${x.intensity}"></label>
${x.referenceId && (usos.get(x.referenceId) ?? 0) > 1 ? `<label class="nx-check"><input type="checkbox" name="compartir" value="${esc(x.referenceId)}"${panel!.allowShared.includes(x.referenceId) ? " checked" : ""}> Permitir que esta referencia se use en varias identidades (a propósito)</label>` : ""}</fieldset>`).join("");
      campos += `<p class="nx-pequeno">${insignia("Bloqueo anti-mezcla activo", "ok")} Cada identidad lleva una sola referencia y una referencia no se reparte entre identidades salvo que lo permitas.</p>`;
    } else {
      campos += `<label>Cómo quieres reinterpretar el vídeo <textarea name="prompt" rows="3" maxlength="2000" required>${esc(f.refVideo!.prompt)}</textarea></label>
<fieldset><legend>Referencias (opcionales)</legend>${imgs.length ? imgs.map((i) => `<label class="nx-check"><input type="checkbox" name="refs" value="${esc(i.id)}"${f.refVideo!.referencias.includes(i.id) ? " checked" : ""}> <img src="/subidas/${esc(i.id)}" alt="" width="40" height="40" loading="lazy"> ${esc(i.nombre)}</label>`).join("") : `<p class="nx-vacio">Sube imágenes en «Crear video» o «Crear imagen» para usarlas como referencia.</p>`}</fieldset>`;
    }
    campos += `<fieldset><legend>Qué se conserva del original</legend>${chk("ritmo", "Ritmo y duración", pres.ritmo)}${chk("gestos", "Movimientos y gestos", pres.gestos)}${chk("camara", "Cámara", pres.camara)}${chk("audio", "Audio", pres.audio)}${swap ? chk("labios", "Labios (sincronía)", panel!.preserve.labios) : ""}</fieldset>
<div class="nx-fila"><label>Clip de prueba: desde (s) <input type="number" name="test_ini" min="0" max="${f.duracion}" step="0.1" value="${ven.start}"></label><label>Duración (máx. ${TEST_CLIP_MAX_SECONDS} s) <input type="number" name="test_dur" min="0.5" max="${TEST_CLIP_MAX_SECONDS}" step="0.1" value="${Math.round((ven.end - ven.start) * 10) / 10}"></label></div>`;
    h += tarjeta("2. Controles", `${f.estado !== "asignar" ? `<p class="nx-pequeno nx-aviso">Si cambias algo, la prueba y la aprobación anteriores dejan de valer y se vuelve a este paso.</p>` : ""}${formulario(c.v, `/genjutsu-control/${f.id}/panel`, `${campos}<button class="nx-boton nx-boton--primario" type="submit">Guardar controles</button>`, `class="nx-form"`)}`);
    // Consentimiento.
    const pares = paresConsentimiento(f);
    const nombreImg = (id: string) => imgs.find((i) => i.id === id)?.nombre ?? id;
    h += tarjeta("Consentimiento", pares.length ? `<p class="nx-pequeno">Para usar la imagen de una persona o una obra ajena necesitas su autorización. Sin este registro no se puede generar la prueba ni el render.</p><ul class="nx-lista-consent">${pares.map((p) => {
      const reg = f.consentimientos.find((x) => x.identityId === p.identityId && x.referenceId === p.referenceId);
      const etq = p.identityId === "video" ? `Referencia «${esc(nombreImg(p.referenceId))}»` : `Identidad ${panel!.identities.find((i) => i.id === p.identityId)?.number ?? "?"} ← «${esc(nombreImg(p.referenceId))}»`;
      return reg ? `<li>${etq}: ${insignia("Consentimiento registrado", "ok")} <span class="nx-pequeno nx-texto-2">por ${esc(reg.grantedBy)} · ${esc(fecha(reg.at))}</span></li>`
        : `<li>${etq}: ${formulario(c.v, `/genjutsu-control/${f.id}/consentimiento`, `<input type="hidden" name="identidad" value="${esc(p.identityId)}"><input type="hidden" name="referencia" value="${esc(p.referenceId)}"><label class="nx-check"><input type="checkbox" name="acepto" value="1" required> Declaro que tengo autorización de la persona o titular de la imagen para usar esta referencia en este vídeo.</label><button class="nx-boton nx-boton--pequeno" type="submit">Registrar consentimiento</button>`, `class="nx-form"`)}</li>`;
    }).join("")}</ul>` : `<p class="nx-vacio">${swap ? "Asigna una referencia a alguna identidad" : "Elige referencias"} para registrar el consentimiento.</p>`);
  }

  if (editable) h += tarjetaOpcionesEtapas(c, f);

  // Paso 3-5: prueba, aprobación y render.
  const tp = await trabajo(f.pruebaTrabajoId), tr = await trabajo(f.renderTrabajoId);
  if (f.estado === "asignar" || f.estado === "probar") {
    h += tarjeta("3. Clip de prueba", `${f.estado === "probar" && f.testClipId ? `<p>${insignia("Clip de prueba listo", "ok")} Revísalo y, si te gusta, apruébalo.</p>` : ""}${tp ? listaTrabajos(c, [tp]) : `<p class="nx-pequeno nx-texto-2">Aún no se ha generado ningún clip de prueba.</p>`}
${f.estado === "probar" && f.testClipId ? botonAccion(c.v, `/genjutsu-control/${f.id}/aprobar`, "Aprobar este clip de prueba", { clase: "nx-boton--primario", campos: { clip: f.testClipId } }) : ""}
${botonAccion(c.v, `/genjutsu-control/${f.id}/probar`, tp ? "Generar la prueba de nuevo" : "Generar clip de prueba", { clase: f.testClipId ? "" : "nx-boton--primario" })}`);
  }
  if (f.estado === "aprobar" || f.estado === "renderizar" || f.estado === "completado") {
    h += tarjeta("Clip de prueba aprobado", `${tp ? listaTrabajos(c, [tp]) : ""}<p class="nx-pequeno">${f.aprobacion ? `Aprobado por ${esc(f.aprobacion.by)} · ${esc(fecha(f.aprobacion.at))}.` : ""}</p>`);
  }
  if (f.estado === "aprobar") h += tarjeta("5. Render completo", `<p>Con la aprobación vigente puedes lanzar el render del vídeo completo.</p>${a("renderizar", "Renderizar el vídeo completo", { clase: "nx-boton--primario" })}`);
  if (f.estado === "renderizar" || f.estado === "completado") h += tarjeta(f.estado === "completado" ? "Resultado" : "Render completo", (tr ? listaTrabajos(c, [tr]) : "") + avisosFlujoResultado(f));
  if (tp || tr) h += await tarjetaEtapas(c, tr ?? tp);
  if (f.plan) h += `<details class="nx-plan-detalle"><summary>Plan y restricciones</summary><ul>${f.plan.constraints.map((x) => `<li>${esc(x)}</li>`).join("")}${f.plan.warnings.map((x) => `<li>${esc(x)}</li>`).join("")}</ul></details>`;
  h += `<div class="nx-acciones">${f.estado === "probar" || f.estado === "aprobar" ? a("reasignar", "Volver a los controles") : ""}${f.estado !== "completado" ? a("cancelar", "Cancelar flujo", { clase: "nx-boton--peligro", confirmar: "¿Cancelar este flujo?" }) : a("eliminar", "Eliminar flujo", { clase: "nx-boton--peligro", confirmar: "¿Eliminar este flujo?" })}</div>`;
  return h;
}

// ---------- opciones de las etapas y su estado (bloque U1) ----------
const num2 = (v: number) => (Math.round(v * 1000) / 10).toString();
/** Punto inicial por personaje (clic sobre el primer fotograma o campos X/Y en %), topología del origen, interpolación y restauración. */
function tarjetaOpcionesEtapas(c: Ctx, f: Flujo): string {
  const o = f.opciones ?? {};
  const sujetos = sujetosPunto(f);
  const img = `/editar-video/fotograma/${encodeURIComponent(f.videoId)}?t=0`;
  const cajas = f.modo === "intercambio-movimiento" ? (f.panel?.identities ?? []).filter((i) => i.frame === 0).map((i) => `<span class="nx-caja-ident" style="left:${i.box.x * 100}%;top:${i.box.y * 100}%;width:${i.box.w * 100}%;height:${i.box.h * 100}%" aria-hidden="true"></span>`).join("") : "";
  const marcas = sujetos.map((sj, k) => { const p = o.puntos?.[sj.id]?.[0]; return `<span class="nx-punto" data-punto-de="${esc(sj.id)}" style="left:${p ? p.x * 100 : 0}%;top:${p ? p.y * 100 : 0}%"${p ? "" : " hidden"} aria-hidden="true">${k + 1}</span>`; }).join("");
  const filas = sujetos.map((sj, k) => { const p = o.puntos?.[sj.id]?.[0];
    return `<li class="nx-fila-punto"><label class="nx-check"><input type="radio" name="gj-sel" value="${esc(sj.id)}"${k === 0 ? " checked" : ""}> ${k + 1}. ${esc(sj.etiqueta)}${sj.asignado ? "" : " (sin referencia: no se usará)"}</label>
<label>X (%) <input type="number" name="pt_${esc(sj.id)}_x" data-pt-x="${esc(sj.id)}" min="0" max="100" step="0.1" value="${p ? num2(p.x) : ""}"></label><label>Y (%) <input type="number" name="pt_${esc(sj.id)}_y" data-pt-y="${esc(sj.id)}" min="0" max="100" step="0.1" value="${p ? num2(p.y) : ""}"></label></li>`; }).join("");
  const topos = (Object.keys(TOPOLOGIAS) as TopologiaId[]).map((t) => `<option value="${t}"${o.topologiaOrigen === t ? " selected" : ""}>${esc(TOPOLOGIAS[t].nombre)}</option>`).join("");
  const faltan = sinPunto(f);
  const cuerpo = `<p class="nx-pequeno nx-texto-2">Estos ajustes alimentan las 16 etapas (seguimiento SAM 2, pose, interpolación y restauración). Con un solo personaje y sin punto se usa el centro del encuadre (se avisa); con varios, SAM 2 necesita el punto de cada uno.</p>
${faltan.length ? `<p class="nx-pendiente" role="status" data-faltan-puntos>Hay varios personajes con referencia y falta el punto de: ${esc(faltan.join(", "))}. Puedes generar igualmente, pero la etapa de seguimiento (2) quedará bloqueada hasta que lo marques.</p>` : ""}
${formulario(c.v, `/genjutsu-control/${f.id}/opciones`, `<div class="nx-form">
<label>Anatomía / topología de pose del origen (el vídeo que subiste) <select name="topologia"><option value=""${o.topologiaOrigen ? "" : " selected"}>Automática (persona: DWPose)</option>${topos}</select></label>
<p class="nx-pequeno nx-texto-2">Si el origen es un animal elige «Cuadrúpedo AP-10K»: se usará AnimalPose y no un esqueleto humano. La anatomía del sustituto se elige arriba, por identidad.</p>
<fieldset><legend>Dónde está cada personaje en el primer fotograma (punto inicial para SAM 2)</legend>
<div class="nx-puntos" data-puntos><div class="nx-puntos-caja"><img id="gj-puntos-img" class="nx-puntos-img" src="${esc(img)}" alt="Primer fotograma del vídeo: haz clic sobre cada personaje" width="960" height="540">${cajas}${marcas}</div>
<p class="nx-pequeno" id="gj-puntos-ayuda">Elige un personaje de la lista y haz clic sobre él en el fotograma; sin JavaScript escribe la X y la Y en % (0 = izquierda/arriba, 100 = derecha/abajo).</p></div>
<ul class="nx-lista-puntos">${filas}</ul></fieldset>
<label class="nx-check"><input type="checkbox" name="interpolar" value="1"${o.interpolar ? " checked" : ""}> Interpolar (RIFE): más fotogramas por segundo</label>
<label>Fotogramas por segundo objetivo (el vídeo tiene ${Math.round(f.fps * 100) / 100}) <input type="number" name="fps_interp" min="${Math.floor(f.fps) + 1}" max="240" step="1" value="${o.fpsInterpolado ?? ""}"></label>
<label class="nx-check"><input type="checkbox" name="restaurar" value="1"${o.restaurar ? " checked" : ""}> Restaurar / escalar (SeedVR2): recupera detalle al final</label>
<button class="nx-boton nx-boton--primario" type="submit">Guardar opciones de etapas</button></div>`)}`;
  return tarjeta("Puntos y etapas opcionales", cuerpo, 'id="gj-opciones"');
}

type EtapaVista = { numero: number | null; titulo: string; estado: string; motivo: string; reutilizada: boolean };
const TEXTO_ETAPA: Record<string, [string, "ok" | "aviso" | "error" | "pendiente" | "info"]> = {
  completada: ["Completada", "ok"], bloqueada: ["Bloqueada", "pendiente"], fallida: ["Fallida", "error"], "en-curso": ["En curso", "aviso"], pendiente: ["Pendiente", "info"], cancelada: ["Cancelada", "info"],
};
/** Lee estado-etapas.json de un trabajo PROPIO (≤1 MB, archivo regular, acotado y sin rutas). null si aún no existe. */
async function leerEtapasDe(c: Ctx, t: { id: string; salidas: { nombre: string }[] }): Promise<{ etapas: EtapaVista[]; error: string | null } | null> {
  if (!t.salidas.some((x) => x.nombre === "estado-etapas.json")) return null;
  try {
    const { ruta } = await c.s.trabajos.rutaSalida(actores(c.v.usuario!).trabajos, t.id, "estado-etapas.json");
    const st = await lstat(ruta);
    if (!st.isFile() || st.size > 1_000_000) return null;
    const j = JSON.parse(await readFile(ruta, "utf8")) as { etapas?: unknown; error?: unknown };
    if (!Array.isArray(j.etapas)) return null;
    const etapas = j.etapas.slice(0, 32).filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null).map((e) => ({
      numero: typeof e.numero === "number" ? e.numero : null, titulo: typeof e.titulo === "string" ? e.titulo.slice(0, 80) : String(e.stageId ?? "Etapa").slice(0, 80),
      estado: typeof e.estado === "string" ? e.estado : "pendiente", motivo: typeof e.motivo === "string" ? mensajeSinRutas(e.motivo) : "", reutilizada: e.reutilizada === true,
    }));
    return { etapas, error: typeof j.error === "string" && j.error ? mensajeSinRutas(j.error) : null };
  } catch { return null; }
}
/** Estado de las 16 etapas del último trabajo del flujo, con el motivo de bloqueo en lenguaje claro (solo para su dueño). */
async function tarjetaEtapas(c: Ctx, t: import("../nucleo/trabajos.ts").TrabajoFila | null): Promise<string> {
  if (!t) return "";
  const e = await leerEtapasDe(c, t);
  if (!e) return tarjeta("Etapas de GENJUTSU", `<p class="nx-pequeno nx-texto-2" data-etapas="sin-datos">El trabajo «${esc(t.titulo)}» (${esc(t.estado)}) todavía no ha escrito el estado de las etapas${t.estado === "pendiente-validacion" ? `: ${esc(t.mensaje ?? "falta el motor")}` : "."}</p>`, 'id="gj-etapas"');
  const cuenta = (x: string) => e.etapas.filter((y) => y.estado === x).length;
  const filas = e.etapas.map((x) => { const [txt, tipo] = TEXTO_ETAPA[x.estado] ?? [x.estado, "info" as const];
    return `<tr data-etapa="${esc(x.numero ?? "")}" data-estado-etapa="${esc(x.estado)}"><td>${x.numero ?? ""}</td><td>${esc(x.titulo)}</td><td>${insignia(txt, tipo)}${x.reutilizada ? " <span class=\"nx-pequeno\">(reutilizada)</span>" : ""}</td><td class="nx-pequeno">${x.motivo ? esc(x.motivo) : ""}</td></tr>`; }).join("");
  return tarjeta("Etapas de GENJUTSU", `<p class="nx-pequeno" role="status">${e.etapas.length} etapas · ${cuenta("completada")} completada(s) · ${cuenta("bloqueada")} bloqueada(s) · ${cuenta("fallida")} fallida(s). Una etapa bloqueada no es un fallo: falta un motor, nodo o dato (no se simula nada).</p>${e.error ? `<p class="nx-errores" role="alert">Las etapas no se pudieron ejecutar: ${esc(e.error)}</p>` : ""}
<table class="nx-tabla nx-tabla-etapas"><thead><tr><th>N.º</th><th>Etapa</th><th>Estado</th><th>Motivo</th></tr></thead><tbody>${filas}</tbody></table>`, 'id="gj-etapas"');
}

// ---------- acciones ----------
async function encolarGenjutsu(c: Ctx, f: Flujo, fase: "prueba" | "completo") {
  comprobarTopologia(f, f.opciones?.topologiaOrigen);
  const v = ventanaPrueba(f);
  const t = await c.s.trabajos.encolar(actores(c.v.usuario!).trabajos, {
    tipo: "genjutsu", titulo: `${fase === "prueba" ? "Prueba" : "Render"} · ${f.nombre}`.slice(0, 100),
    parametros: { flujo: f.id, herramienta: f.modo, fase, entrada: f.videoId, inicio: fase === "prueba" ? v.start : 0, fin: fase === "prueba" ? v.end : f.duracion, peticion: peticion(f) },
  });
  return t.id;
}
const destino = (f: Flujo) => `${MODOS[f.modo].ruta}?f=${f.id}`;

const lista = (xs: string[]) => `<ul>${xs.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`;
/** Aviso completo (en español) del modo máscaras + flujo; `oculto` para el que solo se muestra al elegir esa anatomía (genjutsu.js). */
function avisoFlujoHtml(av: AvisoAnatomia, oculto: boolean, etiqueta = ""): string {
  return `<div class="nx-aviso-anat" role="note" data-anat="${av.anatomia}"${oculto ? " hidden" : ""}><strong>${esc(etiqueta ? `${etiqueta}: ${av.titulo}` : av.titulo)}</strong>
<p>${esc(av.resumen)}</p><p><strong>Qué se controla</strong></p>${lista(av.seControla)}<p><strong>Qué NO se controla</strong></p>${lista(av.noSeControla)}
<p><strong>Calidad esperada:</strong> ${esc(av.calidadEsperada)}</p>
<p><strong>Control que no se usa:</strong> pose (solo máscara, profundidad y flujo de movimiento). <strong>Otros ajustes de menor calidad:</strong> ninguno por este modo.</p><p>${esc(av.alternativa)}</p></div>`;
}
/** Bajo el selector de anatomía: un aviso por anatomía sin esqueleto; solo es visible el vigente (el selector muestra el que elijas sin recargar). */
function avisosFlujoSelector(anat: Anatomia, mapeoEfectivo: boolean): string {
  return (["ave", "serpentiforme", "otro"] as const).map((a) => avisoFlujoHtml(avisoModoFlujo(a)!, !(a === anat && usaModoFlujo(anat, mapeoEfectivo)))).join("");
}
/** En el resultado: un aviso por identidad cuyo sustituto se movió con máscaras + flujo. */
function avisosFlujoResultado(f: Flujo): string {
  if (f.modo !== "intercambio-movimiento") return "";
  const efectivos = mapeosEfectivos(f);
  const bloques: string[] = [];
  for (const x of f.panel?.controls ?? []) {
    const anat = f.anatomias?.[x.identityId] ?? "humanoide";
    const av = avisoModoFlujo(anat, { mapeoExplicito: efectivos[x.identityId] !== undefined });
    if (av) bloques.push(avisoFlujoHtml(av, false, `Identidad ${x.number}`));
  }
  return bloques.join("");
}

/** Editor simple de correspondencias hueso de origen (humano) -> hueso de destino. Solo para ave y serpentiforme ya guardados. */
function editorMapeo(id: string, anat: Anatomia, g: MapeoGuardado | undefined): string {
  if (anat === "otro") return `<p class="nx-pequeno nx-texto-2">«Otro» no usa esqueleto: el movimiento se toma de máscaras por regiones y del flujo del vídeo. Pendiente de modelo (sin verificar).</p>`;
  if (!tieneEditorDeMapeo(anat)) return "";
  const n = g?.n ?? N_POR_DEFECTO_SERPIENTE;
  const pares = new Map((g?.pares ?? []).map((p) => [p.destino, p.origen]));
  const filas = filasDelEditor(anat, anat === "serpentiforme" ? n : undefined).map((d) => `<tr><td>${esc(d.replaceAll("_", " "))}</td><td><select name="map_${esc(id)}_${esc(d)}"><option value="">(libre: sin pareja)</option>${PUNTOS_ORIGEN_EDITOR.map((o) => `<option value="${esc(o)}"${pares.get(d) === o ? " selected" : ""}>${esc(o.replaceAll("_", " "))}</option>`).join("")}</select></td></tr>`).join("");
  return `<details class="nx-mapeo"><summary>Correspondencia de huesos (${anat === "ave" ? "persona → ave" : "persona → serpentiforme"}), opcional</summary>
<p class="nx-pequeno nx-texto-2">Sin tabla se usa el método sin esqueleto (máscaras y flujo): el esqueleto humano nunca se aplica solo a un ${anat === "ave" ? "ave" : "cuerpo serpentiforme"}. Si rellenas la tabla, cada punto de la persona se usa una sola vez y debes cubrir al menos un hueso completo. El detector de puntos de este destino está <strong>pendiente de modelo</strong> (sin verificar).</p>
${anat === "serpentiforme" ? `<label>Puntos de la cadena (3 a 64) <input type="number" name="n_${esc(id)}" min="3" max="64" step="1" value="${n}"></label>` : ""}
<label>Puntos del destino sin pareja <select name="sp_${esc(id)}"><option value="libre"${g?.sinPareja !== "fijo" ? " selected" : ""}>quedan libres (los decide el modelo)</option><option value="fijo"${g?.sinPareja === "fijo" ? " selected" : ""}>quedan fijos (en reposo)</option></select></label>
<table class="nx-tabla nx-tabla-mapeo"><thead><tr><th>Punto del destino</th><th>Punto de la persona que lo mueve</th></tr></thead><tbody>${filas}</tbody></table></details>`;
}

function panelDeFormulario(f: Flujo, form: URLSearchParams): { panel: ControlPanel | null; refVideo: Flujo["refVideo"] } {
  const preserve = { ritmo: form.has("p_ritmo"), gestos: form.has("p_gestos"), camara: form.has("p_camara"), audio: form.has("p_audio") };
  const ini = num(form, "test_ini"), dur = num(form, "test_dur");
  if (!(ini >= 0 && ini < f.duracion) || !(dur >= 0.5 && dur <= TEST_CLIP_MAX_SECONDS)) throw new ErrorHttp(400, `El clip de prueba debe empezar dentro del vídeo y durar entre 0,5 y ${TEST_CLIP_MAX_SECONDS} s.`);
  const testClip = { start: ini, end: Math.min(f.duracion, Math.round((ini + dur) * 100) / 100) };
  if (f.modo === "video-referencia") {
    const prompt = (form.get("prompt") ?? "").trim();
    if (!prompt) throw new ErrorHttp(400, "Escribe cómo quieres reinterpretar el vídeo.");
    if (prompt.length > 2000) throw new ErrorHttp(400, "El prompt es demasiado largo.");
    const refs = [...new Set(form.getAll("refs"))];
    if (refs.length > 4) throw new ErrorHttp(400, "Máximo 4 referencias.");
    return { panel: null, refVideo: { prompt, referencias: refs, preserve, testClip } };
  }
  let p = f.panel!;
  const compartir = new Set(form.getAll("compartir"));
  for (const x of p.controls) {
    const ref = form.get(`ref_${x.identityId}`) ?? "";
    try {
      p = assignReference(p, x.identityId, ref || undefined);
      const iv = num(form, `int_${x.identityId}`);
      p = setIntensity(p, x.identityId, Number.isNaN(iv) ? DEFAULT_INTENSITY : iv);
    } catch (e) { throw new ErrorHttp(400, (e as Error).message); }
  }
  p = { ...p, allowShared: [], preserve: { ...preserve, labios: form.has("p_labios") }, testClip };
  for (const r of compartir) if (p.controls.some((x) => x.referenceId === r)) p = allowSharedReference(p, r);
  return { panel: p, refVideo: null };
}

export function registrar(r: Rutas) {
  r.get("/genjutsu-control", (_p, c) => paginaPortada(c));
  r.get("/genjutsu-control/video-referencia", (p, c) => paginaModo(c, "video-referencia", p.query.get("f")));
  r.get("/genjutsu-control/intercambio-movimiento", (p, c) => paginaModo(c, "intercambio-movimiento", p.query.get("f")));

  r.post("/genjutsu-control/nuevo", async (p, c) => {
    const form = await p.formulario();
    const modo = form.get("modo");
    if (!esModo(modo)) throw new ErrorHttp(400, "Herramienta no válida.");
    const vid = await miVideo(c, form.get("v"));
    let info; try { info = await sonda(await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, vid.id)); } catch (e) { throw new ErrorHttp(400, (e as Error).message); }
    const ahora = new Date().toISOString();
    const nombre = (form.get("nombre") ?? "").trim().slice(0, 80) || vid.nombre;
    const duracion = Math.round(info.durationSec * 1000) / 1000;
    const swap = modo === "intercambio-movimiento";
    const panel = swap ? buildPanel(vid.id, duracion, []) : null;
    const ref = swap ? null : { prompt: "", referencias: [], preserve: { ritmo: true, gestos: true, camara: true, audio: true }, testClip: { start: 0, end: Math.min(TEST_CLIP_MAX_SECONDS, duracion) } };
    const f = await tabla(c.s).insert({
      ownerId: c.v.usuario!.id, modo, nombre, videoId: vid.id, duracion, fps: info.fps, estado: swap ? "detectar" : "asignar", panel, refVideo: ref, consentimientos: [],
      historial: [], pruebaTrabajoId: null, renderTrabajoId: null, creadoEn: ahora, actualizadoEn: ahora,
    });
    return volver(destino(f), "ok", swap ? "Flujo creado. Primero indica las identidades del vídeo." : "Flujo creado. Escribe el prompt y elige las referencias.");
  });

  r.post("/genjutsu-control/:id/identidad", async (p, c) => {
    let f = await propio(c, p.params.id);
    const form = await p.formulario();
    if (f.modo !== "intercambio-movimiento" || f.estado !== "detectar") throw new ErrorHttp(409, "Ahora no se pueden añadir identidades.");
    const pn = f.panel!;
    if (pn.identities.length >= 8) throw new ErrorHttp(400, "Máximo 8 identidades.");
    const [x, y, w, h, t] = ["x", "y", "w", "h", "t"].map((k) => num(form, k));
    if (![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > 100.0001 || y + h > 100.0001) throw new ErrorHttp(400, "El recuadro debe estar dentro del fotograma (valores en %).");
    const tt = Number.isFinite(t) ? t : 0;
    if (tt < 0 || tt > f.duracion) throw new ErrorHttp(400, "El instante está fuera del vídeo.");
    const n = pn.identities.reduce((m, i) => Math.max(m, Number(i.id.replace(/\D/g, "")) || 0), 0) + 1;
    const ident: Identity & { number: number } = { id: `id${n}`, thumbnail: "manual", frame: Math.round(tt * f.fps), box: { x: x / 100, y: y / 100, w: Math.min(w, 100 - x) / 100, h: Math.min(h, 100 - y) / 100 }, number: pn.identities.length + 1 };
    f = { ...f, panel: { ...pn, identities: [...pn.identities, ident], controls: [...pn.controls, { identityId: ident.id, number: ident.number, intensity: DEFAULT_INTENSITY }] }, actualizadoEn: new Date().toISOString() };
    await guardar(c, f);
    return volver(destino(f), "ok", "Identidad añadida (asignada a mano).");
  });
  r.post("/genjutsu-control/:id/quitar-identidad", async (p, c) => {
    const f = await propio(c, p.params.id);
    const id = (await p.formulario()).get("identidad");
    if (f.modo !== "intercambio-movimiento" || f.estado !== "detectar") throw new ErrorHttp(409, "Ahora no se pueden quitar identidades.");
    const pn = f.panel!;
    if (!pn.identities.some((i) => i.id === id)) throw new ErrorHttp(404, "Identidad no encontrada.");
    const ids = pn.identities.filter((i) => i.id !== id).map((i, k) => ({ ...i, number: k + 1 }));
    const ctl = pn.controls.filter((x) => x.identityId !== id).map((x, k) => ({ ...x, number: k + 1 }));
    await guardar(c, { ...f, panel: { ...pn, identities: ids, controls: ctl } });
    return volver(destino(f), "ok", "Identidad quitada.");
  });
  r.post("/genjutsu-control/:id/confirmar", async (p, c) => {
    const f = await propio(c, p.params.id);
    if (f.modo !== "intercambio-movimiento") throw new ErrorHttp(409, "Este flujo no tiene detección de identidades.");
    await guardar(c, volcar(f, resultado(confirmDetection(sesionDe(f)))));
    return volver(destino(f), "ok", "Identidades confirmadas. Ahora asigna referencias.");
  });
  r.post("/genjutsu-control/:id/panel", async (p, c) => {
    let f = await propio(c, p.params.id);
    const form = await p.formulario();
    if (!["asignar", "probar", "aprobar"].includes(f.estado)) throw new ErrorHttp(409, "Ahora no se pueden cambiar los controles.");
    const nuevo = panelDeFormulario(f, form);
    if (f.modo === "intercambio-movimiento") {
      const s = resultado(updatePanel(sesionDe(f), nuevo.panel!));
      const anatomias: Record<string, Anatomia> = {};
      const mapeos: Record<string, MapeoGuardado> = {};
      for (const x of nuevo.panel!.controls) {
        const a = form.get(`anat_${x.identityId}`) ?? "humanoide";
        if (!ANATOMIAS.includes(a as Anatomia)) throw new ErrorHttp(400, "Anatomía no válida.");
        anatomias[x.identityId] = a as Anatomia;
        const m = mapeoDeFormulario(x.identityId, a as Anatomia, form);
        if (!m.ok) throw err400(m.errores);
        if (m.mapeo) mapeos[x.identityId] = m.mapeo;
      }
      f = { ...volcar(f, s), anatomias, mapeos };
    } else {
      const refresh = ["probar", "aprobar"].includes(f.estado);
      f = refresh ? mover({ ...f, refVideo: nuevo.refVideo }, "asignar", { testClipId: undefined, aprobacion: undefined, plan: undefined }) : { ...f, refVideo: nuevo.refVideo };
    }
    // Los consentimientos de pares que ya no existen se descartan.
    const vigentes = new Set(paresConsentimiento(f).map((x) => `${x.identityId}|${x.referenceId}`));
    f = { ...f, consentimientos: f.consentimientos.filter((x) => vigentes.has(`${x.identityId}|${x.referenceId}`)) };
    await guardar(c, f);
    return volver(destino(f), "ok", "Controles guardados.");
  });
  r.post("/genjutsu-control/:id/consentimiento", async (p, c) => {
    const f = await propio(c, p.params.id);
    const form = await p.formulario();
    if (!["asignar", "probar", "aprobar"].includes(f.estado)) throw new ErrorHttp(409, "Ahora no se puede registrar el consentimiento.");
    if (!form.has("acepto")) throw new ErrorHttp(400, "Marca la declaración para registrar el consentimiento.");
    const identityId = form.get("identidad") ?? "", referenceId = form.get("referencia") ?? "";
    if (!paresConsentimiento(f).some((x) => x.identityId === identityId && x.referenceId === referenceId)) throw new ErrorHttp(400, "Esa referencia no está asignada en este flujo.");
    const reg: ConsentRecord = { identityId, referenceId, grantedBy: c.v.usuario!.nombre, at: new Date().toISOString(), statement: "Declaro que tengo autorización de la persona o titular de la imagen para usar esta referencia en este vídeo." };
    await guardar(c, { ...f, consentimientos: [...f.consentimientos.filter((x) => !(x.identityId === identityId && x.referenceId === referenceId)), reg] });
    return volver(destino(f), "ok", "Consentimiento registrado.");
  });
  r.post("/genjutsu-control/:id/probar", async (p, c) => {
    let f = await sincronizar(c, await propio(c, p.params.id));
    const d = await dependencias(c, f);
    if (f.estado !== "asignar" && f.estado !== "probar") throw new ErrorHttp(409, "Ahora no se puede generar la prueba.");
    if (f.modo === "intercambio-movimiento") {
      const probe = resultado(requestTest({ ...sesionDe(f), state: "asignar" }, d));
      if (f.estado === "asignar") f = volcar(f, resultado(requestTest(sesionDe(f), d)));
      else f = { ...f, plan: probe.plan };
    } else {
      const req = peticion(f);
      const errores = [...validateGenjutsu(req, d.access), ...validateConsent(paresConsentimiento(f).map((x) => ({ identityId: x.identityId, referenceId: x.referenceId })), f.ownerId, d.consent)];
      if (errores.length) throw err400(errores);
      const plan = planGenjutsu(req, d.access);
      if (!plan.ok) throw err400(plan.errors);
      f = f.estado === "asignar" ? mover({ ...f, plan }, "probar") : { ...f, plan };
    }
    const trabajoId = await encolarGenjutsu(c, f, "prueba");
    f = { ...f, pruebaTrabajoId: trabajoId, testClipId: undefined, aprobacion: undefined };
    await guardar(c, f);
    return volver(destino(f), "ok", "Clip de prueba en cola. Si no hay ComfyUI y modelo quedará pendiente de validación.");
  });
  r.post("/genjutsu-control/:id/opciones", async (p, c) => {
    let f = await propio(c, p.params.id);
    const form = await p.formulario();
    if (!["asignar", "probar", "aprobar"].includes(f.estado)) throw new ErrorHttp(409, "Ahora no se pueden cambiar las opciones de las etapas.");
    const opciones = opcionesDeFormulario(f, form);
    comprobarTopologia(f, opciones.topologiaOrigen);
    // Cambiar algo invalida la prueba y la aprobación vigentes, igual que «Guardar controles».
    if (f.estado !== "asignar") f = f.modo === "intercambio-movimiento" ? volcar(f, resultado(updatePanel(sesionDe(f), f.panel!))) : mover(f, "asignar", { testClipId: undefined, aprobacion: undefined, plan: undefined });
    await guardar(c, { ...f, opciones });
    return volver(destino(f), "ok", "Opciones de las etapas guardadas.");
  });
  r.post("/genjutsu-control/:id/aprobar", async (p, c) => {
    let f = await sincronizar(c, await propio(c, p.params.id));
    const clip = (await p.formulario()).get("clip") ?? "";
    const d = await dependencias(c, f);
    if (f.modo === "intercambio-movimiento") f = volcar(f, resultado(approveTest(sesionDe(f), clip, d)));
    else {
      if (f.estado !== "probar" || !f.testClipId) throw new ErrorHttp(400, "Primero hay que generar el clip de prueba.");
      if (clip !== f.testClipId) throw new ErrorHttp(400, "La aprobación no corresponde al clip de prueba vigente.");
      f = mover(f, "aprobar", { aprobacion: { by: f.ownerId, at: d.now(), testClipId: clip } });
    }
    await guardar(c, f);
    return volver(destino(f), "ok", "Clip de prueba aprobado.");
  });
  r.post("/genjutsu-control/:id/renderizar", async (p, c) => {
    let f = await propio(c, p.params.id);
    const d = await dependencias(c, f);
    if (f.modo === "intercambio-movimiento") f = volcar(f, resultado(startRender(sesionDe(f), d)));
    else {
      if (f.estado !== "aprobar") throw new ErrorHttp(409, "Aprueba antes el clip de prueba.");
      if (!f.aprobacion || f.aprobacion.testClipId !== f.testClipId) throw new ErrorHttp(400, "El render completo requiere la aprobación explícita del clip de prueba.");
      const errores = validateConsent(paresConsentimiento(f), f.ownerId, d.consent);
      if (errores.length) throw err400(errores);
      f = mover(f, "renderizar");
    }
    f = { ...f, renderTrabajoId: await encolarGenjutsu(c, f, "completo") };
    await guardar(c, f);
    return volver(destino(f), "ok", "Render completo en cola.");
  });
  r.post("/genjutsu-control/:id/reasignar", async (p, c) => {
    let f = await propio(c, p.params.id);
    if (!["probar", "aprobar"].includes(f.estado)) throw new ErrorHttp(409, "Ahora no se puede volver a los controles.");
    f = f.modo === "intercambio-movimiento" ? volcar(f, resultado(updatePanel(sesionDe(f), f.panel!))) : mover(f, "asignar", { testClipId: undefined, aprobacion: undefined, plan: undefined });
    await guardar(c, f);
    return volver(destino(f), "aviso", "Vuelves a los controles; la prueba y la aprobación anteriores dejan de valer.");
  });
  const cancelarTrabajos = async (c: Ctx, f: Flujo) => { for (const id of [f.pruebaTrabajoId, f.renderTrabajoId]) if (id) await c.s.trabajos.cancelar(actores(c.v.usuario!).trabajos, id).catch(() => {}); };
  r.post("/genjutsu-control/:id/cancelar", async (p, c) => {
    let f = await propio(c, p.params.id);
    f = f.modo === "intercambio-movimiento" ? volcar(f, resultado(cancelFlow(sesionDe(f)))) : mover(f, "cancelado");
    await cancelarTrabajos(c, f);
    await guardar(c, f);
    return volver(destino(f), "aviso", "Flujo cancelado.");
  });
  r.post("/genjutsu-control/:id/eliminar", async (p, c) => {
    const f = await propio(c, p.params.id);
    if (!["cancelado", "completado"].includes(f.estado)) throw new ErrorHttp(409, "Cancela el flujo antes de eliminarlo.");
    await tabla(c.s).remove(f.id);
    return volver(MODOS[f.modo].ruta, "ok", "Flujo eliminado.");
  });

  // Miniatura de una identidad: recorte del fotograma marcado (ffmpeg real).
  r.get("/genjutsu-control/miniatura/:id/:identidad", async (p, c) => {
    const f = await propio(c, p.params.id);
    const i = f.panel?.identities.find((x) => x.id === p.params.identidad);
    if (!i) throw new ErrorHttp(404, "Identidad no encontrada.");
    const ruta = await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, f.videoId);
    const dir = join(c.s.datos, "tmp");
    await mkdir(dir, { recursive: true });
    const sal = join(dir, `mini-${createHash("sha1").update(`${f.id}${i.id}${Math.random()}`).digest("hex").slice(0, 16)}.jpg`);
    const b = i.box, t = Math.min(Math.max(0, i.frame / f.fps), Math.max(0, f.duracion - 0.05));
    await correrFfmpeg(["-ss", String(t), "-i", localPath(ruta), "-frames:v", "1", "-vf", `crop=iw*${b.w}:ih*${b.h}:iw*${b.x}:ih*${b.y},scale=128:128:force_original_aspect_ratio=decrease`, "-q:v", "4", localPath(sal)]);
    const datos = new Uint8Array(await readFile(sal));
    await rm(sal, { force: true });
    return binario(datos, "image/jpeg", { "cache-control": "no-store" });
  });
}
void resolvePreserve;
