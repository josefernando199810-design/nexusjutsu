// Fase 4: al crear un trabajo de las herramientas nuevas, un invitado solo puede citar lo suyo (personajes, archivos de
// la biblioteca, detección y generación de origen). El trabajo queda a su nombre y en su carpeta.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import type { Character, Generation, HardwareInfo } from "../lib/contracts.ts";
import { FakeComfy, makePng } from "./fake-comfy.ts";
import { accounts, form, params, remote } from "./ownership-helpers.ts";

register("data:text/javascript,export const resolve = (specifier, context, next) => next(specifier === 'next/server' ? 'next/server.js' : specifier, context);");

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-ownership-tools-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
process.env.COMFYUI_INPUT_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-ownership-input-"));
delete process.env.NEXUSJUTSU_PASSWORD;
delete process.env.OPENJUTSU_PASSWORD;
delete process.env.NEXUSJUTSU_SESSION_TOKEN;

const generations = await import("../app/api/generations/route.ts");
const retry = await import("../app/api/generations/[id]/retry/route.ts");
const characters = await import("../app/api/characters/route.ts");
const { setRequestDeps } = await import("../lib/tools/requests.ts");
const { runsIdle } = await import("../lib/tools/runner.ts");
const { getGeneration, updateGeneration } = await import("../lib/library/generations.ts");
const { updateSettings, getSettings } = await import("../lib/settings.ts");

const HARDWARE: HardwareInfo = {
  detectedAt: "2026-12-02T00:00:00Z", os: { platform: "win32", release: "10", name: "Windows 11", arch: "x64" }, cpu: { model: "x", cores: 8, threads: 16 }, ramMB: 65536,
  gpus: [{ name: "RTX 4090", vendor: "nvidia", vramTotalMB: 24576, driver: "560", cudaVersion: "12.6", computeCapability: "8.9" }], disks: [], warnings: [],
};
setRequestDeps({ installed: async () => new Set(["qwen-image-edit-2511-int8", "qwen3-vl-8b-int8", "scail-2-int8"]), hardware: async () => HARDWARE });
const fake = await new FakeComfy().start();
process.env.COMFYUI_URL = fake.url;
await updateSettings({ region: "US", translatePrompts: false });
after(async () => {
  await runsIdle();
  await fake.stop();
});

const { admin, ana, beto } = await accounts();
const outputsDir = (await getSettings()).outputsDir;
const png = makePng(8, 8, (x) => x * 30);
const image = (name = "a.png") => new File([new Uint8Array(png)], name, { type: "image/png" });
const SWAP = { tool: "image-person-swap", prompt: "misma pose", params: JSON.stringify({ seed: 1, variations: 1 }) };
const create = (cookie: string, fields: Record<string, string | File>) => generations.POST(remote(cookie, "/api/generations", { method: "POST", body: form(fields) }));
async function json<T>(response: Response | Promise<Response>, status: number): Promise<T> {
  const resolved = await response;
  const text = await resolved.text();
  assert.equal(resolved.status, status, text);
  return JSON.parse(text) as T;
}
const finished = async (id: string) => { await runsIdle(); return getGeneration(id); };

const state = {} as { anaCharacter: Character; anaGen: Generation };

test("un trabajo de Ana con su personaje queda a su nombre, en su carpeta, y la copia de la foto también", async () => {
  state.anaCharacter = await json<Character>(characters.POST(remote(ana, "/api/characters", { method: "POST", body: form({ name: "Ana", photo: image("cara.png") }) })), 201);
  const created = await json<Generation>(create(ana, { ...SWAP, characterIds: JSON.stringify([state.anaCharacter.id]), "input.image": image() }), 202);
  assert.equal(created.ownerId, "ana");
  assert.deepEqual(created.characterIds, [state.anaCharacter.id]);
  assert.ok(existsSync(join(outputsDir, "usuarios", "ana", created.id, "inputs", "person-1.png")), "la foto del personaje se copia a la carpeta de Ana");
  state.anaGen = await finished(created.id);
  assert.equal(state.anaGen.stage, "completed", state.anaGen.error ?? "");
  assert.ok(existsSync(join(outputsDir, "usuarios", "ana", created.id, "outputs", state.anaGen.outputs[0].name)), "el resultado también");
});

test("Beto no puede usar el personaje de Ana", async () => {
  const refused = await create(beto, { ...SWAP, characterIds: JSON.stringify([state.anaCharacter.id]), "input.image": image(), "input.person": image("p.png") });
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, "Ese personaje ya no existe.");
  // La administración sí.
  assert.equal((await json<Generation>(create(admin, { ...SWAP, characterIds: JSON.stringify([state.anaCharacter.id]), "input.image": image() }), 202)).ownerId, "duenio");
  await runsIdle();
});

test("Beto no puede usar como referencia un archivo de la biblioteca de Ana", async () => {
  const ref = `${state.anaGen.id}/${state.anaGen.outputs[0].name}`;
  const refused = await create(beto, { ...SWAP, "ref.image": ref, "input.person": image("p.png") });
  assert.equal(refused.status, 400);
  assert.match((await refused.json()).error, /No se encontró el archivo de la biblioteca/);
  const own = await json<Generation>(create(ana, { ...SWAP, "ref.image": ref, "input.person": image("p.png") }), 202);
  assert.equal(own.inputs.length, 2);
  await runsIdle();
});

test("Beto no puede citar la detección ni la generación de origen de Ana", async () => {
  // Una detección terminada de Ana (con su detection.json en la carpeta de Ana).
  const detection = await json<Generation>(generations.POST(remote(ana, "/api/generations", { method: "POST", body: { tool: "detect-people", stage: "completed" } })), 201);
  const folder = join(outputsDir, "usuarios", "ana", detection.id, "outputs");
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "detection.json"), JSON.stringify({ size: { width: 64, height: 64 }, samples: [0], people: [{ index: 0, label: "Persona 1", firstFrameVisible: true, frames: [] }] }));
  await updateGeneration(detection.id, { outputs: [{ name: "detection.json", kind: "json", bytes: 1 }] });
  const swap = {
    tool: "multi-character-swap", modelId: "scail-2-int8", confirmWarnings: "true", params: JSON.stringify({ format: "16:9", quality: "standard", durationSeconds: 5 }),
    persons: JSON.stringify([{ index: 0 }]), detectionId: detection.id,
  };
  const refused = await create(beto, swap);
  assert.equal(refused.status, 400);
  assert.equal((await refused.json()).error, "La detección de personas no está lista. Vuelve a detectar.");
  const mine = await create(ana, swap);
  assert.equal(mine.status, 400, "Ana pasa la comprobación y se para más adelante (no hay vídeo)");
  assert.notEqual((await mine.json()).error, "La detección de personas no está lista. Vuelve a detectar.");

  const from = await create(beto, { ...SWAP, fromGeneration: state.anaGen.id, "input.image": image(), "input.person": image("p.png") });
  assert.equal(from.status, 400);
  assert.equal((await from.json()).error, "No se encontró la generación de origen.");
});

test("repetir: la generación ajena es 404; la copia es de quien repite", async () => {
  const id = state.anaGen.id;
  assert.equal((await retry.POST(remote(beto, `/api/generations/${id}/retry`, { method: "POST" }), params({ id }))).status, 404);
  const copy = await json<Generation>(retry.POST(remote(ana, `/api/generations/${id}/retry`, { method: "POST" }), params({ id })), 202);
  assert.equal(copy.ownerId, "ana");
  assert.ok(existsSync(join(outputsDir, "usuarios", "ana", copy.id, "inputs")));
  assert.equal((await finished(copy.id)).stage, "completed");
});
