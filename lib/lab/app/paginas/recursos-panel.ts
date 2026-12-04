// Aplicación de laboratorio — panel de recursos (partes de /recursos y /configuracion que usa paginas/sistema.ts).
// Qué hace: junta el supervisor de sensores (recursos/sensores.ts), el historial acotado (recursos/historial-rendimiento.ts), el gestor
//   de recursos (`s.gestorRecursos`, de forma tolerante: si no existe se dice «no disponible»), la limpieza (mantenimiento/limpieza.ts) y el
//   perfil del hardware detectado (recursos/perfiles.ts) en tarjetas HTML y en JSON. Todo el detalle es SOLO de administración.
//   «Liberar» solo se ofrece (y solo se acepta) para motores cargados SIN trabajos activos; el gestor es quien vuelve a comprobarlo.
//   Sin JavaScript se ve el estado completo; recursos.js solo refresca el bloque `#rec-vivo`.
// Persistencia propia: `<datos>/recursos-panel.json` (limpieza y umbrales) y `<datos>/rendimiento.json` (historial acotado).
// Falta verificar: lecturas reales (nvidia-smi, sensores de CPU) y el gestor real en el PC con Windows y la RTX 5070 Ti.
import { readFile, statfs as statfsNode } from "node:fs/promises";
import { join } from "node:path";
import { esc } from "../nucleo/http.ts";
import { botonAccion, fecha, formulario, insignia, tarjeta } from "../nucleo/plantilla.ts";
import { escribirAtomico } from "../nucleo/almacen.ts";
import { actores, type Ctx } from "../servidor.ts";
import { runnerNodo } from "../nucleo/recursos.ts";
import type { StatFs } from "../../recursos/hardware.ts";
import { buildSnapshot } from "../../recursos/snapshot.ts";
import { perfilHardware, proyeccionAmpliacion } from "../../recursos/perfiles.ts";
import { CLAVES_UMBRALES, crearSupervisor, type DepsSupervisor, estadoGestor, obtenerGestor, umbralesPara, type EstadoGestor, type LecturaSensores, type MotorGestor, type Supervisor } from "../../recursos/sensores.ts";
import { crearHistorial, type HistorialRendimiento } from "../../recursos/historial-rendimiento.ts";
import { CONFIG_LIMPIEZA_POR_DEFECTO, ejecutarLimpieza, planificarLimpieza, validarConfigLimpieza, type ConfigLimpieza, type DepsLimpieza, type PlanLimpieza } from "../../mantenimiento/limpieza.ts";

export type AjustesPanel = { limpieza: ConfigLimpieza; umbrales: Record<string, number> };
type EstadoPanel = { sup: Supervisor; hist: HistorialRendimiento; ajustes: AjustesPanel; cargado: Promise<void>; ultima: { en: number; l: LecturaSensores } | null; erroresRecientes: () => Promise<{ en: number | null; texto: string }[]> };
const estados = new WeakMap<object, EstadoPanel>();
const CACHE_LECTURA_MS = 2000;

const archivoAjustes = (datos: string) => join(datos, "recursos-panel.json");
async function cargarAjustes(datos: string): Promise<AjustesPanel> {
  const a: AjustesPanel = { limpieza: { ...CONFIG_LIMPIEZA_POR_DEFECTO }, umbrales: {} };
  try {
    const j = JSON.parse(await readFile(archivoAjustes(datos), "utf8")) as Partial<AjustesPanel>;
    a.limpieza = validarConfigLimpieza(j.limpieza ?? {}).config;
    if (j.umbrales && typeof j.umbrales === "object") for (const k of CLAVES_UMBRALES) { const v = (j.umbrales as Record<string, unknown>)[k]; if (typeof v === "number" && Number.isFinite(v)) a.umbrales[k] = v; }
  } catch { /* sin archivo o dañado: valores por defecto */ }
  return a;
}
export async function guardarAjustesPanel(c: Ctx, cambios: Partial<AjustesPanel>): Promise<AjustesPanel> {
  const e = estadoPanel(c);
  await e.cargado;
  if (cambios.limpieza) e.ajustes.limpieza = cambios.limpieza;
  if (cambios.umbrales) e.ajustes.umbrales = cambios.umbrales;
  await escribirAtomico(archivoAjustes(c.s.datos), JSON.stringify(e.ajustes, null, 2));
  e.ultima = null;
  return e.ajustes;
}

const RE_MEMORIA_TRABAJO = /out of memory|\boom\b|memoria|vram/i;
export function estadoPanel(c: Ctx): EstadoPanel {
  const s = c.s;
  let e = estados.get(s);
  if (e) return e;
  const datos = s.datos;
  const actor = () => c.v.usuario ? actores(c.v.usuario).trabajos : null;
  const ajustes: AjustesPanel = { limpieza: { ...CONFIG_LIMPIEZA_POR_DEFECTO }, umbrales: {} };
  const hist = crearHistorial({ leer: () => readFile(join(datos, "rendimiento.json"), "utf8").catch(() => null), escribir: (t) => escribirAtomico(join(datos, "rendimiento.json"), t) });
  const erroresRecientes = async () => {
    const a = actor();
    if (!a) return [];
    const t = await s.trabajos.listar(a, { todos: true }).catch(() => []);
    return t.filter((x) => x.estado === "fallido" && RE_MEMORIA_TRABAJO.test(x.mensaje ?? "")).slice(-3).map((x) => ({ en: x.terminadoEn ? Date.parse(x.terminadoEn) : null, texto: `${x.titulo}: ${x.mensaje}`.slice(0, 240) }));
  };
  // Gancho de pruebas/integración: `s.panelRecursosDeps` sustituye lectores (runner, statfs, sistema, sensores) antes del primer uso.
  const sup = crearSupervisor({
    runner: runnerNodo, statfs: statfsNode as unknown as StatFs,
    gestor: () => obtenerGestor(s),
    ubicaciones: async () => {
      const lista = await s.ubicaciones.listar().catch(() => []);
      return [{ id: "datos", etiqueta: "Datos de Nexusjutsu", ruta: datos, conectada: true as boolean | null },
        ...lista.map((u) => ({ id: u.id, etiqueta: u.etiqueta, ruta: u.ruta, conectada: (() => { const st = s.ubicaciones.ultimoEstado(u.id); return st ? st.estado === "conectada" : null; })() }))];
    },
    gpuNombre: async () => { const g = (await s.motor.estado()).gpu; return Array.isArray(g) ? g[0]?.nombre ?? null : null; },
    erroresExtra: erroresRecientes,
    umbrales: () => ajustes.umbrales,
    ...((s as { panelRecursosDeps?: Partial<DepsSupervisor> }).panelRecursosDeps ?? {}),
  });
  e = { sup, hist, ajustes, cargado: Promise.resolve(), ultima: null, erroresRecientes };
  e.cargado = cargarAjustes(datos).then((a) => { e!.ajustes.limpieza = a.limpieza; e!.ajustes.umbrales = a.umbrales; });
  estados.set(s, e);
  return e;
}

/** Lectura de sensores con caché corta (varios navegadores consultando no multiplican las llamadas a nvidia-smi) + historial. */
export async function leerSensores(c: Ctx, forzar = false): Promise<LecturaSensores> {
  const e = estadoPanel(c);
  await e.cargado;
  if (!forzar && e.ultima && Date.now() - e.ultima.en < CACHE_LECTURA_MS) return e.ultima.l;
  const l = await e.sup.leer();
  e.ultima = { en: Date.now(), l };
  const a = actores(c.v.usuario!).trabajos;
  await e.hist.registrarMuestra(l);
  await e.hist.sincronizarDuraciones(await c.s.trabajos.listar(a, { todos: true }).catch(() => []));
  return l;
}

// ---------------------------------------------------------------- formato
const mb = (n: number | null | undefined) => (n === null || n === undefined ? "—" : n >= 1024 ? `${(n / 1024).toFixed(1).replace(".", ",")} GB` : `${Math.round(n)} MB`);
const val = (m: { valor: number | null }, unidad: string, dec = 0) => (m.valor === null ? "sin sensor" : `${dec ? m.valor.toFixed(dec).replace(".", ",") : Math.round(m.valor)} ${unidad}`);
const dur = (ms: number) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`; };
const aMs = (t: unknown): number | null => (typeof t === "number" ? t : typeof t === "string" && !Number.isNaN(Date.parse(t)) ? Date.parse(t) : null);
const tabla = (cab: string[], filas: string[][], titulo: string) => `<div class="nx-tabla-envoltura"><table class="nx-tabla"><caption class="nx-pequeno nx-texto-2">${esc(titulo)}</caption><thead><tr>${cab.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${filas.map((f) => `<tr>${f.map((x, i) => (i === 0 ? `<th scope="row">${x}</th>` : `<td>${x}</td>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
const celdaMedida = (txt: string, fuente: string | null | undefined) => `${esc(txt)}${fuente ? `<br><span class="nx-pequeno">${esc(fuente)}</span>` : ""}`;

// ---------------------------------------------------------------- tarjetas de solo lectura (bloque vivo)
function htmlSensores(l: LecturaSensores): string {
  const tono = (m: number | null, aviso: number, crit: number) => (m === null ? "pendiente" : m >= crit ? "error" : m >= aviso ? "aviso" : "ok");
  const u = l.umbrales;
  const filas: string[][] = [
    ["Temperatura de la GPU", `${insignia(val(l.gpu.tempC, "°C"), tono(l.gpu.tempC.valor, u.gpuAvisoC, u.gpuBloqueoC))} <span class="nx-pequeno">${esc(l.gpu.tempC.fuente ?? "")}</span>`],
    ["Uso de la GPU", celdaMedida(val(l.gpu.utilPct, "%"), l.gpu.utilPct.fuente)],
    ["VRAM", celdaMedida(l.gpu.vramUsadaMB.valor === null ? "sin sensor" : `${mb(l.gpu.vramUsadaMB.valor)} de ${mb(l.gpu.vramTotalMB.valor)}`, l.gpu.vramUsadaMB.fuente)],
    ["Potencia de la GPU", celdaMedida(val(l.gpu.potenciaW, "W", 1), l.gpu.potenciaW.fuente)],
    ["Temperatura de la CPU", `${esc(val(l.cpu.tempC, "°C", 1))}${l.cpu.tempC.fuente ? `<br><span class="nx-pequeno">${esc(l.cpu.tempC.fuente)}</span>` : l.cpu.tempC.nota ? `<br><span class="nx-pequeno">${esc(l.cpu.tempC.nota)}</span>` : ""}`],
    ["Carga de la CPU", celdaMedida(val(l.cpu.cargaPct, "%"), l.cpu.cargaPct.fuente)],
    ["RAM usada", celdaMedida(`${mb(l.ram.usadaMB.valor)} de ${mb(l.ram.totalMB.valor)}`, l.ram.usadaMB.fuente)],
  ];
  const discos = l.discos.map((d) => [esc(d.etiqueta), d.conectada === false ? insignia("Desconectada", "aviso") : d.libreMB.valor === null ? insignia("Sin dato", "pendiente") : insignia("Conectada", "ok"), esc(d.libreMB.valor === null ? "—" : `${mb(d.libreMB.valor)} libres de ${mb(d.totalMB.valor)}`), `<span class="nx-pequeno">${esc(d.nota ?? d.ruta)}</span>`]);
  const avisos = l.avisos.length ? `<ul class="rec-avisos" role="status">${l.avisos.map((a) => `<li>${insignia(a.nivel === "critico" ? "Crítico" : "Aviso", a.nivel === "critico" ? "error" : "aviso")} ${esc(a.mensaje)}</li>`).join("")}</ul>` : `<p>${insignia("Sin avisos", "ok")} <span class="nx-texto-2">Con los sensores disponibles no hay nada fuera de los umbrales.</span></p>`;
  const bloqueo = l.bloqueoPesados.activo ? `<p class="nx-pendiente" role="alert"><strong>Trabajos pesados nuevos en pausa.</strong> ${esc(l.bloqueoPesados.motivo ?? "")}${l.bloqueoPesados.accion === "no-soportado" ? " El gestor de recursos de esta versión no ofrece pausar la admisión: se muestra como aviso." : ""}</p>` : "";
  const procesos = l.procesosGpu.length ? `<p class="nx-pequeno">Procesos con la GPU: ${esc(l.procesosGpu.map((p) => `${p.processName} (pid ${p.pid}${p.usedMemoryMB !== null ? `, ${mb(p.usedMemoryMB)}` : ""})`).join("; "))}. Nunca se cierran.</p>` : `<p class="nx-pequeno">Procesos con la GPU: ${l.gpu.tempC.valor === null && l.gpu.vramTotalMB.valor === null ? "sin nvidia-smi no se pueden ver" : "ninguno"}.</p>`;
  const motores = `<p class="nx-pequeno">Motores activos: ${l.motoresActivos.length ? esc(l.motoresActivos.map((m) => `${m.nombre} (${m.estado}${m.trabajosActivos ? `, ${m.trabajosActivos} trabajo(s)` : ""})`).join("; ")) : l.gestor.disponible ? "ninguno" : "gestor no disponible"}. Bloqueados: ${l.motoresBloqueados.length ? esc(l.motoresBloqueados.map((m) => `${m.nombre} (${m.estado})`).join("; ")) : "ninguno"}.</p>`;
  const errores = l.erroresMemoria.length ? `<p class="nx-pequeno">Errores de memoria recientes: ${esc(l.erroresMemoria.map((x) => `${x.en ? fecha(x.en) + " — " : ""}${x.texto}`).join(" · "))}</p>` : `<p class="nx-pequeno">Errores de memoria recientes: ninguno registrado.</p>`;
  const nota = `<p class="nx-pequeno nx-texto-2">Medido ${esc(fecha(l.tomadoEn))}. Umbrales: GPU aviso ${u.gpuAvisoC} °C, pausa de pesados ${u.gpuBloqueoC} °C, reanuda por debajo de ${u.gpuReanudarC} °C; CPU ${u.cpuAvisoC}/${u.cpuCriticaC} °C; RAM ${u.ramAvisoPct} %; VRAM ${u.vramAvisoPct} %. <em>Por validar en el PC (estimados, ajustables en Configuración).</em> Solo se mide: no se tocan BIOS, voltajes ni relojes. «sin sensor» = no hay lectura (no se inventa).${l.gpu.nota ? ` ${esc(l.gpu.nota)}` : ""}${l.erroresUmbrales.length ? ` ${esc(l.erroresUmbrales.join(" "))}` : ""}</p>`;
  return `${avisos}${bloqueo}${tabla(["Medida", "Valor y fuente"], filas, "Sensores del equipo")}
${tabla(["Ubicación", "Estado", "Espacio", "Detalle"], discos, "Espacio libre por ubicación")}${procesos}${motores}${errores}${nota}`;
}

const ETIQUETA_ESTADO: Record<string, string> = { descargado: "Descargado", cargando: "Cargando", cargado: "Cargado", "en-uso": "En uso", liberando: "Liberando", bloqueado: "Bloqueado", error: "Error" };
const liberable = (m: MotorGestor) => (m.estado === "cargado") && (m.trabajosActivos ?? 0) === 0;

function htmlMotores(c: Ctx, g: Awaited<ReturnType<typeof estadoGestor>>, hist: { medianas: Map<string, { ms: number; muestras: number } | null> }, ahora: number): string {
  if (!g.estado) return `<p>${insignia("No disponible", "aviso")} ${esc(g.error ?? "")}</p><p class="nx-pequeno nx-texto-2">Cuando el gestor de recursos esté activo aquí se verá qué modelo está cargado, su memoria, cuándo se liberará y los botones para liberar.</p>`;
  const e = g.estado;
  const cargados = e.motores.filter((m) => m.estado === "cargado" || m.estado === "en-uso" || m.estado === "cargando");
  const resumen = `<p><strong>Cargado ahora:</strong> ${cargados.length ? esc(cargados.map((m) => `${m.nombre ?? m.id} (${ETIQUETA_ESTADO[m.estado ?? ""] ?? m.estado})`).join(", ")) : "ningún modelo en memoria"}. Trabajos pesados activos: ${e.pesadosActivos ?? "—"} de ${e.maxPesados ?? "—"}.</p>`;
  const filas = e.motores.map((m) => {
    const lib = aMs(m.liberaEn), uso = aMs(m.ultimoUso);
    const cuando = m.estado === "cargado" && lib !== null ? (lib <= ahora ? "ya, en el próximo ciclo" : `en ${dur(lib - ahora)}`) : m.estado === "en-uso" ? "cuando termine de usarse" : "—";
    const accion = liberable(m) ? botonAccion(c.v, "/recursos/liberar", "Liberar", { campos: { motor: m.id }, clase: "nx-boton--pequeno", confirmar: `¿Liberar «${m.nombre ?? m.id}» de la memoria? Se volverá a cargar cuando haga falta.` })
      : `<span class="nx-pequeno nx-texto-2">${m.estado === "en-uso" || (m.trabajosActivos ?? 0) > 0 ? "En uso: no se libera" : m.estado === "descargado" ? "Nada que liberar" : "No disponible ahora"}</span>`;
    return [esc(m.nombre ?? m.id), esc(m.clase ?? "—"), insignia(ETIQUETA_ESTADO[m.estado ?? ""] ?? String(m.estado ?? "?"), m.estado === "error" || m.estado === "bloqueado" ? "error" : m.estado === "en-uso" ? "aviso" : "info"),
      esc(mb(m.ramMB)), esc(mb(m.vramMB)), esc(uso === null ? "—" : fecha(uso)), esc(cuando), esc(m.inactividadMs ? dur(m.inactividadMs) : "—"), esc(String(m.trabajosActivos ?? 0)), accion];
  });
  const todo = botonAccion(c.v, "/recursos/liberar-inactivos", "Liberar todo lo inactivo", { clase: "nx-boton--primario", confirmar: "¿Liberar todos los motores cargados que no están en uso?", desactivado: e.motores.some(liberable) ? null : "No hay nada inactivo que liberar." });
  const ext = e.externos === undefined || e.externos === null ? "sin dato (no hay nvidia-smi)" : (e.externos as { nombre: string; vramMB: number | null }[]).length ? (e.externos as { nombre: string; vramMB: number | null }[]).map((x) => `${x.nombre}${x.vramMB !== null ? ` (${mb(x.vramMB)})` : ""}`).join(", ") + " — nunca se cierran" : "ninguna";
  const cola = e.cola ?? [];
  const filasCola = cola.map((q) => { const est = hist.medianas.get(q.tipo ?? ""); const desde = aMs(q.esperaDesde); return [esc(q.tipo ?? "—"), esc(q.motor ?? "—"), esc(desde === null ? "—" : `desde hace ${dur(Math.max(0, ahora - desde))}`), esc(q.motivo ?? "—"), esc(est ? `~${dur(est.ms)} (mediana de ${est.muestras})` : "sin datos aún")]; });
  const reservas = Array.isArray(e.reservas) && e.reservas.length ? `<p class="nx-pequeno">Reservas: ${esc((e.reservas as { recurso: string; valor: number; unidad: string; origen: string }[]).map((r) => `${r.recurso} ${r.valor} ${r.unidad}${r.origen === "defecto" ? " (por defecto)" : ""}`).join("; "))}.</p>` : "";
  return `${resumen}${tabla(["Motor", "Clase", "Estado", "RAM", "VRAM", "Último uso", "Se libera", "Inactividad", "Trabajos", "Acción"], filas, "Motores y modelos en memoria (RAM/VRAM ESTIMADAS por motor)")}
<p class="nx-acciones">${todo}</p>
<h3>Trabajos esperando</h3>${filasCola.length ? tabla(["Tipo", "Motor", "Espera", "Motivo", "Tiempo estimado"], filasCola, "Cola del gestor de recursos") : `<p class="nx-texto-2">Ningún trabajo está esperando recursos.</p>`}
${reservas}<p class="nx-pequeno">Aplicaciones externas en la GPU: ${esc(ext)}. Liberar nunca toca lo que está en uso; el gestor lo vuelve a comprobar.</p>`;
}

function sparkline(valores: (number | null)[], max: number, etiqueta: string): string {
  const v = valores.map((x) => (x === null ? null : Math.max(0, Math.min(max, x))));
  if (v.filter((x) => x !== null).length < 2) return `<p class="nx-pequeno nx-texto-2">${esc(etiqueta)}: aún no hay muestras suficientes.</p>`;
  const w = 200, h = 40, paso = w / Math.max(1, v.length - 1);
  const pts = v.map((x, i) => (x === null ? null : `${(i * paso).toFixed(1)},${(h - (x / max) * h).toFixed(1)}`)).filter(Boolean).join(" ");
  const ult = [...valores].reverse().find((x) => x !== null);
  return `<figure class="rec-grafica"><figcaption class="nx-pequeno">${esc(etiqueta)} (última ${ult === undefined || ult === null ? "—" : Math.round(ult)}, máx. de la escala ${max})</figcaption><svg viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(etiqueta)}" preserveAspectRatio="none"><polyline fill="none" stroke="currentColor" stroke-width="1.5" points="${pts}"/></svg></figure>`;
}

async function htmlHistorial(hist: HistorialRendimiento): Promise<string> {
  const [muestras, resumen, ultimas] = await Promise.all([hist.muestras(120), hist.resumenPorTipo(), hist.duraciones(8)]);
  const graficas = `<div class="rec-graficas">${sparkline(muestras.map((m) => m.gpuC), 100, "Temperatura de la GPU (°C)")}${sparkline(muestras.map((m) => m.vramMB === null ? null : m.vramMB / 1024), 24, "VRAM usada (GB)")}${sparkline(muestras.map((m) => (m.ramMB === null ? null : m.ramMB / 1024)), 128, "RAM usada (GB)")}${sparkline(muestras.map((m) => m.cpuPct), 100, "Carga de la CPU (%)")}</div>`;
  const tipos = resumen.length ? tabla(["Tipo de trabajo", "Correctos", "Mediana", "Máximo", "Fallos"], resumen.map((r) => [esc(r.tipo), String(r.n), esc(r.n ? dur(r.medianaMs) : "—"), esc(r.n ? dur(r.maxMs) : "—"), String(r.fallos)]), "Duraciones por tipo de trabajo (historial acotado)") : `<p class="nx-texto-2">Todavía no hay trabajos terminados en el historial: los tiempos estimados saldrán de aquí cuando los haya.</p>`;
  const ult = ultimas.length ? tabla(["Trabajo", "Tipo", "Duración", "Resultado", "Terminó"], ultimas.map((d) => [esc(d.id.slice(0, 8)), esc(d.tipo), esc(dur(d.ms)), d.ok ? insignia("Correcto", "ok") : insignia("Fallido", "error"), esc(fecha(d.en))]), "Últimos trabajos") : "";
  return `${graficas}${tipos}${ult}<p class="nx-pequeno nx-texto-2">Se guardan como mucho 240 muestras (una cada 30 s como mínimo, solo mientras alguien consulta esta pantalla) y 300 duraciones. Ver la pantalla las actualiza.</p>`;
}

/** Bloque que se refresca solo (sensores + motores + historial). */
export async function htmlBloqueVivo(c: Ctx): Promise<string> {
  const e = estadoPanel(c);
  const l = await leerSensores(c);
  const g = await estadoGestor(obtenerGestor(c.s));
  const medianas = new Map<string, { ms: number; muestras: number } | null>();
  for (const q of g.estado?.cola ?? []) if (q.tipo && !medianas.has(q.tipo)) medianas.set(q.tipo, await e.hist.estimarMs(q.tipo));
  return `${tarjeta("Supervisión del equipo", htmlSensores(l))}
${tarjeta("Motores, modelos y cola de recursos", htmlMotores(c, g, { medianas }, Date.now()))}
${tarjeta("Historial de rendimiento", await htmlHistorial(e.hist))}`;
}

export async function jsonEstado(c: Ctx) {
  const e = estadoPanel(c);
  const l = await leerSensores(c);
  const g = await estadoGestor(obtenerGestor(c.s));
  const estimaciones: Record<string, { ms: number; muestras: number } | null> = {};
  for (const q of g.estado?.cola ?? []) if (q.tipo && !(q.tipo in estimaciones)) estimaciones[q.tipo] = await e.hist.estimarMs(q.tipo);
  return { sensores: l, gestor: g.estado, gestorError: g.error, estimaciones, resumenTipos: await e.hist.resumenPorTipo() };
}

// ---------------------------------------------------------------- liberar
export async function liberarMotor(c: Ctx, id: string): Promise<{ ok: boolean; texto: string }> {
  const g = obtenerGestor(c.s);
  if (!g || typeof g.liberar !== "function") return { ok: false, texto: "El gestor de recursos no está disponible: no se libera nada." };
  const { estado } = await estadoGestor(g);
  const m = estado?.motores.find((x) => x.id === id);
  if (!m) return { ok: false, texto: "Ese motor no existe." };
  if (!liberable(m)) return { ok: false, texto: `«${m.nombre ?? m.id}» está ${ETIQUETA_ESTADO[m.estado ?? ""]?.toLowerCase() ?? m.estado}${(m.trabajosActivos ?? 0) > 0 ? " con trabajos activos" : ""}: no se libera.` };
  try {
    const r = await g.liberar(id) as { liberado?: boolean; motivo?: string } | undefined;
    return r && r.liberado === false ? { ok: false, texto: `No se liberó «${m.nombre ?? m.id}»: ${r.motivo ?? "el gestor lo rechazó"}.` } : { ok: true, texto: `«${m.nombre ?? m.id}» liberado de la memoria.` };
  } catch (error) { return { ok: false, texto: `No se pudo liberar: ${(error as Error).message}`.slice(0, 300) }; }
}
export async function liberarInactivos(c: Ctx): Promise<{ ok: boolean; texto: string }> {
  const g = obtenerGestor(c.s);
  if (!g || typeof g.liberarInactivos !== "function") return { ok: false, texto: "El gestor de recursos no está disponible: no se libera nada." };
  try {
    const r = await g.liberarInactivos() as { liberados?: string[]; omitidos?: { id: string; motivo: string }[] } | undefined;
    const n = r?.liberados?.length ?? 0;
    return { ok: true, texto: n ? `Liberados ${n} motor(es): ${r!.liberados!.join(", ")}.${r?.omitidos?.length ? ` Omitidos: ${r.omitidos.map((o) => `${o.id} (${o.motivo})`).join("; ")}.` : ""}` : "No había nada inactivo que liberar." };
  } catch (error) { return { ok: false, texto: `No se pudo liberar: ${(error as Error).message}`.slice(0, 300) }; }
}

// ---------------------------------------------------------------- perfil del hardware detectado
export async function htmlPerfilHardware(c: Ctx): Promise<string> {
  const l = await leerSensores(c);
  const total = l.ram.totalMB.valor;
  if (total === null) return "";
  const snap = buildSnapshot({ ramUsableMB: total, ramAvailableMB: total - (l.ram.usadaMB.valor ?? 0), gpuName: l.gpu.nombre, nvidia: l.gpu.vramTotalMB.valor === null ? null : { vramTotalMB: l.gpu.vramTotalMB.valor, vramUsedMB: l.gpu.vramUsadaMB.valor ?? 0, vramFreeMB: l.gpu.vramTotalMB.valor - (l.gpu.vramUsadaMB.valor ?? 0), tempC: l.gpu.tempC.valor, utilPct: l.gpu.utilPct.valor } });
  const deteccion = { cpuModel: l.cpu.modelo, plataforma: process.platform, discos: l.discos.filter((d) => d.id !== "datos").map((d) => ({ etiqueta: d.etiqueta, tipo: undefined, libreMB: d.libreMB.valor })) };
  const p = perfilHardware(snap, deteccion);
  const proy = snap.ramInstalledNominalGB !== null && snap.ramInstalledNominalGB < 64 ? proyeccionAmpliacion(snap, 64, deteccion) : null;
  const li = (t: string, d: string) => `<li><strong>${esc(t)}</strong>: ${esc(d)}</li>`;
  return tarjeta("Perfil del hardware detectado", `<p class="nx-texto-2">${esc(`${p.equipo.cpu ?? "CPU sin identificar"} · ${p.equipo.gpu ?? "sin GPU NVIDIA"}${p.equipo.vramGB ? ` ${p.equipo.vramGB} GB` : ""} · RAM ${p.equipo.ramGB ?? "?"} GB`)}${p.equipo.coincideConReferenciaDelDueno ? " — coincide con el equipo de referencia" : ""}. Calculado de lo detectado ahora; cifras ESTIMADAS.</p>
<ul>${li("Reserva para Windows y otras aplicaciones", mb(p.reservaSistemaMB))}${li("RAM para modelos", mb(p.ramParaModelosMB))}${li("Offloading", p.offloading.motivo)}${li("Fragmentos", p.fragmentos.motivo)}${li("Caché y reutilización", p.cache.motivo)}${li("Cuantización", p.cuantizacion.motivo)}</ul>
${proy && proy.cambios.length ? `<p class="nx-pequeno"><strong>Si la RAM pasara a 64 GB:</strong> ${esc(proy.cambios.join(" "))}</p>` : ""}
${p.notas.map((n) => `<p class="nx-pequeno nx-texto-2">${esc(n)}</p>`).join("")}`);
}

// ---------------------------------------------------------------- limpieza
type RegistroDescargas = { estado?: unknown; rutaFinal?: unknown };
async function partesProtegidas(datos: string): Promise<string[]> {
  let texto: string;
  try { texto = await readFile(join(datos, "descargas-modelos.json"), "utf8"); } catch (e) { return (e as NodeJS.ErrnoException).code === "ENOENT" ? [] : ["*"]; }
  try {
    const salida: string[] = [];
    const rec = (n: unknown, prof: number) => {
      if (prof > 6 || !n || typeof n !== "object") return;
      if (Array.isArray(n)) { for (const x of n) rec(x, prof + 1); return; }
      const r = n as RegistroDescargas;
      if (typeof r.rutaFinal === "string" && typeof r.estado === "string" && !["completada", "cancelada", "cuarentena", "pendiente-verificar"].includes(r.estado)) salida.push(`${r.rutaFinal}.part`);
      for (const v of Object.values(n)) rec(v, prof + 1);
    };
    rec(JSON.parse(texto), 0);
    return salida;
  } catch { return ["*"]; }
}

export async function depsLimpieza(c: Ctx): Promise<DepsLimpieza> {
  const e = estadoPanel(c);
  await e.cargado;
  const ubic = await c.s.ubicaciones.listar().catch(() => []);
  const a = actores(c.v.usuario!).trabajos;
  return {
    config: e.ajustes.limpieza,
    raices: [{ id: "datos", etiqueta: "Datos de Nexusjutsu", ruta: c.s.datos, tipo: "datos", conectada: true },
      ...ubic.map((u) => ({ id: u.id, etiqueta: u.etiqueta, ruta: u.ruta, tipo: "ubicacion" as const, conectada: ((st) => (st ? st.estado === "conectada" : null))(c.s.ubicaciones.ultimoEstado(u.id)) }))],
    partesProtegidas: () => partesProtegidas(c.s.datos),
    trabajos: async () => (await c.s.trabajos.listar(a, { todos: true }).catch(() => [])).map((t) => ({ id: t.id, ownerId: t.ownerId, estado: t.estado, terminadoEn: t.terminadoEn, elementoId: t.elementoId })),
  };
}
export const planLimpieza = async (c: Ctx) => planificarLimpieza(await depsLimpieza(c));
export const ejecutarPlanLimpieza = async (c: Ctx, huella: string) => ejecutarLimpieza(await depsLimpieza(c), huella);

const ETIQUETA_TIPO: Record<string, string> = { temporal: "Temporal (.tmp)", "parcial-huerfano": "Descarga parcial huérfana (.part)", cache: "Caché regenerable", "trabajo-fallido": "Residuos de trabajo fallido/cancelado" };
export function htmlPlanLimpieza(c: Ctx, plan: PlanLimpieza, config: ConfigLimpieza): string {
  const filas = plan.candidatos.map((x) => [esc(x.relativa), esc(ETIQUETA_TIPO[x.tipo] ?? x.tipo), esc(mb(x.bytes / 1048576)), esc(fecha(x.modificadoEn)), esc(x.raizId === "datos" ? "Datos de Nexusjutsu" : x.raizId)]);
  const omit = plan.omitidas.length ? `<ul>${plan.omitidas.map((o) => `<li>${esc(o.etiqueta)}: ${esc(o.motivo)}</li>`).join("")}</ul>` : "";
  const avisos = plan.avisos.map((a) => `<p class="nx-pequeno nx-texto-2">${esc(a)}</p>`).join("");
  const accion = !config.activada ? `<p>${insignia("Desactivada", "aviso")} La limpieza está desactivada: puedes ver la vista previa, pero no borrar. Actívala en <a href="/configuracion">Configuración</a>.</p>`
    : plan.candidatos.length ? formulario(c.v, "/recursos/limpieza/ejecutar", `<input type="hidden" name="huella" value="${esc(plan.huella)}"><label class="nx-fila"><input type="checkbox" name="confirmo" value="1" required> Confirmo borrar estos ${plan.candidatos.length} elemento(s) (${esc(mb(plan.totalBytes / 1048576))}). No se puede deshacer.</label><div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--peligro">Borrar lo de la vista previa</button></div>`)
      : `<p class="nx-texto-2">No hay nada que limpiar con esta antigüedad.</p>`;
  return `${tarjeta("Vista previa de la limpieza", `<p class="nx-texto-2">Solo temporales, cachés regenerables y residuos de trabajos fallidos o cancelados con más de ${plan.antiguedadMinHoras} h. Nunca modelos, LoRA, personajes, proyectos, generaciones aprobadas, archivos personales, memoria del asistente, adjuntos ni carpetas vigiladas.</p>
${filas.length ? tabla(["Ruta (dentro de su carpeta)", "Qué es", "Tamaño", "Modificado", "Ubicación"], filas, `${plan.candidatos.length} elemento(s), ${mb(plan.totalBytes / 1048576)} en total`) : `<p class="nx-vacio-grande">Nada que limpiar ahora.</p>`}
${omit ? `<h3>Omitidas</h3>${omit}` : ""}${avisos}${accion}<p class="nx-pequeno"><a href="/recursos">Volver a Recursos</a></p>`)}`;
}

/** Tarjeta de /recursos (resumen + enlace a la vista previa). */
export function htmlResumenLimpieza(c: Ctx, config: ConfigLimpieza): string {
  return tarjeta("Limpieza de temporales y residuos", `<p>${config.activada ? insignia("Activada", "ok") : insignia("Desactivada", "aviso")} Antigüedad mínima: ${config.antiguedadMinHoras} h. Nada se borra solo: siempre hay vista previa con tamaños y una confirmación.</p><p><a class="nx-boton" href="/recursos/limpieza">Ver qué se limpiaría</a> <a href="/configuracion">Configurar</a></p>`);
}

// ---------------------------------------------------------------- Configuración (sección de recursos)
export async function htmlConfigRecursos(c: Ctx, admin: boolean): Promise<string> {
  if (!admin) return tarjeta("Recursos: inactividad, umbrales y limpieza", `<p class="nx-texto-2">Solo la administración puede verlos y cambiarlos.</p>`);
  const e = estadoPanel(c);
  await e.cargado;
  const g = await estadoGestor(obtenerGestor(c.s));
  const l = e.ultima?.l;
  const cfg = g.estado?.config;
  const minutos = (ms: number | undefined) => (ms === undefined ? "" : String(Math.round((ms / 60000) * 100) / 100));
  const motores = g.estado?.motores ?? [];
  const inact = g.estado ? `<label>Inactividad global (minutos; 3 por defecto) <input name="inactividadGlobalMin" type="number" min="0.5" max="1440" step="0.5" value="${esc(minutos(cfg?.inactividadMs) || "3")}"></label>
${motores.length ? `<fieldset><legend>Por motor (vacío = usar la global)</legend>${motores.map((m) => `<label>${esc(m.nombre ?? m.id)} <input name="inact:${esc(m.id)}" type="number" min="0.5" max="1440" step="0.5" value="${esc(cfg?.porMotor?.[m.id] !== undefined ? minutos(cfg.porMotor[m.id]) : "")}" placeholder="global"></label>`).join("")}</fieldset>` : `<p class="nx-pequeno nx-texto-2">Todavía no hay motores registrados.</p>`}`
    : `<p>${insignia("No disponible", "aviso")} ${esc(g.error ?? "")} La inactividad se podrá configurar cuando el gestor esté activo.</p>`;
  const um = umbralesPara({ gpuNombre: l?.gpu.nombre ?? null, ramTotalMB: l?.ram.totalMB.valor ?? null }, e.ajustes.umbrales).umbrales;
  const campoU = (k: (typeof CLAVES_UMBRALES)[number], t: string) => `<label>${esc(t)} <input name="u:${k}" type="number" step="any" min="1" value="${esc(String(um[k]))}"></label>`;
  const f = formulario(c.v, "/configuracion/recursos", `<div class="nx-form">
<h3>Liberar motores por inactividad</h3>${inact}
<h3>Umbrales de supervisión <span class="nx-pequeno">(por validar en el PC)</span></h3>
${campoU("gpuAvisoC", "GPU: aviso (°C)")}${campoU("gpuBloqueoC", "GPU: pausar trabajos pesados nuevos (°C)")}${campoU("gpuReanudarC", "GPU: reanudar por debajo de (°C)")}${campoU("cpuAvisoC", "CPU: aviso (°C)")}${campoU("cpuCriticaC", "CPU: crítico (°C)")}${campoU("ramAvisoPct", "RAM: aviso (%)")}${campoU("vramAvisoPct", "VRAM: aviso (%)")}${campoU("discoAvisoMB", "Disco: aviso por debajo de (MB libres)")}${campoU("discoCriticoMB", "Disco: crítico por debajo de (MB libres)")}
<p class="nx-pequeno nx-texto-2">Solo se mide y se avisa; no se cambia ningún límite de la GPU, BIOS, voltajes ni relojes.</p>
<h3>Limpieza de temporales</h3>
<label><input type="checkbox" name="limpiezaActivada" value="1"${e.ajustes.limpieza.activada ? " checked" : ""}> Permitir la limpieza (siempre con vista previa y confirmación)</label>
<label>Antigüedad mínima (horas, 1–${8760}) <input name="limpiezaHoras" type="number" min="1" max="8760" step="1" value="${e.ajustes.limpieza.antiguedadMinHoras}"></label>
<div class="nx-acciones"><button type="submit" class="nx-boton nx-boton--primario">Guardar ajustes de recursos</button></div></div>`);
  return tarjeta("Recursos: inactividad, umbrales y limpieza", f);
}

export type ResultadoGuardado = { ok: boolean; mensajes: string[] };
export async function guardarConfigRecursos(c: Ctx, f: URLSearchParams): Promise<ResultadoGuardado> {
  const mensajes: string[] = [];
  let ok = true;
  const e = estadoPanel(c);
  await e.cargado;
  // Umbrales: se validan juntos con umbralesPara; lo no válido se informa y no se guarda.
  const crudos: Record<string, string> = {};
  for (const k of CLAVES_UMBRALES) { const v = f.get(`u:${k}`); if (v !== null && v !== "") crudos[k] = v; }
  const { errores } = umbralesPara({}, crudos);
  const nuevosUmbrales: Record<string, number> = {};
  if (errores.length) { ok = false; mensajes.push(...errores.map((x) => `Umbrales: ${x}`)); }
  else for (const [k, v] of Object.entries(crudos)) nuevosUmbrales[k] = Number(v);
  const lim = validarConfigLimpieza({ activada: f.get("limpiezaActivada") === "1", antiguedadMinHoras: f.get("limpiezaHoras") ?? undefined });
  if (!lim.ok) { ok = false; mensajes.push(...lim.errores); }
  const limpieza = lim.ok ? lim.config : { ...lim.config, antiguedadMinHoras: e.ajustes.limpieza.antiguedadMinHoras }; // un valor inválido no pisa el anterior
  await guardarAjustesPanel(c, { limpieza, ...(errores.length ? {} : { umbrales: nuevosUmbrales }) });
  // Inactividad: se aplica al gestor (que la guarda con su propia configuración).
  const g = obtenerGestor(c.s);
  const { estado } = await estadoGestor(g);
  if (g && estado && typeof g.configurarInactividad === "function") {
    const aMsNum = (txt: string | null): number | null | "mal" => { if (txt === null || txt.trim() === "") return null; const n = Number(txt.replace(",", ".")); return Number.isFinite(n) && n >= 0.5 && n <= 1440 ? Math.round(n * 60000) : "mal"; };
    const glob = aMsNum(f.get("inactividadGlobalMin"));
    if (glob === "mal") { ok = false; mensajes.push("La inactividad global debe estar entre 0,5 y 1440 minutos."); }
    else if (glob !== null) { try { await g.configurarInactividad(null, glob); } catch (err) { ok = false; mensajes.push(`Inactividad global: ${(err as Error).message}`); } }
    for (const m of estado.motores) {
      if (!f.has(`inact:${m.id}`)) continue;
      const v = aMsNum(f.get(`inact:${m.id}`));
      if (v === "mal") { ok = false; mensajes.push(`La inactividad de «${m.nombre ?? m.id}» debe estar entre 0,5 y 1440 minutos.`); continue; }
      try { await g.configurarInactividad(m.id, v); } catch (err) { ok = false; mensajes.push(`Inactividad de «${m.nombre ?? m.id}»: ${(err as Error).message}`); }
    }
  }
  if (ok) mensajes.push("Ajustes de recursos guardados.");
  return { ok, mensajes };
}
export type { EstadoGestor };
