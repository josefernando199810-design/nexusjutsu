// Revisión de seguridad: registro manual que saltaba la cola (1), carrera de maxQueued (2) y disco de invitados (3).
// Ver docs/DISENO_MULTIUSUARIO.md, «Correcciones de la revisión de seguridad».
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { Character, Generation, HardwareInfo, Settings } from "../lib/contracts.ts";
import { FakeComfy, makePng } from "./fake-comfy.ts";
import { accounts, form, params, remote } from "./ownership-helpers.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

const dataDir = await mkdtemp(join(tmpdir(), "nexusjutsu-security-queue-"));
process.env.NEXUSJUTSU_DATA_DIR = dataDir;
process.env.COMFYUI_INPUT_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-security-queue-input-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const generations = await import("../app/api/generations/route.ts");
const one = await import("../app/api/generations/[id]/route.ts");
const characters = await import("../app/api/characters/route.ts");
const photos = await import("../app/api/characters/[id]/photos/route.ts");
const settingsRoute = await import("../app/api/settings/route.ts");
const { setRequestDeps } = await import("../lib/tools/requests.ts");
const { runsIdle, ENGINE_TAG } = await import("../lib/tools/runner.ts");
const { kick, enqueue } = await import("../lib/queue/scheduler.ts");
const { createGeneration, getGeneration, updateGeneration } = await import("../lib/library/generations.ts");
const { getSettings, updateSettings } = await import("../lib/settings.ts");

const HARDWARE: HardwareInfo = {
  detectedAt: "2026-12-02T00:00:00Z", os: { platform: "win32", release: "10", name: "Windows 11", arch: "x64" }, cpu: { model: "x", cores: 8, threads: 16 }, ramMB: 65536,
  gpus: [{ name: "RTX 4090", vendor: "nvidia", vramTotalMB: 24576, driver: "560", cudaVersion: "12.6", computeCapability: "8.9" }], disks: [], warnings: [],
};
setRequestDeps({ installed: async () => new Set(["real-esrgan-x4plus", "scail-2-int8"]), hardware: async () => HARDWARE });
const fake = await new FakeComfy().start();
process.env.COMFYUI_URL = fake.url;
await updateSettings({ region: "US", translatePrompts: false });
after(async () => {
  fake.mode = "success";
  for (const job of fake.prompts) job.release?.();
  await runsIdle();
  await fake.stop();
});

const { admin, ana, beto } = await accounts();
const outputsDir = (await getSettings()).outputsDir;
const png = makePng(20, 20, (x) => x * 10);
const image = () => new File([new Uint8Array(png)], "a.png", { type: "image/png" });
const bigImage = (bytes: number) => new File([new Uint8Array(png), new Uint8Array(bytes)], "grande.png", { type: "image/png" });
const upscale = () => ({ tool: "image-upscale", modelId: "real-esrgan-x4plus", params: JSON.stringify({ seed: 1 }), "input.image": image() });
const create = (cookie: string, fields: Record<string, string | File>) => generations.POST(remote(cookie, "/api/generations", { method: "POST", body: form(fields) }));
const manual = (cookie: string, body: Record<string, unknown>) => generations.POST(remote(cookie, "/api/generations", { method: "POST", body: { tool: "text-to-image", ...body } }));
const limits = (guestLimits: Partial<Settings["guestLimits"]>) => settingsRoute.PUT(remote(admin, "/api/settings", { method: "PUT", body: { guestLimits } }));
const TOOL_PARAMS = { engine: ENGINE_TAG, seed: 1, quality: "standard", format: "original", durationSeconds: null, negativePrompt: "", variations: 1, options: {}, translation: null, persons: null, detectionId: null, audioInputs: [], notes: [] };
async function json<T>(response: Response | Promise<Response>, status: number): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  assert.equal(resolved.status, status, text);
  return JSON.parse(text) as T;
}
async function release() {
  fake.mode = "success";
  for (const job of fake.prompts) job.release?.();
  await runsIdle();
}

test("1a. el registro manual es solo de administración", async () => {
  const refused = await manual(ana, { stage: "queued", params: TOOL_PARAMS });
  assert.equal(refused.status, 403);
  assert.equal((await manual(ana, { title: "Inofensivo" })).status, 403);
});

test("1a. el registro manual solo admite etapas terminales y ninguna clave reservada del motor", async () => {
  for (const stage of ["queued", "pending", "generating"]) {
    const response = await manual(admin, { stage });
    assert.equal(response.status, 400, stage);
    assert.match((await response.json()).error, /etapa/);
  }
  for (const key of ["engine", "detectionId", "persons"]) {
    const response = await manual(admin, { params: { [key]: key === "engine" ? ENGINE_TAG : "x" } });
    assert.equal(response.status, 400, key);
  }
  const done = await json<Generation>(manual(admin, { title: "Hecha a mano" }), 201);
  assert.equal(done.stage, "completed");
  assert.ok(done.finishedAt);
  for (const stage of ["failed", "canceled"]) assert.equal((await json<Generation>(manual(admin, { stage }), 201)).stage, stage);
});

test("1b. el planificador no ejecuta una generación «en espera» que no encoló el servidor; PATCH no toca la marca", async () => {
  const before = fake.prompts.length;
  const forged = await createGeneration({ tool: "image-upscale", title: "Colada", modelId: "real-esrgan-x4plus", stage: "queued", params: TOOL_PARAMS, ownerId: "ana" });
  await kick();
  await runsIdle();
  assert.equal(fake.prompts.length, before, "no llegó a ComfyUI");
  assert.notEqual((await getGeneration(forged.id)).stage, "completed");
  assert.equal((await getGeneration(forged.id)).startedAt, null);
  for (const body of [{ queuedAt: new Date().toISOString() }, { stage: "queued" }, { params: TOOL_PARAMS }]) {
    const response = await one.PATCH(remote(ana, `/api/generations/${forged.id}`, { method: "PATCH", body }), params({ id: forged.id }));
    assert.equal(response.status, 400);
  }
  await updateGeneration(forged.id, { stage: "canceled" });
});

test("1c. al ejecutarse se vuelve a comprobar que la detección es del dueño del trabajo", async () => {
  // Una detección terminada de Beto, con sus máscaras.
  const detection = await createGeneration({ tool: "detect-people", title: "De Beto", stage: "completed", ownerId: "beto" });
  const folder = join(outputsDir, "usuarios", "beto", detection.id, "outputs");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "mask.png"), png);
  await writeFile(join(folder, "detection.json"), JSON.stringify({ size: { width: 64, height: 64 }, seconds: 5, samples: [0], people: [{ index: 0, label: "Persona 1", firstFrameVisible: true, frames: [{ frame: 0, mask: "mask.png", area: 10 }] }] }));
  await updateGeneration(detection.id, { outputs: [{ name: "detection.json", kind: "json", bytes: 1 }] });
  // Un trabajo de Ana que la cita (como si hubiera esquivado la comprobación al crear) y que el servidor encola.
  const job = await createGeneration({
    tool: "character-swap", title: "Ajena", modelId: "scail-2-int8", stage: "pending", ownerId: "ana",
    params: { ...TOOL_PARAMS, persons: [{ index: 0, keep: false }], detectionId: detection.id },
  });
  fake.calls.length = 0;
  await enqueue(job.id);
  await runsIdle();
  const result = await getGeneration(job.id);
  assert.equal(result.stage, "failed");
  assert.match(result.error ?? "", /detección/);
  assert.ok(!fake.calls.some((call) => call.startsWith("POST /upload")), `no se subió nada: ${fake.calls.join(", ")}`);
});

test("1. un registro sin terminar ajeno a la cola no impide liberar la VRAM", async () => {
  await createGeneration({ tool: "text-to-image", title: "Antiguo a medias", stage: "pending" });
  fake.calls.length = 0;
  const job = await json<Generation>(create(admin, upscale()), 202);
  await runsIdle();
  assert.equal((await getGeneration(job.id)).stage, "completed");
  assert.ok(fake.calls.includes("POST /free"), fake.calls.join(", "));
});

test("2. ocho peticiones a la vez con maxQueued=1: solo se acepta una", async () => {
  await json(limits({ maxQueued: 1 }), 200);
  fake.mode = "hold";
  const responses = await Promise.all(Array.from({ length: 8 }, () => create(ana, upscale())));
  const statuses = responses.map((response) => response.status);
  assert.equal(statuses.filter((status) => status === 202).length, 1, statuses.join(","));
  assert.equal(statuses.filter((status) => status === 429).length, 7, statuses.join(","));
  await release();
  await json(limits({ maxQueued: 10 }), 200);
});

test("3. con la cola llena, el invitado recibe 429 sin que se lea el cuerpo de la subida", async () => {
  await json(limits({ maxQueued: 1 }), 200);
  fake.mode = "hold";
  await json(create(ana, upscale()), 202);
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { pulled++; controller.enqueue(new Uint8Array(1024)); } });
  const base = remote(ana, "/api/generations", { method: "POST", headers: { "content-type": "multipart/form-data; boundary=xyz" } });
  const response = await generations.POST(new Request(base, { body, duplex: "half" } as RequestInit));
  assert.equal(response.status, 429);
  assert.ok(pulled <= 1, `se leyeron ${pulled} trozos`);
  await release();
  await json(limits({ maxQueued: 10 }), 200);
});

test("3. tope de subida para invitados (maxUploadMB): trabajos y fotos de personajes; la administración no lo tiene", async () => {
  await json(limits({ maxUploadMB: 1 }), 200);
  const big = () => ({ ...upscale(), "input.image": bigImage(1.5 * 1024 * 1024) });
  const refused = await create(ana, big());
  assert.equal(refused.status, 413);
  assert.match((await refused.json()).error, /1 MB/);
  const photo = await characters.POST(remote(ana, "/api/characters", { method: "POST", body: form({ name: "Grande", photo: bigImage(1.5 * 1024 * 1024) }) }));
  assert.equal(photo.status, 413);
  const mine = await json<Character>(characters.POST(remote(ana, "/api/characters", { method: "POST", body: { name: "Vacío" } })), 201);
  const added = await photos.POST(remote(ana, `/api/characters/${mine.id}/photos`, { method: "POST", body: form({ photo: bigImage(1.5 * 1024 * 1024) }) }), params({ id: mine.id }));
  assert.equal(added.status, 413);
  await json(create(admin, big()), 202);
  await runsIdle();
  assert.equal((await getSettings()).guestLimits.maxUploadMB, 1);
  await json(limits({ maxUploadMB: 200 }), 200);
  assert.equal((await limits({ maxUploadMB: 0 })).status, 400);
  assert.equal((await limits({ maxUploadMB: 513 })).status, 400);
});

test("3. cuota de almacenamiento por invitado (maxStorageGB): por defecto sin límite", async () => {
  assert.equal((await getSettings()).guestLimits.maxStorageGB, null);
  const folder = join(outputsDir, "usuarios", "beto", "relleno");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "grande.bin"), new Uint8Array(2 * 1024 * 1024));
  await json(limits({ maxStorageGB: 0.001 }), 200);
  const refused = await create(beto, upscale());
  assert.equal(refused.status, 507);
  assert.match((await refused.json()).error, /almacenamiento/);
  const photo = await characters.POST(remote(beto, "/api/characters", { method: "POST", body: form({ name: "Otro", photo: image() }) }));
  assert.equal(photo.status, 507);
  await json(create(ana, upscale()), 202); // Ana sigue por debajo
  await runsIdle();
  await json(limits({ maxStorageGB: null }), 200);
  assert.equal((await limits({ maxStorageGB: -1 })).status, 400);
});
