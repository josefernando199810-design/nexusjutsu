import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { REGIONS, TOOL_IDS, type LicenseInfo, type ModelEntry, type ModelFile } from "../lib/contracts.ts";

const catalog: ModelEntry[] = JSON.parse(readFileSync(new URL("../lib/models/catalog.json", import.meta.url), "utf8"));

// Claves exactas de cada tipo: si el contrato cambia, esta prueba obliga a regenerar el catálogo.
const ENTRY_KEYS: (keyof ModelEntry)[] = [
  "id", "name", "vendor", "family", "description", "tasks", "files", "vramMinMB", "vramRecMB", "ramMinMB",
  "estimatesSource", "quality", "speed", "license", "preview", "previewCredit", "comfyTemplate", "gated",
];
const FILE_KEYS: (keyof ModelFile)[] = ["url", "folder", "filename", "sizeBytes", "sha256"];
const LICENSE_KEYS: (keyof LicenseInfo)[] = [
  "name", "url", "kind", "personalUse", "commercialUse", "commercialNote", "excludedRegions", "verifiedAt",
];
const sorted = (a: readonly string[]) => [...a].sort();
const URL_RE = /^https:\/\/huggingface\.co\/[\w.-]+\/[\w.-]+\/resolve\/[0-9a-f]{40}\/[^?#\s]+$/;

test("el catálogo es un array no vacío de ModelEntry con las claves exactas", () => {
  assert.ok(Array.isArray(catalog) && catalog.length > 0);
  for (const e of catalog) {
    assert.deepEqual(sorted(Object.keys(e)), sorted(ENTRY_KEYS), e.id);
    assert.deepEqual(sorted(Object.keys(e.license)), sorted(LICENSE_KEYS), e.id);
    for (const f of e.files) assert.deepEqual(sorted(Object.keys(f)), sorted(FILE_KEYS), `${e.id}: ${f.filename}`);
  }
});

test("ids únicos en kebab-case y textos no vacíos", () => {
  const ids = catalog.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const e of catalog) {
    assert.match(e.id, /^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, e.id);
    for (const k of ["name", "vendor", "family", "description", "estimatesSource"] as const) assert.ok(e[k].trim().length > 0, `${e.id}.${k}`);
    assert.ok(e.comfyTemplate === null || /^[\w.-]+$/.test(e.comfyTemplate), e.id);
    assert.equal(e.preview, null);
    assert.equal(e.previewCredit, null);
  }
});

test("tareas, puntuaciones y memoria válidas", () => {
  for (const e of catalog) {
    for (const t of e.tasks) assert.ok((TOOL_IDS as readonly string[]).includes(t), `${e.id}: ${t}`);
    assert.equal(new Set(e.tasks).size, e.tasks.length, e.id);
    for (const k of ["quality", "speed"] as const) assert.ok(Number.isInteger(e[k]) && e[k] >= 1 && e[k] <= 5, `${e.id}.${k}`);
    for (const k of ["vramMinMB", "vramRecMB", "ramMinMB"] as const) assert.ok(Number.isInteger(e[k]) && e[k] > 0, `${e.id}.${k}`);
    assert.ok(e.vramMinMB <= e.vramRecMB, e.id);
  }
});

test("archivos: URL fijada a un commit, sha256 de 64 hex y tamaño positivo", () => {
  for (const e of catalog) {
    assert.ok(e.files.length > 0, e.id);
    for (const f of e.files) {
      assert.match(f.url, URL_RE, `${e.id}: ${f.url}`);
      assert.match(f.sha256, /^[0-9a-f]{64}$/, `${e.id}: ${f.filename}`);
      assert.ok(Number.isSafeInteger(f.sizeBytes) && f.sizeBytes > 0, `${e.id}: ${f.filename}`);
      assert.match(f.folder, /^[a-z_]+$/, `${e.id}: ${f.folder}`);
      assert.ok(f.filename.length > 0 && !f.filename.includes("..") && !f.filename.startsWith("/"), `${e.id}: ${f.filename}`);
    }
  }
});

test("un mismo destino (carpeta/archivo) siempre tiene el mismo contenido", () => {
  // El gestor deduplica por sha256/filename: dos archivos distintos con el mismo nombre se pisarían.
  const seen = new Map<string, string>();
  for (const e of catalog) for (const f of e.files) {
    const key = `${f.folder}/${f.filename}`;
    const prev = seen.get(key);
    assert.ok(prev === undefined || prev === `${f.sha256}:${f.sizeBytes}`, `${e.id}: ${key} con contenido distinto`);
    seen.set(key, `${f.sha256}:${f.sizeBytes}`);
  }
});

test("licencias: valores del contrato y regiones conocidas", () => {
  for (const e of catalog) {
    const l = e.license;
    assert.ok(["open", "community", "non-commercial", "proprietary"].includes(l.kind), e.id);
    assert.ok(["yes", "conditional", "no"].includes(l.commercialUse), e.id);
    assert.equal(typeof l.personalUse, "boolean");
    assert.match(l.url, /^https:\/\//, e.id);
    assert.match(l.verifiedAt, /^\d{4}-\d{2}-\d{2}$/, e.id);
    for (const r of l.excludedRegions) assert.ok((REGIONS as readonly string[]).includes(r), `${e.id}: ${r}`);
    if (l.kind === "non-commercial") assert.equal(l.commercialUse, "no", e.id);
  }
});

test("MiniMax H3 queda bloqueado en EE. UU., UE, Reino Unido y Corea del Sur", () => {
  const h3 = catalog.filter((e) => e.family === "MiniMax H3");
  assert.ok(h3.length > 0);
  for (const e of h3) assert.deepEqual(sorted(e.license.excludedRegions), sorted(["US", "EU", "UK", "KR"]));
});

test("gated: booleano en todas las entradas y activo en los repos de acceso condicionado de Hugging Face", () => {
  for (const e of catalog) assert.equal(typeof e.gated, "boolean", e.id);
  const gated = catalog.filter((e) => e.gated);
  assert.ok(gated.length > 0);
  // Los FLUX 3 Image Klein se descargan de black-forest-labs/flux-3-image-klein-comfy (gated "auto" en la API de HF).
  for (const e of catalog) {
    const fromBfl3 = e.files.some((f) => f.url.includes("/black-forest-labs/flux-3-image-klein"));
    assert.equal(e.gated, fromBfl3, e.id);
  }
});
