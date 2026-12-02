// Ejecución de punta a punta contra un ComfyUI simulado (HTTP + WebSocket): subida, cola, progreso, cancelación,
// historial, copia de resultados, traducción, detección de personas y sustitución encadenada.
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, before } from "node:test";
import type { Generation, HardwareInfo } from "../lib/contracts.ts";
import { FakeComfy, makeMp4, makePng } from "./fake-comfy.ts";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-tools-run-"));
const inputDir = await mkdtemp(join(tmpdir(), "nexusjutsu-comfy-input-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
process.env.COMFYUI_INPUT_DIR = inputDir;
const generations = await import("../app/api/generations/route.ts");
const check = await import("../app/api/generations/check/route.ts");
const detect = await import("../app/api/generations/detect/route.ts");
const retry = await import("../app/api/generations/[id]/retry/route.ts");
const cancel = await import("../app/api/generations/[id]/cancel/route.ts");
const { getGeneration } = await import("../lib/library/generations.ts");
const { setRequestDeps } = await import("../lib/tools/requests.ts");
const { runsIdle } = await import("../lib/tools/runner.ts");
const { ComfyClient } = await import("../lib/tools/client.ts");
const { probeVideo, decodePng, maskStats } = await import("../lib/tools/media.ts");
const { computeTools } = await import("../lib/tools.ts");
const { hasBinding } = await import("../lib/tools/bindings.ts");
const { updateSettings } = await import("../lib/settings.ts");

const BIG_GPU: HardwareInfo = {
  detectedAt: "2026-12-02T00:00:00Z", os: { platform: "win32", release: "10", name: "Windows 11", arch: "x64" }, cpu: { model: "x", cores: 8, threads: 16 }, ramMB: 65536,
  gpus: [{ name: "RTX 4090", vendor: "nvidia", vramTotalMB: 24576, driver: "560", cudaVersion: "12.6", computeCapability: "8.9" }], disks: [], warnings: [],
};
let installed = new Set<string>();
let hardware: HardwareInfo | null = BIG_GPU;
setRequestDeps({ installed: async () => installed, hardware: async () => hardware });

const fake = await new FakeComfy().start();
fake.inputDir = inputDir;
process.env.COMFYUI_URL = fake.url;
before(() => updateSettings({ region: "US", translatePrompts: true }));
after(() => fake.stop());

const url = (path: string) => `http://127.0.0.1:3000${path}`;
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });
const png = makePng(8, 8, (x) => x * 30);
const file = (bytes: Buffer, name: string, type: string) => new File([new Uint8Array(bytes)], name, { type });

async function post(form: Record<string, string | File | File[]>, path = "/api/generations", handler: (r: Request) => Promise<Response> = generations.POST) {
  const body = new FormData();
  for (const [key, value] of Object.entries(form)) for (const item of Array.isArray(value) ? value : [value]) body.append(key, item);
  return handler(new Request(url(path), { method: "POST", body }));
}
async function finished(id: string): Promise<Generation> {
  await runsIdle();
  return getGeneration(id);
}

test("cliente: WebSocket mínimo con progreso real, historial y descarga", async () => {
  const client = new ComfyClient(fake.url);
  const events: string[] = [];
  const graph = { "1": { class_type: "KSampler", inputs: {} }, "2": { class_type: "SaveImage", inputs: { filename_prefix: "nexusjutsu/prueba/resultado" } } };
  const result = await client.run(graph, (event) => { if (event.type === "progress") events.push(`${event.value}/${event.max}`); }, new AbortController().signal);
  assert.equal(result.status, "success");
  assert.deepEqual(events, ["1/4", "2/4", "3/4", "4/4"]);
  const response = await client.view({ filename: "resultado_00001_.png", subfolder: "nexusjutsu/prueba", type: "output" });
  assert.ok(decodePng(Buffer.from(await response.arrayBuffer())));
});

test("cliente sin WebSocket: el sondeo de /history detecta el final", async () => {
  const client = new ComfyClient(fake.url, { WebSocket: undefined, pollMs: 20 });
  const result = await client.run({ "1": { class_type: "SaveImage", inputs: { filename_prefix: "nexusjutsu/x/resultado" } } }, () => {}, new AbortController().signal);
  assert.equal(result.status, "success");
  assert.ok(result.outputs["1"]);
});

test("ampliar imagen: sube, genera, copia a la biblioteca, borra las subidas y libera memoria", async () => {
  installed = new Set(["real-esrgan-x4plus"]);
  const response = await post({ tool: "image-upscale", profile: "auto", params: JSON.stringify({ quality: "standard", format: "original", seed: 7, variations: 1 }), "input.image": file(png, "foto.png", "image/png") });
  assert.equal(response.status, 202, JSON.stringify(await response.clone().json()));
  const created: Generation = await response.json();
  assert.equal(created.modelId, "real-esrgan-x4plus");
  const done = await finished(created.id);
  assert.equal(done.stage, "completed", done.error ?? "");
  assert.deepEqual(done.outputs.map((o) => o.name), ["resultado.png"]);
  assert.ok(done.jobId && done.finishedAt && done.startedAt);
  const graph = fake.prompts.at(-1)!.graph;
  assert.equal(graph.nx_load.inputs.image, `nexusjutsu/${created.id}-image-1.png`);
  assert.equal(graph.nx_save.inputs.filename_prefix, `nexusjutsu/${created.id}/resultado`);
  assert.ok(existsSync(join(dir, "library", created.id, "outputs", "resultado.png")));
  assert.deepEqual(readdirSync(join(inputDir, "nexusjutsu")).filter((name) => name.startsWith(created.id)), [], "privacidad: no quedan subidas en input/");
  assert.ok(fake.calls.includes("POST /free"));
  assert.equal((done.params as { seed: number }).seed, 7);
});

test("repetir una generación nueva vuelve a ejecutarla con los mismos archivos", async () => {
  const [last] = (await (await generations.GET(new Request(url("/api/generations")))).json()) as Generation[];
  const response = await retry.POST(new Request(url(`/api/generations/${last.id}/retry`), { method: "POST" }), params({ id: last.id }));
  assert.equal(response.status, 202);
  const copy: Generation = await response.json();
  assert.notEqual(copy.id, last.id);
  assert.equal((await finished(copy.id)).stage, "completed");
});

test("sin modelo instalado: 409 con el modelo recomendado; región bloqueada: 403", async () => {
  installed = new Set();
  const response = await post({ tool: "video-interpolate", params: "{}", "input.video": file(makeMp4(30, 30, 64, 64), "v.mp4", "video/mp4") });
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.ok(["rife-4.26", "film-net"].includes(body.recommendedModelId), JSON.stringify(body));
  const { loadCatalog } = await import("../lib/models/env.ts");
  setRequestDeps({ installed: async () => installed, hardware: async () => hardware, catalog: () => loadCatalog().map((m) => m.id === "real-esrgan-x4plus" ? { ...m, license: { ...m.license, excludedRegions: ["US"] } } : m) });
  installed = new Set(["real-esrgan-x4plus"]);
  const blocked = await post({ tool: "image-upscale", modelId: "real-esrgan-x4plus", params: "{}", "input.image": file(png, "a.png", "image/png") });
  assert.equal(blocked.status, 403);
  setRequestDeps({ installed: async () => installed, hardware: async () => hardware });
});

test("avisos de memoria: la comprobación previa los da y crear exige confirmarlos", async () => {
  installed = new Set(["wan-2.2-i2v-14b-fp8"]);
  hardware = { ...BIG_GPU, gpus: [{ ...BIG_GPU.gpus[0], vramTotalMB: 12288 }] };
  try {
  const checked = await check.POST(new Request(url("/api/generations/check"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tool: "image-to-video", prompt: "olas", params: { quality: "high", durationSeconds: 10, format: "16:9" } }) }));
  const result = await checked.json();
  assert.equal(checked.status, 200, JSON.stringify(result));
  assert.ok(result.warnings.length > 0);
  assert.match(result.warnings[0], /baja la resolución|modelo más ligero/);
  assert.equal(result.translation.needed, true);
  assert.equal(result.translation.translator, null);
  assert.match(result.translation.note, /traductor/);
  const form = { tool: "image-to-video", prompt: "olas", params: JSON.stringify({ quality: "high", durationSeconds: 10, format: "16:9" }), "input.image": file(png, "a.png", "image/png") };
  const refused = await post(form);
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).needsConfirmation, true);
  const accepted = await post({ ...form, confirmWarnings: "true" });
  assert.equal(accepted.status, 202);
  await finished((await accepted.json()).id);
  } finally {
    hardware = BIG_GPU;
  }
});

test("traducción interna: Qwen traduce antes y se guardan original y traducción", async () => {
  installed = new Set(["wan-2.2-ti2v-5b", "qwen3-vl-8b-int8"]);
  const before = fake.prompts.length;
  const response = await post({ tool: "text-to-video", prompt: "una mujer con abrigo rojo bajo la lluvia", params: JSON.stringify({ durationSeconds: 3, format: "16:9" }) });
  assert.equal(response.status, 202, JSON.stringify(await response.clone().json()));
  const done = await finished((await response.json()).id);
  assert.equal(done.stage, "completed", done.error ?? "");
  const [translation, video] = fake.prompts.slice(before).map((job) => job.graph);
  assert.equal(translation.nx_translate.inputs.prompt, "una mujer con abrigo rojo bajo la lluvia");
  assert.equal(translation.nx_clip.inputs.clip_name, "qwen3vl_8b_int8_convrot.safetensors");
  assert.equal(video["6"].inputs.text, "a woman in a red coat in the rain");
  assert.deepEqual((done.params as { translation: unknown }).translation, { original: "una mujer con abrigo rojo bajo la lluvia", translated: "a woman in a red coat in the rain", translator: "qwen3-vl-8b-int8", note: null });
  assert.equal(done.prompt, "una mujer con abrigo rojo bajo la lluvia");
});

test("Qwen entiende español: no se traduce; variantes = una ejecución por semilla", async () => {
  installed = new Set(["qwen-image-edit-2511-int8", "qwen3-vl-8b-int8"]);
  const before = fake.prompts.length;
  const response = await post({ tool: "image-edit", prompt: "cambia el cielo por un atardecer", params: JSON.stringify({ seed: 100, variations: 2 }), "input.image": file(png, "a.png", "image/png") });
  const done = await finished((await response.json()).id);
  const jobs = fake.prompts.slice(before).map((job) => job.graph);
  assert.equal(jobs.length, 2);
  assert.deepEqual(jobs.map((g) => g["170:169"].inputs.seed), [100, 101]);
  assert.equal(jobs[0]["170:151"].inputs.prompt, "cambia el cielo por un atardecer");
  assert.deepEqual(done.outputs.map((o) => o.name), ["resultado-1.png", "resultado-2.png"]);
});

test("un error de ComfyUI deja la generación fallida con el mensaje real", async () => {
  installed = new Set(["real-esrgan-x4plus"]);
  fake.mode = "error";
  const response = await post({ tool: "image-upscale", params: "{}", "input.image": file(png, "a.png", "image/png") });
  const done = await finished((await response.json()).id);
  fake.mode = "success";
  assert.equal(done.stage, "failed");
  assert.match(done.error!, /CUDA out of memory/);
});

// Fase 6: el segundo ya no llega a ComfyUI; espera su turno en la cola por turnos y se cancela sin tocar el motor.
test("cancelar: /interrupt si se ejecuta; en espera de turno, sin llamar a ComfyUI", async () => {
  installed = new Set(["real-esrgan-x4plus"]);
  fake.mode = "hold";
  const first: Generation = await (await post({ tool: "image-upscale", params: "{}", "input.image": file(png, "a.png", "image/png") })).json();
  const second: Generation = await (await post({ tool: "image-upscale", params: "{}", "input.image": file(png, "b.png", "image/png") })).json();
  assert.equal(second.stage, "queued");
  for (let i = 0; i < 100 && !fake.prompts.some((j) => j.state === "running"); i++) await new Promise((r) => setTimeout(r, 20));
  const calls = fake.calls.length;
  const pending = await cancel.POST(new Request(url(`/api/generations/${second.id}/cancel`), { method: "POST" }), params({ id: second.id }));
  assert.equal((await pending.json()).stage, "canceled");
  assert.deepEqual(fake.calls.slice(calls), []);
  const running = await cancel.POST(new Request(url(`/api/generations/${first.id}/cancel`), { method: "POST" }), params({ id: first.id }));
  assert.equal((await running.json()).stage, "canceled");
  assert.ok(fake.calls.includes("POST /interrupt"));
  fake.mode = "success";
  const again = await cancel.POST(new Request(url(`/api/generations/${first.id}/cancel`), { method: "POST" }), params({ id: first.id }));
  assert.equal(again.status, 409);
});

test("detectar personas y sustituir a dos encadenando pasadas con su máscara", async () => {
  installed = new Set(["scail-2-int8"]);
  fake.output = (prefix, classType) => {
    if (classType === "SaveVideo") return Buffer.from("....ftypmp42 vídeo");
    const name = prefix.slice(prefix.lastIndexOf("/") + 1);
    const mask = name.match(/^mask_p(\d+)_f(\d+)$/);
    if (!mask) return makePng(32, 18, () => 90);
    const [person, frame] = [Number(mask[1]), Number(mask[2])];
    if (person === 0) return makePng(32, 18, (x, y) => (x >= 2 && x < 10 && y >= 3 && y < 15 ? 255 : 0));
    if (person === 1 && frame === 0) return makePng(32, 18, (x, y) => (x >= 20 && x < 30 && y >= 1 && y < 17 ? 255 : 0));
    return makePng(32, 18, () => 0);
  };
  const video = makeMp4(150, 30, 1280, 720);
  const videoPath = join(dir, "v.mp4");
  await writeFile(videoPath, video);
  assert.deepEqual(await probeVideo(videoPath), { frames: 150, fps: 30, seconds: 5, width: 1280, height: 720 });

  const response = await post({ tool: "multi-character-swap", params: JSON.stringify({ format: "16:9", quality: "standard", durationSeconds: 5 }), "input.video": file(video, "v.mp4", "video/mp4") }, "/api/generations/detect", detect.POST);
  assert.equal(response.status, 202, JSON.stringify(await response.clone().json()));
  const detection = await finished((await response.json()).id);
  assert.equal(detection.stage, "completed", detection.error ?? "");
  const result = JSON.parse(await readFile(join(dir, "library", detection.id, "outputs", "detection.json"), "utf8"));
  assert.deepEqual(result.samples, [0, 76]);
  assert.equal(result.people.length, 2);
  assert.deepEqual(result.people[0].frames[0].box, { x: 2, y: 3, width: 8, height: 12 });
  assert.equal(result.people[1].firstFrameVisible, true);
  assert.equal(result.people[1].frames[1].area, 0);
  assert.ok(detection.outputs.some((o) => o.name === "frame_f0.png"));

  const before = fake.prompts.length;
  const swap = await post({
    tool: "multi-character-swap", modelId: "scail-2-int8", prompt: "", confirmWarnings: "true", detectionId: detection.id,
    persons: JSON.stringify([{ index: 0 }, { index: 1 }, { index: 2, keep: true }].slice(0, 2)),
    params: JSON.stringify({ format: "16:9", quality: "standard", durationSeconds: 5 }),
    "input.video": file(video, "v.mp4", "video/mp4"), "input.person_0": file(png, "ana.png", "image/png"), "input.person_1": file(png, "luis.png", "image/png"),
  });
  assert.equal(swap.status, 202, JSON.stringify(await swap.clone().json()));
  const done = await finished((await swap.json()).id);
  assert.equal(done.stage, "completed", done.error ?? "");
  const [pass1, pass2] = fake.prompts.slice(before).map((job) => job.graph);
  assert.equal(pass1["nx_mask_1"].inputs.image, `nexusjutsu/${done.id}-p0-mask_p0_f0.png`);
  assert.equal(pass1["nx_mask_2"].inputs.image, `nexusjutsu/${done.id}-p0-mask_p0_f76.png`);
  assert.equal(pass2["nx_mask_1"].inputs.image, `nexusjutsu/${done.id}-p1-mask_p1_f0.png`);
  assert.equal(pass2["262:244"].inputs.initial_mask, undefined, "sin máscara en ese tramo se vuelve a la detección por texto");
  assert.equal(pass1["30"].inputs.image, `nexusjutsu/${done.id}-person_0-1.png`);
  assert.equal(pass2["30"].inputs.image, `nexusjutsu/${done.id}-person_1-1.png`);
  assert.match(String(pass2["155"].inputs.file), new RegExp(`^nexusjutsu/${done.id}-paso-1-`), "la segunda pasada parte del resultado de la primera");
  assert.equal(pass1["213:178"].inputs.value, result.size.width);
  assert.deepEqual(done.outputs.map((o) => o.name), ["resultado.mp4"]);
});

test("disponibilidad: solo con flujo implementado, modelo instalado y motor accesible", () => {
  const catalog = [{ id: "real-esrgan-x4plus", tasks: ["image-upscale"], license: { excludedRegions: [] } }, { id: "sam-3.1", tasks: ["video-object"], license: { excludedRegions: [] } }] as never;
  const byId = (engineReady: boolean, ids: string[]) => Object.fromEntries(computeTools({ region: "US", catalog, installed: new Set(ids), bound: hasBinding, engineReady }).map((t) => [t.id, t]));
  assert.equal(byId(true, ["real-esrgan-x4plus"])["image-upscale"].availability, "available");
  assert.equal(byId(false, ["real-esrgan-x4plus"])["image-upscale"].availability, "unavailable");
  assert.match(byId(false, ["real-esrgan-x4plus"])["image-upscale"].reason!, /motor/);
  assert.equal(byId(true, [])["image-upscale"].availability, "needs-model");
  const object = byId(true, ["sam-3.1"])["video-object"];
  assert.equal(object.availability, "unavailable");
  assert.match(object.reason!, /máscara|SAM/);
});

test("PNG: decodificación con filtros y medida de la máscara", () => {
  const decoded = decodePng(makePng(10, 6, (x, y) => (x > 4 && y > 1 ? 255 : 0)))!;
  assert.deepEqual(maskStats(decoded), { area: 5 * 4, box: { x: 5, y: 2, width: 5, height: 4 } });
});
