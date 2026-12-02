import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-auth-sessions-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;
const sessions = await import("../lib/auth/sessions.ts");
const users = await import("../lib/auth/users.ts");
const { getPrincipal } = await import("../lib/auth/principal.ts");
const { get, list, update } = await import("../lib/store/index.ts");

const DAY = 24 * 60 * 60_000;

test("las sesiones guardan solo el sha256, caducan a los 30 días o tras 7 sin uso y tocan lastSeen con moderación", async () => {
  const start = Date.parse("2026-01-01T00:00:00Z");
  const token = await sessions.createSession("ana", start);
  assert.match(token, /^[A-Za-z0-9_-]{43}$/, "32 bytes en base64url");
  const [row] = await list("sessions");
  assert.notEqual(row.id, token);
  assert.ok(!JSON.stringify(await list("sessions")).includes(token), "el token no se guarda en disco");
  assert.equal(row.expiresAt, new Date(start + 30 * DAY).toISOString());

  assert.equal((await sessions.findSession(token, start + 60_000))?.lastSeenAt, new Date(start).toISOString(), "menos de 5 min: no se escribe");
  await sessions.findSession(token, start + 6 * 60_000);
  assert.equal((await get("sessions", row.id))?.lastSeenAt, new Date(start + 6 * 60_000).toISOString(), "pasados 5 min se actualiza");

  // Uso continuado hasta el día 29: sigue valiendo; el día 30 caduca aunque se use.
  for (let day = 6; day < 30; day += 6) assert.ok(await sessions.findSession(token, start + day * DAY), `día ${day}`);
  assert.equal(await sessions.findSession(token, start + 30 * DAY), null);
  assert.equal(await get("sessions", row.id), null, "la sesión caducada se borra");

  // 7 días sin uso.
  const idle = await sessions.createSession("ana", start);
  assert.ok(await sessions.findSession(idle, start + 7 * DAY - 1000));
  const idleId = (await list("sessions")).at(-1)!.id;
  await update("sessions", idleId, { lastSeenAt: new Date(start).toISOString() });
  assert.equal(await sessions.findSession(idle, start + 7 * DAY), null);

  for (const bad of ["", "abc", `${token}x`, "a".repeat(43)]) assert.equal(await sessions.findSession(bad), null);

  // Limpieza de caducadas al crear una nueva.
  await sessions.createSession("ana", start);
  await sessions.createSession("ana", start + 40 * DAY);
  assert.equal((await list("sessions")).length, 1);
  await sessions.purgeExpiredSessions(start + 80 * DAY);
  assert.equal((await list("sessions")).length, 0);
});

test("la cookie de usuario es HttpOnly, SameSite=Lax y Secure solo por https", () => {
  const plain = sessions.sessionCookie(new Request("http://127.0.0.1:3000/api/auth/login"), "tok");
  assert.equal(plain, "nexusjutsu_user=tok; HttpOnly; SameSite=Lax; Path=/; Max-Age=2592000");
  const proxied = sessions.sessionCookie(new Request("http://127.0.0.1:3000/api/auth/login", { headers: { "X-Forwarded-Proto": "https" } }), "tok");
  assert.match(proxied, /; Secure$/);
  assert.match(sessions.clearedSessionCookie(new Request("http://127.0.0.1:3000/")), /^nexusjutsu_user=; .*Max-Age=0/);
  assert.equal(sessions.sessionToken(new Request("http://x/", { headers: { Cookie: "a=1; nexusjutsu_user=abc; nexusjutsu_user_x=z" } })), "abc");
  assert.equal(sessions.sessionToken(new Request("http://x/")), null);
});

test("getPrincipal resuelve local, usuario, contraseña y desarrollo en el orden del diseño", async (t) => {
  t.after(() => {
    delete process.env.NEXUSJUTSU_SESSION_TOKEN;
    delete process.env.NEXUSJUTSU_PASSWORD;
  });
  const local = { Host: "127.0.0.1:3000" };
  const url = "http://127.0.0.1:3000/api/auth/me";
  const remote = { Host: "equipo.tailnet.ts.net" };

  // Desarrollo: sin contraseña ni token y Host local.
  assert.deepEqual(await getPrincipal(new Request(url, { headers: local })), { kind: "dev", role: "admin", userId: null, username: null });
  assert.equal(await getPrincipal(new Request(url, { headers: remote })), null, "desde otro host no hay principal");

  await users.createUser({ username: "duenio", password: "contraseña-1", role: "admin" }, { first: true });
  await users.createUser({ username: "amigo", password: "contraseña-2", role: "guest" });
  const guestToken = await sessions.createSession("amigo");
  const cookie = (token: string) => `nexusjutsu_user=${token}`;

  // Cookie de usuario: vale desde el host público (tailscale serve) y gana a desarrollo.
  const guest = { kind: "user", role: "guest", userId: "amigo", username: "amigo" };
  assert.deepEqual(await getPrincipal(new Request(url, { headers: { ...remote, Cookie: cookie(guestToken) } })), guest);
  assert.deepEqual(await getPrincipal(new Request(url, { headers: { ...local, Cookie: cookie(guestToken) } })), guest);
  assert.equal(await getPrincipal(new Request(url, { headers: { ...remote, Cookie: cookie("x".repeat(43)) } })), null);

  // Token de Electron: administración local con el id del administrador principal; sin token, nada.
  process.env.NEXUSJUTSU_SESSION_TOKEN = "token-de-este-arranque";
  assert.deepEqual(await getPrincipal(new Request(url, { headers: { ...local, Cookie: "nexusjutsu_session=token-de-este-arranque" } })), { kind: "local", role: "admin", userId: "duenio", username: "duenio" });
  assert.equal((await getPrincipal(new Request(url, { headers: { ...local, Cookie: `nexusjutsu_session=token-de-este-arranque; ${cookie(guestToken)}` } })))?.kind, "local", "el token va primero");
  assert.equal(await getPrincipal(new Request(url, { headers: local })), null, "con token configurado, localhost sin token no es desarrollo");
  assert.equal(await getPrincipal(new Request(url, { headers: { ...remote, Cookie: "nexusjutsu_session=token-de-este-arranque" } })), null, "el token no sirve desde otro host (DNS rebinding)");
  assert.deepEqual(await getPrincipal(new Request(url, { headers: { ...remote, Cookie: cookie(guestToken) } })), guest, "con Electron, los invitados entran con su cookie");
  delete process.env.NEXUSJUTSU_SESSION_TOKEN;

  // Contraseña Basic: administración sin cuenta; la cookie de usuario va antes.
  process.env.NEXUSJUTSU_PASSWORD = "contraseña-del-servidor";
  const basic = `Basic ${Buffer.from("nexusjutsu:contraseña-del-servidor").toString("base64")}`;
  assert.deepEqual(await getPrincipal(new Request(url, { headers: { ...remote, Authorization: basic } })), { kind: "password", role: "admin", userId: null, username: null });
  assert.deepEqual(await getPrincipal(new Request(url, { headers: { ...remote, Authorization: basic, Cookie: cookie(guestToken) } })), guest);
  assert.equal(await getPrincipal(new Request(url, { headers: local })), null);
  delete process.env.NEXUSJUTSU_PASSWORD;

  // Cuenta desactivada o eliminada: su cookie deja de valer.
  const another = await sessions.createSession("amigo");
  await update("users", "amigo", { disabled: true });
  assert.equal(await getPrincipal(new Request(url, { headers: { ...remote, Cookie: cookie(another) } })), null);
});
