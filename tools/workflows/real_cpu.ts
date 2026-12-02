// Generación REAL en CPU (GitHub Actions) con el mismo código de lib/tools que usa la app: descarga de Hugging Face
// tres modelos pequeños verificando su sha256 con lib/models, crea medios de prueba con ffmpeg y genera de verdad
// con ComfyUI: ampliación (Real-ESRGAN ×4), quitar fondo (BiRefNet) e interpolación (RIFE 4.26).
// Uso: node --experimental-strip-types tools/workflows/real_cpu.ts --comfy-dir ComfyUI --out artifacts/real
//      (COMFYUI_URL debe apuntar al ComfyUI en marcha)
import { execFileSync } from "node:child_process";
import { createWriteStream, openAsBlob } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

const args = process.argv.slice(2);
const arg = (name: string, fallback?: string) => { const at = args.indexOf(name); return at >= 0 ? args[at + 1] : fallback; };
const comfyDir = resolve(arg("--comfy-dir", "ComfyUI")!);
const outDir = resolve(arg("--out", "artifacts/real")!);
const MODELS = ["real-esrgan-x4plus", "birefnet", "rife-4.26"];

// Datos aislados: biblioteca temporal y modelos en la carpeta de ComfyUI.
process.env.NEXUSJUTSU_DATA_DIR = await mkdtemp(join(tmpdir(), "nexusjutsu-real-"));
process.env.COMFYUI_INPUT_DIR = join(comfyDir, "input");
const { loadCatalog, fileDest, isAllowedUrl } = await import("../../lib/models/env.ts");
const { hashFile } = await import("../../lib/models/hashes.ts");
const { updateSettings } = await import("../../lib/settings.ts");
const { StoredFile } = await import("../../lib/http.ts");
const { createFromForm } = await import("../../lib/tools/requests.ts");
const { runsIdle } = await import("../../lib/tools/runner.ts");
const { getGeneration, generationDir } = await import("../../lib/library/generations.ts");
const { decodePng, probeVideo } = await import("../../lib/tools/media.ts");

const modelsDir = join(comfyDir, "models");
await updateSettings({ modelsDir, translatePrompts: false, region: "US" });
await mkdir(outDir, { recursive: true });

// 1. Modelos: descarga directa desde Hugging Face y verificación del sha256 del catálogo.
const catalog = loadCatalog();
const downloads: { model: string; file: string; bytes: number; sha256: string }[] = [];
// --sin-descarga: solo para ensayar el flujo en local contra un ComfyUI simulado (los modelos ya deben estar).
for (const id of args.includes("--sin-descarga") ? [] : MODELS) {
  const model = catalog.find((item) => item.id === id);
  if (!model) throw new Error(`El catálogo no tiene ${id}`);
  for (const file of model.files) {
    if (!isAllowedUrl(new URL(file.url))) throw new Error(`URL no permitida: ${file.url}`);
    const dest = fileDest(modelsDir, file);
    await mkdir(join(dest, ".."), { recursive: true });
    const response = await fetch(file.url, { redirect: "follow" });
    if (!response.ok || !response.body) throw new Error(`No se pudo descargar ${file.url}: ${response.status}`);
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(`${dest}.part`));
    const sha = await hashFile(`${dest}.part`);
    const { size } = await stat(`${dest}.part`);
    if (sha !== file.sha256.toLowerCase() || size !== file.sizeBytes) throw new Error(`Verificación fallida de ${file.filename}: sha256 ${sha}, ${size} bytes`);
    await rename(`${dest}.part`, dest);
    downloads.push({ model: id, file: file.filename, bytes: size, sha256: sha });
    console.log(`Descargado y verificado: ${file.filename} (${size} bytes, sha256 ${sha})`);
  }
}

// 2. Medios de prueba hechos aquí mismo con ffmpeg.
const media = await mkdtemp(join(tmpdir(), "nexusjutsu-media-"));
const image = join(media, "entrada.png");
const video = join(media, "entrada.mp4");
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=96x64", "-frames:v", "1", image]);
execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-f", "lavfi", "-i", "testsrc=size=160x120:rate=8", "-t", "1", "-pix_fmt", "yuv420p", "-c:v", "libx264", video]);
const inputVideo = await probeVideo(video);

// 3. Generación real con el mismo flujo que la app (crear → subir → cola → progreso → copiar a la biblioteca).
type Case = { name: string; tool: string; modelId: string; slot: string; file: string; type: string; check: (path: string) => Promise<string> };
const cases: Case[] = [
  {
    name: "Ampliar imagen ×4 (Real-ESRGAN x4plus)", tool: "image-upscale", modelId: "real-esrgan-x4plus", slot: "image", file: image, type: "image/png",
    check: async (path) => {
      const png = decodePng(await readFile(path));
      if (!png || png.width !== 384 || png.height !== 256) throw new Error(`Tamaño inesperado: ${png?.width}x${png?.height} (se esperaba 384x256)`);
      return `PNG ${png.width}x${png.height}, ${png.channels} canales`;
    },
  },
  {
    name: "Quitar fondo (BiRefNet)", tool: "image-background", modelId: "birefnet", slot: "image", file: image, type: "image/png",
    check: async (path) => {
      const png = decodePng(await readFile(path));
      if (!png || png.width !== 96 || png.height !== 64 || png.channels !== 4) throw new Error(`Se esperaba un PNG RGBA de 96x64 y salió ${png?.width}x${png?.height} con ${png?.channels} canales`);
      let min = 255, max = 0;
      for (let i = 3; i < png.data.length; i += 4) { min = Math.min(min, png.data[i]); max = Math.max(max, png.data[i]); }
      return `PNG RGBA ${png.width}x${png.height}, transparencia entre ${min} y ${max}`;
    },
  },
  {
    name: "Interpolar ×2 (RIFE 4.26)", tool: "video-interpolate", modelId: "rife-4.26", slot: "video", file: video, type: "video/mp4",
    check: async (path) => {
      const info = await probeVideo(path);
      if (!info || !inputVideo || info.frames < inputVideo.frames * 2 - 2) throw new Error(`Vídeo inesperado: ${JSON.stringify(info)} (entrada ${JSON.stringify(inputVideo)})`);
      return `MP4 ${info.width}x${info.height}, ${info.frames} fotogramas a ${info.fps} fps (entrada: ${inputVideo.frames} a ${inputVideo.fps} fps)`;
    },
  },
];

const results: { name: string; ok: boolean; detail: string; seconds: number; file: string | null }[] = [];
for (const item of cases) {
  const started = Date.now();
  try {
    const form = new FormData();
    form.set("tool", item.tool);
    form.set("modelId", item.modelId);
    form.set("profile", "auto");
    form.set("params", JSON.stringify({ quality: "standard", format: "original", seed: 1 }));
    form.set("confirmWarnings", "true"); // en CPU, el aviso «sin GPU NVIDIA» es real y se acepta a propósito
    form.append(`input.${item.slot}`, new StoredFile(await openAsBlob(item.file), basename(item.file), item.type, item.file));
    const created = await createFromForm(form);
    await runsIdle();
    const done = await getGeneration(created.id);
    if (done.stage !== "completed") throw new Error(`La generación terminó en «${done.stage}»: ${done.error}`);
    const output = done.outputs[0];
    const path = join(await generationDir(done.id), "outputs", output.name);
    const detail = await item.check(path);
    const target = join(outDir, `${item.modelId}-${output.name}`);
    await writeFile(target, await readFile(path));
    const leftovers = (await readdir(join(comfyDir, "input", "nexusjutsu")).catch(() => [] as string[])).filter((name) => name.startsWith(done.id));
    if (leftovers.length) throw new Error(`Quedaron archivos subidos en input/nexusjutsu: ${leftovers.join(", ")}`);
    results.push({ name: item.name, ok: true, detail, seconds: (Date.now() - started) / 1000, file: basename(target) });
  } catch (error) {
    results.push({ name: item.name, ok: false, detail: error instanceof Error ? error.message : String(error), seconds: (Date.now() - started) / 1000, file: null });
  }
}

await writeFile(join(outDir, "resultados.json"), JSON.stringify({ comfyui: process.env.COMFYUI_URL, downloads, results }, null, 2));
const lines = ["| Prueba | Resultado | Detalle | Segundos |", "|---|---|---|---|", ...results.map((r) => `| ${r.name} | ${r.ok ? "correcto" : "FALLA"} | ${r.detail.replace(/\|/g, "/")} | ${r.seconds.toFixed(1)} |`)];
await writeFile(join(outDir, "resumen.md"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
await rm(media, { recursive: true, force: true });
process.exit(results.every((r) => r.ok) ? 0 : 1);
