// Aplicación de laboratorio — pantallas «Crear imagen» (/crear-imagen) y «Editar imagen» (/editar-imagen).
// Crear: formulario real; «Ver plan» (POST) calcula la selección de modelo/LoRA con la tabla «recursos» (la escribe Modelos) y el
//   plan de creación (resolución, semillas, referencias, etapas); «Generar» encola "crear-imagen". Sin ComfyUI/modelo el trabajo
//   queda «pendiente de validación» (la cola lo marca; no se simula nada).
// Editar: sube una imagen, la copia a <datos>/imagen-edicion/<dueño>/<id>/ y trabaja con un historial NO destructivo
//   (imagen-historial.ts, tabla «imagen-historiales»). Cada operación es un trabajo "editar-imagen" REAL con ffmpeg; al
//   completarse se registra como nueva versión (se sincroniza al abrir/operar). Deshacer/rehacer solo mueven el puntero.
//   Inpaint/outpaint con IA encolan "editar-imagen-ia" (pendiente sin ComfyUI). Máscara pintada en <canvas> (imagen.js).
// Permisos: todo es del dueño; lo ajeno (incluso para administración) responde «no encontrado».
// Sin verificar: uso en navegador real del lienzo de máscara y la generación con ComfyUI/GPU.
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NxPlan, NxSelector } from "../../diseno/componentes.ts";
import { MAX_REFERENCES, validateImageRequest, type ImageAccess, type ImageReference, type ImageRequest, type ReferenceRole } from "../../edicion/imagen.ts";
import { derivarSemillas, parsearAspecto, SEMILLA_MAX } from "../../edicion/imagen-arquitectura.ts";
import { planificarCrearImagen, tareaDesdePeticion, type PlanCrear } from "../../edicion/imagen-crear.ts";
import { agregarVersion, crearHistorial, deshacer, puedeDeshacer, puedeRehacer, rehacer, rutaActual, versionActual, type Historial, type OperacionEdicion } from "../../edicion/imagen-historial.ts";
import type { PlanSeleccion } from "../../seleccion/planificador.ts";
import { crearAlmacenArchivo, type Almacen } from "../nucleo/almacen.ts";
import { binario, esc, ErrorHttp } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { ErrorSubida } from "../nucleo/subidas.ts";
import { type EstadoTrabajo, type TrabajoFila } from "../nucleo/trabajos.ts";
import { DIR_EDICION, dimensiones, leerRecursos, OPERACIONES_CON_MASCARA, peticionSeleccion, validarOperacion, validarParamsEditar, validarParamsIA } from "../ejecutores/imagen.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Servicios } from "../servicios.ts";
import { catalogoDesdeEsquema } from "../ejecutores/tecnicas.ts";

type Dim = { w: number; h: number };
export type HistFila = {
  id: string; ownerId: string; nombre: string; ext: string; historial: Historial; aplicados: string[];
  dims: Record<string, Dim | null>; creadoEn: string;
};

const almacenes = new WeakMap<Servicios, Almacen<HistFila>>();
const cerrojos = new WeakMap<Servicios, Map<string, Promise<unknown>>>();
export function tablaHistoriales(s: Servicios): Almacen<HistFila> {
  let a = almacenes.get(s);
  if (!a) { a = crearAlmacenArchivo<HistFila>(join(s.datos, "tablas"), "imagen-historiales"); almacenes.set(s, a); }
  return a;
}
function enSerie<T>(s: Servicios, id: string, f: () => Promise<T>): Promise<T> {
  let m = cerrojos.get(s); if (!m) { m = new Map(); cerrojos.set(s, m); }
  const previo = m.get(id) ?? Promise.resolve();
  const p = previo.then(f, f);
  m.set(id, p.catch(() => {}));
  return p;
}
const dirHist = (s: Servicios, h2: Pick<HistFila, "ownerId" | "id">) => join(s.datos, DIR_EDICION, h2.ownerId, h2.id);
const TIPOS_JOB = ["editar-imagen", "editar-imagen-ia"];
const ACTIVOS: EstadoTrabajo[] = ["en-cola", "ejecutando"];
const ESTADO_TEXTO: Record<EstadoTrabajo, string> = { "en-cola": "En cola", ejecutando: "Ejecutando", completado: "Completado", fallido: "Fallido", cancelado: "Cancelado", "pendiente-validacion": "Pendiente de validación" };
const TIPO_INS: Record<EstadoTrabajo, "ok" | "aviso" | "error" | "pendiente" | "info"> = { "en-cola": "info", ejecutando: "aviso", completado: "ok", fallido: "error", cancelado: "info", "pendiente-validacion": "pendiente" };
const ex = (tipo: string, msg: string) => new ErrorHttp(tipo === "404" ? 404 : tipo === "409" ? 409 : 400, msg);

const CSS_JS = `<link rel="stylesheet" href="/estatico/imagen.css"><script src="/estatico/imagen.js" defer></script>`;
const num = (f: URLSearchParams, k: string) => { const s = (f.get(k) ?? "").trim(); return s === "" ? NaN : Number(s); };
const val = (f: URLSearchParams, k: string, max = 4000) => (f.get(k) ?? "").slice(0, max);
/** Los validadores lanzan Error con mensaje en español: aquí son errores del usuario (400), no fallos internos. */
function v400<T>(f: () => T): T { try { return f(); } catch (e) { if (e instanceof ErrorHttp || (e as { codigo?: string }).codigo) throw e; throw new ErrorHttp(400, (e as Error).message); } }
const jobParams = (t: TrabajoFila) => (t.parametros ?? {}) as Record<string, unknown>;

// ------------------------------------------------------------------ tarjetas de trabajo
function tarjetaTrabajo(t: TrabajoFila, miniaturas: boolean): string {
  const vivo = ACTIVOS.includes(t.estado);
  const pct = t.progreso === null ? 0 : Math.round(t.progreso * 100);
  const imgs = miniaturas ? t.salidas.filter((s) => s.mime.startsWith("image/")).map((s) => {
    const u = `/salidas/${encodeURIComponent(t.id)}/${encodeURIComponent(s.nombre)}`;
    return `<a href="${esc(u)}" target="_blank" rel="noopener"><img class="img-mini" src="${esc(u)}" alt="Resultado ${esc(s.nombre)} de ${esc(t.titulo)}" loading="lazy"></a>`;
  }).join("") : "";
  return `<article class="img-trabajo" data-trabajo="${esc(t.id)}"${vivo ? " data-recargar" : ""} aria-label="${esc(t.titulo)}">
<div class="img-trabajo__cab"><strong>${esc(t.titulo)}</strong> <span data-estado>${esc(ESTADO_TEXTO[t.estado])}</span> ${insignia(ESTADO_TEXTO[t.estado], TIPO_INS[t.estado])}</div>
<div class="img-barra" role="progressbar" aria-label="Progreso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span data-barra style="width:${pct}%"></span></div>
<p class="nx-pequeno" data-etapa>${esc(t.etapa ?? "")}</p><p class="nx-pequeno" data-mensaje>${esc(t.mensaje ?? "")}</p>
${t.estado === "pendiente-validacion" ? pendiente(t.mensaje ?? "El motor no está disponible.", "El trabajo se conserva; reinténtalo desde la cola de generación cuando el motor esté listo.") : ""}
${imgs ? `<div class="img-minis">${imgs}</div>` : ""}<p class="nx-pequeno"><a href="/cola">Ver en la cola</a> · ${esc(fecha(t.queuedAt))}</p></article>`;
}

// ------------------------------------------------------------------ CREAR
const ROLES: ReferenceRole[] = ["personaje", "estilo", "pose", "objeto", "fondo", "otro"];
export const ASPECTOS = ["1:1", "4:3", "3:4", "16:9", "9:16", "3:2", "2:3", "21:9"];
const RANURAS = 4;
type ValoresCrear = { prompt: string; negativo: string; estilo: string; calidad: string; aspecto: string; variantes: string; semilla: string; pasos: string; cfg: string; refs: { id: string; rol: string }[] };
const valoresIniciales = (): ValoresCrear => ({ prompt: "", negativo: "", estilo: "Auto", calidad: "Normal", aspecto: "1:1", variantes: "1", semilla: "", pasos: "25", cfg: "7", refs: [] });
const leerValores = (f: URLSearchParams): ValoresCrear => ({
  prompt: val(f, "prompt"), negativo: val(f, "negativo", 2000), estilo: val(f, "estilo", 20) || "Auto", calidad: val(f, "calidad", 10) || "Normal", aspecto: val(f, "aspecto", 12) || "1:1",
  variantes: val(f, "variantes", 4), semilla: val(f, "semilla", 20), pasos: val(f, "pasos", 4) || "25", cfg: val(f, "cfg", 5) || "7",
  refs: Array.from({ length: RANURAS }, (_, i) => ({ id: val(f, `ref${i + 1}`, 64).trim(), rol: val(f, `rol${i + 1}`, 12) || "otro" })).filter((r) => r.id),
});

const ESTILOS_CREAR = ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"];
const CALIDADES_CREAR = ["Normal", "Medio", "Ultra"];
/**
 * Prellenado por parámetros de consulta (botón «Usar en Crear imagen» del asistente). Sin estado global; los valores se VALIDAN aquí:
 * un valor fuera de rango o desconocido se descarta (queda el predeterminado) y se informa. Solo se aceptan estas claves.
 */
export function prellenadoCrearImagen(q: URLSearchParams): { v: ValoresCrear; errores: string[]; usado: boolean } {
  const v = valoresIniciales();
  const claves = ["prompt", "negativo", "estilo", "calidad", "aspecto", "pasos", "cfg"];
  if (!claves.some((k) => q.has(k))) return { v, errores: [], usado: false };
  const errores: string[] = [];
  const g = (k: string) => q.get(k);
  const p = g("prompt");
  if (p !== null) { if (p.length > 4000) errores.push("La descripción propuesta supera los 4000 caracteres: no se prellenó."); else v.prompt = p; }
  const n = g("negativo");
  if (n !== null) { if (n.length > 2000) errores.push("El prompt negativo propuesto supera los 2000 caracteres: no se prellenó."); else v.negativo = n; }
  const e = g("estilo");
  if (e !== null) { if (ESTILOS_CREAR.includes(e)) v.estilo = e; else errores.push("El estilo propuesto no es válido: se dejó «Auto»."); }
  const ca = g("calidad");
  if (ca !== null) { if (CALIDADES_CREAR.includes(ca)) v.calidad = ca; else errores.push("La calidad propuesta no es válida: se dejó «Normal»."); }
  const a = g("aspecto");
  if (a !== null) { if (ASPECTOS.includes(a)) v.aspecto = a; else errores.push("La relación de aspecto propuesta no es válida: se dejó «1:1»."); }
  const pa = g("pasos");
  if (pa !== null) { const x = Number(pa); if (/^\d{1,3}$/.test(pa) && x >= 1 && x <= 150) v.pasos = String(x); else errores.push("Los pasos propuestos están fuera de rango (1–150): se dejó 25."); }
  const cf = g("cfg");
  if (cf !== null) { const x = Number(cf); if (/^\d{1,2}(\.\d)?$/.test(cf) && x >= 1 && x <= 30) v.cfg = String(x); else errores.push("La guía (CFG) propuesta está fuera de rango (1–30): se dejó 7."); }
  return { v, errores, usado: true };
}

type Calculo = {
  v: ValoresCrear; errores: string[]; req: ImageRequest | null; sel: PlanSeleccion | null; plan: PlanCrear | null; semillaBase: number;
  pasos: number; cfg: number; variantes: number; erroresPlan: string[];
};
async function calcular(c: Ctx, f: URLSearchParams): Promise<Calculo> {
  const v = leerValores(f);
  const errores: string[] = [];
  const res: Calculo = { v, errores, req: null, sel: null, plan: null, semillaBase: 0, pasos: 25, cfg: 7, variantes: 1, erroresPlan: [] };
  const variantes = v.variantes === "" ? 1 : Number(v.variantes), pasos = Number(v.pasos), cfg = Number(v.cfg);
  if (!Number.isInteger(variantes) || variantes < 1 || variantes > 16) errores.push("El número de variantes debe estar entre 1 y 16.");
  if (!Number.isInteger(pasos) || pasos < 1 || pasos > 150) errores.push("Los pasos deben ser un entero entre 1 y 150.");
  if (!Number.isFinite(cfg) || cfg < 1 || cfg > 30) errores.push("La guía (CFG) debe estar entre 1 y 30.");
  let semillaBase = v.semilla === "" ? Math.floor(Math.random() * 2 ** 32) : Number(v.semilla);
  if (!Number.isInteger(semillaBase) || semillaBase < 0 || semillaBase > SEMILLA_MAX) { errores.push(`La semilla debe ser un entero entre 0 y ${SEMILLA_MAX}.`); semillaBase = 0; }
  if (parsearAspecto(v.aspecto) === null) errores.push("Relación de aspecto no válida.");
  res.v = { ...v, semilla: String(semillaBase) }; res.semillaBase = semillaBase; res.pasos = pasos; res.cfg = cfg; res.variantes = variantes;

  const u = c.v.usuario!;
  const propias = new Set((await c.s.subidas.listar(u, "imagen")).map((x) => x.id));
  const access: ImageAccess = { userId: u.id, canUseCharacter: () => false, canUseUpload: (_u, id) => propias.has(id) };
  const references: ImageReference[] = v.refs.map((r, i) => ({ index: i + 1, source: "subida", id: r.id, role: (ROLES.includes(r.rol as ReferenceRole) ? r.rol : "otro") as ReferenceRole }));
  const req = { prompt: v.prompt, style: v.estilo, quality: v.calidad, ...(references.length ? { references } : {}) } as ImageRequest;
  res.req = req;
  errores.push(...validateImageRequest(req, access));
  if (errores.length) return res;
  const ajustes = await c.s.ajustes();
  const recursos = await leerRecursos(c.s.datos);
  const e = await c.s.motor.estado();
  const vram = (e.comfy.ok ? e.comfy.dispositivos.map((d) => d.vramLibreMB).find((x): x is number => typeof x === "number") : undefined) ?? (Array.isArray(e.gpu) && e.gpu.length ? e.gpu[0].vramLibreMB : null);
  const sel = peticionSeleccion(recursos, tareaDesdePeticion(req), vram, ajustes.perfil !== "maxima-calidad-segura");
  res.sel = sel;
  // Solo se piden las etapas que el ejecutor sabe hacer (imagen base): el resto se muestra «no disponible» con su motivo.
  const plan = planificarCrearImagen({ req, opciones: { aspecto: v.aspecto, variantes, semillaBase, negativo: v.negativo }, caps: { available: ["generar"] }, access, catalogo: catalogoDesdeEsquema(c.s.motor.esquema()), seleccion: sel });
  if (plan.ok) res.plan = plan; else res.erroresPlan = plan.errores;
  return res;
}

function vistaPlan(r: Calculo): string {
  const sel = r.sel!;
  const bloqueos = [...new Set([...(sel.bloqueos ?? []), ...r.erroresPlan])];
  const nx = renderToStaticMarkup(h(NxPlan, { p: {
    ok: sel.ok && !!r.plan, modelo: sel.modelo?.resource.name ?? null, modo: sel.modelo?.modo,
    loras: sel.loras.map((l) => ({ nombre: l.resource.name, peso: l.weight })), workflow: sel.workflow ? sel.workflow.motivo : null,
    registro: sel.registro, bloqueos, avisos: [...sel.avisos, ...(r.plan?.avisos ?? [])],
  } }));
  let extra = "";
  if (r.plan) {
    const p = r.plan;
    extra = `<div class="nx-tarjeta"><h3>Detalle del plan</h3><ul>
<li>Arquitectura: ${esc(p.arquitectura)} · resolución ${p.width}×${p.height} px</li>
<li>Variantes (semillas): ${p.variantes.map((x) => `${x.indice + 1}: ${x.semilla}`).map(esc).join(" · ")}</li>
<li>Negativo: ${p.negativo.usado ? esc(p.negativo.texto || "(vacío)") : "no se usa en esta arquitectura"}</li>
<li>Referencias: ${p.referencias.length ? p.referencias.map((x) => esc(x.motivo)).join(" ") : "ninguna"}</li>
<li>Etapas: ${p.refinado.stages.map((s) => `${esc(s.label)} (${esc(s.status)}${s.reason ? `: ${esc(s.reason)}` : ""})`).join("; ")}</li>
<li>Pico de VRAM ESTIMADO: ${p.picoVramMB} MB (heurística, no medida)</li></ul></div>`;
  }
  return `<section aria-label="Resultado del plan">${nx}${extra}</section>`;
}

async function vistaCrear(c: Ctx, v: ValoresCrear, calculo: Calculo | null, errores: string[] = [], estado = 200, nota = "") {
  const cap = c.v.capacidades["crear-imagen"];
  const aviso = cap ? pendiente(cap, "«Generar» encola igualmente: el trabajo quedará pendiente de validación hasta que ComfyUI y un modelo estén listos (se reintenta desde la cola).") : "";
  const sel = (nombre: string, etiqueta: string, ops: string[], valor: string) => renderToStaticMarkup(h(NxSelector, { nombre, etiqueta, opciones: ops.map((o) => ({ valor: o, etiqueta: o })), valor }));
  const ranuras = Array.from({ length: RANURAS }, (_, i) => {
    const n = i + 1, r = v.refs[i];
    return `<div class="img-ref"><label for="rf${n}-f">Referencia @${n}</label><input type="file" id="rf${n}-f" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="ref${n}"><input type="hidden" id="ref${n}" name="ref${n}" value="${esc(r?.id ?? "")}"><span class="nx-pequeno" id="rf${n}-f-estado" role="status">${r ? "Imagen ya subida" : ""}</span>
<label for="rol${n}">Papel de @${n}</label><select id="rol${n}" name="rol${n}">${ROLES.map((x) => `<option${r?.rol === x ? " selected" : ""}>${x}</option>`).join("")}</select></div>`;
  }).join("");
  const form = formulario(c.v, "/crear-imagen/plan", `<div class="nx-form">
<label for="prompt">Descripción (usa @1, @2… para citar referencias)<textarea id="prompt" name="prompt" required maxlength="4000">${esc(v.prompt)}</textarea></label>
<label for="negativo">Prompt negativo (opcional)<textarea id="negativo" name="negativo" maxlength="2000">${esc(v.negativo)}</textarea></label>
${sel("estilo", "Estilo", ["Auto", "Live Action", "Anime 2.5D", "Animación 3D"], v.estilo)}
${sel("calidad", "Calidad", ["Normal", "Medio", "Ultra"], v.calidad)}
<div class="nx-fila"><label for="aspecto">Relación de aspecto<select id="aspecto" name="aspecto">${ASPECTOS.map((a) => `<option${a === v.aspecto ? " selected" : ""}>${a}</option>`).join("")}</select></label>
<label for="variantes">Variantes (1–16)<input id="variantes" name="variantes" type="number" min="1" max="16" value="${esc(v.variantes)}"></label>
<label for="semilla">Semilla (vacía = aleatoria)<input id="semilla" name="semilla" type="number" min="0" max="${SEMILLA_MAX}" value="${esc(v.semilla)}"></label></div>
<details><summary>Ajustes avanzados</summary><div class="nx-fila"><label for="pasos">Pasos<input id="pasos" name="pasos" type="number" min="1" max="150" value="${esc(v.pasos)}"></label><label for="cfg">Guía (CFG)<input id="cfg" name="cfg" type="number" min="1" max="30" step="0.5" value="${esc(v.cfg)}"></label></div></details>
<fieldset><legend>Referencias (máx. ${RANURAS} aquí; el contrato admite ${MAX_REFERENCES})</legend><div class="img-refs">${ranuras}</div></fieldset>
<div class="nx-acciones"><button type="submit" class="nx-boton">Ver plan</button><button type="submit" class="nx-boton nx-boton--primario" formaction="/crear-imagen/generar">Generar</button></div></div>`);
  const trabajos = (await c.s.trabajos.listar(actores(c.v.usuario!).trabajos)).filter((t) => t.tipo === "crear-imagen").slice(0, 6);
  const err = errores.length ? `<ul class="nx-errores" role="alert">${errores.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "";
  const cuerpo = `${CSS_JS}${aviso}${nota}${err}<div class="nx-rejilla--2"><div>${tarjeta("Nueva imagen", form)}${calculo?.sel ? tarjeta("Plan", vistaPlan(calculo)) : ""}</div>
<div>${tarjeta("Mis últimas creaciones", trabajos.length ? trabajos.map((t) => tarjetaTrabajo(t, true)).join("") : `<p class="nx-texto-2">Aún no has creado imágenes.</p>`)}</div></div>`;
  return pagina(c.v, { titulo: "Crear imagen", activa: "crear-imagen", cuerpo, estado });
}

async function generar(c: Ctx, f: URLSearchParams) {
  const r = await calcular(c, f);
  if (r.errores.length) return vistaCrear(c, r.v, r, r.errores, 400);
  const sel = r.sel!;
  let params: Record<string, unknown>;
  const base = { prompt: r.v.prompt, estilo: r.v.estilo, calidad: r.v.calidad, aspecto: r.v.aspecto, pasos: r.pasos, cfg: r.cfg, referencias: r.v.refs.map((x, i) => ({ indice: i + 1, id: x.id, rol: x.rol })) };
  let aviso: string | null = null;
  if (sel.ok && r.plan) {
    params = { ...base, negativo: r.plan.negativo.texto, ancho: r.plan.width, alto: r.plan.height, semillas: r.plan.variantes.map((x) => x.semilla), modeloId: sel.modelo!.resource.id, loras: sel.loras.map((l) => ({ id: l.resource.id, peso: l.weight })) };
  } else if (!sel.ok) {
    // Sin modelo utilizable ahora: se encola con la selección diferida (el ejecutor la repite al reintentar).
    const semillas = derivarSemillas(r.semillaBase, r.variantes);
    params = { ...base, negativo: r.v.negativo, ancho: null, alto: null, semillas: Array.isArray(semillas) ? semillas.map((x) => x.semilla) : [r.semillaBase], modeloId: null, loras: [] };
    aviso = `Queda pendiente de validación: ${sel.bloqueos[0] ?? "no hay un modelo utilizable ahora"}.`;
  } else return vistaCrear(c, r.v, r, r.erroresPlan, 400);
  const t = await c.s.trabajos.encolar(actores(c.v.usuario!).trabajos, { tipo: "crear-imagen", titulo: r.v.prompt.slice(0, 60), parametros: params });
  const cap = c.v.capacidades["crear-imagen"];
  if (cap && !aviso) aviso = "Queda pendiente de validación: ComfyUI no está disponible ahora.";
  return volver("/crear-imagen", aviso ? "aviso" : "ok", aviso ? `Trabajo ${t.id.slice(0, 8)} en cola. ${aviso}` : `Trabajo ${t.id.slice(0, 8)} en cola.`);
}

// ------------------------------------------------------------------ EDITAR
async function propio(c: Ctx, id: string): Promise<HistFila> {
  const f = await tablaHistoriales(c.s).get(id);
  if (!f || f.ownerId !== c.v.usuario!.id) throw ex("404", "Imagen no encontrada.");
  return f;
}
async function trabajosDe(c: Ctx, hid: string): Promise<TrabajoFila[]> {
  return (await c.s.trabajos.listar(actores(c.v.usuario!).trabajos)).filter((t) => TIPOS_JOB.includes(t.tipo) && jobParams(t).historialId === hid);
}
const operacionDe = (t: TrabajoFila): OperacionEdicion => {
  const p = jobParams(t);
  if (t.tipo === "editar-imagen-ia") return p.modo === "outpaint" ? "outpaint" : "inpaint";
  const op = String((p.operacion as { op?: string } | undefined)?.op ?? "");
  return op === "ampliar-lienzo" ? "outpaint" : ["ajustar", "difuminar", "pixelar"].includes(op) ? "filtro" : "otra";
};

/** Registra como nuevas versiones los trabajos completados cuya base sigue siendo la versión actual. */
async function sincronizar(c: Ctx, id: string): Promise<HistFila> {
  const u = c.v.usuario!;
  return enSerie(c.s, id, async () => {
    const tabla = tablaHistoriales(c.s);
    let fila: HistFila | null = await tabla.get(id);
    if (!fila || fila.ownerId !== u.id) throw ex("404", "Imagen no encontrada.");
    const hechos = (await trabajosDe(c, id)).filter((t) => t.estado === "completado" && !fila!.aplicados.includes(t.id)).sort((a, b) => a.queuedAt.localeCompare(b.queuedAt));
    for (const t of hechos) {
      let hist: Historial = fila.historial; const aplicados: string[] = [...fila.aplicados, t.id]; const dims: Record<string, Dim | null> = { ...fila.dims };
      if (jobParams(t).baseId === hist.actualId && t.salidas.some((s) => s.nombre === "resultado.png")) {
        const { ruta } = await c.s.trabajos.rutaSalida(actores(u).trabajos, t.id, "resultado.png");
        const bytes = new Uint8Array(await readFile(ruta));
        const nuevo = agregarVersion(hist, { hash: createHash("sha256").update(bytes).digest("hex"), operacion: operacionDe(t), parametros: t.parametros, creada: t.terminadoEn ?? new Date().toISOString(), nota: t.titulo });
        if (!("error" in nuevo)) {
          const v = versionActual(nuevo);
          const destino = join(dirHist(c.s, fila), v.archivo);
          await mkdir(join(destino, ".."), { recursive: true });
          await writeFile(destino, bytes);
          dims[v.id] = await dimensiones(destino).catch(() => null);
          hist = nuevo;
        }
      }
      fila = (await tabla.update(id, { historial: hist, aplicados, dims }))!;
    }
    return fila;
  });
}
async function sinTrabajoActivo(c: Ctx, hid: string) {
  if ((await trabajosDe(c, hid)).some((t) => ACTIVOS.includes(t.estado))) throw ex("409", "Espera a que termine la operación en curso antes de seguir.");
}
async function mascaraPropia(c: Ctx, id: string): Promise<string> {
  const f = await c.s.subidas.obtener(actores(c.v.usuario!).trabajos, id);
  if (f.ownerId !== c.v.usuario!.id || f.tipo !== "imagen") throw new ErrorSubida("no_encontrado", "Archivo no encontrado.");
  return f.id;
}

function formOperacion(f: URLSearchParams, dim: Dim | null): { operacion: unknown; soloZona: boolean; mascaraId: string } {
  const op = (f.get("operacion") ?? "").trim();
  const n = (k: string) => num(f, k);
  let o: Record<string, unknown>;
  switch (op) {
    case "recortar": o = { op, x: n("x"), y: n("y"), ancho: n("ancho"), alto: n("alto") }; break;
    case "redimensionar": {
      const ancho = n("ancho");
      o = { op, ancho, alto: f.get("mantener") === "on" && dim ? Math.max(1, Math.round((ancho * dim.h) / dim.w)) : n("alto") }; break;
    }
    case "girar": o = { op, grados: n("grados") }; break;
    case "voltear": o = { op, eje: f.get("eje") }; break;
    case "ajustar": o = { op, brillo: n("brillo"), contraste: n("contraste"), saturacion: n("saturacion"), temperatura: n("temperatura") }; break;
    case "ampliar-lienzo": o = { op, izquierda: n("izquierda"), arriba: n("arriba"), derecha: n("derecha"), abajo: n("abajo"), relleno: f.get("relleno"), color: f.get("color") ?? "" }; break;
    case "difuminar": o = { op, radio: n("radio") }; break;
    case "pixelar": o = { op, tamano: n("tamano") }; break;
    default: o = { op };
  }
  return { operacion: o, soloZona: f.get("soloZona") === "on", mascaraId: (f.get("mascaraId") ?? "").trim() };
}

const campo = (id: string, etiqueta: string, nombre: string, valor: string | number, ex2 = "") => `<label for="${id}">${etiqueta}<input id="${id}" name="${nombre}" type="number" step="any" value="${esc(valor)}" ${ex2}></label>`;
const zona = (k: string) => `<label class="img-zona"><input type="checkbox" name="soloZona"> Solo en la zona pintada (máscara)</label><input type="hidden" name="mascaraId" class="img-mascara-id" data-k="${k}">`;
function formOp(c: Ctx, hid: string, op: string, titulo: string, campos: string, conMascara = false) {
  return `<details class="img-op"><summary>${esc(titulo)}</summary>${formulario(c.v, `/editar-imagen/${encodeURIComponent(hid)}/operar`, `<input type="hidden" name="operacion" value="${op}"><div class="nx-form">${campos}${conMascara ? zona(op) : ""}<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Aplicar</button></div></div>`)}</details>`;
}

async function vistaListaEditar(c: Ctx) {
  const u = c.v.usuario!;
  const lista = (await tablaHistoriales(c.s).list()).filter((x) => x.ownerId === u.id).sort((a, b) => b.creadoEn.localeCompare(a.creadoEn));
  const ff = c.v.capacidades["editar-imagen"];
  const subir = formulario(c.v, "/editar-imagen/nueva", `<div class="nx-form"><label for="entrada">Imagen (PNG, JPEG o WebP)<input type="file" id="entrada" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="subida"></label><input type="hidden" id="subida" name="subida"><span class="nx-pequeno" id="entrada-estado" role="status"></span>
<label for="nombre">Nombre (opcional)<input id="nombre" name="nombre" maxlength="80"></label><div class="nx-acciones"><button class="nx-boton nx-boton--primario" type="submit">Abrir en el editor</button></div></div>`);
  const cuerpo = `${CSS_JS}${ff ? pendiente(ff) : ""}${tarjeta("Subir una imagen", subir)}${tarjeta("Mis imágenes en edición", lista.length
    ? `<div class="nx-rejilla">${lista.map((x) => `<article class="nx-tarjeta"><a href="/editar-imagen/${encodeURIComponent(x.id)}"><img class="img-mini" src="/editar-imagen/${encodeURIComponent(x.id)}/imagen" alt="Versión actual de ${esc(x.nombre)}" loading="lazy"></a><p><a href="/editar-imagen/${encodeURIComponent(x.id)}">${esc(x.nombre)}</a></p><p class="nx-pequeno">${x.historial.versiones.length - 1} edición(es) · ${esc(fecha(x.creadoEn))}</p></article>`).join("")}</div>`
    : `<div class="nx-vacio-grande"><p>Todavía no has subido ninguna imagen.</p></div>`)}`;
  return pagina(c.v, { titulo: "Editar imagen", activa: "editar-imagen", cuerpo });
}

async function vistaEditor(c: Ctx, id: string) {
  const fila = await sincronizar(c, id);
  const hist = fila.historial, actual = versionActual(hist), dim = fila.dims[actual.id] ?? null;
  const trabajos = await trabajosDe(c, id);
  const ocupado = trabajos.some((t) => ACTIVOS.includes(t.estado));
  const eid = encodeURIComponent(id);
  const ff = c.v.capacidades["editar-imagen"], ia = c.v.capacidades["ia-imagen"];
  const v0 = (x: string) => `value="${x}"`;
  const ops = [
    formOp(c, id, "recortar", "Recortar", campo("rx", "X", "x", 0, 'min="0"') + campo("ry", "Y", "y", 0, 'min="0"') + campo("rw", "Ancho", "ancho", dim?.w ?? 100, 'min="1"') + campo("rh", "Alto", "alto", dim?.h ?? 100, 'min="1"')),
    formOp(c, id, "redimensionar", "Redimensionar", campo("zw", "Ancho (px)", "ancho", dim?.w ?? 512, 'min="1"') + campo("zh", "Alto (px)", "alto", dim?.h ?? 512, 'min="1"') + `<label><input type="checkbox" name="mantener" checked> Mantener proporción (calcula el alto)</label>`),
    formOp(c, id, "girar", "Girar", `<label for="gg">Giro<select id="gg" name="grados"><option value="90">90° a la derecha</option><option value="180">180°</option><option value="270">90° a la izquierda</option></select></label>`),
    formOp(c, id, "voltear", "Voltear", `<label for="ve">Eje<select id="ve" name="eje"><option value="horizontal">Horizontal (espejo)</option><option value="vertical">Vertical</option></select></label>`),
    formOp(c, id, "ajustar", "Brillo, contraste, saturación y temperatura", campo("ab", "Brillo (-1 a 1)", "brillo", 0, 'min="-1" max="1" step="0.05"') + campo("ac", "Contraste (0 a 3)", "contraste", 1, 'min="0" max="3" step="0.05"') + campo("as", "Saturación (0 a 3)", "saturacion", 1, 'min="0" max="3" step="0.05"') + campo("at", "Temperatura (-100 frío a 100 cálido)", "temperatura", 0, 'min="-100" max="100"'), true),
    formOp(c, id, "ampliar-lienzo", "Ampliar lienzo (sin IA)", campo("li", "Izquierda (px)", "izquierda", 0, 'min="0"') + campo("la", "Arriba (px)", "arriba", 0, 'min="0"') + campo("ld", "Derecha (px)", "derecha", 0, 'min="0"') + campo("lb", "Abajo (px)", "abajo", 0, 'min="0"')
      + `<label for="lr">Relleno<select id="lr" name="relleno"><option value="color">Color liso</option><option value="espejo">Espejo (refleja los bordes)</option></select></label><label for="lc">Color<input id="lc" name="color" type="color" ${v0("#000000")}></label>`),
    formOp(c, id, "difuminar", "Difuminar", campo("db", "Radio (0.5 a 100)", "radio", 8, 'min="0.5" max="100" step="0.5"'), true),
    formOp(c, id, "pixelar", "Pixelar", campo("pb", "Tamaño de bloque (2 a 256 px)", "tamano", 16, 'min="2" max="256"'), true),
  ].join("");
  const iaForm = `<details class="img-op"><summary>Inpaint / outpaint con IA</summary>${ia ? pendiente(ia, "Se puede encolar: quedará pendiente de validación hasta que ComfyUI y un modelo estén listos.") : ""}
${formulario(c.v, `/editar-imagen/${eid}/ia`, `<div class="nx-form"><label for="ia-modo">Modo<select id="ia-modo" name="modo"><option value="inpaint">Inpaint (rellena la zona pintada)</option><option value="outpaint">Outpaint (amplía los bordes)</option></select></label>
<label for="ia-prompt">Descripción<textarea id="ia-prompt" name="prompt" required maxlength="4000"></textarea></label><label for="ia-neg">Negativo<input id="ia-neg" name="negativo" maxlength="2000"></label>
<div class="nx-fila">${campo("ia-i", "Izquierda (outpaint)", "izquierda", 0, 'min="0" max="4096"')}${campo("ia-a", "Arriba", "arriba", 0, 'min="0" max="4096"')}${campo("ia-d", "Derecha", "derecha", 0, 'min="0" max="4096"')}${campo("ia-b", "Abajo", "abajo", 0, 'min="0" max="4096"')}</div>
<div class="nx-fila">${campo("ia-s", "Semilla", "semilla", 1, 'min="0"')}${campo("ia-f", "Fuerza (0.05–1)", "fuerza", 1, 'min="0.05" max="1" step="0.05"')}</div>
<input type="hidden" name="mascaraId" class="img-mascara-id" data-k="ia"><div class="nx-acciones"><button class="nx-boton nx-boton--primario" type="submit">Encolar edición con IA</button></div></div>`)}</details>`;
  const versiones = hist.versiones.map((x) => {
    const en = rutaActual(hist).some((y) => y.id === x.id);
    return `<li${x.id === actual.id ? ' aria-current="true"' : ""}><a href="/editar-imagen/${eid}/imagen/${encodeURIComponent(x.id)}" target="_blank" rel="noopener">v${x.numero}</a> ${esc(x.operacion)}${x.nota ? ` · ${esc(x.nota)}` : ""} ${x.id === actual.id ? insignia("actual", "ok") : en ? "" : `<span class="nx-pequeno">(rama descartada)</span>`}</li>`;
  }).join("");
  const lista = trabajos.slice(0, 6).map((t) => tarjetaTrabajo(t, false)).join("");
  const cuerpo = `${CSS_JS}${ff ? pendiente(ff) : ""}
<div class="nx-rejilla--2"><div>${tarjeta(`${fila.nombre} — versión ${actual.numero}${dim ? ` (${dim.w}×${dim.h} px)` : ""}`,
    `<div class="img-lienzo" id="img-lienzo"><img id="img-vista" src="/editar-imagen/${eid}/imagen?v=${encodeURIComponent(actual.id)}" alt="Versión actual de ${esc(fila.nombre)}"><canvas id="img-mascara" hidden aria-label="Lienzo para pintar la máscara"></canvas></div>
<div class="img-herr" id="img-herr" hidden role="group" aria-label="Herramientas de máscara"><button type="button" class="nx-boton nx-boton--pequeno" data-herr="pincel" aria-pressed="true">Pincel</button><button type="button" class="nx-boton nx-boton--pequeno" data-herr="borrador" aria-pressed="false">Borrador</button>
<label for="img-pincel">Tamaño<input id="img-pincel" type="range" min="2" max="200" value="30"></label><button type="button" class="nx-boton nx-boton--pequeno" data-herr="limpiar">Limpiar</button><button type="button" class="nx-boton nx-boton--pequeno nx-boton--primario" data-herr="usar">Usar esta máscara</button><span class="nx-pequeno" id="img-mascara-estado" role="status"></span></div>
<noscript><p class="nx-pequeno">Pintar máscaras necesita JavaScript; el resto de operaciones funciona sin él.</p></noscript>
<div class="nx-acciones">${botonAccion(c.v, `/editar-imagen/${eid}/deshacer`, "Deshacer", { desactivado: puedeDeshacer(hist) && !ocupado ? null : "No hay nada que deshacer o hay una operación en curso." })}
${botonAccion(c.v, `/editar-imagen/${eid}/rehacer`, "Rehacer", { desactivado: puedeRehacer(hist) && !ocupado ? null : "No hay nada que rehacer o hay una operación en curso." })}
<a class="nx-boton nx-boton--fantasma" href="/editar-imagen/${eid}/imagen?descargar=1">Descargar versión actual</a>
${botonAccion(c.v, `/editar-imagen/${eid}/eliminar`, "Eliminar imagen", { clase: "nx-boton--peligro", confirmar: "¿Eliminar esta imagen y todo su historial?" })}</div>`)}
${tarjeta("Historial (no destructivo)", `<ol class="img-historial">${versiones}</ol>`)}</div>
<div>${ocupado ? `<p class="nx-pendiente" role="status">Hay una operación en curso; la página se recarga sola al terminar.</p>` : ""}${tarjeta("Operaciones", ops + iaForm)}${tarjeta("Trabajos de esta imagen", lista || `<p class="nx-texto-2">Sin trabajos todavía.</p>`)}</div></div>`;
  return pagina(c.v, { titulo: "Editar imagen", activa: "editar-imagen", cuerpo });
}

const MIME_EXT: Record<string, string> = { png: "image/png", jpg: "image/jpeg", webp: "image/webp" };

export function registrar(r: Rutas) {
  // ---- Crear
  r.get("/crear-imagen", (p, c) => {
    const pre = prellenadoCrearImagen(p.query);
    return vistaCrear(c, pre.v, null, pre.errores, 200, pre.usado ? `<p class="nx-pequeno" role="status">Formulario prellenado con la sugerencia del asistente. Revísalo antes de generar: nada se ha encolado.</p>` : "");
  });
  r.post("/crear-imagen/plan", async (p, c) => {
    const calc = await calcular(c, await p.formulario());
    return vistaCrear(c, calc.v, calc.sel ? calc : null, calc.errores, calc.errores.length ? 400 : 200);
  });
  r.post("/crear-imagen/generar", async (p, c) => generar(c, await p.formulario()));

  // ---- Editar
  r.get("/editar-imagen", (_p, c) => vistaListaEditar(c));
  r.post("/editar-imagen/nueva", async (p, c) => {
    const u = c.v.usuario!, f = await p.formulario();
    const idSub = (f.get("subida") ?? "").trim();
    if (!idSub) return volver("/editar-imagen", "error", "Sube primero una imagen.");
    const sub = await c.s.subidas.obtener(actores(u).trabajos, idSub);
    if (sub.ownerId !== u.id || sub.tipo !== "imagen") throw new ErrorSubida("no_encontrado", "Archivo no encontrado.");
    const bytes = new Uint8Array(await readFile(await c.s.subidas.ruta(actores(u).trabajos, sub.id)));
    const id = crypto.randomUUID();
    const dir = dirHist(c.s, { ownerId: u.id, id });
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `original.${sub.ext}`), bytes);
    const hash = createHash("sha256").update(bytes).digest("hex");
    const hist = crearHistorial(id, hash, `original.${sub.ext}`, new Date().toISOString());
    const dims = await dimensiones(join(dir, `original.${sub.ext}`)).catch(() => null);
    const nombre = (f.get("nombre") ?? "").trim().slice(0, 80) || sub.nombre;
    await tablaHistoriales(c.s).insert({ id, ownerId: u.id, nombre, ext: sub.ext, historial: hist, aplicados: [], dims: { [hist.actualId]: dims }, creadoEn: new Date().toISOString() });
    return volver(`/editar-imagen/${id}`, "ok", "Imagen abierta en el editor.");
  });
  r.get("/editar-imagen/:id", (p, c) => vistaEditor(c, p.params.id));
  const servirVersion = async (p: Ctx["p"], c: Ctx, vid: string | null) => {
    const fila = await sincronizar(c, p.params.id);
    const v = vid ? fila.historial.versiones.find((x) => x.id === vid) : versionActual(fila.historial);
    if (!v) throw ex("404", "Versión no encontrada.");
    const ext = v.archivo.split(".").pop()!;
    const datos = new Uint8Array(await readFile(join(dirHist(c.s, fila), v.archivo)).catch(() => { throw ex("404", "Archivo no encontrado."); }));
    return binario(datos, MIME_EXT[ext] ?? "application/octet-stream", { "content-disposition": `${p.query.get("descargar") === "1" ? "attachment" : "inline"}; filename="${fila.id}-v${v.numero}.${ext}"`, "cache-control": "no-cache" });
  };
  r.get("/editar-imagen/:id/imagen", (p, c) => servirVersion(p, c, null));
  r.get("/editar-imagen/:id/imagen/:vid", (p, c) => servirVersion(p, c, p.params.vid));

  r.post("/editar-imagen/:id/operar", async (p, c) => {
    const f = await p.formulario();
    const fila = await sincronizar(c, p.params.id);
    await sinTrabajoActivo(c, fila.id);
    const actual = versionActual(fila.historial);
    const { operacion, soloZona, mascaraId } = formOperacion(f, fila.dims[actual.id] ?? null);
    const op = v400(() => validarOperacion(operacion));
    let mascara: string | null = null;
    if (soloZona && OPERACIONES_CON_MASCARA.includes(op.op)) {
      if (!mascaraId) throw ex("400", "Pinta la zona y pulsa «Usar esta máscara» antes de aplicar solo a la zona.");
      mascara = await mascaraPropia(c, mascaraId);
    }
    const parametros = v400(() => validarParamsEditar({ historialId: fila.id, baseId: actual.id, archivo: actual.archivo, operacion: op, mascaraId: mascara }));
    await c.s.trabajos.encolar(actores(c.v.usuario!).trabajos, { tipo: "editar-imagen", titulo: `${fila.nombre}: ${op.op}`, parametros });
    return volver(`/editar-imagen/${fila.id}`, "ok", "Operación en cola; se aplicará con ffmpeg.");
  });
  r.post("/editar-imagen/:id/ia", async (p, c) => {
    const f = await p.formulario();
    const fila = await sincronizar(c, p.params.id);
    await sinTrabajoActivo(c, fila.id);
    const actual = versionActual(fila.historial);
    const modo = f.get("modo");
    const mascaraId = modo === "inpaint" && (f.get("mascaraId") ?? "").trim() ? await mascaraPropia(c, (f.get("mascaraId") ?? "").trim()) : null;
    // La selección de modelo se hace aquí con la biblioteca real; si no hay modelo, el ejecutor la repetirá al reintentar.
    const recursos = await leerRecursos(c.s.datos);
    const e = await c.s.motor.estado();
    const vram = (e.comfy.ok ? e.comfy.dispositivos.map((d) => d.vramLibreMB).find((x): x is number => typeof x === "number") : undefined) ?? null;
    const sel = peticionSeleccion(recursos, { tipo: "edicion", capacidades: [], estilo: "Auto", etapa: "base", texto: val(f, "prompt") }, vram, (await c.s.ajustes()).perfil !== "maxima-calidad-segura");
    const parametros = v400(() => validarParamsIA({
      historialId: fila.id, baseId: actual.id, archivo: actual.archivo, modo, prompt: f.get("prompt") ?? "", negativo: f.get("negativo") ?? "", semilla: num(f, "semilla"), pasos: 25, cfg: 7, fuerza: num(f, "fuerza"),
      mascaraId, ampliacion: { izquierda: num(f, "izquierda"), arriba: num(f, "arriba"), derecha: num(f, "derecha"), abajo: num(f, "abajo") },
      modeloId: sel.ok ? sel.modelo!.resource.id : null, loras: sel.ok ? sel.loras.map((l) => ({ id: l.resource.id, peso: l.weight })) : [],
    }));
    await c.s.trabajos.encolar(actores(c.v.usuario!).trabajos, { tipo: "editar-imagen-ia", titulo: `${fila.nombre}: ${modo}`, parametros });
    const cap = c.v.capacidades["ia-imagen"];
    return volver(`/editar-imagen/${fila.id}`, cap ? "aviso" : "ok", cap ? "En cola, pendiente de validación: ComfyUI no está disponible ahora." : "Edición con IA en cola.");
  });
  const mover = (nombre: "deshacer" | "rehacer", f2: typeof deshacer, ok: string) => r.post(`/editar-imagen/:id/${nombre}`, async (p, c) => {
    const fila = await sincronizar(c, p.params.id);
    await sinTrabajoActivo(c, fila.id);
    const nuevo = f2(fila.historial);
    if ("error" in nuevo) throw ex("409", nuevo.error);
    await tablaHistoriales(c.s).update(fila.id, { historial: nuevo });
    return volver(`/editar-imagen/${fila.id}`, "ok", ok);
  });
  mover("deshacer", deshacer, "Versión anterior restaurada (nada se borra).");
  mover("rehacer", rehacer, "Versión rehecha.");
  r.post("/editar-imagen/:id/eliminar", async (p, c) => {
    const fila = await propio(c, p.params.id);
    await sinTrabajoActivo(c, fila.id);
    await tablaHistoriales(c.s).remove(fila.id);
    await rm(dirHist(c.s, fila), { recursive: true, force: true });
    return volver("/editar-imagen", "ok", "Imagen eliminada.");
  });
}
