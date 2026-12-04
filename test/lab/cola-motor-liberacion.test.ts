// [SIMULADO] M1 de la revisión independiente: la liberación «antes de pesado» entre motores SÍ se dispara desde la cola real.
// Se pasa por `trabajos.encolar` (no se llama al árbitro a mano): dos tipos pesados de motores distintos mediante `motorDe` inyectado
// y ejecutores falsos. No hay ComfyUI, LightX2V ni GPU: `liberarMotor` es un doble que cuenta llamadas.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearServicios, motorPorDefecto, MOTOR_POR_TIPO } from "../../lib/lab/app/servicios.ts";
import type { Ejecutor } from "../../lib/lab/app/nucleo/trabajos.ts";
import type { MemorySnapshot } from "../../lib/lab/recursos/snapshot.ts";

const actor = { id: "u1", rol: "admin" } as const;
const falso: Ejecutor = { disponible: async () => null, validar: (p) => p, ejecutar: async () => [] };
const SNAP: MemorySnapshot = { ramInstalledNominalGB: 32, ramUsableMB: 32000, ramAvailableMB: 24000, gpuName: "GPU simulada", vramTotalMB: 16000, vramFreeMB: 15000, gpuSharedUsedMB: null, cpuLoadPct: 10, gpuTempC: 50, modelsDiskFreeMB: 500000 };
const hasta = async (cond: () => Promise<boolean>, ms = 5000) => { const fin = Date.now() + ms; while (!(await cond())) { if (Date.now() > fin) throw new Error("tiempo agotado"); await new Promise((r) => setTimeout(r, 5)); } };

// «crear-video» y «crear-imagen» son tipos PESADOS reales (nucleo/recursos.ts); aquí el doble les asigna motores distintos.
const motorDe = (tipo: string) => (tipo === "crear-imagen" ? "lightx2v" : "comfyui");

async function ejecutarSecuencia(extra: Record<string, unknown>, tipos: string[], motor?: (t: string) => string) {
  const datos = await mkdtemp(join(tmpdir(), "cola-motor-"));
  const llamadas: string[] = [];
  const s = await crearServicios({
    datos, recursos: false, liberarAsistente: async () => undefined, liberarMotor: async (url) => { llamadas.push(url); }, ...(motor ? { motorDe: motor } : {}),
    ejecutores: () => ({ "crear-video": falso, "crear-imagen": falso }), ...extra,
  });
  const marcas: number[] = [];
  for (const tipo of tipos) {
    const t = await s.trabajos.encolar(actor, { tipo, titulo: tipo, parametros: {} });
    await hasta(async () => (await s.almacenes.trabajos.get(t.id))?.estado === "completado");
    marcas.push(llamadas.length);
  }
  await s.trabajos.detener();
  return { llamadas, marcas, s };
}

test("[SIMULADO] la cola libera ComfyUI al pasar de comfyui a OTRO motor y no al repetir comfyui ni al volver a comfyui", async () => {
  const { llamadas, marcas } = await ejecutarSecuencia({}, ["crear-video", "crear-video", "crear-imagen", "crear-video"], motorDe);
  // comfyui → comfyui: 0 · → lightx2v (anterior comfyui): 1 · lightx2v → comfyui (anterior NO es comfyui): sigue en 1
  assert.deepEqual(marcas, [0, 0, 1, 1]);
  assert.deepEqual(llamadas, ["http://127.0.0.1:8188"]);
});

test("[SIMULADO] lo mismo con la recuperación tras OOM activa (otra rama de la cola: ejecutarConRecuperacion)", async () => {
  const { marcas } = await ejecutarSecuencia({ medirMemoria: async () => SNAP, esperar: async () => undefined }, ["crear-video", "crear-imagen", "crear-imagen", "crear-video"], motorDe);
  assert.deepEqual(marcas, [0, 1, 1, 1]);
});

test("[SIMULADO] motor por defecto: todos los pesados actuales son ComfyUI, así que entre ellos no se libera; la tabla es explícita", async () => {
  // T54: Secuencia cinematográfica añade sus tres tipos; imágenes y mejora son ComfyUI (pesados) y el montaje es ffmpeg (ligero, CPU).
  assert.deepEqual(Object.keys(MOTOR_POR_TIPO).sort(), ["crear-imagen", "crear-video", "editar-imagen-ia", "editar-video-ia", "genjutsu", "secuencia-imagenes", "secuencia-mejora", "secuencia-video"]);
  assert.equal(MOTOR_POR_TIPO["secuencia-video"], "ffmpeg");
  assert.ok(Object.entries(MOTOR_POR_TIPO).filter(([t]) => t !== "secuencia-video").every(([, m]) => m === "comfyui"));
  assert.equal(motorPorDefecto("crear-video"), "comfyui");
  assert.equal(motorPorDefecto("recortar"), "local", "un tipo ligero no es de ComfyUI");
  const { llamadas } = await ejecutarSecuencia({}, ["crear-video", "crear-imagen", "crear-video"]);
  assert.equal(llamadas.length, 0);
});
