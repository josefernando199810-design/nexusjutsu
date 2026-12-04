// Aplicación de laboratorio — «Carpetas vigiladas» (automatizaciones locales): lo que cae en una carpeta de tu equipo se procesa solo.
// Cada regla (carpeta + tipos de archivo + flujo o tipo de trabajo + límites) es de su DUEÑO: lo ajeno es «no encontrado», también para la
// administración. El vigilante (lib/lab/automatizacion/vigilante.ts) espera a que cada archivo esté estable, evita duplicados, encola el
// trabajo y, si la regla lo pide, mueve el archivo a «procesados»/«errores». Nunca borra ni ejecuta archivos; eliminar una regla tampoco.
// Invitados: solo carpetas dentro de las raíces que la administración permita o de su área de datos (la administración las define aquí).
// Menú: pendiente de añadir por el coordinador → { id: "carpetas-vigiladas", etiqueta: "Carpetas vigiladas", ruta: "/carpetas-vigiladas" } (sección Sistema).
import { esc, ErrorHttp } from "../nucleo/http.ts";
import { botonAccion, campoCsrf, fecha, insignia, pagina, tarjeta } from "../nucleo/plantilla.ts";
import type { Ctx, Rutas } from "../servidor.ts";
import { volver } from "../servidor.ts";
import { EXTENSIONES_VIGILABLES, MAX_BYTES_POR_DEFECTO, MAX_POR_MINUTO_POR_DEFECTO, type EstadoRegla, type EventoCarpeta, type ReglaCarpeta } from "../../automatizacion/reglas.ts";

const BASE = "/carpetas-vigiladas";
const ESTADO: Record<EstadoRegla, [string, "ok" | "aviso" | "error" | "info"]> = { vigilando: ["Vigilando", "ok"], desconectada: ["Desconectada", "aviso"], pausada: ["Pausada", "info"], error: ["Error", "error"] };
const TIPO_EVENTO: Record<string, string> = { encolado: "Encolado", completado: "Terminado", fallido: "Fallido", omitido: "Omitido", duplicado: "Duplicado", estado: "Estado", error: "Error", movido: "Movido" };
const usuario = (c: Ctx) => c.v.usuario!;
const avisoPagina = `<div class="nx-flash nx-flash--aviso" role="note">Vigila una carpeta de tu equipo y lanza un flujo o trabajo por cada archivo nuevo, cuando ya se ha terminado de copiar. Nunca borra ni ejecuta archivos; eliminar una regla tampoco toca la carpeta. Para mover los archivos terminados activa «procesados»/«errores». Windows: la vigilancia de discos de red o extraíbles se apoya en comprobaciones periódicas y no se ha verificado en equipo real.</div>`;

function estadoDe(c: Ctx, r: ReglaCarpeta): { texto: string; tono: "ok" | "aviso" | "error" | "info"; motivo: string | null } {
  if (!r.activa) return { texto: ESTADO.pausada[0], tono: "info", motivo: null };
  const e = c.s.carpetas.vigilante.estadoDe(r.id);
  if (!e) return { texto: "Comprobando…", tono: "info", motivo: null };
  return { texto: ESTADO[e.estado][0], tono: ESTADO[e.estado][1], motivo: e.motivo };
}
const destinoTexto = (r: ReglaCarpeta) => (r.flujoId ? `Flujo ${r.flujoId}` : `Trabajo «${r.tipoTrabajo}»`);

function filaEvento(e: EventoCarpeta): string {
  return `<tr><td class="nx-pequeno">${esc(fecha(e.en))}</td><td>${insignia(TIPO_EVENTO[e.tipo] ?? e.tipo, e.tipo === "error" || e.tipo === "fallido" ? "error" : e.tipo === "completado" || e.tipo === "encolado" ? "ok" : "info")}</td><td>${esc(e.archivo || "—")}</td><td class="nx-pequeno">${esc(e.mensaje)}</td></tr>`;
}
const tablaEventos = (ev: EventoCarpeta[]) => ev.length
  ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno">Últimos eventos</caption><thead><tr><th scope="col">Cuándo</th><th scope="col">Qué</th><th scope="col">Archivo</th><th scope="col">Detalle</th></tr></thead><tbody>${ev.map(filaEvento).join("")}</tbody></table></div>`
  : `<p class="nx-pequeno">Todavía no ha pasado nada con esta regla.</p>`;

async function formRegla(c: Ctx, r: ReglaCarpeta | null, accion: string, boton: string): Promise<string> {
  const flujos = await c.s.carpetas.flujosDe(usuario(c));
  const destinoFlujo = !r || r.flujoId !== null;
  const ext = new Set(r?.extensiones ?? [".png", ".jpg", ".mp4"]);
  const area = await c.s.carpetas.asegurarArea(usuario(c));
  const tipos = c.s.carpetas.tiposConEntrada();
  const tiposOpciones = (r?.tipoTrabajo && !tipos.includes(r.tipoTrabajo) ? [...tipos, r.tipoTrabajo] : tipos).map((t) => `<option value="${esc(t)}"${r?.tipoTrabajo === t ? " selected" : ""}>${esc(t)}</option>`).join("") || `<option value="">(no hay tipos de trabajo que usen archivos)</option>`;
  return `<form method="post" action="${esc(accion)}" class="nx-form" data-carpetas>${campoCsrf(c.v)}
<label for="cv-nombre">Nombre de la regla<input id="cv-nombre" name="nombre" maxlength="80" required value="${esc(r?.nombre ?? "")}"></label>
<label for="cv-carpeta">Carpeta a vigilar<input id="cv-carpeta" name="carpeta" maxlength="300" required value="${esc(r?.carpeta ?? "")}" placeholder="D:\\Entrada o /home/usuario/entrada"><span class="nx-ayuda">Ruta completa de una carpeta que ya exista. Tu área de datos: <code>${esc(area)}</code>.</span></label>
<fieldset><legend>Tipos de archivo</legend><div class="cv-extensiones">${EXTENSIONES_VIGILABLES.map((e) => `<label class="cv-ext"><input type="checkbox" name="extension" value="${esc(e)}"${ext.has(e) ? " checked" : ""}> ${esc(e)}</label>`).join("")}</div></fieldset>
<fieldset><legend>Qué se ejecuta con cada archivo</legend>
<label class="cv-ext"><input type="radio" name="destino" value="flujo"${destinoFlujo ? " checked" : ""}> Un flujo de Automatización</label>
<label for="cv-flujo" data-destino="flujo">Flujo<select id="cv-flujo" name="flujoId">${flujos.length ? flujos.map((f) => `<option value="${esc(f.id)}"${r?.flujoId === f.id ? " selected" : ""}>${esc(f.nombre)}</option>`).join("") : `<option value="">(no tienes flujos guardados)</option>`}</select></label>
<label class="cv-ext"><input type="radio" name="destino" value="trabajo"${destinoFlujo ? "" : " checked"}> Un tipo de trabajo</label>
<label for="cv-tipo" data-destino="trabajo">Tipo de trabajo<select id="cv-tipo" name="tipoTrabajo">${tiposOpciones}</select><span class="nx-ayuda">Solo aparecen los que usan el archivo detectado como entrada real (p. ej. «editar-video» recibe el vídeo; «motion-flujo» recibe cualquiera y necesita el parámetro <code>flujoId</code>). Los que no leen archivos no se ofrecen.</span></label>
<label for="cv-param" data-destino="trabajo">Parámetros (JSON, opcional)<textarea id="cv-param" name="parametros" rows="3" maxlength="4000">${esc(r && r.tipoTrabajo && Object.keys(r.parametros).length ? JSON.stringify(r.parametros) : "")}</textarea><span class="nx-ayuda">El archivo se añade solo como «entrada».</span></label></fieldset>
<label for="cv-mb">Tamaño máximo por archivo (MB)<input id="cv-mb" name="maxMb" type="number" min="1" max="2048" value="${Math.round((r?.maxBytes ?? MAX_BYTES_POR_DEFECTO) / 1048576)}"></label>
<label for="cv-min">Máximo de trabajos por minuto<input id="cv-min" name="maxPorMinuto" type="number" min="1" max="60" value="${r?.maxPorMinuto ?? MAX_POR_MINUTO_POR_DEFECTO}"></label>
<label class="cv-ext"><input type="checkbox" name="moverProcesados" value="1"${r?.moverProcesados ? " checked" : ""}> Al terminar bien, mover el archivo a la subcarpeta «procesados»</label>
<label class="cv-ext"><input type="checkbox" name="moverErrores" value="1"${r?.moverErrores ? " checked" : ""}> Si falla, mover el archivo a la subcarpeta «errores»</label>
<label class="cv-ext"><input type="checkbox" name="activa" value="1"${!r || r.activa ? " checked" : ""}> Regla activa (vigilando)</label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">${esc(boton)}</button></div></form>`;
}

async function panelRaices(c: Ctx): Promise<string> {
  const raices = await c.s.carpetas.raicesInvitados();
  const lista = raices.length ? `<ul class="nx-lista">${raices.map((r) => `<li><code>${esc(r)}</code></li>`).join("")}</ul>` : `<p class="nx-pequeno">Ninguna: los invitados solo pueden vigilar su área de datos.</p>`;
  if (usuario(c).rol !== "admin") return tarjeta("Carpetas que puedes vigilar", `<p class="nx-pequeno">Tu área de datos y las carpetas que la administración permita:</p>${lista}`);
  return tarjeta("Carpetas que pueden vigilar los invitados", `${lista}<form method="post" action="${BASE}/raices" class="nx-form">${campoCsrf(c.v)}<label for="cv-raices">Una carpeta por línea<textarea id="cv-raices" name="rutas" rows="3" maxlength="8000">${esc(raices.join("\n"))}</textarea><span class="nx-ayuda">Un invitado solo puede vigilar estas carpetas (y sus subcarpetas) o su propia área. La administración puede vigilar cualquier carpeta válida.</span></label><div class="nx-acciones"><button type="submit" class="nx-boton">Guardar carpetas permitidas</button></div></form>`);
}

async function vistaIndice(c: Ctx, estado = 200) {
  const reglas = await c.s.carpetas.listar(usuario(c));
  const filas = await Promise.all(reglas.map(async (r) => {
    const e = estadoDe(c, r);
    const ult = (await c.s.carpetas.eventosDe(usuario(c), r.id, 1))[0];
    return `<tr><th scope="row"><a href="${BASE}/${esc(r.id)}">${esc(r.nombre)}</a></th><td><code>${esc(r.carpeta)}</code></td><td>${insignia(e.texto, e.tono)}${e.motivo ? `<div class="nx-pequeno">${esc(e.motivo)}</div>` : ""}</td><td class="nx-pequeno">${esc(destinoTexto(r))}</td><td class="nx-pequeno">${ult ? `${esc(fecha(ult.en))} · ${esc(ult.mensaje)}` : "—"}</td></tr>`;
  }));
  const tabla = reglas.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th scope="col">Regla</th><th scope="col">Carpeta</th><th scope="col">Estado</th><th scope="col">Ejecuta</th><th scope="col">Último evento</th></tr></thead><tbody>${filas.join("")}</tbody></table></div>` : `<p class="nx-pequeno">Aún no tienes reglas.</p>`;
  const cuerpo = `<link rel="stylesheet" href="/estatico/carpetas.css"><script src="/estatico/carpetas.js" defer></script>${avisoPagina}${tarjeta("Mis reglas", tabla)}${tarjeta("Nueva regla", await formRegla(c, null, `${BASE}/nueva`, "Crear regla"))}${await panelRaices(c)}`;
  return pagina(c.v, { titulo: "Carpetas vigiladas", activa: "carpetas-vigiladas", cuerpo, estado });
}

async function vistaRegla(c: Ctx, r: ReglaCarpeta) {
  const e = estadoDe(c, r);
  const acciones = `${r.activa ? botonAccion(c.v, `${BASE}/${r.id}/pausar`, "Pausar") : botonAccion(c.v, `${BASE}/${r.id}/reanudar`, "Reanudar", { clase: "nx-boton--primario" })} ${botonAccion(c.v, `${BASE}/${r.id}/eliminar`, "Eliminar regla", { confirmar: "¿Eliminar la regla? Los archivos de la carpeta no se tocan." })}`;
  const cuerpo = `<link rel="stylesheet" href="/estatico/carpetas.css"><script src="/estatico/carpetas.js" defer></script><p><a href="${BASE}">← Carpetas vigiladas</a></p>
${tarjeta(r.nombre, `<p>${insignia(e.texto, e.tono)} <code>${esc(r.carpeta)}</code></p>${e.motivo ? `<p class="nx-pequeno">${esc(e.motivo)}</p>` : ""}<p class="nx-pequeno">Ejecuta: ${esc(destinoTexto(r))} · tipos: ${esc(r.extensiones.join(" "))} · máx. ${Math.round(r.maxBytes / 1048576)} MB y ${r.maxPorMinuto}/min</p><div class="nx-acciones">${acciones}</div>`)}
${tarjeta("Últimos eventos", tablaEventos(await c.s.carpetas.eventosDe(usuario(c), r.id, 30)))}
${tarjeta("Editar regla", await formRegla(c, r, `${BASE}/${r.id}/editar`, "Guardar cambios"))}`;
  return pagina(c.v, { titulo: `Carpeta vigilada: ${r.nombre}`, activa: "carpetas-vigiladas", cuerpo });
}

export function registrar(r: Rutas) {
  const mensaje = (x: unknown) => (x instanceof Error ? x.message : String(x));
  // Los errores de validación (ErrorCarpetas) se muestran en la propia página; lo demás sube al manejador común.
  const aviso = (x: unknown) => { const k = (x as { codigo?: string })?.codigo; if (k === "invalido" || k === "prohibido") return mensaje(x); return null; };
  r.get(BASE, (_p, c) => vistaIndice(c));
  r.post(`${BASE}/nueva`, async (p, c) => {
    try { const regla = await c.s.carpetas.crear(usuario(c), await p.formulario()); return volver(`${BASE}/${regla.id}`, "ok", "Regla creada."); }
    catch (x) { const m = aviso(x); if (m) return volver(BASE, "error", m); throw x; }
  });
  r.post(`${BASE}/raices`, async (p, c) => {
    if (usuario(c).rol !== "admin") throw new ErrorHttp(404, "No encontrado.");
    const { guardadas, errores } = await c.s.carpetas.guardarRaicesInvitados(usuario(c), String((await p.formulario()).get("rutas") ?? ""));
    return volver(BASE, errores.length ? "aviso" : "ok", `${guardadas} carpeta(s) permitida(s).${errores.length ? ` Ignoradas: ${errores.join(" ")}` : ""}`.slice(0, 480));
  });
  r.get(`${BASE}/:id`, async (p, c) => vistaRegla(c, await c.s.carpetas.obtener(usuario(c), p.params.id)));
  r.post(`${BASE}/:id/editar`, async (p, c) => {
    try { await c.s.carpetas.editar(usuario(c), p.params.id, await p.formulario()); return volver(`${BASE}/${p.params.id}`, "ok", "Regla guardada."); }
    catch (x) { const m = aviso(x); if (m) return volver(`${BASE}/${p.params.id}`, "error", m); throw x; }
  });
  r.post(`${BASE}/:id/pausar`, async (p, c) => { await c.s.carpetas.activar(usuario(c), p.params.id, false); return volver(`${BASE}/${p.params.id}`, "ok", "Regla en pausa."); });
  r.post(`${BASE}/:id/reanudar`, async (p, c) => { await c.s.carpetas.activar(usuario(c), p.params.id, true); return volver(`${BASE}/${p.params.id}`, "ok", "Regla reanudada."); });
  r.post(`${BASE}/:id/eliminar`, async (p, c) => { await c.s.carpetas.eliminar(usuario(c), p.params.id); return volver(BASE, "ok", "Regla eliminada. Los archivos de la carpeta no se han tocado."); });
}
