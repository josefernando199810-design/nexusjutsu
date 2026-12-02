import { randomUUID } from "node:crypto";
import { openAsBlob } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { HttpError, IMAGE_SIGNATURE, readFormData, StoredFile, validateJobId, VIDEO_SIGNATURE } from "../../../lib/http.ts";
import { requireAccess } from "../../../lib/auth/access.ts";
import { canvasSize, isLink, MAX_SEED, type ApiGraph } from "../../../lib/simple.ts";
import { listModels } from "../../../lib/comfy.ts";
import { assertH3Allowed } from "../../../lib/licensing.ts";
import { applyDescriber, DEFAULT_DESCRIBER } from "../../../lib/model.ts";
import { applyDescription, applyFrameRelight, applyPictureVideoSettings, applyRelight, DEFAULT_PICTURE_VIDEO, parsePictureVideoSettings, pictureFrames, pictureLoras, solarLoraFiles, type PictureVideoSettings } from "../../../lib/picture.ts";

export const runtime = "nodejs";
const PREPARED = "OpenJutsu · prepared picture";
const RENDERED = "OpenJutsu · picture motion";
const DESCRIBED = "OpenJutsu · picture video description";
const FILE_CHECKS = {
  video: { signature: VIDEO_SIGNATURE, error: "Elige un vídeo MP4, MOV, MKV, WebM o AVI." },
  picture: { signature: IMAGE_SIGNATURE, error: "Elige una imagen de personaje PNG, JPEG o WebP." },
};
type OutputFile = { filename: string; subfolder?: string; type?: string };
type History = { prompt?: [number, string, ApiGraph]; status?: { status_str?: string; completed?: boolean }; outputs?: Record<string, { images?: OutputFile[]; gifs?: OutputFile[]; text?: string[] }> };

async function comfy(path: string, init?: RequestInit) {
  const base = (process.env.COMFYUI_URL?.trim() || "http://127.0.0.1:8188").replace(/\/+$/, "");
  const response = await fetch(`${base}${path}`, { ...init, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const details = Object.values(data?.node_errors ?? {}).flatMap((node) => (node as { errors?: { message: string; details?: string }[] }).errors ?? [])
      .map((error) => `${error.message}${error.details ? `: ${error.details}` : ""}`).join("; ");
    throw new HttpError(502, details || data?.error?.message || `ComfyUI respondió con HTTP ${response.status}. Revisa su consola.`);
  }
  return response;
}

async function template(stage: "prepare" | "motion" | "solar" | "describe"): Promise<ApiGraph> {
  return JSON.parse(await readFile(join(process.cwd(), "workflows", "picture", `from_picture_${stage}_flux3.api.json`), "utf8"));
}

function view(file: OutputFile) {
  return `/view?${new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? "", type: file.type ?? "output" })}`;
}

async function uploadFile(blob: Blob, extension: string) {
  const form = new FormData();
  form.set("image", blob, `openjutsu_picture_${randomUUID()}${extension}`);
  form.set("type", "input");
  const asset = await (await comfy("/upload/image", { method: "POST", body: form })).json();
  return asset.subfolder ? `${asset.subfolder}/${asset.name}` : asset.name;
}

async function history(id: string) {
  validateJobId(id);
  const data = await (await comfy(`/history/${encodeURIComponent(id)}`)).json();
  const item: History | undefined = data[id];
  if (item) {
    const graph = item.prompt?.[2];
    const prepared = graph?.["21"]?.class_type === "SaveImage" && graph["21"]._meta?.title === PREPARED;
    const rendered = graph?.["63"]?.class_type === "VHS_VideoCombine" && graph["63"]._meta?.title === RENDERED;
    const described = graph?.["79"]?.class_type === "PreviewAny" && graph["79"]._meta?.title === DESCRIBED;
    if (!prepared && !rendered && !described) throw new HttpError(404, "Este no es un trabajo de imagen de Nexusjutsu.");
    if (item.status?.status_str === "error") throw new HttpError(422, "La generación falló. Revisa la consola de ComfyUI por modelos que falten o errores de memoria.");
  }
  return item;
}

function failure(error: unknown) {
  return Response.json({ error: error instanceof HttpError ? error.message : "No se pudo conectar con ComfyUI. Arráncalo en local e inténtalo de nuevo." }, { status: error instanceof HttpError ? error.status : 502 });
}

let uploading = false;

export async function POST(request: Request) {
  // Modo clásico: solo administración.
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  if (uploading) return Response.json({ error: "Hay otra petición de imagen en curso. Inténtalo de nuevo en unos instantes." }, { status: 429 });
  uploading = true;
  let upload: Awaited<ReturnType<typeof readFormData>> | undefined;
  try {
    let graph: ApiGraph;
    if (request.headers.get("Content-Type")?.startsWith("application/json")) {
      const body = await request.json();
      if (typeof body.prepared !== "string") throw new HttpError(400, "Prepara primero una imagen.");
      // Preparar la imagen y describirla no usan H3; el movimiento (H3 o SolarRenderer sobre H3) sí.
      if (body.describe !== true) await assertH3Allowed();
      const item = await history(body.prepared);
      const file = item?.outputs?.["21"]?.images?.[0];
      const source = item?.prompt?.[2];
      if (!file || !source || source["21"]?._meta?.title !== PREPARED || source["1"]?.class_type !== "VHS_LoadVideo") throw new HttpError(409, "La imagen preparada aún no está lista. Genérala primero.");
      if (body.describe === true) {
        const seconds = Number(body.seconds);
        if (!(seconds >= 5 / 24 && seconds <= 15)) throw new HttpError(400, "La duración del vídeo debe estar entre 5 fotogramas y 15 segundos.");
        const describer = String(body.describer ?? DEFAULT_DESCRIBER).trim();
        if (!(await listModels()).textEncoders.includes(describer)) throw new HttpError(400, "Elige un descriptor visual que ComfyUI tenga en models/text_encoders.");
        graph = await template("describe");
        applyDescriber(graph, describer);
        Object.assign(graph["1"].inputs, { video: source["1"].inputs.video, skip_first_frames: source["1"].inputs.skip_first_frames, frame_load_cap: pictureFrames(seconds) });
        // Relighting the video's own person keeps that person, so pass 1 is already the description.
        if (source["4"]) graph["74"].inputs.image = await uploadFile(await (await comfy(view(file))).blob(), ".png");
        else {
          for (const id of ["74", "75", "76", "77", "78", "80", "81", "82"]) delete graph[id];
          graph["79"].inputs.source = ["73", 0];
        }
        graph["79"]._meta = { title: DESCRIBED };
        const result = await (await comfy("/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: graph }) })).json();
        return Response.json({ id: result.prompt_id }, { status: 202 });
      }
      let settings: PictureVideoSettings;
      try { settings = parsePictureVideoSettings(body.settings ?? { ...DEFAULT_PICTURE_VIDEO, seed: source["19"].inputs.seed }); }
      catch (error) { throw new HttpError(400, (error as Error).message); }
      const available = await listModels();
      if (!available.models.includes(settings.model)) throw new HttpError(400, "Elige un modelo de vídeo que ComfyUI tenga.");
      if (settings.renderer === "solar") {
        const installed = solarLoraFiles(settings.solarRank, available.loras);
        const defaults = solarLoraFiles(settings.solarRank);
        for (const key of ["solarFourStep", "solarControl"] as const) if (settings[key] === defaults[key]) settings[key] = installed[key];
        const nodes = await (await comfy("/object_info/SolarRendererLoraLoader")).json();
        if (!nodes.SolarRendererLoraLoader) throw new HttpError(400, "Instala los nodos personalizados de SolarRenderer y reinicia ComfyUI: https://github.com/Enderfga/SolarRenderer");
      }
      if (pictureLoras(settings).some((name) => !available.loras.includes(name))) throw new HttpError(400, "Elige archivos LoRA instalados en ComfyUI/models/loras (se admiten subcarpetas).");
      const [clipInfo, vaeInfo] = await Promise.all([comfy("/object_info/CLIPLoader").then((response) => response.json()), comfy("/object_info/VAELoader").then((response) => response.json())]);
      for (const [name, choices, label] of [
        [settings.textEncoder, clipInfo.CLIPLoader.input.required.clip_name[0], "codificador de texto de H3"],
        [settings.videoVae, vaeInfo.VAELoader.input.required.vae_name[0], "VAE de vídeo"],
        ...(settings.renderer === "h3" ? [[settings.audioVae, vaeInfo.VAELoader.input.required.vae_name[0], "VAE de audio"] as const] : []),
      ] as const) if (!choices.includes(name)) throw new HttpError(400, `Elige un ${label} que ComfyUI tenga.`);
      const picture = await (await comfy(view(file))).blob();
      graph = await template(settings.renderer === "solar" ? "solar" : "motion");
      graph["20"] = { class_type: "LoadImage", inputs: { image: await uploadFile(picture, ".png") } };
      graph["1"].inputs.video = source["1"].inputs.video;
      graph["1"].inputs.skip_first_frames = source["1"].inputs.skip_first_frames;
      applyPictureVideoSettings(graph, settings, Number(source["3"].inputs.width), Number(source["3"].inputs.height));
      if (typeof body.description === "string") applyDescription(graph, body.description);
      graph["63"]._meta = { title: RENDERED };
      const keep = new Set<string>();
      function visit(id: string) {
        if (keep.has(id)) return;
        keep.add(id);
        for (const value of Object.values(graph[id].inputs)) if (isLink(value)) visit(value[0]);
      }
      visit("63");
      graph = Object.fromEntries(Object.entries(graph).filter(([id]) => keep.has(id)));
    } else {
      upload = await readFormData(request, FILE_CHECKS);
      const form = upload.form, video = form.get("video"), picture = form.get("picture"), light = form.get("light");
      const lit = typeof light === "string" ? light.trim() : "", ownPerson = form.get("relight") === "frame";
      if (!(video instanceof StoredFile) || !video.size) throw new HttpError(400, "Elige un vídeo.");
      if (ownPerson && !lit) throw new HttpError(400, "Elige una luz para la persona del propio vídeo.");
      const denoise = Number(form.get("denoise") ?? 1);
      if (!(denoise > 0 && denoise <= 1)) throw new HttpError(400, "Usa un denoise mayor que 0 y hasta 1.");
      const character = !ownPerson && picture instanceof StoredFile && picture.size ? picture : null;
      if (!ownPerson && !character) throw new HttpError(400, "Elige una imagen del personaje.");
      const start = Number(form.get("start") ?? 0), seed = Number(form.get("seed") ?? 0);
      const width = Number(form.get("width")), height = Number(form.get("height"));
      if (!Number.isFinite(start) || start < 0 || !Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) throw new HttpError(400, "Usa un inicio de 0 o más y una semilla entera válida.");
      if (![width, height].every((side) => Number.isFinite(side) && side > 0)) throw new HttpError(400, "Espera a que se carguen las dimensiones del vídeo.");
      const extension = video.name.match(/\.(mp4|mov|mkv|webm|avi)$/i)?.[0];
      const pictureExtension = character?.name.match(/\.(png|jpe?g|webp)$/i)?.[0];
      if (!extension || character && !pictureExtension) throw new HttpError(400, "Elige un vídeo admitido y una imagen PNG, JPEG o WebP.");
      graph = await template("prepare");
      const prompt = form.get("prompt");
      if (typeof prompt === "string" && prompt.trim()) graph["6"].inputs.value = prompt;
      const [editWidth, editHeight] = canvasSize(width, height, "768p");
      for (const id of ["3", "5"]) Object.assign(graph[id].inputs, { width: editWidth, height: editHeight });
      graph["1"].inputs.video = await uploadFile(await openAsBlob(video.path), extension.toLowerCase());
      graph["1"].inputs.skip_first_frames = Math.round(start * 24);
      if (character) graph["4"].inputs.image = await uploadFile(await openAsBlob(character.path), pictureExtension!.toLowerCase());
      graph["19"].inputs.seed = seed;
      graph["21"]._meta = { title: PREPARED };
      if (ownPerson) applyFrameRelight(graph, lit, denoise);
      else if (lit) applyRelight(graph, lit);
    }
    const result = await (await comfy("/prompt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: graph }) })).json();
    return Response.json({ id: result.prompt_id }, { status: 202 });
  } catch (error) {
    return failure(error);
  } finally {
    await upload?.dispose();
    uploading = false;
  }
}

export async function GET(request: Request) {
  // Modo clásico: solo administración.
  const access = await requireAccess(request, { admin: true });
  if (access.response) return access.response;
  try {
    const url = new URL(request.url), id = url.searchParams.get("id") ?? "";
    const item = await history(id);
    if (!item) {
      const queue = await (await comfy("/queue")).json();
      const waiting = [...queue.queue_running, ...queue.queue_pending].some((entry: unknown[]) => entry[1] === id);
      if (!waiting) throw new HttpError(404, "Este trabajo se eliminó o ComfyUI se reinició. Genera la imagen de nuevo.");
      return Response.json({ status: "processing" });
    }
    if (item.prompt?.[2]?.["79"]?._meta?.title === DESCRIBED) {
      const text = item.outputs?.["79"]?.text?.[0];
      if (typeof text !== "string") throw new HttpError(422, "ComfyUI no devolvió ninguna descripción. Revisa su consola.");
      return Response.json({ status: "ready", text });
    }
    const isVideo = item.prompt?.[2]?.["63"]?._meta?.title === RENDERED;
    const media = url.searchParams.get("media");
    const output = item.outputs?.[isVideo ? "63" : media === "frame" ? "22" : "21"];
    const file = isVideo ? output?.gifs?.[0] : output?.images?.[0];
    if (!file) throw new HttpError(422, "ComfyUI no devolvió ningún resultado. Revisa su consola.");
    const base = `/api/picture?id=${encodeURIComponent(id)}`;
    if (!media) return Response.json({ status: "ready", url: `${base}&media=result`, ...(!isVideo ? { frame: `${base}&media=frame`, width: item.prompt![2]["3"].inputs.width, height: item.prompt![2]["3"].inputs.height } : {}) });
    const response = await comfy(view(file), { headers: request.headers.has("Range") ? { Range: request.headers.get("Range")! } : {} });
    return new Response(response.body, { status: response.status, headers: {
      "Content-Type": isVideo ? "video/mp4" : "image/png", "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
      ...Object.fromEntries(["Content-Length", "Content-Range", "Accept-Ranges"].flatMap((key) => response.headers.has(key) ? [[key, response.headers.get(key)!]] : [])),
    } });
  } catch (error) { return failure(error); }
}
