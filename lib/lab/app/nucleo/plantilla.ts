// Aplicación de laboratorio — plantilla común de todas las pantallas: menú lateral (contrato de lib/lab/interfaz/menu.ts),
// cabecera con usuario y salir, avisos (flash) y utilidades de formulario con token CSRF.
// El menú no se oculta por capacidades: todas las pantallas son navegables y cada entrada muestra su estado real
// («Pendiente de validación» si falta GPU/modelo), para que nada pendiente parezca funcional.
// Diseño: oscuro, azul eléctrico y violeta (estatico/nexus-app.css). Sin JavaScript también funciona (formularios + <details>).
import { buildMenu, type EntradaResuelta } from "../../interfaz/menu.ts";
import type { Capacidades } from "./motor.ts";
import { esc, html, type Respuesta } from "./http.ts";
import type { Usuario } from "./sesion.ts";

export type Flash = { tipo: "ok" | "error" | "aviso"; texto: string };
export type Vista = { usuario: Usuario | null; csrf: string | null; flash: Flash | null; capacidades: Capacidades };
export const COOKIE_FLASH = "nx_flash";

export function leerFlash(valor: string | undefined): Flash | null {
  if (!valor) return null;
  try {
    const f = JSON.parse(valor) as Flash;
    if (["ok", "error", "aviso"].includes(f.tipo) && typeof f.texto === "string") return { tipo: f.tipo, texto: f.texto.slice(0, 500) };
  } catch { /* cookie manipulada: se ignora */ }
  return null;
}
export const cookieFlash = (f: Flash | null) =>
  f ? `${COOKIE_FLASH}=${encodeURIComponent(JSON.stringify(f))}; Path=/; HttpOnly; SameSite=Strict; Max-Age=60` : `${COOKIE_FLASH}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`;

/** Campo oculto con el token CSRF; todo formulario POST debe llevarlo. */
export const campoCsrf = (v: Vista) => `<input type="hidden" name="_csrf" value="${esc(v.csrf ?? "")}">`;
/** Formulario POST con CSRF. `contenido` es HTML ya escapado. */
export function formulario(v: Vista, accion: string, contenido: string, atributos = ""): string {
  return `<form method="post" action="${esc(accion)}" ${atributos}>${campoCsrf(v)}${contenido}</form>`;
}
/** Botón que ejecuta una acción POST real (nunca decorativo). */
export function botonAccion(v: Vista, accion: string, texto: string, opciones: { clase?: string; campos?: Record<string, string>; confirmar?: string; desactivado?: string | null } = {}): string {
  const campos = Object.entries(opciones.campos ?? {}).map(([k, val]) => `<input type="hidden" name="${esc(k)}" value="${esc(val)}">`).join("");
  const conf = opciones.confirmar ? ` data-confirmar="${esc(opciones.confirmar)}"` : "";
  const dis = opciones.desactivado ? ` disabled aria-disabled="true" title="${esc(opciones.desactivado)}"` : "";
  return formulario(v, accion, `${campos}<button type="submit" class="nx-boton ${esc(opciones.clase ?? "")}"${conf}${dis}>${esc(texto)}</button>`, `class="nx-en-linea"`);
}
/** Insignia de estado honesta. */
export function insignia(texto: string, tipo: "ok" | "aviso" | "error" | "pendiente" | "info" = "info"): string {
  return `<span class="nx-insignia nx-insignia--${tipo}">${esc(texto)}</span>`;
}
/** Bloque «Pendiente de validación» para funciones que necesitan GPU/modelos no disponibles aquí. */
export function pendiente(motivo: string, detalle = ""): string {
  return `<div class="nx-pendiente" role="status"><strong>Pendiente de validación.</strong> ${esc(motivo)}${detalle ? `<p>${esc(detalle)}</p>` : ""}</div>`;
}
export const tarjeta = (titulo: string, cuerpo: string, extra = "") => `<section class="nx-tarjeta" ${extra}><h2>${esc(titulo)}</h2>${cuerpo}</section>`;
export const fecha = (iso: string | number | null | undefined) => {
  if (iso === null || iso === undefined || iso === "") return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString("es-ES", { dateStyle: "short", timeStyle: "short", timeZone: "UTC" }) + " UTC";
};

function entrada(e: EntradaResuelta, activa: string, caps: Capacidades): string {
  const motivo = e.capacidad ? caps[e.capacidad] ?? null : null;
  const marca = motivo ? `<span class="nx-nav__marca" title="${esc(motivo)}">Pendiente</span>` : "";
  const actual = e.id === activa ? ` aria-current="page"` : "";
  const hijos = e.hijos?.length ? `<ul>${e.hijos.map((h) => `<li>${entrada(h, activa, caps)}</li>`).join("")}</ul>` : "";
  return `<a class="nx-nav__enlace" href="${esc(e.ruta)}"${actual}><span>${esc(e.etiqueta)}</span>${marca}</a>${hijos}`;
}

/** Página completa. `activa` = id de la entrada del menú (menu.ts). */
export function pagina(v: Vista, datos: { titulo: string; activa: string; cuerpo: string; acciones?: string; estado?: number }): Respuesta {
  const u = v.usuario;
  // Todas navegables (capacidades vacías); el estado real se pinta con la marca «Pendiente».
  const menu = u ? buildMenu(u.rol, {}) : [];
  const nav = menu.map((s) => `<div class="nx-nav__seccion"><p class="nx-nav__titulo">${esc(s.etiqueta)}</p><ul>${s.entradas.map((e) => `<li>${entrada(e, datos.activa, v.capacidades)}</li>`).join("")}</ul></div>`).join("");
  const flash = v.flash ? `<div class="nx-flash nx-flash--${v.flash.tipo}" role="${v.flash.tipo === "error" ? "alert" : "status"}">${esc(v.flash.texto)}</div>` : "";
  const cabecera = u
    ? `<header class="nx-cabecera"><details class="nx-menu-movil"><summary aria-label="Abrir menú">Menú</summary><nav aria-label="Principal (móvil)">${nav}</nav></details>
<a class="nx-logo" href="/"><span aria-hidden="true">◆</span> Nexusjutsu <small>laboratorio</small></a>
<div class="nx-cabecera__usuario"><span>${esc(u.nombre)} · ${u.rol === "admin" ? "Administración" : "Invitado"}</span>${formulario(v, "/salir", `<button type="submit" class="nx-boton nx-boton--fantasma">Salir</button>`, `class="nx-en-linea"`)}</div></header>`
    : `<header class="nx-cabecera"><span class="nx-logo"><span aria-hidden="true">◆</span> Nexusjutsu <small>laboratorio</small></span></header>`;
  const cuerpo = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(datos.titulo)} · Nexusjutsu</title>${v.csrf ? `<meta name="nx-csrf" content="${esc(v.csrf)}">` : ""}<link rel="stylesheet" href="/estatico/nexus-lab.css"><link rel="stylesheet" href="/estatico/nexus-app.css"><script src="/estatico/cliente.js" defer></script>${u ? `<link rel="stylesheet" href="/estatico/chat-flotante.css"><script src="/estatico/chat-flotante.js" defer></script>` : ""}</head>
<body class="nx-raiz nx-app"><a class="nx-saltar" href="#principal">Saltar al contenido</a>${cabecera}
<div class="nx-marco">${u ? `<nav class="nx-nav" aria-label="Principal">${nav}</nav>` : ""}
<main id="principal" class="nx-principal" tabindex="-1"><div class="nx-titulo"><h1>${esc(datos.titulo)}</h1>${datos.acciones ?? ""}</div>${flash}${datos.cuerpo}</main></div>${u ? `<aside id="nx-chat" data-usuario="${esc(u.id)}" data-activa="${esc(datos.activa)}" data-titulo="${esc(datos.titulo)}" aria-label="Asistente flotante" hidden></aside>` : ""}</body></html>`;
  return html(cuerpo, datos.estado ?? 200, v.flash ? { "set-cookie": cookieFlash(null) } : {});
}
