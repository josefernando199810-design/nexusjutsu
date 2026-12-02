// Revisión de seguridad: contraseña temporal (4), fugas a invitados (5), sesiones y scrypt (6), principal «dev» (7),
// cuentas borradas durante una creación (8) y clave del límite de inicios de sesión (9).
// Ver docs/DISENO_MULTIUSUARIO.md, «Correcciones de la revisión de seguridad».
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Principal } from "../lib/auth/principal.ts";
import { accounts, createGuest, local, params, remote, signIn } from "./ownership-helpers.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-security-auth-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const me = await import("../app/api/auth/me/route.ts");
const login = await import("../app/api/auth/login/route.ts");
const logout = await import("../app/api/auth/logout/route.ts");
const password = await import("../app/api/auth/password/route.ts");
const generations = await import("../app/api/generations/route.ts");
const userRoute = await import("../app/api/users/[id]/route.ts");
const settingsRoute = await import("../app/api/settings/route.ts");
const system = await import("../app/api/system/route.ts");
const presets = await import("../app/api/configuraciones/route.ts");
const recommend = await import("../app/api/configuraciones/[id]/recomendar/route.ts");
const { requireAccess } = await import("../lib/auth/access.ts");
const { getPrincipal } = await import("../lib/auth/principal.ts");
const { createSession, findSession } = await import("../lib/auth/sessions.ts");
const { hashPassword, scryptStats } = await import("../lib/auth/passwords.ts");
const { updateUser } = await import("../lib/auth/users.ts");
const store = await import("../lib/store/index.ts");
const { createGeneration } = await import("../lib/library/generations.ts");
const { createCharacter } = await import("../lib/characters.ts");
const { createProject } = await import("../lib/library/projects.ts");
const { createPreset } = await import("../lib/user-presets.ts");
const { exposureWarning } = await import("../lib/http.ts");

async function json<T>(response: Response | Promise<Response>, status: number): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  assert.equal(resolved.status, status, text);
  return JSON.parse(text) as T;
}
const URL_ME = "http://127.0.0.1:3000/api/auth/me";
const PROXIED = { Host: "127.0.0.1:3000", "X-Forwarded-For": "100.64.0.9", "X-Forwarded-Proto": "https" };

test("7. sin cuentas, «dev» solo para peticiones locales; una petición proxificada no es administración", async () => {
  const dev = { kind: "dev", role: "admin", userId: null, username: null };
  assert.deepEqual(await getPrincipal(new Request(URL_ME, { headers: { Host: "127.0.0.1:3000" } })), dev);
  // Lo que Next añade a una petición local directa (X-Forwarded-* de bucle local y http) sigue siendo local.
  assert.deepEqual(await getPrincipal(new Request(URL_ME, { headers: { Host: "127.0.0.1:3000", "X-Forwarded-For": "127.0.0.1", "X-Forwarded-Proto": "http", "X-Forwarded-Host": "127.0.0.1:3000" } })), dev);
  assert.deepEqual(await getPrincipal(new Request(URL_ME, { headers: { Host: "127.0.0.1:3000", "X-Forwarded-For": "::ffff:127.0.0.1" } })), dev);
  assert.equal(await getPrincipal(new Request(URL_ME, { headers: PROXIED })), null);
  assert.equal(await getPrincipal(new Request(URL_ME, { headers: { Host: "127.0.0.1:3000", "X-Forwarded-For": "192.168.1.20" } })), null);
  const denied = await requireAccess(new Request(URL_ME, { headers: PROXIED }));
  assert.equal(denied.response?.status, 403);
});

let admin = "";
let ana = "";
test("preparar: administración y dos invitados", async () => {
  ({ admin, ana } = await accounts());
});

test("7. con cuentas, ni una petición local sin sesión ni una proxificada son administración", async () => {
  assert.equal(await getPrincipal(new Request(URL_ME, { headers: { Host: "127.0.0.1:3000" } })), null);
  assert.equal(await getPrincipal(new Request(URL_ME, { headers: PROXIED })), null);
  assert.equal((await me.GET(local("/api/auth/me"))).status, 401);
  // Con el token de la app de escritorio, el equipo local sigue siendo la administración.
  process.env.NEXUSJUTSU_SESSION_TOKEN = "token-de-prueba";
  try {
    const principal = await getPrincipal(new Request(URL_ME, { headers: { Host: "127.0.0.1:3000", "X-Nexusjutsu-Session": "token-de-prueba" } }));
    assert.equal(principal?.kind, "local");
    assert.equal(principal?.role, "admin");
  } finally {
    delete process.env.NEXUSJUTSU_SESSION_TOKEN;
  }
});

test("7. aviso de arranque si hay cuentas y no hay ni token ni contraseña", () => {
  assert.match(exposureWarning({ hasUsers: true, token: false, password: false }) ?? "", /cuentas/);
  assert.equal(exposureWarning({ hasUsers: false, token: false, password: false }), null);
  assert.equal(exposureWarning({ hasUsers: true, token: true, password: false }), null);
  assert.equal(exposureWarning({ hasUsers: true, token: false, password: true }), null);
});

test("4. con la contraseña temporal solo se puede consultar la sesión, cambiarla o salir", async () => {
  await json(userRoute.PATCH(remote(admin, "/api/users/ana", { method: "PATCH", body: { password: "temporal-1234" } }), params({ id: "ana" })), 200);
  const cookie = await signIn("ana", "temporal-1234");
  const blocked = await generations.GET(remote(cookie, "/api/generations"));
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).error, "Cambia tu contraseña temporal para continuar.");
  assert.equal((await settingsRoute.GET(remote(cookie, "/api/settings"))).status, 403);
  assert.equal((await json<{ mustChangePassword: boolean }>(me.GET(remote(cookie, "/api/auth/me")), 200)).mustChangePassword, true);
  const changed = await password.PUT(remote(cookie, "/api/auth/password", { method: "PUT", body: { current: "temporal-1234", password: "contraseña-invitado" } }));
  assert.equal(changed.status, 200, await changed.clone().text());
  const fresh = changed.headers.get("Set-Cookie")!.split(";")[0];
  assert.equal((await generations.GET(remote(fresh, "/api/generations"))).status, 200);
  assert.equal((await logout.POST(remote(fresh, "/api/auth/logout", { method: "POST" }))).status, 200);
});

test("5. un invitado recibe una vista reducida de los ajustes y del sistema", async () => {
  const guest = await signIn("ana", "contraseña-invitado");
  const view = await json<Record<string, unknown>>(settingsRoute.GET(remote(guest, "/api/settings")), 200);
  for (const key of ["dataDir", "modelsDir", "outputsDir", "remoteAccess", "remoteAccessStatus", "hasHfToken"]) assert.ok(!(key in view), key);
  assert.ok(view.guestLimits);
  assert.ok(view.profile);
  const full = await json<Record<string, unknown>>(settingsRoute.GET(remote(admin, "/api/settings")), 200);
  assert.ok(full.dataDir);

  const info = await json<{ hardware: { disks: unknown[]; warnings: unknown[] }; usage: { disk: unknown; engine: { url: unknown; message: unknown } } }>(system.GET(remote(guest, "/api/system")), 200);
  assert.deepEqual(info.hardware.disks, []);
  assert.deepEqual(info.hardware.warnings, []);
  assert.equal(info.usage.disk, null);
  assert.equal(info.usage.engine.url, null);
  assert.equal(info.usage.engine.message, null);
});

test("5. las configuraciones recomendadas no revelan a un invitado quién las creó", async () => {
  const preset = await json<{ id: string }>(presets.POST(remote(admin, "/api/configuraciones", { method: "POST", body: { tool: "text-to-image", name: "Del admin", params: { quality: "high" } } })), 201);
  await json(recommend.POST(remote(admin, `/api/configuraciones/${preset.id}/recomendar`, { method: "POST" }), params({ id: preset.id })), 200);
  const guest = await signIn("ana", "contraseña-invitado");
  const { presets: seen } = await json<{ presets: { id: string; ownerName: unknown; ownerId: unknown; recommended: boolean }[] }>(presets.GET(remote(guest, "/api/configuraciones?tool=text-to-image")), 200);
  const shown = seen.find((item) => item.id === preset.id)!;
  assert.equal(shown.recommended, true);
  assert.equal(shown.ownerName, null);
  assert.equal(shown.ownerId, null);
  const { presets: adminSeen } = await json<{ presets: { id: string; ownerName: unknown }[] }>(presets.GET(remote(admin, "/api/configuraciones?tool=text-to-image")), 200);
  assert.equal(adminSeen.find((item) => item.id === preset.id)!.ownerName, "duenio");
});

test("6. como mucho 10 sesiones por usuario: al crear otra se borran las más antiguas", async () => {
  const tokens: string[] = [];
  for (let i = 0; i < 12; i++) tokens.push(await createSession("beto", Date.now() + i));
  const mine = (await store.list<{ id: string; userId: string }>("sessions")).filter((session) => session.userId === "beto");
  assert.equal(mine.length, 10);
  assert.equal(await findSession(tokens[0]), null);
  assert.equal(await findSession(tokens[1]), null);
  assert.ok(await findSession(tokens[11]));
});

test("6. como mucho dos cálculos scrypt a la vez", async () => {
  scryptStats.peak = 0;
  await Promise.all(Array.from({ length: 6 }, (_, i) => hashPassword(`contraseña-${i}`)));
  assert.ok(scryptStats.peak >= 1);
  assert.ok(scryptStats.peak <= 2, `pico: ${scryptStats.peak}`);
  assert.equal(scryptStats.active, 0);
});

test("8. no se crea nada a nombre de una cuenta eliminada o desactivada", async () => {
  const ghost: Principal = { kind: "user", role: "guest", userId: "fantasma", username: "fantasma" };
  await assert.rejects(createGeneration({ tool: "text-to-image", title: "x", ownerId: "fantasma" }), /cuenta/);
  await assert.rejects(createCharacter(ghost, "x", ""), /cuenta/);
  await assert.rejects(createProject(ghost, { name: "x" }), /cuenta/);
  await assert.rejects(createPreset(ghost, { tool: "text-to-image", name: "x", params: {} }), /cuenta/);
  await createGuest("carla");
  await updateUser("duenio", "carla", { disabled: true });
  await assert.rejects(createGeneration({ tool: "text-to-image", title: "x", ownerId: "carla" }), /cuenta/);
  assert.equal((await store.list<{ id: string; ownerId?: string }>("generations")).filter((item) => item.ownerId === "fantasma" || item.ownerId === "carla").length, 0);
  // Sin dueño (administración sin cuenta) y con una cuenta activa, sí.
  assert.ok(await createGeneration({ tool: "text-to-image", title: "x" }));
  assert.ok(await createGeneration({ tool: "text-to-image", title: "x", ownerId: "ana" }));
});

test("9. sin proxy (sin X-Forwarded-Proto https), X-Forwarded-For no separa clientes en el límite de inicios de sesión", async () => {
  const attempt = (client: string) => login.POST(new Request("http://127.0.0.1:3000/api/auth/login", {
    method: "POST", body: JSON.stringify({ username: "ana", password: "incorrecta-123" }),
    headers: { Host: "127.0.0.1:3000", Origin: "http://127.0.0.1:3000", "Sec-Fetch-Site": "same-origin", "content-type": "application/json", "X-Forwarded-For": client },
  }));
  for (let i = 0; i < 6; i++) assert.equal((await attempt(`10.0.0.${i}`)).status, 401);
  assert.equal((await attempt("10.0.0.99")).status, 429, "todas cuentan como el mismo cliente local");
});
