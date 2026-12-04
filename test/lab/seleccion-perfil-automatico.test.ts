// Pruebas SIMULADAS: el perfil «automático» no baja la precisión sin decisión explícita del usuario.
import test from "node:test";
import assert from "node:assert/strict";
import { resolveProfile, strategyLadder, type MemoryStrategy, type ToolNeeds } from "../../lib/lab/recursos/perfiles.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";

const GB = 1024;
const conservaCalidad = (s: MemoryStrategy) => s.perJobLevers.weightsPrecision === "native" && !s.engineFlags.fp8TextEnc;
const snap = (vramGB: number, ramGB: number): MemorySnapshot => ({
  ramInstalledNominalGB: 64, ramUsableMB: ramGB * GB, ramAvailableMB: ramGB * GB, gpuName: "GPU simulada", vramTotalMB: vramGB * GB, vramFreeMB: vramGB * GB,
  gpuSharedUsedMB: null, cpuLoadPct: 0,
} as MemorySnapshot);
const needs = (prec: ("fp8" | "int8")[]): ToolNeeds => ({ weightsVramMB: 32 * GB, offloadRamMB: 32 * GB, vaeMB: 2 * GB, textEncoderMB: 6 * GB, allowedPrecisions: ["native", ...prec] });

test("automático: si solo cabe bajando la precisión, NO cabe (fits:false) y se sugiere perfil para preguntar", () => {
  const equipo = snap(10, 128);
  for (const n of [needs(["fp8"]), needs(["fp8", "int8"])]) {
    const r = resolveProfile(equipo, "automatico", n);
    assert.equal(r.fits, false);
    if (!r.fits) {
      assert.ok(r.suggestedProfile === "equilibrado" || r.suggestedProfile === "economico", String(r.suggestedProfile));
      assert.match(r.reason, /no se aplica sin tu confirmación/);
      assert.match(r.reason, /precisión/);
    }
  }
});

test("automático: cuando cabe, la estrategia elegida conserva la calidad (sin fp8 ni int8) en muchos equipos", () => {
  let cabe = 0, noCabe = 0;
  for (const vram of [6, 8, 10, 12, 16, 24, 48]) for (const ram of [16, 32, 64, 128]) {
    for (const n of [needs([]), needs(["fp8"]), needs(["fp8", "int8"])]) {
      const r = resolveProfile(snap(vram, ram), "automatico", n);
      if (r.fits) { cabe++; assert.equal(conservaCalidad(r.strategy), true, `${vram}/${ram}`); assert.equal(r.strategy.perJobLevers.weightsPrecision, "native"); assert.equal(r.strategy.engineFlags.fp8TextEnc, false); }
      else noCabe++;
    }
  }
  assert.ok(cabe > 20 && noCabe > 5, `cabe ${cabe}, noCabe ${noCabe}`);
});

test("automático con precisión aceptada explícitamente: puede usar fp8 y la nota lo dice", () => {
  const r = resolveProfile(snap(10, 128), "automatico", needs(["fp8"]), { precisionAceptada: true });
  assert.equal(r.fits, true);
  if (r.fits) { assert.equal(conservaCalidad(r.strategy), false); assert.match(r.notes.join(" "), /SE BAJA LA PRECISIÓN/); }
});

test("perfil elegido a mano se respeta tal cual (equilibrado puede usar fp8 sin más)", () => {
  const r = resolveProfile(snap(10, 128), "equilibrado", needs(["fp8"]));
  assert.equal(r.fits, true);
  if (r.fits) assert.equal(conservaCalidad(r.strategy), false);
});

test("la nota de un resultado que conserva la calidad afirma también que la precisión no cambia", () => {
  const r = resolveProfile(snap(48, 128), "automatico", needs(["fp8"]));
  assert.equal(r.fits, true);
  if (r.fits) assert.match(r.notes.join(" "), /precisión no se modifican/);
  assert.ok(strategyLadder(needs(["fp8"]), snap(48, 128)).some((s) => !conservaCalidad(s)));
});
