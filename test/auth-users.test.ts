import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-auth-users-"));
const { hashPassword, verifyPassword } = await import("../lib/auth/passwords.ts");
const users = await import("../lib/auth/users.ts");
const sessions = await import("../lib/auth/sessions.ts");
const { HttpError } = await import("../lib/http.ts");
const { list } = await import("../lib/store/index.ts");

const fails = (status: number, pattern?: RegExp) => (error: unknown) =>
  error instanceof HttpError && error.status === status && (!pattern || pattern.test(error.message));

test("las contraseñas se guardan con scrypt, sal aleatoria y el formato del diseño", async () => {
  const first = await hashPassword("contraseña-larga");
  const second = await hashPassword("contraseña-larga");
  assert.match(first, /^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/);
  assert.notEqual(first, second, "cada hash lleva su propia sal");
  assert.equal(await verifyPassword("contraseña-larga", first), true);
  assert.equal(await verifyPassword("contraseña-larga", second), true);
  assert.equal(await verifyPassword("contraseña-largA", first), false);
  assert.equal(await verifyPassword("", first), false);
  assert.equal(await verifyPassword("contraseña-larga", null), false, "sin cuenta nunca se acepta");
  const parts = first.split("$");
  assert.equal(await verifyPassword("contraseña-larga", [...parts.slice(0, 1), String(2 ** 24), ...parts.slice(2)].join("$")), false, "parámetros desmesurados se rechazan sin calcular");
  assert.equal(await verifyPassword("contraseña-larga", "texto-cualquiera"), false);
  assert.equal(await verifyPassword("contraseña-larga", parts.slice(0, 5).join("$") + "$" + Buffer.alloc(64).toString("base64")), false);
});

test("nombres de usuario y contraseñas se validan", async () => {
  assert.equal(users.normalizeUsername("  Ana_Maria-1 "), "ana_maria-1");
  for (const bad of ["ab", "a".repeat(33), "josé", "con espacio", "a/b", "", 42, null]) assert.throws(() => users.normalizeUsername(bad), fails(400), String(bad));
  assert.throws(() => users.validatePassword("123456789"), fails(400, /al menos 10/));
  assert.equal(users.validatePassword("1234567890"), "1234567890");
  assert.throws(() => users.validatePassword("x".repeat(257)), fails(400));
  assert.throws(() => users.validatePassword(undefined), fails(400));
});

test("reglas de las cuentas: administrador principal, último administrador y uno mismo", async () => {
  assert.equal(await users.hasUsers(), false);
  assert.equal(await users.primaryAdmin(), null);
  await assert.rejects(users.createUser({ username: "amigo", password: "contraseña-1", role: "guest" }), fails(409, /administrador/), "sin principal no se crean invitados");

  const owner = await users.createUser({ username: "Duenio", password: "contraseña-1", role: "guest" }, { first: true });
  assert.equal(owner.id, "duenio");
  assert.equal(owner.role, "admin", "el asistente siempre crea administración");
  assert.equal((await users.primaryAdmin())?.id, "duenio");
  await assert.rejects(users.createUser({ username: "otro", password: "contraseña-1", role: "admin" }, { first: true }), fails(409));

  const guest = await users.createUser({ username: "amigo", password: "contraseña-2", role: "guest" });
  assert.equal(guest.role, "guest");
  await assert.rejects(users.createUser({ username: "AMIGO", password: "contraseña-2", role: "guest" }), fails(409, /Ya existe/));
  await assert.rejects(users.createUser({ username: "rol", password: "contraseña-2", role: "superadmin" }), fails(400));
  const stored = await list("users");
  assert.ok(stored.every((user) => typeof user.passwordHash === "string" && !(JSON.stringify(user).includes("contraseña-2"))), "nunca se guarda la contraseña en claro");
  assert.ok(!("passwordHash" in (await users.publicUsers())[0]), "la vista pública no lleva el hash");
  assert.equal((await users.publicUsers()).find((user) => user.id === "duenio")?.primary, true);

  // Uno mismo.
  await assert.rejects(users.updateUser("duenio", "duenio", { disabled: true }), fails(409, /propia/));
  await assert.rejects(users.updateUser("duenio", "duenio", { role: "guest" }), fails(409));
  await assert.rejects(users.deleteUser("duenio", "duenio"), fails(409, /propia/));
  // Último administrador activo, aunque lo pida alguien sin cuenta (null).
  await assert.rejects(users.updateUser(null, "duenio", { disabled: true }), fails(409, /al menos una/));
  await assert.rejects(users.updateUser(null, "duenio", { role: "guest" }), fails(409));
  await assert.rejects(users.deleteUser(null, "duenio"), fails(409, /última/));
  await assert.rejects(users.updateUser(null, "nadie", { disabled: true }), fails(404));
  await assert.rejects(users.updateUser(null, "amigo", { disabled: "sí" }), fails(400));

  // Con un segundo administrador, el principal sí se puede desactivar desde la otra cuenta.
  await users.createUser({ username: "socia", password: "contraseña-3", role: "admin" });
  await users.updateUser("socia", "duenio", { disabled: true });
  await assert.rejects(users.updateUser(null, "socia", { disabled: true }), fails(409), "socia es ahora la única administración activa");
  await users.updateUser("socia", "duenio", { disabled: false });

  // Desactivar, restablecer la contraseña y eliminar cierran las sesiones.
  const token = await sessions.createSession("amigo");
  assert.ok(await sessions.findSession(token));
  await users.updateUser("duenio", "amigo", { disabled: true });
  assert.equal(await sessions.findSession(token), null);
  await users.updateUser("duenio", "amigo", { disabled: false });
  const again = await sessions.createSession("amigo");
  const reset = await users.updateUser("duenio", "amigo", { password: "nueva-contraseña", mustChangePassword: true });
  assert.equal(reset.mustChangePassword, true);
  assert.equal(await sessions.findSession(again), null);
  assert.equal(await verifyPassword("nueva-contraseña", reset.passwordHash), true);
  const third = await sessions.createSession("amigo");
  await users.deleteUser("duenio", "amigo");
  assert.equal(await sessions.findSession(third), null);
  assert.equal(await users.getUser("amigo"), null);
});
