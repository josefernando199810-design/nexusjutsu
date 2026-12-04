// Pruebas SIMULADAS de lib/lab/recursos (datos inventados; no miden GPU ni Windows reales).
import test from "node:test";
import assert from "node:assert/strict";
import { buildSnapshot, hardwareChanged, hardwareFingerprint, nominalRamClassGB, parseNvidiaMemoryCsv, type MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";
import { estimatedProfileFor, evaluateStrategy, resolveProfile, strategyLadder, type ToolNeeds } from "../../lib/lab/recursos/perfiles.ts";
import { classifyFailure, planRetry, type Attempt } from "../../lib/lab/recursos/oom.ts";

const GB = 1024;
function machine(vramGB: number | null, usableRamGB: number, o: { vramFreeGB?: number; ramAvailGB?: number; cpu?: number } = {}): MemorySnapshot {
  return buildSnapshot({
    ramUsableMB: usableRamGB * GB, ramAvailableMB: (o.ramAvailGB ?? usableRamGB * 0.7) * GB, cpuLoadPct: o.cpu ?? 10,
    gpuName: vramGB === null ? null : `GPU ${vramGB}`,
    nvidia: vramGB === null ? null : { vramTotalMB: vramGB * GB, vramFreeMB: (o.vramFreeGB ?? vramGB - 0.5) * GB, vramUsedMB: 512, tempC: 50, utilPct: 0 },
  });
}
const video: ToolNeeds = { weightsVramMB: 14 * GB, activationMBPerFrame: 50, frames: 81, vaeMB: 3 * GB, textEncoderMB: 9 * GB, offloadRamMB: 14 * GB, allowedPrecisions: ["native", "fp8"] };
const small: ToolNeeds = { weightsVramMB: 3 * GB, activationMBPerMegapixel: 1500, megapixels: 1, vaeMB: 800, offloadRamMB: 3 * GB };

test("nominalRamClassGB redondea a la clase instalada", () => {
  assert.equal(nominalRamClassGB(31.1 * GB), 32);
  assert.equal(nominalRamClassGB(63 * GB), 64);
  assert.equal(nominalRamClassGB(15.8 * GB), 16);
  assert.equal(nominalRamClassGB(0), null);
});

test("parseNvidiaMemoryCsv lee valores y tolera [N/A]", () => {
  const out = parseNvidiaMemoryCsv("16303, 1200, 14800, 45, 12\n8192, 100, 8000, [N/A], [N/A]\nbasura\n");
  assert.equal(out.length, 2);
  assert.deepEqual(out[0], { vramTotalMB: 16303, vramUsedMB: 1200, vramFreeMB: 14800, tempC: 45, utilPct: 12 });
  assert.equal(out[1].tempC, null);
  assert.deepEqual(parseNvidiaMemoryCsv(null), []);
});

test("cambio de hardware 32 -> 64 GB cambia huella; la RAM libre no", () => {
  const a = machine(16, 31.1), b = machine(16, 63.0), c = machine(16, 31.1, { ramAvailGB: 5 });
  assert.equal(hardwareChanged(a, b), true);
  assert.equal(hardwareChanged(a, c), false);
  assert.notEqual(hardwareFingerprint(a), hardwareFingerprint(b));
  assert.equal(hardwareChanged(machine(16, 31.1), machine(24, 31.1)), true);
  assert.equal(a.ramInstalledNominalGB, 32);
});

test("RAM y VRAM no se confunden", () => {
  const s = machine(16, 31.1);
  assert.equal(s.vramTotalMB, 16 * GB);
  assert.equal(s.ramUsableMB, 31.1 * GB);
  assert.notEqual(s.vramTotalMB, s.ramUsableMB);
});

test("perfiles de hardware simulados: sin GPU no cabe, la etapa pequeña cabe en 8/16", () => {
  const none = resolveProfile(machine(null, 32), "automatico", small);
  assert.equal(none.fits, false);
  if (!none.fits) assert.match(none.reason, /GPU/);
  const r = resolveProfile(machine(8, 15.8), "automatico", small);
  assert.equal(r.fits, true);
});

test("vídeo grande: 8/16 no cabe sin bajar calidad; 24/64 cabe sin descargar a RAM", () => {
  const low = resolveProfile(machine(8, 15.8), "automatico", video);
  assert.equal(low.fits, false);
  if (!low.fits) assert.match(low.reason, /No cabe/);
  const big = resolveProfile(machine(24, 63), "automatico", video);
  assert.equal(big.fits, true);
  if (big.fits) { assert.ok(big.strategy.level <= 1); assert.equal(big.strategy.offloadsToRam, false); assert.equal(big.profile, "maxima-calidad-segura"); }
});

test("equipo del dueño 16/32 usa palancas de memoria, nunca cambia resolución", () => {
  const r = resolveProfile(machine(16, 31.1), "automatico", video);
  assert.equal(r.fits, true);
  if (r.fits) {
    assert.ok(r.strategy.level >= 1);
    assert.equal(r.strategy.perJobLevers.vaeTiling, true);
    assert.ok(r.notes.join(" ").includes("no se modifican"));
  }
});

test("lowvram solo si dynamicVram=false", () => {
  const snap = machine(16, 31.1);
  const dyn = strategyLadder(video, snap).every((s) => !s.engineFlags.lowvram);
  const off = strategyLadder(video, snap, { dynamicVram: false }).some((s) => s.engineFlags.lowvram);
  assert.equal(dyn, true);
  assert.equal(off, true);
  // Los flags de arranque y las palancas por trabajo están separados.
  const s = strategyLadder(video, snap)[2];
  assert.ok("engineFlags" in s && "perJobLevers" in s);
});

test("tras ampliar a 64 GB se re-adapta: el perfil mejora", () => {
  const before = resolveProfile(machine(16, 31.1, { ramAvailGB: 20 }), "automatico", video);
  const after = resolveProfile(machine(16, 63, { ramAvailGB: 50 }), "automatico", video);
  assert.equal(before.fits && after.fits, true);
  if (before.fits && after.fits) assert.ok(["equilibrado", "maxima-calidad-segura"].includes(after.profile));
  assert.equal(estimatedProfileFor(machine(16, 63))?.profile, "maxima-calidad-segura");
  assert.equal(estimatedProfileFor(machine(16, 31.1))?.estimated, true);
  assert.equal(estimatedProfileFor(machine(null, 31.1)), null);
});

test("VRAM ocupada por otro proceso reduce lo que cabe", () => {
  const free = resolveProfile(machine(16, 63, { vramFreeGB: 15.5 }), "equilibrado", video);
  const busy = resolveProfile(machine(16, 63, { vramFreeGB: 4 }), "equilibrado", video);
  assert.equal(free.fits, true);
  if (free.fits && busy.fits) assert.ok(busy.strategy.level > free.strategy.level);
  else assert.equal(busy.fits, false);
});

test("RAM disponible baja impide offload: devuelve no cabe y no fuerza", () => {
  const snap = machine(8, 15.8, { ramAvailGB: 3, vramFreeGB: 7.5 });
  const r = resolveProfile(snap, "automatico", video);
  assert.equal(r.fits, false);
  if (!r.fits) assert.match(r.reason, /RAM disponible/);
  const ladder = strategyLadder(video, snap);
  const ev = evaluateStrategy(snap, video, ladder[2]);
  assert.equal(ev.ramOk, false);
});

test("alta carga de CPU aumenta el margen de RAM", () => {
  const calm = evaluateStrategy(machine(16, 32, { cpu: 5 }), video, strategyLadder(video, machine(16, 32))[2]);
  const busy = evaluateStrategy(machine(16, 32, { cpu: 95 }), video, strategyLadder(video, machine(16, 32))[2]);
  assert.ok(busy.ramMarginMB > calm.ramMarginMB);
});

test("classifyFailure reconoce OOM y distingue otros errores", () => {
  for (const m of ["CUDA out of memory. Tried to allocate 2.00 GiB", "Allocation on device 0 would exceed allowed memory", "torch.OutOfMemoryError: ...", "RuntimeError: not enough memory"]) {
    assert.deepEqual(classifyFailure(m), { kind: "oom-vram", isOom: true }, m);
  }
  assert.equal(classifyFailure("NVIDIA sysmem fallback activado").kind, "sysmem-fallback");
  assert.equal(classifyFailure("DefaultCPUAllocator: not enough memory").kind, "oom-ram");
  assert.equal(classifyFailure("Falta el nodo VAEDecodeTiled").isOom, false);
  assert.equal(classifyFailure(null).isOom, false);
});

test("planRetry: reintentos limitados, sin bucles ni bajada de calidad", () => {
  const snap = machine(16, 63, { ramAvailGB: 50 });
  const quality = { width: 1280, height: 720, frames: 81, steps: 30, model: "wan" };
  const request = { requestedProfile: "automatico" as const, needs: video, quality };
  const ladder = strategyLadder(video, snap);
  const err = "CUDA out of memory";
  const h1: Attempt[] = [{ strategy: ladder[0], error: err }];
  const p1 = planRetry(h1, snap, request);
  assert.equal(p1.action, "retry");
  if (p1.action !== "retry") return;
  assert.deepEqual(p1.quality, quality);
  assert.equal(p1.freeOwnEngine, true);
  assert.equal(p1.killForeignProcesses, false);
  assert.equal(p1.keepPartialResults, true);
  assert.ok(p1.strategy.level > 0);
  const h2: Attempt[] = [...h1, { strategy: p1.strategy, error: err }];
  // Perfil automático con intento original en nivel 0 (máxima calidad segura): sin salir de sus niveles (<= 2).
  assert.equal(p1.strategy.level, 2);
  assert.equal(p1.strategy.perJobLevers.weightsPrecision, "native");
  assert.equal(p1.strategy.engineFlags.fp8TextEnc, false);
  const p2 = planRetry(h2, snap, request);
  assert.equal(p2.action, "ask-user");
  const levels = new Set(h2.map((a) => a.strategy.level));
  assert.equal(levels.size, h2.length);
});

test("planRetry: maxima-calidad-segura no baja la precisión; ofrece lower-precision y no dice que la calidad no cambia", () => {
  const snap = machine(16, 63, { ramAvailGB: 50 });
  const ladder = strategyLadder(video, snap);
  const err = "CUDA out of memory";
  const request = { requestedProfile: "maxima-calidad-segura" as const, needs: video, quality: { width: 1280, height: 720, frames: 81 } };
  const plan = planRetry([{ strategy: ladder[2], error: err }, { strategy: ladder[3], error: err }], snap, request);
  assert.equal(plan.action, "ask-user");
  if (plan.action !== "ask-user") return;
  const opt = plan.options.find((o) => o.id === "lower-precision");
  assert.ok(opt);
  assert.equal(opt.lowersQuality, true);
  assert.match(opt.label, /fp8/);
  // Con "automatico" y un primer intento en nivel 2, tampoco se pasa a un perfil más agresivo sin preguntar.
  const auto = planRetry([{ strategy: ladder[2], error: err }], snap, { ...request, requestedProfile: "automatico" });
  assert.equal(auto.action, "ask-user");
});

test("planRetry: en equilibrado bajar la precisión queda registrado explícitamente en el mensaje", () => {
  const snap = machine(16, 63, { ramAvailGB: 50 });
  const ladder = strategyLadder(video, snap);
  const request = { requestedProfile: "equilibrado" as const, needs: video, quality: { width: 1280, height: 720, frames: 81 } };
  const plan = planRetry([{ strategy: ladder[2], error: "CUDA out of memory" }], snap, request);
  assert.equal(plan.action, "retry");
  if (plan.action !== "retry") return;
  assert.equal(plan.strategy.engineFlags.fp8TextEnc, true);
  assert.match(plan.message, /fp8/);
  assert.match(plan.message, /permitido por el perfil Equilibrado/);
  assert.doesNotMatch(plan.message, /la calidad solicitada no cambia/);
});

test("planRetry: sin salida pregunta al usuario con opciones en español; error no OOM no reintenta", () => {
  const snap = machine(8, 15.8, { ramAvailGB: 3, vramFreeGB: 7.5 });
  const request = { requestedProfile: "automatico" as const, needs: video, quality: { width: 1280, height: 720, frames: 81 } };
  const plan = planRetry([{ strategy: strategyLadder(video, snap)[0], error: "CUDA out of memory" }], snap, request);
  assert.equal(plan.action, "ask-user");
  if (plan.action === "ask-user") {
    assert.ok(plan.options.some((o) => o.id === "lower-resolution" && o.lowersQuality));
    assert.ok(plan.options.every((o) => /[a-záéíóú]/i.test(o.label)));
    assert.equal(plan.options[0].lowersQuality, false);
    assert.equal(plan.killForeignProcesses, false);
  }
  assert.equal(planRetry([{ strategy: strategyLadder(video, snap)[0], error: "nodo faltante" }], snap, request).action, "fail");
  assert.equal(planRetry([], snap, request).action, "fail");
});
