// Nuevo diseño visual de Nexusjutsu: componentes AISLADOS (prioridad 4, fase 8). No están conectados a ninguna página.
// Qué hace: componentes React sin estado propio (todo por props) escritos con createElement, sin JSX, para poder
// renderizarse y probarse con `node --experimental-strip-types` y react-dom/server. Clases con prefijo `nx-` y estilos
// en ./nexus-lab.css, que usa los tokens de app/globals.css (con valores de reserva) para no chocar con lo existente.
// Consumen los contratos del laboratorio: menú (interfaz/menu.ts), eventos del asistente (prompts/asistente.ts), plan de
// selección (seleccion/planificador.ts) y regiones (edicion/regiones.ts, solo la forma mínima que se pinta).
// Accesibilidad: lo no disponible se muestra como "Pendiente" con su motivo (aria-disabled y texto, no solo color);
// selectores como radiogroup; el progreso sin evidencia dice "Calculando…" y no inventa una cifra.
// Integración: Codex los envuelve en sus páginas (añadiendo "use client" donde haya interacción) y conecta los
// callbacks; el estado de interacción está en ./estado.ts (reductores puros). Sin verificar: en la app real de Codex.
import { createElement as h, type ReactNode } from "react";
import type { SeccionResuelta, EntradaResuelta } from "../interfaz/menu.ts";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

// ---- Menú lateral ---------------------------------------------------------------------------------------------
export type PropsMenu = { secciones: SeccionResuelta[]; activa: string; plegado?: boolean };
function itemMenu(e: EntradaResuelta, activa: string): ReactNode {
  const pendiente = e.estado !== "disponible";
  const contenido = [
    h("span", { className: "nx-menu__punto", "aria-hidden": "true", key: "p" }),
    h("span", { className: "nx-menu__texto", key: "t" }, e.etiqueta),
    pendiente ? h("span", { className: "nx-insignia nx-insignia--pendiente", key: "i" }, "Pendiente") : null,
  ];
  const enlace = pendiente
    ? h("span", { className: "nx-menu__enlace", "aria-disabled": "true", title: e.motivo ?? undefined, tabIndex: 0 }, ...contenido)
    : h("a", { className: "nx-menu__enlace", href: e.ruta, "aria-current": e.id === activa ? "page" : undefined }, ...contenido);
  return h("li", { key: e.id, className: cx("nx-menu__item", pendiente && "is-pendiente", e.id === activa && "is-activa") },
    enlace,
    pendiente && e.motivo ? h("p", { className: "nx-menu__motivo" }, e.motivo) : null,
    e.hijos?.length ? h("ul", { className: "nx-menu__hijos" }, e.hijos.map((x) => itemMenu(x, activa))) : null);
}
export function NxMenu({ secciones, activa, plegado = false }: PropsMenu) {
  return h("nav", { className: cx("nx-menu", plegado && "is-plegado"), "aria-label": "Navegación principal" },
    h("div", { className: "nx-marca" }, h("span", { className: "nx-marca__logo", "aria-hidden": "true" }, "N"), h("span", { className: "nx-marca__nombre" }, "Nexusjutsu")),
    secciones.map((s) => h("section", { key: s.id, className: "nx-menu__seccion", "aria-labelledby": `nx-sec-${s.id}` },
      h("h2", { id: `nx-sec-${s.id}`, className: "nx-menu__titulo" }, s.etiqueta),
      h("ul", { className: "nx-menu__lista" }, s.entradas.map((e) => itemMenu(e, activa))))));
}

// ---- Selector segmentado (estilo, calidad…) -------------------------------------------------------------------
export type Opcion = { valor: string; etiqueta: string; detalle?: string; desactivada?: string | null };
export type PropsSelector = { nombre: string; etiqueta: string; opciones: Opcion[]; valor: string; onCambio?: (v: string) => void };
export function NxSelector({ nombre, etiqueta, opciones, valor, onCambio }: PropsSelector) {
  return h("fieldset", { className: "nx-selector" },
    h("legend", { className: "nx-etiqueta" }, etiqueta),
    h("div", { className: "nx-selector__opciones", role: "radiogroup", "aria-label": etiqueta },
      opciones.map((o) => {
        const id = `nx-${nombre}-${o.valor.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}`;
        return h("label", { key: o.valor, htmlFor: id, className: cx("nx-selector__opcion", o.valor === valor && "is-elegida", o.desactivada && "is-desactivada"), title: o.desactivada ?? undefined },
          h("input", { id, type: "radio", name: nombre, value: o.valor, checked: o.valor === valor, disabled: !!o.desactivada, onChange: () => onCambio?.(o.valor), readOnly: !onCambio }),
          h("span", { className: "nx-selector__texto" }, o.etiqueta),
          o.detalle ? h("span", { className: "nx-selector__detalle" }, o.detalle) : null,
          o.desactivada ? h("span", { className: "nx-visualmente-oculto" }, ` (no disponible: ${o.desactivada})`) : null);
      })));
}

// ---- Referencias numeradas @1..@n -----------------------------------------------------------------------------
export type RefVista = { numero: number; nombre: string; papel: string; miniatura?: string | null };
export function NxReferencias({ referencias, onQuitar }: { referencias: RefVista[]; onQuitar?: (n: number) => void }) {
  if (referencias.length === 0) return h("p", { className: "nx-vacio" }, "Sin referencias. Añade imágenes o personajes y menciónalos en el prompt como @1, @2…");
  return h("ol", { className: "nx-refs", "aria-label": "Referencias" }, referencias.map((r) =>
    h("li", { key: r.numero, className: "nx-ref" },
      h("span", { className: "nx-ref__num" }, `@${r.numero}`),
      r.miniatura ? h("img", { className: "nx-ref__mini", src: r.miniatura, alt: "" }) : h("span", { className: "nx-ref__mini nx-ref__mini--vacia", "aria-hidden": "true" }),
      h("span", { className: "nx-ref__datos" }, h("span", { className: "nx-ref__nombre" }, r.nombre), h("span", { className: "nx-ref__papel" }, r.papel)),
      onQuitar ? h("button", { type: "button", className: "nx-boton nx-boton--icono", onClick: () => onQuitar(r.numero), "aria-label": `Quitar @${r.numero}` }, "×") : null)));
}

// ---- Regiones numeradas con prompt propio ---------------------------------------------------------------------
export type RegionVista = { numero: number; tipo: string; prompt: string; negativo?: string; fuerza: number; inicio: number; fin: number; aviso?: string | null };
const COLORES_REGION = ["#4c8dff", "#a56dff", "#3ddc97", "#ffb547", "#ff6b85", "#7ae3ff"];
export const colorRegion = (n: number) => COLORES_REGION[(n - 1) % COLORES_REGION.length];
const tiempo = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
export function NxRegiones({ regiones, duracion, seleccionada }: { regiones: RegionVista[]; duracion: number; seleccionada?: number | null }) {
  return h("div", { className: "nx-regiones" },
    h("div", { className: "nx-linea", role: "img", "aria-label": `Línea de tiempo de ${tiempo(duracion)} con ${regiones.length} regiones` },
      regiones.map((r) => h("span", {
        key: r.numero, className: "nx-linea__tramo",
        style: { left: `${(r.inicio / duracion) * 100}%`, width: `${Math.max(0.5, ((r.fin - r.inicio) / duracion) * 100)}%`, background: colorRegion(r.numero), top: `${((r.numero - 1) % 4) * 25}%` },
      }))),
    h("ol", { className: "nx-regiones__lista" }, regiones.map((r) =>
      h("li", { key: r.numero, className: cx("nx-region", seleccionada === r.numero && "is-seleccionada"), style: { borderColor: colorRegion(r.numero) } },
        h("header", { className: "nx-region__cabecera" },
          h("span", { className: "nx-region__num", style: { background: colorRegion(r.numero) } }, String(r.numero)),
          h("span", { className: "nx-region__tipo" }, r.tipo),
          h("span", { className: "nx-region__tiempo" }, `${tiempo(r.inicio)}–${tiempo(r.fin)}`),
          h("span", { className: "nx-region__fuerza" }, `Fuerza ${Math.round(r.fuerza * 100)} %`)),
        h("p", { className: "nx-region__prompt" }, r.prompt || h("em", null, "Sin prompt: esta región no se procesará")),
        r.negativo ? h("p", { className: "nx-region__negativo" }, `Evitar: ${r.negativo}`) : null,
        r.aviso ? h("p", { className: "nx-aviso", role: "note" }, r.aviso) : null))));
}

// ---- Progreso honesto -----------------------------------------------------------------------------------------
export type PropsProgreso = { etiqueta: string; fraccion: number | null; etaSegundos: number | null; etapa?: string };
export function NxProgreso({ etiqueta, fraccion, etaSegundos, etapa }: PropsProgreso) {
  const pct = fraccion === null ? null : Math.round(Math.min(1, Math.max(0, fraccion)) * 100);
  const eta = etaSegundos === null ? "Calculando…" : etaSegundos < 60 ? `≈ ${Math.max(1, Math.round(etaSegundos))} s` : `≈ ${Math.round(etaSegundos / 60)} min`;
  return h("div", { className: "nx-progreso" },
    h("div", { className: "nx-progreso__fila" }, h("span", { className: "nx-progreso__etiqueta" }, etiqueta), h("span", { className: "nx-progreso__eta" }, eta)),
    h("div", { className: cx("nx-progreso__barra", pct === null && "is-indeterminada"), role: "progressbar", "aria-label": etiqueta, "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": pct ?? undefined, "aria-valuetext": pct === null ? "Calculando" : `${pct} %` },
      h("span", { className: "nx-progreso__relleno", style: pct === null ? undefined : { width: `${pct}%` } })),
    etapa ? h("p", { className: "nx-progreso__etapa" }, etapa) : null);
}

// ---- Asistente: mensaje y tarjeta de borrador -----------------------------------------------------------------
export type MensajeVista = { rol: "user" | "assistant"; texto: string; estado?: "generando" | "completo" | "incompleto"; consultas?: { nombre: string; ok: boolean }[] };
export function NxMensaje({ rol, texto, estado = "completo", consultas = [] }: MensajeVista) {
  return h("article", { className: cx("nx-mensaje", `nx-mensaje--${rol}`, `is-${estado}`), "aria-busy": estado === "generando" ? "true" : undefined },
    h("p", { className: "nx-visualmente-oculto" }, rol === "user" ? "Tú dijiste:" : "El asistente dijo:"),
    consultas.length ? h("ul", { className: "nx-consultas", "aria-label": "Consultas internas" }, consultas.map((c, i) => h("li", { key: i, className: cx("nx-consulta", !c.ok && "is-fallo") }, c.ok ? `Consultó ${c.nombre}` : `Falló ${c.nombre}`))) : null,
    h("div", { className: "nx-mensaje__texto" }, texto || (estado === "generando" ? "…" : "")),
    estado === "incompleto" ? h("p", { className: "nx-aviso", role: "note" }, "Respuesta interrumpida. Lo escrito se conservó.") : null);
}
export type BorradorVista = { destino: string; prompt: string; estilo: string; calidad: string; referencias: number; errores: string[]; avisos: string[]; coste?: string | null; listo: boolean };
export function NxBorrador({ b, onRevisar }: { b: BorradorVista; onRevisar?: () => void }) {
  return h("section", { className: cx("nx-borrador", !b.listo && "is-invalido"), "aria-label": "Borrador propuesto por el asistente" },
    h("header", { className: "nx-borrador__cabecera" }, h("span", { className: "nx-insignia" }, b.destino), h("span", null, `${b.estilo} · ${b.calidad} · ${b.referencias} ref.`)),
    h("p", { className: "nx-borrador__prompt" }, b.prompt),
    b.errores.length ? h("ul", { className: "nx-errores", role: "alert" }, b.errores.map((e, i) => h("li", { key: i }, e))) : null,
    b.avisos.length ? h("ul", { className: "nx-avisos" }, b.avisos.map((e, i) => h("li", { key: i }, e))) : null,
    h("footer", { className: "nx-borrador__pie" },
      b.coste ? h("span", { className: "nx-borrador__coste" }, `Coste estimado: ${b.coste}`) : null,
      h("button", { type: "button", className: "nx-boton nx-boton--primario", disabled: !b.listo, onClick: onRevisar }, b.listo ? "Revisar y confirmar" : "Corrige el borrador")));
}

// ---- Plan de selección explicado ------------------------------------------------------------------------------
export type PlanVista = { ok: boolean; modelo: string | null; modo?: string; loras: { nombre: string; peso: number }[]; workflow: string | null; registro: string[]; bloqueos: string[]; avisos: string[] };
export function NxPlan({ p }: { p: PlanVista }) {
  return h("section", { className: cx("nx-plan", !p.ok && "is-bloqueado"), "aria-label": "Plan de generación" },
    h("dl", { className: "nx-plan__datos" },
      h("dt", null, "Modelo"), h("dd", null, p.modelo ?? "—", p.modo === "descarga-parcial" ? h("span", { className: "nx-insignia nx-insignia--aviso" }, "Más lento") : null),
      h("dt", null, "LoRA"), h("dd", null, p.loras.length ? p.loras.map((l) => `${l.nombre} (${l.peso})`).join(", ") : "Ninguno"),
      h("dt", null, "Workflow"), h("dd", null, p.workflow ?? "—")),
    p.bloqueos.length ? h("ul", { className: "nx-errores", role: "alert" }, p.bloqueos.map((b, i) => h("li", { key: i }, b))) : null,
    p.avisos.length ? h("ul", { className: "nx-avisos" }, p.avisos.map((b, i) => h("li", { key: i }, b))) : null,
    h("details", { className: "nx-plan__registro" }, h("summary", null, "Por qué se eligió esto"), h("ol", null, p.registro.map((r, i) => h("li", { key: i }, r)))));
}
