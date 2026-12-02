import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { JOB_KINDS } from "../lib/comfy.ts";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-licensing-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const licensing = await import("../lib/licensing.ts");
const { updateSettings } = await import("../lib/settings.ts");

const license = (excludedRegions: string[]) => ({ excludedRegions }) as never;

test("allowedInRegion respeta las regiones excluidas de la licencia", () => {
  assert.equal(licensing.allowedInRegion(license(["US", "EU"]), "US"), false);
  assert.equal(licensing.allowedInRegion(license(["US", "EU"]), "UK"), true);
  assert.equal(licensing.allowedInRegion(license([]), "KR"), true);
});

test("MiniMax H3 excluye EE. UU., la UE, el Reino Unido y Corea del Sur", () => {
  for (const region of ["US", "EU", "UK", "KR"] as const) assert.equal(licensing.h3Blocked(region), true, region);
  assert.equal(licensing.h3Blocked("OTHER"), false);
  assert.equal(licensing.H3_BLOCKED_MESSAGE, "MiniMax H3 no está disponible en tu región: su licencia oficial excluye Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur.");
});

test("la lista de trabajos que dependen de H3 coincide con los workflows reales", async () => {
  for (const kind of JOB_KINDS) {
    const graph = JSON.parse(await readFile(join(process.cwd(), "workflows", `${kind}.api.json`), "utf8"));
    const uses = Object.values(graph as Record<string, { class_type: string }>).some((node) => node.class_type.startsWith("MiniMaxH3"))
      || /minimax_h3|qwen3vl_32b_minimax_h3/.test(JSON.stringify(graph));
    assert.equal(licensing.jobKindUsesH3(kind), uses, kind);
  }
  assert.equal(licensing.jobKindUsesH3("color"), false);
  assert.equal(licensing.jobKindUsesH3("mask"), false);
  assert.equal(licensing.jobKindUsesH3("people"), false);
});

test("assertH3Allowed lanza 403 en español según la región de los ajustes", async () => {
  await updateSettings({ region: "US" });
  await assert.rejects(() => licensing.assertJobAllowed("simple"), (error: { status: number; message: string }) => error.status === 403 && error.message === licensing.H3_BLOCKED_MESSAGE);
  await licensing.assertJobAllowed("color");
  await updateSettings({ region: "OTHER" });
  await licensing.assertJobAllowed("simple");
});
