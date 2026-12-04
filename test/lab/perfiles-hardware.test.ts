// Pruebas del perfil del hardware real (perfiles.ts: perfilHardware / resolverConPerfilHardware / proyeccionAmpliacion) con
// hardware SIMULADO 16 GB de VRAM con 32 GB y con 64 GB de RAM: el perfil sale de lo detectado, nunca se baja la calidad sin permiso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSnapshot } from "../../lib/lab/recursos/snapshot.ts";
import { conservaCalidad, perfilHardware, proyeccionAmpliacion, reservaSistemaMB, resolverConPerfilHardware, type DeteccionEquipo, type ToolNeeds } from "../../lib/lab/recursos/perfiles.ts";

const equipo = (ramGB: number, vramGB = 16, gpu = "NVIDIA GeForce RTX 5070 Ti") => buildSnapshot({
  ramUsableMB: Math.round(ramGB * 1024 * 0.97), ramAvailableMB: Math.round(ramGB * 1024 * 0.75), gpuName: gpu,
  nvidia: { vramTotalMB: vramGB * 1024 - 200, vramUsedMB: 1200, vramFreeMB: vramGB * 1024 - 1400, tempC: 50, utilPct: 3 },
});
const DET: DeteccionEquipo = { cpuModel: "AMD Ryzen 7 7800X3D 8-Core Processor", plataforma: "win32", discos: [{ etiqueta: "SSD interno", tipo: "interna" }, { etiqueta: "SSD externo", tipo: "externa" }] };
// Modelo de vídeo grande: no cabe entero en 16 GB, sí descargando pesos a la RAM; admite fp8.
const VIDEO: ToolNeeds = { weightsVramMB: 22 * 1024, offloadRamMB: 20 * 1024, activationMBPerFrame: 40, frames: 81, vaeMB: 3000, textEncoderMB: 5000, allowedPrecisions: ["native", "fp8"] };

test("16 GB de VRAM con 32 GB de RAM: reserva a Windows, offloading limitado, fragmentos, caché pequeña y sin cuantizar", () => {
  const p = perfilHardware(equipo(32), DET);
  assert.equal(p.estimado, true);
  assert.equal(p.equipo.ramGB, 32); assert.equal(p.equipo.vramGB, 16); assert.equal(p.equipo.discos, 2);
  assert.equal(p.equipo.coincideConReferenciaDelDueno, true);
  assert.equal(p.reservaSistemaMB, 6144);
  assert.equal(p.ramParaModelosMB, Math.round(32 * 1024 * 0.97) - 6144);
  assert.equal(p.offloading.permitido, true);
  assert.ok(p.offloading.ramMaxMB <= p.ramParaModelosMB * 0.75 + 1);
  assert.equal(p.fragmentos.recomendado, true);
  assert.ok(p.cache.ramCacheMB < 4096, "con 32 GB la caché en RAM es pequeña (lo que sobra tras el offloading)");
  assert.equal(p.cuantizacion.aplicada, false); assert.equal(p.cuantizacion.ofrecible, false); assert.match(p.cuantizacion.motivo, /sin tu autorización/);
  // 2026-12-04: el usuario confirmó que NO ampliará a 64 GB; la nota ya no planifica la ampliación.
  assert.ok(p.notas.some((n) => /32 GB de RAM/.test(n) && /no se planifica ninguna ampliación/.test(n)));
  assert.ok(!p.notas.some((n) => /ampliación a 64 GB/.test(n)));
  assert.ok(p.notas.some((n) => /externo/.test(n)));
  assert.equal(p.perfilSugerido, "equilibrado");
});

test("16 GB de VRAM con 64 GB de RAM: más offloading y caché, perfil más exigente", () => {
  const p32 = perfilHardware(equipo(32), DET), p64 = perfilHardware(equipo(64), DET);
  assert.ok(p64.reservaSistemaMB > 7500 && p64.reservaSistemaMB < 8192, "12,5 % de la RAM utilizable");
  assert.ok(p64.ramParaModelosMB > p32.ramParaModelosMB * 1.8);
  assert.ok(p64.offloading.ramMaxMB > p32.offloading.ramMaxMB * 1.8);
  assert.equal(p64.cache.reutilizar, true); assert.ok(p64.cache.ramCacheMB > p32.cache.ramCacheMB * 2);
  assert.equal(p64.perfilSugerido, "maxima-calidad-segura");
  assert.equal(p64.cuantizacion.aplicada, false);
});

test("el perfil sale de lo detectado: otra GPU/RAM da otro resultado y sin GPU no hay offloading", () => {
  const pequeno = perfilHardware(equipo(16, 8, "NVIDIA GeForce RTX 3060"), { plataforma: "linux" });
  assert.equal(pequeno.equipo.coincideConReferenciaDelDueno, false);
  assert.equal(pequeno.offloading.permitido, false, "16 GB − 6 GB de reserva = menos de 12 GB");
  assert.equal(pequeno.perfilSugerido, "economico");
  const sinGpu = perfilHardware(buildSnapshot({ ramUsableMB: 31000, ramAvailableMB: 20000 }), {});
  assert.equal(sinGpu.offloading.permitido, false); assert.match(sinGpu.offloading.motivo, /Sin GPU/);
  assert.equal(sinGpu.perfilSugerido, null);
  assert.equal(reservaSistemaMB(8 * 1024), 6144); assert.equal(reservaSistemaMB(256 * 1024), 10240);
});

test("nunca baja la calidad sin autorización: automático solo usa palancas que conservan la calidad", () => {
  for (const ram of [32, 64]) {
    const { resolucion, hardware } = resolverConPerfilHardware(equipo(ram), VIDEO, DET);
    assert.equal(hardware.cuantizacion.aplicada, false);
    if (resolucion.fits) assert.equal(conservaCalidad(resolucion.strategy), true, `${ram} GB: la estrategia elegida conserva la calidad`);
    else assert.match(resolucion.reason, /sin bajar la calidad|no se aplica sin tu confirmación/);
  }
  // Con 32 GB y un modelo que solo cabe bajando la precisión, NO se aplica solo: pregunta.
  const justo: ToolNeeds = { weightsVramMB: 60 * 1024, offloadRamMB: 40 * 1024, allowedPrecisions: ["native", "fp8"] };
  const r = resolverConPerfilHardware(equipo(32), justo, DET).resolucion;
  assert.equal(r.fits, false);
  if (!r.fits) assert.match(r.reason, /sin bajar la calidad|confirmación/);
  // Con el permiso explícito, la cuantización pasa a ser ofrecible (y la estrategia puede bajar precisión).
  const permitido = resolverConPerfilHardware(equipo(32), justo, DET, { precisionAceptada: true });
  assert.equal(permitido.hardware.cuantizacion.ofrecible, true); assert.equal(permitido.hardware.cuantizacion.aplicada, false);
});

test("proyeccionAmpliacion sigue siendo una función GENÉRICA para comparar equipos (la app ya no la muestra)", () => {
  const { antes, despues, cambios } = proyeccionAmpliacion(equipo(32), 64, DET);
  assert.equal(antes.equipo.ramGB, 32); assert.equal(despues.equipo.ramGB, 64);
  assert.ok(cambios.some((c) => /RAM utilizable por los modelos/.test(c)));
  assert.ok(cambios.some((c) => /Offloading permitido/.test(c)));
  assert.ok(cambios.some((c) => /Caché en RAM/.test(c)));
  assert.ok(cambios.some((c) => /Perfil orientativo: equilibrado → maxima-calidad-segura/.test(c)));
});
