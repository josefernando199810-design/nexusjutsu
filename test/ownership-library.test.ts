// Fase 4: cada invitado solo ve y usa lo suyo; la administración ve todo. Biblioteca, cola, proyectos y personajes.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Character, Generation, Project } from "../lib/contracts.ts";
import { accounts, form, LEGACY_ADMIN, local, params, png, remote, seedGeneration } from "./ownership-helpers.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

const dataDir = await mkdtemp(join(tmpdir(), "nexusjutsu-ownership-library-"));
process.env.NEXUSJUTSU_DATA_DIR = dataDir;
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const generations = await import("../app/api/generations/route.ts");
const one = await import("../app/api/generations/[id]/route.ts");
const files = await import("../app/api/generations/[id]/files/[name]/route.ts");
const cancel = await import("../app/api/generations/[id]/cancel/route.ts");
const retry = await import("../app/api/generations/[id]/retry/route.ts");
const queue = await import("../app/api/queue/route.ts");
const projects = await import("../app/api/projects/route.ts");
const project = await import("../app/api/projects/[id]/route.ts");
const characters = await import("../app/api/characters/route.ts");
const character = await import("../app/api/characters/[id]/route.ts");
const photos = await import("../app/api/characters/[id]/photos/route.ts");
const photo = await import("../app/api/characters/[id]/photos/[file]/route.ts");
const { updateGeneration } = await import("../lib/library/generations.ts");
const { createProject } = await import("../lib/library/projects.ts");
const charactersLib = await import("../lib/characters.ts");
const { getSettings } = await import("../lib/settings.ts");

const { admin, ana, beto } = await accounts();
const outputsDir = (await getSettings()).outputsDir;

async function json<T>(response: Response | Promise<Response>, status: number): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  assert.equal(resolved.status, status, text);
  return JSON.parse(text) as T;
}
const manual = (cookie: string, body: Record<string, unknown>) => generations.POST(remote(cookie, "/api/generations", { method: "POST", body: { tool: "text-to-image", ...body } }));
const list = async (cookie: string, query = "") => (await json<Generation[]>(generations.GET(remote(cookie, `/api/generations${query}`)), 200)).map((item) => item.id);

// Una generación de Ana con un archivo de salida real en su carpeta.
async function withOutput(generation: Generation) {
  const folder = join(outputsDir, "usuarios", generation.ownerId!, generation.id, "outputs");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "resultado.png"), "png");
  return updateGeneration(generation.id, { outputs: [{ name: "resultado.png", kind: "image", bytes: 3 }] });
}

const state = {} as { anaGen: Generation; anaPending: Generation; orphan: Generation; anaProject: Project; anaCharacter: Character; photoFile: string };

test("crear asigna el dueño y la carpeta usuarios/<id>; sin cuenta, sin dueño y la ruta de siempre", async () => {
  // El registro manual por la API es solo de administración (revisión de seguridad): lo de los invitados lo crea el servidor.
  assert.equal((await manual(ana, { title: "De Ana" })).status, 403);
  state.anaGen = await withOutput(await seedGeneration("ana", { title: "De Ana" }));
  assert.equal(state.anaGen.ownerId, "ana");
  assert.ok(existsSync(join(outputsDir, "usuarios", "ana", state.anaGen.id)), "carpeta del dueño");
  assert.ok(!existsSync(join(outputsDir, state.anaGen.id)));
  state.anaPending = await seedGeneration("ana", { title: "En curso de Ana", stage: "pending" });

  // Sin dueño: lo que crea la administración sin cuenta (con cuentas, una petición local sin sesión ya no lo es).
  assert.equal((await generations.POST(local("/api/generations", { method: "POST", body: { tool: "text-to-image", title: "Sin dueño" } }))).status, 401);
  state.orphan = await seedGeneration(null, { title: "Sin dueño" });
  assert.equal(state.orphan.ownerId, undefined);
  assert.ok(existsSync(join(outputsDir, state.orphan.id)), "sin dueño: carpeta de siempre");

  const adminGen = await json<Generation>(manual(admin, { title: "Del admin" }), 201);
  assert.equal(adminGen.ownerId, "duenio");
});

test("listas: cada invitado ve solo lo suyo (también con filtros y en la cola); la administración ve todo", async () => {
  const betoGen = await seedGeneration("beto", { title: "De Beto" });
  assert.deepEqual(await list(beto), [betoGen.id]);
  assert.deepEqual(await list(beto, "?tool=text-to-image"), [betoGen.id]);
  assert.deepEqual(await list(beto, "?q=ana"), []);
  assert.deepEqual(new Set(await list(ana)), new Set([state.anaGen.id, state.anaPending.id]));
  const all = await list(admin);
  for (const id of [state.anaGen.id, state.anaPending.id, state.orphan.id, betoGen.id]) assert.ok(all.includes(id));
  assert.deepEqual((await json<Generation[]>(queue.GET(remote(beto, "/api/queue")), 200)).map((item) => item.id), [betoGen.id]);
  const anaQueue = (await json<Generation[]>(queue.GET(remote(ana, "/api/queue")), 200)).map((item) => item.id);
  assert.equal(anaQueue[0], state.anaPending.id, "las no terminadas primero");
  assert.ok((await json<Generation[]>(queue.GET(remote(admin, "/api/queue")), 200)).some((item) => item.id === state.orphan.id));
});

test("por id: lo ajeno o sin dueño responde 404 (leer, archivo, cancelar, repetir, modificar, borrar)", async () => {
  const id = state.anaGen.id;
  for (const target of [id, state.orphan.id]) {
    assert.equal((await one.GET(remote(beto, `/api/generations/${target}`), params({ id: target }))).status, 404);
    assert.equal((await one.PATCH(remote(beto, `/api/generations/${target}`, { method: "PATCH", body: { favorite: true } }), params({ id: target }))).status, 404);
    assert.equal((await one.DELETE(remote(beto, `/api/generations/${target}`, { method: "DELETE" }), params({ id: target }))).status, 404);
    assert.equal((await retry.POST(remote(beto, `/api/generations/${target}/retry`, { method: "POST" }), params({ id: target }))).status, 404);
  }
  assert.equal((await files.GET(remote(beto, `/api/generations/${id}/files/resultado.png`), params({ id, name: "resultado.png" }))).status, 404);
  assert.equal((await cancel.POST(remote(beto, `/api/generations/${state.anaPending.id}/cancel`, { method: "POST" }), params({ id: state.anaPending.id }))).status, 404);

  // Su dueña y la administración sí.
  assert.equal((await one.GET(remote(ana, `/api/generations/${id}`), params({ id }))).status, 200);
  const served = await files.GET(remote(ana, `/api/generations/${id}/files/resultado.png`), params({ id, name: "resultado.png" }));
  assert.equal(served.status, 200);
  assert.equal(await served.text(), "png");
  assert.equal((await files.GET(remote(admin, `/api/generations/${id}/files/resultado.png`), params({ id, name: "resultado.png" }))).status, 200);
  assert.equal((await one.GET(remote(admin, `/api/generations/${state.orphan.id}`), params({ id: state.orphan.id }))).status, 200);
  assert.equal((await json<Generation>(one.PATCH(remote(ana, `/api/generations/${id}`, { method: "PATCH", body: { favorite: true } }), params({ id })), 200)).favorite, true);
  const canceled = await json<Generation>(cancel.POST(remote(ana, `/api/generations/${state.anaPending.id}/cancel`, { method: "POST" }), params({ id: state.anaPending.id })), 200);
  assert.equal(canceled.stage, "canceled");
});

test("repetir un trabajo del modo clásico es solo de administración, aunque sea propio", async () => {
  const classic = await seedGeneration("ana", { tool: "simple", title: "Clásico", params: { mode: "simple" } });
  const refused = await retry.POST(remote(ana, `/api/generations/${classic.id}/retry`, { method: "POST" }), params({ id: classic.id }));
  assert.equal(refused.status, 403);
  assert.match((await refused.json()).error, /administración/);
});

test("proyectos: lista, lectura, renombrar y borrar solo propios; no se vincula una generación a un proyecto ajeno", async () => {
  state.anaProject = await json<Project>(projects.POST(remote(ana, "/api/projects", { method: "POST", body: { name: "Proyecto de Ana" } })), 201);
  assert.equal(state.anaProject.ownerId, "ana");
  const orphanProject = await createProject(LEGACY_ADMIN, { name: "Sin dueño" });
  assert.equal(orphanProject.ownerId, undefined);
  const betoProject = await json<Project>(projects.POST(remote(beto, "/api/projects", { method: "POST", body: { name: "De Beto" } })), 201);

  assert.deepEqual((await json<Project[]>(projects.GET(remote(beto, "/api/projects")), 200)).map((item) => item.id), [betoProject.id]);
  assert.equal((await json<Project[]>(projects.GET(remote(admin, "/api/projects")), 200)).length, 3);
  const id = state.anaProject.id;
  for (const target of [id, orphanProject.id]) {
    assert.equal((await project.GET(remote(beto, `/api/projects/${target}`), params({ id: target }))).status, 404);
    assert.equal((await project.PATCH(remote(beto, `/api/projects/${target}`, { method: "PATCH", body: { name: "robado" } }), params({ id: target }))).status, 404);
    assert.equal((await project.DELETE(remote(beto, `/api/projects/${target}`, { method: "DELETE" }), params({ id: target }))).status, 404);
  }
  assert.equal((await project.GET(remote(ana, `/api/projects/${id}`), params({ id }))).status, 200);
  assert.equal((await project.GET(remote(admin, `/api/projects/${orphanProject.id}`), params({ id: orphanProject.id }))).status, 200);

  // Vincular con PATCH (el registro manual ya no está abierto a invitados).
  const betoGen = (await list(beto))[0];
  assert.equal((await one.PATCH(remote(beto, `/api/generations/${betoGen}`, { method: "PATCH", body: { projectId: id } }), params({ id: betoGen }))).status, 400);
  assert.equal((await one.PATCH(remote(beto, `/api/generations/${betoGen}`, { method: "PATCH", body: { projectId: orphanProject.id } }), params({ id: betoGen }))).status, 400);
  const linked = await json<Generation>(one.PATCH(remote(ana, `/api/generations/${state.anaGen.id}`, { method: "PATCH", body: { projectId: id } }), params({ id: state.anaGen.id })), 200);
  assert.equal(linked.projectId, id);
  assert.equal((await json<Generation>(one.PATCH(remote(beto, `/api/generations/${betoGen}`, { method: "PATCH", body: { projectId: betoProject.id } }), params({ id: betoGen })), 200)).projectId, betoProject.id);
  // La administración puede vincular a cualquier proyecto.
  assert.equal((await one.PATCH(remote(admin, `/api/generations/${betoGen}`, { method: "PATCH", body: { projectId: orphanProject.id } }), params({ id: betoGen }))).status, 200);
});

test("personajes: carpeta propia, lista, lectura, fotos, modificar y borrar solo propios", async () => {
  state.anaCharacter = await json<Character>(characters.POST(remote(ana, "/api/characters", { method: "POST", body: form({ name: "Ana personaje", photo: png("a") }) })), 201);
  assert.equal(state.anaCharacter.ownerId, "ana");
  state.photoFile = state.anaCharacter.photos[0].file;
  const folder = join(dataDir, "characters", "usuarios", "ana", state.anaCharacter.id);
  assert.ok(existsSync(join(folder, state.photoFile)), "foto en la carpeta del dueño");
  const orphan = await charactersLib.createFromRequest(LEGACY_ADMIN, new Request("http://127.0.0.1:3000/api/characters", { method: "POST", body: form({ name: "Sin dueño", photo: png("o") }) }));
  assert.ok(existsSync(join(dataDir, "characters", orphan.id, orphan.photos[0].file)), "sin dueño: carpeta de siempre");
  const betoCharacter = await json<Character>(characters.POST(remote(beto, "/api/characters", { method: "POST", body: { name: "Beto personaje" } })), 201);

  assert.deepEqual((await json<Character[]>(characters.GET(remote(beto, "/api/characters")), 200)).map((item) => item.id), [betoCharacter.id]);
  assert.equal((await json<Character[]>(characters.GET(remote(admin, "/api/characters")), 200)).length, 3);
  const id = state.anaCharacter.id;
  for (const target of [{ id, file: state.photoFile }, { id: orphan.id, file: orphan.photos[0].file }]) {
    const p = params({ id: target.id });
    assert.equal((await character.GET(remote(beto, `/api/characters/${target.id}`), p)).status, 404);
    assert.equal((await character.PATCH(remote(beto, `/api/characters/${target.id}`, { method: "PATCH", body: { name: "robado" } }), params({ id: target.id }))).status, 404);
    assert.equal((await photos.POST(remote(beto, `/api/characters/${target.id}/photos`, { method: "POST", body: form({ photo: png("b") }) }), params({ id: target.id }))).status, 404);
    assert.equal((await photo.GET(remote(beto, `/api/characters/${target.id}/photos/${target.file}`), params(target))).status, 404);
    assert.equal((await photo.DELETE(remote(beto, `/api/characters/${target.id}/photos/${target.file}`, { method: "DELETE" }), params(target))).status, 404);
    assert.equal((await character.DELETE(remote(beto, `/api/characters/${target.id}`, { method: "DELETE" }), params({ id: target.id }))).status, 404);
  }
  assert.equal((await photo.GET(remote(ana, `/api/characters/${id}/photos/${state.photoFile}`), params({ id, file: state.photoFile }))).status, 200);
  assert.equal((await photo.GET(remote(admin, `/api/characters/${id}/photos/${state.photoFile}`), params({ id, file: state.photoFile }))).status, 200);
  const more = await json<Character>(photos.POST(remote(ana, `/api/characters/${id}/photos`, { method: "POST", body: form({ photo: png("c") }) }), params({ id })), 201);
  assert.equal(more.photos.length, 2);
  assert.ok(existsSync(join(folder, more.photos[1].file)));
  assert.equal((await json<Character>(character.PATCH(remote(ana, `/api/characters/${id}`, { method: "PATCH", body: { name: "Renombrado" } }), params({ id })), 200)).name, "Renombrado");
  assert.equal((await character.DELETE(remote(beto, `/api/characters/${betoCharacter.id}`, { method: "DELETE" }), params({ id: betoCharacter.id }))).status, 200);
});

test("borrar una generación propia quita su carpeta de usuarios/<id>", async () => {
  const id = state.anaGen.id;
  assert.equal((await one.DELETE(remote(ana, `/api/generations/${id}`, { method: "DELETE" }), params({ id }))).status, 200);
  assert.ok(!existsSync(join(outputsDir, "usuarios", "ana", id)));
});
