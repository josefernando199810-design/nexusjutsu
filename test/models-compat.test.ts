import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import type { ModelEntry } from "../lib/contracts.ts";
import { checkFit, classify, pickModel } from "../lib/models/compat.ts";
import { loadCatalog } from "../lib/models/env.ts";
import { FIXTURE, gpu, hw } from "./models-helpers.ts";

const base = loadCatalog(fileURLToPath(FIXTURE))[0]; // vramMin 8192, vramRec 12288, ramMin 16384, "aproximación de prueba"
const m = (over: Partial<ModelEntry>): ModelEntry => ({ ...base, ...over });
const GB = 1024;

test("clasificación según VRAM y RAM", () => {
  const cases: [number | null, number, string][] = [
    [24 * GB, 32 * GB, "recommended"],
    [24 * GB, 20 * GB, "compatible"], // RAM < 1,5 x mínimo
    [12 * GB, 24 * GB, "recommended"],
    [10 * GB, 32 * GB, "optimized"],
    [8 * GB, 32 * GB, "optimized"],
    [6.5 * GB, 32 * GB, "not-recommended"], // >= 0,75 x 8192 = 6144
    [6144, 32 * GB, "not-recommended"], // límite exacto 0,75 x mínimo
    [6143, 32 * GB, "incompatible"],
    [4 * GB, 32 * GB, "incompatible"],
  ];
  for (const [vram, ram, expected] of cases) assert.equal(classify(base, hw([gpu(vram)], ram)).compatibility, expected, `${vram} MB / ${ram} MB`);
});

test("sin GPU NVIDIA es incompatible; con varias se usa la de más VRAM", () => {
  assert.deepEqual(classify(base, hw([], 64 * GB)), { compatibility: "incompatible", reason: "Requiere una GPU NVIDIA con CUDA" });
  assert.equal(classify(base, hw([gpu(48 * GB, "amd")], 64 * GB)).reason, "Requiere una GPU NVIDIA con CUDA");
  assert.equal(classify(base, hw([gpu(8 * GB), gpu(24 * GB), gpu(48 * GB, "amd")], 64 * GB)).compatibility, "recommended");
  assert.equal(classify(base, hw([gpu(null)], 64 * GB)).compatibility, "not-recommended");
});

test("poca RAM baja un nivel y lo dice", () => {
  const r = classify(base, hw([gpu(24 * GB)], 8 * GB)); // RAM < 16 GB
  assert.equal(r.compatibility, "optimized"); // compatible -> optimized
  assert.match(r.reason, /RAM.*inferior al mínimo.*baja un nivel/);
  assert.equal(classify(base, hw([gpu(2 * GB)], 8 * GB)).compatibility, "incompatible"); // no baja de incompatible
});

test("la razón habla de estimación solo si las cifras son aproximadas", () => {
  const h = hw([gpu(10 * GB)], 32 * GB);
  assert.match(classify(base, h).reason, /estimación/);
  const measured = m({ estimatesSource: "Medición propia en RTX 4090" });
  assert.doesNotMatch(classify(measured, h).reason, /estimación/);
  assert.match(classify(base, h).reason, /Funcionará con optimizaciones \(más lento\)/);
});

test("hardware desconocido: no recomendado con razón clara", () => {
  assert.deepEqual(classify(base, null), { compatibility: "not-recommended", reason: "No se pudo analizar tu equipo" });
});

const good = hw([gpu(24 * GB)], 64 * GB);
const fleet = [
  m({ id: "slow-hq", name: "Lento HQ", quality: 5, speed: 1 }),
  m({ id: "fast-lq", name: "Rápido LQ", quality: 2, speed: 5 }),
  m({ id: "mid", name: "Medio", quality: 4, speed: 3 }), // 12 = mejor equilibrio
  m({ id: "huge", name: "Enorme", quality: 5, speed: 5, vramMinMB: 80 * GB, vramRecMB: 96 * GB }), // no cabe
];

test("pickModel por perfil", () => {
  assert.equal(pickModel("text-to-image", "auto", good, fleet).id, "slow-hq");
  assert.equal(pickModel("text-to-image", "quality", good, fleet).id, "slow-hq");
  assert.equal(pickModel("text-to-image", "fast", good, fleet).id, "fast-lq");
  assert.equal(pickModel("text-to-image", "balanced", good, fleet).id, "mid");
  assert.match(pickModel("text-to-image", "balanced", good, fleet).explanation, /mejor equilibrio/);
});

test("pickModel: auto prefiere los que caben con holgura, quality admite optimizados", () => {
  const tight = hw([gpu(10 * GB)], 64 * GB); // todos "optimized" salvo el enorme
  const withRec = [m({ id: "rec", quality: 2, speed: 2, vramRecMB: 9 * GB, vramMinMB: 6 * GB }), m({ id: "opt", quality: 5, speed: 5 })];
  assert.equal(pickModel("text-to-image", "auto", tight, withRec).id, "rec"); // recomendado aunque tenga menos calidad
  assert.equal(pickModel("text-to-image", "quality", tight, withRec).id, "opt"); // optimizado vale para calidad
  assert.match(pickModel("text-to-image", "quality", tight, withRec).explanation, /optimizaciones/);
  assert.equal(pickModel("text-to-image", "auto", tight, [withRec[1]]).id, "opt"); // sin holgura, cae a optimizado
});

test("pickModel: sin candidatos devuelve null y explica por qué", () => {
  assert.equal(pickModel("text-to-video", "auto", good, fleet).id, null);
  assert.match(pickModel("text-to-video", "auto", good, fleet).explanation, /No hay ningún modelo instalado/);
  assert.equal(pickModel("text-to-image", "auto", hw([], 64 * GB), fleet).id, null);
  assert.equal(pickModel("text-to-image", "auto", null, fleet).id, null);
});

test("checkFit avisa con sugerencias cuando probablemente no cabe", () => {
  const h = hw([gpu(12 * GB)], 64 * GB);
  assert.deepEqual(checkFit(base, { resolution: { width: 1024, height: 1024 } }, h), []);
  const heavy = checkFit(base, { resolution: { width: 4096, height: 4096 } }, h);
  assert.equal(heavy.length, 1);
  assert.match(heavy[0], /estimación/);
  assert.match(heavy[0], /baja la resolución a unos \d+ px/);
  assert.match(heavy[0], /usa un modelo más ligero/);
  const longVideo = checkFit(base, { resolution: 1080, seconds: 30 }, hw([gpu(10 * GB)], 64 * GB));
  assert.equal(longVideo.length, 1);
  assert.match(longVideo[0], /reduce la duración a unos \d+ s/);
});

test("checkFit: sin GPU o sin datos del equipo avisa", () => {
  assert.match(checkFit(base, { resolution: 720 }, hw([], 8 * GB))[0], /No se detectó una GPU NVIDIA/);
  assert.match(checkFit(base, { resolution: 720 }, null)[0], /No se pudo analizar tu equipo/);
});

test("avisa cuando va muy justo", () => {
  // min=8192: carga 1 MP => 8192 MB estimados; con 8500 MB está al 96 %
  const w = checkFit(base, { resolution: { width: 1024, height: 1024 } }, hw([gpu(8500)], 64 * GB));
  assert.match(w[0], /muy al límite/);
});
