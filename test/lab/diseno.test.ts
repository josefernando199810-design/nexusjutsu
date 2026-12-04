// Pruebas del nuevo diseño: renderizado en servidor (react-dom/server) y reductores puros. Datos de ejemplo.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { buildMenu } from "../../lib/lab/interfaz/menu.ts";
import { NxBorrador, NxMenu, NxProgreso, NxRegiones, NxSelector } from "../../lib/lab/diseno/componentes.ts";
import { aplicarEvento, chatInicial, editarRegiones, enviarUsuario } from "../../lib/lab/diseno/estado.ts";

test("menú: lo pendiente no es un enlace, lleva aria-disabled, texto «Pendiente» y su motivo; lo de admin no sale a invitados", () => {
  const html = renderToStaticMarkup(NxMenu({ secciones: buildMenu("guest", { "crear-imagen": null, "crear-video": "Falta un modelo de vídeo." }), activa: "crear-imagen" }));
  assert.match(html, /<a class="nx-menu__enlace" href="\/crear-imagen" aria-current="page">/);
  assert.doesNotMatch(html, /href="\/crear-video"/);
  assert.match(html, /aria-disabled="true" title="Falta un modelo de vídeo\."/);
  assert.match(html, /Pendiente/);
  assert.doesNotMatch(html, /Usuarios|Modelos y LoRA/);
  assert.match(renderToStaticMarkup(NxMenu({ secciones: buildMenu("admin", {}), activa: "" })), /Usuarios/);
});

test("selector: radiogroup con radios reales; opción desactivada lo dice en texto", () => {
  const html = renderToStaticMarkup(NxSelector({ nombre: "calidad", etiqueta: "Calidad", valor: "Medio", opciones: [{ valor: "Medio", etiqueta: "Medio" }, { valor: "Ultra", etiqueta: "Ultra", desactivada: "Tu GPU tiene 16 GB" }] }));
  assert.match(html, /role="radiogroup"/);
  assert.match(html, /<input id="nx-calidad-medio" type="radio"[^>]* checked=""/);
  assert.match(html, /<input id="nx-calidad-ultra" type="radio" disabled=""/);
  assert.match(html, /\(no disponible: Tu GPU tiene 16 GB\)/);
});

test("progreso: sin datos dice «Calculando…» y no publica un valor inventado", () => {
  const sin = renderToStaticMarkup(NxProgreso({ etiqueta: "Etapa", fraccion: null, etaSegundos: null }));
  assert.match(sin, /Calculando…/);
  assert.doesNotMatch(sin, /aria-valuenow/);
  const con = renderToStaticMarkup(NxProgreso({ etiqueta: "Etapa", fraccion: 0.426, etaSegundos: 30 }));
  assert.match(con, /aria-valuenow="43"/);
  assert.match(con, /≈ 30 s/);
});

test("chat: los eventos del asistente construyen mensajes, consultas y borradores ligados a su mensaje", () => {
  let s = enviarUsuario(chatInicial(), "hola");
  assert.equal(enviarUsuario(s, "otra").mensajes.length, 1, "no se envía mientras está ocupado");
  s = aplicarEvento(s, { tipo: "inicio", mensajeId: "m" });
  s = aplicarEvento(s, { tipo: "herramienta", nombre: "recursosActivos", ok: false, error: "x" });
  s = aplicarEvento(s, { tipo: "texto", delta: "Ho" });
  s = aplicarEvento(s, { tipo: "texto", delta: "la" });
  s = aplicarEvento(s, { tipo: "borrador", borrador: { destino: "crear-imagen", prompt: "p", referencias: [], estilo: "Auto", calidad: "Normal" }, validacion: { ok: true, errors: [], warnings: [] }, preparado: null });
  s = aplicarEvento(s, { tipo: "fin", estado: "incompleto", motivo: "cancelado" });
  assert.deepEqual(s.mensajes[1], { rol: "assistant", texto: "Hola", estado: "incompleto", consultas: [{ nombre: "recursosActivos", ok: false }] });
  assert.equal(s.borradores[0].mensaje, 1);
  assert.equal(s.borradores[0].listo, false, "sin preparar (sin token) no se puede confirmar");
  assert.equal(s.ocupado, false);
  const html = renderToStaticMarkup(NxBorrador({ b: s.borradores[0] }));
  assert.match(html, /disabled=""/);
});

test("regiones: numeración 1..n sin huecos, validación de tramo y fuerza, máximo 12", () => {
  const base = { tipo: "persona", prompt: "x", fuerza: 0.5, inicio: 0, fin: 2 };
  let r = editarRegiones([], { tipo: "añadir", region: base }, 10).regiones;
  r = editarRegiones(r, { tipo: "añadir", region: { ...base, prompt: "y" } }, 10).regiones;
  r = editarRegiones(r, { tipo: "añadir", region: { ...base, prompt: "z" } }, 10).regiones;
  r = editarRegiones(r, { tipo: "quitar", numero: 2 }, 10).regiones;
  assert.deepEqual(r.map((x) => [x.numero, x.prompt]), [[1, "x"], [2, "z"]]);
  r = editarRegiones(r, { tipo: "mover", numero: 2, hacia: -1 }, 10).regiones;
  assert.deepEqual(r.map((x) => [x.numero, x.prompt]), [[1, "z"], [2, "x"]]);
  assert.match(editarRegiones(r, { tipo: "editar", numero: 1, cambios: { fin: 11 } }, 10).error!, /entre 0 y 10/);
  assert.match(editarRegiones(r, { tipo: "editar", numero: 1, cambios: { fuerza: 2 } }, 10).error!, /fuerza/);
  assert.match(editarRegiones(r, { tipo: "quitar", numero: 9 }, 10).error!, /no existe/);
  let muchas = r;
  for (let i = 0; i < 10; i++) muchas = editarRegiones(muchas, { tipo: "añadir", region: base }, 10).regiones;
  assert.match(editarRegiones(muchas, { tipo: "añadir", region: base }, 10).error!, /Máximo 12/);
  const html = renderToStaticMarkup(NxRegiones({ regiones: [{ ...base, numero: 1, prompt: "" }], duracion: 10 }));
  assert.match(html, /Sin prompt: esta región no se procesará/);
});
