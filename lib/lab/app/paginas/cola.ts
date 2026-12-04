// Aplicación de laboratorio — «Cola de generación» y rutas compartidas de la cola (API de trabajos, eventos en vivo y salidas).
// Qué hace: lista los trabajos REALES de la cola persistente (estado, progreso en vivo, motivo de «pendiente de validación»,
// cancelar, reintentar, eliminar, ver/descargar salidas). Rutas que usan otras pantallas: GET /api/trabajos, /api/trabajos/:id,
// /api/trabajos/eventos (SSE) y /salidas/:trabajoId/:nombre (binario con mime, Range para vídeo, ?descargar=1).
// Permisos: cada persona solo ve sus trabajos (la administración puede ver todos); lo ajeno responde «no encontrado».
// Sin verificar: progreso en navegador real (solo se prueba el flujo SSE por fetch) y vídeos grandes (Range lee solo el tramo).
import { esc, eventos, html, json, type Peticion, type Respuesta } from "../nucleo/http.ts";
import { botonAccion, fecha, insignia, pagina, pendiente } from "../nucleo/plantilla.ts";
import type { EventoTrabajo, EstadoTrabajo, TrabajoFila } from "../nucleo/trabajos.ts";
import { actores, volver, type Rutas } from "../servidor.ts";
import { servirArchivo } from "../nucleo/archivo.ts";
import { ARCHIVO_INFORME, cargarVistaCalidad, type VistaCalidad } from "../ejecutores/calidad.ts";
import { cargarVistaEtapas, type VistaEtapas } from "../ejecutores/genjutsu-etapas.ts";
export { servirArchivo };

export const ESTADO_TEXTO: Record<EstadoTrabajo, string> = {
  "en-cola": "En cola", ejecutando: "Ejecutando", completado: "Completado", fallido: "Fallido", cancelado: "Cancelado", "pendiente-validacion": "Pendiente de validación",
};
const TIPO_INSIGNIA: Record<EstadoTrabajo, "ok" | "aviso" | "error" | "pendiente" | "info"> = {
  "en-cola": "info", ejecutando: "aviso", completado: "ok", fallido: "error", cancelado: "info", "pendiente-validacion": "pendiente",
};
const TERMINADOS: EstadoTrabajo[] = ["completado", "fallido", "cancelado", "pendiente-validacion"];
const LATIDO_MS = 20_000;

export const estadoTexto = (e: string) => ESTADO_TEXTO[e as EstadoTrabajo] ?? e;

const vistaTrabajo = (t: TrabajoFila) => ({
  id: t.id, ownerId: t.ownerId, tipo: t.tipo, titulo: t.titulo, estado: t.estado, estadoTexto: estadoTexto(t.estado),
  progreso: t.progreso, etapa: t.etapa, mensaje: t.mensaje, intentos: t.intentos, queuedAt: t.queuedAt, iniciadoEn: t.iniciadoEn,
  terminadoEn: t.terminadoEn, elementoId: t.elementoId, eta: t.eta ?? null, decision: t.decision ?? null,
  salidas: t.salidas.map((s) => ({ ...s, url: `/salidas/${encodeURIComponent(t.id)}/${encodeURIComponent(s.nombre)}` })),
});

/** Flujo SSE: eventos de los trabajos del usuario (todos si es admin), latido cada 20 s, se desuscribe al cerrar. */
async function* flujo(p: Peticion, suscribir: (f: (e: EventoTrabajo) => void) => () => void, quien: { id: string; admin: boolean }): AsyncGenerator<string> {
  const pendientes: EventoTrabajo[] = [];
  let despertar: (() => void) | null = null;
  const llamar = () => { const d = despertar; despertar = null; d?.(); };
  const baja = suscribir((e) => { if (quien.admin || e.ownerId === quien.id) { pendientes.push(e); llamar(); } });
  p.senal.addEventListener("abort", llamar);
  try {
    yield ": conectado\n\n";
    while (!p.senal.aborted) {
      if (!pendientes.length) {
        let temporizador: ReturnType<typeof setTimeout> | undefined;
        await new Promise<void>((ok) => { despertar = ok; temporizador = setTimeout(ok, LATIDO_MS); });
        clearTimeout(temporizador);
        if (p.senal.aborted) break;
        if (!pendientes.length) { yield ": latido\n\n"; continue; }
      }
      const e = pendientes.shift()!;
      yield `data: ${JSON.stringify({ id: e.id, estado: e.estado, estadoTexto: estadoTexto(e.estado), progreso: e.progreso, etapa: e.etapa, mensaje: e.mensaje })}\n\n`;
    }
  } finally {
    baja();
    p.senal.removeEventListener("abort", llamar);
  }
}

const DECISION_TEXTO: Record<VistaCalidad["accion"], string> = {
  aceptar: "Aceptado", "reintentar-tramo": "Reintento propuesto: solo el tramo afectado", "reintentar-etapa": "Reintento propuesto: la etapa afectada", "revision-usuario": "Requiere tu revisión",
};
/** Resumen del informe de calidad (solo para su dueño; sin rutas: la vista ya viene acotada). */
function tarjetaCalidad(q: VistaCalidad): string {
  const no = q.noEvaluados.length ? `<p class="nx-pequeno">No evaluado (requiere modelo): ${q.noEvaluados.map((n) => esc(n.etiqueta)).join(", ")}.</p>` : "";
  const mejor = q.mejor ? `<p class="nx-pequeno">Mejor intento: nº ${q.mejor.numero} (${q.mejor.puntuacion}/100) · intentos: ${q.intentos}${q.limite !== null ? ` de ${q.limite + 1} posibles` : ""}.</p>` : "";
  return `<div class="cola-calidad nx-pendiente" role="status" data-calidad="${esc(q.accion)}"><strong>Calidad: ${esc(DECISION_TEXTO[q.accion])}.</strong> ${esc(q.motivo)}${mejor}${no}</div>`;
}

const ARCHIVO_ETAPAS = "estado-etapas.json";
/** Resumen de las etapas de GENJUTSU (solo para su dueño; sin rutas internas: la vista ya viene acotada). Las bloqueadas NO son un fallo del trabajo. */
function tarjetaEtapas(q: VistaEtapas): string {
  // Un error de las etapas (manifiesto dañado, disco…) se muestra aparte: no es una «etapa bloqueada».
  const motivo = q.error ? `<p class="nx-pequeno">${esc(q.error)}</p>` : q.motivoBloqueo ? `<p class="nx-pequeno">Primera etapa bloqueada: ${esc(q.motivoBloqueo)}</p>` : "";
  return `<div class="cola-etapas nx-pendiente" role="status" data-etapas="${q.error ? "error" : q.bloqueadas ? "bloqueadas" : q.fallidas ? "fallidas" : "completas"}"><strong>Etapas de GENJUTSU: ${q.completadas} completada(s), ${q.bloqueadas} bloqueada(s)${q.fallidas ? `, ${q.fallidas} fallida(s)` : ""}${q.sinEjecutar ? `, ${q.sinEjecutar} sin ejecutar` : ""} de ${q.total}.</strong> El vídeo ya está generado con tu flujo de ComfyUI; estas etapas son información adicional y las bloqueadas necesitan un motor que aún no está disponible (no se simulan).${motivo}</div>`;
}

function filaTrabajo(t: TrabajoFila, extra: { v: Parameters<typeof botonAccion>[0]; mostrarDueno: string | null; calidad?: VistaCalidad | null; etapas?: VistaEtapas | null }): string {
  const { v } = extra;
  const vivo = !TERMINADOS.includes(t.estado);
  const pct = t.progreso === null ? 0 : Math.round(t.progreso * 100);
  const salidas = t.salidas.map((s) => {
    const u = `/salidas/${encodeURIComponent(t.id)}/${encodeURIComponent(s.nombre)}`;
    return `<a href="${esc(u)}" target="_blank" rel="noopener">Ver ${esc(s.nombre)}</a> · <a href="${esc(u)}?descargar=1">Descargar</a>`;
  }).join("<br>");
  const acciones = [
    ["en-cola", "ejecutando", "pendiente-validacion"].includes(t.estado) ? botonAccion(v, `/cola/${encodeURIComponent(t.id)}/cancelar`, "Cancelar", { clase: "nx-boton--pequeno", confirmar: "¿Cancelar este trabajo?" }) : "",
    ["fallido", "cancelado", "pendiente-validacion"].includes(t.estado) ? botonAccion(v, `/cola/${encodeURIComponent(t.id)}/reintentar`, "Reintentar (continúa desde la última etapa válida)", { clase: "nx-boton--pequeno" }) : "",
    ["fallido", "cancelado", "pendiente-validacion"].includes(t.estado) ? botonAccion(v, `/cola/${encodeURIComponent(t.id)}/reiniciar`, "Reiniciar desde cero (borra el progreso guardado)", { clase: "nx-boton--pequeno nx-boton--peligro", confirmar: "¿Reiniciar desde cero? Se borra todo el progreso guardado de este trabajo (etapas e intermedios) y se repite entero." }) : "",
    t.estado !== "ejecutando" ? botonAccion(v, `/cola/${encodeURIComponent(t.id)}/eliminar`, "Eliminar", { clase: "nx-boton--pequeno nx-boton--peligro", confirmar: "¿Eliminar este trabajo y sus archivos de salida? Si ya está en «Mis generaciones», sus archivos dejarán de verse." }) : "",
    t.elementoId ? `<a class="nx-boton nx-boton--pequeno nx-boton--fantasma" href="/biblioteca/${encodeURIComponent(t.elementoId)}">Ver en Mis generaciones</a>` : "",
  ].filter(Boolean).join(" ");
  return `<article class="cola-trabajo nx-tarjeta" data-trabajo="${esc(t.id)}"${vivo ? " data-recargar" : ""} aria-label="${esc(t.titulo)}">
<header class="cola-trabajo__cab"><h2>${esc(t.titulo)}</h2><span class="cola-estado">${insignia(estadoTexto(t.estado), TIPO_INSIGNIA[t.estado]).replace("<span ", `<span data-estado `)}</span></header>
<p class="nx-pequeno nx-texto-2">${esc(t.tipo)} · puesto en cola ${esc(fecha(t.queuedAt))}${t.terminadoEn ? ` · terminó ${esc(fecha(t.terminadoEn))}` : ""}${extra.mostrarDueno ? ` · de ${esc(extra.mostrarDueno)}` : ""}${t.intentos ? ` · intentos: ${t.intentos}` : ""}</p>
<div class="cola-barra" role="progressbar" aria-label="Progreso de ${esc(t.titulo)}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><span data-barra style="width:${pct}%"></span></div>
<p class="nx-pequeno" data-etapa>${esc(t.etapa ?? "")}</p>
${t.estado === "ejecutando" && t.eta ? `<p class="nx-pequeno nx-texto-2" data-eta>${esc(t.eta)}</p>` : ""}
<p class="nx-pequeno cola-mensaje" data-mensaje>${esc(t.mensaje ?? "")}</p>
${t.estado === "pendiente-validacion" && t.decision ? `<div class="nx-pendiente" role="status"><strong>Requiere tu decisión.</strong> ${esc(t.decision.motivo)}<ul>${t.decision.opciones.map((o) => `<li>${esc(o.label)}</li>`).join("")}</ul><p class="nx-pequeno">El trabajo no se reintenta solo ni baja la calidad sin que tú lo confirmes. Cierra otras aplicaciones y pulsa «Reintentar», o cancélalo.</p></div>`
      : t.estado === "pendiente-validacion" ? pendiente(t.mensaje ?? "El ejecutor de este tipo de trabajo no está disponible.", "El trabajo se conserva; reinténtalo cuando el motor esté listo.") : ""}
${extra.calidad ? tarjetaCalidad(extra.calidad) : ""}
${extra.etapas ? tarjetaEtapas(extra.etapas) : ""}
${salidas ? `<p class="cola-salidas">${salidas}</p>` : ""}
<div class="nx-acciones">${acciones}</div></article>`;
}

export function registrar(r: Rutas) {
  r.get("/cola", async (p, c) => {
    const u = c.v.usuario!;
    const todos = u.rol === "admin" && p.query.get("todos") === "1";
    const lista = await c.s.trabajos.listar(actores(u).trabajos, { todos });
    const nombres = new Map((await c.s.sesiones.listar()).map((x) => [x.id, x.nombre]));
    const disp = await c.s.trabajos.disponibilidad();
    const noDisp = Object.entries(disp).filter(([, m]) => m);
    const interruptor = u.rol === "admin"
      ? `<a class="nx-boton nx-boton--fantasma" href="${todos ? "/cola" : "/cola?todos=1"}" ${todos ? 'aria-pressed="true"' : 'aria-pressed="false"'}>${todos ? "Ver solo los míos" : "Ver los de todos"}</a>` : "";
    const aviso = noDisp.length
      ? `<details class="nx-tarjeta cola-motor"><summary>Tipos de trabajo no disponibles ahora (${noDisp.length})</summary>${noDisp.map(([k, m]) => `<div class="nx-pendiente" role="status"><strong>${esc(k)}</strong>: ${esc(m)}</div>`).join("")}<p class="nx-pequeno nx-texto-2">Esos trabajos quedan «pendientes de validación», sin simular resultados.</p></details>` : "";
    // Informe de calidad: solo el del dueño (también para la administración: los ajenos no se abren).
    const calidades = new Map<string, VistaCalidad>();
    for (const t of lista) {
      if (t.ownerId !== u.id || t.estado !== "completado" || !t.salidas.some((s) => s.nombre === ARCHIVO_INFORME)) continue;
      const q = await c.s.trabajos.rutaSalida(actores(u).trabajos, t.id, ARCHIVO_INFORME).then((r) => cargarVistaCalidad(r.ruta), () => null);
      if (q) calidades.set(t.id, q);
    }
    const etapas = new Map<string, VistaEtapas>();
    for (const t of lista) {
      if (t.ownerId !== u.id || t.tipo !== "genjutsu" || t.estado !== "completado" || !t.salidas.some((s) => s.nombre === ARCHIVO_ETAPAS)) continue;
      const q = await c.s.trabajos.rutaSalida(actores(u).trabajos, t.id, ARCHIVO_ETAPAS).then((r) => cargarVistaEtapas(r.ruta), () => null);
      if (q) etapas.set(t.id, q);
    }
    const cuerpo = `<link rel="stylesheet" href="/estatico/cola.css"><script src="/estatico/cola.js" defer></script>
${aviso}${lista.length ? `<div class="cola-lista">${lista.map((t) => filaTrabajo(t, { v: c.v, mostrarDueno: todos && t.ownerId !== u.id ? nombres.get(t.ownerId) ?? t.ownerId : null, calidad: calidades.get(t.id) ?? null, etapas: etapas.get(t.id) ?? null })).join("")}</div>`
      : `<div class="nx-vacio-grande"><p>No hay trabajos en la cola.</p><p class="nx-pequeno nx-texto-2">Los trabajos que lances desde Imagen, Vídeo, Genjutsu o Motion aparecerán aquí.</p></div>`}`;
    return pagina(c.v, { titulo: "Cola de generación", activa: "cola", cuerpo, acciones: interruptor });
  });

  const accion = (nombre: "cancelar" | "reintentar" | "reiniciar" | "eliminar", ok: string) =>
    r.post(`/cola/:id/${nombre}`, async (p, c) => {
      await c.s.trabajos[nombre](actores(c.v.usuario!).trabajos, p.params.id);
      return volver("/cola", "ok", ok);
    });
  accion("cancelar", "Trabajo cancelado.");
  accion("reintentar", "El trabajo volvió a la cola.");
  accion("reiniciar", "El trabajo se reinició desde cero y volvió a la cola.");
  accion("eliminar", "Trabajo eliminado.");

  // API (el orden importa: «eventos» antes de «:id»).
  r.get("/api/trabajos/eventos", (p, c) => {
    const u = c.v.usuario!;
    return eventos(flujo(p, (f) => c.s.trabajos.suscribir(f), { id: u.id, admin: u.rol === "admin" }));
  });
  r.get("/api/trabajos", async (p, c) => {
    const u = c.v.usuario!;
    const lista = await c.s.trabajos.listar(actores(u).trabajos, { todos: u.rol === "admin" && p.query.get("todos") === "1" });
    return json(lista.map(vistaTrabajo));
  });
  r.get("/api/trabajos/:id", async (p, c) => json(vistaTrabajo(await c.s.trabajos.obtener(actores(c.v.usuario!).trabajos, p.params.id))));
  r.get("/salidas/:trabajoId/:nombre", async (p, c) => {
    const { ruta, mime } = await c.s.trabajos.rutaSalida(actores(c.v.usuario!).trabajos, p.params.trabajoId, p.params.nombre);
    const resp = await servirArchivo(p, ruta, mime, p.params.nombre);
    return resp.estado === 404 ? html("No encontrado", 404) : resp;
  });
}
