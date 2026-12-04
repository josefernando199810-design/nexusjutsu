// Pruebas SIMULADAS de lib/lab/recursos/admision.ts (equipos y cifras inventados; no miden GPU ni Windows reales).
import test from "node:test";
import assert from "node:assert/strict";
import { admitir, type EstadoAdmision, type TrabajoAdmision } from "../../lib/lab/recursos/admision.ts";
import { RESERVAS_POR_DEFECTO, type Reservas } from "../../lib/lab/recursos/reservas.ts";
import { buildSnapshot } from "../../lib/lab/recursos/snapshot.ts";
import type { ToolNeeds } from "../../lib/lab/recursos/perfiles.ts";

const R: Reservas = { ...RESERVAS_POR_DEFECTO };
// RTX 5070 Ti 16 GB / 32 GB de RAM simulados
function estado(o: { vramFree?: number; ramAvail?: number; temp?: number; pesados?: number; discoLibre?: number | null; discoTotal?: number; propio?: number; enfriando?: boolean; externos?: EstadoAdmision["procesosExternosGpu"]; sinGpu?: boolean } = {}): EstadoAdmision {
  const snapshot = buildSnapshot({
    ramUsableMB: 32768, ramAvailableMB: o.ramAvail ?? 24000, cpuLoadPct: 5, gpuName: o.sinGpu ? null : "RTX 5070 Ti",
    nvidia: o.sinGpu ? null : { vramTotalMB: 16303, vramUsedMB: 16303 - (o.vramFree ?? 14800), vramFreeMB: o.vramFree ?? 14800, tempC: o.temp ?? 50, utilPct: 0 },
  });
  return { snapshot, procesosExternosGpu: o.externos ?? [], pesadosActivos: o.pesados ?? 0, discoTemporalLibreMB: o.discoLibre === undefined ? 200000 : o.discoLibre, discoTemporalTotalMB: o.discoTotal ?? 500000, propioVramMB: o.propio, enfriando: o.enfriando };
}
const needsMediano: ToolNeeds = { weightsVramMB: 6000, activationMBPerMegapixel: 1000, megapixels: 1, offloadRamMB: 6000 };
const pesado = (needs: ToolNeeds | undefined = needsMediano, extra: Partial<TrabajoAdmision> = {}): TrabajoAdmision => ({ id: "t1", clase: "pesado", needs, ...extra });

test("[simulado] admite un trabajo pesado que cabe y devuelve la estrategia sin tocar la calidad", () => {
  const d = admitir(pesado(), estado(), R);
  assert.equal(d.decision, "admitir"); assert.equal(d.codigo, "ok");
  assert.equal(d.estrategia?.perJobLevers.weightsPrecision, "native");
  assert.equal(d.matarProcesosExternos, false);
});

test("[simulado] nunca dos motores pesados a la vez", () => {
  const d = admitir(pesado(), estado({ pesados: 1 }), R);
  assert.equal(d.decision, "esperar"); assert.equal(d.codigo, "motor-pesado-activo"); assert.match(d.motivo, /nunca se ejecutan dos/);
});

test("[simulado] un trabajo ligero puede convivir con un pesado", () => {
  const d = admitir({ id: "f1", clase: "ligero" }, estado({ pesados: 1 }), R);
  assert.equal(d.decision, "admitir");
});

test("[simulado] ligero espera si no queda RAM libre tras reservar la de Windows", () => {
  const d = admitir({ id: "f1", clase: "ligero", ligeroRamMB: 1000 }, estado({ ramAvail: 6500 }), R);
  assert.equal(d.decision, "esperar"); assert.equal(d.codigo, "memoria-ocupada");
});

test("[simulado] procesos externos en la GPU: se descuentan, se espera y no se matan", () => {
  const needs: ToolNeeds = { weightsVramMB: 14000, activationMBPerMegapixel: 1000, megapixels: 1, offloadRamMB: 6000 };
  const externos = [{ pid: 4242, processName: "blender.exe", usedMemoryMB: 9000 }];
  const d = admitir(pesado(needs), estado({ vramFree: 5800, externos }), R);
  assert.equal(d.decision, "esperar"); assert.equal(d.codigo, "memoria-ocupada");
  assert.equal(d.vramExternaMB, 9000); assert.match(d.motivo, /Otros programas usan la GPU/); assert.match(d.motivo, /no se cierran/);
  assert.equal(d.matarProcesosExternos, false);
  // Cuando se libera, se admite con descarga a RAM (palanca de memoria permitida, no baja calidad)
  const luego = admitir(pesado(needs), estado({ vramFree: 14800 }), R);
  assert.equal(luego.decision, "admitir"); assert.equal(luego.estrategia?.offloadsToRam, true);
});

test("[simulado] jamás baja calidad: si solo cabe con fp8 sin aceptarlo, rechaza con opciones que bajan calidad", () => {
  const needs: ToolNeeds = { weightsVramMB: 40000, activationMBPerMegapixel: 1500, megapixels: 1, offloadRamMB: 24000, allowedPrecisions: ["native", "fp8"] };
  const d = admitir(pesado(needs, { perfil: "equilibrado" }), estado(), R);
  assert.equal(d.decision, "rechazar"); assert.equal(d.codigo, "no-cabe-sin-bajar-calidad");
  assert.equal(d.estrategia, null);
  const precision = d.opciones.find((o) => o.id === "lower-precision");
  assert.equal(precision?.lowersQuality, true);
  assert.equal(d.opciones.find((o) => o.id === "lower-resolution")?.lowersQuality, true);
  assert.equal(d.opciones.find((o) => o.id === "cancel")?.lowersQuality, false);
  assert.match(d.motivo, /sin tu confirmación/);
});

test("[simulado] con la precisión aceptada por el usuario, fp8 sí se usa como palanca", () => {
  const needs: ToolNeeds = { weightsVramMB: 40000, activationMBPerMegapixel: 1500, megapixels: 1, offloadRamMB: 24000, allowedPrecisions: ["native", "fp8"] };
  const d = admitir(pesado(needs, { perfil: "equilibrado", precisionAceptada: true }), estado(), R);
  assert.equal(d.decision, "admitir"); assert.equal(d.estrategia?.perJobLevers.weightsPrecision, "fp8");
});

test("[simulado] perfil automático: sin aceptar no baja precisión pero la ofrece; con la precisión aceptada usa fp8", () => {
  const needs: ToolNeeds = { weightsVramMB: 40000, activationMBPerMegapixel: 1500, megapixels: 1, offloadRamMB: 24000, allowedPrecisions: ["native", "fp8"] };
  const sin = admitir(pesado(needs, { perfil: "automatico" }), estado(), R);
  assert.equal(sin.decision, "rechazar"); assert.equal(sin.estrategia, null);
  assert.equal(sin.opciones.find((o) => o.id === "lower-precision")?.lowersQuality, true, "se ofrece bajar la precisión, con confirmación");
  const con = admitir(pesado(needs, { perfil: "automatico", precisionAceptada: true }), estado(), R);
  assert.equal(con.decision, "admitir"); assert.equal(con.estrategia?.perJobLevers.weightsPrecision, "fp8");
});

test("[simulado] rechaza sin ofrecer precisión cuando la herramienta no la permite", () => {
  const needs: ToolNeeds = { weightsVramMB: 60000, offloadRamMB: 50000 };
  const d = admitir(pesado(needs), estado(), R);
  assert.equal(d.decision, "rechazar");
  assert.equal(d.opciones.some((o) => o.id === "lower-precision"), false);
  assert.ok(d.opciones.filter((o) => o.lowersQuality).length >= 1);
});

test("[simulado] sin estimación o sin GPU rechaza con motivo claro", () => {
  assert.equal(admitir({ id: "x", clase: "pesado" }, estado(), R).codigo, "sin-estimacion");
  const d = admitir(pesado(), estado({ sinGpu: true }), R);
  assert.equal(d.decision, "rechazar"); assert.equal(d.codigo, "sin-gpu");
});

test("[simulado] disco temporal insuficiente: espera; si ni vacío cabría, rechaza", () => {
  const espera = admitir(pesado(needsMediano, { discoTemporalMB: 5000 }), estado({ discoLibre: 10000, discoTotal: 100000 }), R);
  assert.equal(espera.decision, "esperar"); assert.equal(espera.codigo, "disco-insuficiente");
  const imposible = admitir(pesado(needsMediano, { discoTemporalMB: 5000 }), estado({ discoLibre: 10000, discoTotal: 20000 }), R);
  assert.equal(imposible.decision, "rechazar"); assert.equal(imposible.codigo, "disco-imposible");
  assert.equal(admitir(pesado(needsMediano, { discoTemporalMB: 5000 }), estado({ discoLibre: null }), R).decision, "esperar");
});

test("[simulado] GPU caliente: espera a que se enfríe, con histéresis, sin tocar límites", () => {
  const caliente = admitir(pesado(), estado({ temp: 86 }), R);
  assert.equal(caliente.decision, "esperar"); assert.equal(caliente.codigo, "gpu-caliente"); assert.match(caliente.motivo, /No se cambia ningún límite/);
  assert.equal(admitir(pesado(), estado({ temp: 83 }), R).decision, "admitir"); // el umbral es estricto (>)
  assert.equal(admitir(pesado(), estado({ temp: 80, enfriando: true }), R).decision, "esperar"); // aún sobre 75
  assert.equal(admitir(pesado(), estado({ temp: 74, enfriando: true }), R).decision, "admitir");
});

test("[simulado] nunca satura RAM y VRAM a la vez", () => {
  const needs: ToolNeeds = { weightsVramMB: 100, offloadRamMB: 0 };
  const d = admitir(pesado(needs), estado({ ramAvail: 10000, vramFree: 3000 }), R);
  assert.equal(d.decision, "esperar"); assert.equal(d.codigo, "saturacion-conjunta");
  // Con una sola de las dos apretada sí se admite
  assert.equal(admitir(pesado(needs), estado({ ramAvail: 24000, vramFree: 3000 }), R).decision, "admitir");
});

test("[simulado] la VRAM de nuestro motor anterior se cuenta como liberable por el gancho", () => {
  const needs: ToolNeeds = { weightsVramMB: 9000, offloadRamMB: 100000 }; // sin opción de descargar a RAM que quepa
  assert.equal(admitir(pesado(needs), estado({ vramFree: 3000 }), R).decision, "esperar");
  assert.equal(admitir(pesado(needs), estado({ vramFree: 3000, propio: 11000 }), R).decision, "admitir");
});

test("[simulado] con 64 GB de RAM caben descargas que con 32 GB se rechazan", () => {
  const needs: ToolNeeds = { weightsVramMB: 30000, offloadRamMB: 28000, activationMBPerMegapixel: 1500, megapixels: 1 };
  const s32 = estado();
  const s64 = estado(); s64.snapshot = { ...s64.snapshot, ramUsableMB: 65536, ramAvailableMB: 56000, ramInstalledNominalGB: 64 };
  assert.equal(admitir(pesado(needs), s32, R).decision, "rechazar");
  assert.equal(admitir(pesado(needs), s64, R).decision, "admitir");
});
