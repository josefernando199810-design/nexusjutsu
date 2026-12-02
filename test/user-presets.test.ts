import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-presets-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const login = await import("../app/api/auth/login/route.ts");
const setup = await import("../app/api/auth/setup/route.ts");
const usersRoute = await import("../app/api/users/route.ts");
const passwordRoute = await import("../app/api/auth/password/route.ts");
const presets = await import("../app/api/configuraciones/route.ts");
const preset = await import("../app/api/configuraciones/[id]/route.ts");
const recommend = await import("../app/api/configuraciones/[id]/recomendar/route.ts");
const submit = await import("../app/api/configuraciones/[id]/enviar/route.ts");

const LOCAL = "http://127.0.0.1:3000";
const PUBLIC = "https://equipo.tailnet.ts.net";
type Init = { method?: string; body?: unknown };

// Equipo local (principal «dev», administrador sin cuenta) o navegador remoto con la cookie de una cuenta.
function as(path: string, { method = "GET", body }: Init = {}, cookie?: string) {
  const headers: Record<string, string> = cookie
    ? { Host: "equipo.tailnet.ts.net", "X-Forwarded-Proto": "https", "X-Forwarded-For": "100.64.0.7", Origin: PUBLIC, "Sec-Fetch-Site": "same-origin", Cookie: cookie }
    : { Host: "127.0.0.1:3000", Origin: LOCAL, "Sec-Fetch-Site": "same-origin" };
  return new Request(`${LOCAL}${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...headers, "content-type": "application/json" } });
}
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

async function signIn(username: string, password: string) {
  const response = await login.POST(as("/api/auth/login", { method: "POST", body: { username, password } }, "x=1"));
  assert.equal(response.status, 200, await response.clone().text());
  return response.headers.get("Set-Cookie")!.split(";")[0];
}

const created = await setup.POST(as("/api/auth/setup", { method: "POST", body: { username: "duenio", password: "contraseña-1" } }));
assert.equal(created.status, 201);
// El asistente desde este equipo deja la sesión del administrador abierta: con cuentas, una petición local sin sesión ya
// no es administración (revisión de seguridad, punto 7).
const setupCookie = created.headers.get("Set-Cookie")!.split(";")[0];
for (const name of ["ana", "beto", "carla"]) {
  assert.equal((await usersRoute.POST(as("/api/users", { method: "POST", body: { username: name, password: "temporal-2-abc", role: "guest" } }, setupCookie))).status, 201);
}
// Las cuentas que crea la administración nacen con contraseña temporal: se cambia antes de usarlas.
async function firstLogin(username: string) {
  const temporary = await signIn(username, "temporal-2-abc");
  const changed = await passwordRoute.PUT(as("/api/auth/password", { method: "PUT", body: { current: "temporal-2-abc", password: "contraseña-2" } }, temporary));
  assert.equal(changed.status, 200, await changed.clone().text());
  return changed.headers.get("Set-Cookie")!.split(";")[0];
}
const ana = await firstLogin("ana");
const beto = await firstLogin("beto");
const carla = await firstLogin("carla");
const adminCookie = await signIn("duenio", "contraseña-1");

const params = { quality: "high", format: "16:9", variations: 2, options: {} };
const create = (cookie: string | undefined, body: unknown) => presets.POST(as("/api/configuraciones", { method: "POST", body }, cookie));
const names = async (cookie: string | undefined, query = "") => ((await (await presets.GET(as(`/api/configuraciones${query}`, {}, cookie))).json()).presets as { name: string }[]).map((p) => p.name);

test("crear, listar por herramienta, renombrar, cambiar parámetros y borrar", async () => {
  const response = await create(ana, { tool: "text-to-image", name: "  Retrato  ", params });
  assert.equal(response.status, 201);
  const made = await response.json();
  assert.equal(made.name, "Retrato");
  assert.equal(made.recommended, false);
  assert.equal(made.submittedToAdmin, false);
  assert.equal(made.mine, true);
  assert.deepEqual(made.params, params);
  assert.ok((await create(ana, { tool: "text-to-video", name: "Vídeo", params })).ok);

  assert.deepEqual(await names(ana), ["Retrato", "Vídeo"]);
  assert.deepEqual(await names(ana, "?tool=text-to-image"), ["Retrato"]);
  assert.equal((await presets.GET(as("/api/configuraciones?tool=nada", {}, ana))).status, 400);

  const patched = await preset.PATCH(as(`/api/configuraciones/${made.id}`, { method: "PATCH", body: { name: "Retrato 2", params: { quality: "draft" } } }, ana), idParams(made.id));
  assert.equal(patched.status, 200);
  const after = await patched.json();
  assert.equal(after.name, "Retrato 2");
  assert.deepEqual(after.params, { quality: "draft" });
  assert.equal((await preset.PATCH(as(`/api/configuraciones/${made.id}`, { method: "PATCH", body: {} }, ana), idParams(made.id))).status, 400);

  assert.equal((await preset.DELETE(as(`/api/configuraciones/${made.id}`, { method: "DELETE" }, ana), idParams(made.id))).status, 200);
  assert.equal((await preset.DELETE(as(`/api/configuraciones/${made.id}`, { method: "DELETE" }, ana), idParams(made.id))).status, 404);
  assert.deepEqual(await names(ana), ["Vídeo"]);
});

test("validación del nombre, la herramienta y los parámetros", async () => {
  assert.equal((await create(ana, { tool: "text-to-image", name: "   ", params })).status, 400);
  assert.equal((await create(ana, { tool: "text-to-image", name: "x".repeat(61), params })).status, 400);
  assert.equal((await create(ana, { tool: "text-to-image", name: "x".repeat(60), params })).status, 201);
  assert.equal((await create(ana, { tool: "no-existe", name: "A", params })).status, 400);
  assert.equal((await create(ana, { tool: "text-to-image", name: "A", params: [1] })).status, 400);
  assert.equal((await create(ana, { tool: "text-to-image", name: "A", params: "texto" })).status, 400);
  assert.equal((await create(ana, { tool: "text-to-image", name: "A", params: { grande: "x".repeat(33 * 1024) } })).status, 413);
  assert.equal((await create(ana, { tool: "text-to-image", name: "A", params: { justo: "x".repeat(31 * 1024) } })).status, 201);
});

test("máximo de 50 configuraciones por usuario", async () => {
  for (let i = 0; i < 50; i++) assert.equal((await create(beto, { tool: "image-edit", name: `C${i}`, params })).status, 201, `C${i}`);
  const over = await create(beto, { tool: "image-edit", name: "Una más", params });
  assert.equal(over.status, 409);
  assert.match((await over.json()).error, /50/);
  assert.equal((await create(ana, { tool: "image-edit", name: "Otra de Ana", params })).status, 201, "el límite es por usuario");
});

test("un invitado no ve ni toca las de otro (404) y solo ve las recomendadas ajenas", async () => {
  const made = await (await create(ana, { tool: "image-upscale", name: "Solo de Ana", params })).json();
  assert.ok(!(await names(beto, "?tool=image-upscale")).includes("Solo de Ana"));
  assert.equal((await preset.PATCH(as(`/api/configuraciones/${made.id}`, { method: "PATCH", body: { name: "Robada" } }, beto), idParams(made.id))).status, 404);
  assert.equal((await preset.DELETE(as(`/api/configuraciones/${made.id}`, { method: "DELETE" }, beto), idParams(made.id))).status, 404);
  assert.equal((await submit.POST(as(`/api/configuraciones/${made.id}/enviar`, { method: "POST" }, beto), idParams(made.id))).status, 404);
  assert.equal((await preset.PATCH(as("/api/configuraciones/no-es-un-id", { method: "PATCH", body: { name: "x" } }, beto), idParams("no-es-un-id"))).status, 404);
  assert.deepEqual(await names(ana, "?tool=image-upscale"), ["Solo de Ana"], "la de Ana sigue intacta");
});

test("un invitado no puede recomendar (403)", async () => {
  const made = await (await create(ana, { tool: "image-face-restore", name: "Caras", params })).json();
  assert.equal((await recommend.POST(as(`/api/configuraciones/${made.id}/recomendar`, { method: "POST" }, ana), idParams(made.id))).status, 403);
  assert.equal((await recommend.DELETE(as(`/api/configuraciones/${made.id}/recomendar`, { method: "DELETE" }, ana), idParams(made.id))).status, 403);
});

test("enviar al administrador marca submittedToAdmin y el administrador lo ve con su dueño", async () => {
  const made = await (await create(ana, { tool: "video-upscale", name: "Para el admin", params })).json();
  const sent = await submit.POST(as(`/api/configuraciones/${made.id}/enviar`, { method: "POST" }, ana), idParams(made.id));
  assert.equal(sent.status, 200);
  assert.equal((await sent.json()).submittedToAdmin, true);

  const all = (await (await presets.GET(as("/api/configuraciones?tool=video-upscale", {}, adminCookie))).json()) as { role: string; presets: { id: string; ownerId: string; ownerName: string; submittedToAdmin: boolean; mine: boolean }[] };
  assert.equal(all.role, "admin");
  const seen = all.presets.find((p) => p.id === made.id)!;
  assert.deepEqual([seen.ownerId, seen.ownerName, seen.submittedToAdmin, seen.mine], ["ana", "ana", true, false]);
  assert.equal((await submit.POST(as(`/api/configuraciones/${made.id}/enviar`, { method: "POST" }, adminCookie), idParams(made.id))).status, 400, "el administrador no se envía nada a sí mismo");
});

test("el administrador ve todas; recomendar la de un invitado crea una copia con ownerId null", async () => {
  const mineAna = await (await create(ana, { tool: "image-outfit", name: "Ropa de Ana", params })).json();
  await create(carla, { tool: "image-outfit", name: "Ropa de Carla", params });
  const own = await (await create(adminCookie, { tool: "image-outfit", name: "Ropa del admin", params })).json();
  assert.equal(own.ownerId, "duenio");

  assert.deepEqual(await names(adminCookie, "?tool=image-outfit"), ["Ropa de Ana", "Ropa de Carla", "Ropa del admin"]);
  assert.equal((await presets.GET(as("/api/configuraciones?tool=image-outfit"))).status, 401, "con cuentas, el equipo local sin sesión ya no es administración (punto 7)");

  const copied = await recommend.POST(as(`/api/configuraciones/${mineAna.id}/recomendar`, { method: "POST" }, adminCookie), idParams(mineAna.id));
  assert.equal(copied.status, 200);
  const copy = await copied.json();
  assert.notEqual(copy.id, mineAna.id);
  assert.equal(copy.ownerId, null);
  assert.equal(copy.recommended, true);
  assert.deepEqual(copy.params, params);
  const again = await (await recommend.POST(as(`/api/configuraciones/${mineAna.id}/recomendar`, { method: "POST" }, adminCookie), idParams(mineAna.id))).json();
  assert.equal(again.id, copy.id, "recomendar dos veces no duplica");

  // La original sigue siendo de Ana y sin recomendar; Carla ve la copia pero no la puede editar.
  const anaView = ((await (await presets.GET(as("/api/configuraciones?tool=image-outfit", {}, ana))).json()).presets as { id: string; ownerId: string | null; recommended: boolean }[]);
  assert.deepEqual(anaView.map((p) => [p.ownerId, p.recommended]).sort(), [["ana", false], [null, true]].sort());
  assert.deepEqual(await names(carla, "?tool=image-outfit"), ["Ropa de Ana", "Ropa de Carla"], "Carla: la suya y la recomendada, no la original de Ana");
  assert.equal((await preset.PATCH(as(`/api/configuraciones/${copy.id}`, { method: "PATCH", body: { name: "x" } }, carla), idParams(copy.id))).status, 404);
  assert.equal((await preset.DELETE(as(`/api/configuraciones/${copy.id}`, { method: "DELETE" }, carla), idParams(copy.id))).status, 404);

  // Una propia del administrador se marca en el sitio, y se puede quitar la recomendación.
  const marked = await (await recommend.POST(as(`/api/configuraciones/${own.id}/recomendar`, { method: "POST" }, adminCookie), idParams(own.id))).json();
  assert.equal(marked.id, own.id);
  assert.equal(marked.recommended, true);
  const unmarked = await recommend.DELETE(as(`/api/configuraciones/${own.id}/recomendar`, { method: "DELETE" }, adminCookie), idParams(own.id));
  assert.equal((await unmarked.json()).recommended, false);
  assert.ok(!(await names(carla, "?tool=image-outfit")).includes("Ropa del admin"));
  assert.equal((await recommend.POST(as("/api/configuraciones/00000000-0000-4000-8000-000000000000/recomendar", { method: "POST" }, adminCookie), idParams("00000000-0000-4000-8000-000000000000"))).status, 404);
});

test("el administrador puede borrar o renombrar cualquiera; sin sesión no hay acceso", async () => {
  const made = await (await create(ana, { tool: "image-background", name: "Fondo", params })).json();
  assert.equal((await preset.PATCH(as(`/api/configuraciones/${made.id}`, { method: "PATCH", body: { name: "Fondo renombrado" } }, adminCookie), idParams(made.id))).status, 200);
  assert.equal((await preset.DELETE(as(`/api/configuraciones/${made.id}`, { method: "DELETE" }, adminCookie), idParams(made.id))).status, 200);
  const anonymous = await presets.GET(as("/api/configuraciones", {}, "nexusjutsu_user=invalida"));
  assert.equal(anonymous.status, 401);
});
