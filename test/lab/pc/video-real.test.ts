// Fase 10: vídeo por la app real en 127.0.0.1 con ComfyUI REAL (datos de prueba con ffmpeg). Elige los modelos de vídeo realmente instalados
// según /object_info (UNETLoader / CLIPLoader / VAELoader); si no hay ComfyUI o ningún modelo de vídeo se OMITE con motivo → «pendiente».
import test from "node:test";
import assert from "node:assert/strict";
import { COMFY_URL, MOTIVO_SIN_COMFY, arrancarApp, esperarTrabajo, motorVivo, objectInfoReal, opcionesDe, formularioPorDefecto } from "./ayudantes-pc.ts";

const info = (await motorVivo(COMFY_URL, "/system_stats")) ? await objectInfoReal() : null;
const unet = info ? opcionesDe(info, "UNETLoader", "unet_name").find((n) => /wan|ltx|hunyuan.*video/i.test(n)) : undefined;
const clip = info ? opcionesDe(info, "CLIPLoader", "clip_name").find((n) => /umt5|t5xxl|gemma/i.test(n)) : undefined;
const vae = info ? opcionesDe(info, "VAELoader", "vae_name").find((n) => /wan|ltx|hunyuan/i.test(n)) : undefined;
const skip = !info ? MOTIVO_SIN_COMFY : !unet || !clip || !vae ? `ComfyUI no tiene los tres modelos de vídeo (diffusion: ${unet ?? "falta"}, codificador: ${clip ?? "falta"}, VAE: ${vae ?? "falta"}): instálalos desde la app (la auditoría no descarga).` : false;

test("REAL ComfyUI: Crear vídeo corto (borrador) completa por la cola", { skip, timeout: 70 * 60_000 }, async () => {
  const fila = (kind: string, name: string) => ({ id: name, name, kind, inventory: "instalado", usage: "activado-automatico", physicalPath: name });
  const app = await arrancarApp({ comfyUrl: COMFY_URL, recursos: [fila("diffusion-video", unet!), fila("text-encoder", clip!), fila("vae", vae!)] });
  try {
    const se = await app.entrar("auditor");
    const html = await (await app.pedir(se, "/crear-video")).text();
    const campos = formularioPorDefecto(html, "/crear-video/plan", { prompt: "Una vela encendida en una habitación oscura", calidad: "360", duracion: "2", fps: "16" });
    assert.match(await (await app.pedir(se, "/crear-video/plan", { post: campos })).text(), /fragmento\(s\)/);
    assert.equal((await app.pedir(se, "/crear-video/generar", { post: campos })).status, 303);
    assert.equal((await esperarTrabajo(app, se, "crear-video", 60 * 60_000)).estado, "completado");
  } finally { await app.cerrar(); await app.limpiar(); }
});
