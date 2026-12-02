import assert from "node:assert/strict";
import { readFile, readdir, access } from "node:fs/promises";
import { register } from "node:module";
import { join } from "node:path";
import test from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fakeProxy } from "./proxy.ts";
import { useRegion } from "./region.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

process.env.NEXUSJUTSU_WATCH_MS = "40";
const dataDir = await useRegion("OTHER");
const proxy = await fakeProxy();
process.env.COMFY_BASE_URL = proxy.url;
process.env.COMFYUI_URL = `${proxy.url}/`;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.COMFY_API_KEY;
const jobs = await import("../app/api/jobs/route.ts");
const one = await import("../app/api/generations/[id]/route.ts");
const retry = await import("../app/api/generations/[id]/retry/route.ts");
const cancel = await import("../app/api/generations/[id]/cancel/route.ts");
const files = await import("../app/api/generations/[id]/files/[name]/route.ts");
const { updateSettings } = await import("../lib/settings.ts");
const { stageForNode } = await import("../lib/library/stages.ts");
const { idle } = await import("../lib/library/watcher.ts");

test.after(async () => {
  for (const job of proxy.jobs.values()) if (job.status === "queued") proxy.finish(job.id, "canceled");
  await idle();
  const inputs = (globalThis as { [key: symbol]: Map<string, unknown> })[Symbol.for("openjutsu.inputs")];
  await until(() => inputs.size === 0);
  await proxy.close();
});

let unique = 0;
const mp4 = () => new File([new Uint8Array([0, 0, 0, 0x18]), "ftypisom", `clip ${++unique}`], "clip.mp4", { type: "video/mp4" });
const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), `photo ${++unique}`], "photo.png", { type: "image/png" });
const SIMPLE = { mode: "simple", role: "una bailarina", resolution: "480p", motion: "512", seed: "1", clip_seconds: "6", steps: "8", model: "base.safetensors" };
const params = <T extends object = object>(id: string, extra?: T) => ({ params: Promise.resolve({ id, ...extra } as { id: string } & T) });

function post(fields: Record<string, string | File>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  return jobs.POST(new Request("http://127.0.0.1:3000/api/jobs", { method: "POST", body: form }));
}
const generation = async (id: string) => (await one.GET(new Request("http://127.0.0.1:3000/"), params(id))).json();
async function until(condition: () => boolean | Promise<boolean>) {
  for (let waited = 0; !(await condition()); waited += 40) {
    if (waited > 8000) throw new Error("Tiempo agotado");
    await sleep(40);
  }
}

test("stageForNode asigna etapas por título y clase de nodo", () => {
  const node = (title: string, classType: string) => ({ title, classType, clip: null });
  assert.equal(stageForNode(null), "generating");
  assert.equal(stageForNode(node("SAM 3.1 track every person", "SAM3_VideoTrack")), "detecting-people");
  assert.equal(stageForNode(node("Who is each track (Qwen3-VL)", "H3TrackRoles")), "detecting-people");
  assert.equal(stageForNode(node("Describe picture 1", "TextGenerate")), "analyzing");
  assert.equal(stageForNode(node("H3 Diffusion Model", "UNETLoader")), "preparing-model");
  assert.equal(stageForNode(node("Decode Video", "VAEDecode")), "processing");
  assert.equal(stageForNode(node("Final Video", "MiniMaxH3ChainAssemble")), "processing");
  assert.equal(stageForNode(node("Guider", "BasicGuider")), "generating");
});

test("POST /api/jobs crea el registro con parámetros e insumos, y el vigilante copia el resultado", async () => {
  const response = await post({ ...SIMPLE, video: mp4(), picture: png() });
  assert.equal(response.status, 202, JSON.stringify(await response.clone().json()));
  const job = await response.json();
  assert.match(job.generationId, /^[0-9a-f-]{36}$/);
  const created = await generation(job.generationId);
  assert.equal(created.tool, "simple");
  assert.equal(created.jobId, job.id);
  assert.equal(created.stage, "pending");
  assert.equal(created.progress, null);
  assert.equal(created.modelId, "base.safetensors");
  assert.equal(created.prompt, "una bailarina");
  assert.deepEqual(created.params.model, "base.safetensors");
  assert.ok(!("video" in created.params) && !("picture" in created.params), "params no lleva archivos");
  assert.deepEqual(created.inputs.map((file: { name: string; kind: string }) => [file.name, file.kind]).sort(), [["picture-1.png", "image"], ["video-1.mp4", "video"]]);
  assert.ok((await readdir(join(dataDir, "library", job.generationId, "inputs"))).includes("video-1.mp4"));

  proxy.jobs.get(job.id)!.status = "running";
  await until(async () => (await generation(job.generationId)).stage === "generating");
  assert.ok((await generation(job.generationId)).startedAt);

  const result = proxy.output(job.id, "video/mp4", "RESULTADO");
  proxy.finish(job.id, "succeeded", [result]);
  await until(async () => (await generation(job.generationId)).stage === "completed");
  const done = await generation(job.generationId);
  assert.equal(done.outputs.length, 1);
  assert.equal(done.outputs[0].kind, "video");
  assert.equal(done.outputs[0].bytes, "RESULTADO".length);
  assert.ok(done.finishedAt);
  assert.equal(await readFile(join(dataDir, "library", job.generationId, "outputs", done.outputs[0].name), "utf8"), "RESULTADO");
  const served = await files.GET(new Request(`http://127.0.0.1:3000/api/generations/${job.generationId}/files/${done.outputs[0].name}`, { headers: { Range: "bytes=0-3" } }), params(job.generationId, { name: done.outputs[0].name }));
  assert.equal(served.status, 206);
  assert.equal(await served.text(), "RESU");
});

test("un trabajo fallido deja la generación en 'failed' con el error", async () => {
  const job = await (await post({ ...SIMPLE, video: mp4(), picture: png() })).json();
  proxy.finish(job.id, "failed");
  await until(async () => (await generation(job.generationId)).stage === "failed");
  const failed = await generation(job.generationId);
  assert.ok(failed.error && failed.finishedAt);
  assert.deepEqual(failed.outputs, []);
});

test("retry vuelve a enviar con los mismos parámetros e insumos guardados", async () => {
  const first = await (await post({ ...SIMPLE, role: "repetible", video: mp4(), picture: png() })).json();
  proxy.finish(first.id, "failed");
  await until(async () => (await generation(first.generationId)).stage === "failed");
  const before = proxy.jobs.size;
  const response = await retry.POST(new Request("http://127.0.0.1:3000/", { method: "POST" }), params(first.generationId));
  assert.equal(response.status, 202, JSON.stringify(await response.clone().json()));
  const again = await response.json();
  assert.notEqual(again.id, first.generationId);
  assert.equal(again.stage, "pending");
  assert.equal(again.params.role, "repetible");
  assert.equal(again.tool, "simple");
  assert.equal(proxy.jobs.size, before + 1);
  const submitted = proxy.jobs.get(again.jobId)!;
  assert.equal(submitted.inputs.length, 2, "se vuelven a subir el vídeo y la foto guardados");
  assert.deepEqual(again.inputs.map((file: { name: string }) => file.name).sort(), ["picture-1.png", "video-1.mp4"]);
  await access(join(dataDir, "library", again.id, "inputs", "video-1.mp4"));
});

test("retry sin parámetros guardados responde 409 en español", async () => {
  const manual = await (await (await import("../app/api/generations/route.ts")).POST(new Request("http://127.0.0.1:3000/", { method: "POST", body: JSON.stringify({ tool: "text-to-image", title: "Manual" }) }))).json();
  const response = await retry.POST(new Request("http://127.0.0.1:3000/", { method: "POST" }), params(manual.id));
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /no se puede repetir/);
});

test("cancel cancela el trabajo en ComfyUI y marca la generación", async () => {
  const job = await (await post({ ...SIMPLE, video: mp4(), picture: png() })).json();
  const response = await cancel.POST(new Request("http://127.0.0.1:3000/", { method: "POST" }), params(job.generationId));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).stage, "canceled");
  const again = await cancel.POST(new Request("http://127.0.0.1:3000/", { method: "POST" }), params(job.generationId));
  assert.equal(again.status, 409);
  assert.match((await again.json()).error, /ya terminó/);
});

test("en una región excluida, los trabajos con H3 se rechazan con 403 y los que no lo usan pasan", async () => {
  await updateSettings({ region: "EU" });
  try {
    const before = proxy.jobs.size;
    const blocked = await post({ ...SIMPLE, video: mp4(), picture: png() });
    assert.equal(blocked.status, 403);
    assert.equal((await blocked.json()).error, "MiniMax H3 no está disponible en tu región: su licencia oficial excluye Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur.");
    assert.equal(proxy.jobs.size, before, "no llegó nada a ComfyUI");
    const color = await post({ mode: "color", video: mp4(), detail: "0.5" });
    assert.equal(color.status, 202, JSON.stringify(await color.clone().json()));
  } finally {
    await updateSettings({ region: "OTHER" });
  }
});
