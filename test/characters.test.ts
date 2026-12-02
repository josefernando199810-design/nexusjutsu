import assert from "node:assert/strict";
import { access, mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-characters-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const list = await import("../app/api/characters/route.ts");
const one = await import("../app/api/characters/[id]/route.ts");
const photos = await import("../app/api/characters/[id]/photos/route.ts");
const photo = await import("../app/api/characters/[id]/photos/[file]/route.ts");

const url = (path: string) => `http://127.0.0.1:3000${path}`;
const json = (method: string, path: string, body: unknown) => new Request(url(path), { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
let unique = 0;
const png = (extra = 0) => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), `foto ${++unique}`, "x".repeat(extra)], "mi foto.png", { type: "image/png" });
const jpg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), `jpg ${++unique}`], "cara.jpg", { type: "image/jpeg" });
const upload = (path: string, fields: [string, string | File][]) => {
  const form = new FormData();
  for (const [name, value] of fields) form.append(name, value);
  return new Request(url(path), { method: "POST", body: form });
};

async function create(name = "Ana", description = "") {
  const response = await list.POST(json("POST", "/api/characters", { name, description }));
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  return response.json();
}

test("crea, lee, modifica y lista personajes", async () => {
  const character = await create("Ana", "pelo largo");
  assert.deepEqual([character.name, character.description, character.photos], ["Ana", "pelo largo", []]);
  await access(join(dir, "characters", character.id)).catch(() => {});
  const patched = await one.PATCH(json("PATCH", `/api/characters/${character.id}`, { name: "Ana María" }), params({ id: character.id }));
  assert.equal((await patched.json()).name, "Ana María");
  const got = await (await one.GET(new Request(url("/")), params({ id: character.id }))).json();
  assert.equal(got.description, "pelo largo");
  assert.ok((await (await list.GET(new Request(url("/api/characters")))).json()).some((item: { id: string }) => item.id === character.id));
  for (const body of [{ name: "" }, { name: 5 }, { description: 5 }, { nope: 1 }]) {
    const response = await one.PATCH(json("PATCH", `/api/characters/${character.id}`, body), params({ id: character.id }));
    assert.equal(response.status, 400, JSON.stringify(body));
  }
  assert.equal((await list.POST(json("POST", "/api/characters", { name: "  " }))).status, 400);
  assert.equal((await one.GET(new Request(url("/")), params({ id: "no-valido" }))).status, 404);
});

test("las fotos se guardan por contenido, la primera es la principal y se pueden servir", async () => {
  const character = await create("Fotos");
  const response = await photos.POST(upload(`/api/characters/${character.id}/photos`, [["photo", png()], ["photo", jpg()], ["kind", "body"]]), params({ id: character.id }));
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  const updated = await response.json();
  assert.equal(updated.photos.length, 2);
  assert.deepEqual(updated.photos.map((item: { main: boolean }) => item.main), [true, false]);
  assert.ok(updated.photos.every((item: { kind: string }) => item.kind === "body"));
  assert.match(updated.photos[0].file, /^[0-9a-f-]{36}\.png$/);
  assert.match(updated.photos[1].file, /^[0-9a-f-]{36}\.jpg$/);
  assert.deepEqual((await readdir(join(dir, "characters", character.id))).sort(), updated.photos.map((item: { file: string }) => item.file).sort());

  const served = await photo.GET(new Request(url("/")), params({ id: character.id, file: updated.photos[0].file }));
  assert.equal(served.status, 200);
  assert.equal(served.headers.get("Content-Type"), "image/png");
  assert.equal(served.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal((await served.arrayBuffer()).byteLength, 8 + "foto".length + String(unique - 1).length + 1);

  const main = await one.PATCH(json("PATCH", `/api/characters/${character.id}`, { mainPhoto: updated.photos[1].file }), params({ id: character.id }));
  assert.deepEqual((await main.json()).photos.map((item: { main: boolean }) => item.main), [false, true]);
  const badMain = await one.PATCH(json("PATCH", `/api/characters/${character.id}`, { mainPhoto: "otra.png" }), params({ id: character.id }));
  assert.equal(badMain.status, 400);
});

test("main=true en una foto nueva sustituye a la principal; al borrar la principal otra la releva", async () => {
  const character = await create("Principal");
  const path = `/api/characters/${character.id}/photos`;
  await photos.POST(upload(path, [["photo", png()]]), params({ id: character.id }));
  const second = await (await photos.POST(upload(path, [["photo", png()], ["main", "true"], ["kind", "face"]]), params({ id: character.id }))).json();
  assert.equal(second.photos.filter((item: { main: boolean }) => item.main).length, 1);
  assert.equal(second.photos[1].main, true);
  const removed = await photo.DELETE(new Request(url("/"), { method: "DELETE" }), params({ id: character.id, file: second.photos[1].file }));
  const after = await removed.json();
  assert.deepEqual(after.photos.map((item: { main: boolean }) => item.main), [true]);
  await assert.rejects(() => access(join(dir, "characters", character.id, second.photos[1].file)));
  assert.equal((await photo.DELETE(new Request(url("/"), { method: "DELETE" }), params({ id: character.id, file: second.photos[1].file }))).status, 404);
});

test("rechaza archivos que no son imágenes, tipos de foto desconocidos y más de 12 fotos", async () => {
  const character = await create("Límites");
  const path = `/api/characters/${character.id}/photos`;
  const fake = new File(["<html>no soy una foto</html>"], "foto.png", { type: "image/png" });
  let response = await photos.POST(upload(path, [["photo", fake]]), params({ id: character.id }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /PNG, JPEG o WebP/);
  response = await photos.POST(upload(path, [["photo", png()], ["kind", "cuerpo"]]), params({ id: character.id }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /face, body o outfit/);
  response = await photos.POST(upload(path, []), params({ id: character.id }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /Añade al menos una foto/);
  for (let i = 0; i < 12; i++) {
    assert.equal((await photos.POST(upload(path, [["photo", png()]]), params({ id: character.id }))).status, 201);
  }
  response = await photos.POST(upload(path, [["photo", png()]]), params({ id: character.id }));
  assert.equal(response.status, 400);
  assert.match((await response.json()).error, /máximo 12 fotos/);
  assert.equal((await readdir(join(dir, "characters", character.id))).length, 12, "la foto rechazada no queda en disco");
});

test("cada foto admite como máximo 25 MB", async () => {
  const character = await create("Pesada");
  const big = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), new Uint8Array(25 * 1024 * 1024)], "grande.png", { type: "image/png" });
  const response = await photos.POST(upload(`/api/characters/${character.id}/photos`, [["photo", big]]), params({ id: character.id }));
  assert.equal(response.status, 413);
  assert.match((await response.json()).error, /25 MB/);
});

test("path traversal: solo se sirven las fotos registradas", async () => {
  const character = await create("Seguro");
  const other = await create("Otro");
  const added = await (await photos.POST(upload(`/api/characters/${other.id}/photos`, [["photo", png()]]), params({ id: other.id }))).json();
  for (const file of ["../../db/characters.json", "..\\..\\db\\characters.json", "/etc/passwd", added.photos[0].file, "%2e%2e%2fsecreto"]) {
    const response = await photo.GET(new Request(url("/")), params({ id: character.id, file }));
    assert.equal(response.status, 404, file);
    assert.doesNotMatch(await response.text(), /"name"|root:/);
  }
  assert.equal((await photo.GET(new Request(url("/")), params({ id: "../x", file: "a.png" }))).status, 404);
});

test("POST /api/characters acepta también multipart con fotos", async () => {
  const response = await list.POST(upload("/api/characters", [["name", "Con fotos"], ["description", "x"], ["photo", png()], ["photo", png()]]));
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  const character = await response.json();
  assert.equal(character.photos.length, 2);
  assert.equal(character.photos[0].main, true);
  const bad = await list.POST(upload("/api/characters", [["name", "Mala"], ["photo", new File(["no"], "a.png", { type: "image/png" })]]));
  assert.equal(bad.status, 400);
  const names = (await (await list.GET(new Request(url("/")))).json()).map((item: { name: string }) => item.name);
  assert.ok(!names.includes("Mala"), "un personaje con fotos inválidas no se crea");
});

test("borrar un personaje elimina su carpeta y su registro", async () => {
  const character = await create("Efímero");
  await photos.POST(upload(`/api/characters/${character.id}/photos`, [["photo", png()]]), params({ id: character.id }));
  await access(join(dir, "characters", character.id));
  const response = await one.DELETE(new Request(url("/"), { method: "DELETE" }), params({ id: character.id }));
  assert.equal(response.status, 200);
  await assert.rejects(() => access(join(dir, "characters", character.id)));
  assert.equal((await one.GET(new Request(url("/")), params({ id: character.id }))).status, 404);
  assert.ok(!(await readFile(join(dir, "db", "characters.json"), "utf8")).includes(character.id));
});
