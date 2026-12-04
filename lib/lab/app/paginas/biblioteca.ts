// Aplicación de laboratorio — «Mis generaciones», «Mis personajes», «Mis proyectos» y colecciones (bibliotecas personales y compartidas).
// Qué hace: usa c.s.compartir (lib/lab/compartir/biblioteca.ts) para listar, buscar, ver, renombrar, etiquetar, compartir con personas
// concretas o con todos, dejar de compartir, transferir la propiedad (con aceptación), copiar a mi biblioteca, favoritos, colecciones,
// borrar y consultar la auditoría (dueño y administración). Las generaciones muestran la miniatura/vídeo REAL de la salida del trabajo
// (contenido.trabajoId + salidas); las personas con acceso las ven por /biblioteca/:id/archivo/:nombre (el permiso lo da el ELEMENTO,
// no el trabajo). Personajes: imágenes de referencia = ids de c.s.subidas guardados en contenido (se validan al guardar).
// Permisos: lo ajeno responde «no encontrado»; quien solo ve un elemento no puede borrarlo ni compartirlo (403 con aviso).
// Sin verificar: aspecto en navegador real (solo HTML/HTTP) y archivos de salida que el trabajo ya no conserve (se muestran como no disponibles).
import { esc, ErrorHttp, type Peticion, type Respuesta } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import type { ArchivoSalida } from "../nucleo/trabajos.ts";
import type { ColeccionVista, ElementoVista, TipoElemento } from "../../compartir/biblioteca.ts";
import type { Filtro } from "../../compartir/permisos.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import { servirArchivo } from "./cola.ts";

type TipoPagina = "generacion" | "personaje" | "proyecto";
const CFG: Record<TipoPagina, { base: string; titulo: string; activa: string; singular: string }> = {
  generacion: { base: "/biblioteca", titulo: "Mis generaciones", activa: "generaciones", singular: "generación" },
  personaje: { base: "/personajes", titulo: "Mis personajes", activa: "personajes", singular: "personaje" },
  proyecto: { base: "/proyectos", titulo: "Mis proyectos", activa: "proyectos", singular: "proyecto" },
};
const AUDITORIA_TEXTO: Record<string, string> = {
  compartir: "Compartió", dejar_de_compartir: "Dejó de compartir", transferencia_propuesta: "Propuso transferir",
  transferencia_aceptada: "Aceptó la transferencia", transferencia_rechazada: "Rechazó la transferencia",
  transferencia_cancelada: "Canceló la transferencia", baja_usuario: "Baja de usuario",
};
const MAX_LISTA = 300;
const MAX_IMAGENES = 8;

const baseDe = (tipo: TipoElemento) => (CFG[tipo as TipoPagina] ?? CFG.generacion).base;
const rutaDe = (el: { id: string; tipo: TipoElemento }) => `${baseDe(el.tipo)}/${encodeURIComponent(el.id)}`;
const act = (c: Ctx) => actores(c.v.usuario!).compartir;
const obj = (x: unknown): Record<string, unknown> => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : {});
const lista = (x: unknown): string[] => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string") : []);
const texto = (f: URLSearchParams, k: string, max: number) => String(f.get(k) ?? "").trim().slice(0, max);
const partir = (s: string, max: number, largo: number) => [...new Set(s.split(/[\n,]+/).map((x) => x.trim().slice(0, largo)).filter(Boolean))].slice(0, max);
const enlaceCss = `<link rel="stylesheet" href="/estatico/biblioteca.css"><script src="/estatico/biblioteca.js" defer></script>`;

function etiquetaVisibilidad(el: ElementoVista): string {
  if (el.visibility === "todos") return insignia("Visible para todos", "info");
  if (el.visibility === "compartido") return insignia(el.sharedWith ? `Compartido con ${el.sharedWith.length}` : "Compartido contigo", "info");
  return insignia("Privado", "ok");
}

/** Elige la primera salida que se pueda mostrar (imagen o vídeo) de una generación. */
function salidasDe(el: ElementoVista): ArchivoSalida[] {
  const s = obj(el.contenido).salidas;
  return Array.isArray(s) ? s.filter((x): x is ArchivoSalida => !!x && typeof (x as ArchivoSalida).nombre === "string" && typeof (x as ArchivoSalida).mime === "string") : [];
}
const urlArchivo = (el: ElementoVista, nombre: string) => `/biblioteca/${encodeURIComponent(el.id)}/archivo/${encodeURIComponent(nombre)}`;

function medio(el: ElementoVista, grande: boolean): string {
  if (el.tipo === "personaje") {
    const img = lista(obj(el.contenido).imagenes)[0];
    return img ? `<img class="nx-medio nx-miniatura bib-medio" loading="lazy" src="/elementos/${encodeURIComponent(el.id)}/imagen/${encodeURIComponent(img)}" alt="Imagen de referencia de ${esc(el.nombre)}">` : `<div class="bib-sin-medio" aria-hidden="true">Sin imagen</div>`;
  }
  if (el.tipo !== "generacion") return `<div class="bib-sin-medio" aria-hidden="true">Proyecto</div>`;
  const s = salidasDe(el);
  const v = s.find((x) => x.mime.startsWith("video/"));
  const i = s.find((x) => x.mime.startsWith("image/"));
  if (grande) {
    return s.map((x) => {
      const u = esc(urlArchivo(el, x.nombre));
      if (x.mime.startsWith("video/")) return `<video class="nx-medio" controls preload="metadata" src="${u}" aria-label="Vídeo ${esc(el.nombre)}"></video>`;
      if (x.mime.startsWith("image/")) return `<img class="nx-medio" src="${u}" alt="${esc(el.nombre)}">`;
      if (x.mime.startsWith("audio/")) return `<audio controls src="${u}" aria-label="${esc(x.nombre)}"></audio>`;
      return `<p><a href="${u}?descargar=1">${esc(x.nombre)}</a></p>`;
    }).join("") || `<div class="bib-sin-medio">Esta generación no conserva archivos.</div>`;
  }
  if (i) return `<img class="nx-medio nx-miniatura bib-medio" loading="lazy" src="${esc(urlArchivo(el, i.nombre))}" alt="${esc(el.nombre)}">`;
  if (v) return `<video class="nx-medio nx-miniatura bib-medio" muted preload="metadata" src="${esc(urlArchivo(el, v.nombre))}#t=0.1" aria-label="Vídeo ${esc(el.nombre)}"></video>`;
  return `<div class="bib-sin-medio" aria-hidden="true">Sin vista previa</div>`;
}

async function nombresUsuarios(c: Ctx) {
  const todos = await c.s.sesiones.listar();
  return { todos, nombre: (id: string | undefined | null) => (id ? todos.find((u) => u.id === id)?.nombre ?? id : "—") };
}

function tarjetaElemento(el: ElementoVista, fav: boolean, dueno: string): string {
  const etiquetas = el.etiquetas.map((e) => `<span class="bib-etiqueta">${esc(e)}</span>`).join("");
  return `<article class="nx-tarjeta bib-elemento">${medio(el, false)}
<h2 class="bib-nombre"><a href="${esc(rutaDe(el))}">${esc(el.nombre)}</a>${fav ? ` <span title="Favorito" aria-label="Favorito">★</span>` : ""}</h2>
<p class="nx-pequeno nx-texto-2">${el.esMio ? "Tuyo" : `De ${esc(dueno)}`} · ${esc(fecha(el.updatedAt))}</p>
<p>${etiquetaVisibilidad(el)}${el.origen ? " " + insignia("Copia", "info") : ""}</p>${etiquetas ? `<p class="bib-etiquetas">${etiquetas}</p>` : ""}</article>`;
}

const FILTROS: Record<string, string> = { mios: "Solo los míos", conmigo: "Compartidos conmigo", publicas: "Visibles para todos", todo: "Todo lo que puedo ver" };

function formularioContenido(c: Ctx, tipo: "personaje" | "proyecto", el: ElementoVista | null, candidatos: ElementoVista[]): string {
  const k = obj(el?.contenido);
  const id = el ? `e-${el.id.replace(/[^\w-]/g, "")}` : "nuevo";
  const nombre = `<label>Nombre <input name="nombre" required maxlength="120" value="${esc(el?.nombre ?? "")}"></label>`;
  const desc = `<label>Descripción <textarea name="descripcion" rows="3" maxlength="4000">${esc(String(k.descripcion ?? ""))}</textarea></label>`;
  if (tipo === "personaje") {
    const imgs = lista(k.imagenes);
    const actuales = imgs.map((i) => `<label class="bib-conservar"><input type="checkbox" name="conservar" value="${esc(i)}" checked> <img class="bib-mini" src="/elementos/${encodeURIComponent(el!.id)}/imagen/${encodeURIComponent(i)}" alt="Referencia actual"> Conservar</label>`).join("");
    const nuevos = [1, 2, 3].map((n) => `<div class="bib-subida"><label for="${id}-f${n}">Imagen de referencia nueva ${n}</label>
<input type="file" id="${id}-f${n}" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="${id}-i${n}"><input type="hidden" name="imagen" id="${id}-i${n}"><span id="${id}-f${n}-estado" class="nx-pequeno nx-texto-2" role="status"></span></div>`).join("");
    return `${nombre}${desc}<label>Rasgos (uno por línea o separados por comas) <textarea name="rasgos" rows="3" maxlength="2000">${esc(lista(k.rasgos).join("\n"))}</textarea></label>
${actuales ? `<fieldset class="bib-grupo"><legend>Imágenes actuales</legend>${actuales}</fieldset>` : ""}<fieldset class="bib-grupo"><legend>Imágenes de referencia (máximo ${MAX_IMAGENES})</legend>${nuevos}</fieldset>`;
  }
  const vinc = new Set(lista(k.vinculados));
  const ops = candidatos.map((x, n) => `<label class="bib-casilla"><input type="checkbox" name="vinculo" value="${esc(x.id)}"${vinc.has(x.id) ? " checked" : ""} id="${id}-v${n}"> ${esc(x.nombre)} <span class="nx-pequeno nx-texto-2">(${esc(CFG[x.tipo as TipoPagina]?.singular ?? x.tipo)}${x.esMio ? "" : ", compartido"})</span></label>`).join("");
  return `${nombre}${desc}<fieldset class="bib-grupo"><legend>Elementos vinculados</legend>${ops || `<p class="nx-pequeno nx-texto-2">Aún no tienes generaciones ni personajes para vincular.</p>`}</fieldset>`;
}

async function candidatosProyecto(c: Ctx): Promise<ElementoVista[]> {
  const a = act(c);
  const gen = await c.s.compartir.buscar(a, { filtro: "todos", tipo: "generacion" });
  const per = await c.s.compartir.buscar(a, { filtro: "todos", tipo: "personaje" });
  return [...per, ...gen].slice(0, 200);
}

async function pantallaLista(p: Peticion, c: Ctx, tipo: TipoPagina): Promise<Respuesta> {
  const cfg = CFG[tipo];
  const a = act(c);
  const q = String(p.query.get("q") ?? "").slice(0, 100);
  const etiqueta = String(p.query.get("etiqueta") ?? "").slice(0, 40);
  const f = String(p.query.get("filtro") ?? "mios");
  const filtro = Object.hasOwn(FILTROS, f) ? f : "mios";
  const base: Filtro = filtro === "mios" ? "mios" : filtro === "conmigo" ? "conmigo" : filtro === "publicas" ? "compartidos" : "todos";
  let elementos = await c.s.compartir.buscar(a, { filtro: base, tipo, ...(q ? { texto: q } : {}), ...(etiqueta ? { etiqueta } : {}) });
  if (filtro === "publicas") elementos = elementos.filter((e) => e.visibility === "todos");
  const favs = new Set((await c.s.compartir.favoritos(a)).map((e) => e.id));
  const { nombre, todos } = await nombresUsuarios(c);
  const ofertas = (await c.s.compartir.transferenciasPendientes(a)).filter((o) => o.tipo === tipo);
  const bannerOfertas = ofertas.map((o) => `<div class="nx-tarjeta bib-oferta" role="status"><p><strong>${esc(nombre(o.de))}</strong> quiere transferirte ${esc(cfg.singular)} «${esc(o.nombre)}».</p><div class="nx-acciones">
${botonAccion(c.v, `/elementos/${encodeURIComponent(o.id)}/aceptar`, "Aceptar", { clase: "nx-boton--primario nx-boton--pequeno" })}${botonAccion(c.v, `/elementos/${encodeURIComponent(o.id)}/rechazar`, "Rechazar", { clase: "nx-boton--pequeno", confirmar: "¿Rechazar la transferencia?" })}</div></div>`).join("");
  const opcionesFiltro = Object.entries(FILTROS).map(([k, t]) => `<option value="${k}"${k === filtro ? " selected" : ""}>${esc(t)}</option>`).join("");
  const barra = `<form method="get" action="${cfg.base}" class="nx-form bib-barra" role="search" aria-label="Buscar en ${esc(cfg.titulo)}"><div class="nx-fila">
<label>Buscar por nombre <input type="search" name="q" value="${esc(q)}" maxlength="100"></label>
<label>Etiqueta <input name="etiqueta" value="${esc(etiqueta)}" maxlength="40"></label>
<label>Mostrar <select name="filtro">${opcionesFiltro}</select></label>
<div><button class="nx-boton nx-boton--primario" type="submit">Buscar</button></div></div></form>`;
  const nuevo = tipo === "generacion" ? "" : `<details class="nx-tarjeta bib-nuevo"><summary>Crear ${esc(cfg.singular)}</summary>${formulario(c.v, `${cfg.base}/crear`, `${formularioContenido(c, tipo, null, tipo === "proyecto" ? await candidatosProyecto(c) : [])}<button class="nx-boton nx-boton--primario" type="submit">Crear ${esc(cfg.singular)}</button>`, `class="nx-form"`)}</details>`;
  const vacio = tipo === "generacion"
    ? `<p>Aquí aparece cada generación terminada. Revisa la <a href="/cola">cola de generación</a> o lanza un trabajo desde Imagen o Vídeo.</p>`
    : `<p>Todavía no hay ${esc(cfg.singular === "proyecto" ? "proyectos" : "personajes")} con este filtro. Crea el primero arriba.</p>`;
  const cuerpo = `${enlaceCss}${bannerOfertas}${nuevo}${barra}
<div class="nx-acciones bib-enlaces"><a class="nx-boton nx-boton--fantasma nx-boton--pequeno" href="/biblioteca/colecciones">Colecciones y favoritos</a></div>
${elementos.length ? `<p class="nx-pequeno nx-texto-2" role="status">${elementos.length} ${elementos.length === 1 ? "resultado" : "resultados"}${elementos.length > MAX_LISTA ? ` (se muestran ${MAX_LISTA})` : ""}.</p><div class="nx-rejilla">${elementos.slice(0, MAX_LISTA).map((e) => tarjetaElemento(e, favs.has(e.id), nombre(e.ownerId))).join("")}</div>` : `<div class="nx-vacio-grande">${vacio}</div>`}`;
  void todos;
  return pagina(c.v, { titulo: cfg.titulo, activa: cfg.activa, cuerpo });
}

async function pantallaDetalle(c: Ctx, tipo: TipoPagina, id: string): Promise<Respuesta> {
  const cfg = CFG[tipo];
  const a = act(c);
  const el = await c.s.compartir.obtener(a, id);
  if (el.tipo !== tipo) throw new ErrorHttp(404, "No encontrado.");
  const esAdmin = c.v.usuario!.rol === "admin";
  const gestiona = el.esMio || esAdmin;
  const { todos, nombre } = await nombresUsuarios(c);
  const favs = new Set((await c.s.compartir.favoritos(a)).map((e) => e.id));
  const k = obj(el.contenido);
  const eid = encodeURIComponent(el.id);
  const acc = (n: string) => `/elementos/${eid}/${n}`;

  // Contenido propio de cada tipo.
  let detalle = "";
  if (tipo === "generacion") {
    const salidas = salidasDe(el);
    const prompt = typeof obj(k.parametros).prompt === "string" ? String(obj(k.parametros).prompt) : "";
    const params = JSON.stringify(k.parametros ?? null, null, 2) ?? "";
    detalle = `<div class="bib-medios">${medio(el, true)}</div>
<div class="nx-acciones">${salidas.map((s) => `<a class="nx-boton nx-boton--pequeno" href="${esc(urlArchivo(el, s.nombre))}?descargar=1">Descargar ${esc(s.nombre)}</a>`).join("")}</div>
<dl class="bib-datos"><dt>Tipo de trabajo</dt><dd>${esc(String(k.tipo ?? "—"))}</dd>${prompt ? `<dt>Texto de entrada</dt><dd>${esc(prompt.slice(0, 2000))}</dd>` : ""}</dl>
<details><summary>Parámetros</summary><pre class="bib-pre">${esc(params.slice(0, 4000))}</pre></details>`;
  } else if (tipo === "personaje") {
    const imgs = lista(k.imagenes);
    detalle = `${k.descripcion ? `<p>${esc(String(k.descripcion))}</p>` : `<p class="nx-texto-2">Sin descripción.</p>`}
${lista(k.rasgos).length ? `<p class="bib-etiquetas">${lista(k.rasgos).map((r) => `<span class="bib-etiqueta">${esc(r)}</span>`).join("")}</p>` : ""}
<div class="bib-galeria">${imgs.map((i) => `<img class="nx-medio bib-ref" loading="lazy" src="/elementos/${eid}/imagen/${encodeURIComponent(i)}" alt="Imagen de referencia de ${esc(el.nombre)}">`).join("") || `<p class="nx-texto-2">Sin imágenes de referencia.</p>`}</div>`;
  } else {
    const vinculados: string[] = [];
    for (const vid of lista(k.vinculados)) {
      try {
        const x = await c.s.compartir.obtener(a, vid);
        vinculados.push(`<li><a href="${esc(rutaDe(x))}">${esc(x.nombre)}</a> <span class="nx-pequeno nx-texto-2">(${esc(CFG[x.tipo as TipoPagina]?.singular ?? x.tipo)})</span></li>`);
      } catch { vinculados.push(`<li class="nx-texto-2">Elemento no disponible (ya no existe o no tienes acceso).</li>`); }
    }
    detalle = `${k.descripcion ? `<p>${esc(String(k.descripcion))}</p>` : `<p class="nx-texto-2">Sin descripción.</p>`}<h3>Elementos vinculados</h3>${vinculados.length ? `<ul>${vinculados.join("")}</ul>` : `<p class="nx-texto-2">Ningún elemento vinculado.</p>`}`;
  }

  const cabecera = `<div class="bib-cabecera"><p>${etiquetaVisibilidad(el)} ${el.origen ? insignia("Copia de otro elemento", "info") : ""} <span class="nx-pequeno nx-texto-2">Propietario: ${esc(nombre(el.ownerId))} · actualizado ${esc(fecha(el.updatedAt))}</span></p>
${el.etiquetas.length ? `<p class="bib-etiquetas">${el.etiquetas.map((e) => `<a class="bib-etiqueta" href="${cfg.base}?etiqueta=${encodeURIComponent(e)}&amp;filtro=todo">${esc(e)}</a>`).join("")}</p>` : ""}</div>`;

  // Acciones para cualquiera que vea el elemento.
  const colecciones = (await c.s.compartir.listarColecciones(a)).filter((x) => !x.favoritos);
  const esFav = favs.has(el.id);
  const comunes = tarjeta("Acciones", `<div class="nx-acciones">
${botonAccion(c.v, acc("favorito"), esFav ? "Quitar de favoritos" : "Marcar favorito", { campos: { valor: esFav ? "0" : "1" }, clase: "nx-boton--pequeno" })}
${el.esMio ? "" : botonAccion(c.v, acc("copiar"), "Copiar a mi biblioteca", { clase: "nx-boton--pequeno nx-boton--primario" })}</div>
${formulario(c.v, acc("coleccion"), `<div class="nx-fila"><label>Añadir a una colección <select name="coleccionId"><option value="">— elegir —</option>${colecciones.map((x) => `<option value="${esc(x.id)}">${esc(x.nombre)}</option>`).join("")}</select></label>
<label>…o crear una nueva <input name="nuevaColeccion" maxlength="80"></label><div><button class="nx-boton nx-boton--pequeno" type="submit">Añadir</button></div></div>`, `class="nx-form"`)}`);

  let gestion = "";
  if (gestiona) {
    const otros = todos.filter((u) => u.activo && u.id !== el.ownerId);
    const compartidoCon = el.sharedWith ?? [];
    const casillas = otros.map((u, n) => `<label class="bib-casilla"><input type="checkbox" name="usuario" value="${esc(u.id)}"${compartidoCon.includes(u.id) ? " disabled" : ""} id="c-${n}"> ${esc(u.nombre)}${compartidoCon.includes(u.id) ? " (ya tiene acceso)" : ""}</label>`).join("");
    const quitar = compartidoCon.map((uid, n) => `<label class="bib-casilla"><input type="checkbox" name="usuario" value="${esc(uid)}" id="q-${n}"> ${esc(nombre(uid))}</label>`).join("");
    const editar = tipo === "generacion" ? "" : tarjeta("Editar", formulario(c.v, acc("editar"), `${formularioContenido(c, tipo, el, tipo === "proyecto" ? await candidatosProyecto(c) : [])}<button class="nx-boton nx-boton--primario" type="submit">Guardar cambios</button>`, `class="nx-form"`));
    const transf = el.transferencia
      ? `<p class="nx-pendiente" role="status">Transferencia pendiente a <strong>${esc(nombre(el.transferencia.a))}</strong> (desde ${esc(fecha(el.transferencia.en))}).</p>${botonAccion(c.v, acc("cancelar-transferencia"), "Cancelar la transferencia", { clase: "nx-boton--pequeno" })}`
      : formulario(c.v, acc("transferir"), `<div class="nx-fila"><label>Transferir la propiedad a <select name="a" required><option value="">— elegir persona —</option>${otros.map((u) => `<option value="${esc(u.id)}">${esc(u.nombre)}</option>`).join("")}</select></label>
<div><button class="nx-boton nx-boton--pequeno" type="submit">Proponer transferencia</button></div></div><p class="nx-pequeno nx-texto-2">La otra persona debe aceptarla; al aceptar pasa a ser suyo, en privado.</p>`, `class="nx-form"`);
    let aud = "";
    try {
      const filas = await c.s.compartir.auditoria(a, el.id);
      aud = filas.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="bib-oculto">Historial de cambios de ${esc(el.nombre)}</caption><thead><tr><th scope="col">Fecha</th><th scope="col">Acción</th><th scope="col">Quién</th><th scope="col">Afecta a</th></tr></thead><tbody>${filas.map((x) => `<tr><td>${esc(fecha(x.en))}</td><td>${esc(AUDITORIA_TEXTO[x.accion] ?? x.accion)}${x.detalle ? ` <span class="nx-pequeno nx-texto-2">(${esc(x.detalle)})</span>` : ""}</td><td>${esc(nombre(x.actorId))}</td><td>${esc(x.sobreUsuarios.map((u) => nombre(u)).join(", ") || "—")}</td></tr>`).join("")}</tbody></table></div>` : `<p class="nx-texto-2">Sin movimientos todavía.</p>`;
    } catch { aud = `<p class="nx-texto-2">Historial no disponible.</p>`; }
    gestion = `${tarjeta("Nombre y etiquetas", `${formulario(c.v, acc("renombrar"), `<div class="nx-fila"><label>Nombre <input name="nombre" required maxlength="120" value="${esc(el.nombre)}"></label><div><button class="nx-boton nx-boton--pequeno" type="submit">Renombrar</button></div></div>`, `class="nx-form"`)}
${formulario(c.v, acc("etiquetas"), `<div class="nx-fila"><label>Etiquetas (separadas por comas) <input name="etiquetas" maxlength="400" value="${esc(el.etiquetas.join(", "))}"></label><div><button class="nx-boton nx-boton--pequeno" type="submit">Guardar etiquetas</button></div></div>`, `class="nx-form"`)}`)}
${editar}
${tarjeta("Compartir", `<p class="nx-pequeno nx-texto-2">Ahora: ${etiquetaVisibilidad(el)}</p>
${otros.length ? formulario(c.v, acc("compartir"), `<fieldset class="bib-grupo"><legend>Compartir con estas personas</legend>${casillas}</fieldset><button class="nx-boton nx-boton--pequeno nx-boton--primario" type="submit">Compartir con las seleccionadas</button>`, `class="nx-form"`) : `<p class="nx-texto-2">No hay más personas activas con quien compartir.</p>`}
<div class="nx-acciones">${botonAccion(c.v, acc("compartir"), "Compartir con todos", { campos: { todos: "1" }, clase: "nx-boton--pequeno", confirmar: "¿Hacerlo visible para todas las personas de este laboratorio?" })}</div>
${el.visibility !== "privado" ? `${quitar ? formulario(c.v, acc("dejar-de-compartir"), `<fieldset class="bib-grupo"><legend>Quitar el acceso a</legend>${quitar}</fieldset><button class="nx-boton nx-boton--pequeno" type="submit">Quitar a las seleccionadas</button>`, `class="nx-form"`) : ""}
<div class="nx-acciones">${botonAccion(c.v, acc("dejar-de-compartir"), "Dejar de compartir con todos", { campos: { todo: "1" }, clase: "nx-boton--pequeno" })}</div>` : ""}`)}
${tarjeta("Transferir propiedad", transf)}
${tarjeta("Historial", aud)}
${tarjeta("Borrar", `<p class="nx-pequeno nx-texto-2">${tipo === "generacion" ? "Se borra de tu biblioteca. Los archivos siguen en la cola mientras no elimines el trabajo." : "Esta acción no se puede deshacer."}</p>${botonAccion(c.v, acc("borrar"), `Borrar ${cfg.singular}`, { clase: "nx-boton--peligro", confirmar: `¿Borrar «${el.nombre}»? No se puede deshacer.` })}`)}`;
  }
  const cuerpo = `${enlaceCss}<p><a href="${cfg.base}">← ${esc(cfg.titulo)}</a></p>${cabecera}<div class="nx-rejilla--2 bib-detalle"><div class="bib-principal">${tarjeta(el.nombre, detalle)}</div><div class="bib-lateral">${comunes}${gestion}</div></div>`;
  return pagina(c.v, { titulo: el.nombre, activa: cfg.activa, cuerpo });
}

/** Valida imágenes de referencia: las ya guardadas se conservan; las nuevas deben ser subidas propias de tipo imagen. */
async function imagenesDe(c: Ctx, f: URLSearchParams, previas: string[]): Promise<string[]> {
  const conservar = f.has("_editar") ? f.getAll("conservar").filter((i) => previas.includes(i)) : [];
  const nuevas = [...new Set(f.getAll("imagen").map((x) => x.trim()).filter(Boolean))];
  for (const id of nuevas) {
    const s = await c.s.subidas.obtener(actores(c.v.usuario!).trabajos, id).catch(() => null);
    if (!s || s.tipo !== "imagen") throw new ErrorHttp(400, "Una de las imágenes de referencia no es válida. Vuelve a subirla.");
  }
  const todas = [...new Set([...conservar, ...nuevas])];
  if (todas.length > MAX_IMAGENES) throw new ErrorHttp(400, `Como máximo ${MAX_IMAGENES} imágenes de referencia.`);
  return todas;
}

async function vinculadosDe(c: Ctx, f: URLSearchParams, previos: string[], candidatos: ElementoVista[]): Promise<string[]> {
  const a = act(c);
  const marcados = [...new Set(f.getAll("vinculo"))];
  for (const id of marcados) {
    const x = await c.s.compartir.obtener(a, id).catch(() => null);
    if (!x || (x.tipo !== "generacion" && x.tipo !== "personaje")) throw new ErrorHttp(400, "Uno de los elementos vinculados no existe o no tienes acceso.");
  }
  const visibles = new Set(candidatos.map((x) => x.id));
  const ocultos = previos.filter((i) => !visibles.has(i)); // lo que esta persona no ve no se pierde al editar
  return [...new Set([...marcados, ...ocultos])].slice(0, 200);
}

export function registrar(r: Rutas) {
  // --- Pantallas de lista --------------------------------------------------------------------------------------
  for (const tipo of ["generacion", "personaje", "proyecto"] as const) r.get(CFG[tipo].base, (p, c) => pantallaLista(p, c, tipo));

  // --- Colecciones (antes de /biblioteca/:id) ------------------------------------------------------------------------
  r.get("/biblioteca/colecciones", async (_p, c) => {
    const cols = await c.s.compartir.listarColecciones(act(c));
    const items = cols.map((x) => `<article class="nx-tarjeta"><h2><a href="/biblioteca/colecciones/${encodeURIComponent(x.id)}">${x.favoritos ? "★ " : ""}${esc(x.nombre)}</a></h2><p class="nx-pequeno nx-texto-2">${x.elementos.length} ${x.elementos.length === 1 ? "elemento" : "elementos"}</p></article>`).join("");
    const cuerpo = `${enlaceCss}<p><a href="/biblioteca">← Mis generaciones</a></p>
${tarjeta("Nueva colección", formulario(c.v, "/colecciones/crear", `<div class="nx-fila"><label>Nombre <input name="nombre" required maxlength="80"></label><div><button class="nx-boton nx-boton--primario" type="submit">Crear colección</button></div></div>`, `class="nx-form"`))}
${items ? `<div class="nx-rejilla">${items}</div>` : `<div class="nx-vacio-grande"><p>Aún no tienes colecciones. Marca un favorito o crea una arriba.</p></div>`}`;
    return pagina(c.v, { titulo: "Colecciones", activa: "generaciones", cuerpo });
  });
  r.get("/biblioteca/colecciones/:id", async (p, c) => {
    const col: ColeccionVista = await c.s.compartir.verColeccion(act(c), p.params.id);
    const { nombre } = await nombresUsuarios(c);
    const cuerpo = `${enlaceCss}<p><a href="/biblioteca/colecciones">← Colecciones</a></p>
${col.elementos.length ? `<div class="nx-rejilla">${col.elementos.map((e) => `<div>${tarjetaElemento(e, false, nombre(e.ownerId))}${botonAccion(c.v, `/colecciones/${encodeURIComponent(col.id)}/quitar`, "Quitar de la colección", { campos: { elementoId: e.id }, clase: "nx-boton--pequeno" })}</div>`).join("")}</div>` : `<div class="nx-vacio-grande"><p>Esta colección está vacía. Añade elementos desde su ficha.</p></div>`}
${col.favoritos ? "" : `<div class="nx-acciones">${botonAccion(c.v, `/colecciones/${encodeURIComponent(col.id)}/borrar`, "Borrar la colección", { clase: "nx-boton--peligro", confirmar: "¿Borrar esta colección? Los elementos no se borran." })}</div>`}`;
    return pagina(c.v, { titulo: `${col.favoritos ? "★ " : ""}${col.nombre}`, activa: "generaciones", cuerpo });
  });
  r.post("/colecciones/crear", async (p, c) => {
    const col = await c.s.compartir.crearColeccion(act(c), texto(await p.formulario(), "nombre", 80));
    return volver(`/biblioteca/colecciones/${encodeURIComponent(col.id)}`, "ok", "Colección creada.");
  });
  r.post("/colecciones/:id/quitar", async (p, c) => {
    await c.s.compartir.quitarDeColeccion(act(c), p.params.id, texto(await p.formulario(), "elementoId", 128));
    return volver(`/biblioteca/colecciones/${encodeURIComponent(p.params.id)}`, "ok", "Quitado de la colección.");
  });
  r.post("/colecciones/:id/borrar", async (p, c) => {
    await c.s.compartir.borrarColeccion(act(c), p.params.id);
    return volver("/biblioteca/colecciones", "ok", "Colección borrada.");
  });

  // --- Fichas --------------------------------------------------------------------------------------------------
  for (const tipo of ["generacion", "personaje", "proyecto"] as const) r.get(`${CFG[tipo].base}/:id`, (p, c) => pantallaDetalle(c, tipo, p.params.id));

  // Archivo de una generación (el permiso lo da el ELEMENTO: dueño, compartido o visible para todos).
  r.get("/biblioteca/:id/archivo/:nombre", async (p, c) => {
    const el = await c.s.compartir.obtener(act(c), p.params.id);
    const k = obj(el.contenido);
    const trabajoId = typeof k.trabajoId === "string" ? k.trabajoId : "";
    if (el.tipo !== "generacion" || !trabajoId || !salidasDe(el).some((s) => s.nombre === p.params.nombre)) throw new ErrorHttp(404, "No encontrado.");
    const t = await c.s.almacenes.trabajos.get(trabajoId);
    if (!t) throw new ErrorHttp(404, "El archivo ya no está disponible.");
    const { ruta, mime } = await c.s.trabajos.rutaSalida({ id: t.ownerId, rol: "guest" }, trabajoId, p.params.nombre);
    return servirArchivo(p, ruta, mime, p.params.nombre);
  });
  // Imagen de referencia de un personaje (solo ids guardados en el contenido de un elemento visible).
  r.get("/elementos/:id/imagen/:subidaId", async (p, c) => {
    const el = await c.s.compartir.obtener(act(c), p.params.id);
    if (el.tipo !== "personaje" || !lista(obj(el.contenido).imagenes).includes(p.params.subidaId)) throw new ErrorHttp(404, "No encontrado.");
    const s = await c.s.almacenes.subidas.get(p.params.subidaId);
    if (!s) throw new ErrorHttp(404, "La imagen ya no está disponible.");
    return servirArchivo(p, await c.s.subidas.rutaDeDueno(s.ownerId, s.id), s.mime, `${s.id}.${s.ext}`);
  });

  // --- Acciones ------------------------------------------------------------------------------------------------
  r.post("/personajes/crear", async (p, c) => {
    const f = await p.formulario();
    const imagenes = await imagenesDe(c, f, []);
    const el = await c.s.compartir.crear(act(c), { tipo: "personaje", nombre: texto(f, "nombre", 120), contenido: { descripcion: texto(f, "descripcion", 4000), rasgos: partir(texto(f, "rasgos", 2000), 30, 80), imagenes } });
    return volver(rutaDe(el), "ok", "Personaje creado.");
  });
  r.post("/proyectos/crear", async (p, c) => {
    const f = await p.formulario();
    const vinculados = await vinculadosDe(c, f, [], await candidatosProyecto(c));
    const el = await c.s.compartir.crear(act(c), { tipo: "proyecto", nombre: texto(f, "nombre", 120), contenido: { descripcion: texto(f, "descripcion", 4000), vinculados } });
    return volver(rutaDe(el), "ok", "Proyecto creado.");
  });

  r.post("/elementos/:id/editar", async (p, c) => {
    const f = await p.formulario();
    const el = await c.s.compartir.obtener(act(c), p.params.id);
    const k = obj(el.contenido);
    let contenido: Record<string, unknown>;
    if (el.tipo === "personaje") {
      f.set("_editar", "1");
      contenido = { ...k, descripcion: texto(f, "descripcion", 4000), rasgos: partir(texto(f, "rasgos", 2000), 30, 80), imagenes: await imagenesDe(c, f, lista(k.imagenes)) };
    } else if (el.tipo === "proyecto") {
      contenido = { ...k, descripcion: texto(f, "descripcion", 4000), vinculados: await vinculadosDe(c, f, lista(k.vinculados), await candidatosProyecto(c)) };
    } else throw new ErrorHttp(400, "Las generaciones solo se pueden renombrar o etiquetar.");
    const nuevo = await c.s.compartir.actualizar(act(c), el.id, { nombre: texto(f, "nombre", 120), contenido });
    return volver(rutaDe(nuevo), "ok", "Cambios guardados.");
  });
  r.post("/elementos/:id/renombrar", async (p, c) => {
    const el = await c.s.compartir.actualizar(act(c), p.params.id, { nombre: texto(await p.formulario(), "nombre", 120) });
    return volver(rutaDe(el), "ok", "Nombre cambiado.");
  });
  r.post("/elementos/:id/etiquetas", async (p, c) => {
    const el = await c.s.compartir.actualizar(act(c), p.params.id, { etiquetas: partir(texto(await p.formulario(), "etiquetas", 400), 20, 40) });
    return volver(rutaDe(el), "ok", "Etiquetas guardadas.");
  });
  r.post("/elementos/:id/compartir", async (p, c) => {
    const f = await p.formulario();
    if (f.get("todos") === "1") {
      const el = await c.s.compartir.compartir(act(c), p.params.id, "todos");
      return volver(rutaDe(el), "ok", "Ahora es visible para todos.");
    }
    const usuarios = f.getAll("usuario");
    if (!usuarios.length) throw new ErrorHttp(400, "Elige al menos una persona.");
    const el = await c.s.compartir.compartir(act(c), p.params.id, usuarios);
    return volver(rutaDe(el), "ok", "Compartido.");
  });
  r.post("/elementos/:id/dejar-de-compartir", async (p, c) => {
    const f = await p.formulario();
    const usuarios = f.getAll("usuario");
    if (f.get("todo") !== "1" && !usuarios.length) throw new ErrorHttp(400, "Elige al menos una persona.");
    const el = await c.s.compartir.dejarDeCompartir(act(c), p.params.id, f.get("todo") === "1" ? undefined : usuarios);
    return volver(rutaDe(el), "ok", "Se actualizó quién tiene acceso.");
  });
  r.post("/elementos/:id/transferir", async (p, c) => {
    const el = await c.s.compartir.proponerTransferencia(act(c), p.params.id, texto(await p.formulario(), "a", 64));
    return volver(rutaDe(el), "ok", "Transferencia propuesta; la otra persona debe aceptarla.");
  });
  r.post("/elementos/:id/cancelar-transferencia", async (p, c) => {
    const el = await c.s.compartir.cancelarTransferencia(act(c), p.params.id);
    return volver(rutaDe(el), "ok", "Transferencia cancelada.");
  });
  r.post("/elementos/:id/aceptar", async (p, c) => {
    const el = await c.s.compartir.aceptarTransferencia(act(c), p.params.id);
    return volver(rutaDe(el), "ok", "Ahora este elemento es tuyo.");
  });
  r.post("/elementos/:id/rechazar", async (p, c) => {
    await c.s.compartir.rechazarTransferencia(act(c), p.params.id);
    return volver("/biblioteca", "ok", "Transferencia rechazada.");
  });
  r.post("/elementos/:id/copiar", async (p, c) => {
    const el = await c.s.compartir.copiar(act(c), p.params.id);
    return volver(rutaDe(el), "ok", "Copiado a tu biblioteca.");
  });
  r.post("/elementos/:id/favorito", async (p, c) => {
    const f = await p.formulario();
    await c.s.compartir.marcarFavorito(act(c), p.params.id, f.get("valor") === "1");
    const el = await c.s.compartir.obtener(act(c), p.params.id);
    return volver(rutaDe(el), "ok", f.get("valor") === "1" ? "Marcado como favorito." : "Quitado de favoritos.");
  });
  r.post("/elementos/:id/coleccion", async (p, c) => {
    const f = await p.formulario();
    const nueva = texto(f, "nuevaColeccion", 80);
    const colId = nueva ? (await c.s.compartir.crearColeccion(act(c), nueva)).id : texto(f, "coleccionId", 128);
    if (!colId) throw new ErrorHttp(400, "Elige una colección o escribe el nombre de una nueva.");
    await c.s.compartir.agregarAColeccion(act(c), colId, p.params.id);
    const el = await c.s.compartir.obtener(act(c), p.params.id);
    return volver(rutaDe(el), "ok", "Añadido a la colección.");
  });
  r.post("/elementos/:id/borrar", async (p, c) => {
    const el = await c.s.compartir.obtener(act(c), p.params.id);
    await c.s.compartir.borrar(act(c), p.params.id);
    return volver(baseDe(el.tipo), "ok", "Elemento borrado.");
  });
}
