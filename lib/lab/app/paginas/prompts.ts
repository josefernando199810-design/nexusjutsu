// Pantalla «Creación de prompts» (/creacion-prompts): asistente conversacional LOCAL real conectado al laboratorio.
// Qué hace: lista/crea/renombra/borra conversaciones del usuario, muestra mensajes (generando/completo/incompleto),
// envía turnos (SSE con JS, formulario normal sin JS), adjunta imágenes, muestra borradores propuestos y los envía a la
// cola con confirmación (createSendGate). El modelo es el servidor de chat local de los ajustes (nunca se simula).
// Estado en memoria por Servicios (WeakMap): borradores pendientes con su token de confirmación (caducan; un reinicio
// los invalida, lo cual es seguro) y turnos en curso. Todo lo demás persiste en disco vía c.s.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { openAiCompatibleLocal } from "../../prompts/adaptador.ts";
import { crearAsistente, type EventoAsistente } from "../../prompts/asistente.ts";
import { createSendGate, DESTINOS, SendError, type Borrador, type Destino, type Referencia } from "../../prompts/borradores.ts";
import { ChatError, attachmentDir, type ChatMessageRecord } from "../../prompts/conversaciones.ts";
import type { ReadOnlyProviders, ToolActor } from "../../prompts/seguridad.ts";
import { NxBorrador, NxMensaje, type BorradorVista } from "../../diseno/componentes.ts";
import { aplicarEvento, chatInicial, enviarUsuario } from "../../diseno/estado.ts";
import type { Resource } from "../../biblioteca/recurso.ts";
import { binario, ErrorHttp, esc, eventos, redirigir } from "../nucleo/http.ts";
import { crearAlmacenArchivo, type Almacen, type Fila } from "../nucleo/almacen.ts";
import { detectarFormato } from "../nucleo/subidas.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import { actores, estadoDeError, volver, type Ctx, type Rutas } from "../servidor.ts";
import type { Manejador } from "../nucleo/http.ts";
import type { Servicios } from "../servicios.ts";

const MAX_TEXTO = 8000;
const MAX_CHATS = 200;
const MAX_ADJUNTO = 10 * 1024 * 1024;
const MAX_ADJUNTOS_POR_MENSAJE = 6;
const MAX_BORRADORES = 300;

const CAPACIDAD: Record<Destino, string> = { "crear-imagen": "crear-imagen", "crear-video": "crear-video", "editar-imagen": "editar-imagen", "editar-video": "editar-video", "genjutsu-control": "video-referencia" };
const TIPO_TRABAJO: Record<Destino, string> = { "crear-imagen": "crear-imagen", "crear-video": "crear-video", "editar-imagen": "editar-imagen-ia", "editar-video": "editar-video-ia", "genjutsu-control": "genjutsu" };

type EntradaBorrador = {
  id: string; actorId: string; chatId: string; borrador: Borrador; vista: BorradorVista;
  token: string | null; expiraEn: number | null; coste: string | null;
  estado: "pendiente" | "enviado" | "descartado"; jobId: string | null;
};
type Estado = {
  gate: ReturnType<typeof createSendGate>;
  borradores: Map<string, EntradaBorrador>;
  caps: Record<string, string | null>;
  enCurso: Set<string>;
  recursos: Almacen<Resource & Fila>;
};
const estados = new WeakMap<Servicios, Estado>();

async function usuarioDe(s: Servicios, id: string) {
  const u = await s.sesiones.obtener(id);
  if (!u) throw new Error("Usuario no encontrado.");
  return u;
}

/** Subida del propio usuario (la administración puede leer subidas ajenas en la base; aquí NO). */
async function subidaPropia(s: Servicios, u: { id: string; rol: "admin" | "guest" }, id: string) {
  const f = await s.subidas.obtener({ id: u.id, rol: u.rol }, id);
  if (f.ownerId !== u.id) throw new ChatError(404, "Archivo no encontrado.");
  return f;
}

/** Busca un adjunto de conversación del usuario por id (devuelve su ruta relativa y nombre). */
async function adjuntoPropio(s: Servicios, ownerId: string, attId: string) {
  for (const ch of await s.almacenes.chats.list()) {
    if (ch.ownerId !== ownerId) continue;
    for (const m of ch.messages) for (const a of m.attachments ?? []) if (a.id === attId) return a;
  }
  return null;
}

function estadoDe(c: Ctx): Estado {
  const s = c.s;
  let st = estados.get(s);
  if (!st) {
    const nuevo: Estado = {
      borradores: new Map(), caps: {}, enCurso: new Set(),
      recursos: crearAlmacenArchivo<Resource & Fila>(join(s.datos, "tablas"), "recursos"),
      gate: null as unknown as Estado["gate"],
    };
    nuevo.gate = createSendGate({
      availableTools: () => DESTINOS.filter((d) => nuevo.caps[CAPACIDAD[d]] === null),
      canUseReference: async (actor, ref) => {
        const u = await usuarioDe(s, actor.id);
        if (ref.tipo === "adjunto") {
          try { await subidaPropia(s, u, ref.id); return true; } catch { /* puede ser adjunto de conversación */ }
          return (await adjuntoPropio(s, u.id, ref.id)) !== null;
        }
        try { return (await s.compartir.obtener(actores(u).compartir, ref.id)).tipo === "personaje"; } catch { return false; }
      },
      enqueue: async (draft, actor) => {
        const u = await usuarioDe(s, actor.id);
        const referencias: Referencia[] = [];
        for (const r of draft.referencias) {
          if (r.tipo !== "adjunto") { referencias.push(r); continue; }
          try { await subidaPropia(s, u, r.id); referencias.push(r); continue; } catch { /* copiar desde la conversación */ }
          const a = await adjuntoPropio(s, u.id, r.id);
          if (!a || !a.ruta.startsWith(`${attachmentDir(u.id, a.ruta.split("/")[3] ?? "")}/`)) throw new Error(`No tienes acceso a la referencia @${r.numero}.`);
          const datos = new Uint8Array(await readFile(join(s.dirAdjuntos, a.ruta)));
          const fila = await s.subidas.guardar(u, a.nombre, datos, ["imagen"]);
          referencias.push({ ...r, id: fila.id });
        }
        const t = await s.trabajos.encolar(actores(u).trabajos, {
          tipo: TIPO_TRABAJO[draft.destino], titulo: draft.prompt.replace(/\s+/g, " ").slice(0, 60),
          parametros: { prompt: draft.prompt, estilo: draft.estilo, calidad: draft.calidad, referencias },
        });
        return { jobId: t.id };
      },
    });
    estados.set(s, nuevo);
    st = nuevo;
  }
  st.caps = c.v.capacidades;
  return st;
}

const disponibles = (st: Estado) => DESTINOS.filter((d) => st.caps[CAPACIDAD[d]] === null);

// ---- Herramientas de solo lectura -------------------------------------------------------------------------------
const KINDS_TIPO: Record<string, string[]> = {
  modelo: ["checkpoint", "diffusion-image", "diffusion-video"], lora: ["lora"], workflow: ["workflow"], herramienta: ["custom-node"],
};
const resumenRecurso = (r: Resource) => ({ id: r.id, nombre: r.name, tipo: r.kind, arquitectura: r.architecture, modeloBase: r.baseModel, etiquetas: r.capabilities, uso: r.usage, inventario: r.inventory, version: r.version });

function proveedores(c: Ctx, st: Estado): ReadOnlyProviders {
  const s = c.s;
  const filas = async () => (await st.recursos.list().catch(() => [])) as Resource[];
  const act = async (a: ToolActor) => actores(await usuarioDe(s, a.id));
  return {
    async consultarCatalogo(a, { consulta, tipo, limite }) {
      const q = consulta.toLowerCase();
      const coincide = (r: Resource) => [r.name, r.kind, r.architecture ?? "", r.baseModel ?? "", ...r.capabilities].join(" ").toLowerCase().includes(q);
      const out: Record<string, unknown> = {};
      out.recursos = (await filas()).filter((r) => (!tipo || !KINDS_TIPO[tipo] || KINDS_TIPO[tipo].includes(r.kind)) && coincide(r)).slice(0, limite).map(resumenRecurso);
      if (!tipo || tipo === "workflow") out.workflows = (await s.workflows.buscar((await act(a)).workflows, { texto: consulta })).slice(0, limite).map((w) => ({ id: w.id, nombre: w.nombre, tipo: w.tipo, herramienta: w.herramienta, etiquetas: w.etiquetas }));
      if (tipo === "personaje") out.personajes = (await s.compartir.buscar((await act(a)).compartir, { tipo: "personaje", texto: consulta })).slice(0, limite).map((p) => ({ id: p.id, nombre: p.nombre, etiquetas: p.etiquetas }));
      return out;
    },
    async recursosActivos() {
      return (await filas()).filter((r) => r.usage === "activado-automatico" || r.usage === "solo-manual").map(resumenRecurso);
    },
    async workflowsProbados(a, { destino }) {
      const lista = await s.workflows.listar((await act(a)).workflows);
      return lista.filter((w) => w.activo && w.validacion.valido && (!destino || w.herramienta === destino || w.tipo === destino || w.etiquetas.includes(destino)))
        .map((w) => ({ id: w.id, nombre: w.nombre, tipo: w.tipo, herramienta: w.herramienta, etiquetas: w.etiquetas }));
    },
    async capacidadesHardware() {
      const e = await s.motor.estado();
      return {
        gpu: !Array.isArray(e.gpu) ? { disponible: false, motivo: e.gpu.motivo } : e.gpu.map((g) => ({ nombre: g.nombre, vramTotalMB: g.vramTotalMB, vramLibreMB: g.vramLibreMB })),
        comfyui: e.comfy.ok ? { disponible: true, dispositivos: e.comfy.dispositivos } : { disponible: false, motivo: e.comfy.motivo },
        ffmpeg: e.ffmpeg.ok ? { disponible: true } : { disponible: false, motivo: e.ffmpeg.motivo },
      };
    },
    async herramientasDisponibles() {
      return { disponibles: disponibles(st), noDisponibles: DESTINOS.filter((d) => !disponibles(st).includes(d)).map((d) => ({ destino: d, motivo: st.caps[CAPACIDAD[d]] ?? "Sin comprobar." })) };
    },
  };
}

// ---- Turno: eventos de vista ------------------------------------------------------------------------------------
type Salida = EventoAsistente | { tipo: "borrador-vista"; id: string; html: string };

function registrarBorrador(st: Estado, actorId: string, chatId: string, e: Extract<EventoAsistente, { tipo: "borrador" }>, vista: BorradorVista): EntradaBorrador {
  const entrada: EntradaBorrador = {
    id: randomUUID(), actorId, chatId, borrador: e.borrador, vista,
    token: e.preparado?.confirmationToken ?? null, expiraEn: e.preparado?.expiresAt ?? null, coste: e.preparado?.estimatedCost.descripcion ?? null,
    estado: "pendiente", jobId: null,
  };
  st.borradores.set(entrada.id, entrada);
  while (st.borradores.size > MAX_BORRADORES) st.borradores.delete(st.borradores.keys().next().value!);
  return entrada;
}

async function* turnoVista(c: Ctx, st: Estado, chatId: string, texto: string, senal: AbortSignal, modelo: ReturnType<typeof openAiCompatibleLocal>): AsyncGenerator<Salida> {
  const u = c.v.usuario!;
  const asistente = crearAsistente({
    conversaciones: c.s.conversaciones, modelo, proveedores: proveedores(c, st),
    herramientasDisponibles: () => disponibles(st), preparar: (b, a) => st.gate.prepareSend(b, a),
  });
  let vista = enviarUsuario(chatInicial(), texto);
  for await (const e of asistente.turno(actores(u).chat, chatId, texto, { signal: senal })) {
    vista = aplicarEvento(vista, e);
    if (e.tipo === "borrador") {
      const entrada = registrarBorrador(st, u.id, chatId, e, vista.borradores.at(-1)!);
      yield { tipo: "borrador-vista", id: entrada.id, html: htmlBorrador(c, chatId, entrada) };
    } else yield e;
  }
}

/** Valida requisitos del envío antes de empezar (errores HTTP claros, sin cabeceras de SSE enviadas). */
async function prepararTurno(c: Ctx, chatId: string, texto: unknown) {
  const st = estadoDe(c);
  const t = String(texto ?? "").trim();
  if (!t) throw new ErrorHttp(400, "Escribe un mensaje.");
  if (t.length > MAX_TEXTO) throw new ErrorHttp(400, `El mensaje supera los ${MAX_TEXTO} caracteres.`);
  await c.s.conversaciones.get(actores(c.v.usuario!).chat, chatId); // 404 si no es suyo
  const motivo = c.v.capacidades["asistente-local"];
  if (motivo) throw new ErrorHttp(409, motivo);
  if (st.enCurso.has(chatId)) throw new ErrorHttp(409, "Ya hay una respuesta en curso en esta conversación.");
  const a = await c.s.ajustes();
  let modelo;
  try { modelo = openAiCompatibleLocal({ baseUrl: a.llmUrl, ...(a.llmModelo ? { model: a.llmModelo } : {}) }); } catch (e) { throw new ErrorHttp(409, (e as Error).message); }
  st.enCurso.add(chatId);
  return { st, texto: t, modelo };
}

/** El turno se ejecuta hasta el final aunque el cliente se vaya (la señal de cierre lo aborta y queda «incompleto»). */
function flujoSse(c: Ctx, st: Estado, chatId: string, texto: string, modelo: ReturnType<typeof openAiCompatibleLocal>, senal: AbortSignal): AsyncIterable<string> {
  const cola: string[] = [];
  let terminado = false;
  let despertar = null as (() => void) | null;
  const empujar = (o: unknown) => { cola.push(`data: ${JSON.stringify(o)}\n\n`); despertar?.(); };
  void (async () => {
    try { for await (const s of turnoVista(c, st, chatId, texto, senal, modelo)) empujar(s); }
    catch (e) { empujar({ tipo: "error", codigo: "error-interno", mensaje: e instanceof ChatError ? e.message : "Error inesperado del asistente." }); }
    finally { terminado = true; st.enCurso.delete(chatId); despertar?.(); }
  })();
  return {
    async *[Symbol.asyncIterator]() {
      for (;;) {
        if (cola.length) { yield cola.shift()!; continue; }
        if (terminado) return;
        await new Promise<void>((r) => { despertar = r; });
      }
    },
  };
}

// ---- Vistas HTML --------------------------------------------------------------------------------------------------
const msgHtml = (m: ChatMessageRecord, chatId: string) => {
  const adj = (m.attachments ?? []).map((a) => `<a href="/creacion-prompts/${esc(chatId)}/adjunto/${esc(a.id)}" class="pr-adjunto"><img class="nx-miniatura" src="/creacion-prompts/${esc(chatId)}/adjunto/${esc(a.id)}" alt="Adjunto: ${esc(a.nombre)}" loading="lazy"><span class="nx-pequeno">${esc(a.nombre)} <code>${esc(a.id.slice(0, 8))}</code></span></a>`).join("");
  return `<div class="pr-msg">${renderToStaticMarkup(createElement(NxMensaje, { rol: m.role, texto: m.content, estado: m.status }))}${adj ? `<div class="pr-adjuntos">${adj}</div>` : ""}</div>`;
};

function htmlBorrador(c: Ctx, chatId: string, e: EntradaBorrador): string {
  const base = `/creacion-prompts/${esc(chatId)}/borrador/${esc(e.id)}`;
  let h = renderToStaticMarkup(createElement(NxBorrador, { b: e.vista }));
  const boton = e.vista.listo
    ? formulario(c.v, `${base}/revisar`, `<button type="submit" class="nx-boton nx-boton--primario">Revisar y enviar</button>`, `class="nx-en-linea"`)
    : `<span class="nx-pequeno">Corrige el borrador pidiéndoselo al asistente.</span>`;
  h = h.replace(/<button type="button"[^>]*>[^<]*<\/button>/, boton);
  return `<div class="pr-borrador" id="borrador-${esc(e.id)}">${h}<div class="nx-acciones">${botonAccion(c.v, `${base}/descartar`, "Descartar borrador", { clase: "nx-boton--fantasma nx-boton--pequeno" })}</div></div>`;
}

function panelRevision(c: Ctx, chatId: string, e: EntradaBorrador): string {
  const base = `/creacion-prompts/${esc(chatId)}/borrador/${esc(e.id)}`;
  const vigente = e.token && e.expiraEn && e.expiraEn > Date.now();
  const refs = e.borrador.referencias.length
    ? `<ul>${e.borrador.referencias.map((r) => `<li>@${esc(r.numero)} · ${esc(r.tipo)} · ${esc(r.papel)} <code>${esc(r.id)}</code></li>`).join("")}</ul>` : "<p class=\"nx-pequeno\">Sin referencias.</p>";
  return tarjeta("Confirmar envío a la cola", `
<dl><dt>Destino</dt><dd>${esc(e.borrador.destino)} (trabajo «${esc(TIPO_TRABAJO[e.borrador.destino])}»)</dd>
<dt>Estilo y calidad</dt><dd>${esc(e.borrador.estilo)} · ${esc(e.borrador.calidad)}</dd>
<dt>Prompt</dt><dd class="pr-prompt">${esc(e.borrador.prompt)}</dd></dl>${refs}
<p>${e.coste ? esc(e.coste) : "Sin coste calculado."}</p>
${vigente
    ? `<div class="nx-acciones">${botonAccion(c.v, `${base}/confirmar`, "Confirmar y encolar", { clase: "nx-boton--primario" })}<a class="nx-boton nx-boton--fantasma" href="/creacion-prompts/${esc(chatId)}">Volver sin enviar</a></div>`
    : `<p class="nx-errores" role="alert">La confirmación caducó. Vuelve a revisar el borrador.</p>${botonAccion(c.v, `${base}/revisar`, "Revisar de nuevo")}`}`, `id="revision"`);
}

const cabeceraRecursos = `<link rel="stylesheet" href="/estatico/prompts.css"><script src="/estatico/prompts.js" defer></script>`;

async function paginaLista(c: Ctx, p: { query: URLSearchParams }) {
  const a = actores(c.v.usuario!).chat;
  const q = (p.query.get("q") ?? "").trim().slice(0, 100);
  const todas = await c.s.conversaciones.list(a);
  const ids = q ? new Set((await c.s.conversaciones.search(a, q)).map((x) => x.id)) : null;
  const lista = ids ? todas.filter((x) => ids.has(x.id)) : todas;
  const motivo = c.v.capacidades["asistente-local"];
  const filas = lista.map((x) => `<tr><td><a href="/creacion-prompts/${esc(x.id)}">${esc(x.title)}</a></td><td>${esc(fecha(x.updatedAt))}</td><td>${botonAccion(c.v, `/creacion-prompts/${esc(x.id)}/borrar`, "Borrar", { clase: "nx-boton--peligro nx-boton--pequeno", confirmar: "¿Borrar la conversación y sus adjuntos?" })}</td></tr>`).join("");
  const cuerpo = `${cabeceraRecursos}${motivo ? pendiente(motivo, "Puedes ver y gestionar tu historial, pero no enviar mensajes hasta que haya un modelo de chat local.") : ""}
${tarjeta("Nueva conversación", formulario(c.v, "/creacion-prompts/nueva", `<label>Título (opcional) <input name="titulo" maxlength="120"></label><button class="nx-boton nx-boton--primario" type="submit">Crear conversación</button>`, `class="nx-form"`))}
${tarjeta("Tus conversaciones", `<form method="get" action="/creacion-prompts" class="nx-fila"><label>Buscar <input name="q" value="${esc(q)}" maxlength="100"></label><button class="nx-boton" type="submit">Buscar</button></form>
${lista.length ? `<div class="nx-tabla-envoltura"><table class="nx-tabla"><thead><tr><th>Título</th><th>Actualizada</th><th>Acciones</th></tr></thead><tbody>${filas}</tbody></table></div>` : `<p class="nx-vacio-grande">${q ? "Ninguna conversación coincide." : "Aún no tienes conversaciones."}</p>`}`)}`;
  return pagina(c.v, { titulo: "Creación de prompts", activa: "prompts", cuerpo });
}

async function paginaChat(c: Ctx, chatId: string, revisar: string | null) {
  const st = estadoDe(c);
  const u = c.v.usuario!;
  const chat = await c.s.conversaciones.get(actores(u).chat, chatId);
  const motivo = c.v.capacidades["asistente-local"];
  const mensajes = chat.messages.map((m) => msgHtml(m, chatId)).join("");
  const generando = chat.messages.some((m) => m.status === "generando");
  const propios = [...st.borradores.values()].filter((b) => b.actorId === u.id && b.chatId === chatId && b.estado !== "descartado");
  const pend = propios.filter((b) => b.estado === "pendiente").map((b) => htmlBorrador(c, chatId, b)).join("");
  const enviados = propios.filter((b) => b.estado === "enviado").map((b) => `<li>Enviado a la cola: «${esc(b.borrador.prompt.slice(0, 80))}» ${insignia("en cola", "ok")} <a href="/cola">Ver cola</a></li>`).join("");
  const rev = revisar ? st.borradores.get(revisar) : undefined;
  const panel = rev && rev.actorId === u.id && rev.chatId === chatId && rev.estado === "pendiente" ? panelRevision(c, chatId, rev) : "";
  const base = `/creacion-prompts/${esc(chatId)}`;
  const nAdj = [...chat.messages].reverse().find((m) => m.role === "user")?.attachments?.length ?? 0;
  const cuerpo = `${cabeceraRecursos}
<p><a href="/creacion-prompts">← Todas las conversaciones</a></p>
${motivo ? pendiente(motivo, "Puedes consultar el historial; el envío está desactivado.") : ""}
${panel}
<section class="nx-tarjeta" aria-label="Conversación">
<div id="pr-raiz" data-turno="/api/prompts/${esc(chatId)}/turno">
<div id="pr-mensajes" class="pr-mensajes" role="log" aria-live="polite">${mensajes || `<p id="pr-vacio" class="nx-vacio-grande">Cuéntale al asistente qué quieres generar.</p>`}</div>
${generando ? `<p class="nx-pequeno" role="status">Hay una respuesta en curso. <a href="${base}">Actualizar</a></p>` : ""}
<p id="pr-error" class="nx-errores" role="alert" hidden></p><ul id="pr-avisos" class="nx-avisos"></ul>
<div id="pr-borradores" class="pr-borradores">${pend}</div>
${enviados ? `<ul class="pr-enviados">${enviados}</ul>` : ""}
${formulario(c.v, `${base}/enviar`, `<label for="pr-texto">Tu mensaje</label>
<textarea id="pr-texto" name="texto" rows="4" maxlength="${MAX_TEXTO}" required${motivo ? " disabled" : ""}></textarea>
<div class="nx-acciones"><button id="pr-enviar" class="nx-boton nx-boton--primario" type="submit"${motivo ? ` disabled aria-disabled="true" title="${esc(motivo)}"` : ""}>Enviar</button>
<button id="pr-cancelar" class="nx-boton nx-boton--peligro" type="button" hidden>Detener respuesta</button></div>
${motivo ? `<p class="nx-pequeno">Envío desactivado: ${esc(motivo)}</p>` : ""}`, `id="pr-form" class="nx-form"`)}
</div></section>
${tarjeta("Adjuntar imagen", `<p class="nx-pequeno">Se adjunta a tu último mensaje (${nAdj} de ${MAX_ADJUNTOS_POR_MENSAJE}). Máximo ${MAX_ADJUNTO / 1024 / 1024} MB; formatos PNG, JPEG o WebP. Requiere JavaScript para subir el archivo.</p>
${formulario(c.v, `${base}/adjuntar`, `<label for="pr-archivo">Imagen</label><input type="file" id="pr-archivo" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="pr-subida"><span id="pr-archivo-estado" class="nx-pequeno" role="status"></span><input type="hidden" id="pr-subida" name="subida"><button class="nx-boton" type="submit">Adjuntar al último mensaje</button>`, `class="nx-form"`)}`)}
${tarjeta("Gestionar conversación", `${formulario(c.v, `${base}/renombrar`, `<label for="pr-titulo">Título</label><input id="pr-titulo" name="titulo" value="${esc(chat.title)}" maxlength="120" required><button class="nx-boton" type="submit">Renombrar</button>`, `class="nx-form"`)}
${botonAccion(c.v, `${base}/borrar`, "Borrar conversación", { clase: "nx-boton--peligro", confirmar: "¿Borrar la conversación y sus adjuntos?" })}`)}`;
  return pagina(c.v, { titulo: chat.title, activa: "prompts", cuerpo });
}

// ---- Rutas ----------------------------------------------------------------------------------------------------------
async function propio(c: Ctx, id: string) { return c.s.conversaciones.get(actores(c.v.usuario!).chat, id); }
function entradaPropia(c: Ctx, chatId: string, bid: string): EntradaBorrador {
  const e = estadoDe(c).borradores.get(bid);
  if (!e || e.actorId !== c.v.usuario!.id || e.chatId !== chatId) throw new ChatError(404, "Borrador no encontrado.");
  return e;
}

/** Formularios: los errores vuelven a la conversación (la base redirigiría a la URL del POST, que no admite GET). */
const conAviso = (destino: (p: { params: Record<string, string> }) => string, f: Manejador<Ctx>): Manejador<Ctx> => async (p, c) => {
  try { return await f(p, c); } catch (e) {
    const { estado, mensaje } = estadoDeError(e);
    if (estado >= 500) throw e;
    return volver(estado === 404 && !p.params.bid ? "/creacion-prompts" : destino(p), "error", mensaje);
  }
};
const aChat = (p: { params: Record<string, string> }) => `/creacion-prompts/${p.params.id}`;

export function registrar(r: Rutas) {
  const form = (patron: string, f: Manejador<Ctx>) => r.post(patron, conAviso(patron === "/creacion-prompts/nueva" ? () => "/creacion-prompts" : aChat, f));
  r.get("/creacion-prompts", (p, c) => paginaLista(c, p));
  form("/creacion-prompts/nueva", async (p, c) => {
    const a = actores(c.v.usuario!).chat;
    if ((await c.s.conversaciones.list(a)).length >= MAX_CHATS) return volver("/creacion-prompts", "error", `Has llegado al máximo de ${MAX_CHATS} conversaciones. Borra alguna.`);
    const titulo = ((await p.formulario()).get("titulo") ?? "").trim();
    const ch = await c.s.conversaciones.create(a, titulo || undefined);
    return redirigir(`/creacion-prompts/${ch.id}`);
  });
  r.get("/creacion-prompts/:id", (p, c) => paginaChat(c, p.params.id, p.query.get("revisar")));

  form("/creacion-prompts/:id/renombrar", async (p, c) => {
    await c.s.conversaciones.rename(actores(c.v.usuario!).chat, p.params.id, (await p.formulario()).get("titulo") ?? "");
    return volver(`/creacion-prompts/${p.params.id}`, "ok", "Conversación renombrada.");
  });
  form("/creacion-prompts/:id/borrar", async (p, c) => {
    await propio(c, p.params.id); // la administración tampoco borra chats ajenos desde aquí
    await c.s.conversaciones.remove(actores(c.v.usuario!).chat, p.params.id);
    const st = estadoDe(c);
    for (const [k, b] of st.borradores) if (b.chatId === p.params.id) st.borradores.delete(k);
    return volver("/creacion-prompts", "ok", "Conversación borrada.");
  });

  // Sin JS: turno completo y redirección.
  form("/creacion-prompts/:id/enviar", async (p, c) => {
    const destino = `/creacion-prompts/${p.params.id}`;
    let prep;
    try { prep = await prepararTurno(c, p.params.id, (await p.formulario()).get("texto")); }
    catch (e) { if (e instanceof ErrorHttp && e.estado !== 404) return volver(destino, "error", e.message); throw e; }
    let error: string | null = null;
    try {
      for await (const s of turnoVista(c, prep.st, p.params.id, prep.texto, p.senal, prep.modelo)) if (s.tipo === "error") error = s.mensaje;
    } finally { prep.st.enCurso.delete(p.params.id); }
    return error ? volver(destino, "error", error) : redirigir(destino);
  });

  // Con JS: SSE.
  r.post("/api/prompts/:id/turno", async (p, c) => {
    const cuerpo = await p.json<{ texto?: unknown }>();
    const prep = await prepararTurno(c, p.params.id, cuerpo?.texto);
    return eventos(flujoSse(c, prep.st, p.params.id, prep.texto, prep.modelo, p.senal));
  });

  // Adjuntos.
  form("/creacion-prompts/:id/adjuntar", async (p, c) => {
    const destino = `/creacion-prompts/${p.params.id}`;
    const idSubida = ((await p.formulario()).get("subida") ?? "").trim();
    if (!idSubida) return volver(destino, "error", "Elige primero una imagen.");
    const chat = await propio(c, p.params.id);
    const ultimo = [...chat.messages].reverse().find((m) => m.role === "user");
    if (!ultimo) return volver(destino, "error", "Envía primero un mensaje al que adjuntar la imagen.");
    if ((ultimo.attachments?.length ?? 0) >= MAX_ADJUNTOS_POR_MENSAJE) return volver(destino, "error", `Máximo ${MAX_ADJUNTOS_POR_MENSAJE} adjuntos por mensaje.`);
    const t = actores(c.v.usuario!).trabajos;
    const f = await subidaPropia(c.s, c.v.usuario!, idSubida);
    if (f.tipo !== "imagen") return volver(destino, "error", "Solo se pueden adjuntar imágenes.");
    if (f.bytes > MAX_ADJUNTO) return volver(destino, "error", `La imagen supera el máximo de ${MAX_ADJUNTO / 1024 / 1024} MB.`);
    const datos = new Uint8Array(await readFile(await c.s.subidas.ruta(t, f.id)));
    const nombre = f.nombre.toLowerCase().endsWith(`.${f.ext}`) ? f.nombre : `${f.nombre}.${f.ext}`;
    await c.s.conversaciones.addAttachment(actores(c.v.usuario!).chat, p.params.id, ultimo.id, nombre, datos);
    return volver(destino, "ok", "Imagen adjuntada a tu último mensaje.");
  });
  r.get("/creacion-prompts/:id/adjunto/:aid", async (p, c) => {
    const chat = await propio(c, p.params.id);
    const a = chat.messages.flatMap((m) => m.attachments ?? []).find((x) => x.id === p.params.aid);
    if (!a || !a.ruta.startsWith(`${attachmentDir(chat.ownerId, chat.id)}/`)) throw new ChatError(404, "Adjunto no encontrado.");
    const datos = new Uint8Array(await readFile(join(c.s.dirAdjuntos, a.ruta)).catch(() => { throw new ChatError(404, "Adjunto no encontrado."); }));
    const fmt = detectarFormato(datos);
    if (!fmt || fmt.tipo !== "imagen") throw new ChatError(404, "Adjunto no encontrado.");
    return binario(datos, fmt.mime, { "content-disposition": "inline" });
  });

  // Borradores.
  form("/creacion-prompts/:id/borrador/:bid/revisar", async (p, c) => {
    const e = entradaPropia(c, p.params.id, p.params.bid);
    const destino = `/creacion-prompts/${p.params.id}`;
    if (e.estado !== "pendiente") return volver(destino, "error", "Ese borrador ya no está pendiente.");
    try {
      const prep = await estadoDe(c).gate.prepareSend(e.borrador, { id: c.v.usuario!.id });
      e.token = prep.confirmationToken; e.expiraEn = prep.expiresAt; e.coste = prep.estimatedCost.descripcion;
    } catch (x) {
      if (x instanceof SendError) return volver(destino, "error", x.message);
      throw x;
    }
    return redirigir(`${destino}?revisar=${encodeURIComponent(e.id)}#revision`);
  });
  form("/creacion-prompts/:id/borrador/:bid/confirmar", async (p, c) => {
    const e = entradaPropia(c, p.params.id, p.params.bid);
    const destino = `/creacion-prompts/${p.params.id}`;
    const st = estadoDe(c);
    if (e.estado !== "pendiente" || !e.token) return volver(destino, "error", "Revisa el borrador antes de confirmar.");
    const token = e.token;
    e.token = null; // un solo uso
    try {
      const { jobId } = await st.gate.confirmSend(e.borrador, token, { id: c.v.usuario!.id });
      e.estado = "enviado"; e.jobId = jobId;
      return volver(destino, "ok", "Enviado a la cola de generación.");
    } catch (x) {
      const mensaje = (x as Error).message || "No se pudo enviar.";
      // El token ya se consumió: se pide uno nuevo para poder reintentar sin regenerar el borrador.
      try { const prep = await st.gate.prepareSend(e.borrador, { id: c.v.usuario!.id }); e.token = prep.confirmationToken; e.expiraEn = prep.expiresAt; } catch { /* sigue sin token */ }
      return volver(destino, "error", mensaje);
    }
  });
  form("/creacion-prompts/:id/borrador/:bid/descartar", async (p, c) => {
    const e = entradaPropia(c, p.params.id, p.params.bid);
    e.estado = "descartado"; e.token = null;
    return volver(`/creacion-prompts/${p.params.id}`, "ok", "Borrador descartado.");
  });
}
