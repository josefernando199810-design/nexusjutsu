import { HttpError, IMAGE_SIGNATURE, StoredFile, VIDEO_SIGNATURE } from "./http.ts";
import { assertJobAllowed } from "./licensing.ts";
import { listModels, type JobKind, type PublicJob, submitAdvanced, submitColor, submitFace, submitFit, submitMask, submitMontage, submitObject, submitPeople, submitSimple } from "./comfy.ts";
import { TRACKS_FILE, type Label } from "./montage.ts";
import { DEFAULT_TONE, DETAIL, TONE_MODES, TONE_RANGES, type ColorSettings, type ToneMode, type ToneSettings, type ToneValue } from "./color.ts";
import { CHUNK_SECONDS, FACE_STYLES, type FaceSettings, type FaceStyle } from "./face.ts";
import { MAX_CHARACTERS } from "./advanced.ts";
import { checkAcceleration, MAX_LORAS, STEPS, STRENGTH, type Acceleration, type ModelFiles, type ModelSettings } from "./model.ts";
import { EDIT_MODES, OBJECT_MARGINS, parsePaint, parsePlacement, type EditMode, type ObjectMargin, type ObjectSettings } from "./object.ts";
import { CLIP_SECONDS, DEFAULT_TARGET, MARGINS, MAX_SEED, MIN_SECTION_SECONDS, MOTION_SIZES, RESOLUTIONS, CUSTOM_SIZE, type Margin, type MotionSize, type Preset, type Resolution, type Section, type SimpleSettings } from "./simple.ts";

export const FILE_CHECKS = {
  video: { signature: VIDEO_SIGNATURE, error: "El origen debe ser un vídeo MP4, MOV, MKV, WebM o AVI." },
  picture: { signature: IMAGE_SIGNATURE, error: "Las fotos deben ser imágenes PNG, JPEG o WebP." },
};

function parseVideo(form: FormData) {
  const video = form.get("video");
  if (!(video instanceof StoredFile) || video.size === 0) throw new Error("Añade un vídeo de origen.");
  if (!video.type.startsWith("video/") && !/\.(mp4|mov|mkv|webm|avi)$/i.test(video.name)) throw new Error("El origen debe ser un archivo de vídeo.");
  return video;
}

// Without start and length the whole video is used.
function parseSection(form: FormData): Section {
  const start = Number(form.get("start") ?? 0);
  const length = Number(form.get("length") ?? 0);
  if (!Number.isFinite(start) || !(start >= 0)) throw new Error("El inicio de la parte a usar debe ser 0 s o más.");
  if (!Number.isFinite(length) || !(length === 0 || length >= MIN_SECTION_SECONDS)) throw new Error(`La parte a usar debe durar al menos ${MIN_SECTION_SECONDS} s.`);
  return { start, length };
}

function parseMask(form: FormData) {
  const margin = String(form.get("margin") ?? "normal");
  if (!Object.hasOwn(MARGINS, margin)) throw new Error("Elige un margen de máscara admitido.");
  const target = String(form.get("target") ?? "").replace(/\s+/g, " ").trim().slice(0, 100) || DEFAULT_TARGET;
  return { hatFix: form.get("hat_fix") === "true", margin: margin as Margin, target };
}

function parsePicture(picture: FormDataEntryValue | null) {
  if (!(picture instanceof StoredFile) || picture.size === 0) throw new Error("Añade una foto del personaje.");
  if (!picture.type.startsWith("image/")) throw new Error("La foto del personaje debe ser una imagen.");
  return picture;
}

function parseResolution(form: FormData): Resolution {
  const entry = String(form.get("resolution"));
  const custom = entry.match(/^(\d+)x(\d+)$/);
  const [width, height] = custom ? [custom[1], custom[2]].map((side) => Math.round(Number(side) / CUSTOM_SIZE.step) * CUSTOM_SIZE.step) : [0, 0];
  if (custom ? !(Math.min(width, height) >= CUSTOM_SIZE.min && Math.max(width, height) <= CUSTOM_SIZE.max) : !RESOLUTIONS.includes(entry as Preset)) {
    throw new Error(`Elige una resolución o un tamaño personalizado de ${CUSTOM_SIZE.min} a ${CUSTOM_SIZE.max} px por lado.`);
  }
  return custom ? { width, height } : entry as Preset;
}

function parseRun(form: FormData) {
  const resolution = parseResolution(form);
  const motion = Number(form.get("motion"));
  if (!MOTION_SIZES.includes(motion as MotionSize)) throw new Error("Elige un tamaño de referencia de movimiento admitido.");
  const seed = Number(form.get("seed"));
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) throw new Error(`La semilla debe ser un número entero de 0 a ${MAX_SEED}.`);
  const clipSeconds = Number(form.get("clip_seconds"));
  if (!(clipSeconds >= CLIP_SECONDS.min && clipSeconds <= CLIP_SECONDS.max)) {
    throw new Error(`La duración del clip debe estar entre ${CLIP_SECONDS.min} y ${CLIP_SECONDS.max} s.`);
  }

  return { resolution, motion: motion as MotionSize, seed, clipSeconds };
}

function parseObject(form: FormData) {
  const mode = String(form.get("edit_mode"));
  if (!EDIT_MODES.includes(mode as EditMode)) throw new Error("Elige cambiar, quitar, fondo o añadir.");
  const margin = String(form.get("margin") ?? "normal");
  if (!Object.hasOwn(OBJECT_MARGINS, margin)) throw new Error("Elige un margen de máscara admitido.");
  const target = String(form.get("target") ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
  if (!target) throw new Error(mode === "add" ? "Indica dónde va el objeto, por ejemplo sobre la mesa." : mode === "background" ? "Indica qué se conserva, por ejemplo la persona." : "Indica qué cambiar, por ejemplo el pelo.");
  const changeTo = String(form.get("change_to") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const entry = form.get("picture");
  const picture = entry instanceof StoredFile && entry.size > 0 && mode !== "remove" ? parsePicture(entry) : null;
  if (mode !== "remove" && !changeTo && !picture) throw new Error(mode === "add" ? "Describe el objeto que añadir o añade una imagen." : "Indica en qué se convierte o añade una imagen.");
  const settings: ObjectSettings = {
    mode: mode as EditMode, target, changeTo, biggestOnly: form.get("biggest_only") === "true", keepOutline: form.get("keep_outline") === "true",
    margin: margin as ObjectMargin, ...parseRun(form),
    ...(mode === "change" ? { paint: parsePaint(form.get("paint")) } : {}),
    ...(mode === "add" ? { placement: parsePlacement(form.get("placement")), action: String(form.get("action") ?? "").replace(/\s+/g, " ").trim().slice(0, 300) } : {}),
  };
  return { picture, settings };
}

function parseDescriber(form: FormData, available: ModelFiles) {
  if (!form.has("describer")) return undefined;
  const name = String(form.get("describer")).trim();
  if (!available.textEncoders.includes(name)) throw new Error("Elige un descriptor visual que ComfyUI tenga en models/text_encoders.");
  return name;
}

function parseModel(form: FormData, available: ModelFiles): ModelSettings {
  const steps = Number(form.get("steps"));
  if (!Number.isInteger(steps) || steps < STEPS.min || steps > STEPS.max) throw new Error(`Los pasos deben ser un número entero de ${STEPS.min} a ${STEPS.max}.`);
  const model = String(form.get("model") ?? "").trim();
  if (!model || !available.models.includes(model)) throw new Error("Elige un modelo base que ComfyUI tenga.");
  const names = form.getAll("lora").map((name) => String(name).trim());
  const strengths = form.getAll("lora_strength").map(Number);
  const speed = form.getAll("lora_speed");
  if (names.length > MAX_LORAS || strengths.length !== names.length) throw new Error(`Usa como máximo ${MAX_LORAS} LoRA, cada una con su intensidad.`);
  const loras = names.map((name, i) => {
    if (!name || !available.loras.includes(name)) throw new Error("Elige LoRA que ComfyUI tenga.");
    if (!(strengths[i] >= STRENGTH.min && strengths[i] <= STRENGTH.max)) throw new Error(`La intensidad de la LoRA debe estar entre ${STRENGTH.min} y ${STRENGTH.max}.`);
    return { name, strength: strengths[i], speed: speed[i] === "true" };
  });
  const selected: ModelSettings = { steps, model, loras, describer: parseDescriber(form, available), acceleration: String(form.get("acceleration") ?? "none") as Acceleration };
  for (const [field, key, names, label] of [
    ["text_encoder", "textEncoder", available.textEncoders, "codificador de texto de H3"],
    ["video_vae", "videoVae", available.vaes, "VAE de vídeo"],
    ["audio_vae", "audioVae", available.vaes, "VAE de audio"],
  ] as const) {
    if (!form.has(field)) continue;
    const name = String(form.get(field)).trim();
    if (!names.includes(name)) throw new Error(`Elige un ${label} que ComfyUI tenga.`);
    selected[key] = name;
  }
  checkAcceleration(selected);
  return selected;
}

function parseFace(form: FormData) {
  const picture = parsePicture(form.get("picture"));
  const style = String(form.get("style"));
  if (!FACE_STYLES.includes(style as FaceStyle)) throw new Error("Elige copiar la foto o seguir la boca.");
  const seed = Number(form.get("seed"));
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) throw new Error(`La semilla debe ser un número entero de 0 a ${MAX_SEED}.`);
  const chunkSeconds = Number(form.get("clip_seconds"));
  if (!(chunkSeconds >= CHUNK_SECONDS.min && chunkSeconds <= CHUNK_SECONDS.max)) throw new Error(`La duración de cada fragmento debe estar entre ${CHUNK_SECONDS.min} y ${CHUNK_SECONDS.max} s.`);
  const settings: FaceSettings = { style: style as FaceStyle, seed, chunkSeconds };
  return { picture, settings };
}

// A step without its fields is turned off.
function parseColor(form: FormData): ColorSettings {
  const detailEntry = form.get("detail");
  const detail = detailEntry === null ? null : Number(detailEntry);
  if (detail !== null && !(detail >= DETAIL.min && detail <= DETAIL.max)) throw new Error(`El contraste de detalle debe estar entre ${DETAIL.min} y ${DETAIL.max}.`);
  const mode = form.get("tone_mode");
  let tone: ToneSettings | null = null;
  if (mode !== null) {
    if (!TONE_MODES.includes(mode as ToneMode)) throw new Error("Elige un modo de mapeo tonal admitido.");
    tone = { ...DEFAULT_TONE, mode: mode as ToneMode };
    for (const key of Object.keys(TONE_RANGES) as ToneValue[]) {
      const range = TONE_RANGES[key];
      const value = Number(form.get(`tone_${key}`));
      if (!(value >= range.min && value <= range.max)) throw new Error(`${range.label} debe estar entre ${range.min} y ${range.max}.`);
      tone[key] = value;
    }
  }
  if (detail === null && tone === null) throw new Error("Activa el contraste de detalle, el mapeo tonal o ambos.");
  return { detail, tone };
}

function parseSimple(form: FormData) {
  const picture = parsePicture(form.get("picture"));
  const settings: SimpleSettings = { role: String(form.get("role") ?? "").slice(0, 200), noLipSync: form.get("no_lip_sync") === "true", ...parseRun(form), ...parseMask(form) };
  return { picture, settings };
}

function parseAdvanced(form: FormData) {
  const pictures = form.getAll("picture").map(parsePicture);
  if (pictures.length < 1 || pictures.length > MAX_CHARACTERS) throw new Error(`Añade de 1 a ${MAX_CHARACTERS} fotos de personaje.`);
  const maxQuality = form.get("max_quality") === "true";
  if (maxQuality && pictures.length !== 2) throw new Error("Una pasada por persona necesita exactamente dos personajes.");
  const roles = form.getAll("role").map((role) => String(role).slice(0, 200));
  return { pictures, maxQuality, settings: { roles, noLipSync: form.get("no_lip_sync") === "true", ...parseRun(form), ...parseMask(form) } };
}

// Find people matches the tracks to the roles' looks, so every photo needs one.
function parsePeople(form: FormData) {
  const roles = form.getAll("role").map((role) => String(role).replace(/\s+/g, " ").trim().slice(0, 200));
  if (roles.length < 1 || roles.length > MAX_CHARACTERS) throw new Error(`Añade de 1 a ${MAX_CHARACTERS} fotos de personaje.`);
  if (roles.some((role) => !role)) throw new Error("Indica a quién sustituye cada foto y cómo se ve, p. ej. «la bailarina - polo blanco, vaqueros».");
  return { roles, resolution: parseResolution(form) };
}

// The appearances picked in the person list: a SAM track within its frames, and the photo it becomes.
function parseLabels(entry: FormDataEntryValue | null, photos: number): Label[] {
  let labels: Label[] = [];
  try {
    labels = JSON.parse(String(entry));
  } catch {}
  const whole = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
  const valid = Array.isArray(labels) && labels.length > 0
    && labels.every((l) => whole(l?.track) && whole(l.start) && whole(l.end) && l.end > l.start && whole(l.role) && l.role >= 1 && l.role <= photos);
  if (!valid) throw new Error("Elige una foto para al menos una persona.");
  return labels.map(({ track, start, end, role }) => ({ track, start, end, role }));
}

// Without tracks the montage finds the people itself and starts from the default picks; with them, the person list's picks are used.
function parseMontage(form: FormData) {
  const { pictures, settings } = parseAdvanced(form);
  if (pictures.length !== parsePeople(form).roles.length) throw new Error("Da un papel a cada foto.");
  const tracks = form.get("tracks");
  if (tracks === null) return { pictures, settings, review: null };
  if (!TRACKS_FILE.test(String(tracks))) throw new Error("Vuelve a buscar personas.");
  return { pictures, settings, review: { tracks: String(tracks), labels: parseLabels(form.get("labels"), pictures.length) } };
}

function invalid(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  return new HttpError(400, error instanceof Error ? error.message : "Petición no válida.");
}

// Valida el formulario y envía el trabajo a ComfyUI. Lo usan POST /api/jobs y el reintento de la biblioteca.
// Lanza HttpError: 400 si el formulario no es válido, 403 si la licencia no permite el trabajo en la región, 502 si ComfyUI lo rechaza.
export async function submitForm(form: FormData): Promise<{ job: PublicJob; kind: JobKind }> {
  let submit: () => ReturnType<typeof submitSimple>;
  let kind: JobKind;
  try {
    const mode = form.get("mode");
    // La licencia manda antes que cualquier otra validación: un trabajo con H3 no debe ni prepararse en una región excluida.
    if (typeof mode === "string") await assertJobAllowed(mode === "advanced" && form.get("max_quality") === "true" ? "advanced_maxq" : mode);
    const video = parseVideo(form);
    const section = parseSection(form);
    if (mode === "mask") {
      const { hatFix, margin, target } = parseMask(form);
      kind = "mask";
      submit = () => submitMask(video, section, hatFix, margin, target);
    } else if (mode === "fit") {
      const placement = parsePlacement(form.get("placement"));
      const resolution = parseResolution(form);
      const action = String(form.get("action") ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      kind = "fit";
      submit = () => submitFit(video, section, placement, resolution, action);
    } else if (mode === "people") {
      const { roles, resolution } = parsePeople(form);
      const describer = form.has("describer") ? parseDescriber(form, await listModels()) : undefined;
      kind = "people";
      submit = () => submitPeople(video, section, roles, resolution, describer);
    } else if (mode === "montage") {
      const { pictures, settings, review } = parseMontage(form);
      const model = parseModel(form, await listModels());
      kind = "montage";
      submit = () => submitMontage(video, section, pictures, settings, review, model);
    } else if (mode === "simple") {
      const { picture, settings } = parseSimple(form);
      const model = parseModel(form, await listModels());
      kind = "simple";
      submit = () => submitSimple(video, section, picture, settings, model);
    } else if (mode === "advanced") {
      const { pictures, maxQuality, settings } = parseAdvanced(form);
      const model = parseModel(form, await listModels());
      kind = maxQuality ? "advanced_maxq" : "advanced";
      submit = () => submitAdvanced(video, section, pictures, settings, maxQuality, model);
    } else if (mode === "object") {
      const { picture, settings } = parseObject(form);
      const model = parseModel(form, await listModels());
      kind = "object";
      submit = () => submitObject(video, section, picture, settings, model);
    } else if (mode === "face") {
      const { picture, settings } = parseFace(form);
      const model = parseModel(form, await listModels());
      kind = "face";
      submit = () => submitFace(video, section, picture, settings, model);
    } else if (mode === "color") {
      const settings = parseColor(form);
      kind = "color";
      submit = () => submitColor(video, section, settings);
    } else {
      throw new Error("Modo desconocido.");
    }
  } catch (error) {
    throw invalid(error);
  }

  try {
    return { job: await submit(), kind };
  } catch (error) {
    throw new HttpError(502, error instanceof Error ? error.message : "No se pudo enviar el trabajo.");
  }
}
