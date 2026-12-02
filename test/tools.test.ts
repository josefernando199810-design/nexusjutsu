import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { TOOL_IDS } from "../lib/contracts.ts";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-tools-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const { computeTools, getTools, INTEGRATING } = await import("../lib/tools.ts");
const { GET } = await import("../app/api/tools/route.ts");
const { updateSettings } = await import("../lib/settings.ts");

const model = (id: string, tasks: string[], excludedRegions: string[] = []) => ({ id, tasks, license: { excludedRegions } }) as never;

test("hay una herramienta por cada TOOL_ID, con nombre y descripción en español", () => {
  const tools = computeTools({ region: "OTHER", catalog: [], installed: null });
  assert.deepEqual(tools.map((tool) => tool.id), [...TOOL_IDS]);
  for (const tool of tools) {
    assert.ok(tool.name.length > 2 && tool.description.length > 10, tool.id);
    assert.ok(["image", "video"].includes(tool.category));
    assert.ok(!/\b(the|and|video to|swap)\b/i.test(tool.name), `nombre en inglés: ${tool.name}`);
  }
  assert.equal(new Set(tools.map((tool) => tool.name)).size, tools.length);
});

test("sin catálogo todo está 'Se está integrando el modelo'", () => {
  const tools = computeTools({ region: "OTHER", catalog: [], installed: null });
  assert.ok(tools.every((tool) => tool.availability === "unavailable" && tool.reason && tool.models.length === 0));
  assert.equal(tools.find((tool) => tool.id === "text-to-image")!.reason, INTEGRATING);
  assert.match(tools.find((tool) => tool.id === "video-audio")!.reason!, /modelo local permitido/);
  assert.equal(INTEGRATING, "Se está integrando el modelo");
});

test("las herramientas heredadas que dependen de H3 salen bloqueadas por región", () => {
  const tools = computeTools({ region: "US", catalog: [], installed: null });
  const byId = Object.fromEntries(tools.map((tool) => [tool.id, tool]));
  assert.equal(byId["character-swap"].availability, "blocked-region");
  assert.match(byId["character-swap"].reason!, /MiniMax H3 no está disponible en tu región/);
  assert.equal(byId["text-to-image"].availability, "unavailable");
});

test("el catálogo y los modelos instalados marcan needs-model, available y blocked-region", () => {
  const catalog = [model("open", ["text-to-image"]), model("h3-only", ["image-to-video"], ["US"]), model("other", ["image-to-video"])];
  const none = Object.fromEntries(computeTools({ region: "US", catalog, installed: new Set() }).map((tool) => [tool.id, tool]));
  assert.equal(none["text-to-image"].availability, "needs-model");
  assert.deepEqual(none["text-to-image"].models, ["open"]);
  assert.deepEqual(none["image-to-video"].models, ["other"], "solo los modelos permitidos en la región");
  const installed = Object.fromEntries(computeTools({ region: "US", catalog, installed: new Set(["open"]) }).map((tool) => [tool.id, tool]));
  assert.equal(installed["text-to-image"].availability, "available");
  assert.equal(installed["text-to-image"].reason, null);
  const blocked = Object.fromEntries(computeTools({ region: "US", catalog: [model("h3-only", ["image-to-video"], ["US"])], installed: new Set(["h3-only"]) }).map((tool) => [tool.id, tool]));
  assert.equal(blocked["image-to-video"].availability, "blocked-region");
  assert.deepEqual(blocked["image-to-video"].models, []);
});

test("getTools y GET /api/tools toleran que no exista el catálogo ni el estado", async () => {
  await updateSettings({ region: "OTHER" });
  const tools = await getTools();
  assert.equal(tools.length, TOOL_IDS.length);
  const response = await GET(new Request("http://127.0.0.1:3000/api/tools"));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).length, TOOL_IDS.length);
});
