import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-settings-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const { getSettings, updateSettings } = await import("../lib/settings.ts");
const { GET, PUT } = await import("../app/api/settings/route.ts");

test("los valores por defecto", async () => {
  assert.deepEqual(await getSettings(), {
    schema: 1, region: "US", profile: "auto", onboardingDone: false, translatePrompts: true, developerMode: false,
    externalApis: false, hasHfToken: false, dataDir: dir, modelsDir: join(dir, "models"), outputsDir: join(dir, "library"),
  });
});

test("updateSettings guarda y conserva el resto", async () => {
  const saved = await updateSettings({ region: "OTHER", onboardingDone: true });
  assert.equal(saved.region, "OTHER");
  assert.equal(saved.profile, "auto");
  assert.equal((await getSettings()).onboardingDone, true);
  assert.equal(JSON.parse(await readFile(join(dir, "db", "settings.json"), "utf8")).region, "OTHER");
});

test("rechaza tipos y valores no válidos con mensajes en español", async () => {
  const bad: [object, RegExp][] = [
    [{ region: "MARS" }, /región/],
    [{ profile: "turbo" }, /perfil/],
    [{ developerMode: "yes" }, /developerMode/],
    [{ translatePrompts: 1 }, /translatePrompts/],
    [{ modelsDir: "relativa/ruta" }, /ruta absoluta/],
    [{ outputsDir: 5 }, /ruta absoluta/],
    [{ nope: true }, /no existe/],
  ];
  for (const [patch, message] of bad) await assert.rejects(() => updateSettings(patch), message);
  assert.equal((await getSettings()).region, "OTHER");
});

test("dataDir y externalApis no se pueden cambiar", async () => {
  await assert.rejects(() => updateSettings({ dataDir: "/otro" }), /dataDir/);
  await assert.rejects(() => updateSettings({ externalApis: true }), /externalApis/);
  // Reenviar el valor actual (la interfaz envía el objeto entero) es inofensivo.
  assert.equal((await updateSettings({ dataDir: dir, externalApis: false })).dataDir, dir);
});

test("las rutas absolutas se aceptan y se normalizan", async () => {
  const target = resolve(dir, "mis-modelos");
  assert.equal((await updateSettings({ modelsDir: target })).modelsDir, target);
});

test("la ruta API devuelve y cambia los ajustes", async () => {
  const get = await GET(new Request("http://127.0.0.1:3000/api/settings"));
  assert.equal(get.status, 200);
  assert.equal((await get.json()).region, "OTHER");
  const put = await PUT(new Request("http://127.0.0.1:3000/api/settings", { method: "PUT", body: JSON.stringify({ profile: "quality" }), headers: { "Content-Type": "application/json" } }));
  assert.equal((await put.json()).profile, "quality");
  const bad = await PUT(new Request("http://127.0.0.1:3000/api/settings", { method: "PUT", body: JSON.stringify({ region: "XX" }), headers: { "Content-Type": "application/json" } }));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /región/);
  const broken = await PUT(new Request("http://127.0.0.1:3000/api/settings", { method: "PUT", body: "{no" }));
  assert.equal(broken.status, 400);
});

test("token de Hugging Face: hasHfToken en GET, PUT y DELETE de /api/settings/hf-token, el token nunca se devuelve", async (t) => {
  const route = await import("../app/api/settings/hf-token/route.ts");
  const token = "hf_" + "Zz9Yy8Xx7Ww6Vv5Uu4Tt".repeat(2);
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => Response.json({ name: "ana" })) as typeof fetch;
  t.after(() => { globalThis.fetch = realFetch; });
  const call = (handler: (r: Request) => Promise<Response>, method: string, body?: unknown) =>
    handler(new Request("http://localhost/api/settings/hf-token", { method, headers: { Host: "localhost", "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) }));
  const get = async () => (await GET(new Request("http://localhost/api/settings", { headers: { Host: "localhost" } }))).text();

  assert.equal(JSON.parse(await get()).hasHfToken, false);
  const bad = await call(route.PUT, "PUT", { token: "no-vale" });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /formato/);
  const ok = await call(route.PUT, "PUT", { token });
  assert.deepEqual(await ok.json(), { hasHfToken: true, user: "ana" });
  const text = await get();
  assert.equal(JSON.parse(text).hasHfToken, true);
  assert.ok(!text.includes(token));
  // reenviar el objeto entero (la interfaz lo hace) no cambia nada ni falla
  const put = await PUT(new Request("http://localhost/api/settings", { method: "PUT", headers: { Host: "localhost", "Content-Type": "application/json" }, body: text }));
  assert.equal(put.status, 200);
  assert.ok(!(await put.text()).includes(token));
  assert.equal((await call(route.DELETE, "DELETE")).status, 200);
  assert.equal(JSON.parse(await get()).hasHfToken, false);
});
