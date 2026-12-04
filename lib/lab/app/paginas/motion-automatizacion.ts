// Aplicación de laboratorio — Motion Graphics · «Automatización» (Prioridad 9): modo sencillo + guardar/duplicar flujos.
// Qué hace: formulario «descripción + herramienta» → flujo de nodos propuesto (lib/lab/motion/flujos/modo-sencillo.ts) mostrado
// como LISTA de nodos con estado (listo / bloqueado y por qué); guardar, ver, duplicar y borrar flujos propios.
// Almacenamiento: tabla `flujos-motion` (JSON atómico del almacén común) con un registro por flujo y `ownerId`: cada usuario
// solo ve y toca los suyos (lo ajeno = «no encontrado»). El flujo guardado se vuelve a validar con cargarFlujo al leerlo.
// Ejecución: «Ejecutar flujo» (solo el dueño) encola el trabajo "motion-flujo" (ejecutores/motion-flujo.ts): lanza los nodos «listo»
// con el render real de ffmpeg; los de IA/voz/3D salen bloqueados con su motivo y NO se simulan; nada se publica.
// Editor visual de nodos (T17): lienzo con arrastrar/conectar (estatico/nodos.js + nodos.css, sin librerías) en el detalle del flujo propio, con
// la lista y los formularios de siempre como alternativa sin JavaScript. API JSON bajo /api/motion/flujos/:id/{estado,grafo,ejecutar}: el
// guardado valida en el SERVIDOR (lib/lab/motion/flujos/editor.ts), usa una versión por flujo (409 si otra pestaña guardó antes) y nunca
// guarda un grafo inválido (422); «Ejecutar» encola el mismo trabajo motion-flujo. Solo el dueño (lo ajeno = 404); CSRF por cabecera x-csrf.
// El borrado de usuario limpia esta tabla (ejecutores/motion-limpieza.ts, llamado desde paginas/sistema.ts).
// Edición de parámetros de nodo (T14): en el detalle del flujo propio, un formulario por nodo editable (Guion, Publicidad por campos
// marca/producto/precio/cta…, Estilo, Efectos, Exportación…) validado por lib/lab/motion/flujos/edicion.ts y guardado con guardarFlujo
// (ruta POST .../flujo/:id/nodo/:nid, solo dueño). Muestra además el `informe-flujo.json` del último trabajo `motion-flujo` del dueño.
// Sin verificar: muchos flujos a la vez; dos pestañas editando el mismo flujo a la vez (gana la última escritura).
import { abrirArchivoRegular } from "../../importador/rutas.ts";
import { join } from "node:path";
import { esc, ErrorHttp, json } from "../nucleo/http.ts";
import { crearAlmacenArchivo } from "../nucleo/almacen.ts";
import { botonAccion, campoCsrf, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import { TIPO_FLUJO } from "../ejecutores/motion-flujo.ts";
import { LIMITES } from "../ejecutores/motion.ts";
import {
  aplicarEdicion, camposEditables, nodoEditable, ErrorFlujo, LIMITES_FLUJO, catalogoEditor, compatibilidadPuertos, estadosEditor, validarGrafoEditor,
  cargarFlujo, crearFlujo, duplicarFlujo, guardarFlujo, planificar, proponerFlujo, tipoNodo,
  type CampoEditable, type Flujo, type HerramientaFlujo, type PlanFlujo,
} from "../../motion/flujos/index.ts";

type FilaFlujo = { id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string; version?: number };
export const MAX_FLUJOS_POR_USUARIO = 50;
const HERRAMIENTAS: [HerramientaFlujo, string][] = [["historias", "Historias animadas"], ["publicidad", "Publicidad animada"], ["creativa", "Animación creativa"]];
const BASE = "/motion-graphics/automatizacion";
const tabla = (c: Ctx) => crearAlmacenArchivo<FilaFlujo>(join(c.s.datos, "tablas"), "flujos-motion");
const ahora = () => new Date().toISOString();
// Cerrojo por dueño (en proceso): encadena las peticiones «Ejecutar flujo» de un mismo usuario.
const colas = new Map<string, Promise<unknown>>();
function enSerie<T>(dueno: string, f: () => Promise<T>): Promise<T> {
  const previa = colas.get(dueno) ?? Promise.resolve();
  const esta = previa.then(f, f);
  const fin = esta.then(() => {}, () => {});
  colas.set(dueno, fin);
  void fin.then(() => { if (colas.get(dueno) === fin) colas.delete(dueno); });
  return esta;
}
const idNuevo = () => `f-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function listaNodos(f: Flujo, plan: PlanFlujo): string {
  const filas = plan.nodos.map((n, i) => {
    const nodo = f.nodos.find((x) => x.id === n.id)!;
    const def = tipoNodo(n.tipo)!;
    const entradas = f.conexiones.filter((c) => c.hasta === n.id).map((c) => c.desde).join(", ") || "—";
    const params = Object.entries(nodo.parametros).map(([k, v]) => `${k}=${String(v).slice(0, 60)}`).join("; ") || "—";
    return `<tr data-nodo="${esc(n.id)}"><th scope="row">${i + 1}. ${esc(def.etiqueta)}</th><td>${n.estado === "listo" ? insignia("Listo", "ok") : insignia("Bloqueado", "pendiente")}${n.motivos.map((m) => `<div class="nx-pequeno">${esc(m)}</div>`).join("")}</td><td class="nx-pequeno">${esc(entradas)}</td><td class="nx-pequeno">${esc(params)}</td></tr>`;
  }).join("");
  return `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno">Nodos en orden de ejecución · ${plan.listos} listos, ${plan.bloqueados} bloqueados</caption><thead><tr><th scope="col">Nodo</th><th scope="col">Estado</th><th scope="col">Recibe de</th><th scope="col">Parámetros</th></tr></thead><tbody>${filas}</tbody></table></div>`;
}

function formProponer(c: Ctx, v: { descripcion?: string; herramienta?: string; nombre?: string } = {}): string {
  return `<form method="post" action="${BASE}/proponer" class="nx-form">${campoCsrf(c.v)}
<label for="au-descripcion">Describe el vídeo que quieres<textarea id="au-descripcion" name="descripcion" rows="4" maxlength="2000" required>${esc(v.descripcion ?? "")}</textarea><span class="nx-ayuda">Ejemplo: «Un cuento de noche sobre un zorro y la luna, vertical para TikTok, con música y subtítulos».</span></label>
<label for="au-herramienta">Herramienta<select id="au-herramienta" name="herramienta">${HERRAMIENTAS.map(([k, e]) => `<option value="${k}"${v.herramienta === k ? " selected" : ""}>${esc(e)}</option>`).join("")}</select></label>
<label for="au-nombre">Nombre del flujo (opcional)<input id="au-nombre" name="nombre" maxlength="120" value="${esc(v.nombre ?? "")}"></label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Proponer flujo</button></div></form>`;
}

async function propios(c: Ctx): Promise<FilaFlujo[]> {
  return (await tabla(c).list()).filter((f) => f.ownerId === c.v.usuario!.id).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn));
}
async function filaPropia(c: Ctx, id: string): Promise<FilaFlujo> {
  const f = await tabla(c).get(id);
  if (!f || f.ownerId !== c.v.usuario!.id) throw new ErrorHttp(404, "Flujo no encontrado.");
  return f;
}

function formVacio(c: Ctx): string {
  return `<form method="post" action="${BASE}/vacio" class="nx-form">${campoCsrf(c.v)}
<label for="au-vacio-nombre">Nombre del flujo<input id="au-vacio-nombre" name="nombre" maxlength="120" required></label>
<label for="au-vacio-herramienta">Herramienta<select id="au-vacio-herramienta" name="herramienta">${HERRAMIENTAS.map(([k, e]) => `<option value="${k}">${esc(e)}</option>`).join("")}</select></label>
<div class="nx-acciones"><button type="submit" class="nx-boton">Crear flujo vacío</button></div></form>`;
}

async function panelGuardados(c: Ctx): Promise<string> {
  const lista = await propios(c);
  const filas = lista.map((f) => `<li><a href="${BASE}/flujo/${esc(f.id)}">${esc(f.nombre)}</a> <span class="nx-pequeno">· ${esc(f.actualizadoEn.slice(0, 16).replace("T", " "))} UTC</span>
${botonAccion(c.v, `${BASE}/flujo/${f.id}/duplicar`, "Duplicar")} ${botonAccion(c.v, `${BASE}/flujo/${f.id}/borrar`, "Borrar", { confirmar: "¿Borrar este flujo?" })}</li>`).join("");
  return tarjeta("Mis flujos guardados", lista.length ? `<ul class="nx-lista">${filas}</ul>` : `<p class="nx-pequeno">Aún no has guardado ningún flujo.</p>`);
}

const AVISO = "Aquí solo propones y guardas flujos: no ejecuta nada ni publica en redes (para ejecutar uno guardado, ábrelo y pulsa «Ejecutar flujo»). Los nodos que necesitan IA, voz o 3D salen bloqueados porque ese motor local no está disponible aquí. Al abrir un flujo guardado puedes editarlo en el editor visual de nodos.";

async function vistaPrincipal(c: Ctx, extra = "", valores: Parameters<typeof formProponer>[1] = {}, estado = 200) {
  const cuerpo = `<p class="nx-texto-2">Modo sencillo: cuéntanos el vídeo y proponemos un flujo de nodos que puedes revisar, guardar y duplicar.</p>${nota(AVISO)}${extra}${tarjeta("Modo sencillo", formProponer(c, valores))}${tarjeta("Empezar desde cero", `<p class="nx-pequeno">Crea un flujo vacío y arma los nodos a mano en el editor visual (se abre al entrar en el flujo).</p>${formVacio(c)}`)}${await panelGuardados(c)}`;
  return pagina(c.v, { titulo: "Motion Graphics · Automatización", activa: "motion", cuerpo, estado });
}

function leerEntrada(f: URLSearchParams) {
  const herramienta = String(f.get("herramienta") ?? "");
  if (!HERRAMIENTAS.some(([k]) => k === herramienta)) throw new Error("Elige una herramienta válida.");
  return { descripcion: String(f.get("descripcion") ?? ""), herramienta: herramienta as HerramientaFlujo, nombre: String(f.get("nombre") ?? "").slice(0, 120) };
}


// ---- Edición de nodos e informe del último trabajo ---------------------------------------------------------------------
function campoHtml(nodoId: string, c: CampoEditable): string {
  const id = `ed-${nodoId}-${c.id}`;
  const ayuda = c.ayuda ? `<span class="nx-ayuda">${esc(c.ayuda)}</span>` : "";
  const req = c.requerido ? " required" : "";
  if (c.tipo === "opcion") return `<label for="${esc(id)}">${esc(c.etiqueta)}<select id="${esc(id)}" name="${esc(c.id)}">${(c.opciones ?? []).map((o) => `<option value="${esc(o)}"${o === c.valor ? " selected" : ""}>${esc(o)}</option>`).join("")}</select></label>`;
  if (c.tipo === "area") return `<label for="${esc(id)}">${esc(c.etiqueta)}<textarea id="${esc(id)}" name="${esc(c.id)}" rows="6" maxlength="${c.max}"${req}>${esc(c.valor)}</textarea>${ayuda}</label>`;
  return `<label for="${esc(id)}">${esc(c.etiqueta)}<input id="${esc(id)}" name="${esc(c.id)}" value="${esc(c.valor)}" maxlength="${c.max}"${req}>${ayuda}</label>`;
}

function panelEdicion(c: Ctx, f: Flujo, flujoId: string): string {
  const forms = f.nodos.filter(nodoEditable).map((n) => {
    const campos = camposEditables(f, n.id);
    const def = tipoNodo(n.tipo)!;
    const pub = f.herramienta === "publicidad" && n.tipo === "guion";
    return `<details class="au-edicion"><summary>${esc(def.etiqueta)} <span class="nx-pequeno">(${esc(n.id)}${pub ? " · datos de la publicidad" : ""})</span></summary>
<form method="post" action="${BASE}/flujo/${esc(flujoId)}/nodo/${esc(n.id)}" class="nx-form">${campoCsrf(c.v)}${campos.map((x) => campoHtml(n.id, x)).join("")}
<div class="nx-acciones"><button type="submit" class="nx-boton">Guardar ${esc(def.etiqueta)}</button></div></form></details>`;
  }).join("");
  return tarjeta("Editar parámetros de los nodos", forms ? `<p class="nx-pequeno">Los cambios se validan y se guardan en tu flujo; no ejecutan nada. El estado de cada nodo se recalcula al guardar.</p>${forms}` : `<p class="nx-pequeno">Este flujo no tiene nodos editables.</p>`);
}

type InformeVista = { nombre: string; nodos: { id: string; etiqueta: string; estado: string; detalle: string }[]; avisos: string[]; sinRender: string | null };
const t = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
function leerInforme(texto: string, flujoId: string): InformeVista | null {
  let o: any;
  try { o = JSON.parse(texto); } catch { return null; }
  if (!o || typeof o !== "object" || o.flujoId !== flujoId || !Array.isArray(o.nodos)) return null;
  return {
    nombre: t(o.nombre, 120),
    nodos: o.nodos.slice(0, 100).filter((x: unknown) => x && typeof x === "object").map((x: any) => ({ id: t(x.id, 40), etiqueta: t(x.etiqueta, 80) || t(x.tipo, 40), estado: t(x.estado, 20), detalle: t(x.detalle, 600) })),
    avisos: (Array.isArray(o.avisos) ? o.avisos : []).slice(0, 30).map((a: unknown) => t(a, 400)),
    sinRender: typeof o.sinRender === "string" ? o.sinRender.slice(0, 600) : null,
  };
}
const TONO_PASO: Record<string, "ok" | "pendiente" | "info"> = { ejecutado: "ok", bloqueado: "pendiente", contexto: "info", omitido: "info" };

const MAX_INFORME_BYTES = 1_000_000;

/** Lee y valida `informe-flujo.json` de un trabajo completado del dueño (null si falta, es enorme o no es de este flujo). */
async function leerInformeDe(c: Ctx, actor: ReturnType<typeof actores>["trabajos"], trabajoId: string, flujoId: string): Promise<InformeVista | null> {
  const ruta = await c.s.trabajos.rutaSalida(actor, trabajoId, "informe-flujo.json").catch(() => null);
  if (!ruta) return null;
  let inf: InformeVista | null = null;
  try {
    // Solo archivos regulares (sin tuberías ni dispositivos) y como mucho MAX+1 bytes leídos: un informe enorme o sustituido se descarta.
    const fh = await abrirArchivoRegular(ruta.ruta);
    try {
      if ((await fh.stat()).size <= MAX_INFORME_BYTES) {
        const buf = Buffer.alloc(MAX_INFORME_BYTES + 1);
        const { bytesRead } = await fh.read(buf, 0, MAX_INFORME_BYTES + 1, 0);
        if (bytesRead <= MAX_INFORME_BYTES) inf = leerInforme(buf.subarray(0, bytesRead).toString("utf8"), flujoId);
      }
    } finally { await fh.close().catch(() => undefined); }
  } catch { /* sin informe legible */ }
  return inf;
}

/** Informe del último trabajo `motion-flujo` COMPLETADO del dueño para este flujo (null si no hay ninguno). */
async function informeUltimo(c: Ctx, fila: FilaFlujo): Promise<string | null> {
  const actor = actores(c.v.usuario!).trabajos;
  const ultimo = (await c.s.trabajos.listar(actor)).find((j) => j.ownerId === c.v.usuario!.id && j.tipo === TIPO_FLUJO && (j.parametros as { flujoId?: unknown } | null)?.flujoId === fila.id && j.salidas.some((s) => s.nombre === "informe-flujo.json"));
  if (!ultimo) return null;
  const inf = await leerInformeDe(c, actor, ultimo.id, fila.id);
  if (!inf) return null;
  const filas = inf.nodos.map((n) => `<tr><th scope="row">${esc(n.etiqueta)}</th><td>${insignia(n.estado || "—", TONO_PASO[n.estado] ?? "info")}</td><td class="nx-pequeno">${esc(n.detalle)}</td></tr>`).join("");
  const viejo = ultimo.terminadoEn && ultimo.terminadoEn < fila.actualizadoEn ? `<p class="nx-pequeno">Has editado el flujo después de este trabajo: el informe puede no reflejar los cambios.</p>` : "";
  return tarjeta("Informe del último trabajo", `<p class="nx-pequeno">Trabajo «${esc(ultimo.titulo)}» · ${esc(ultimo.terminadoEn ?? ultimo.queuedAt)}</p>${viejo}${inf.sinRender ? `<p class="nx-pequeno">Sin render: ${esc(inf.sinRender)}</p>` : ""}
<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno">Qué pasó con cada nodo</caption><thead><tr><th scope="col">Nodo</th><th scope="col">Resultado</th><th scope="col">Detalle</th></tr></thead><tbody>${filas}</tbody></table></div>${inf.avisos.map((a) => `<p class="nx-pequeno">${esc(a)}</p>`).join("")}`);
}

// ---- Editor visual de nodos (lienzo): datos para el cliente y estado por nodo -------------------------------------------------
const HEAD_EDITOR = `<link rel="stylesheet" href="/estatico/nodos.css"><script src="/estatico/nodos.js" defer></script>`;
/** JSON seguro dentro de <script type="application/json">: nada de «<» (evita cerrar la etiqueta) ni separadores de línea. */
const jsonEnHtml = (v: unknown) => JSON.stringify(v).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
const api = (id: string) => `/api/motion/flujos/${id}`;

/** Estado visual por nodo + datos del último trabajo (solo del dueño). Si el flujo se editó después del trabajo, se ignora su resultado. */
async function estadoEditor(c: Ctx, fila: FilaFlujo, f: Flujo) {
  const plan = planificar(f);
  const actor = actores(c.v.usuario!).trabajos;
  const mios = (await c.s.trabajos.listar(actor)).filter((j) => j.ownerId === c.v.usuario!.id && j.tipo === TIPO_FLUJO && (j.parametros as { flujoId?: unknown } | null)?.flujoId === fila.id).sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
  const ultimo = mios[0] ?? null;
  const terminado = ultimo !== null && (ultimo.estado === "completado" || ultimo.estado === "fallido" || ultimo.estado === "cancelado");
  const desactualizado = terminado && ultimo.queuedAt < fila.actualizadoEn;
  let pasos: { id: string; estado: any; detalle: string }[] | null = null;
  if (ultimo && ultimo.estado === "completado" && !desactualizado) pasos = (await leerInformeDe(c, actor, ultimo.id, fila.id))?.nodos.map((n) => ({ id: n.id, estado: n.estado, detalle: n.detalle })) ?? null;
  const nodos = estadosEditor(plan, ultimo && !desactualizado ? { estado: ultimo.estado === "completado" && !pasos ? "sin-informe" : ultimo.estado, mensaje: ultimo.mensaje, pasos } : null);
  return {
    version: fila.version ?? 0, nodos, listos: plan.listos, bloqueados: plan.bloqueados,
    trabajo: ultimo ? { id: ultimo.id, estado: ultimo.estado, mensaje: ultimo.mensaje, desactualizado } : null, // sin título: la pantalla no vuelca textos de trabajos
  };
}

async function panelEditorVisual(c: Ctx, fila: FilaFlujo, f: Flujo): Promise<string> {
  const datos = { flujoId: fila.id, api: api(fila.id), nombre: f.nombre, version: fila.version ?? 0, catalogo: catalogoEditor(), compat: compatibilidadPuertos(), nodos: f.nodos, conexiones: f.conexiones, estado: await estadoEditor(c, fila, f), limites: { nodos: LIMITES_FLUJO.nodos, conexiones: LIMITES_FLUJO.conexiones } };
  const cuerpo = `<noscript><p class="nx-pequeno">El editor visual necesita JavaScript. Sin él, usa la lista de nodos y los formularios de edición de más abajo: siguen funcionando igual.</p></noscript>
<div id="nd-editor" hidden data-flujo="${esc(fila.id)}"><p class="nx-pequeno">Cargando el editor…</p></div>
<script type="application/json" id="nd-datos">${jsonEnHtml(datos)}</script>`;
  return `${HEAD_EDITOR}${tarjeta("Editor visual de nodos", cuerpo)}`;
}

/** Nota informativa (no es un estado «pendiente de validación»: eso es solo para motores que faltan). */
const nota = (texto: string) => `<div class="nx-flash nx-flash--aviso" role="note">${esc(texto)}</div>`;
const AVISO_FLUJO = "«Ejecutar flujo» lanza solo los nodos «Listo» con el render real de ffmpeg y deja el vídeo en «Mis renders» y «Mis generaciones». Los nodos bloqueados (IA, voz, 3D) no se ejecutan ni se simulan: el informe del resultado indica el motivo de cada uno. Nada se publica en redes.";

export const TARJETA_AUTOMATIZACION = `<section class="nx-tarjeta" id="mg-automatizacion"><h2>Automatización</h2><p>Describe el vídeo y obtén un flujo de nodos inicial para revisar, guardar y duplicar. No ejecuta ni publica nada.</p><p><a class="nx-boton" href="${BASE}">Abrir automatización</a></p></section>`;

export function registrarAutomatizacion(r: Rutas) {
  r.get(BASE, (_p, c) => vistaPrincipal(c));
  r.post(`${BASE}/proponer`, async (_p, c) => {
    const f = await c.p.formulario();
    let e: ReturnType<typeof leerEntrada>;
    try { e = leerEntrada(f); } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, {}, 400); }
    try {
      const prop = proponerFlujo({ ...e, nombre: e.nombre || undefined, id: "propuesta", creadoEn: ahora() });
      const guardar = `<form method="post" action="${BASE}/guardar" class="nx-en-linea">${campoCsrf(c.v)}<input type="hidden" name="descripcion" value="${esc(e.descripcion)}"><input type="hidden" name="herramienta" value="${esc(e.herramienta)}"><input type="hidden" name="nombre" value="${esc(prop.flujo.nombre)}"><button type="submit" class="nx-boton nx-boton--primario">Guardar este flujo</button></form>`;
      const cuerpoProp = `${prop.avisos.map((a) => `<p class="nx-pequeno">${esc(a)}</p>`).join("")}<p class="nx-pequeno">Detectado: ${esc(prop.deteccion.join(", "))}</p>${listaNodos(prop.flujo, prop.plan)}${guardar}`;
      return await vistaPrincipal(c, tarjeta(`Flujo propuesto: ${prop.flujo.nombre}`, cuerpoProp), e);
    } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, e, 400); }
  });
  r.post(`${BASE}/vacio`, async (_p, c) => {
    const form = await c.p.formulario();
    const herramienta = String(form.get("herramienta") ?? "");
    if (!HERRAMIENTAS.some(([k]) => k === herramienta)) return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">Elige una herramienta válida.</div>`, {}, 400);
    if ((await propios(c)).length >= MAX_FLUJOS_POR_USUARIO) return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">Ya tienes ${MAX_FLUJOS_POR_USUARIO} flujos guardados; borra alguno.</div>`, {}, 429);
    try {
      const id = idNuevo();
      const flujo = crearFlujo({ id, nombre: String(form.get("nombre") ?? ""), herramienta: herramienta as HerramientaFlujo, creadoEn: ahora() });
      await tabla(c).insert({ id, ownerId: c.v.usuario!.id, nombre: flujo.nombre, json: guardarFlujo(flujo), actualizadoEn: ahora(), version: 1 });
      return volver(`${BASE}/flujo/${id}`, "ok", "Flujo vacío creado. Añade nodos en el editor visual.");
    } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, {}, 400); }
  });
  r.post(`${BASE}/guardar`, async (_p, c) => {
    let e: ReturnType<typeof leerEntrada>;
    try { e = leerEntrada(await c.p.formulario()); } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, {}, 400); }
    if ((await propios(c)).length >= MAX_FLUJOS_POR_USUARIO) return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">Ya tienes ${MAX_FLUJOS_POR_USUARIO} flujos guardados; borra alguno.</div>`, e, 429);
    try {
      const id = idNuevo();
      const flujo = proponerFlujo({ ...e, nombre: e.nombre || undefined, id, creadoEn: ahora() }).flujo;
      await tabla(c).insert({ id, ownerId: c.v.usuario!.id, nombre: flujo.nombre, json: guardarFlujo(flujo), actualizadoEn: ahora() });
      return volver(`${BASE}/flujo/${id}`, "ok", "Flujo guardado.");
    } catch (x) { return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">${esc((x as Error).message)}</div>`, e, 400); }
  });
  r.get(`${BASE}/flujo/:id`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    let cuerpo: string;
    try {
      const f = cargarFlujo(fila.json);
      const plan = planificar(f);
      const ejecutar = plan.listos > 0 ? botonAccion(c.v, `${BASE}/flujo/${fila.id}/ejecutar`, "Ejecutar flujo", { clase: "nx-boton--primario", confirmar: "¿Ejecutar los nodos listos de este flujo? Se renderizará un vídeo en tu equipo." }) : `<span class="nx-pequeno">Ningún nodo está listo: no hay nada que ejecutar.</span>`;
      cuerpo = `<p><a href="${BASE}">← Automatización</a></p>${nota(AVISO_FLUJO)}${tarjeta(f.nombre, `<p class="nx-pequeno">Herramienta: ${esc(f.herramienta ?? "—")}${f.plantilla ? " · plantilla" : ""}</p>${listaNodos(f, plan)}<div class="nx-acciones">${ejecutar} ${botonAccion(c.v, `${BASE}/flujo/${fila.id}/duplicar`, "Duplicar")}</div>`)}${await panelEditorVisual(c, fila, f)}${panelEdicion(c, f, fila.id)}${(await informeUltimo(c, fila)) ?? ""}`;
    } catch (x) { cuerpo = `<p><a href="${BASE}">← Automatización</a></p><div class="nx-flash nx-flash--error" role="alert">El flujo guardado no es válido: ${esc((x as Error).message)}</div>`; }
    return pagina(c.v, { titulo: "Motion Graphics · Flujo", activa: "motion", cuerpo });
  });
  r.post(`${BASE}/flujo/:id/nodo/:nid`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id); // solo el dueño: lo ajeno = «no encontrado»
    const destino = `${BASE}/flujo/${fila.id}`;
    const form = await p.formulario();
    try {
      const flujo = cargarFlujo(fila.json);
      const valores: Record<string, string> = {};
      for (const [k, v] of form.entries()) if (k !== "_csrf") valores[k] = v;
      const nuevo = aplicarEdicion(flujo, p.params.nid, valores);
      await tabla(c).update(fila.id, { json: guardarFlujo(nuevo), actualizadoEn: ahora(), version: (fila.version ?? 0) + 1 });
    } catch (x) {
      if (x instanceof ErrorFlujo) return volver(destino, "error", x.message);
      throw x;
    }
    return volver(destino, "ok", "Nodo guardado.");
  });
  r.post(`${BASE}/flujo/:id/ejecutar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id); // solo el dueño: lo ajeno = «no encontrado»
    // Comprobar el límite y encolar bajo un cerrojo por dueño: dos envíos simultáneos no pueden superar el máximo.
    return enSerie(c.v.usuario!.id, () => ejecutarFlujo(c, fila));
  });
  /** Comprueba el límite y encola el trabajo `motion-flujo` del flujo guardado. Siempre bajo el cerrojo del dueño (llamar con enSerie). */
  async function encolarFlujo(c: Ctx, fila: FilaFlujo): Promise<{ trabajoId: string } | { error: string; estado: number }> {
    const actor = actores(c.v.usuario!).trabajos;
    const activos = (await c.s.trabajos.listar(actor)).filter((t) => t.tipo.startsWith("motion-") && (t.estado === "en-cola" || t.estado === "ejecutando")).length;
    if (activos >= LIMITES.trabajosActivos) return { error: `Ya tienes ${activos} renders en curso o en cola (máximo ${LIMITES.trabajosActivos}).`, estado: 429 };
    try {
      const f = cargarFlujo(fila.json);
      if (planificar(f).listos === 0) return { error: "Ningún nodo del flujo está listo: no hay nada que ejecutar.", estado: 409 };
      const job = await c.s.trabajos.encolar(actor, { tipo: TIPO_FLUJO, titulo: `Flujo: ${f.nombre}`.slice(0, 120), parametros: { flujoId: fila.id } });
      return { trabajoId: job.id };
    } catch (x) { return { error: (x as Error).message, estado: 400 }; }
  }
  async function ejecutarFlujo(c: Ctx, fila: FilaFlujo) {
    const r = await encolarFlujo(c, fila);
    if ("error" in r) return volver(`${BASE}/flujo/${fila.id}`, "error", r.error);
    return volver("/motion-graphics", "ok", "Flujo en cola. Sigue su progreso en «Mis renders».");
  }

  // ---- API del editor visual (JSON; CSRF por cabecera x-csrf lo exige el servidor en todo POST; solo el dueño: lo ajeno = 404) ----
  r.get(`${api(":id")}/estado`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    return json(await estadoEditor(c, fila, cargarFlujo(fila.json)));
  });
  r.post(`${api(":id")}/grafo`, async (p, c) => {
    const bruto = await p.cuerpo();
    if (bruto.length > LIMITES_FLUJO.bytes + 4096) throw new ErrorHttp(413, "El grafo es demasiado grande.");
    const texto = Buffer.from(bruto).toString("utf8");
    const id = p.params.id;
    await filaPropia(c, id);
    // Guardado serializado por flujo: la comprobación de versión y la escritura no se pueden intercalar con otro guardado.
    return enSerie(`grafo:${id}`, async () => {
      const fila = await filaPropia(c, id);
      const actual = fila.version ?? 0;
      const res = validarGrafoEditor(texto, cargarFlujo(fila.json));
      if (!res.valido) return json({ ok: false, error: "El grafo no es válido; no se ha guardado.", version: actual, problemas: res.problemas }, 422);
      if (res.version === undefined) return json({ ok: false, error: "Falta la versión del flujo que estás editando.", version: actual }, 400);
      if (res.version !== actual) return json({ ok: false, error: "Otra pestaña o sesión ha guardado este flujo después de que lo abrieras. Recarga para ver la última versión; no se ha guardado nada.", version: actual }, 409);
      const flujo = res.flujo!;
      const nueva = actual + 1;
      await tabla(c).update(fila.id, { json: guardarFlujo(flujo), nombre: flujo.nombre, actualizadoEn: ahora(), version: nueva });
      const guardada = (await tabla(c).get(fila.id))!;
      return json({ ok: true, version: nueva, listo: res.listo, problemas: res.problemas, estado: await estadoEditor(c, guardada, flujo) });
    });
  });
  r.post(`${api(":id")}/ejecutar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    let version: unknown;
    try { const t = Buffer.from(await p.cuerpo()).toString("utf8"); version = t.trim() ? (JSON.parse(t) as { version?: unknown })?.version : undefined; } catch { throw new ErrorHttp(400, "El cuerpo no es JSON válido."); }
    return enSerie(c.v.usuario!.id, async () => {
      const f = await filaPropia(c, fila.id);
      if (version !== undefined && version !== (f.version ?? 0)) return json({ ok: false, error: "El flujo guardado ya no coincide con el que ves. Recarga antes de ejecutar.", version: f.version ?? 0 }, 409);
      const res = await encolarFlujo(c, f);
      if ("error" in res) return json({ ok: false, error: res.error }, res.estado);
      return json({ ok: true, trabajoId: res.trabajoId }, 202);
    });
  });
  r.post(`${BASE}/flujo/:id/duplicar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    if ((await propios(c)).length >= MAX_FLUJOS_POR_USUARIO) return vistaPrincipal(c, `<div class="nx-flash nx-flash--error" role="alert">Ya tienes ${MAX_FLUJOS_POR_USUARIO} flujos guardados; borra alguno.</div>`, {}, 429);
    const id = idNuevo();
    const copia = duplicarFlujo(cargarFlujo(fila.json), { id, creadoEn: ahora() });
    await tabla(c).insert({ id, ownerId: c.v.usuario!.id, nombre: copia.nombre, json: guardarFlujo(copia), actualizadoEn: ahora() });
    return volver(`${BASE}/flujo/${id}`, "ok", "Flujo duplicado.");
  });
  r.post(`${BASE}/flujo/:id/borrar`, async (p, c) => {
    const fila = await filaPropia(c, p.params.id);
    await tabla(c).remove(fila.id);
    return volver(BASE, "ok", "Flujo borrado.");
  });
}
