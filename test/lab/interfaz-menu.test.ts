import { test } from "node:test";
import assert from "node:assert/strict";
import { buildMenu, MENU } from "../../lib/lab/interfaz/menu.ts";

const ids = (menu: ReturnType<typeof buildMenu>) => menu.flatMap((s) => s.entradas.flatMap((e) => [e.id, ...(e.hijos ?? []).map((h) => h.id)]));

test("el menú tiene exactamente las secciones y entradas del plan", () => {
  assert.deepEqual(MENU.map((s) => s.etiqueta), ["Creación", "Biblioteca", "Sistema"]);
  const genjutsu = MENU[0].entradas.find((e) => e.id === "genjutsu");
  assert.deepEqual(genjutsu?.hijos?.map((h) => h.etiqueta), ["Crear video con referencia", "Intercambio de movimiento"]);
  assert.equal(MENU[0].entradas.find((e) => e.id === "motion")?.hijos?.length, 3);
});

test("un invitado no ve Usuarios ni Modelos y LoRA", () => {
  const menu = buildMenu("guest", {});
  assert.ok(!ids(menu).includes("usuarios"));
  assert.ok(!ids(menu).includes("modelos"));
  assert.ok(ids(buildMenu("admin", {})).includes("usuarios"));
});

test("las capacidades desconocidas quedan pendientes y nunca disponibles", () => {
  const menu = buildMenu("admin", { "crear-imagen": null, "crear-video": "Falta descargar un modelo." });
  const creacion = menu[0].entradas;
  assert.equal(creacion.find((e) => e.id === "crear-imagen")?.estado, "disponible");
  assert.equal(creacion.find((e) => e.id === "crear-video")?.motivo, "Falta descargar un modelo.");
  assert.equal(creacion.find((e) => e.id === "editar-video")?.estado, "pendiente");
  assert.equal(creacion.find((e) => e.id === "inicio")?.estado, "disponible");
});

test("un grupo solo está disponible si alguna de sus herramientas lo está", () => {
  const sin = buildMenu("guest", {})[0].entradas.find((e) => e.id === "genjutsu");
  assert.equal(sin?.estado, "pendiente");
  const con = buildMenu("guest", { "intercambio-movimiento": null })[0].entradas.find((e) => e.id === "genjutsu");
  assert.equal(con?.estado, "disponible");
  assert.equal(con?.hijos?.find((h) => h.id === "video-referencia")?.estado, "pendiente");
});
