import assert from "node:assert/strict";
import test from "node:test";
import type { Principal } from "../lib/auth/principal.ts";
import { canSee, ownerFolder, ownerIdOf, visibleTo } from "../lib/auth/ownership.ts";

const admin: Principal = { kind: "user", role: "admin", userId: "duenio", username: "duenio" };
const dev: Principal = { kind: "dev", role: "admin", userId: null, username: null };
const ana: Principal = { kind: "user", role: "guest", userId: "ana", username: "ana" };
const beto: Principal = { kind: "user", role: "guest", userId: "beto", username: "beto" };

test("canSee: la administración ve todo; un invitado solo lo suyo; sin dueño, solo la administración", () => {
  const ofAna = { ownerId: "ana" };
  const orphan = {};
  assert.equal(canSee(admin, ofAna), true);
  assert.equal(canSee(dev, orphan), true);
  assert.equal(canSee(ana, ofAna), true);
  assert.equal(canSee(beto, ofAna), false);
  assert.equal(canSee(ana, orphan), false);
  assert.equal(canSee(ana, { ownerId: undefined }), false);
  // Un invitado sin userId (no debería existir) no ve nada, ni siquiera lo que no tiene dueño.
  assert.equal(canSee({ ...ana, userId: null }, orphan), false);
  assert.deepEqual(visibleTo(beto, [ofAna, { ownerId: "beto" }, orphan]), [{ ownerId: "beto" }]);
});

test("ownerIdOf: asigna el userId del principal; sin cuenta, nada", () => {
  assert.deepEqual(ownerIdOf(ana), { ownerId: "ana" });
  assert.deepEqual(ownerIdOf(dev), {});
});

test("ownerFolder valida el userId antes de usarlo en una ruta", () => {
  assert.deepEqual(ownerFolder({}), []);
  assert.deepEqual(ownerFolder({ ownerId: "ana_1" }), ["usuarios", "ana_1"]);
  for (const bad of ["..", "../x", "a/b", "AB", "ab", "a".repeat(33), "ana\u0000", " ana"]) {
    assert.throws(() => ownerFolder({ ownerId: bad }), /dueño/, bad);
  }
});
