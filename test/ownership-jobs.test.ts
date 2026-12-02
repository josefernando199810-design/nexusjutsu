// Fase 4: rutas heredadas (/api/jobs, /api/picture) y borrar una cuenta con sus datos (borrar o conservar).
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Character, Generation, Project } from "../lib/contracts.ts";
import { accounts, createGuest, form, local, params, png, remote } from "./ownership-helpers.ts";
import { fakeProxy } from "./proxy.ts";
import { useRegion } from "./region.ts";
import * as store from "../lib/store/index.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_WATCH_MS = "40";
const dataDir = await useRegion("OTHER");
const proxy = await fakeProxy();
process.env.COMFY_BASE_URL = proxy.url;
process.env.COMFYUI_URL = `${proxy.url}/`;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;
delete process.env.COMFY_API_KEY;

const jobs = await import("../app/api/jobs/route.ts");
const job = await import("../app/api/jobs/[id]/route.ts");
const events = await import("../app/api/jobs/[id]/events/route.ts");
const outputs = await import("../app/api/jobs/[id]/outputs/[outputId]/route.ts");
const picture = await import("../app/api/picture/route.ts");
const generations = await import("../app/api/generations/route.ts");
const one = await import("../app/api/generations/[id]/route.ts");
const files = await import("../app/api/generations/[id]/files/[name]/route.ts");
const projects = await import("../app/api/projects/route.ts");
const characters = await import("../app/api/characters/route.ts");
const photo = await import("../app/api/characters/[id]/photos/[file]/route.ts");
const userRoute = await import("../app/api/users/[id]/route.ts");
const { updateGeneration, deleteGeneration } = await import("../lib/library/generations.ts");
const { getSettings } = await import("../lib/settings.ts");
const { idle } = await import("../lib/library/watcher.ts");

const { admin, ana, beto } = await accounts();
const outputsDir = (await getSettings()).outputsDir;

test.after(async () => {
  for (const item of proxy.jobs.values()) if (item.status === "queued") proxy.finish(item.id, "canceled");
  await idle();
  // Como en library-jobs: las subidas se liberan cuando el trabajo termina; se espera antes de cerrar el proxy.
  const inputs = (globalThis as { [key: symbol]: Map<string, unknown> })[Symbol.for("openjutsu.inputs")];
  for (let waited = 0; inputs.size > 0 && waited < 8000; waited += 40) await sleep(40);
  await proxy.close();
});

let unique = 0;
const mp4 = () => new File([new Uint8Array([0, 0, 0, 0x18]), "ftypisom", `clip ${++unique}`], "clip.mp4", { type: "video/mp4" });
const SIMPLE = { mode: "simple", role: "una bailarina", resolution: "480p", motion: "512", seed: "1", clip_seconds: "6", steps: "8", model: "base.safetensors" };
const submit = (cookie: string) => jobs.POST(remote(cookie, "/api/jobs", { method: "POST", body: form({ ...SIMPLE, video: mp4(), picture: png(`p${++unique}`) }) }));
async function json<T>(response: Response | Promise<Response>, status: number): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  assert.equal(resolved.status, status, text);
  return JSON.parse(text) as T;
}
const jobGet = (cookie: string, id: string) => job.GET(remote(cookie, `/api/jobs/${id}`), params({ id }));

test("modo clásico: POST /api/jobs y /api/picture solo para administración", async () => {
  assert.equal((await submit(ana)).status, 403);
  assert.equal((await picture.GET(remote(ana, "/api/picture?id=x"))).status, 403);
  assert.equal((await picture.POST(remote(ana, "/api/picture", { method: "POST", body: { prepared: "x" } }))).status, 403);
  const created = await json<{ id: string; generationId: string }>(submit(admin), 202);
  const generation = await json<Generation>(one.GET(remote(admin, `/api/generations/${created.generationId}`), params({ id: created.generationId })), 200);
  assert.equal(generation.ownerId, "duenio");
  assert.ok(existsSync(join(outputsDir, "usuarios", "duenio", generation.id, "inputs", "video-1.mp4")), "insumos en la carpeta del dueño");
});

test("/api/jobs/[id]: el dueño de la generación decide; sin generación, solo administración; lo demás es 404", async () => {
  const created = await json<{ id: string; generationId: string }>(submit(admin), 202);
  const id = created.id;
  const result = proxy.output(id, "image/png", "VISTA");
  // De la administración: un invitado no lo ve por ninguna ruta.
  assert.equal((await jobGet(ana, id)).status, 404);
  assert.equal((await job.DELETE(remote(ana, `/api/jobs/${id}`, { method: "DELETE" }), params({ id }))).status, 404);
  assert.equal((await events.GET(remote(ana, `/api/jobs/${id}/events`), params({ id }))).status, 404);
  assert.equal((await outputs.GET(remote(ana, `/api/jobs/${id}/outputs/${result.id}`), params({ id, outputId: result.id }))).status, 404);
  assert.equal((await jobGet(admin, id)).status, 200);

  // Si la generación es de Ana, Ana sí lo ve y Beto no.
  await updateGeneration(created.generationId, { ownerId: "ana" });
  assert.equal((await jobGet(ana, id)).status, 200);
  assert.equal((await outputs.GET(remote(ana, `/api/jobs/${id}/outputs/${result.id}`), params({ id, outputId: result.id }))).status, 200);
  assert.equal((await jobGet(beto, id)).status, 404);
  const controller = new AbortController();
  const stream = await events.GET(new Request(remote(ana, `/api/jobs/${id}/events`), { signal: controller.signal }), params({ id }));
  assert.equal(stream.status, 200);
  controller.abort();
  await stream.body?.cancel();

  // Sin generación (trabajo sin registrar): solo la administración.
  await deleteGeneration(created.generationId);
  assert.equal((await jobGet(ana, id)).status, 404);
  assert.equal((await jobGet(admin, id)).status, 200);
  proxy.finish(id, "canceled");
});

// Datos de un invitado: una generación con archivo, otra en curso, un proyecto y un personaje con foto.
async function seed(cookie: string, owner: string) {
  const done = await json<Generation>(generations.POST(remote(cookie, "/api/generations", { method: "POST", body: { tool: "text-to-image", title: `De ${owner}` } })), 201);
  const folder = join(outputsDir, "usuarios", owner, done.id, "outputs");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "resultado.png"), owner);
  await updateGeneration(done.id, { outputs: [{ name: "resultado.png", kind: "image", bytes: owner.length }] });
  const pending = await json<Generation>(generations.POST(remote(cookie, "/api/generations", { method: "POST", body: { tool: "text-to-image", stage: "pending" } })), 201);
  const project = await json<Project>(projects.POST(remote(cookie, "/api/projects", { method: "POST", body: { name: `Proyecto de ${owner}` } })), 201);
  const character = await json<Character>(characters.POST(remote(cookie, "/api/characters", { method: "POST", body: form({ name: owner, photo: png(owner) }) })), 201);
  return { done, pending, project, character };
}
const adminIds = async (path: string, route: (request: Request) => Promise<Response>) => (await json<{ id: string }[]>(route(remote(admin, path)), 200)).map((item) => item.id);

const savePreset = (ownerId: string) => store.insert("user-presets", { ownerId, tool: "text-to-image", name: `de ${ownerId}`, params: {}, recommended: false, submittedToAdmin: true, createdAt: "", updatedAt: "" });
const presetOf = async (id: string) => (await store.list<{ id: string; ownerId: string | null; submittedToAdmin: boolean }>("user-presets")).find((item) => item.id === id);

test("borrar una cuenta con archivos=borrar elimina sus registros y sus carpetas, y cancela antes lo que tenía en curso", async () => {
  const data = await seed(ana, "ana");
  const anaPreset = await savePreset("ana");
  const others = await json<Generation>(generations.POST(local("/api/generations", { method: "POST", body: { tool: "text-to-image" } })), 201);
  const response = await userRoute.DELETE(local("/api/users/ana?archivos=borrar", { method: "DELETE" }), params({ id: "ana" }));
  assert.deepEqual(await json(response, 200), { ok: true, archivos: "borrar" });
  const gens = await adminIds("/api/generations", generations.GET);
  for (const id of [data.done.id, data.pending.id]) assert.ok(!gens.includes(id));
  assert.ok(gens.includes(others.id), "lo de otros no se toca");
  assert.ok(!(await adminIds("/api/projects", projects.GET)).includes(data.project.id));
  assert.ok(!(await adminIds("/api/characters", characters.GET)).includes(data.character.id));
  assert.ok(!existsSync(join(outputsDir, "usuarios", "ana")));
  assert.ok(!existsSync(join(dataDir, "characters", "usuarios", "ana")));
  assert.equal(await presetOf(anaPreset.id), undefined, "sus configuraciones se borran");
});

test("borrar una cuenta con archivos=conservar deja sus datos solo para administración, también si se crea otra cuenta con su nombre", async () => {
  const data = await seed(beto, "beto");
  const betoPreset = await savePreset("beto");
  const response = await userRoute.DELETE(local("/api/users/beto?archivos=conservar", { method: "DELETE" }), params({ id: "beto" }));
  assert.deepEqual(await json(response, 200), { ok: true, archivos: "conservar" });
  const kept = await json<Generation>(one.GET(remote(admin, `/api/generations/${data.done.id}`), params({ id: data.done.id })), 200);
  assert.equal(kept.ownerId, undefined, "sin dueño");
  const pending = await json<Generation>(one.GET(remote(admin, `/api/generations/${data.pending.id}`), params({ id: data.pending.id })), 200);
  assert.equal(pending.stage, "canceled", "lo que estaba en curso se cancela");
  const served = await files.GET(remote(admin, `/api/generations/${data.done.id}/files/resultado.png`), params({ id: data.done.id, name: "resultado.png" }));
  assert.equal(await served.text(), "beto", "el archivo sigue disponible para la administración");
  const file = data.character.photos[0].file;
  assert.equal((await photo.GET(remote(admin, `/api/characters/${data.character.id}/photos/${file}`), params({ id: data.character.id, file }))).status, 200);
  assert.ok((await adminIds("/api/projects", projects.GET)).includes(data.project.id));
  assert.ok(!existsSync(join(outputsDir, "usuarios", "beto")));
  const keptPreset = await presetOf(betoPreset.id);
  assert.equal(keptPreset?.ownerId, null, "sus configuraciones pasan a la administración");
  assert.equal(keptPreset?.submittedToAdmin, false);

  // Una cuenta nueva con el mismo nombre no hereda nada.
  const again = await createGuest("beto");
  assert.deepEqual(await json(generations.GET(remote(again, "/api/generations")), 200), []);
  assert.deepEqual(await json(projects.GET(remote(again, "/api/projects")), 200), []);
  assert.deepEqual(await json(characters.GET(remote(again, "/api/characters")), 200), []);
  assert.equal((await one.GET(remote(again, `/api/generations/${data.done.id}`), params({ id: data.done.id }))).status, 404);
});
