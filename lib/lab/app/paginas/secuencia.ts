// Aplicación de laboratorio — pantalla «Secuencia cinematográfica» (/secuencia-cinematografica), módulo propio del menú (bloque S1).
// Qué hace: crea secuencias de varias imágenes relacionadas (desde cero, con referencias subidas, transformando imágenes existentes,
//   con personajes de «Mis personajes»), con una guía visual compartida (bloqueos, paleta, LoRA, semilla base derivada), prompts por
//   escena (asistente local si existe, si no reglas), editor de escenas (orden, aprobar, regenerar sin tocar lo aprobado, mejorar a
//   Medio/Ultra, mover, duplicar, reemplazar, insertar, eliminar, descargar) y la sección «Unir imágenes y crear video».
// Contrato: docs/lab/secuencia/CONTRATO_SECUENCIA.md. Datos aislados por usuario en <datos>/secuencias/<dueño>/<id>/ (secuencia/almacen.ts);
//   lo ajeno (también para administración) responde 404. Todos los POST llevan CSRF (lo exige el servidor). Generar/mejorar/montar son
//   trabajos de la cola (ejecutores/secuencia.ts): sin ComfyUI/modelo quedan «pendientes de validación», nunca simulados.
// «Animar escena» (imagen→vídeo, bloque U1): por escena con imagen, encola «crear-video» con `imagenInicial: {secuenciaId, escenaId, version}`
//   (ejecutores/video.ts la resuelve y valida con el dueño del trabajo; plantilla workflows/plantillas-video.ts validada contra /object_info).
//   Sin ComfyUI/modelo de vídeo el trabajo queda «pendiente de validación» con su motivo; el resultado aparece en Mis generaciones.
// Sin verificar: uso con ComfyUI/GPU reales y con el asistente local real.
import { readFile } from "node:fs/promises";
import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { NxSelector } from "../../diseno/componentes.ts";
import { openAiCompatibleLocal } from "../../prompts/adaptador.ts";
import { binario, esc, ErrorHttp, json } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, pagina, pendiente, tarjeta } from "../nucleo/plantilla.ts";
import type { EstadoTrabajo, TrabajoFila } from "../nucleo/trabajos.ts";
import { leerRecursos } from "../ejecutores/imagen.ts";
import { validarCrear } from "../ejecutores/video.ts";
import { actores, volver, type Ctx, type Rutas } from "../servidor.ts";
import { ErrorSecuenciaDanada, agregarVersion, crear, eliminarSecuencia, leer, leerVersion, listar, modificar, versionDeEscena } from "../../secuencia/almacen.ts";
import * as E from "../../secuencia/escenas.ts";
import { FLUJO_SECUENCIA, estadoFlujo } from "../../secuencia/flujo.ts";
import { planificar, type ChatPlan } from "../../secuencia/planificar.ts";
import { aplicarValidacion, puenteMontaje } from "../../secuencia/puente-montaje.ts";
import { textoBloqueos, promptGuia } from "../../secuencia/guia.ts";
import { AJUSTES_ASISTENTE } from "./asistente-comun.ts";
import type { Bloqueo } from "../../secuencia/tipos.ts";
import {
  ASPECTOS, BLOQUEOS, CALIDADES, ESTILOS, ETIQUETA_BLOQUEO, ID_SIMPLE, MAX_ESCENAS, ROLES_REFERENCIA, SEMILLA_MAX, esCalidad, guiaVacia, validarGuia,
  type Escena, type Guia, type RolReferencia, type Secuencia,
} from "../../secuencia/tipos.ts";

export const BASE = "/secuencia-cinematografica";
const TIPOS_JOB = ["secuencia-imagenes", "secuencia-mejora", "secuencia-video"];
const VIVOS: EstadoTrabajo[] = ["en-cola", "ejecutando"];
const ESTADO_TEXTO: Record<EstadoTrabajo, string> = { "en-cola": "En cola", ejecutando: "Ejecutando", completado: "Completado", fallido: "Fallido", cancelado: "Cancelado", "pendiente-validacion": "Pendiente de validación" };
const TIPO_INS: Record<EstadoTrabajo, "ok" | "aviso" | "error" | "pendiente" | "info"> = { "en-cola": "info", ejecutando: "aviso", completado: "ok", fallido: "error", cancelado: "info", "pendiente-validacion": "pendiente" };
const ESCENA_TEXTO: Record<Escena["estado"], string> = { pendiente: "Pendiente", generando: "Generando…", lista: "Lista", aprobada: "Aprobada", bloqueada: "Bloqueada", error: "Error" };
const ESCENA_INS: Record<Escena["estado"], "ok" | "aviso" | "error" | "pendiente" | "info"> = { pendiente: "info", generando: "aviso", lista: "ok", aprobada: "ok", bloqueada: "pendiente", error: "error" };
const CALIDADES_ANIMAR = ["360", "480", "720", "1080"];
const CSS_JS = `<link rel="stylesheet" href="/estatico/secuencia.css"><script src="/estatico/secuencia.js" defer></script>`;

const ex = (estado: number, msg: string) => new ErrorHttp(estado, msg);
const usuario = (c: Ctx) => c.v.usuario!;
const act = (c: Ctx) => actores(usuario(c));
const val = (f: URLSearchParams, k: string, max = 4000) => (f.get(k) ?? "").slice(0, max).trim();
const num = (f: URLSearchParams, k: string) => { const s = (f.get(k) ?? "").trim(); return s === "" ? NaN : Number(s); };
const url = (id: string, resto = "") => `${BASE}/${encodeURIComponent(id)}${resto}`;
function v400<T>(f: () => T): T {
  try { return f(); } catch (e) {
    if (e instanceof ErrorHttp || (e as { codigo?: string }).codigo) throw e;
    throw ex(400, (e as Error).message);
  }
}
/** Errores de las operaciones de escena → HTTP (404/409/400). */
function e2h(e: unknown): never {
  if (e instanceof E.ErrorEscena) throw ex(e.codigo === "no_encontrado" ? 404 : e.codigo === "estado" ? 409 : 400, e.message);
  throw e;
}

// ------------------------------------------------------------------ acceso y trabajos
async function propia(c: Ctx, id: string): Promise<Secuencia> {
  if (!ID_SIMPLE.test(id)) throw ex(404, "Secuencia no encontrada.");
  // La carpeta es del dueño: lo ajeno no se encuentra (tampoco para administración). Un archivo dañado NO es «no encontrada»: se dice tal cual y no se toca.
  const s = await leer(c.s.datos, usuario(c).id, id).catch((e) => { if (e instanceof ErrorSecuenciaDanada) throw ex(409, e.message); throw e; });
  if (!s) throw ex(404, "Secuencia no encontrada.");
  return s;
}
/** Motivo si la secuencia PROPIA existe pero su archivo está dañado (null en cualquier otro caso). */
async function danadaDe(c: Ctx, id: string): Promise<string | null> {
  if (!ID_SIMPLE.test(id)) return null;
  try { await leer(c.s.datos, usuario(c).id, id); return null; } catch (e) { if (e instanceof ErrorSecuenciaDanada) return e.message; throw e; }
}
async function trabajosDe(c: Ctx, secId: string): Promise<TrabajoFila[]> {
  // Además de los trabajos propios de la secuencia, las animaciones de sus escenas («crear-video» con imagen inicial de esta secuencia).
  return (await c.s.trabajos.listar(act(c).trabajos)).filter((t) => (TIPOS_JOB.includes(t.tipo) && (t.parametros as { secuenciaId?: unknown } | null)?.secuenciaId === secId)
    || (t.tipo === "crear-video" && (t.parametros as { imagenInicial?: { secuenciaId?: unknown } } | null)?.imagenInicial?.secuenciaId === secId));
}
const vivoDe = (ts: TrabajoFila[], tipos: string[]) => ts.filter((t) => VIVOS.includes(t.estado) && tipos.includes(t.tipo));
/** Si no hay trabajo vivo, las escenas «generando» huérfanas (corte, cancelación) vuelven a pendiente. */
async function sincronizar(c: Ctx, s: Secuencia): Promise<{ s: Secuencia; trabajos: TrabajoFila[] }> {
  const trabajos = await trabajosDe(c, s.id);
  const hay = vivoDe(trabajos, ["secuencia-imagenes"]).length > 0;
  if (!hay && s.escenas.some((e) => e.estado === "generando")) {
    const r = await modificar(c.s.datos, s.ownerId, s.id, (x) => E.reconciliar(x, false));
    if (r) return { s: r.secuencia, trabajos };
  }
  return { s, trabajos };
}
async function sinTrabajoVivo(c: Ctx, s: Secuencia, tipos = ["secuencia-imagenes", "secuencia-mejora"]) {
  if (vivoDe(await trabajosDe(c, s.id), tipos).length) throw ex(409, "Ya hay un trabajo de esta secuencia en curso: espera a que termine o pausa la generación.");
}
const capacidadIA = (c: Ctx) => c.v.capacidades["crear-imagen"] ?? null;
const avisoCola = (c: Ctx, base: string) => { const cap = capacidadIA(c); return cap ? `${base} Queda pendiente de validación: ComfyUI no está disponible ahora.` : base; };

// ------------------------------------------------------------------ asistente local (planificación)
export async function chatLocal(c: Ctx): Promise<ChatPlan | null> {
  const e = await c.s.motor.estado().catch(() => null);
  if (!e || !e.llm.ok) return null;
  const a = await c.s.ajustes();
  let modelo;
  try { modelo = openAiCompatibleLocal({ baseUrl: a.llmUrl, model: a.llmModelo ?? e.llm.modelos[0], timeoutMs: 60_000 }); } catch { return null; }
  return async (sistema, usuarioTxt, senal) => {
    let t = "";
    for await (const ch of modelo.chat([{ role: "system", content: sistema }, { role: "user", content: usuarioTxt }], { signal: senal, maxTokens: 2500, temperature: 0.4 })) if (ch.type === "text") t += ch.text;
    return t;
  };
}

// ------------------------------------------------------------------ formularios → datos
async function subidaPropia(c: Ctx, id: string, tipo: "imagen" | "audio" | "video") {
  const f = await c.s.subidas.obtener(act(c).trabajos, id).catch(() => null);
  if (!f || f.tipo !== tipo) throw ex(400, `Uno de los archivos subidos no es válido (se esperaba ${tipo}). Vuelve a subirlo.`);
  return f;
}
async function guiaDeFormulario(c: Ctx, f: URLSearchParams, previa: Guia | null): Promise<Guia> {
  const personajesInfo: Guia["personajesInfo"] = [];
  for (const id of [...new Set(f.getAll("personaje").map((x) => x.trim()).filter(Boolean))].slice(0, 8)) {
    const el = await c.s.compartir.obtener(act(c).compartir, id).catch(() => null);
    if (!el || el.tipo !== "personaje" || !el.esMio) throw ex(400, "Uno de los personajes elegidos no existe o no es tuyo.");
    const k = (el.contenido ?? {}) as { descripcion?: unknown; rasgos?: unknown; imagenes?: unknown };
    personajesInfo.push({
      id: el.id, nombre: el.nombre, descripcion: typeof k.descripcion === "string" ? k.descripcion.slice(0, 1000) : "",
      rasgos: Array.isArray(k.rasgos) ? k.rasgos.filter((x): x is string => typeof x === "string").slice(0, 30) : [], subidas: Array.isArray(k.imagenes) ? k.imagenes.filter((x): x is string => typeof x === "string" && ID_SIMPLE.test(x)).slice(0, 8) : [],
    });
  }
  const referencias: Guia["referencias"] = [];
  for (const par of f.getAll("ref")) {
    const [id, rol] = par.split("|");
    if (!id) continue;
    if (!(ROLES_REFERENCIA as readonly string[]).includes(rol)) throw ex(400, "El papel de una referencia debe ser personaje, estilo o ambiente.");
    const s = await subidaPropia(c, id, "imagen");
    referencias.push({ subidaId: s.id, rol: rol as RolReferencia, nombre: s.nombre });
  }
  const loras: Guia["loras"] = [];
  for (let i = 1; i <= 3; i++) { const id = val(f, `lora${i}`, 128); if (id) loras.push({ id, peso: num(f, `peso${i}`) || 0.8 }); }
  const semilla = val(f, "semilla", 20);
  const semillaBase = semilla === "" ? previa?.semillaBase ?? Math.floor(Math.random() * 2 ** 32) : Number(semilla);
  if (!Number.isInteger(semillaBase) || semillaBase < 0 || semillaBase > SEMILLA_MAX) throw ex(400, `La semilla debe ser un entero entre 0 y ${SEMILLA_MAX}.`);
  const den = num(f, "denoise");
  return v400(() => validarGuia({
    personajes: personajesInfo.map((p) => p.id), personajesInfo, estilo: val(f, "estiloGuia", 400), paleta: val(f, "paleta", 200).split(/[\s,;]+/).filter(Boolean),
    iluminacion: val(f, "iluminacion", 300), direccion: val(f, "direccion", 300), referencias, bloqueos: f.getAll("bloqueo"), loras, modeloId: val(f, "modelo", 128) || null,
    semillaBase, semillaIdentica: f.get("semillaIdentica") === "on", denoiseTransformar: Number.isNaN(den) ? previa?.denoiseTransformar ?? 0.6 : den, negativo: val(f, "negativo", 2000),
  }));
}
const aspectoDe = (f: URLSearchParams) => { const a = val(f, "aspecto", 12) || "16:9"; if (!(ASPECTOS as readonly string[]).includes(a)) throw ex(400, "Relación de aspecto no válida."); return a; };
const estiloDe = (f: URLSearchParams) => { const e = val(f, "estilo", 20) || "Auto"; if (!(ESTILOS as readonly string[]).includes(e)) throw ex(400, "Estilo no válido."); return e; };
const calidadDe = (f: URLSearchParams, def = "Normal") => { const q = val(f, "calidad", 10) || def; if (!esCalidad(q)) throw ex(400, "Calidad no válida (Normal, Medio o Ultra)."); return q; };

// ------------------------------------------------------------------ vistas
const selector = (nombre: string, etiqueta: string, ops: readonly string[], valor: string) => renderToStaticMarkup(h(NxSelector, { nombre, etiqueta, opciones: ops.map((o) => ({ valor: o, etiqueta: o })), valor }));
const opciones = (ops: readonly string[], valor: string) => ops.map((o) => `<option${o === valor ? " selected" : ""}>${esc(o)}</option>`).join("");
const insigniaEstado = (e: Escena) => `<span data-estado-escena>${insignia(ESCENA_TEXTO[e.estado], ESCENA_INS[e.estado])}</span>`;

async function camposGuia(c: Ctx, g: Guia, extra: { aspecto: string; estilo: string }): Promise<string> {
  const recursos = await leerRecursos(c.s.datos);
  const instal = (x: { inventory: string }) => x.inventory === "instalado" || x.inventory === "verificado";
  const modelos = recursos.filter((r) => (r.kind === "checkpoint" || r.kind === "diffusion-image") && instal(r));
  const loras = recursos.filter((r) => r.kind === "lora" && instal(r));
  const personajes = (await c.s.compartir.buscar(act(c).compartir, { filtro: "mios", tipo: "personaje" })).slice(0, 60);
  const marcados = new Set(g.personajes);
  const pers = personajes.length
    ? personajes.map((p) => `<label class="sq-check"><input type="checkbox" name="personaje" value="${esc(p.id)}"${marcados.has(p.id) ? " checked" : ""}> ${esc(p.nombre)}</label>`).join("")
    : `<p class="nx-pequeno nx-texto-2">Aún no tienes personajes. Créalos en <a href="/personajes">Mis personajes</a> y vuelve.</p>`;
  const bloq = BLOQUEOS.map((b) => `<label class="sq-check"><input type="checkbox" name="bloqueo" value="${b}"${g.bloqueos.includes(b) ? " checked" : ""}> ${esc(ETIQUETA_BLOQUEO[b])}</label>`).join("");
  const refs = g.referencias.map((r) => `<li class="sq-chip"><input type="hidden" name="ref" value="${esc(`${r.subidaId}|${r.rol}`)}"><span>${esc(r.nombre ?? r.subidaId.slice(0, 8))} · ${esc(r.rol)}</span> <button type="button" class="nx-boton nx-boton--pequeno" data-quitar aria-label="Quitar esta referencia">Quitar</button></li>`).join("");
  const filaLora = (i: number) => {
    const l = g.loras[i - 1];
    return `<div class="nx-fila"><label for="lora${i}">LoRA ${i}<select id="lora${i}" name="lora${i}"><option value="">Ninguno</option>${loras.map((x) => `<option value="${esc(x.id)}"${l?.id === x.id ? " selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
<label for="peso${i}">Peso<input id="peso${i}" name="peso${i}" type="number" min="0" max="2" step="0.05" value="${esc(l?.peso ?? 0.8)}"></label></div>`;
  };
  return `<div class="nx-fila">${selector("aspecto", "Relación de aspecto", ASPECTOS, extra.aspecto)}${selector("estilo", "Estilo visual", ESTILOS, extra.estilo)}
<label for="modelo">Modelo de imagen<select id="modelo" name="modelo"><option value="">Automático (según el estilo)</option>${modelos.map((m) => `<option value="${esc(m.id)}"${g.modeloId === m.id ? " selected" : ""}>${esc(m.name)}</option>`).join("")}</select></label></div>
<label for="estiloGuia">Estilo de la guía (texto fijo para todas las escenas)<input id="estiloGuia" name="estiloGuia" maxlength="400" value="${esc(g.estilo)}" placeholder="p. ej. fotografía cinematográfica, grano de película"></label>
<div class="nx-fila"><label for="paleta">Paleta (colores #RRGGBB separados por comas)<input id="paleta" name="paleta" maxlength="200" value="${esc(g.paleta.join(", "))}" placeholder="#1b2a49, #f4a261"></label>
<label for="iluminacion">Iluminación<input id="iluminacion" name="iluminacion" maxlength="300" value="${esc(g.iluminacion)}" placeholder="luz dorada del atardecer"></label>
<label for="direccion">Dirección (cámara / arte)<input id="direccion" name="direccion" maxlength="300" value="${esc(g.direccion)}" placeholder="plano contrapicado, lente 35 mm"></label></div>
<fieldset><legend>Bloqueos (lo que debe mantenerse igual en todas las escenas)</legend><div class="sq-checks">${bloq}</div></fieldset>
<fieldset><legend>Personajes de «Mis personajes»</legend><div class="sq-checks">${pers}</div></fieldset>
<fieldset><legend>Referencias de personaje, estilo y ambiente (se aplican con IP-Adapter solo si está instalado; si no, se avisa por escena)</legend>
<ul class="sq-chips" id="sq-refs">${refs}</ul>
<div class="nx-fila"><label for="sq-sub-ref">Subir imágenes (varias)<input type="file" id="sq-sub-ref" accept="image/png,image/jpeg,image/webp" multiple data-multi="ref"></label>
<label for="sq-rol-ref">Papel<select id="sq-rol-ref">${ROLES_REFERENCIA.map((r) => `<option>${r}</option>`).join("")}</select></label></div><p class="nx-pequeno" id="sq-ref-estado" role="status"></p></fieldset>
${filaLora(1)}${filaLora(2)}${filaLora(3)}
<details><summary>Ajustes avanzados</summary><div class="nx-fila"><label for="semilla">Semilla base (vacía = ${g.semillaBase ? "la actual" : "aleatoria"})<input id="semilla" name="semilla" type="number" min="0" max="${SEMILLA_MAX}" value="${g.semillaBase ? esc(g.semillaBase) : ""}"></label>
<label class="sq-check"><input type="checkbox" name="semillaIdentica"${g.semillaIdentica ? " checked" : ""}> Misma semilla en todas las escenas (por defecto cada escena deriva la suya)</label>
<label for="denoise">Fuerza al transformar imágenes (0.2–0.95)<input id="denoise" name="denoise" type="number" min="0.2" max="0.95" step="0.05" value="${esc(g.denoiseTransformar ?? 0.6)}"></label></div>
<label for="negativo">Prompt negativo (opcional)<textarea id="negativo" name="negativo" maxlength="2000">${esc(g.negativo ?? "")}</textarea></label></details>`;
}

function tarjetaTrabajo(t: TrabajoFila): string {
  const vivo = VIVOS.includes(t.estado), pct = t.progreso === null ? 0 : Math.round(t.progreso * 100);
  return `<article class="sq-trabajo" data-trabajo="${esc(t.id)}"${vivo ? " data-recargar" : ""} aria-label="${esc(t.titulo)}">
<div><strong>${esc(t.titulo)}</strong> <span data-estado>${esc(ESTADO_TEXTO[t.estado])}</span> ${insignia(ESTADO_TEXTO[t.estado], TIPO_INS[t.estado])}</div>
<div class="sq-barra" role="progressbar" aria-label="Progreso" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span data-barra style="width:${pct}%"></span></div>
<p class="nx-pequeno" data-etapa>${esc(t.etapa ?? "")}</p><p class="nx-pequeno" data-mensaje>${esc(t.mensaje ?? "")}</p>
${t.estado === "pendiente-validacion" ? pendiente(t.mensaje ?? "El motor no está disponible.", "El trabajo se conserva; reinténtalo desde la cola cuando el motor esté listo. Lo ya guardado de la secuencia no se pierde.") : ""}
<p class="nx-pequeno"><a href="/cola">Ver en la cola</a> · ${esc(fecha(t.queuedAt))}${t.estado === "completado" && (t.tipo === "secuencia-video" || t.tipo === "crear-video") ? ` · ${t.salidas.filter((x) => x.mime.startsWith("video/")).map((x) => `<a href="/salidas/${encodeURIComponent(t.id)}/${encodeURIComponent(x.nombre)}">Ver vídeo</a> · <a href="/salidas/${encodeURIComponent(t.id)}/${encodeURIComponent(x.nombre)}?descargar=1">Descargar</a>`).join(" · ")}` : ""}</p></article>`;
}

/** «Animar escena»: movimiento y duración → trabajo «crear-video» con la versión actual de la escena como imagen inicial. */
function animarEscena(c: Ctx, s: Secuencia, e: Escena, version: number | null): string {
  const cap = c.v.capacidades["crear-video"] ?? null;
  const sin = version === null ? "Primero genera la imagen de esta escena." : null;
  return `<details class="sq-animar" data-animar="${esc(e.id)}"><summary>Animar escena (imagen → vídeo)</summary>
${cap ? pendiente(cap, "Puedes encolarlo igualmente: queda pendiente de validación hasta que ComfyUI y un modelo de vídeo de imagen→vídeo estén listos.") : ""}
${formulario(c.v, url(s.id, `/escena/${e.id}/animar`), `<div class="nx-form"><label for="an-p-${esc(e.id)}">Movimiento que quieres (prompt)<textarea id="an-p-${esc(e.id)}" name="prompt" maxlength="2000" rows="2" required placeholder="p. ej. la cámara avanza despacio mientras las olas golpean el faro"></textarea></label>
<div class="nx-fila"><label for="an-d-${esc(e.id)}">Duración (s)<input id="an-d-${esc(e.id)}" name="duracion" type="number" min="1" max="10" step="0.5" value="4"></label>
<label for="an-c-${esc(e.id)}">Calidad<select id="an-c-${esc(e.id)}" name="calidadVideo">${opciones(CALIDADES_ANIMAR, "480")}</select></label></div>
<p class="nx-pequeno nx-texto-2">Usa la versión ${version === null ? "(aún no hay)" : `v${version}`} de esta escena como primer fotograma. Necesita un modelo de vídeo imagen→vídeo (Wan I2V); el resultado aparece en «Trabajos de esta secuencia» y en Mis generaciones.</p>
<button type="submit" class="nx-boton nx-boton--pequeno nx-boton--primario"${sin ? ` disabled aria-disabled="true" title="${esc(sin)}"` : ""}>Animar escena</button></div>`)}</details>`;
}

function tarjetaEscena(c: Ctx, s: Secuencia, e: Escena, vivo: boolean): string {
  const v = versionDeEscena(e);
  const img = v ? `<a href="${url(s.id, `/escena/${e.id}/v/${v.n}`)}" target="_blank" rel="noopener"><img class="sq-miniatura" data-miniatura src="${url(s.id, `/escena/${e.id}/v/${v.n}`)}" alt="Escena ${e.orden}: ${esc(E.promptEfectivo(e).slice(0, 120))}" loading="lazy"></a>` : `<div class="sq-sin-imagen" data-miniatura-vacia>${esc(ESCENA_TEXTO[e.estado])}</div>`;
  const f = (accion: string, texto: string, o: { clase?: string; campos?: Record<string, string>; confirmar?: string; desactivado?: string | null } = {}) => botonAccion(c.v, url(s.id, `/escena/${e.id}/${accion}`), texto, { clase: `nx-boton--pequeno ${o.clase ?? ""}`, ...o });
  const otras = s.escenas.filter((x) => x.id !== e.id && versionDeEscena(x));
  const versiones = e.versiones.map((x) => `<li${x.n === e.versionActual ? ' aria-current="true"' : ""}><a href="${url(s.id, `/escena/${e.id}/v/${x.n}`)}" target="_blank" rel="noopener">v${x.n}</a> ${esc(x.calidad)} · ${esc(x.origen)}${x.n === e.versionActual ? " · actual" : ` ${botonAccion(c.v, url(s.id, `/escena/${e.id}/usar`), "Usar", { clase: "nx-boton--pequeno", campos: { n: String(x.n) } })}`}</li>`).join("");
  const notas = v?.notas.length ? `<details class="sq-notas"><summary>Notas de la versión (${v.notas.length})</summary><ul>${v.notas.map((n) => `<li>${esc(n)}</li>`).join("")}</ul></details>` : "";
  const aprobada = e.estado === "aprobada";
  const refs = e.referencias.map((r, i) => `<li>${esc(r.tipo === "escena" ? `Escena ${s.escenas.find((x) => x.id === r.id)?.orden ?? "?"}` : "Imagen subida")} · ${esc(r.rol)} ${f("quitar-referencia", "Quitar", { campos: { i: String(i) } })}</li>`).join("");
  return `<article class="sq-escena" data-escena="${esc(e.id)}" data-orden="${e.orden}" aria-label="Escena ${e.orden}" id="escena-${esc(e.id)}">
<header class="sq-escena__cab"><h3>Escena ${e.orden}</h3> ${insigniaEstado(e)}${v ? ` <span class="nx-pequeno">v${v.n} · ${esc(v.calidad)}</span>` : ""}</header>
${img}${e.motivo ? `<p class="nx-pequeno sq-motivo" role="status">${esc(e.motivo)}</p>` : ""}${e.base ? `<p class="nx-pequeno">Transforma una imagen subida (fuerza ${esc(e.base.denoise)}).</p>` : ""}
${formulario(c.v, url(s.id, `/escena/${e.id}/prompt`), `<label for="p-${esc(e.id)}">Prompt de la escena${e.promptEditado ? " (editado)" : ""}<textarea id="p-${esc(e.id)}" name="prompt" maxlength="4000" rows="3"${aprobada ? " readonly" : ""}>${esc(E.promptEfectivo(e))}</textarea></label><button type="submit" class="nx-boton nx-boton--pequeno"${aprobada ? ' disabled aria-disabled="true" title="Quita la aprobación para editar el prompt"' : ""}>Guardar prompt</button>`)}
<div class="sq-acciones" role="group" aria-label="Acciones de la escena ${e.orden}">
${aprobada ? f("desaprobar", "Quitar aprobación") : f("aprobar", "Aprobar", { clase: "nx-boton--primario", desactivado: e.versionActual !== null && e.estado === "lista" ? null : "Aún no hay una imagen lista que aprobar." })}
${aprobada ? f("regenerar", "Regenerar (quita la aprobación)", { campos: { autorizo: "on" }, confirmar: "Esta escena está aprobada. ¿Autorizas regenerarla? La versión actual se conserva en el historial." }) : f("regenerar", "Regenerar", { desactivado: vivo ? "Hay un trabajo en curso." : null })}
${f("mejorar", "Mejorar a Medio", { campos: { calidad: "Medio" }, desactivado: v ? (vivo ? "Hay un trabajo en curso." : null) : "Primero genera la imagen." })}
${f("mejorar", "Mejorar a Ultra", { campos: { calidad: "Ultra" }, desactivado: v ? (vivo ? "Hay un trabajo en curso." : null) : "Primero genera la imagen." })}
${f("mover", "↑ Subir", { campos: { destino: "arriba" }, desactivado: e.orden > 1 ? null : "Ya es la primera." })}${f("mover", "↓ Bajar", { campos: { destino: "abajo" }, desactivado: e.orden < s.escenas.length ? null : "Ya es la última." })}
${f("duplicar", "Duplicar", { desactivado: s.escenas.length >= MAX_ESCENAS ? "Máximo de escenas alcanzado." : null })}
${v ? `<a class="nx-boton nx-boton--pequeno nx-boton--fantasma" href="${url(s.id, `/escena/${e.id}/v/${v.n}?descargar=1`)}">Descargar</a>` : ""}
${f("eliminar", "Quitar de la secuencia", { clase: "nx-boton--peligro", confirmar: "¿Quitar esta escena de la secuencia? Sus archivos de versiones se conservan hasta que borres la secuencia." })}</div>
${animarEscena(c, s, e, v?.n ?? null)}
<details><summary>Reemplazar, insertar y referencias</summary>
${formulario(c.v, url(s.id, `/escena/${e.id}/reemplazar`), `<div class="nx-form"><label for="rp-${esc(e.id)}">Reemplazar por una imagen subida<input type="file" id="rp-${esc(e.id)}" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="rpi-${esc(e.id)}"></label><input type="hidden" id="rpi-${esc(e.id)}" name="subida"><span class="nx-pequeno" id="rp-${esc(e.id)}-estado" role="status"></span><button class="nx-boton nx-boton--pequeno" type="submit">Reemplazar</button></div>`)}
${formulario(c.v, url(s.id, "/insertar"), `<input type="hidden" name="despues" value="${esc(e.id)}"><label for="in-${esc(e.id)}">Insertar una escena nueva después de esta<input id="in-${esc(e.id)}" name="prompt" maxlength="4000" required placeholder="Prompt de la nueva escena"></label><button class="nx-boton nx-boton--pequeno" type="submit"${s.escenas.length >= MAX_ESCENAS ? " disabled" : ""}>Insertar</button>`)}
<p class="nx-pequeno">Referencias propias de esta escena (máx. 4)</p><ul class="sq-refs-escena">${refs}</ul>
${formulario(c.v, url(s.id, `/escena/${e.id}/referencia`), `<div class="nx-fila"><label for="rs-${esc(e.id)}">Subir imagen<input type="file" id="rs-${esc(e.id)}" accept="image/png,image/jpeg,image/webp" data-subir="imagen" data-destino="rsi-${esc(e.id)}"></label><input type="hidden" id="rsi-${esc(e.id)}" name="subida"><label for="re-${esc(e.id)}">o usar la escena<select id="re-${esc(e.id)}" name="escena"><option value="">—</option>${otras.map((o) => `<option value="${esc(o.id)}">Escena ${o.orden}</option>`).join("")}</select></label><label for="rr-${esc(e.id)}">Papel<select id="rr-${esc(e.id)}" name="rol">${ROLES_REFERENCIA.map((r) => `<option>${r}</option>`).join("")}</select></label></div><button class="nx-boton nx-boton--pequeno" type="submit">Añadir referencia</button>`)}
${e.versiones.length ? `<p class="nx-pequeno">Versiones guardadas</p><ul class="sq-versiones">${versiones}</ul>` : ""}</details>${notas}</article>`;
}

function seccionVideo(c: Ctx, s: Secuencia): string {
  const con = s.escenas.filter((e) => versionDeEscena(e) && ["lista", "aprobada"].includes(e.estado));
  const aviso = puenteMontaje.validarPlan ? "" : pendiente(puenteMontaje.motivo ?? "El montaje de vídeo aún no está instalado.", "El formulario está completo; «Crear video secuencial» quedará disponible en cuanto exista el montaje.");
  const filas = con.map((e) => `<li class="sq-fila-video"><label class="sq-check"><input type="checkbox" name="inc_${esc(e.id)}" checked> Escena ${e.orden}</label>
<label for="d-${esc(e.id)}">Duración (s)<input id="d-${esc(e.id)}" name="dur_${esc(e.id)}" type="number" min="0.5" max="60" step="0.1" placeholder="general"></label>
<label for="t-${esc(e.id)}">Subtítulo<input id="t-${esc(e.id)}" name="sub_${esc(e.id)}" maxlength="200"></label></li>`).join("");
  const numero = (id: string, et: string, nombre: string, v: number | string, min: number, max: number, paso = "any") => `<label for="${id}">${et}<input id="${id}" name="${nombre}" type="number" min="${min}" max="${max}" step="${paso}" value="${esc(v)}"></label>`;
  const form = con.length
    ? formulario(c.v, url(s.id, "/montaje"), `<div class="nx-form"><fieldset><legend>Escenas incluidas (en el orden del editor)</legend><ul class="sq-lista-video">${filas}</ul></fieldset>
<div class="nx-fila">${numero("mv-dur", "Duración general por imagen (s)", "duracionGeneral", 3, 0.5, 60, "0.1")}${numero("mv-total", "Duración total (s, opcional: reparte proporcionalmente)", "duracionTotal", "", 1, 600, "0.5")}</div>
<div class="nx-fila"><label for="mv-tr">Transición<select id="mv-tr" name="transicion">${opciones(["fundido", "corte", "fundido-negro"], "fundido")}</select></label>${numero("mv-trs", "Duración de la transición (s)", "transicionS", 0.6, 0.1, 3, "0.1")}
<label for="mv-mov">Movimiento<select id="mv-mov" name="movimiento">${opciones(["zoom", "ninguno", "paneo-h", "paneo-v", "parallax"], "zoom")}</select></label>${numero("mv-int", "Intensidad del movimiento (0–1)", "intensidad", 0.5, 0, 1, "0.05")}</div>
<p class="nx-pequeno">Parallax: sin capa de primer plano; se aplica un zoom diferencial (se declara en el informe del montaje).</p>
<div class="nx-fila"><label for="mv-col">Color<select id="mv-col" name="color">${opciones(["ninguno", "uniforme"], "ninguno")}</select></label><label for="mv-res">Resolución<select id="mv-res" name="resolucion">${opciones(["1080p", "720p", "4k"], "1080p")}</select></label>
<label for="mv-asp">Aspecto del vídeo<select id="mv-asp" name="aspectoVideo">${opciones(["16:9", "9:16", "1:1"], ["16:9", "9:16", "1:1"].includes(s.aspecto) ? s.aspecto : "16:9")}</select></label><label for="mv-fps">Fotogramas por segundo<select id="mv-fps" name="fps">${opciones(["30", "24", "25", "60"], "30")}</select></label>
<label for="mv-mot">Motor<select id="mv-mot" name="motor">${opciones(["auto", "ffmpeg", "remotion"], "auto")}</select></label></div>
<label class="sq-check"><input type="checkbox" name="vistaPrevia"> Vista previa (baja resolución, solo para revisar)</label>
<details><summary>Audio y narración (archivos que subes tú; no hay síntesis de voz)</summary><div class="nx-form">
<label for="mv-aud">Música o audio<input type="file" id="mv-aud" accept="audio/*" data-subir="audio" data-destino="mv-aud-id"></label><input type="hidden" id="mv-aud-id" name="audio"><span class="nx-pequeno" id="mv-aud-estado" role="status"></span>
<div class="nx-fila">${numero("mv-ai", "Inicio del recorte (s)", "audioInicio", 0, 0, 21600)}${numero("mv-af", "Fin del recorte (s, vacío = hasta el final)", "audioFin", "", 0, 21600)}${numero("mv-av", "Volumen (0–1,5)", "audioVolumen", 1, 0, 1.5, "0.05")}</div>
<div class="nx-fila">${numero("mv-fe", "Fundido de entrada (s)", "fundidoEntrada", 0, 0, 30, "0.1")}${numero("mv-fs", "Fundido de salida (s)", "fundidoSalida", 0, 0, 30, "0.1")}</div>
<label class="sq-check"><input type="checkbox" name="cortesAlRitmo"> Cortes al ritmo del audio (solo si se detecta un ritmo fiable)</label>
<label for="mv-nar">Narración (audio subido)<input type="file" id="mv-nar" accept="audio/*" data-subir="audio" data-destino="mv-nar-id"></label><input type="hidden" id="mv-nar-id" name="narracion"><span class="nx-pequeno" id="mv-nar-estado" role="status"></span>
${numero("mv-nv", "Volumen de la narración (0–1,5)", "narracionVolumen", 1, 0, 1.5, "0.05")}</div></details>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Crear video secuencial</button></div></div>`)
    : `<p class="nx-texto-2">Cuando haya escenas con imagen lista podrás unirlas aquí en un vídeo.</p>`;
  return tarjeta("Unir imágenes y crear video", `${aviso}${form}<p class="nx-pequeno" id="sq-animar">Para dar movimiento real a una sola escena usa «Animar escena» en su tarjeta (imagen → vídeo con IA).</p>`, 'id="video"');
}

async function vistaEditor(c: Ctx, s0: Secuencia, estado = 200) {
  const { s, trabajos } = await sincronizar(c, s0);
  const vivos = vivoDe(trabajos, ["secuencia-imagenes", "secuencia-mejora"]);
  const vivo = vivos.length > 0;
  const res = E.resumen(s);
  const pend = E.objetivosGenerar(s).length;
  const cap = capacidadIA(c);
  const guia = await camposGuia(c, s.guia, { aspecto: s.aspecto, estilo: s.estiloVisual });
  const flujo = estadoFlujo(s, { imagenes: vivoDe(trabajos, ["secuencia-imagenes"]).length > 0, mejora: vivoDe(trabajos, ["secuencia-mejora"]).length > 0, video: vivoDe(trabajos, ["secuencia-video"]).length > 0 }, trabajos.some((t) => t.tipo === "secuencia-video" && t.estado === "completado"));
  const flujoHtml = `<ol class="sq-flujo">${FLUJO_SECUENCIA.map((et) => `<li data-etapa-flujo="${et.id}"><strong>${esc(et.etiqueta)}</strong> ${insignia(flujo[et.id] === "hecha" ? "Hecha" : flujo[et.id] === "en-curso" ? "En curso" : flujo[et.id] === "manual" ? "Manual" : "Pendiente", flujo[et.id] === "hecha" ? "ok" : flujo[et.id] === "en-curso" ? "aviso" : "info")}<br><span class="nx-pequeno">${esc(et.descripcion)}</span></li>`).join("")}</ol>`;
  const btn = (accion: string, texto: string, o: Parameters<typeof botonAccion>[3] = {}) => botonAccion(c.v, url(s.id, accion), texto, o);
  const control = `<div class="sq-controles">
${formulario(c.v, url(s.id, "/generar"), `<div class="nx-fila"><label for="g-cal">Calidad<select id="g-cal" name="calidad">${opciones(CALIDADES, "Normal")}</select></label><button type="submit" class="nx-boton nx-boton--primario"${vivo || !pend ? ` disabled aria-disabled="true" title="${vivo ? "Hay un trabajo en curso." : "No hay escenas pendientes."}"` : ""}>Generar escenas pendientes (${pend})</button></div><p class="nx-pequeno">Se genera todo en Normal por defecto; una escena a la vez y cada imagen se guarda al terminar. Elegir Medio/Ultra aquí genera y mejora cada escena en el mismo trabajo.</p>`)}
<div class="nx-acciones">${btn("/pausar", "Pausar", { desactivado: vivo ? null : "No hay ningún trabajo en curso." })}${btn("/reanudar", "Reanudar", { clase: "nx-boton--primario", desactivado: vivo ? "Ya hay un trabajo en curso." : pend ? null : "No hay escenas pendientes que reanudar." })}</div>
${formulario(c.v, url(s.id, "/mejorar"), `<div class="nx-fila"><label class="sq-check"><input type="checkbox" name="incluirAprobadas"> Incluir también las escenas aprobadas (su versión original se conserva)</label><button type="submit" name="calidad" value="Ultra" class="nx-boton nx-boton--primario"${vivo || !res.conImagen ? ' disabled aria-disabled="true"' : ""}>Mejorar secuencia a Ultra</button><button type="submit" name="calidad" value="Medio" class="nx-boton"${vivo || !res.conImagen ? ' disabled aria-disabled="true"' : ""}>Mejorar a Medio</button></div><p class="nx-pequeno">Escala y refina con denoise bajo para conservar la composición; las escenas aprobadas no se tocan salvo que lo autorices.</p>`)}</div>`;
  const encabezado = `<div class="sq-resumen" role="status"><span>${res.total} escena(s)</span>${insignia(`${res.conImagen} con imagen`, "info")}${insignia(`${res.aprobada} aprobada(s)`, "ok")}${res.pendiente ? insignia(`${res.pendiente} pendiente(s)`, "info") : ""}${res.bloqueada ? insignia(`${res.bloqueada} bloqueada(s)`, "pendiente") : ""}${res.error ? insignia(`${res.error} con error`, "error") : ""}</div>`;
  const escenas = s.escenas.length ? `<div class="sq-rejilla" id="sq-escenas">${s.escenas.map((e) => tarjetaEscena(c, s, e, vivo)).join("")}</div>` : `<div class="nx-vacio-grande"><p>Todavía no hay escenas. Escribe el prompt general y pulsa «Planificar escenas».</p></div>`;
  const plan = formulario(c.v, url(s.id, "/planificar"), `<div class="nx-form"><label for="pg">Prompt general de la secuencia<textarea id="pg" name="prompt" maxlength="4000" rows="4" required>${esc(s.promptGeneral)}</textarea></label>
<div class="nx-fila"><label for="pc">Número de escenas (1–${MAX_ESCENAS})<input id="pc" name="cantidad" type="number" min="1" max="${MAX_ESCENAS}" value="${s.escenas.length || 7}"></label>
<label class="sq-check"><input type="checkbox" name="reemplazar"${s.escenas.length ? "" : " checked"}> Reemplazar los prompts de las escenas no aprobadas</label></div>
<p class="nx-pequeno">Con asistente local se le pide a él; sin asistente se usan reglas (se indica cuál). Las escenas aprobadas nunca se cambian. ${s.fuentePrompts ? `Último plan: ${esc(s.fuentePrompts)}.` : ""} ${s.avisoPlan ? esc(s.avisoPlan) : ""}</p>
<div class="nx-acciones"><button type="submit" class="nx-boton">Planificar escenas</button></div></div>`);
  const guiaForm = formulario(c.v, url(s.id, "/guia"), `<div class="nx-form"><label for="ti">Título<input id="ti" name="titulo" maxlength="120" value="${esc(s.titulo)}"></label>${guia}<p class="nx-pequeno">Texto fijo de la guía: ${esc(promptGuia(s.guia, s.estiloVisual) || "(vacío)")} · Bloqueos activos: ${esc(textoBloqueos(s.guia.bloqueos))}.</p><div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario"${vivo ? " disabled" : ""}>Guardar guía visual</button></div></div>`);
  const lista = trabajos.slice(0, 8).map(tarjetaTrabajo).join("");
  const acciones = `${btn("/continuar", "Continuar con una secuencia nueva", { clase: "nx-boton--fantasma" })}${btn("/proyecto", "Guardar en Mis proyectos", { clase: "nx-boton--fantasma" })}${btn("/eliminar", "Borrar secuencia", { clase: "nx-boton--peligro", confirmar: "¿Borrar la secuencia y TODOS los archivos de sus versiones? No se puede deshacer.", desactivado: vivo ? "Hay un trabajo en curso." : null })}`;
  const cuerpo = `${CSS_JS}${cap ? pendiente(cap, "Se puede generar igualmente: el trabajo queda pendiente de validación hasta que ComfyUI y un modelo estén listos. Lo ya guardado no se pierde.") : ""}
<p><a href="${BASE}">← Mis secuencias</a></p>
<div data-secuencia="${esc(s.id)}" data-version="${s.version}" data-vivo="${vivo ? "1" : "0"}">
${tarjeta(s.titulo, `${encabezado}${control}${vivo ? vivos.map(tarjetaTrabajo).join("") : ""}<div class="nx-acciones">${acciones}</div>`)}
${tarjeta("Planificación", plan)}${tarjeta("Escenas", escenas)}${seccionVideo(c, s)}
<details class="nx-tarjeta" open><summary><strong>Guía visual compartida</strong></summary>${guiaForm}</details>
${tarjeta("Trabajos de esta secuencia", lista || `<p class="nx-texto-2">Sin trabajos todavía.</p>`)}${tarjeta("Flujo de la secuencia", flujoHtml)}</div>`;
  return pagina(c.v, { titulo: "Secuencia cinematográfica", activa: "secuencia", cuerpo, estado });
}

async function vistaLista(c: Ctx, errores: string[] = [], estado = 200, previo: URLSearchParams | null = null) {
  const lista = await listar(c.s.datos, usuario(c).id);
  const g = guiaVacia();
  const guia = await camposGuia(c, g, { aspecto: previo?.get("aspecto") ?? "16:9", estilo: previo?.get("estilo") ?? "Auto" });
  const cap = capacidadIA(c);
  const err = errores.length ? `<ul class="nx-errores" role="alert">${errores.map((e) => `<li>${esc(e)}</li>`).join("")}</ul>` : "";
  const nueva = formulario(c.v, BASE, `<div class="nx-form"><label for="nt">Título<input id="nt" name="titulo" maxlength="120" value="${esc(previo?.get("titulo") ?? "")}" placeholder="p. ej. El faro"></label>
<label for="np">Prompt general de la secuencia<textarea id="np" name="prompt" maxlength="4000" rows="4" placeholder="Describe la historia o escribe una escena por línea (1., 2., … o separadas por «---»).">${esc(previo?.get("prompt") ?? "")}</textarea></label>
<div class="nx-fila"><label for="nc">Número de escenas (1–${MAX_ESCENAS})<input id="nc" name="cantidad" type="number" min="1" max="${MAX_ESCENAS}" value="${esc(previo?.get("cantidad") ?? "7")}"></label></div>
<fieldset><legend>Imágenes existentes que transformar a un estilo común (opcional; cada una será una escena)</legend>
<ul class="sq-chips" id="sq-bases"></ul><label for="sq-sub-base">Subir imágenes (varias)<input type="file" id="sq-sub-base" accept="image/png,image/jpeg,image/webp" multiple data-multi="base"></label><p class="nx-pequeno" id="sq-base-estado" role="status"></p></fieldset>
${guia}
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Crear secuencia</button></div></div>`);
  const filas = lista.length ? `<div class="nx-rejilla">${lista.map((s) => {
    const r = E.resumen(s), primera = s.escenas.find((e) => versionDeEscena(e));
    return `<article class="nx-tarjeta sq-item">${primera ? `<a href="${url(s.id)}"><img class="sq-miniatura" loading="lazy" src="${url(s.id, `/escena/${primera.id}/v/${versionDeEscena(primera)!.n}`)}" alt="Primera imagen de ${esc(s.titulo)}"></a>` : ""}<h3><a href="${url(s.id)}">${esc(s.titulo)}</a></h3><p class="nx-pequeno">${r.total} escena(s) · ${r.conImagen} con imagen · ${r.aprobada} aprobada(s) · ${esc(fecha(s.actualizada))}</p></article>`;
  }).join("")}</div>` : `<div class="nx-vacio-grande"><p>Todavía no tienes secuencias.</p></div>`;
  const cuerpo = `${CSS_JS}${cap ? pendiente(cap, "Puedes crear y planificar secuencias; generar las imágenes necesita ComfyUI y un modelo (queda pendiente de validación).") : ""}${err}<div class="nx-rejilla--2"><div>${tarjeta("Nueva secuencia", nueva)}</div><div>${tarjeta("Mis secuencias", filas)}</div></div>`;
  return pagina(c.v, { titulo: "Secuencia cinematográfica", activa: "secuencia", cuerpo, estado });
}

// ------------------------------------------------------------------ montaje (formulario → PlanMontaje)
async function planDeFormulario(c: Ctx, s: Secuencia, f: URLSearchParams) {
  const incluidas = s.escenas.filter((e) => f.get(`inc_${e.id}`) === "on");
  if (!incluidas.length) throw ex(400, "Elige al menos una escena para el vídeo.");
  const sin = incluidas.filter((e) => !versionDeEscena(e) || !["lista", "aprobada"].includes(e.estado));
  if (sin.length) throw ex(400, `Las escenas ${sin.map((e) => e.orden).join(", ")} aún no tienen imagen lista.`);
  const n = (k: string) => num(f, k);
  const opt = (k: string) => (Number.isNaN(n(k)) ? undefined : n(k));
  const plan: Record<string, unknown> = {
    escenas: incluidas.map((e) => ({ escenaId: e.id, ...(opt(`dur_${e.id}`) !== undefined ? { duracionS: opt(`dur_${e.id}`) } : {}) })),
    duracionGeneralS: Number.isNaN(n("duracionGeneral")) ? 3 : n("duracionGeneral"), ...(opt("duracionTotal") !== undefined ? { duracionTotalS: opt("duracionTotal") } : {}),
    transicion: val(f, "transicion", 20) || "fundido", transicionS: Number.isNaN(n("transicionS")) ? 0.6 : n("transicionS"), movimiento: val(f, "movimiento", 20) || "zoom",
    intensidadMovimiento: Number.isNaN(n("intensidad")) ? 0.5 : n("intensidad"), color: val(f, "color", 20) || "ninguno", vistaPrevia: f.get("vistaPrevia") === "on",
    resolucion: val(f, "resolucion", 10) || "1080p", aspecto: val(f, "aspectoVideo", 10) || "16:9", fps: Number(val(f, "fps", 4) || 30), motor: val(f, "motor", 10) || "auto",
  };
  const subs = incluidas.map((e) => ({ escenaId: e.id, texto: val(f, `sub_${e.id}`, 400) })).filter((x) => x.texto);
  if (subs.length) plan.subtitulos = subs;
  const audio = val(f, "audio", 64);
  if (audio) {
    await subidaPropia(c, audio, "audio");
    plan.audio = { subidaId: audio, inicioS: Number.isNaN(n("audioInicio")) ? 0 : n("audioInicio"), ...(opt("audioFin") !== undefined ? { finS: opt("audioFin") } : {}), volumen: Number.isNaN(n("audioVolumen")) ? 1 : n("audioVolumen"),
      fundidoEntradaS: Number.isNaN(n("fundidoEntrada")) ? 0 : n("fundidoEntrada"), fundidoSalidaS: Number.isNaN(n("fundidoSalida")) ? 0 : n("fundidoSalida"), cortesAlRitmo: f.get("cortesAlRitmo") === "on" };
  }
  const nar = val(f, "narracion", 64);
  if (nar) { await subidaPropia(c, nar, "audio"); plan.narracion = { subidaId: nar, volumen: Number.isNaN(n("narracionVolumen")) ? 1 : n("narracionVolumen") }; }
  return plan;
}

// ------------------------------------------------------------------ rutas
/** Gancho del asistente (borrador «secuencia-cinematografica» CONFIRMADO por el usuario): crea la secuencia con la guía y los prompts
 *  propuestos. Todo se revalida aquí; los personajes NO se importan del plan (el usuario los elige en el editor, solo de su biblioteca). */
async function crearDesdeAsistente(ctx: { s: { datos: string }; ownerId: string }, d: { titulo: string; prompt: string; guia: unknown; escenas: { orden: number; prompt: string }[] }): Promise<{ id: string }> {
  const g = (d.guia && typeof d.guia === "object" ? d.guia : {}) as Record<string, unknown>;
  const texto = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");
  const nueva = await crear(ctx.s.datos, ctx.ownerId, { titulo: texto(d.titulo, 120), promptGeneral: texto(d.prompt, 4000) });
  const escenas = (Array.isArray(d.escenas) ? d.escenas : []).filter((e) => e && typeof e.prompt === "string" && e.prompt.trim()).sort((a, b) => a.orden - b.orden).slice(0, 24);
  await modificar(ctx.s.datos, ctx.ownerId, nueva.id, (sec) => {
    sec.guia.estilo = texto(g.estilo, 600); sec.guia.iluminacion = texto(g.iluminacion, 600); sec.guia.direccion = texto(g.direccion, 600);
    sec.guia.paleta = (Array.isArray(g.paleta) ? g.paleta : []).filter((c): c is string => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 8);
    sec.guia.bloqueos = (Array.isArray(g.bloqueos) ? g.bloqueos : []).filter((b): b is Bloqueo => (BLOQUEOS as readonly string[]).includes(b as string));
    if (typeof g.semillaBase === "number" && Number.isSafeInteger(g.semillaBase) && g.semillaBase >= 0) sec.guia.semillaBase = g.semillaBase;
    for (const e of escenas) sec.escenas.push(E.escenaNueva(e.prompt.trim().slice(0, 2000)));
    E.renumerar(sec); sec.fuentePrompts = "asistente";
  });
  return { id: nueva.id };
}

export function registrar(r: Rutas) {
  AJUSTES_ASISTENTE.crearSecuencia = (ctx, d) => crearDesdeAsistente(ctx, d);
  r.get(BASE, (_p, c) => vistaLista(c));

  r.post(BASE, async (p, c) => {
    const f = await p.formulario();
    try {
      const guia = await guiaDeFormulario(c, f, null);
      const aspecto = aspectoDe(f), estilo = estiloDe(f);
      const prompt = val(f, "prompt"), cantidadPedida = num(f, "cantidad");
      const cantidad = Number.isNaN(cantidadPedida) ? 7 : cantidadPedida;
      if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_ESCENAS) throw ex(400, `El número de escenas debe estar entre 1 y ${MAX_ESCENAS}.`);
      const bases = [...new Set(f.getAll("base").map((x) => x.trim()).filter(Boolean))].slice(0, MAX_ESCENAS);
      for (const b of bases) await subidaPropia(c, b, "imagen");
      const n = bases.length || cantidad;
      const plan = prompt || bases.length ? await planificar({ promptGeneral: prompt || "Transformar cada imagen al estilo común de la secuencia", cantidad: n, guiaTexto: promptGuia(guia, estilo), chat: prompt ? await chatLocal(c) : null, senal: p.senal }) : { prompts: [], fuente: "reglas" as const, aviso: undefined };
      const prompts = bases.length && !prompt ? bases.map((_, i) => `Imagen ${i + 1} transformada al estilo común de la secuencia`) : plan.prompts;
      const escenas = prompts.map((pr, i) => E.escenaNueva(pr, bases[i] ? { base: { subidaId: bases[i], denoise: guia.denoiseTransformar ?? 0.6 } } : {}));
      escenas.forEach((e, i) => { e.orden = i + 1; });
      const s = await crear(c.s.datos, usuario(c).id, { titulo: val(f, "titulo", 120) || prompt.slice(0, 60) || "Secuencia sin título", promptGeneral: prompt, aspecto, estiloVisual: estilo, guia, escenas });
      if (prompts.length) await modificar(c.s.datos, s.ownerId, s.id, (x) => { x.fuentePrompts = plan.fuente; if (plan.aviso) x.avisoPlan = plan.aviso; });
      return volver(url(s.id), "ok", `Secuencia creada con ${escenas.length} escena(s)${plan.fuente === "asistente" ? " (prompts del asistente local)" : prompts.length ? " (prompts por reglas)" : ""}. Revisa los prompts y pulsa «Generar».`);
    } catch (e) {
      if (e instanceof ErrorHttp && e.estado === 400) return vistaLista(c, [e.message], 400, f);
      throw e;
    }
  });

  r.get(`${BASE}/:id`, async (p, c) => {
    const motivo = await danadaDe(c, p.params.id);
    if (motivo) return pagina(c.v, { titulo: "Secuencia dañada", activa: "secuencia", estado: 409, cuerpo: `<p><a href="${BASE}">← Secuencias</a></p>${tarjeta("Secuencia dañada", `<p role="alert">${esc(motivo)}</p><p class="nx-pequeno">Ni se ha borrado ni se ha reescrito nada: el archivo sigue tal cual en tu carpeta de datos.</p><div class="nx-acciones">${formulario(c.v, `${BASE}/${esc(p.params.id)}/eliminar`, `<button type="submit" class="nx-boton nx-boton--peligro">Borrar secuencia</button>`)}</div>`)}` });
    return vistaEditor(c, await propia(c, p.params.id));
  });
  r.get(`${BASE}/:id/estado`, async (p, c) => {
    const s = await propia(c, p.params.id);
    const { s: x, trabajos } = await sincronizar(c, s);
    return json({ version: x.version, vivo: vivoDe(trabajos, ["secuencia-imagenes", "secuencia-mejora", "secuencia-video"]).length > 0, escenas: x.escenas.map((e) => ({ id: e.id, estado: e.estado, texto: ESCENA_TEXTO[e.estado], version: e.versionActual, motivo: e.motivo ?? "" })) });
  });
  r.get(`${BASE}/:id/escena/:eid/v/:n`, async (p, c) => {
    const s = await propia(c, p.params.id);
    const e = s.escenas.find((x) => x.id === p.params.eid), n = Number(p.params.n);
    if (!e || !Number.isInteger(n)) throw ex(404, "Imagen no encontrada.");
    const v = await leerVersion(c.s.datos, s.ownerId, s.id, e, n);
    if (!v) throw ex(404, "Imagen no encontrada.");
    return binario(v.bytes, v.mime, { "content-disposition": `${p.query.get("descargar") === "1" ? "attachment" : "inline"}; filename="escena-${String(e.orden).padStart(2, "0")}-v${v.version.n}.${v.ext}"`, "cache-control": "private, max-age=300" });
  });

  // ---- secuencia
  r.post(`${BASE}/:id/guia`, async (p, c) => {
    const s = await propia(c, p.params.id), f = await p.formulario();
    await sinTrabajoVivo(c, s);
    const guia = await guiaDeFormulario(c, f, s.guia);
    const aspecto = aspectoDe(f), estilo = estiloDe(f);
    await modificar(c.s.datos, s.ownerId, s.id, (x) => { x.guia = guia; x.aspecto = aspecto; x.estiloVisual = estilo; x.titulo = val(f, "titulo", 120) || x.titulo; });
    return volver(url(s.id), "ok", "Guía visual guardada. Se aplica a las escenas que se generen a partir de ahora (las ya hechas no cambian).");
  });
  r.post(`${BASE}/:id/planificar`, async (p, c) => {
    const s = await propia(c, p.params.id), f = await p.formulario();
    const prompt = val(f, "prompt"), n = num(f, "cantidad");
    if (!prompt) throw ex(400, "Escribe el prompt general de la secuencia.");
    if (!Number.isInteger(n) || n < 1 || n > MAX_ESCENAS) throw ex(400, `El número de escenas debe estar entre 1 y ${MAX_ESCENAS}.`);
    if (s.escenas.length && f.get("reemplazar") !== "on") throw ex(409, "Ya hay escenas: marca «Reemplazar los prompts de las escenas no aprobadas» para volver a planificar.");
    await sinTrabajoVivo(c, s);
    const plan = await planificar({ promptGeneral: prompt, cantidad: n, guiaTexto: promptGuia(s.guia, s.estiloVisual), chat: await chatLocal(c), senal: p.senal });
    if (!plan.prompts.length) throw ex(400, plan.aviso ?? "No se pudo planificar.");
    const r2 = await modificar(c.s.datos, s.ownerId, s.id, (x) => { x.promptGeneral = prompt; const k = E.aplicarPlan(x, plan.prompts); x.fuentePrompts = plan.fuente; x.avisoPlan = plan.aviso ?? ""; return k; }).catch(e2h);
    return volver(url(s.id), plan.aviso ? "aviso" : "ok", `${r2?.resultado ?? 0} escena(s) planificada(s) ${plan.fuente === "asistente" ? "con el asistente local" : "con reglas"}. ${plan.aviso ?? ""}`.trim());
  });
  const encolarImagenes = async (c: Ctx, s: Secuencia, calidad: string, escenas?: string[], titulo = "generar") => {
    if (!esCalidad(calidad)) throw ex(400, "Calidad no válida.");
    await sinTrabajoVivo(c, s);
    if (!E.objetivosGenerar(s, escenas).length) throw ex(409, "No hay escenas pendientes que generar (las aprobadas no se regeneran).");
    const t = await c.s.trabajos.encolar(act(c).trabajos, { tipo: "secuencia-imagenes", titulo: `${s.titulo}: ${titulo}`.slice(0, 120), parametros: { secuenciaId: s.id, ...(escenas ? { escenas } : {}), calidad } }).catch((e) => { throw ex(400, (e as Error).message); });
    return t;
  };
  const generar = async (p: Parameters<Parameters<Rutas["post"]>[1]>[0], c: Ctx) => {
    const s = await propia(c, p.params.id), f = await p.formulario();
    const t = await encolarImagenes(c, s, calidadDe(f), undefined, "generar escenas");
    return volver(url(s.id), capacidadIA(c) ? "aviso" : "ok", avisoCola(c, `Trabajo ${t.id.slice(0, 8)} en cola.`));
  };
  r.post(`${BASE}/:id/generar`, generar);
  r.post(`${BASE}/:id/reanudar`, generar);
  r.post(`${BASE}/:id/pausar`, async (p, c) => {
    const s = await propia(c, p.params.id);
    const vivos = vivoDe(await trabajosDe(c, s.id), ["secuencia-imagenes", "secuencia-mejora"]);
    if (!vivos.length) throw ex(409, "No hay ningún trabajo en curso que pausar.");
    for (const t of vivos) await c.s.trabajos.cancelar(act(c).trabajos, t.id).catch(() => {});
    return volver(url(s.id), "ok", "Pausando: lo ya guardado se conserva y «Reanudar» continúa en la siguiente escena pendiente.");
  });
  r.post(`${BASE}/:id/mejorar`, async (p, c) => {
    const s = await propia(c, p.params.id), f = await p.formulario();
    const q = val(f, "calidad", 10);
    if (q !== "Medio" && q !== "Ultra") throw ex(400, "Mejorar admite Medio o Ultra.");
    await sinTrabajoVivo(c, s);
    if (!s.escenas.some((e) => versionDeEscena(e))) throw ex(409, "Aún no hay imágenes que mejorar.");
    const t = await c.s.trabajos.encolar(act(c).trabajos, { tipo: "secuencia-mejora", titulo: `${s.titulo}: mejorar a ${q}`.slice(0, 120), parametros: { secuenciaId: s.id, escenas: "todas", calidad: q, incluirAprobadas: f.get("incluirAprobadas") === "on" } }).catch((e) => { throw ex(400, (e as Error).message); });
    return volver(url(s.id), capacidadIA(c) ? "aviso" : "ok", avisoCola(c, `Mejora a ${q} en cola (${t.id.slice(0, 8)}); las versiones originales se conservan.`));
  });
  r.post(`${BASE}/:id/insertar`, async (p, c) => {
    const s = await propia(c, p.params.id), f = await p.formulario();
    const despues = val(f, "despues", 64);
    const res = await modificar(c.s.datos, s.ownerId, s.id, (x) => E.insertar(x, val(f, "prompt"), despues === "inicio" ? null : despues || undefined)).catch(e2h);
    return volver(url(s.id), "ok", `Escena ${res?.resultado.orden ?? ""} insertada.`);
  });
  r.post(`${BASE}/:id/montaje`, async (p, c) => {
    const s = await propia(c, p.params.id), f = await p.formulario();
    if (!puenteMontaje.validarPlan) throw ex(409, puenteMontaje.motivo ?? "El montaje de vídeo aún no está instalado.");
    const bruto = await planDeFormulario(c, s, f);
    const plan = v400(() => aplicarValidacion(puenteMontaje.validarPlan!, bruto));
    const t = await c.s.trabajos.encolar(act(c).trabajos, { tipo: "secuencia-video", titulo: `${s.titulo}: vídeo`.slice(0, 120), parametros: { secuenciaId: s.id, plan } }).catch((e) => { throw ex(400, (e as Error).message); });
    return volver(url(s.id), "ok", `Montaje en cola (${t.id.slice(0, 8)}). Aparecerá en «Trabajos de esta secuencia» y en Mis generaciones.`);
  });
  r.post(`${BASE}/:id/continuar`, async (p, c) => {
    const s = await propia(c, p.params.id);
    const aprobadas = s.escenas.filter((e) => e.estado === "aprobada" && versionDeEscena(e)).slice(-4);
    const identidad = s.guia.bloqueos.some((b) => ["identidad", "rostro", "vestimenta", "proporciones"].includes(b));
    const refs = [...s.guia.referencias];
    for (const e of aprobadas) {
      const v = (await leerVersion(c.s.datos, s.ownerId, s.id, e, versionDeEscena(e)!.n))!;
      // La escena aprobada pasa a ser una imagen SUBIDA del usuario (referencia de la secuencia nueva); la original no se toca.
      const sub = await c.s.subidas.guardar(usuario(c), `Escena ${e.orden} de ${s.titulo}.${v.ext}`, v.bytes, ["imagen"]);
      refs.push({ subidaId: sub.id, rol: identidad ? "personaje" : "estilo", nombre: `Escena ${e.orden} (${s.titulo.slice(0, 30)})` });
    }
    const guia = validarGuia({ ...s.guia, referencias: refs.slice(-8) });
    const nueva = await crear(c.s.datos, s.ownerId, { titulo: `${s.titulo} (continuación)`.slice(0, 120), aspecto: s.aspecto, estiloVisual: s.estiloVisual, guia, continuaDe: s.id });
    return volver(url(nueva.id), "ok", `Secuencia nueva creada: hereda la guía visual y ${aprobadas.length} escena(s) aprobada(s) como referencias. Escribe su prompt general y planifica.`);
  });
  r.post(`${BASE}/:id/proyecto`, async (p, c) => {
    const s = await propia(c, p.params.id);
    const ids = [...new Set((await trabajosDe(c, s.id)).filter((t) => t.estado === "completado" && t.elementoId).map((t) => t.elementoId!))];
    if (!ids.length) throw ex(409, "Aún no hay generaciones completadas de esta secuencia que vincular.");
    const el = await c.s.compartir.crear(act(c).compartir, { tipo: "proyecto", nombre: s.titulo.slice(0, 120), contenido: { descripcion: `Secuencia cinematográfica: ${s.promptGeneral.slice(0, 3000)}`, vinculados: ids.slice(0, 200) } });
    return volver(`/proyectos/${encodeURIComponent(el.id)}`, "ok", "Proyecto creado con las generaciones de la secuencia.");
  });
  r.post(`${BASE}/:id/eliminar`, async (p, c) => {
    // Una secuencia dañada también se puede borrar (orden expresa de la persona); nunca se reescribe.
    const s = (await danadaDe(c, p.params.id)) ? ({ id: p.params.id, ownerId: usuario(c).id } as Secuencia) : await propia(c, p.params.id);
    await sinTrabajoVivo(c, s, TIPOS_JOB);
    await eliminarSecuencia(c.s.datos, s.ownerId, s.id);
    return volver(BASE, "ok", "Secuencia borrada con todos los archivos de sus versiones.");
  });

  // ---- escena
  const escena = (accion: string, f: (s: Secuencia, e: Escena, p: Parameters<Parameters<Rutas["post"]>[1]>[0], c: Ctx, form: URLSearchParams) => Promise<{ tipo?: "ok" | "aviso"; texto: string }>) =>
    r.post(`${BASE}/:id/escena/:eid/${accion}`, async (p, c) => {
      const s = await propia(c, p.params.id);
      const e = s.escenas.find((x) => x.id === p.params.eid);
      if (!e) throw ex(404, "Escena no encontrada.");
      const res = await f(s, e, p, c, await p.formulario());
      return volver(`${url(s.id)}#escena-${encodeURIComponent(e.id)}`, res.tipo ?? "ok", res.texto);
    });
  escena("aprobar", async (s, e, _p, c) => { await modificar(c.s.datos, s.ownerId, s.id, (x) => E.aprobar(x, e.id, true)).catch(e2h); return { texto: `Escena ${e.orden} aprobada: no se regenerará ni se modificará al regenerar otras.` }; });
  escena("desaprobar", async (s, e, _p, c) => { await modificar(c.s.datos, s.ownerId, s.id, (x) => E.aprobar(x, e.id, false)).catch(e2h); return { texto: `Escena ${e.orden}: aprobación quitada.` }; });
  escena("prompt", async (s, e, _p, c, f) => { await modificar(c.s.datos, s.ownerId, s.id, (x) => E.fijarPrompt(x, e.id, f.get("prompt") ?? "")).catch(e2h); return { texto: `Prompt de la escena ${e.orden} guardado. Pulsa «Regenerar» para aplicarlo.` }; });
  escena("regenerar", async (s, e, _p, c, f) => {
    if (e.estado === "aprobada" && f.get("autorizo") !== "on") throw ex(409, "La escena está aprobada: hace falta tu autorización explícita para regenerarla.");
    await sinTrabajoVivo(c, s);
    if (e.estado === "aprobada") await modificar(c.s.datos, s.ownerId, s.id, (x) => E.aprobar(x, e.id, false)).catch(e2h); // la autorización quita la aprobación; la versión actual queda en el historial
    const t = await encolarImagenes(c, await propia(c, s.id), calidadDe(f), [e.id], `regenerar escena ${e.orden}`);
    return { tipo: capacidadIA(c) ? "aviso" : "ok", texto: avisoCola(c, `Regenerando la escena ${e.orden} (${t.id.slice(0, 8)}); las demás no se tocan.`) };
  });
  escena("mejorar", async (s, e, _p, c, f) => {
    const q = val(f, "calidad", 10);
    if (q !== "Medio" && q !== "Ultra") throw ex(400, "Mejorar admite Medio o Ultra.");
    if (!versionDeEscena(e)) throw ex(409, "Primero genera la imagen de esta escena.");
    await sinTrabajoVivo(c, s);
    const t = await c.s.trabajos.encolar(act(c).trabajos, { tipo: "secuencia-mejora", titulo: `${s.titulo}: escena ${e.orden} a ${q}`.slice(0, 120), parametros: { secuenciaId: s.id, escenas: [e.id], calidad: q, incluirAprobadas: true } }).catch((x) => { throw ex(400, (x as Error).message); });
    return { tipo: capacidadIA(c) ? "aviso" : "ok", texto: avisoCola(c, `Mejora de la escena ${e.orden} a ${q} en cola (${t.id.slice(0, 8)}); la versión original se conserva.`) };
  });
  escena("animar", async (s, e, _p, c, f) => {
    const v = versionDeEscena(e);
    if (!v) throw ex(409, "Primero genera la imagen de esta escena.");
    const duracion = num(f, "duracion");
    const params = v400(() => validarCrear({ prompt: val(f, "prompt", 2000), duracion: Number.isNaN(duracion) ? 4 : duracion, calidad: Number(val(f, "calidadVideo", 5) || 480), fps: 24, estilo: "Auto", memoria: "medio",
      imagenInicial: { tipo: "secuencia", secuenciaId: s.id, escenaId: e.id, version: v.n } }));
    if (params.duracion > 10) throw ex(400, "Para animar una escena la duración máxima es 10 s.");
    const t = await c.s.trabajos.encolar(act(c).trabajos, { tipo: "crear-video", titulo: `${s.titulo}: animar escena ${e.orden}`.slice(0, 100), parametros: params }).catch((x) => { throw ex(400, (x as Error).message); });
    const cap = c.v.capacidades["crear-video"] ?? null;
    return { tipo: cap ? "aviso" : "ok", texto: `Animación de la escena ${e.orden} en cola (${t.id.slice(0, 8)}).${cap ? " Queda pendiente de validación: ComfyUI o el modelo de vídeo no están disponibles ahora." : ""} El resultado aparecerá en «Trabajos de esta secuencia» y en Mis generaciones.` };
  });
  escena("mover", async (s, e, _p, c, f) => {
    const d = val(f, "destino", 10);
    const destino = d === "arriba" || d === "abajo" ? d : Number(d);
    await modificar(c.s.datos, s.ownerId, s.id, (x) => E.mover(x, e.id, destino as never)).catch(e2h);
    return { texto: `Escena ${e.orden} movida.` };
  });
  escena("duplicar", async (s, e, _p, c) => {
    const r2 = await modificar(c.s.datos, s.ownerId, s.id, (x) => { const n = E.insertar(x, E.promptEfectivo(e), e.id, { referencias: e.referencias, ...(e.base ? { base: e.base } : {}) }); return n; }).catch(e2h);
    const v = versionDeEscena(e), nueva = r2!.resultado;
    if (v) {
      const l = await leerVersion(c.s.datos, s.ownerId, s.id, e, v.n);
      if (l) await agregarVersion(c.s.datos, s.ownerId, s.id, nueva.id, l.bytes, { calidad: v.calidad, origen: v.origen, semilla: v.semilla, modelo: v.modelo, loras: v.loras, notas: [`Duplicada de la escena ${e.orden} (v${v.n}).`, ...v.notas], ancho: v.ancho, alto: v.alto }, (x) => { E.fijarEstado(x, "lista"); });
    }
    return { texto: `Escena ${e.orden} duplicada.` };
  });
  escena("reemplazar", async (s, e, _p, c, f) => {
    const id = val(f, "subida", 64);
    if (!id) throw ex(400, "Sube primero la imagen que reemplaza a la escena.");
    const sub = await subidaPropia(c, id, "imagen");
    const bytes = new Uint8Array(await readFile(await c.s.subidas.ruta(act(c).trabajos, sub.id)));
    const v = await agregarVersion(c.s.datos, s.ownerId, s.id, e.id, bytes, { calidad: "Normal", origen: "subida", semilla: 0, modelo: null, loras: [], notas: [`Imagen subida por el usuario (${sub.nombre}).`] }, (x) => { E.fijarEstado(x, "lista"); });
    if (!v) throw ex(404, "Escena no encontrada.");
    return { texto: `Escena ${e.orden} reemplazada por tu imagen (versión v${v.n}; la anterior queda en el historial y la aprobación, si la había, se quita).` };
  });
  escena("usar", async (s, e, _p, c, f) => {
    const n = Number(val(f, "n", 6));
    await modificar(c.s.datos, s.ownerId, s.id, (x) => { const y = E.buscar(x, e.id); if (!y.versiones.some((v) => v.n === n)) throw new E.ErrorEscena("no_encontrado", "Versión no encontrada."); y.versionActual = n; if (y.estado === "aprobada") y.estado = "lista"; }).catch(e2h);
    return { texto: `La escena ${e.orden} usa ahora la versión v${n}.` };
  });
  escena("eliminar", async (s, e, _p, c) => { await modificar(c.s.datos, s.ownerId, s.id, (x) => E.eliminar(x, e.id)).catch(e2h); return { texto: `Escena ${e.orden} quitada de la secuencia (sus archivos se conservan hasta que borres la secuencia).` }; });
  escena("referencia", async (s, e, _p, c, f) => {
    const sub = val(f, "subida", 64), otra = val(f, "escena", 64), rol = val(f, "rol", 12);
    if (!(ROLES_REFERENCIA as readonly string[]).includes(rol)) throw ex(400, "El papel de la referencia no es válido.");
    if (!sub && !otra) throw ex(400, "Sube una imagen o elige otra escena como referencia.");
    if (sub) await subidaPropia(c, sub, "imagen");
    if (otra && !s.escenas.some((x) => x.id === otra && x.id !== e.id)) throw ex(400, "La escena elegida como referencia no existe.");
    await modificar(c.s.datos, s.ownerId, s.id, (x) => { const y = E.buscar(x, e.id); E.fijarReferencias(x, e.id, [...y.referencias, sub ? { tipo: "subida" as const, id: sub, rol: rol as RolReferencia } : { tipo: "escena" as const, id: otra, rol: rol as RolReferencia }]); }).catch(e2h);
    return { texto: `Referencia añadida a la escena ${e.orden}.` };
  });
  escena("quitar-referencia", async (s, e, _p, c, f) => {
    const i = Number(val(f, "i", 3));
    await modificar(c.s.datos, s.ownerId, s.id, (x) => { const y = E.buscar(x, e.id); E.fijarReferencias(x, e.id, y.referencias.filter((_, k) => k !== i)); }).catch(e2h);
    return { texto: "Referencia quitada." };
  });
}
