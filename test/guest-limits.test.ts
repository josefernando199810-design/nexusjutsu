// Fase 7: límites para invitados (trabajos en la cola, duración, lado largo y pasos). La administración no tiene límites.
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { Generation, HardwareInfo, Settings } from "../lib/contracts.ts";
import { FakeComfy, makeMp4, makePng } from "./fake-comfy.ts";
import { accounts, form, params, remote } from "./ownership-helpers.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-guest-limits-"));
process.env.COMFYUI_INPUT_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-guest-limits-input-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const generations = await import("../app/api/generations/route.ts");
const retry = await import("../app/api/generations/[id]/retry/route.ts");
const settingsRoute = await import("../app/api/settings/route.ts");
const { setRequestDeps } = await import("../lib/tools/requests.ts");
const { runsIdle } = await import("../lib/tools/runner.ts");
const { updateSettings } = await import("../lib/settings.ts");

const HARDWARE: HardwareInfo = {
  detectedAt: "2026-12-02T00:00:00Z", os: { platform: "win32", release: "10", name: "Windows 11", arch: "x64" }, cpu: { model: "x", cores: 8, threads: 16 }, ramMB: 65536,
  gpus: [{ name: "RTX 4090", vendor: "nvidia", vramTotalMB: 24576, driver: "560", cudaVersion: "12.6", computeCapability: "8.9" }], disks: [], warnings: [],
};
setRequestDeps({ installed: async () => new Set(["real-esrgan-x4plus", "wan-2.2-ti2v-5b"]), hardware: async () => HARDWARE });
const fake = await new FakeComfy().start();
process.env.COMFYUI_URL = fake.url;
await updateSettings({ region: "US", translatePrompts: false });
after(async () => {
  for (const job of fake.prompts) job.release?.();
  fake.mode = "success";
  await runsIdle();
  await fake.stop();
});

const { admin, ana } = await accounts();
const png = makePng(20, 20, (x) => x * 10);
const image = () => new File([new Uint8Array(png)], "a.png", { type: "image/png" });
const video = () => new File([new Uint8Array(makeMp4(150, 30, 64, 36))], "v.mp4", { type: "video/mp4" });
const create = (cookie: string, fields: Record<string, string | File>) => generations.POST(remote(cookie, "/api/generations", { method: "POST", body: form(fields) }));
const upscale = (extra: Record<string, unknown> = {}) => ({ tool: "image-upscale", modelId: "real-esrgan-x4plus", params: JSON.stringify({ seed: 1, ...extra }), "input.image": image() });
const limits = (cookie: string, guestLimits: Partial<Settings["guestLimits"]>) => settingsRoute.PUT(remote(cookie, "/api/settings", { method: "PUT", body: { guestLimits } }));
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

test("límites: valores por defecto, validación y solo la administración los cambia", async () => {
  const current = await json<Settings>(settingsRoute.GET(remote(admin, "/api/settings")), 200);
  assert.deepEqual(current.guestLimits, { maxQueued: 10, maxDurationSec: null, maxLongSidePx: null, maxSteps: null, maxUploadMB: 200, maxStorageGB: null });
  await json(limits(ana, { maxQueued: 50 }), 403);
  assert.match((await json<{ error: string }>(limits(admin, { maxQueued: 0 }), 400)).error, /entre 1 y 100/);
  assert.match((await json<{ error: string }>(limits(admin, { maxSteps: 2.5 }), 400)).error, /pasos máximos/);
  assert.match((await json<{ error: string }>(limits(admin, { otro: 1 } as never), 400)).error, /no existe/);
  const saved = await json<Settings>(limits(admin, { maxDurationSec: 20 }), 200);
  assert.deepEqual(saved.guestLimits, { maxQueued: 10, maxDurationSec: 20, maxLongSidePx: null, maxSteps: null, maxUploadMB: 200, maxStorageGB: null }, "se conserva lo demás");
  await json(limits(admin, { maxDurationSec: null }), 200);
});

test("trabajos en la cola: el invitado recibe 429 al llegar al máximo (también al repetir); la administración no tiene límite", async () => {
  await json(limits(admin, { maxQueued: 2 }), 200);
  fake.mode = "hold";
  const first = await json<Generation>(create(ana, upscale()), 202);
  await json<Generation>(create(ana, upscale()), 202);
  const third = await json<{ error: string }>(create(ana, upscale()), 429);
  assert.equal(third.error, "Ya tienes 2 trabajos en la cola (máximo 2). Espera a que terminen.");
  const again = await json<{ error: string }>(retry.POST(remote(ana, `/api/generations/${first.id}/retry`, { method: "POST" }), params({ id: first.id })), 429);
  assert.match(again.error, /Ya tienes 2 trabajos/);
  await json<Generation>(create(admin, upscale()), 202);
  await json<Generation>(create(admin, upscale()), 202);
  await json<Generation>(create(admin, upscale()), 202);
  await release();
  await json<Generation>(create(ana, upscale()), 202);
  await runsIdle();
  await json(limits(admin, { maxQueued: 10 }), 200);
});

test("lado largo: 400 con el máximo si el resultado lo supera (20 px × 4 = 80 px)", async () => {
  await json(limits(admin, { maxLongSidePx: 64 }), 200);
  const refused = await json<{ error: string }>(create(ana, upscale()), 400);
  assert.equal(refused.error, "El resultado tendría 80 px de lado largo y el máximo para invitados es 64 px. Elige un formato, una calidad o una ampliación menores.");
  await json<Generation>(create(admin, upscale()), 202);
  await json(limits(admin, { maxLongSidePx: 80 }), 200);
  await json<Generation>(create(ana, upscale()), 202);
  await runsIdle();
  await json(limits(admin, { maxLongSidePx: null }), 200);
});

test("duración: 400 si el vídeo dura más del máximo; recortándolo pasa", async () => {
  await json(limits(admin, { maxDurationSec: 3 }), 200);
  const fields = (extra: Record<string, unknown> = {}) => ({ tool: "video-upscale", modelId: "real-esrgan-x4plus", confirmWarnings: "true", params: JSON.stringify({ seed: 1, ...extra }), "input.video": video() });
  const refused = await json<{ error: string }>(create(ana, fields()), 400);
  assert.equal(refused.error, "El vídeo duraría 5 s y el máximo para invitados es 3 s. Acorta la duración.");
  await json<Generation>(create(ana, fields({ durationSeconds: 3 })), 202);
  await json<Generation>(create(admin, fields()), 202);
  await runsIdle();
  await json(limits(admin, { maxDurationSec: null }), 200);
});

test("pasos: 400 si la calidad elegida usa más pasos que el máximo (Wan 2.2 5B: 20 en estándar, 12 en borrador)", async () => {
  await json(limits(admin, { maxSteps: 15 }), 200);
  const fields = (quality: string) => ({ tool: "text-to-video", modelId: "wan-2.2-ti2v-5b", prompt: "un gato", confirmWarnings: "true", params: JSON.stringify({ seed: 1, quality, durationSeconds: 2 }) });
  const refused = await json<{ error: string }>(create(ana, fields("standard")), 400);
  assert.equal(refused.error, "Con esta calidad el modelo usaría 20 pasos y el máximo para invitados es 15. Elige una calidad más baja.");
  await json<Generation>(create(ana, fields("draft")), 202);
  await json<Generation>(create(admin, fields("high")), 202);
  await runsIdle();
  await json(limits(admin, { maxSteps: null }), 200);
});
