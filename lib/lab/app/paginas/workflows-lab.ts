// Pantalla «Biblioteca de workflows» (/workflows): importar (archivo o texto pegado), validar, buscar, versiones, restaurar,
// clasificar, activar, visibilidad (solo administración), eliminar y descargar. Usa c.s.workflows (lib/lab/workflows/biblioteca.ts):
// permisos y persistencia atómica son de esa capa; aquí solo hay interfaz. Nunca se instalan nodos. Solo se EJECUTAN como plantilla
// (ejecutores/plantillas.ts) los workflows activos compartidos por la administración o propios de una cuenta de administración.
// Validación de nodos: con el /object_info de ComfyUI local si responde; si no, es PARCIAL y se avisa. El formato visual (UI)
// se guarda y se marca «requiere conversión a API»; «Convertir a formato API» (lib/lab/workflows/convertir.ts, necesita el
// /object_info de ComfyUI) crea una versión nueva en formato API sin borrar la visual.
// Flujos de nodos del editor visual (Motion Graphics y «Secuencia»): NO son workflows de ComfyUI (otro modelo de datos: nodos tipados propios, sin
// formato API/UI ni /object_info), así que no se importan a esta biblioteca; se ENLAZAN: una tarjeta lista las plantillas de Secuencia (con su versión) y
// «Mis flujos» (con versión y origen) y lleva al editor, donde se editan, guardan, duplican, exportan/importan (JSON versionado) y versionan.
// Sin verificar: validación contra un /object_info real completo (las pruebas usan un servidor local falso).
import { join } from "node:path";
import { crearAlmacenArchivo } from "../nucleo/almacen.ts";
import { PLANTILLAS_SECUENCIA, cargarFlujo, esFlujoSecuencia } from "../../motion/flujos/index.ts";
import { analizarWorkflow } from "../../workflows/formato.ts";
import { ErrorBiblioteca, type TipoWorkflow, type WorkflowFila } from "../../workflows/biblioteca.ts";
import { convertirVisualAApi } from "../../workflows/convertir.ts";
import { HERRAMIENTAS_PLANTILLA } from "../ejecutores/plantillas.ts";
import { validarWorkflow, type EsquemaNodos, type Informe } from "../../workflows/validar.ts";
import { binario, esc, json, type Peticion, type Respuesta } from "../nucleo/http.ts";
import { URL_LOCAL } from "../nucleo/motor.ts";
import { botonAccion, fecha, formulario, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Servicios } from "../servicios.ts";

const TIPOS: TipoWorkflow[] = ["imagen", "video", "edicion", "utilidad"];
const TIPO_ES: Record<string, string> = { imagen: "Imagen", video: "Vídeo", edicion: "Edición", utilidad: "Utilidad" };

// ---- esquema de nodos (object_info de ComfyUI local), con caché corta ----
const esquemas = new WeakMap<Servicios, { en: number; url: string; valor: EsquemaNodos | undefined }>();
async function esquemaComfy(s: Servicios): Promise<EsquemaNodos | undefined> {
  const url = (await s.ajustes()).comfyUrl;
  const hit = esquemas.get(s);
  if (hit && hit.url === url && Date.now() - hit.en < 30_000 && hit.valor) return hit.valor;
  let valor: EsquemaNodos | undefined;
  try {
    const e = await s.motor.estado();
    if (e.comfy.ok && URL_LOCAL.test(url)) {
      const c = new AbortController(); const t = setTimeout(() => c.abort(), 5000);
      try {
        const r = await fetch(`${url.replace(/\/$/, "")}/object_info`, { signal: c.signal, redirect: "error" });
        const j = r.ok ? ((await r.json()) as unknown) : null;
        if (j && typeof j === "object" && !Array.isArray(j) && Object.keys(j).length) valor = j as EsquemaNodos;
      } finally { clearTimeout(t); }
    }
  } catch { valor = undefined; }
  esquemas.set(s, { en: Date.now(), url, valor });
  return valor;
}

const informesRecuperacion = new WeakMap<Servicios, { en: string; informe: unknown }>();

function noEncontrado(c: Ctx, p: Peticion): Respuesta {
  if (p.ruta.startsWith("/api/")) return json({ error: "No encontrado." }, 404);
  return pagina(c.v, { titulo: "No encontrado", activa: "", cuerpo: `<p>Esta página no existe. <a href="/">Volver al inicio</a>.</p>`, estado: 404 });
}
/** «Lo ajeno = no encontrado»: ErrorBiblioteca no_encontrado → 404 directo (también en POST). */
function protegido(f: (p: Peticion, c: Ctx) => Promise<Respuesta> | Respuesta) {
  return async (p: Peticion, c: Ctx): Promise<Respuesta> => {
    try { return await f(p, c); } catch (e) {
      if (e instanceof ErrorBiblioteca && e.codigo === "no_encontrado") return noEncontrado(c, p);
      throw e;
    }
  };
}

function informeHtml(i: Informe, parcial: boolean): string {
  const aviso = parcial ? `<div class="nx-flash nx-flash--aviso" role="status">Validación de nodos PARCIAL: ComfyUI no está disponible, así que no se pudieron comprobar los nodos instalados ni los valores de sus entradas. Solo se valida la estructura y los enlaces.</div>` : "";
  const conv = i.requiereConversion ? `<div class="nx-flash nx-flash--aviso" role="status">Formato visual (interfaz de ComfyUI): requiere conversión a formato API antes de activarse. Usa «Convertir a formato API» en la ficha (necesita ComfyUI en marcha para leer el esquema de nodos) o expórtalo desde ComfyUI con «Export (API)».</div>` : "";
  const inc = i.incidencias.length ? `<ul>${i.incidencias.slice(0, 100).map((x) => `<li>${insignia(x.nivel === "error" ? "Error" : "Aviso", x.nivel === "error" ? "error" : "aviso")} ${esc(x.mensaje)}${x.nodo ? ` <span class="nx-pequeno">(nodo ${esc(x.nodo)})</span>` : ""}</li>`).join("")}</ul>` : "<p>Sin incidencias.</p>";
  const d = i.dependencias;
  const deps = `<p class="nx-pequeno">Modelos: ${d.modelos.map((m) => esc(m.nombre)).join(", ") || "—"} · LoRA: ${d.loras.map((m) => esc(m.nombre)).join(", ") || "—"} · Nodos faltantes: ${d.nodosFaltantes.map(esc).join(", ") || "—"} · Nodos personalizados: ${d.nodosPersonalizados.map(esc).join(", ") || "—"}</p>`;
  return `${aviso}${conv}<p>${insignia(i.valido ? "Válido" : "No válido", i.valido ? "ok" : "error")} formato ${esc(i.formato)}</p>${inc}${deps}`;
}

function filaTabla(w: WorkflowFila, c: Ctx): string {
  const mio = w.ownerId === c.v.usuario!.id;
  return `<tr><td><a href="/workflows/${esc(w.id)}">${esc(w.nombre)}</a><div class="nx-pequeno">${esc(w.etiquetas.join(", "))}</div></td><td>${esc(TIPO_ES[w.tipo] ?? w.tipo)}${w.herramienta ? ` · ${esc(w.herramienta)}` : ""}</td><td>v${w.versionActual} · ${esc(w.formato)}</td>
<td>${w.activo ? insignia("Activo", "ok") : insignia("Inactivo", "info")} ${w.validacion.valido ? "" : insignia("Con errores", "error")} ${w.validacion.requiereConversion ? insignia("Requiere conversión", "aviso") : ""} ${w.visibilidad === "compartido" ? insignia("Compartido", "info") : mio ? "" : insignia(`de ${w.ownerId}`, "info")}</td><td>${esc(fecha(w.updatedAt))}</td></tr>`;
}

const etiquetasDe = (t: string | null) => (t ?? "").split(",").map((x) => x.trim()).filter(Boolean);

const RUTA_FLUJOS = "/motion-graphics/automatizacion";
/** Tarjeta de enlace a los flujos de nodos propios y a las plantillas de Secuencia (solo lectura; el dueño solo ve los suyos). */
async function tarjetaFlujosDeNodos(c: Ctx): Promise<string> {
  const filas = (await crearAlmacenArchivo<{ id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string; version?: number; origen?: string }>(join(c.s.datos, "tablas"), "flujos-motion").list())
    .filter((f) => f.ownerId === c.v.usuario!.id).sort((a, b) => b.actualizadoEn.localeCompare(a.actualizadoEn));
  const tipo = (json: string) => { try { return esFlujoSecuencia(cargarFlujo(json)) ? "Secuencia" : "Motion Graphics"; } catch { return "No válido"; } };
  const plantillas = PLANTILLAS_SECUENCIA.map((p) => `<li><strong>${esc(p.nombre)}</strong> ${insignia(`plantilla v${p.version}`, "info")}<div class="nx-pequeno">${esc(p.descripcion)}</div></li>`).join("");
  const mios = filas.slice(0, 15).map((f) => `<li><a href="${RUTA_FLUJOS}/flujo/${esc(f.id)}">${esc(f.nombre)}</a> ${insignia(tipo(f.json), "info")} <span class="nx-pequeno">· versión ${f.version ?? 0}${f.origen ? ` · ${esc(f.origen)}` : ""}</span></li>`).join("");
  return tarjeta("Flujos de nodos (Secuencia y Motion Graphics)", `<p class="nx-pequeno">Los flujos del editor visual no son workflows de ComfyUI (tienen su propio formato de nodos), así que viven en su editor y se enlazan desde aquí: allí se editan, guardan, duplican, exportan e importan como JSON versionado.</p>
<p><a class="nx-boton" href="${RUTA_FLUJOS}">Abrir el editor de flujos</a></p><h3>Plantillas de Secuencia cinematográfica</h3><ul class="nx-lista">${plantillas}</ul>
<h3>Mis flujos (${filas.length})</h3>${mios ? `<ul class="nx-lista">${mios}</ul>` : `<p class="nx-pequeno">Aún no tienes flujos guardados.</p>`}`);
}

async function lista(p: Peticion, c: Ctx): Promise<Respuesta> {
  const actor = actores(c.v.usuario!).workflows;
  const q = p.query;
  const tipo = q.get("tipo") ?? "";
  const filtro = {
    texto: (q.get("q") ?? "").slice(0, 100) || undefined, etiquetas: etiquetasDe(q.get("etiqueta")), nodo: (q.get("nodo") ?? "").slice(0, 80) || undefined, modelo: (q.get("modelo") ?? "").slice(0, 120) || undefined,
    tipo: TIPOS.includes(tipo as TipoWorkflow) ? (tipo as TipoWorkflow) : undefined, herramienta: (q.get("herramienta") ?? "").slice(0, 60) || undefined,
    activo: q.get("activo") === "1" ? true : q.get("activo") === "0" ? false : undefined,
  };
  const items = (await c.s.workflows.buscar(actor, filtro)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const admin = c.v.usuario!.rol === "admin";
  const rec = informesRecuperacion.get(c.s);
  const adminHtml = admin ? tarjeta("Integridad (administración)", `<p class="nx-pequeno">Termina o descarta lo que dejó a medias una interrupción (workflows pendientes, versiones huérfanas, archivos sin uso). Es idempotente.</p>${botonAccion(c.v, "/workflows/recuperar", "Ejecutar comprobación")}${rec ? `<p>Última comprobación (${esc(fecha(rec.en))}):</p><pre class="wf-informe">${esc(JSON.stringify(rec.informe, null, 2))}</pre>` : `<p class="nx-pequeno">Aún no se ha ejecutado desde esta sesión del servidor.</p>`}`) : "";
  const campos = (id: string) => `<div class="nx-form">
<label>Nombre <input id="${id}-nombre" name="nombre" maxlength="120" required></label>
<label>Archivo JSON (opcional) <input type="file" accept=".json,application/json" data-leer="${id}-contenido" data-nombre="${id}-nombre"></label>
<label>…o pega el JSON <textarea id="${id}-contenido" name="contenido" rows="8" required spellcheck="false"></textarea></label>
<div class="nx-fila"><label>Herramienta <input name="herramienta" maxlength="60" placeholder="p. ej. crear-imagen"></label><label>Tipo <select name="tipo">${TIPOS.map((t) => `<option value="${t}">${TIPO_ES[t]}</option>`).join("")}</select></label></div>
<label>Etiquetas (comas) <input name="etiquetas" maxlength="300"></label><label>Descripción <input name="descripcion" maxlength="1000"></label>
<div class="nx-fila"><label>Origen <select name="origen"><option value="privado">Propio</option><option value="externo">Externo</option></select></label><label>Procedencia (obligatoria si es externo) <input name="procedencia" maxlength="300"></label></div>
${admin ? `<label class="nx-casilla"><input type="checkbox" name="compartido" value="1"> Compartido con todos (gestionado por la administración)</label>` : ""}
<div class="nx-acciones"><button class="nx-boton nx-boton--primario" type="submit">Importar</button><button class="nx-boton" type="submit" formaction="/workflows/validar">Solo validar (no guarda)</button></div></div>`;
  const cuerpo = `<link rel="stylesheet" href="/estatico/workflows.css"><script src="/estatico/workflows.js" defer></script>
${tarjeta("Importar workflow", `<p class="nx-pequeno">Se guarda como texto JSON validado; nunca se instalan nodos. Solo se ejecuta como plantilla si la administración lo activa y lo comparte. Máximo 5 MB.</p>${formulario(c.v, "/workflows/importar", campos("wf"))}`)}
${tarjeta(`Biblioteca (${items.length})`, `<form method="get" action="/workflows" class="nx-fila"><label>Buscar <input name="q" value="${esc(filtro.texto ?? "")}" maxlength="100"></label><label>Etiqueta <input name="etiqueta" value="${esc(q.get("etiqueta") ?? "")}" maxlength="40"></label><label>Nodo <input name="nodo" value="${esc(filtro.nodo ?? "")}" maxlength="80"></label><label>Modelo <input name="modelo" value="${esc(filtro.modelo ?? "")}" maxlength="120"></label>
<label>Tipo <select name="tipo"><option value="">Todos</option>${TIPOS.map((t) => `<option value="${t}"${t === filtro.tipo ? " selected" : ""}>${TIPO_ES[t]}</option>`).join("")}</select></label>
<label>Estado <select name="activo"><option value="">Todos</option><option value="1"${filtro.activo === true ? " selected" : ""}>Activos</option><option value="0"${filtro.activo === false ? " selected" : ""}>Inactivos</option></select></label><div><button class="nx-boton" type="submit">Filtrar</button></div></form>
${items.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Nombre</th><th>Clasificación</th><th>Versión</th><th>Estado</th><th>Actualizado</th></tr></thead><tbody>${items.map((w) => filaTabla(w, c)).join("")}</tbody></table></div>` : `<div class="nx-vacio-grande">No hay workflows que coincidan. Importa uno arriba.</div>`}`)}
${tarjeta("Plantillas para vídeo con IA y GENJUTSU", `<p>«Editar video» (regiones con IA) y GENJUTSU CONTROL ejecutan un workflow <strong>activo y compartido por la administración</strong> (o propio, si tu cuenta es de administración) en formato API con la herramienta indicada. Revísalo antes de compartirlo: se ejecuta tal cual en ComfyUI. En sus entradas escribe marcadores; el laboratorio los rellena al ejecutar.</p>
<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Herramienta</th><th>Para</th><th>Marcadores obligatorios</th></tr></thead><tbody>${Object.entries(HERRAMIENTAS_PLANTILLA).map(([h, d]) => `<tr><td><code>${esc(h)}</code></td><td>${esc(d.nombre)}</td><td>${d.obligatorios.map((x) => `<code>{{${x}}}</code>`).join(" ")}</td></tr>`).join("")}</tbody></table></div>
<p class="nx-pequeno">Otros: <code>{{negativo}}</code>, <code>{{mascara}}</code> (regiones), <code>{{ref1}}</code>…<code>{{ref10}}</code>, <code>{{semilla}}</code>, <code>{{fuerza}}</code> (regiones), <code>{{inicio}}</code>, <code>{{fin}}</code>, <code>{{fps}}</code>. Un marcador que el flujo no puede rellenar detiene el trabajo con un aviso.</p>`)}
${await tarjetaFlujosDeNodos(c)}${adminHtml}`;
  return pagina(c.v, { titulo: "Biblioteca de workflows", activa: "workflows", cuerpo });
}

async function ficha(p: Peticion, c: Ctx): Promise<Respuesta> {
  const actor = actores(c.v.usuario!).workflows;
  const w = await c.s.workflows.obtener(actor, p.params.id);
  const versiones = (await c.s.workflows.versiones(actor, w.id)).sort((a, b) => b.numero - a.numero);
  const esq = await esquemaComfy(c.s);
  let informe = "";
  try {
    const contenido = await c.s.workflows.leerContenido(actor, w.id);
    informe = informeHtml(validarWorkflow(contenido, esq), !esq);
  } catch (e) { informe = `<p class="nx-pequeno">No se pudo validar: ${esc((e as Error).message)}</p>`; }
  const admin = c.v.usuario!.rol === "admin";
  const puede = admin || w.ownerId === c.v.usuario!.id;
  const ruta = `/workflows/${w.id}`;
  const gestion = puede ? `
${tarjeta("Clasificar", formulario(c.v, `${ruta}/clasificar`, `<div class="nx-form"><label>Nombre <input name="nombre" value="${esc(w.nombre)}" maxlength="120" required></label><label>Descripción <input name="descripcion" value="${esc(w.descripcion)}" maxlength="1000"></label>
<div class="nx-fila"><label>Herramienta <input name="herramienta" value="${esc(w.herramienta ?? "")}" maxlength="60"></label><label>Tipo <select name="tipo">${TIPOS.map((t) => `<option value="${t}"${t === w.tipo ? " selected" : ""}>${TIPO_ES[t]}</option>`).join("")}</select></label></div>
<label>Etiquetas (comas) <input name="etiquetas" value="${esc(w.etiquetas.join(", "))}" maxlength="300"></label><button class="nx-boton nx-boton--primario" type="submit">Guardar</button></div>`))}
${tarjeta("Guardar nueva versión", formulario(c.v, `${ruta}/version`, `<div class="nx-form"><label>Archivo JSON (opcional) <input type="file" accept=".json,application/json" data-leer="wfv-contenido"></label><label>…o pega el JSON <textarea id="wfv-contenido" name="contenido" rows="6" required spellcheck="false"></textarea></label><label>Nota <input name="nota" maxlength="500"></label><button class="nx-boton nx-boton--primario" type="submit">Guardar versión</button></div>`))}` : "";
  const cuerpo = `<link rel="stylesheet" href="/estatico/workflows.css"><script src="/estatico/workflows.js" defer></script>
<p><a href="/workflows">← Volver a la biblioteca</a></p>
${tarjeta("Resumen", `<p>${w.activo ? insignia("Activo", "ok") : insignia("Inactivo", "info")} ${insignia(w.visibilidad === "compartido" ? "Compartido" : "Privado", "info")} ${insignia(w.origen === "externo" ? "Externo" : "Propio", "info")}</p>
<p>${esc(w.descripcion) || "<span class='nx-pequeno'>Sin descripción.</span>"}</p><p class="nx-pequeno">Tipo: ${esc(TIPO_ES[w.tipo])} · Herramienta: ${esc(w.herramienta ?? "—")} · Formato: ${esc(w.formato)} · Versión actual: v${w.versionActual} · Dueño: ${esc(w.ownerId ?? "compartido")} · Actualizado: ${esc(fecha(w.updatedAt))}${w.procedencia ? ` · Procedencia: ${esc(w.procedencia)}` : ""}</p>
<p class="nx-pequeno">Etiquetas: ${esc(w.etiquetas.join(", ") || "—")} · Nodos: ${w.nodos.length} · Modelos: ${esc(w.modelos.join(", ") || "—")}</p>
<div class="nx-acciones"><a class="nx-boton" href="${ruta}/descargar">Descargar JSON</a>${puede ? botonAccion(c.v, `${ruta}/activar`, w.activo ? "Desactivar" : "Activar", { campos: { activo: w.activo ? "0" : "1" } }) : ""}${puede ? botonAccion(c.v, `${ruta}/eliminar`, "Eliminar", { clase: "nx-boton--peligro", confirmar: "¿Eliminar este workflow y todas sus versiones?" }) : ""}</div>
${puede && w.formato === "visual" ? `<div class="nx-acciones">${botonAccion(c.v, `${ruta}/convertir`, "Convertir a formato API", { clase: "nx-boton--primario" })}<span class="nx-pequeno">${esq ? "Crea una versión nueva en formato API; la visual queda en el historial." : "Necesita ComfyUI en marcha (esquema de nodos): ahora no responde."}</span></div>` : ""}
${admin ? `<div class="nx-acciones">${botonAccion(c.v, `${ruta}/visibilidad`, w.visibilidad === "compartido" ? "Hacer privado" : "Compartir con todos", { campos: { visibilidad: w.visibilidad === "compartido" ? "privado" : "compartido" } })}</div>` : ""}`)}
${tarjeta("Validación de la versión actual", informe)}
${tarjeta("Versiones", `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Versión</th><th>Fecha</th><th>Nota</th><th>Validación</th><th>Acciones</th></tr></thead><tbody>${versiones.map((v) => `<tr><td>v${v.numero}${v.numero === w.versionActual ? " " + insignia("actual", "ok") : ""}</td><td>${esc(fecha(v.createdAt))}</td><td>${esc(v.nota)}${v.restauradaDe ? ` (de v${v.restauradaDe})` : ""}</td><td>${v.validacion.errores} errores, ${v.validacion.advertencias} avisos</td><td><div class="nx-acciones"><a class="nx-boton nx-boton--pequeno" href="${ruta}/descargar?v=${v.numero}">Descargar</a>${puede && v.numero !== w.versionActual ? botonAccion(c.v, `${ruta}/restaurar`, "Restaurar", { campos: { numero: String(v.numero) }, clase: "nx-boton--pequeno", confirmar: `¿Restaurar la versión ${v.numero}? Se creará una versión nueva.` }) : ""}</div></td></tr>`).join("")}</tbody></table></div>`)}
${gestion}`;
  return pagina(c.v, { titulo: w.nombre, activa: "workflows", cuerpo });
}

function datosImportar(f: URLSearchParams, admin: boolean) {
  const tipo = f.get("tipo") as TipoWorkflow;
  return {
    contenido: f.get("contenido") ?? "", nombre: f.get("nombre") ?? "", descripcion: f.get("descripcion") ?? "", etiquetas: etiquetasDe(f.get("etiquetas")),
    origen: (f.get("origen") === "externo" ? "externo" : "privado") as "externo" | "privado", procedencia: f.get("procedencia") ?? undefined,
    herramienta: (f.get("herramienta") ?? "").trim() || null, tipo: TIPOS.includes(tipo) ? tipo : ("utilidad" as TipoWorkflow),
    visibilidad: (admin && f.get("compartido") === "1" ? "compartido" : "privado") as "compartido" | "privado",
  };
}

export function registrarWorkflows(r: Rutas) {
  r.get("/workflows", protegido(lista));
  r.get("/workflows/:id", protegido(ficha));
  r.get("/workflows/:id/descargar", protegido(async (p, c) => {
    const actor = actores(c.v.usuario!).workflows;
    const w = await c.s.workflows.obtener(actor, p.params.id);
    const n = Number(p.query.get("v") ?? w.versionActual);
    if (!Number.isInteger(n) || n < 1) return noEncontrado(c, p);
    const contenido = await c.s.workflows.leerContenido(actor, w.id, n);
    const nombre = w.nombre.replace(/[^\w.-]+/g, "_").slice(0, 60) || "workflow";
    return binario(new TextEncoder().encode(JSON.stringify(contenido, null, 2)), "application/json; charset=utf-8", { "content-disposition": `attachment; filename="${nombre}-v${n}.json"` });
  }));
  r.post("/workflows/importar", protegido(async (p, c) => {
    const f = await p.formulario();
    const u = c.v.usuario!;
    const res = await c.s.workflows.importar(actores(u).workflows, datosImportar(f, u.rol === "admin"));
    const msg = res.duplicado ? "Ese workflow ya estaba en tu biblioteca (mismo contenido); se abre el existente." : `Importado. ${res.informe.valido ? "Validación correcta." : "Tiene errores de validación; revísalos."}${res.informe.requiereConversion ? " Requiere conversión a formato API." : ""}`;
    return volver(`/workflows/${res.workflow.id}`, res.duplicado || !res.informe.valido ? "aviso" : "ok", msg);
  }));
  r.post("/workflows/validar", protegido(async (p, c) => {
    const f = await p.formulario();
    const a = analizarWorkflow(f.get("contenido") ?? "");
    if (!a.ok) return volver("/workflows", "error", a.error);
    const esq = await esquemaComfy(c.s);
    return pagina(c.v, { titulo: "Validación (sin guardar)", activa: "workflows", cuerpo: `<link rel="stylesheet" href="/estatico/workflows.css">${tarjeta("Resultado", informeHtml(validarWorkflow(a.valor, esq), !esq))}<p><a href="/workflows">← Volver a la biblioteca</a></p>` });
  }));
  r.post("/workflows/recuperar", protegido(async (p, c) => {
    if (c.v.usuario!.rol !== "admin") return noEncontrado(c, p);
    const informe = await c.s.workflows.recuperar();
    informesRecuperacion.set(c.s, { en: new Date().toISOString(), informe });
    return volver("/workflows", "ok", "Comprobación de integridad terminada.");
  }));
  const sobre = (sufijo: string, f: (c: Ctx, id: string, form: URLSearchParams) => Promise<{ a?: string; texto: string }>) =>
    r.post(`/workflows/:id/${sufijo}`, protegido(async (p, c) => {
      const res = await f(c, p.params.id, await p.formulario());
      return volver(res.a ?? `/workflows/${p.params.id}`, "ok", res.texto);
    }));
  const act = (c: Ctx) => actores(c.v.usuario!).workflows;
  sobre("version", async (c, id, f) => { const x = await c.s.workflows.guardarVersion(act(c), id, f.get("contenido") ?? "", f.get("nota") ?? ""); return { texto: `Guardada la versión ${x.version.numero}.` }; });
  sobre("restaurar", async (c, id, f) => { const x = await c.s.workflows.restaurar(act(c), id, Number(f.get("numero"))); return { texto: `Restaurada: ahora es la versión ${x.version.numero}.` }; });
  sobre("clasificar", async (c, id, f) => {
    const tipo = f.get("tipo") as TipoWorkflow;
    await c.s.workflows.clasificar(act(c), id, { nombre: f.get("nombre") ?? undefined, descripcion: f.get("descripcion") ?? undefined, herramienta: (f.get("herramienta") ?? "").trim() || null, tipo, etiquetas: etiquetasDe(f.get("etiquetas")) });
    return { texto: "Clasificación guardada." };
  });
  sobre("activar", async (c, id, f) => { const on = f.get("activo") === "1"; await c.s.workflows.activar(act(c), id, on); return { texto: on ? "Workflow activado." : "Workflow desactivado." }; });
  sobre("visibilidad", async (c, id, f) => {
    if (c.v.usuario!.rol !== "admin") throw new ErrorBiblioteca("no_encontrado", "No encontrado.");
    const v = f.get("visibilidad") === "compartido" ? "compartido" : "privado";
    await c.s.workflows.cambiarVisibilidad(act(c), id, v);
    return { texto: v === "compartido" ? "Ahora lo ven todos." : "Ahora es privado." };
  });
  sobre("convertir", async (c, id) => {
    const contenido = await c.s.workflows.leerContenido(act(c), id);
    const r = convertirVisualAApi(contenido, await esquemaComfy(c.s));
    if (!r.ok) throw new ErrorBiblioteca("invalido", `No se pudo convertir: ${r.errores.slice(0, 3).join(" ")}${r.errores.length > 3 ? ` (y ${r.errores.length - 3} más)` : ""}`);
    const x = await c.s.workflows.guardarVersion(act(c), id, r.api, "Convertido de formato visual a API");
    return { texto: `Convertido: versión ${x.version.numero} en formato API.${r.avisos.length ? ` Avisos: ${r.avisos.slice(0, 2).join(" ")}` : ""}` };
  });
  sobre("eliminar", async (c, id) => { await c.s.workflows.eliminar(act(c), id); return { a: "/workflows", texto: "Workflow eliminado." }; });
}
