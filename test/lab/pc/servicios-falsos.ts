// Servicios FALSOS en 127.0.0.1 para probar el ejecutor de la auditoría en Linux (ComfyUI, Ollama y LightX2V mínimos + nvidia-smi falso).
// Son simulaciones: lo que prueban es la mecánica del ejecutor (estado, reanudación, paradas), nunca el comportamiento de los motores reales.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export interface Falso { url: string; peticiones: string[]; /** Cambia el comportamiento sin reiniciar. */ modo: { colgar: boolean; status: number }; cerrar(): Promise<void> }

async function levantar(manejar: (ruta: string, metodo: string, modo: Falso["modo"]) => { status?: number; cuerpo?: unknown } | "colgar"): Promise<Falso> {
  const peticiones: string[] = [], modo = { colgar: false, status: 0 }, abiertas = new Set<import("node:net").Socket>();
  const server: Server = createServer((rq, rs) => {
    const ruta = (rq.url ?? "/").split("?")[0];
    peticiones.push(`${rq.method} ${ruta}`);
    rq.resume();
    if (modo.colgar) return; // sin respuesta: simula un motor colgado
    const r = manejar(ruta, rq.method ?? "GET", modo);
    if (r === "colgar") return;
    rs.writeHead(modo.status || r.status || 200, { "content-type": "application/json" });
    rs.end(typeof r.cuerpo === "string" ? r.cuerpo : JSON.stringify(r.cuerpo ?? {}));
  });
  server.on("connection", (s) => { abiertas.add(s); s.on("close", () => abiertas.delete(s)); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, peticiones, modo, cerrar: () => new Promise<void>((r) => { for (const s of abiertas) s.destroy(); server.close(() => r()); }) };
}

export const comfyFalso = (): Promise<Falso> => levantar((ruta) => {
  if (ruta === "/system_stats") return { cuerpo: { system: { comfyui_version: "falso", pytorch_version: "2.x" }, devices: [{ name: "GPU falsa", vram_total: 17_000_000_000, vram_free: 16_000_000_000 }] } };
  if (ruta === "/object_info") return { cuerpo: {} };
  if (ruta.startsWith("/object_info/")) { const n = decodeURIComponent(ruta.slice(13)); return { cuerpo: { [n]: { input: {} } } }; }
  if (ruta === "/free") return { cuerpo: {} };
  if (ruta.startsWith("/history") || ruta === "/queue") return { cuerpo: {} };
  return { status: 404, cuerpo: { error: "no existe" } };
});
export const ollamaFalso = (modelos: string[] = ["qwen3.5:9b"]): Promise<Falso> => levantar((ruta) => {
  if (ruta === "/api/tags") return { cuerpo: { models: modelos.map((name) => ({ name })) } };
  if (ruta === "/api/ps") return { cuerpo: { models: [] } };
  if (ruta === "/api/generate") return { cuerpo: { done: true } };
  return { status: 404, cuerpo: {} };
});
export const lightx2vFalso = (): Promise<Falso> => levantar((ruta) => ruta === "/health" || ruta === "/v1/service/status" ? { cuerpo: { status: "ok" } } : { status: 404, cuerpo: {} });

/** `nvidia-smi` falso (script sh) en una carpeta temporal que se antepone al PATH; la temperatura se cambia escribiendo `temp.txt`. */
export async function nvidiaSmiFalso(tempInicial = 50): Promise<{ bin: string; cambiarTemp(t: number): Promise<void>; limpiar(): Promise<void> }> {
  const bin = await mkdtemp(join(tmpdir(), "nx-smi-"));
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "temp.txt"), String(tempInicial));
  await writeFile(join(bin, "nvidia-smi"), `#!/bin/sh
T=$(cat "$(dirname "$0")/temp.txt")
case "$*" in
  *query-gpu=name,*) echo "NVIDIA GeForce RTX 5070 Ti, 16303, 1200, 15000, $T, 3, 572.16, 12.0" ;;
  *query-gpu=name*) echo "NVIDIA GeForce RTX 5070 Ti" ;;
  *query-gpu=memory.used*) echo "1200" ;;
  *) echo "NVIDIA-SMI 572.16   Driver Version: 572.16   CUDA Version: 12.8" ;;
esac
`);
  await chmod(join(bin, "nvidia-smi"), 0o755);
  return { bin, cambiarTemp: (t) => writeFile(join(bin, "temp.txt"), String(t)), limpiar: () => rm(bin, { recursive: true, force: true }) };
}
