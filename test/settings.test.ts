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
    externalApis: false, dataDir: dir, modelsDir: join(dir, "models"), outputsDir: join(dir, "library"),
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
