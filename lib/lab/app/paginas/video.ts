// Pantallas «Crear video» (/crear-video) y «Editar video» (/editar-video).
// Crear: prompt, estilo, calidad, duración, escenas y referencias → «Ver plan» (fragmentos, continuidad, memoria, selección de
// modelo) → «Generar» encola "crear-video" (IA: pendiente de validación si no hay ComfyUI/modelo; no se simula).
// Editar: operaciones REALES con ffmpeg (cortar, unir con fundido, velocidad, color, igualar color, audio, redimensionar) y editor
// de regiones con lienzo (video.js) persistido por proyecto; regiones sin IA se aplican con ffmpeg, con IA se encolan.
// Estado propio: tabla «video-regiones» (por usuario y vídeo). Depende de ejecutores/video.ts y lib/lab/{edicion,diseno,seleccion}.
import { parsearPuntosTexto, parsearTramosTexto } from "../../edicion-inteligente/texto.ts";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { binario, esc, json, ErrorHttp } from "../nucleo/http.ts";
import { crearAlmacenArchivo, type Almacen } from "../nucleo/almacen.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import type { TrabajoFila } from "../nucleo/trabajos.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Servicios } from "../servicios.ts";
import type { ContextoEjecutores } from "../ejecutores/index.ts";
import { NxPlan, NxRegiones, NxSelector, type RegionVista } from "../../diseno/componentes.ts";
import { editarRegiones, vistaPlan } from "../../diseno/estado.ts";
import { planRegions, validateRegions } from "../../edicion/regiones.ts";
import { REGION_TYPES, type RegionType } from "../../edicion/video.ts";
import { validateShape, type Shape } from "../../edicion/mascaras.ts";
import { planificarSeleccion } from "../../seleccion/planificador.ts";
import { fotogramaJpeg, leerRecursos, motivoSinIA, planCrear, recursosDeVideo, sonda as sondaCruda, validarCrear as validarCrearCrudo, validarEditar as validarEditarCrudo, EFECTOS, ESTILOS, type Efecto, type RegionGuardada } from "../ejecutores/video.ts";
import { servirArchivo } from "../nucleo/archivo.ts";

const dur = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${s.toFixed(1)} s`);
const tam = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.round(b / 1e3)} kB`);
const h2 = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el);
const CABECERA = `<link rel="stylesheet" href="/estatico/video.css"><script src="/estatico/video.js" defer></script>`;

// ---------- tabla propia ----------
type FilaRegiones = { id: string; ownerId: string; videoId: string; regiones: RegionGuardada[]; actualizadoEn: string };
const tablas = new WeakMap<Servicios, Almacen<FilaRegiones>>();
function tablaRegiones(s: Servicios): Almacen<FilaRegiones> {
  let t = tablas.get(s);
  if (!t) { t = crearAlmacenArchivo<FilaRegiones>(join(s.datos, "tablas"), "video-regiones"); tablas.set(s, t); }
  return t;
}
const claveRegiones = (owner: string, video: string) => `${owner}:${video}`;
async function leerRegiones(c: Ctx, video: string): Promise<RegionGuardada[]> {
  return (await tablaRegiones(c.s).get(claveRegiones(c.v.usuario!.id, video)))?.regiones ?? [];
}
async function guardarRegiones(c: Ctx, video: string, regiones: RegionGuardada[]) {
  const t = tablaRegiones(c.s), id = claveRegiones(c.v.usuario!.id, video);
  const fila = { ownerId: c.v.usuario!.id, videoId: video, regiones, actualizadoEn: new Date().toISOString() };
  if (await t.get(id)) await t.update(id, fila); else await t.insert({ id, ...fila });
}

// ---------- utilidades de página ----------
/** Errores de validación de datos del usuario → 400 con mensaje en español. */
const val = <T>(f: () => T): T => { try { return f(); } catch (e) { throw new ErrorHttp(400, (e as Error).message); } };
const validarCrear = (x: unknown) => val(() => validarCrearCrudo(x));
const validarEditar = (x: unknown) => val(() => validarEditarCrudo(x));
const sonda = async (r: string) => { try { return await sondaCruda(r); } catch (e) { throw new ErrorHttp(400, (e as Error).message); } };
export const ctxEjecutores = (c: Ctx): ContextoEjecutores => ({ datos: c.s.datos, ajustes: c.s.ajustes, motor: () => c.s.motor, rutaSubida: (o, id) => c.s.subidas.rutaDeDueno(o, id) });
const noEncontrado = (m = "No encontrado.") => new ErrorHttp(404, m);
/** Vídeo subido por el usuario actual (lo ajeno = no encontrado, también para administración). */
async function miVideo(c: Ctx, id: string | null | undefined) {
  if (!id || !/^[\w-]{1,64}$/.test(id)) throw noEncontrado("Vídeo no encontrado.");
  const f = await c.s.subidas.obtener(actores(c.v.usuario!).trabajos, id).catch(() => null);
  if (!f || f.ownerId !== c.v.usuario!.id || f.tipo !== "video") throw noEncontrado("Vídeo no encontrado.");
  return f;
}
const estadoInsignia = (e: string) => insignia(({ "en-cola": "En cola", ejecutando: "Ejecutando", completado: "Completado", fallido: "Fallido", cancelado: "Cancelado", "pendiente-validacion": "Pendiente de validación" } as Record<string, string>)[e] ?? e, e === "completado" ? "ok" : e === "fallido" ? "error" : e === "pendiente-validacion" ? "pendiente" : e === "ejecutando" ? "info" : "aviso");

/** Lista de trabajos con progreso en vivo y descargas (reutilizada por GENJUTSU). */
export function listaTrabajos(c: Ctx, trabajos: TrabajoFila[], opciones: { guardar?: string } = {}): string {
  if (!trabajos.length) return `<p class="nx-vacio">Aún no hay trabajos.</p>`;
  return `<ul class="nx-lista-trabajos">${trabajos.map((t) => {
    const pct = t.progreso === null ? 0 : Math.round(t.progreso * 100);
    const salidas = t.salidas.map((s) => {
      const url = `/video/salida/${encodeURIComponent(t.id)}/${encodeURIComponent(s.nombre)}`;
      const ver = s.mime === "video/mp4" ? `<video controls preload="metadata" class="nx-medio" src="${esc(url)}"></video>` : "";
      const guardar = s.mime === "video/mp4" && opciones.guardar
        ? botonAccion(c.v, "/editar-video/guardar-salida", "Guardar como vídeo para seguir editando", { clase: "nx-boton--pequeno", campos: { trabajo: t.id, nombre: s.nombre, v: opciones.guardar } }) : "";
      return `<div class="nx-salida">${ver}<a href="${esc(url)}" download>${esc(s.nombre)}</a> <span class="nx-texto-2 nx-pequeno">${esc(tam(s.bytes))}</span> ${guardar}</div>`;
    }).join("");
    return `<li class="nx-tarjeta nx-trabajo" data-trabajo="${esc(t.id)}" data-recargar><div class="nx-fila"><strong>${esc(t.titulo)}</strong> <span data-estado>${estadoInsignia(t.estado)}</span> <span class="nx-texto-2 nx-pequeno">${esc(fecha(t.queuedAt))}</span></div>
<div class="nx-progreso__barra" role="progressbar" aria-label="Progreso de ${esc(t.titulo)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span class="nx-progreso__relleno" data-barra style="width:${pct}%"></span></div>
<p class="nx-pequeno nx-texto-2"><span data-etapa>${esc(t.etapa ?? "")}</span> <span data-mensaje>${esc(t.mensaje ?? "")}</span></p>${salidas}</li>`;
  }).join("")}</ul><p class="nx-pequeno nx-texto-2">Cancelar, reintentar o eliminar: <a href="/cola">Cola de generación</a>.</p>`;
}

const num = (f: URLSearchParams, k: string): number => { const v = f.get(k); return v === null || v.trim() === "" ? NaN : Number(v); };
const numOpc = (f: URLSearchParams, k: string): number | undefined => { const n = num(f, k); return Number.isNaN(n) ? undefined : n; };

// ---------- Crear video ----------
/** Escenas del formulario: campos «escena» (uno por escena) y, por compatibilidad, el antiguo «escenas» (una por línea). Máximo 12 (se valida en validarCrear). */
export function escenasDeForm(f: URLSearchParams): string[] {
  const viejas = (f.get("escenas") ?? "").split(/\r?\n/);
  return [...f.getAll("escena"), ...(f.has("escenas") ? viejas : [])];
}
export const ESCENAS_POR_DEFECTO = 5;
export const ESCENAS_MAX = 12;
function paramsCrearDeForm(f: URLSearchParams) {
  return validarCrear({
    prompt: f.get("prompt"), negativo: f.get("negativo") ?? "", estilo: f.get("estilo") ?? "Auto", calidad: num(f, "calidad"), duracion: num(f, "duracion"), fps: numOpc(f, "fps"),
    escenas: escenasDeForm(f), referencias: f.getAll("referencias"), memoria: f.get("memoria") ?? "medio", semilla: f.get("semilla") ?? null,
  });
}

const CLAVES_PRELLENADO = ["prompt", "negativo", "escenas", "estilo", "calidad", "duracion", "fps", "memoria"] as const;
/**
 * Prellenado por parámetros de consulta (p. ej. el botón «Usar en Crear vídeo» del asistente). Sin estado global: la propuesta viaja
 * en la URL y SE VUELVE A VALIDAR aquí con el validador real (`validarCrear`); si algún valor no vale, no se prellena nada y se dice por qué.
 */
export function prellenadoCrearVideo(q: URLSearchParams): { valores: Partial<Record<string, string>>; aviso: string } {
  if (!CLAVES_PRELLENADO.some((k) => q.has(k))) return { valores: {}, aviso: "" };
  const f = new URLSearchParams();
  for (const k of CLAVES_PRELLENADO) { const v = q.get(k); if (v !== null) f.set(k, v.slice(0, 4000)); }
  if (!f.has("calidad")) f.set("calidad", "720");
  if (!f.has("duracion")) f.set("duracion", "5");
  try {
    paramsCrearDeForm(f);
  } catch (e) {
    return { valores: {}, aviso: `<p class="nx-errores" role="alert">No se prellenó el formulario: ${esc((e as Error).message)}</p>` };
  }
  return { valores: Object.fromEntries([...f.entries()]), aviso: `<p class="nx-pequeno" role="status">Formulario prellenado con la sugerencia del asistente. Revísalo antes de generar: nada se ha encolado.</p>` };
}

async function formCrear(c: Ctx, v: Partial<Record<string, string | string[]>> = {}) {
  const val = (k: string, d = "") => String(v[k] ?? d);
  // Escenas: 5 casillas por defecto (más si ya hay más rellenas, hasta 12); «Añadir escena» crea otra con JavaScript.
  const previas = ([] as string[]).concat(v.escena ?? []).concat(typeof v.escenas === "string" && v.escenas ? v.escenas.split(/\r?\n/) : []);
  const escenasValores = Array.from({ length: Math.min(ESCENAS_MAX, Math.max(ESCENAS_POR_DEFECTO, previas.length)) }, (_, i) => previas[i] ?? "");
  const imgs = await c.s.subidas.listar(c.v.usuario!, "imagen");
  const marcadas = new Set(([] as string[]).concat(v.referencias ?? []));
  const perfil = (await c.s.ajustes()).perfil;
  const memoriaPorDefecto = perfil === "economico" ? "bajo" : perfil === "maxima-calidad-segura" ? "alto" : "medio";
  const refs = imgs.map((i, k) => `<label class="nx-ref-check"><input type="checkbox" name="referencias" value="${esc(i.id)}"${marcadas.has(i.id) ? " checked" : ""}> <span>@${k + 1}</span> <img src="/subidas/${esc(i.id)}" alt="" width="40" height="40" loading="lazy"> ${esc(i.nombre)}</label>`).join("");
  const sel = (n: string, et: string, ops: [string, string, string?][], valor: string) => h2(h(NxSelector, { nombre: n, etiqueta: et, valor, opciones: ops.map(([a, b, d]) => ({ valor: a, etiqueta: b, detalle: d })) }));
  return `<form method="post" action="/crear-video/plan" class="nx-form" data-vc>
<input type="hidden" name="_csrf" value="${esc(c.v.csrf ?? "")}">
<label>Prompt <textarea name="prompt" rows="4" required maxlength="2000" placeholder="Describe el vídeo que quieres crear">${esc(val("prompt"))}</textarea></label>
<label>Prompt negativo (opcional) <textarea name="negativo" rows="2" maxlength="1000">${esc(val("negativo"))}</textarea></label>
<fieldset class="nx-escenas" data-escenas data-max="${ESCENAS_MAX}"><legend>Escenas (opcional: deja en blanco las que no uses; la duración se reparte a partes iguales y cada cambio de escena es un corte)</legend>
<div id="escenas-lista">${escenasValores.map((e, i) => `<label class="nx-escena">Escena ${i + 1} <input type="text" name="escena" maxlength="500" value="${esc(e)}"></label>`).join("")}</div>
<button type="button" class="nx-boton nx-boton--pequeno" id="escena-mas" data-escena-mas>Añadir escena</button> <span class="nx-pequeno" id="escena-estado" role="status">Hasta ${ESCENAS_MAX} escenas.</span></fieldset>
${sel("estilo", "Estilo", ESTILOS.map((e) => [e, e] as [string, string]), val("estilo", "Auto"))}
${sel("calidad", "Calidad (lado corto)", [["360", "360p"], ["480", "480p"], ["720", "720p"], ["1080", "1080p"]], val("calidad", "720"))}
${sel("memoria", "Uso de memoria (perfil)", [["bajo", "Bajo", "fragmentos cortos"], ["medio", "Medio"], ["alto", "Alto", "fragmentos largos"]], val("memoria", memoriaPorDefecto))}
<div class="nx-fila"><label>Duración (segundos) <input type="number" name="duracion" min="1" max="300" step="0.5" value="${esc(val("duracion", "5"))}" required></label>
<label>Fotogramas por segundo <input type="number" name="fps" min="8" max="30" value="${esc(val("fps", "24"))}"></label>
<label>Semilla (opcional) <input type="number" name="semilla" min="0" max="2147483648" value="${esc(val("semilla"))}"></label></div>
<fieldset><legend>Referencias (imágenes tuyas; menciónalas en el prompt como @1, @2…)</legend><div id="refs-lista">${refs || `<p class="nx-vacio" id="refs-vacio">Aún no tienes imágenes subidas.</p>`}</div>
<label>Subir una referencia <input type="file" id="ref-subir" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="ref-nueva"></label><input type="hidden" id="ref-nueva"><span id="ref-subir-estado" class="nx-pequeno" role="status"></span></fieldset>
<div class="nx-acciones"><button type="submit" class="nx-boton">Ver plan</button><button type="submit" class="nx-boton nx-boton--primario" formaction="/crear-video/generar">Generar</button></div></form>`;
}

async function bloquePlan(c: Ctx, p: ReturnType<typeof validarCrear>): Promise<string> {
  const recursos = await leerRecursos(c.s.datos);
  const rv = await recursosDeVideo(c.s.datos);
  const est = await c.s.motor.estado();
  const gpu = est.comfy.ok && est.comfy.dispositivos[0] ? est.comfy.dispositivos[0] : null;
  const vramLibre = gpu?.vramLibreMB ?? (Array.isArray(est.gpu) && est.gpu[0] ? est.gpu[0].vramLibreMB : null);
  const { plan, contratos } = planCrear(p, { nombre: String(rv.modelo?.name ?? "modelo-de-video (no instalado)") });
  const filas = plan.fragments.map((f, i) => {
    const k = contratos[i];
    return `<tr><td>${esc(f.id)}</td><td>${f.sceneIndex + 1}</td><td>${f.frames} (${f.usefulFrames} útiles)</td><td>${f.overlapFrames}</td><td>${esc(k.modo)}</td><td>${esc(k.transicion)}${k.igualarColor ? " + igualar color" : ""}</td><td>${k.semilla ?? "aleatoria"}</td><td class="nx-pequeno">${esc(k.prompt.slice(0, 120))}</td></tr>`;
  }).join("");
  let seleccion = "";
  try {
    const ps = planificarSeleccion({
      tarea: { tipo: "video", capacidades: [], estilo: p.estilo, etapa: "base", texto: p.prompt }, recursos: recursos as never, workflows: [],
      memoria: { vramLibreMB: vramLibre, ramLibreMB: null, permitirDescargaParcial: p.memoria !== "alto" },
      entorno: { acceptedFormats: ["safetensors", "gguf"], installedNodes: {}, installedResourceIds: recursos.map((r) => String((r as { id?: string }).id ?? "")), license: { region: null, purpose: "personal", authorizations: [], now: new Date() } },
    });
    seleccion = h2(h(NxPlan, { p: vistaPlan(ps) }));
  } catch (e) { seleccion = `<p class="nx-pequeno">No se pudo evaluar la selección de modelo: ${esc((e as Error).message)}</p>`; }
  return tarjeta("Plan", `<p>${plan.totalFrames} fotogramas a ${plan.fps} fps en <strong>${plan.fragments.length}</strong> fragmento(s) de hasta ${plan.effectiveMaxFrames} fotogramas (perfil de memoria «${esc(p.memoria)}»). Escenas: ${plan.sceneBoundaries.length - 1}.</p>
<p class="nx-texto-2 nx-pequeno">Memoria: ${vramLibre === null ? "VRAM desconocida (ComfyUI no responde o sin GPU detectada)" : `VRAM libre ${vramLibre} MB`}. Cada fragmento continúa con los últimos fotogramas del anterior; si hay solapamiento se une con fundido y se iguala el color; entre escenas hay corte seco.</p>
<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-visualmente-oculto">Fragmentos y continuidad</caption><thead><tr><th scope="col">Fragmento</th><th scope="col">Escena</th><th scope="col">Fotogramas</th><th scope="col">Solape</th><th scope="col">Modo</th><th scope="col">Unión</th><th scope="col">Semilla</th><th scope="col">Prompt</th></tr></thead><tbody>${filas}</tbody></table></div>${seleccion}`);
}

async function paginaCrear(c: Ctx, valores: Partial<Record<string, string | string[]>> = {}, plan = "") {
  const motivo = await motivoSinIA(ctxEjecutores(c));
  const mios = (await c.s.trabajos.listar(actores(c.v.usuario!).trabajos)).filter((t) => t.tipo === "crear-video").slice(0, 8);
  return pagina(c.v, {
    titulo: "Crear video", activa: "crear-video",
    cuerpo: `${CABECERA}${motivo ? pendiente(motivo, "Puedes preparar el plan y encolar: el trabajo quedará pendiente de validación hasta que haya motor y modelo.") : ""}
${tarjeta("Nuevo vídeo", await formCrear(c, valores))}${plan}${tarjeta("Tus vídeos creados", listaTrabajos(c, mios))}`,
  });
}

// ---------- Editar video ----------
const mapaRegion = (r: RegionGuardada): RegionVista => ({ numero: r.id, tipo: `${r.type} · ${r.efecto === "ia" ? "IA" : r.efecto}`, prompt: r.efecto === "ia" ? r.prompt : "", negativo: r.negativePrompt, fuerza: r.strength, inicio: r.start, fin: r.end });

/** Añade o quita una región con editarRegiones (numeración 1..n sin huecos) y devuelve la lista guardable. */
function aplicarAccion(guardadas: RegionGuardada[], a: { tipo: "añadir"; region: RegionGuardada } | { tipo: "quitar"; numero: number }, duracion: number): RegionGuardada[] {
  const vistas = guardadas.map(mapaRegion);
  const r = a.tipo === "añadir"
    ? editarRegiones(vistas, { tipo: "añadir", region: { ...mapaRegion(a.region), prompt: a.region.prompt } }, duracion)
    : editarRegiones(vistas, a, duracion);
  if (r.error) throw new ErrorHttp(400, r.error);
  const base = a.tipo === "añadir" ? [...guardadas, a.region] : guardadas.filter((x) => x.id !== a.numero);
  return base.map((x, i) => ({ ...x, id: i + 1, priority: i + 1 }));
}

function regionDeCuerpo(b: Record<string, unknown>, duracion: number): RegionGuardada {
  const efecto = b.efecto as Efecto;
  if (!EFECTOS.includes(efecto)) throw new ErrorHttp(400, "Efecto de región no válido.");
  const type = (REGION_TYPES.includes(b.tipo as RegionType) ? b.tipo : "libre") as RegionType;
  const err = validateShape(b.forma);
  if (err) throw new ErrorHttp(400, `Forma de región: ${err}`);
  const inicio = Number(b.inicio), fin = Number(b.fin);
  if (!(inicio >= 0 && fin > inicio && fin <= duracion + 1e-6)) throw new ErrorHttp(400, `El tramo debe estar dentro del vídeo (0–${duracion.toFixed(2)} s) y terminar después de empezar.`);
  const prompt = typeof b.prompt === "string" ? b.prompt.trim() : "";
  const negativo = typeof b.negativo === "string" ? b.negativo.trim() : "";
  const fuerza = Number(b.fuerza ?? 0.7), intensidad = Number(b.intensidad ?? 0.5);
  if (!(intensidad >= 0 && intensidad <= 1)) throw new ErrorHttp(400, "La intensidad va de 0 a 1.");
  return {
    id: 0, type, prompt: prompt || (efecto === "ia" ? "" : `Efecto sin IA: ${efecto}`), ...(negativo ? { negativePrompt: negativo } : {}), strength: fuerza, references: [],
    start: Math.min(inicio, duracion), end: Math.min(fin, duracion), keyframes: [{ t: Math.min(inicio, duracion), shape: b.forma as Shape }], priority: 0, efecto, intensidad,
  };
}

const accesoSinRefs = (userId: string) => ({ userId, canUseReference: () => false });

async function paginaEditar(c: Ctx, videoId: string | null) {
  const u = c.v.usuario!;
  const motivoFf = c.v.capacidades["editar-video"];
  const videos = await c.s.subidas.listar(u, "video");
  const lista = videos.length ? `<ul class="nx-lista-videos">${videos.map((f) => `<li><a href="/editar-video?v=${esc(f.id)}"${f.id === videoId ? ` aria-current="true"` : ""}>${esc(f.nombre)}</a> <span class="nx-texto-2 nx-pequeno">${esc(tam(f.bytes))} · ${esc(fecha(f.creadoEn))}</span></li>`).join("")}</ul>` : `<p class="nx-vacio">Todavía no has subido ningún vídeo.</p>`;
  let cuerpo = `${CABECERA}${motivoFf ? pendiente(motivoFf) : ""}${tarjeta("Tus vídeos", `${lista}<label>Subir un vídeo (MP4, MOV o WebM) <input type="file" id="vid-subir" accept="video/mp4,video/quicktime,video/webm" data-subir="video" data-destino="vid-nuevo"></label><input type="hidden" id="vid-nuevo" data-abrir-video><span id="vid-subir-estado" class="nx-pequeno" role="status"></span>`)}`;
  if (!videoId) return pagina(c.v, { titulo: "Editar video", activa: "editar-video", cuerpo: cuerpo + `<p class="nx-texto-2">Sube o abre un vídeo para editarlo.</p>` });
  const f = await miVideo(c, videoId);
  const ruta = await c.s.subidas.ruta(actores(u).trabajos, f.id);
  let info; try { info = await sonda(ruta); } catch (e) { return pagina(c.v, { titulo: "Editar video", activa: "editar-video", cuerpo: cuerpo + `<p class="nx-errores" role="alert">${esc((e as Error).message)}</p>` }); }
  const op = (titulo: string, op: string, campos: string, ayuda = "", boton = "Aplicar") => tarjeta(titulo, `${ayuda ? `<p class="nx-texto-2 nx-pequeno">${esc(ayuda)}</p>` : ""}${formulario(c.v, "/editar-video/operar", `<input type="hidden" name="op" value="${op}"><input type="hidden" name="v" value="${esc(f.id)}">${campos}<button class="nx-boton nx-boton--primario" type="submit">${boton}</button>`, `class="nx-form"`)}`);
  const otros = videos.filter((x) => x.id !== f.id);
  const marcas = otros.map((x) => `<label class="nx-ref-check"><input type="checkbox" name="otros" value="${esc(x.id)}"> ${esc(x.nombre)}</label>`).join("") || `<p class="nx-vacio">Sube otro vídeo para poder unirlos.</p>`;
  const regs = await leerRegiones(c, f.id);
  const planR = regs.some((r) => r.efecto === "ia") ? planRegions(regs.filter((r) => r.efecto === "ia"), info.durationSec, accesoSinRefs(u.id)) : null;
  const trabajos = (await c.s.trabajos.listar(actores(u).trabajos)).filter((t) => ["editar-video", "editar-video-ia"].includes(t.tipo) && JSON.stringify(t.parametros).includes(f.id)).slice(0, 10);
  let tramosPropuestos = "";
  try { // si hay una propuesta de cortes terminada para este vídeo, precarga sus tramos a conservar (el usuario los revisa y edita)
    const ult = [...trabajos].filter((t) => t.estado === "completado" && (t.parametros as { op?: string })?.op === "detectar-silencios").sort((a, b) => b.queuedAt.localeCompare(a.queuedAt))[0];
    if (ult) {
      const { ruta: rp } = await c.s.trabajos.rutaSalida(actores(u).trabajos, ult.id, "propuesta-cortes.json");
      const prop = JSON.parse(await readFile(rp, "utf8")) as { conservar?: { inicio: number; fin: number }[] };
      tramosPropuestos = (prop.conservar ?? []).map((t) => `${t.inicio}-${t.fin}`).join("\n");
    }
  } catch { tramosPropuestos = ""; }
  const numeros = (n: string, et: string, min: number, max: number, paso: number, val: number) => `<label>${et} <input type="number" name="${n}" min="${min}" max="${max}" step="${paso}" value="${val}" required></label>`;
  cuerpo += tarjeta(`Vídeo: ${f.nombre}`, `<video controls preload="metadata" class="nx-medio" id="vid-reproductor" src="/subidas/${esc(f.id)}"></video>
<p class="nx-pequeno">${esc(dur(info.durationSec))} · ${info.width}×${info.height} · ${Math.round(info.fps * 100) / 100} fps · ${info.hasAudio ? "con audio" : "sin audio"}</p>`);
  cuerpo += `<div class="nx-rejilla nx-rejilla--2">
${op("Cortar un tramo", "cortar", numeros("inicio", "Inicio (s)", 0, 86400, 0.01, 0) + numeros("fin", "Final (s)", 0, 86400, 0.01, Math.round(info.durationSec * 100) / 100), "Se queda solo con el tramo elegido.", "Cortar")}
${op("Cambiar velocidad", "velocidad", numeros("factor", "Factor (0,25 a 4; 2 = el doble de rápido)", 0.25, 4, 0.05, 1), "También ajusta el audio sin cambiar el tono.")}
${op("Ajustar color", "color", numeros("brillo", "Brillo (-1 a 1)", -1, 1, 0.05, 0) + numeros("contraste", "Contraste (0 a 3)", 0, 3, 0.05, 1) + numeros("saturacion", "Saturación (0 a 3)", 0, 3, 0.05, 1) + numeros("gamma", "Gamma (0,1 a 4)", 0.1, 4, 0.05, 1))}
${op("Redimensionar", "redimensionar", `<label>Calidad (lado corto) <select name="calidad">${[360, 480, 720, 1080, 1440, 2160].map((q) => `<option value="${q}"${q === 720 ? " selected" : ""}>${q}p</option>`).join("")}</select></label>`, "Conserva la proporción. Ampliar no añade detalle.")}
${op("Extraer audio", "extraer-audio", "", info.hasAudio ? "Guarda la pista de audio como M4A." : "Este vídeo no tiene audio.", "Extraer")}
${op("Quitar audio", "quitar-audio", "", "Crea una copia sin sonido; el original no cambia.", "Quitar audio")}
${op("Unir con otros vídeos", "unir", `<fieldset><legend>Se unen en este orden: este vídeo y los marcados</legend>${marcas}</fieldset>` + numeros("fundido", "Fundido entre vídeos (fotogramas, 0 = corte)", 0, 60, 1, 12), "Los vídeos se adaptan a la resolución y los fps de este. El resultado no lleva audio.", "Unir")}
${op("Detectar silencios y proponer cortes", "detectar-silencios", numeros("umbralDb", "Umbral de silencio (dB, -90 a 0; más negativo = más estricto)", -90, 0, 1, -30) + numeros("minSeg", "Pausa mínima (s)", 0.05, 60, 0.05, 0.5) + numeros("relleno", "Acolchado a cada lado (s, para no recortar sílabas)", 0, 5, 0.05, 0.15), "Solo PROPONE: guarda un informe con los tramos a conservar y a eliminar; no cambia el vídeo. Las muletillas («eh», «o sea») no se evalúan: requieren transcripción local (Whisper).", "Detectar y proponer")}
${op("Aplicar cortes aprobados", "aplicar-cortes", `<label>Tramos a CONSERVAR (uno por línea, «inicio-fin» en segundos; copia los de la propuesta)<textarea name="tramos" rows="5" required placeholder="0-2,15&#10;3,85-6,15">${esc(tramosPropuestos)}</textarea></label><label class="nx-ref-check"><input type="checkbox" name="confirmado" value="1" required> He revisado los cortes y los apruebo</label>`, "Une los tramos con ffmpeg (vídeo y audio sincronizados, recodificado). Nada se aplica sin marcar la aprobación.", "Aplicar cortes")}
${op("Reencuadre vertical", "reencuadre-vertical", numeros("ancho", "Ancho de salida (px; 1080 = 1080×1920)", 2, 4320, 2, 1080) + `<label>Puntos de interés (opcional; una línea «inicio fin x», x de 0 a 1; sin ellos, recorte centrado)<textarea name="puntos" rows="3" placeholder="0 5 0,2"></textarea></label>`, "Recorta a 9:16. El seguimiento automático de personajes está pendiente de un modelo de seguimiento: de momento los puntos los indicas tú.", "Reencuadrar")}
${op("Proponer clips cortos", "proponer-clips", numeros("cantidad", "Número de clips", 1, 20, 1, 3) + numeros("minSeg", "Duración mínima (s)", 1, 3600, 1, 15) + numeros("maxSeg", "Duración máxima (s)", 1, 3600, 1, 60), "Busca cortes de escena y pausas para no empezar ni terminar en mitad de una frase. Solo propone; no extrae nada.", "Proponer clips")}
${op("Extraer clips aprobados", "extraer-clips", `<label>Clips a extraer (uno por línea, «inicio-fin» en segundos; copia los de la propuesta)<textarea name="tramos" rows="4" required placeholder="20-40"></textarea></label><label class="nx-ref-check"><input type="checkbox" name="confirmado" value="1" required> He revisado los clips y los apruebo</label>`, "Genera un MP4 por clip.", "Extraer clips")}
${op("Igualar color entre clips", "igualar-color", `<fieldset><legend>Se igualan al color del final del anterior</legend>${marcas}</fieldset>` + numeros("fundido", "Fundido (fotogramas, 0 = corte)", 0, 60, 1, 0), "Mide el color de cada unión y corrige solo si la diferencia es notable. Guarda un informe.", "Igualar y unir")}
</div>`;
  const regionesVista = regs.map(mapaRegion);
  cuerpo += tarjeta("Regiones", `<p class="nx-texto-2 nx-pequeno">Dibuja una zona sobre un fotograma y elige qué hacer con ella dentro del tramo de tiempo indicado. Con efecto «IA» necesita ComfyUI y un modelo de vídeo (pendiente de validación); difuminar, pixelar y color se aplican ahora con ffmpeg y no tocan nada fuera de la zona ni del tramo.</p>
<div class="nx-editor" data-editor data-video="${esc(f.id)}" data-duracion="${info.durationSec}" data-ancho="${info.width}" data-alto="${info.height}">
<div class="nx-lienzo-caja"><canvas id="lienzo" class="nx-lienzo" aria-label="Fotograma del vídeo para dibujar regiones" width="960" height="${Math.max(1, Math.round(960 * info.height / info.width))}" tabindex="0"></canvas></div>
<div class="nx-fila"><label>Instante del fotograma (s) <input type="number" id="r-t" min="0" max="${info.durationSec}" step="0.1" value="0"></label><button type="button" class="nx-boton" id="r-cargar">Cargar fotograma</button>
<fieldset class="nx-herramientas"><legend>Herramienta</legend><label><input type="radio" name="r-herr" value="rect" checked> Rectángulo</label><label><input type="radio" name="r-herr" value="poligono"> Polígono (clic por punto, doble clic para cerrar)</label></fieldset>
<button type="button" class="nx-boton nx-boton--fantasma" id="r-borrar-forma">Borrar dibujo</button></div>
<p id="r-estado" class="nx-pequeno" role="status">Carga un fotograma y dibuja la zona.</p>
<div class="nx-form nx-rejilla nx-rejilla--2">
<label>Tipo <select id="r-tipo">${REGION_TYPES.map((t) => `<option>${t}</option>`).join("")}</select></label>
<label>Efecto <select id="r-efecto"><option value="difuminar">Difuminar (sin IA)</option><option value="pixelar">Pixelar (sin IA)</option><option value="color">Oscurecer y desaturar (sin IA)</option><option value="ia">Editar con IA</option></select></label>
<label>Desde (s) <input type="number" id="r-inicio" min="0" max="${info.durationSec}" step="0.1" value="0"></label>
<label>Hasta (s) <input type="number" id="r-fin" min="0" max="${info.durationSec}" step="0.1" value="${Math.round(info.durationSec * 10) / 10}"></label>
<label>Intensidad del efecto (0 a 1) <input type="number" id="r-intensidad" min="0" max="1" step="0.05" value="0.6"></label>
<label>Fuerza de la edición con IA (0 a 1) <input type="number" id="r-fuerza" min="0" max="1" step="0.05" value="0.7"></label>
<label>Prompt (obligatorio con IA) <textarea id="r-prompt" rows="2" maxlength="4000"></textarea></label>
<label>Prompt negativo <textarea id="r-negativo" rows="2" maxlength="4000"></textarea></label></div>
<button type="button" class="nx-boton nx-boton--primario" id="r-anadir">Añadir región</button></div>
${regs.length ? h2(h(NxRegiones, { regiones: regionesVista, duracion: info.durationSec })) : `<p class="nx-vacio">Aún no hay regiones.</p>`}
${regs.length ? `<ul class="nx-acciones-regiones">${regs.map((r) => `<li>${botonAccion(c.v, "/editar-video/regiones/quitar", `Quitar región ${r.id}`, { clase: "nx-boton--pequeno nx-boton--peligro", campos: { v: f.id, numero: String(r.id) }, confirmar: "¿Quitar esta región?" })}</li>`).join("")}</ul>` : ""}
${regs.some((r) => r.efecto !== "ia") ? botonAccion(c.v, "/editar-video/regiones/aplicar", "Aplicar regiones sin IA (ffmpeg)", { clase: "nx-boton--primario", campos: { v: f.id } }) : ""}
${regs.some((r) => r.efecto === "ia") ? botonAccion(c.v, "/editar-video/regiones/ia", "Procesar regiones con IA", { campos: { v: f.id } }) : ""}
${planR ? (planR.ok ? `<p class="nx-pequeno">Con IA se procesarían ${planR.segmentsToProcess.map((s) => `${s.start}–${s.end} s`).join(", ")} y se copiaría el resto sin cambios (${planR.segmentsToCopy.map((s) => `${s.start}–${s.end} s`).join(", ") || "nada"}).</p>${planR.warnings.map((w) => `<p class="nx-pequeno">${esc(w)}</p>`).join("")}` : `<p class="nx-errores" role="alert">${esc(planR.errors.join(" "))}</p>`) : ""}`);
  cuerpo += tarjeta("Resultados de este vídeo", listaTrabajos(c, trabajos, { guardar: f.id }));
  return pagina(c.v, { titulo: "Editar video", activa: "editar-video", cuerpo });
}

async function encolarEditar(c: Ctx, parametros: unknown, titulo: string, destino: string, tipo = "editar-video") {
  const t = await c.s.trabajos.encolar(actores(c.v.usuario!).trabajos, { tipo, titulo, parametros });
  void t;
  return volver(destino, "ok", "Trabajo en cola. Verás el progreso abajo y en la cola de generación.");
}

export function registrar(r: Rutas) {
  // ----- Crear video -----
  r.get("/crear-video", (p, c) => {
    const pre = prellenadoCrearVideo(p.query);
    return paginaCrear(c, pre.valores, pre.aviso);
  });
  r.post("/crear-video/plan", async (p, c) => {
    const f = await p.formulario();
    const valores = Object.fromEntries([...new Set(f.keys())].filter((k) => k !== "_csrf").map((k) => [k, k === "referencias" || k === "escena" ? f.getAll(k) : f.get(k)!]));
    let plan = "";
    try { plan = await bloquePlan(c, paramsCrearDeForm(f)); } catch (e) { plan = `<p class="nx-errores" role="alert">${esc((e as Error).message)}</p>`; }
    return paginaCrear(c, valores, plan);
  });
  r.post("/crear-video/generar", async (p, c) => {
    const f = await p.formulario();
    const params = paramsCrearDeForm(f);
    for (const id of params.referencias) { const s = await c.s.subidas.obtener(actores(c.v.usuario!).trabajos, id).catch(() => null); if (!s || s.ownerId !== c.v.usuario!.id || s.tipo !== "imagen") throw new ErrorHttp(400, "Una referencia no es válida."); }
    return encolarEditar(c, params, params.prompt.slice(0, 60), "/crear-video", "crear-video");
  });

  // ----- Editar video -----
  r.get("/editar-video", (p, c) => paginaEditar(c, p.query.get("v")));
  r.post("/editar-video/operar", async (p, c) => {
    const f = await p.formulario();
    const v = f.get("v");
    const op = f.get("op") ?? "";
    const base = await miVideo(c, v);
    const entradas = [base.id, ...(op === "unir" || op === "igualar-color" ? f.getAll("otros") : [])];
    for (const e of entradas.slice(1)) await miVideo(c, e);
    const parametros = validarEditar({ op, entradas, inicio: numOpc(f, "inicio"), fin: numOpc(f, "fin"), fundido: numOpc(f, "fundido"), factor: numOpc(f, "factor"), brillo: numOpc(f, "brillo"), contraste: numOpc(f, "contraste"), saturacion: numOpc(f, "saturacion"), gamma: numOpc(f, "gamma"), calidad: numOpc(f, "calidad"),
      umbralDb: numOpc(f, "umbralDb"), minSeg: numOpc(f, "minSeg"), relleno: numOpc(f, "relleno"), ancho: numOpc(f, "ancho"), cantidad: numOpc(f, "cantidad"), maxSeg: numOpc(f, "maxSeg"),
      confirmado: f.get("confirmado") === "1", seguimientoAutomatico: false,
      tramos: op === "aplicar-cortes" || op === "extraer-clips" ? val(() => parsearTramosTexto(f.get("tramos") ?? "")) : undefined,
      puntos: op === "reencuadre-vertical" ? val(() => parsearPuntosTexto(f.get("puntos") ?? "")) : undefined });
    if (["aplicar-cortes", "extraer-clips"].includes(op)) {
      const info = await sonda(await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, base.id));
      const ult = (parametros.tramos as { fin: number }[]).at(-1)!;
      if (ult.fin > info.durationSec + 0.05) throw new ErrorHttp(400, `Un tramo termina en ${ult.fin} s, fuera del vídeo (dura ${dur(info.durationSec)}).`);
    }
    if (op === "cortar") {
      const info = await sonda(await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, base.id));
      if ((parametros.inicio as number) >= info.durationSec) throw new ErrorHttp(400, `El inicio está fuera del vídeo (dura ${dur(info.durationSec)}).`);
    }
    return encolarEditar(c, parametros, `${op} · ${base.nombre}`.slice(0, 100), `/editar-video?v=${base.id}`);
  });
  r.post("/editar-video/guardar-salida", async (p, c) => {
    const f = await p.formulario();
    const base = await miVideo(c, f.get("v"));
    const u = actores(c.v.usuario!).trabajos;
    const t = await c.s.trabajos.obtener(u, f.get("trabajo") ?? "").catch(() => null);
    if (!t || t.ownerId !== u.id || !["editar-video", "editar-video-ia"].includes(t.tipo)) throw noEncontrado("Trabajo no encontrado.");
    const { ruta, mime } = await c.s.trabajos.rutaSalida(u, t.id, f.get("nombre") ?? "");
    if (mime !== "video/mp4") throw new ErrorHttp(400, "Solo se guardan vídeos.");
    const nuevo = await c.s.subidas.guardar(c.v.usuario!, `${t.titulo}.mp4`, new Uint8Array(await readFile(ruta)), ["video"]);
    void base;
    return volver(`/editar-video?v=${nuevo.id}`, "ok", "Resultado guardado como un vídeo nuevo; el original no cambió.");
  });
  r.get("/video/salida/:id/:nombre", async (p, c) => {
    const { ruta, mime } = await c.s.trabajos.rutaSalida(actores(c.v.usuario!).trabajos, p.params.id, p.params.nombre);
    return servirArchivo(p, ruta, mime, p.params.nombre);
  });
  r.get("/editar-video/fotograma/:id", async (p, c) => {
    const f = await miVideo(c, p.params.id);
    const ruta = await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, f.id);
    const info = await sonda(ruta);
    const t = Number(p.query.get("t") ?? 0);
    if (!Number.isFinite(t) || t < 0 || t > info.durationSec) throw new ErrorHttp(400, "El instante está fuera del vídeo.");
    return binario(await fotogramaJpeg(ruta, Math.min(t, Math.max(0, info.durationSec - 0.05)), join(c.s.datos, "tmp")), "image/jpeg", { "cache-control": "no-store" });
  });

  // ----- Regiones -----
  r.post("/api/editar-video/:id/regiones", async (p, c) => {
    const f = await miVideo(c, p.params.id);
    const info = await sonda(await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, f.id));
    const cuerpo = await p.json<Record<string, unknown>>();
    if (typeof cuerpo !== "object" || cuerpo === null) throw new ErrorHttp(400, "Región no válida.");
    const nueva = regionDeCuerpo(cuerpo, info.durationSec);
    const lista = aplicarAccion(await leerRegiones(c, f.id), { tipo: "añadir", region: nueva }, info.durationSec);
    const v = validateRegions(lista, info.durationSec, accesoSinRefs(c.v.usuario!.id));
    if (v.errors.length) throw new ErrorHttp(400, v.errors.join(" "));
    await guardarRegiones(c, f.id, lista);
    return json({ ok: true, regiones: lista.length, avisos: v.warnings }, 201);
  });
  r.post("/editar-video/regiones/quitar", async (p, c) => {
    const f = await p.formulario();
    const base = await miVideo(c, f.get("v"));
    const info = await sonda(await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, base.id));
    await guardarRegiones(c, base.id, aplicarAccion(await leerRegiones(c, base.id), { tipo: "quitar", numero: Number(f.get("numero")) }, info.durationSec));
    return volver(`/editar-video?v=${base.id}`, "ok", "Región quitada.");
  });
  r.post("/editar-video/regiones/aplicar", async (p, c) => {
    const base = await miVideo(c, (await p.formulario()).get("v"));
    const regs = (await leerRegiones(c, base.id)).filter((x) => x.efecto !== "ia");
    return encolarEditar(c, validarEditar({ op: "region-sin-ia", entradas: [base.id], regiones: regs }), `Regiones sin IA · ${base.nombre}`.slice(0, 100), `/editar-video?v=${base.id}`);
  });
  r.post("/editar-video/regiones/ia", async (p, c) => {
    const base = await miVideo(c, (await p.formulario()).get("v"));
    const regs = (await leerRegiones(c, base.id)).filter((x) => x.efecto === "ia");
    const info = await sonda(await c.s.subidas.ruta(actores(c.v.usuario!).trabajos, base.id));
    const v = validateRegions(regs, info.durationSec, accesoSinRefs(c.v.usuario!.id));
    if (v.errors.length) throw new ErrorHttp(400, v.errors.join(" "));
    return encolarEditar(c, { entrada: base.id, regiones: regs }, `Regiones con IA · ${base.nombre}`.slice(0, 100), `/editar-video?v=${base.id}`, "editar-video-ia");
  });
}
