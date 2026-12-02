// Fase 6: cola por turnos de las herramientas nuevas contra un ComfyUI simulado, con una cuenta de administración y dos
// invitados (Ana y Beto). Un solo trabajo activo, rotación entre dueños, adelantar, cancelar en espera, reanudar tras un
// reinicio, fallos que no bloquean y posiciones/espera en GET /api/queue sin revelar trabajos ajenos.
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { Generation, HardwareInfo, QueueEntry } from "../lib/contracts.ts";
import { FakeComfy, makePng } from "./fake-comfy.ts";
import { accounts, form, params, remote } from "./ownership-helpers.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-queue-"));
process.env.COMFYUI_INPUT_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-queue-input-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const generations = await import("../app/api/generations/route.ts");
const cancel = await import("../app/api/generations/[id]/cancel/route.ts");
const queueRoute = await import("../app/api/queue/route.ts");
const advanceRoute = await import("../app/api/queue/[id]/adelantar/route.ts");
const { setRequestDeps } = await import("../lib/tools/requests.ts");
const { runsIdle, activeRunIds, simulateRestart, resumeRuns } = await import("../lib/tools/runner.ts");
const { setSchedulerDeps } = await import("../lib/queue/scheduler.ts");
const { getGeneration, generationDir, updateGeneration } = await import("../lib/library/generations.ts");
const { updateSettings } = await import("../lib/settings.ts");

const HARDWARE: HardwareInfo = {
  detectedAt: "2026-12-02T00:00:00Z", os: { platform: "win32", release: "10", name: "Windows 11", arch: "x64" }, cpu: { model: "x", cores: 8, threads: 16 }, ramMB: 65536,
  gpus: [{ name: "RTX 4090", vendor: "nvidia", vramTotalMB: 24576, driver: "560", cudaVersion: "12.6", computeCapability: "8.9" }], disks: [], warnings: [],
};
setRequestDeps({ installed: async () => new Set(["real-esrgan-x4plus"]), hardware: async () => HARDWARE });
const fake = await new FakeComfy().start();
process.env.COMFYUI_URL = fake.url;
await updateSettings({ region: "US", translatePrompts: false });
after(async () => {
  await releaseAll();
  await fake.stop();
});

const { admin, ana, beto } = await accounts();
const png = makePng(8, 8, (x) => x * 30);
const upscale = () => form({ tool: "image-upscale", modelId: "real-esrgan-x4plus", params: JSON.stringify({ seed: 1 }), "input.image": new File([new Uint8Array(png)], "a.png", { type: "image/png" }) });
async function json<T>(response: Response | Promise<Response>, status: number): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  assert.equal(resolved.status, status, text);
  return JSON.parse(text) as T;
}
const create = (cookie: string) => json<Generation>(generations.POST(remote(cookie, "/api/generations", { method: "POST", body: upscale() })), 202);
const queueOf = (cookie: string) => json<QueueEntry[]>(queueRoute.GET(remote(cookie, "/api/queue")), 200);
const running = () => fake.prompts.filter((job) => job.state !== "done").length;
async function until(check: () => boolean | Promise<boolean>, what: string) {
  for (let i = 0; i < 250; i++) { if (await check()) return; await new Promise((r) => setTimeout(r, 20)); }
  assert.fail(`No llegó a pasar: ${what}`);
}
async function releaseAll() {
  fake.mode = "success";
  for (const job of fake.prompts) job.release?.();
  await runsIdle();
}
/** Ocupa la máquina con un trabajo de la administración retenido en ComfyUI. */
async function busy() {
  fake.mode = "hold";
  const blocker = await create(admin);
  await until(() => running() === 1 && activeRunIds().length === 1, "el primer trabajo llega a ComfyUI");
  return blocker;
}
const startOrder = async (ids: string[]) => (await Promise.all(ids.map((id) => getGeneration(id)))).sort((a, b) => a.startedAt!.localeCompare(b.startedAt!)).map((item) => item.id);

test("un solo trabajo activo; rotación justa A,A,A,B → A,B,A,A; posiciones globales sin datos ajenos", async () => {
  const blocker = await busy();
  const a1 = await create(ana), a2 = await create(ana), a3 = await create(ana), b1 = await create(beto);
  for (const item of [a1, a2, a3, b1]) assert.equal(item.stage, "queued");
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(running(), 1, "a ComfyUI solo llega un trabajo");
  assert.deepEqual(activeRunIds(), [blocker.id]);

  const forAna = await queueOf(ana);
  assert.deepEqual(forAna.filter((item) => item.stage === "queued").map((item) => [item.id, item.position, item.total]), [[a1.id, 1, 4], [a2.id, 3, 4], [a3.id, 4, 4]]);
  assert.ok(!forAna.some((item) => item.id === b1.id || item.id === blocker.id), "Ana no ve trabajos ajenos");
  assert.ok(forAna.every((item) => item.ownerName === null));
  assert.ok(forAna.every((item) => item.etaSeconds === null), "sin trabajos terminados no hay estimación");
  const forBeto = await queueOf(beto);
  assert.deepEqual(forBeto.map((item) => [item.id, item.position, item.total]), [[b1.id, 2, 4]]);
  const forAdmin = await queueOf(admin);
  assert.deepEqual(forAdmin.filter((item) => item.position !== null).map((item) => [item.ownerName, item.position]), [["ana", 1], ["beto", 2], ["ana", 3], ["ana", 4]]);
  assert.equal(forAdmin.find((item) => item.id === blocker.id)?.ownerName, "duenio");

  await releaseAll();
  assert.deepEqual(await startOrder([a1.id, a2.id, a3.id, b1.id]), [a1.id, b1.id, a2.id, a3.id]);
  const all = await Promise.all([blocker, a1, b1, a2, a3].map((item) => getGeneration(item.id)));
  assert.ok(all.every((item) => item.stage === "completed"), JSON.stringify(all.map((item) => [item.stage, item.error])));
  for (let i = 1; i < all.length; i++) assert.ok(all[i].startedAt! >= all[i - 1].finishedAt!, "ninguno empieza antes de que termine el anterior");
});

test("un solo dueño: sus trabajos van seguidos y en orden; con datos, GET /api/queue estima la espera", async () => {
  await busy();
  const jobs = [await create(ana), await create(ana), await create(ana)];
  const forAna = (await queueOf(ana)).filter((item) => item.stage === "queued");
  assert.deepEqual(forAna.map((item) => item.position), [1, 2, 3]);
  assert.ok(forAna.every((item) => typeof item.etaSeconds === "number" && item.etaSeconds >= 0), JSON.stringify(forAna.map((item) => item.etaSeconds)));
  assert.ok(forAna[0].etaSeconds! <= forAna[1].etaSeconds! && forAna[1].etaSeconds! <= forAna[2].etaSeconds!);
  await releaseAll();
  assert.deepEqual(await startOrder(jobs.map((item) => item.id)), jobs.map((item) => item.id));
});

test("adelantar: solo la administración (403 para invitados); pasa delante de la rotación", async () => {
  await busy();
  const a1 = await create(ana), b1 = await create(beto), b2 = await create(beto);
  const advance = (cookie: string, id: string) => advanceRoute.POST(remote(cookie, `/api/queue/${id}/adelantar`, { method: "POST" }), params({ id }));
  await json(advance(ana, b2.id), 403);
  await json(advance(beto, b2.id), 403);
  const moved = await json<Generation>(advance(admin, b2.id), 200);
  assert.equal(moved.priority, 1);
  assert.equal((await queueOf(beto)).find((item) => item.id === b2.id)?.position, 1);
  await releaseAll();
  assert.deepEqual(await startOrder([a1.id, b1.id, b2.id]), [b2.id, a1.id, b1.id]);
  await json(advance(admin, b2.id), 409);
});

test("cancelar en espera: sale de la cola sin tocar ComfyUI; la administración cancela el de cualquiera", async () => {
  await busy();
  const a1 = await create(ana), b1 = await create(beto);
  const calls = fake.calls.length;
  const prompts = fake.prompts.length;
  const own = await json<Generation>(cancel.POST(remote(ana, `/api/generations/${a1.id}/cancel`, { method: "POST" }), params({ id: a1.id })), 200);
  assert.equal(own.stage, "canceled");
  await json(cancel.POST(remote(ana, `/api/generations/${b1.id}/cancel`, { method: "POST" }), params({ id: b1.id })), 404);
  const byAdmin = await json<Generation>(cancel.POST(remote(admin, `/api/generations/${b1.id}/cancel`, { method: "POST" }), params({ id: b1.id })), 200);
  assert.equal(byAdmin.stage, "canceled");
  assert.deepEqual(fake.calls.slice(calls), [], "ninguna llamada a ComfyUI");
  await releaseAll();
  assert.equal(fake.prompts.length, prompts, "los cancelados nunca llegan a ComfyUI");
  assert.equal((await getGeneration(a1.id)).startedAt, null);
});

test("si un trabajo falla, el siguiente arranca igualmente", async () => {
  await busy();
  const broken = await create(ana), next = await create(beto);
  await rm(join(await generationDir(broken), "inputs"), { recursive: true, force: true });
  await releaseAll();
  assert.equal((await getGeneration(broken.id)).stage, "failed");
  assert.equal((await getGeneration(next.id)).stage, "completed");
});

test("legado: mientras el modo clásico tiene un trabajo activo, la cola espera y luego sigue", async () => {
  let legacy = true;
  setSchedulerDeps({ legacyBusy: () => legacy, retryMs: 30 });
  try {
    const waiting = await create(ana);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal((await getGeneration(waiting.id)).stage, "queued");
    legacy = false;
    await until(async () => (await getGeneration(waiting.id)).stage === "completed", "la cola sigue al terminar el trabajo clásico");
  } finally {
    setSchedulerDeps({});
  }
});

test("reinicio: lo que esperaba se reanuda en su turno; lo que se ejecutaba sin ejecutor queda fallido", async () => {
  const [w1, w2, orphan] = [await create(ana), await create(beto), await create(ana)];
  await runsIdle();
  // Estado guardado como si la app se hubiera cerrado con un trabajo a medias y dos en espera.
  const queuedAt = (minute: number) => new Date(Date.UTC(2026, 11, 2, 9, minute)).toISOString();
  await updateGeneration(w1.id, { stage: "queued", queuedAt: queuedAt(1), startedAt: null, finishedAt: null, outputs: [] });
  await updateGeneration(w2.id, { stage: "queued", queuedAt: queuedAt(2), startedAt: null, finishedAt: null, outputs: [] });
  await updateGeneration(orphan.id, { stage: "generating", finishedAt: null, outputs: [] });
  simulateRestart();
  await resumeRuns(); // lo que hace la primera petición a /api/generations o /api/queue tras arrancar
  await runsIdle();
  const failed = await getGeneration(orphan.id);
  assert.equal(failed.stage, "failed");
  assert.match(failed.error!, /se reinició mientras se generaba/);
  for (const id of [w1.id, w2.id]) assert.equal((await getGeneration(id)).stage, "completed");
});
