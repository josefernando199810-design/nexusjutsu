import { test } from "node:test";
import assert from "node:assert/strict";
import { can, filtrar, validarCompartir, type Actor, type Recurso } from "../../lib/lab/compartir/permisos.ts";

const admin: Actor = { id: "a", role: "admin" };
const ana: Actor = { id: "ana", role: "guest" };
const beto: Actor = { id: "beto", role: "guest" };
const carla: Actor = { id: "carla", role: "guest" };

const privada: Recurso = { id: "g1", tipo: "generacion", ownerId: "ana", createdAt: "2026-12-01" };
const compartida: Recurso = { id: "g2", tipo: "generacion", ownerId: "ana", visibility: "compartido", sharedWith: ["beto"], createdAt: "2026-12-02" };
const publica: Recurso = { id: "p1", tipo: "personaje", ownerId: "beto", visibility: "todos", createdAt: "2026-12-03" };
const chat: Recurso = { id: "c1", tipo: "conversacion", ownerId: "ana", visibility: "todos" };
const adjunto: Recurso = { id: "f1", tipo: "adjunto", parent: chat };
const antigua: Recurso = { id: "g0", tipo: "generacion" };

test("acceso cruzado entre invitados según visibilidad", () => {
  assert.equal(can(beto, "ver", privada), false);
  assert.equal(can(beto, "ver", compartida), true);
  assert.equal(can(carla, "ver", compartida), false);
  assert.equal(can(carla, "usar", publica), true);
  assert.equal(can(carla, "editar", publica), false);
  assert.equal(can(beto, "borrar", compartida), false);
  assert.equal(can(ana, "borrar", compartida), true);
});

test("conversaciones y adjuntos son siempre privados; la administración solo puede borrarlos", () => {
  assert.equal(can(beto, "ver", chat), false);
  assert.equal(can(beto, "ver", adjunto), false);
  assert.equal(can(admin, "ver", chat), false);
  assert.equal(can(admin, "ver", adjunto), false);
  assert.equal(can(admin, "borrar", chat), true);
  assert.equal(can(ana, "ver", adjunto), true);
});

test("registros sin dueño solo los ve la administración y cuentas desactivadas no ven nada", () => {
  assert.equal(can(ana, "ver", antigua), false);
  assert.equal(can(admin, "ver", antigua), true);
  assert.equal(can({ ...ana, disabled: true }, "ver", privada), false);
});

test("filtros: Solo los míos por defecto, Compartidos y Todos los autorizados", () => {
  const todos = [privada, compartida, publica, chat, antigua];
  assert.deepEqual(filtrar(beto, todos).map((r) => r.id), ["p1"]);
  assert.deepEqual(filtrar(beto, todos, { filtro: "compartidos" }).map((r) => r.id), ["g2"]);
  assert.deepEqual(filtrar(beto, todos, { filtro: "todos" }).map((r) => r.id), ["g2", "p1"]);
  assert.deepEqual(filtrar(ana, todos, { filtro: "todos", desde: "2026-12-02" }).map((r) => r.id), ["g2", "p1"]);
  assert.deepEqual(filtrar(admin, todos, { filtro: "todos", propietario: "ana" }).map((r) => r.id), ["g1", "g2"]);
});

test("validación de cambios de visibilidad", () => {
  const activos = new Set(["ana", "beto"]);
  assert.equal(validarCompartir(ana, privada, { visibility: "compartido", sharedWith: ["beto"] }, activos), null);
  assert.match(validarCompartir(ana, privada, { visibility: "compartido", sharedWith: ["zoe"] }, activos)!, /no existe/);
  assert.equal(validarCompartir(beto, privada, { visibility: "todos" }, activos), "No encontrado.");
  assert.match(validarCompartir(ana, chat, { visibility: "todos" }, activos)!, /siempre privados/);
});

test("filtro 'conmigo': solo lo compartido expresamente conmigo, sin lo público ni lo mío ni lo privado", () => {
  const todo = [privada, compartida, publica, { ...compartida, id: "g3", ownerId: "beto", sharedWith: ["ana"] }];
  assert.deepEqual(filtrar(beto, todo, { filtro: "conmigo" }).map((r) => r.id), ["g2"]);
  assert.deepEqual(filtrar(ana, todo, { filtro: "conmigo" }).map((r) => r.id), ["g3"]);
  assert.deepEqual(filtrar(carla, todo, { filtro: "conmigo" }), []);
});
