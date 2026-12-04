// Pruebas SIMULADAS de lib/lab/recursos/reservas.ts (mediciones inventadas; no miden el equipo real).
import test from "node:test";
import assert from "node:assert/strict";
import { calibrarReservas, percentil, RESERVAS_POR_DEFECTO, validarReservas, type MuestraReposo } from "../../lib/lab/recursos/reservas.ts";

test("[simulado] valores por defecto válidos y congelados", () => {
  const v = validarReservas({});
  assert.equal(v.ok, true); assert.deepEqual(v.reservas, { ...RESERVAS_POR_DEFECTO });
  assert.throws(() => { (RESERVAS_POR_DEFECTO as { ramWindowsMB: number }).ramWindowsMB = 1; }, TypeError);
});

test("[simulado] validarReservas informa en español y vuelve al valor por defecto del campo inválido", () => {
  const v = validarReservas({ ramWindowsMB: 100, vramEscritorioMB: "mucha", tempGpuMaxC: 120, discoTemporalMinMB: 10 });
  assert.equal(v.ok, false);
  assert.equal(v.errores.length, 4);
  assert.ok(v.errores.some((e) => /RAM reservada para Windows no puede ser menor/.test(e)));
  assert.ok(v.errores.some((e) => /VRAM reservada para el escritorio debe ser un número/.test(e)));
  assert.deepEqual(v.reservas, { ...RESERVAS_POR_DEFECTO });
});

test("[simulado] validarReservas respeta el contexto del equipo y la histéresis de temperatura", () => {
  const a = validarReservas({ ramWindowsMB: 20000 }, { ramTotalMB: 32768 });
  assert.equal(a.ok, false); assert.match(a.errores[0], /mitad de la RAM instalada/);
  const b = validarReservas({ vramEscritorioMB: 9000 }, { vramTotalMB: 16303 });
  assert.match(b.errores[0], /mitad de la VRAM/);
  const c = validarReservas({ tempGpuMaxC: 80, tempGpuReanudarC: 85 });
  assert.equal(c.ok, false); assert.ok(c.reservas.tempGpuReanudarC < c.reservas.tempGpuMaxC);
  assert.equal(validarReservas({ ramWindowsMB: 12000 }, { ramTotalMB: 65536 }).ok, true); // con 64 GB sí vale
});

test("[simulado] percentil", () => {
  assert.equal(percentil([], 95), null);
  assert.equal(percentil([5], 95), 5);
  assert.equal(percentil([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95), 10);
  assert.equal(percentil([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50), 5);
});

test("[simulado] calibrarReservas sin muestras no cambia nada", () => {
  const r = calibrarReservas({ ...RESERVAS_POR_DEFECTO }, []);
  assert.deepEqual(r.reservas, { ...RESERVAS_POR_DEFECTO }); assert.equal(r.muestrasUsadas, 0); assert.match(r.cambios[0], /Sin mediciones/);
});

test("[simulado] calibrarReservas con pocas muestras tampoco cambia nada", () => {
  const m: MuestraReposo[] = [{ ramUsadaMB: 9000, vramUsadaMB: 2000 }, { ramUsadaMB: 9100, vramUsadaMB: 2100 }];
  const r = calibrarReservas({ ...RESERVAS_POR_DEFECTO }, m);
  assert.deepEqual(r.reservas, { ...RESERVAS_POR_DEFECTO }); assert.match(r.cambios[0], /al menos 5 mediciones/);
});

test("[simulado] calibrarReservas ajusta RAM y VRAM al p95 en reposo + 15 %", () => {
  const m: MuestraReposo[] = Array.from({ length: 20 }, (_, i) => ({ ramUsadaMB: 8000 + i * 50, vramUsadaMB: 2000 + i * 10 }));
  const r = calibrarReservas({ ...RESERVAS_POR_DEFECTO }, m, { ramTotalMB: 32768, vramTotalMB: 16303 });
  // p95 de 20 valores = el 19.º: ram 8900, vram 2180
  assert.equal(r.reservas.ramWindowsMB, Math.ceil((8900 * 1.15) / 256) * 256);
  assert.equal(r.reservas.vramEscritorioMB, Math.ceil((2180 * 1.15) / 256) * 256);
  assert.equal(r.reservas.discoTemporalMinMB, RESERVAS_POR_DEFECTO.discoTemporalMinMB);
  assert.equal(r.cambios.length, 2); assert.equal(r.muestrasUsadas, 20);
});

test("[simulado] calibrarReservas descarta un ajuste que no es válido para el equipo", () => {
  const m: MuestraReposo[] = Array.from({ length: 6 }, () => ({ ramUsadaMB: 30000, vramUsadaMB: null }));
  const r = calibrarReservas({ ...RESERVAS_POR_DEFECTO }, m, { ramTotalMB: 32768 });
  assert.deepEqual(r.reservas, { ...RESERVAS_POR_DEFECTO }); assert.match(r.cambios[0], /Ajuste descartado/);
});
