import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-store-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const store = await import("../lib/store/index.ts");

test("dataDir usa NEXUSJUTSU_DATA_DIR y, sin ella, la carpeta local", () => {
  assert.equal(store.dataDir(), dir);
  const previous = process.env.NEXUSJUTSU_DATA_DIR;
  delete process.env.NEXUSJUTSU_DATA_DIR;
  assert.match(store.dataDir(), /\.nexusjutsu-data$/);
  process.env.NEXUSJUTSU_DATA_DIR = previous;
});

test("insert, get, list, update y remove con ids aleatorios", async () => {
  const a = await store.insert<{ id: string; name: string }>("things", { name: "uno" });
  const b = await store.insert<{ id: string; name: string }>("things", { name: "dos" });
  assert.match(a.id, /^[0-9a-f-]{36}$/);
  assert.notEqual(a.id, b.id);
  assert.deepEqual((await store.list<{ id: string; name: string }>("things")).map((item) => item.name), ["uno", "dos"]);
  assert.equal((await store.get<{ id: string; name: string }>("things", a.id))?.name, "uno");
  const updated = await store.update<{ id: string; name: string }>("things", a.id, { name: "UNO" });
  assert.equal(updated?.name, "UNO");
  assert.equal(updated?.id, a.id, "el id no se puede cambiar");
  assert.equal(await store.update("things", "no-existe", { name: "x" }), null);
  assert.equal(await store.remove("things", a.id), true);
  assert.equal(await store.remove("things", a.id), false);
  assert.equal(await store.get("things", a.id), null);
  assert.equal((await store.list("things")).length, 1);
});

test("las escrituras concurrentes no se pierden y no quedan temporales", async () => {
  await Promise.all(Array.from({ length: 40 }, (_, i) => store.insert("many", { n: i })));
  const items = await store.list<{ id: string; n: number }>("many");
  assert.equal(items.length, 40);
  assert.deepEqual(items.map((item) => item.n).sort((x, y) => x - y), Array.from({ length: 40 }, (_, i) => i));
  assert.deepEqual((await readdir(join(dir, "db"))).filter((name) => name.endsWith(".tmp")), []);
});

test("un archivo corrupto se aparta como .corrupt-<fecha> y se empieza vacío con un aviso", async (t) => {
  await mkdir(join(dir, "db"), { recursive: true });
  await writeFile(join(dir, "db", "broken.json"), "{not json");
  const warnings: string[] = [];
  t.mock.method(console, "warn", (message: string) => warnings.push(String(message)));
  assert.deepEqual(await store.list("broken"), []);
  const files = await readdir(join(dir, "db"));
  assert.ok(files.some((name) => /^broken\.json\.corrupt-/.test(name)), files.join(","));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /corrupto/);
  await store.insert("broken", { ok: true });
  assert.equal(JSON.parse(await readFile(join(dir, "db", "broken.json"), "utf8")).length, 1);
});

test("un archivo ausente es una colección vacía", async () => {
  assert.deepEqual(await store.list("never"), []);
});

test("los nombres de colección no pueden salir de db/", async () => {
  await assert.rejects(() => store.list("../fuera"), /colección/);
});

test("los documentos sueltos (ajustes) se leen y escriben de forma atómica", async () => {
  assert.equal(await store.readDoc("doc", null), null);
  await store.writeDoc("doc", { a: 1 });
  assert.deepEqual(await store.readDoc("doc", null), { a: 1 });
});
