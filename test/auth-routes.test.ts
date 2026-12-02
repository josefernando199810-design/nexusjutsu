import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-auth-routes-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const me = await import("../app/api/auth/me/route.ts");
const login = await import("../app/api/auth/login/route.ts");
const logout = await import("../app/api/auth/logout/route.ts");
const setup = await import("../app/api/auth/setup/route.ts");
const password = await import("../app/api/auth/password/route.ts");
const usersRoute = await import("../app/api/users/route.ts");
const userRoute = await import("../app/api/users/[id]/route.ts");
const settings = await import("../app/api/settings/route.ts");
const hfToken = await import("../app/api/settings/hf-token/route.ts");
const engine = await import("../app/api/engine/route.ts");
const engineStop = await import("../app/api/engine/stop/route.ts");
const download = await import("../app/api/catalog/[id]/download/route.ts");
const projects = await import("../app/api/projects/route.ts");
const { proxy } = await import("../proxy.ts");

const LOCAL = "http://127.0.0.1:3000";
const PUBLIC = "https://equipo.tailnet.ts.net";
type Init = { method?: string; body?: unknown; headers?: Record<string, string> };

// Petición desde este equipo (desarrollo) o desde el navegador remoto (tailscale serve: Host público y https).
function local(path: string, { method = "GET", body, headers = {} }: Init = {}) {
  return new Request(`${LOCAL}${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { Host: "127.0.0.1:3000", Origin: LOCAL, "Sec-Fetch-Site": "same-origin", "content-type": "application/json", ...headers },
  });
}
function remote(path: string, { method = "GET", body, headers = {} }: Init = {}, cookie?: string) {
  return new Request(`${LOCAL}${path}`, {
    method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      Host: "equipo.tailnet.ts.net", "X-Forwarded-Proto": "https", "X-Forwarded-For": "100.64.0.7", Origin: PUBLIC, "Sec-Fetch-Site": "same-origin",
      "content-type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...headers,
    },
  });
}
const cookieOf = (response: Response) => response.headers.get("Set-Cookie")!.split(";")[0];
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

async function signIn(username: string, pass: string, client = "100.64.0.7") {
  const response = await login.POST(remote("/api/auth/login", { method: "POST", body: { username, password: pass }, headers: { "X-Forwarded-For": client } }));
  assert.equal(response.status, 200, await response.clone().text());
  return cookieOf(response);
}

test("sin cuentas todo funciona como antes y el asistente solo funciona desde este equipo", async () => {
  const anon = await me.GET(local("/api/auth/me"));
  assert.deepEqual(await anon.json(), { principal: { kind: "dev", role: "admin", userId: null, username: null }, hasUsers: false, mustChangePassword: false });
  assert.equal((await me.GET(remote("/api/auth/me"))).status, 403, "desde fuera, la misma respuesta de antes");
  assert.equal((await usersRoute.POST(local("/api/users", { method: "POST", body: { username: "amigo", password: "contraseña-2" } }))).status, 409, "sin administrador principal no se crean cuentas");

  const page = await proxy(remote("/biblioteca"));
  assert.equal(page.status, 403, "sin cuentas, una página remota sigue rechazándose");

  assert.equal((await setup.POST(remote("/api/auth/setup", { method: "POST", body: { username: "duenio", password: "contraseña-1" } }))).status, 403);
  assert.equal((await setup.POST(local("/api/auth/setup", { method: "POST", body: { username: "duenio", password: "corta" } }))).status, 400);
  const created = await setup.POST(local("/api/auth/setup", { method: "POST", body: { username: "Duenio", password: "contraseña-1" } }));
  assert.equal(created.status, 201);
  // Desde desarrollo, el asistente deja abierta la sesión de la cuenta recién creada: con cuentas, una petición local sin
  // sesión ya no es administración (revisión de seguridad, punto 7).
  setupSession = cookieOf(created);
  assert.equal((await me.GET(local("/api/auth/me"))).status, 401, "con cuentas, sin sesión no hay principal «dev»");
  assert.deepEqual((await created.json()).user, { id: "duenio", username: "duenio", role: "admin", disabled: false, createdAt: (await usersRouteList())[0].createdAt, primary: true });
  process.env.NEXUSJUTSU_SESSION_TOKEN = "token-de-la-app";
  try {
    const app = local("/api/auth/setup", { method: "POST", body: { username: "otro", password: "contraseña-1" }, headers: { "X-Nexusjutsu-Session": "token-de-la-app" } });
    assert.equal((await setup.POST(app)).status, 409, "solo una vez (desde la ventana de la app)");
  } finally {
    delete process.env.NEXUSJUTSU_SESSION_TOKEN;
  }
  assert.equal((await setup.POST(local("/api/auth/setup", { method: "POST", body: { username: "otro", password: "contraseña-1" } }))).status, 401, "ni sin sesión");

  // Un administrador con cuenta, entrando desde fuera, tampoco puede usar el asistente.
  const ownerCookie = await signIn("duenio", "contraseña-1");
  assert.equal((await setup.POST(remote("/api/auth/setup", { method: "POST", body: { username: "otro", password: "contraseña-1" } }, ownerCookie))).status, 403);
});

let setupSession = "";
// La administración con la sesión que abrió el asistente (desde este equipo, sin proxy).
const asOwner = (path: string, init: Init = {}) => local(path, { ...init, headers: { Cookie: setupSession, ...init.headers } });
async function usersRouteList() {
  return (await (await usersRoute.GET(asOwner("/api/users"))).json()) as { id: string; createdAt: string }[];
}

test("inicio de sesión: cookie, Secure por https, errores claros y espera progresiva", async () => {
  const created = await usersRoute.POST(asOwner("/api/users", { method: "POST", body: { username: "amigo", password: "temporal-amigo", role: "guest" } }));
  assert.equal(created.status, 201);
  const createdBody = await created.json();
  assert.ok(!("passwordHash" in createdBody));
  assert.equal(createdBody.mustChangePassword, true, "la cuenta creada por la administración nace con contraseña temporal");
  // Primer acceso real: entra con la temporal y la cambia por la que usan el resto de pruebas.
  const firstSession = await signIn("amigo", "temporal-amigo", "100.64.0.59");
  const firstChange = await password.PUT(remote("/api/auth/password", { method: "PUT", body: { current: "temporal-amigo", password: "contraseña-2" }, headers: { "X-Forwarded-For": "100.64.0.59" } }, firstSession));
  assert.equal(firstChange.status, 200, await firstChange.clone().text());

  const ok = await login.POST(remote("/api/auth/login", { method: "POST", body: { username: " AMIGO ", password: "contraseña-2" } }));
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("Set-Cookie")!, /^nexusjutsu_user=[A-Za-z0-9_-]{43}; HttpOnly; SameSite=Lax; Path=\/; Max-Age=2592000; Secure$/);
  const plain = await login.POST(local("/api/auth/login", { method: "POST", body: { username: "amigo", password: "contraseña-2" } }));
  assert.doesNotMatch(plain.headers.get("Set-Cookie")!, /Secure/, "por http no se marca Secure");

  const foreign = await login.POST(remote("/api/auth/login", { method: "POST", body: { username: "amigo", password: "contraseña-2" }, headers: { Origin: "https://atacante.example" } }));
  assert.equal(foreign.status, 403, "el inicio de sesión también exige el mismo origen");

  const wrong = (client: string, username = "amigo") => login.POST(remote("/api/auth/login", { method: "POST", body: { username, password: "no-es-esta-clave" }, headers: { "X-Forwarded-For": client } }));
  const first = await wrong("100.64.0.50");
  assert.equal(first.status, 401);
  assert.equal((await first.json()).error, "Usuario o contraseña incorrectos.");
  assert.equal((await wrong("100.64.0.50", "nadie")).status, 401, "misma respuesta si la cuenta no existe");
  for (let i = 0; i < 4; i++) assert.equal((await wrong("100.64.0.50")).status, 401);
  const slowed = await wrong("100.64.0.50");
  assert.equal(slowed.status, 429, "tras 5 fallos gratis llega la espera");
  assert.ok(Number(slowed.headers.get("Retry-After")) >= 1);
  const blocked = await login.POST(remote("/api/auth/login", { method: "POST", body: { username: "amigo", password: "contraseña-2" }, headers: { "X-Forwarded-For": "100.64.0.50" } }));
  assert.equal(blocked.status, 429, "ni con la contraseña correcta mientras dura la espera");
  assert.equal((await wrong("100.64.0.51")).status, 401, "otro cliente no espera");

  await userRoute.PATCH(asOwner("/api/users/amigo", { method: "PATCH", body: { disabled: true } }), idParams("amigo"));
  const disabled = await login.POST(remote("/api/auth/login", { method: "POST", body: { username: "amigo", password: "contraseña-2" }, headers: { "X-Forwarded-For": "100.64.0.52" } }));
  assert.equal(disabled.status, 403);
  assert.match((await disabled.json()).error, /desactivada/);
  await userRoute.PATCH(asOwner("/api/users/amigo", { method: "PATCH", body: { disabled: false } }), idParams("amigo"));
});

test("un invitado usa la app desde fuera pero recibe 403 en las rutas de administración", async () => {
  const guest = await signIn("amigo", "contraseña-2", "100.64.0.60");
  const whoami = await (await me.GET(remote("/api/auth/me", {}, guest))).json();
  assert.deepEqual(whoami.principal, { kind: "user", role: "guest", userId: "amigo", username: "amigo" });
  assert.equal((await settings.GET(remote("/api/settings", {}, guest))).status, 200);
  assert.equal((await projects.GET(remote("/api/projects", {}, guest))).status, 200);

  const adminOnly: [string, Promise<Response>][] = [
    ["GET /api/engine", engine.GET(remote("/api/engine", {}, guest))],
    ["POST /api/engine/stop", engineStop.POST(remote("/api/engine/stop", { method: "POST" }, guest))],
    ["PUT /api/settings", settings.PUT(remote("/api/settings", { method: "PUT", body: { region: "EU" } }, guest))],
    ["PUT /api/settings/hf-token", hfToken.PUT(remote("/api/settings/hf-token", { method: "PUT", body: { token: "hf_x" } }, guest))],
    ["DELETE /api/settings/hf-token", hfToken.DELETE(remote("/api/settings/hf-token", { method: "DELETE" }, guest))],
    ["POST /api/catalog/x/download", download.POST(remote("/api/catalog/x/download", { method: "POST" }, guest), idParams("x"))],
    ["GET /api/users", usersRoute.GET(remote("/api/users", {}, guest))],
    ["POST /api/users", usersRoute.POST(remote("/api/users", { method: "POST", body: { username: "colado", password: "contraseña-9", role: "admin" } }, guest))],
    ["PATCH /api/users/duenio", userRoute.PATCH(remote("/api/users/duenio", { method: "PATCH", body: { disabled: true } }, guest), idParams("duenio"))],
    ["DELETE /api/users/duenio", userRoute.DELETE(remote("/api/users/duenio?archivos=conservar", { method: "DELETE" }, guest), idParams("duenio"))],
  ];
  for (const [name, response] of adminOnly) assert.equal((await response).status, 403, name);

  // La protección CSRF sigue valiendo con la cookie; sin X-Forwarded-Proto basta con que el host del Origin coincida.
  assert.equal((await projects.GET(remote("/api/projects", { headers: { Origin: "https://atacante.example" } }, guest))).status, 403);
  const noProto = new Request(`${LOCAL}/api/projects`, { headers: { Host: "equipo.tailnet.ts.net", Origin: PUBLIC, Cookie: guest } });
  assert.equal((await projects.GET(noProto)).status, 200);
  const otherHost = new Request(`${LOCAL}/api/projects`, { headers: { Host: "equipo.tailnet.ts.net", Origin: "https://otro.tailnet.ts.net", Cookie: guest } });
  assert.equal((await projects.GET(otherHost)).status, 403);

  // Sin sesión, con cuentas creadas: 401 con un mensaje para volver a entrar.
  const expired = await projects.GET(remote("/api/projects", {}, "nexusjutsu_user=" + "a".repeat(43)));
  assert.equal(expired.status, 401);
  assert.match((await expired.json()).error, /iniciar sesión/);

  // Páginas: sin principal se pide iniciar sesión; un invitado no abre las de administración.
  const page = await proxy(remote("/biblioteca?ver=1"));
  assert.equal(page.status, 307);
  assert.equal(page.headers.get("Location"), `${PUBLIC}/entrar?next=%2Fbiblioteca%3Fver%3D1`, "a la dirección pública, no a la interna");
  assert.equal((await proxy(remote("/entrar?next=/"))).headers.get("x-middleware-next"), "1", "/entrar es pública");
  assert.equal((await proxy(remote("/modelos", {}, guest))).headers.get("Location"), `${PUBLIC}/`);
  assert.equal((await proxy(remote("/usuarios", {}, guest))).headers.get("Location"), `${PUBLIC}/`);
  assert.equal((await proxy(remote("/biblioteca", {}, guest))).headers.get("x-middleware-next"), "1");
});

test("cambiar la contraseña, restablecerla y cerrar sesión invalidan las sesiones", async () => {
  const phone = await signIn("amigo", "contraseña-2", "100.64.0.70");
  const tablet = await signIn("amigo", "contraseña-2", "100.64.0.70");

  const wrong = await password.PUT(remote("/api/auth/password", { method: "PUT", body: { current: "otra-cosa-mal", password: "contraseña-nueva" } }, phone));
  assert.equal(wrong.status, 400);
  const short = await password.PUT(remote("/api/auth/password", { method: "PUT", body: { current: "contraseña-2", password: "corta" } }, phone));
  assert.equal(short.status, 400);
  const changed = await password.PUT(remote("/api/auth/password", { method: "PUT", body: { current: "contraseña-2", password: "contraseña-nueva" } }, phone));
  assert.equal(changed.status, 200);
  const fresh = cookieOf(changed);
  assert.equal((await me.GET(remote("/api/auth/me", {}, phone))).status, 401, "la sesión anterior ya no vale");
  assert.equal((await me.GET(remote("/api/auth/me", {}, tablet))).status, 401, "ni las de otros dispositivos");
  assert.equal((await me.GET(remote("/api/auth/me", {}, fresh))).status, 200, "la petición que la cambió recibe una nueva");

  // La administración restablece la contraseña: obliga a cambiarla y cierra la sesión.
  const reset = await userRoute.PATCH(asOwner("/api/users/amigo", { method: "PATCH", body: { password: "temporal-123" } }), idParams("amigo"));
  assert.equal(reset.status, 200);
  assert.equal((await reset.json()).mustChangePassword, true);
  assert.equal((await me.GET(remote("/api/auth/me", {}, fresh))).status, 401);
  const after = await signIn("amigo", "temporal-123", "100.64.0.71");
  assert.equal((await (await me.GET(remote("/api/auth/me", {}, after))).json()).mustChangePassword, true);

  const out = await logout.POST(remote("/api/auth/logout", { method: "POST" }, after));
  assert.equal(out.status, 200);
  assert.match(out.headers.get("Set-Cookie")!, /^nexusjutsu_user=; .*Max-Age=0; Secure$/);
  assert.equal((await me.GET(remote("/api/auth/me", {}, after))).status, 401);
  assert.equal((await logout.POST(remote("/api/auth/logout", { method: "POST", headers: { Origin: "https://atacante.example" } }, after))).status, 403);
});

test("gestión de cuentas por la administración: reglas y ?archivos al eliminar", async () => {
  const list = await usersRouteList();
  assert.deepEqual(list.map((user) => user.id).sort(), ["amigo", "duenio"]);
  // Sin cuenta propia (contraseña Basic; con cuentas, «dev» ya no existe) tampoco se puede quedar sin administración.
  process.env.NEXUSJUTSU_PASSWORD = "contraseña-basic-1";
  try {
    const basic = { Authorization: `Basic ${Buffer.from("nexusjutsu:contraseña-basic-1").toString("base64")}` };
    assert.equal((await userRoute.PATCH(local("/api/users/duenio", { method: "PATCH", body: { role: "guest" }, headers: basic }), idParams("duenio"))).status, 409);
    assert.equal((await userRoute.DELETE(local("/api/users/duenio?archivos=conservar", { method: "DELETE", headers: basic }), idParams("duenio"))).status, 409);
  } finally {
    delete process.env.NEXUSJUTSU_PASSWORD;
  }
  // Un administrador con cuenta no puede eliminarse ni desactivarse.
  const owner = await signIn("duenio", "contraseña-1", "100.64.0.80");
  assert.equal((await userRoute.PATCH(remote("/api/users/duenio", { method: "PATCH", body: { disabled: true } }, owner), idParams("duenio"))).status, 409);
  assert.equal((await userRoute.DELETE(remote("/api/users/duenio?archivos=borrar", { method: "DELETE" }, owner), idParams("duenio"))).status, 409);

  const promoted = await userRoute.PATCH(remote("/api/users/amigo", { method: "PATCH", body: { role: "admin" } }, owner), idParams("amigo"));
  assert.equal((await promoted.json()).role, "admin");
  assert.equal((await userRoute.DELETE(remote("/api/users/amigo?archivos=quizas", { method: "DELETE" }, owner), idParams("amigo"))).status, 400);
  const session = await signIn("amigo", "temporal-123", "100.64.0.81");
  const removed = await userRoute.DELETE(remote("/api/users/amigo?archivos=conservar", { method: "DELETE" }, owner), idParams("amigo"));
  assert.equal(removed.status, 200);
  assert.equal((await me.GET(remote("/api/auth/me", {}, session))).status, 401, "sus sesiones se borran con la cuenta");
  assert.equal((await userRoute.DELETE(remote("/api/users/amigo", { method: "DELETE" }, owner), idParams("amigo"))).status, 404);
});

test("detrás de tailscale serve: Host pc.tail1234.ts.net, con y sin X-Forwarded-Proto, pasa el CSRF y la sesión", async () => {
  const guest = await signIn("duenio", "contraseña-1", "100.64.0.70");
  const host = "pc.tail1234.ts.net";
  const origin = `https://${host}`;
  const base = { Host: host, Origin: origin, "Sec-Fetch-Site": "same-origin", "X-Forwarded-For": "100.64.0.70" };
  const req = (path: string, headers: Record<string, string>, method = "GET", body?: unknown) =>
    new Request(`${LOCAL}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { "content-type": "application/json", Cookie: guest, ...headers } });

  // Con X-Forwarded-Proto: https (lo normal con tailscale serve).
  const withProto = { ...base, "X-Forwarded-Proto": "https" };
  assert.equal((await me.GET(req("/api/auth/me", withProto))).status, 200);
  assert.equal((await projects.POST(req("/api/projects", withProto, "POST", { name: "Desde el móvil" }))).status, 201);
  assert.equal((await projects.GET(req("/api/projects", withProto))).status, 200);
  assert.equal((await proxy(req("/biblioteca", withProto))).headers.get("x-middleware-next"), "1");

  // Sin X-Forwarded-Proto: basta con que el host del Origin coincida con el Host.
  assert.equal((await me.GET(req("/api/auth/me", base))).status, 200);
  assert.equal((await projects.POST(req("/api/projects", base, "POST", { name: "Sin cabecera de proto" }))).status, 201);
  assert.equal((await proxy(req("/biblioteca", base))).headers.get("x-middleware-next"), "1");

  // Un Origin de otro sitio sigue rechazado, y sin sesión la redirección apunta al host público en https.
  assert.equal((await projects.POST(req("/api/projects", { ...withProto, Origin: "https://atacante.example" }, "POST", { name: "x" }))).status, 403);
  const anon = await proxy(new Request(`${LOCAL}/biblioteca`, { headers: { Host: host, "X-Forwarded-Proto": "https" } }));
  assert.equal(anon.headers.get("Location"), `${origin}/entrar?next=%2Fbiblioteca`);
});

test("cuenta creada por la administración: login, 403 en todo salvo me/password/logout y acceso normal tras cambiarla", async () => {
  const created = await usersRoute.POST(asOwner("/api/users", { method: "POST", body: { username: "nueva", password: "temporal-nueva", role: "guest" } }));
  assert.equal(created.status, 201);
  assert.equal((await created.json()).mustChangePassword, true);

  const cookie = await signIn("nueva", "temporal-nueva", "100.64.0.80");
  assert.equal((await me.GET(remote("/api/auth/me", {}, cookie))).status, 200);
  assert.equal((await (await me.GET(remote("/api/auth/me", {}, cookie))).json()).mustChangePassword, true);
  for (const [name, response] of [
    ["GET /api/settings", await settings.GET(remote("/api/settings", {}, cookie))],
    ["GET /api/projects", await projects.GET(remote("/api/projects", {}, cookie))],
    ["GET /api/engine", await engine.GET(remote("/api/engine", {}, cookie))],
  ] as [string, Response][]) {
    assert.equal(response.status, 403, name);
    assert.equal((await response.json()).error, "Cambia tu contraseña temporal para continuar.", name);
  }

  const changed = await password.PUT(remote("/api/auth/password", { method: "PUT", body: { current: "temporal-nueva", password: "contraseña-nueva" }, headers: { "X-Forwarded-For": "100.64.0.80" } }, cookie));
  assert.equal(changed.status, 200, await changed.clone().text());
  const fresh = cookieOf(changed);
  assert.equal((await (await me.GET(remote("/api/auth/me", {}, fresh))).json()).mustChangePassword, false);
  assert.equal((await settings.GET(remote("/api/settings", {}, fresh))).status, 200);
  assert.equal((await projects.GET(remote("/api/projects", {}, fresh))).status, 200);
  assert.equal((await logout.POST(remote("/api/auth/logout", { method: "POST" }, fresh))).status, 200);
});

test("el administrador principal del asistente no queda marcado con contraseña temporal", async () => {
  const owner = await signIn("duenio", "contraseña-1", "100.64.0.81");
  assert.equal((await (await me.GET(remote("/api/auth/me", {}, owner))).json()).mustChangePassword, false);
  const list = (await (await usersRoute.GET(asOwner("/api/users"))).json()) as { id: string; mustChangePassword?: boolean }[];
  assert.notEqual(list.find((user) => user.id === "duenio")?.mustChangePassword, true);
  assert.equal(list.find((user) => user.id === "nueva")?.mustChangePassword, false);
});
