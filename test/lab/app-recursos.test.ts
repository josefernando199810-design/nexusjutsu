// [simulado] Guardián de recursos conectado a la cola: nvidia-smi, statfs y reloj falsos (sin GPU real).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenArchivo } from "../../lib/lab/app/nucleo/almacen.ts";
import { crearTrabajos, type Ejecutor, type TrabajoFila } from "../../lib/lab/app/nucleo/trabajos.ts";
import { crearGuardianRecursos } from "../../lib/lab/app/nucleo/recursos.ts";

const GB = 1024;
function runnerFalso(estado: { libreMB: number; externoMB: number; temp: number }) {
  return async (cmd: string, args: string[]) => {
    assert.equal(cmd, "nvidia-smi");
    if (args[0].startsWith("--query-gpu")) return `NVIDIA GeForce RTX 5070 Ti, 16303, ${16303 - estado.libreMB}, ${estado.libreMB}, ${estado.temp}, 10, 580.00, 12.0\n`;
    return estado.externoMB ? `4242, C:\\Juegos\\juego.exe, ${estado.externoMB}\n` : "";
  };
}
const statfs = async () => ({ bavail: 200 * GB * 256, bsize: 4096, blocks: 500 * GB * 256 });
const sinDormir = async () => {};

test("[simulado] espera mientras otro programa ocupa la VRAM y empieza al liberarse (sin matarlo)", async () => {
  const e = { libreMB: 900, externoMB: 14000, temp: 60 };
  let vueltas = 0;
  const g = crearGuardianRecursos({ dirTemporal: "/t", dirSalida: "/s", runner: runnerFalso(e), statfs, esperaMs: 1,
    dormir: async () => { if (++vueltas === 2) { e.libreMB = 14000; e.externoMB = 0; } } });
  const avisos: string[] = [];
  const r = await g.antes("crear-video", new AbortController().signal, (x) => avisos.push(x));
  assert.equal(r, null);
  assert.ok(avisos.length >= 1 && avisos.every((a) => a.startsWith("Esperando recursos:")));
  assert.equal(g.estado().ultima?.decision, "admitir");
  assert.equal(g.estado().ultima?.matarProcesosExternos, false);
});

test("[simulado] GPU caliente: espera a que se enfríe (no toca límites térmicos)", async () => {
  const e = { libreMB: 14000, externoMB: 0, temp: 90 };
  const g = crearGuardianRecursos({ dirTemporal: "/t", dirSalida: "/s", runner: runnerFalso(e), statfs, dormir: async () => { e.temp = 70; } });
  const avisos: string[] = [];
  assert.equal(await g.antes("genjutsu", new AbortController().signal, (x) => avisos.push(x)), null);
  assert.match(avisos[0], /Esperando recursos/);
});

test("[simulado] si solo cabría bajando la calidad, se rechaza con motivo (no se baja en silencio)", async () => {
  const e = { libreMB: 15000, externoMB: 0, temp: 50 };
  const g = crearGuardianRecursos({ dirTemporal: "/t", dirSalida: "/s", runner: runnerFalso(e), statfs, dormir: sinDormir,
    necesidades: { enorme: { clase: "pesado", needs: { weightsVramMB: 60000, offloadRamMB: 120000 } } } });
  const r = await g.antes("enorme", new AbortController().signal, () => {});
  assert.ok(r && r.length > 10, "debe devolver un motivo");
  assert.equal(g.estado().ultima?.decision, "rechazar");
});

test("[simulado] sin GPU NVIDIA un trabajo pesado no se bloquea por la medición (decide el ejecutor)", async () => {
  const g = crearGuardianRecursos({ dirTemporal: "/t", dirSalida: "/s", runner: async () => { throw new Error("nvidia-smi no existe"); }, statfs, dormir: sinDormir });
  assert.equal(await g.antes("crear-imagen", new AbortController().signal, () => {}), null);
});

test("[simulado] cola: esperar es cancelable, y un rechazo deja el trabajo «pendiente de validación» sin gastar intento", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nx-rec-"));
  let ejecutado = 0;
  const ej: Ejecutor = { disponible: async () => null, validar: (p) => p, ejecutar: async (_t, c) => { ejecutado++; await writeFile(join(c.dir, "a.txt"), "x"); return [{ nombre: "a.txt", mime: "text/plain", bytes: 1 }]; } };
  let modo: "esperar" | "rechazar" = "esperar";
  const recursos = { antes: (_tipo: string, senal: AbortSignal, avisar: (e: string) => void) => {
    if (modo === "rechazar") return Promise.resolve("Solo cabría con menor calidad. Cierra programas o elige otra opción.");
    avisar("Esperando recursos: VRAM ocupada");
    return new Promise<string | null>((res) => senal.addEventListener("abort", () => res(null), { once: true }));
  } };
  const cola = crearTrabajos({ almacen: crearAlmacenArchivo<TrabajoFila>(dir, "trabajos"), dirSalidas: join(dir, "s"), ejecutores: { ok: ej }, recursos });
  const actor = { id: "u1", rol: "admin" as const };
  const t = await cola.encolar(actor, { tipo: "ok", titulo: "x", parametros: {} });
  for (let i = 0; i < 100 && (await cola.obtener(actor, t.id)).etapa !== "Esperando recursos: VRAM ocupada"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await cola.obtener(actor, t.id)).estado, "ejecutando");
  await cola.cancelar(actor, t.id);
  for (let i = 0; i < 100 && (await cola.obtener(actor, t.id)).estado !== "cancelado"; i++) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await cola.obtener(actor, t.id)).estado, "cancelado");
  assert.equal(ejecutado, 0);

  modo = "rechazar";
  const t2 = await cola.encolar(actor, { tipo: "ok", titulo: "y", parametros: {} });
  for (let i = 0; i < 100 && (await cola.obtener(actor, t2.id)).estado !== "pendiente-validacion"; i++) await new Promise((r) => setTimeout(r, 10));
  const f = await cola.obtener(actor, t2.id);
  assert.equal(f.estado, "pendiente-validacion");
  assert.match(f.mensaje ?? "", /menor calidad/);
  assert.equal(f.intentos, 0);
  assert.equal(ejecutado, 0);
  await cola.detener?.();
});
