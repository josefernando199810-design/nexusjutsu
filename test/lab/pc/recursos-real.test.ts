// Fase 13: liberación REAL de VRAM medida con nvidia-smi y gestor de recursos con inactividad corta (app real en 127.0.0.1 + ComfyUI real).
// Sin nvidia-smi o sin ComfyUI se OMITE con motivo → «pendiente de GPU». No carga modelos: mide lo que ya hay y comprueba que la liberación no lo aumenta
// y que el gestor pasa a «descargado». (La caída de VRAM tras una generación real la mide la fase 8/9 cuando hay modelos; aquí solo el mecanismo.)
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { liberarComfy } from "../../../lib/lab/app/ejecutores/comfy.ts";
import { COMFY_URL, MOTIVO_SIN_COMFY, arrancarApp, motorVivo } from "./ayudantes-pc.ts";

const sh = promisify(execFile);
const usadaMiB = async (): Promise<number | null> => sh("nvidia-smi", ["--query-gpu=memory.used", "--format=csv,noheader,nounits"], { timeout: 10_000 }).then((r) => Number(r.stdout.split("\n")[0].trim()), () => null);
const antes0 = await usadaMiB();
const vivo = await motorVivo(COMFY_URL, "/system_stats");
const skip = antes0 === null || Number.isNaN(antes0) ? "nvidia-smi no responde: sin GPU NVIDIA legible no se mide la VRAM (pendiente de GPU)." : !vivo ? MOTIVO_SIN_COMFY : false;

test("REAL GPU: POST /free no aumenta la VRAM usada", { skip, timeout: 60_000 }, async () => {
  const antes = (await usadaMiB())!;
  assert.equal(await liberarComfy(COMFY_URL), true, "ComfyUI no aceptó /free");
  await new Promise((r) => setTimeout(r, 2000));
  const despues = (await usadaMiB())!;
  console.log(`VRAM usada: antes ${antes} MiB, después ${despues} MiB`);
  assert.ok(despues <= antes + 256, `la VRAM subió de ${antes} a ${despues} MiB tras liberar`);
});

test("REAL app: el gestor libera ComfyUI con inactividad 0 y queda «descargado»", { skip, timeout: 60_000 }, async () => {
  const app = await arrancarApp({ comfyUrl: COMFY_URL });
  try {
    const g = app.s.gestorRecursos!;
    assert.ok(g.motoresRegistrados().includes("comfyui"));
    (await g.usar("comfyui")).liberar();
    assert.equal(g.estado().motores.find((m) => m.id === "comfyui")!.estado, "cargado");
    await g.configurarInactividad("comfyui", 0);
    await g.mantenimiento();
    assert.equal(g.estado().motores.find((m) => m.id === "comfyui")!.estado, "descargado");
  } finally { await app.cerrar(); await app.limpiar(); }
});
