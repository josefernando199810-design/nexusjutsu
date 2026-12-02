"use client";

import { useEffect, useRef, useState } from "react";
import { canvasSize, CUSTOM_SIZE, MAX_SEED, MIN_SECTION_SECONDS, MOTION_SIZES, PLACES, placeStart, RESOLUTIONS, timecode } from "../lib/simple.ts";
import { MAX_LORAS, STEPS, STRENGTH } from "../lib/model.ts";
import { DEFAULT_PICTURE_VIDEO, FRAME_RELIGHT_PROMPT, LIGHT_LOOKS, parsePictureVideoSettings, pictureFrames, RELIGHT_PROMPT, solarLoraFiles, type PictureVideoSettings } from "../lib/picture.ts";

const PROMPT = "change <image 1> character pose follow the  <image 2> pose. keep the final image as same body cut as <image 2> . do not change the background of <image 1> and do not add anything extra in <image 1>.";
const STORAGE = "openjutsu.picture-preview";
const VIDEO_STORAGE = "openjutsu.picture-video-settings";
const DESCRIPTION_STORAGE = "openjutsu.picture-description";
const MAX_SECONDS = 15;
type Job = { id: string; stage: "prepare" | "describe" | "render" };
// Solo cambia lo que se ve: los nombres internos (LIGHT_LOOKS, PLACES) se siguen usando para la lógica.
const LOOK_NAMES: Record<string, string> = {
  "Cold beam": "Haz frío", "Golden halo": "Halo dorado", "Red and blue gels": "Geles rojo y azul",
  "Magenta club · mostly the background": "Discoteca magenta · sobre todo el fondo", "Teal lasers · mostly the background": "Láseres turquesa · sobre todo el fondo",
  "Toxic green": "Verde tóxico", "Lime and purple": "Lima y morado", "Cyan orb": "Esfera cian", "Red room": "Habitación roja",
  "Venetian blinds": "Persianas venecianas", "Phone glow": "Luz del móvil", "Firelight": "Luz de hoguera", "Sunset window": "Ventana al atardecer",
  "Evening lamp": "Lámpara de noche", "Rim backlight": "Contraluz de borde", "Blue night": "Noche azul", "Camera flash": "Flash de cámara",
};
const PLACE_NAMES: Record<string, string> = { Whole: "Entero", Start: "Inicio", Middle: "Medio", End: "Final" };
const lookName = (name: string) => LOOK_NAMES[name] ?? name;

export function FromPicture({ initialVideo, initialPicture, start: initialStart = 0, describer, h3Blocked = false }: { initialVideo?: File; initialPicture?: File; start?: number; describer: string; h3Blocked?: boolean }) {
  const [video, setVideo] = useState<File | null>(initialVideo ?? null);
  const [picture, setPicture] = useState<File | null>(initialPicture ?? null);
  const [videoUrl, setVideoUrl] = useState("");
  const [pictureUrl, setPictureUrl] = useState("");
  const [size, setSize] = useState<[number, number] | null>(null);
  const [start, setStart] = useState(initialStart);
  const [duration, setDuration] = useState(0);
  const player = useRef<HTMLVideoElement>(null);
  const [seed, setSeed] = useState(0);
  const [prompt, setPrompt] = useState(PROMPT);
  const [look, setLook] = useState(-1);
  const [ownLight, setOwnLight] = useState("Light the new photo with ");
  const [relightPrompt, setRelightPrompt] = useState(RELIGHT_PROMPT);
  const [ownPerson, setOwnPerson] = useState(false);
  const [framePrompt, setFramePrompt] = useState(FRAME_RELIGHT_PROMPT);
  const [keepCrop, setKeepCrop] = useState(false);
  const [denoise, setDenoise] = useState(0.9);
  const [job, setJob] = useState<Job | null>(null);
  const [prepared, setPrepared] = useState("");
  const [preview, setPreview] = useState<{ url: string; frame: string } | null>(null);
  const [approved, setApproved] = useState(false);
  const [description, setDescription] = useState("");
  const [settings, setSettings] = useState<PictureVideoSettings>(() => structuredClone(DEFAULT_PICTURE_VIDEO));
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [files, setFiles] = useState<{ models: string[]; loras: string[]; textEncoders: string[]; vaes: string[] }>({ models: [], loras: [], textEncoders: [], vaes: [] });
  const [modelError, setModelError] = useState("");
  const [result, setResult] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const busy = submitting || !!job;
  const relight = look >= 0;
  const light = look === LIGHT_LOOKS.length ? ownLight : LIGHT_LOOKS[look]?.light ?? "";
  const ready = !!video && (ownPerson || !!picture) && !!size && (relight ? !!light.trim() : !ownPerson);

  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
      if (typeof saved?.prepared === "string") setPrepared(saved.prepared);
      setApproved(saved?.approved === true || saved?.job?.stage === "render");
      setDescription(localStorage.getItem(DESCRIPTION_STORAGE) ?? "");
      if (typeof saved?.job?.id === "string" && ["prepare", "describe", "render"].includes(saved.job.stage)) {
        setJob(saved.job);
        if (saved.job.stage !== "prepare" && saved.prepared) {
          const base = `/api/picture?id=${encodeURIComponent(saved.prepared)}`;
          setPreview({ url: `${base}&media=result`, frame: `${base}&media=frame` });
        }
      }
      else if (typeof saved?.prepared === "string" && saved.prepared) setJob({ id: saved.prepared, stage: "prepare" });
    } catch {}
    try { setSettings(parsePictureVideoSettings(JSON.parse(localStorage.getItem(VIDEO_STORAGE) ?? "{}"))); } catch {}
    setSettingsLoaded(true);
    fetch("/api/models").then(async (response) => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setFiles({ models: data.models ?? [], loras: data.loras ?? [], textEncoders: data.textEncoders ?? [], vaes: data.vaes ?? [] });
      setSettings((current) => {
        const defaults = solarLoraFiles(current.solarRank), installed = solarLoraFiles(current.solarRank, data.loras ?? []);
        return { ...current, solarFourStep: current.solarFourStep === defaults.solarFourStep ? installed.solarFourStep : current.solarFourStep,
          solarControl: current.solarControl === defaults.solarControl ? installed.solarControl : current.solarControl };
      });
    }).catch((error) => setModelError(error.message));
  }, []);
  useEffect(() => {
    if (settingsLoaded) try { localStorage.setItem(VIDEO_STORAGE, JSON.stringify(settings)); } catch {}
  }, [settings, settingsLoaded]);
  useEffect(() => {
    if (!video) return;
    const url = URL.createObjectURL(video); setVideoUrl(url); setSize(null);
    return () => URL.revokeObjectURL(url);
  }, [video]);
  useEffect(() => {
    if (!picture) return;
    const url = URL.createObjectURL(picture); setPictureUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [picture]);

  function remember(next: Job | null, image: string, accepted: boolean) {
    try { localStorage.setItem(STORAGE, JSON.stringify({ job: next, prepared: image, approved: accepted })); } catch {}
  }
  function keepDescription(text: string) {
    setDescription(text);
    try { localStorage.setItem(DESCRIPTION_STORAGE, text); } catch {}
  }
  useEffect(() => {
    if (!job) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(`/api/picture?id=${encodeURIComponent(job!.id)}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) {
          setError(data.error ?? "No se pudo leer el trabajo.");
          if ([400, 404, 422].includes(response.status)) { setJob(null); remember(null, prepared, job!.stage !== "prepare"); }
          else timer = setTimeout(poll, 5000);
          return;
        }
        setError("");
        if (data.status !== "ready") { timer = setTimeout(poll, 2000); return; }
        if (job!.stage === "prepare") {
          setPrepared(job!.id); setPreview({ url: data.url, frame: data.frame }); setSize([data.width, data.height]); remember(null, job!.id, approved);
        } else if (job!.stage === "describe") { keepDescription(data.text); remember(null, prepared, true); }
        else { setResult(data.url); remember(job, prepared, true); }
        setJob(null);
      } catch {
        if (!controller.signal.aborted) { setError("Conexión interrumpida. Reintentando…"); timer = setTimeout(poll, 5000); }
      }
    }
    void poll();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [job, prepared]);

  // The part is start + the video length; only a new start changes the pose frame.
  function choosePart(nextStart: number, length: number, total = duration) {
    const begin = Math.min(Math.max(0, nextStart), total - length);
    if (begin !== start) { invalidate(); setStart(begin); }
    setSettings((current) => ({ ...current, seconds: length }));
    if (player.current) player.current.currentTime = begin;
  }
  function invalidate() {
    setPrepared(""); setPreview(null); setApproved(false); setResult(""); setError(""); remember(null, "", false); keepDescription("");
  }
  async function prepare(nextSeed: number) {
    if (!ready || !video || !size) return;
    setSubmitting(true); invalidate(); setSeed(nextSeed);
    try {
      const form = new FormData();
      form.set("video", video); form.set("start", String(start)); form.set("seed", String(nextSeed));
      form.set("width", String(size[0])); form.set("height", String(size[1])); form.set("prompt", ownPerson ? framePrompt : relight ? relightPrompt : prompt);
      if (ownPerson) { form.set("relight", "frame"); form.set("denoise", String(keepCrop ? denoise : 1)); } else if (picture) form.set("picture", picture);
      if (relight) form.set("light", light);
      const response = await fetch("/api/picture", { method: "POST", body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const next: Job = { id: data.id, stage: "prepare" }; remember(next, "", false); setJob(next);
    } catch (error) { setError((error as Error).message); }
    finally { setSubmitting(false); }
  }
  // The describer watches the part, then rewrites what happens for the prepared picture; H3 gets the result as text.
  async function describe() {
    setSubmitting(true); setError("");
    try {
      const response = await fetch("/api/picture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prepared, describe: true, seconds: settings.seconds, describer }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const next: Job = { id: data.id, stage: "describe" }; remember(next, prepared, true); setJob(next);
    } catch (error) { setError((error as Error).message); }
    finally { setSubmitting(false); }
  }
  async function render() {
    if (!prepared || !preview || !approved) return;
    setSubmitting(true); setError(""); setResult("");
    try {
      const response = await fetch("/api/picture", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prepared, settings, description }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const next: Job = { id: data.id, stage: "render" }; remember(next, prepared, true); setJob(next);
    } catch (error) { setError((error as Error).message); }
    finally { setSubmitting(false); }
  }

  function picker(label: string, value: string, options: string[], onChange: (value: string) => void) {
    return <label><span>{label}</span>{options.length
      ? <select className="file-name" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)}>{[...new Set([value, ...options])].map((name) => <option key={name} value={name}>{name || "Elige un archivo"}</option>)}</select>
      : <input className="file-name" aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} />}</label>;
  }
  const canvas = typeof settings.resolution === "string" ? canvasSize(size?.[0] ?? 768, size?.[1] ?? 1376, settings.resolution) : [settings.resolution.width, settings.resolution.height];
  const frames = pictureFrames(settings.seconds);
  const whole = duration <= MAX_SECONDS && start === 0 && settings.seconds >= duration;
  const place = whole ? "Whole" : PLACES.slice(1).find((p) => Math.abs(placeStart(p, duration, settings.seconds) - start) < 0.05);

  return <div className="picture-pipeline">
    <p className="hint">Prepara el personaje con la pose inicial del vídeo usando FLUX. Revisa primero la imagen y después genera el movimiento conservando el fondo de la imagen.</p>
    {!approved && <div className="inputs">
      <section className="panel">
        <h2><span>1</span> Personaje y vídeo de origen</h2>
        <label>Vídeo de origen<input type="file" accept="video/*,.mkv" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) { invalidate(); setVideo(file); setStart(0); setDuration(0); } }} /></label>
        {videoUrl && <video ref={player} src={videoUrl} controls preload="metadata"
          onLoadedMetadata={(event) => { const { videoWidth, videoHeight, duration: total } = event.currentTarget; setSize([videoWidth, videoHeight]); setDuration(total); choosePart(start, Math.min(settings.seconds, total, MAX_SECONDS), total); }}
          onTimeUpdate={(event) => { if (event.currentTarget.currentTime >= start + settings.seconds) event.currentTarget.currentTime = start; }} />}
        {duration > MIN_SECTION_SECONDS && <>
          <div className="setting">
            <span>Parte que se usará <small>{timecode(start)}–{timecode(start + settings.seconds)} ({settings.seconds.toFixed(1)} s). Su primer fotograma fija la pose; hasta {MAX_SECONDS} s.</small></span>
            <div className="segmented">
              {PLACES.filter((p) => p !== "Whole" || duration <= MAX_SECONDS).map((p) => (
                <button key={p} className={p === place ? "on" : ""} disabled={busy} onClick={() => p === "Whole" ? choosePart(0, duration) : choosePart(placeStart(p, duration, settings.seconds), settings.seconds)}>{PLACE_NAMES[p] ?? p}</button>
              ))}
            </div>
          </div>
          <label className="setting">
            <span>Duración <small>{settings.seconds.toFixed(1)} s</small></span>
            <input type="range" min={MIN_SECTION_SECONDS} max={Math.min(duration, MAX_SECONDS)} step={0.5} value={settings.seconds} disabled={busy} onChange={(event) => choosePart(start, Number(event.target.value))} />
          </label>
          <label className="setting">
            <span>Empieza en <small>{timecode(start)}</small></span>
            <input type="range" min={0} max={duration - settings.seconds} step={0.1} value={start} disabled={busy || whole} onChange={(event) => choosePart(Number(event.target.value), settings.seconds)} />
          </label>
        </>}
        <label className="setting toggle"><span>Reiluminar a la persona del propio vídeo <small>Sin personaje nuevo: solo cambia la luz.</small></span><input type="checkbox" checked={ownPerson} disabled={busy} onChange={(event) => { invalidate(); setOwnPerson(event.target.checked); if (event.target.checked && look < 0) setLook(0); }} /><i /></label>
        {!ownPerson && <>
          <label>Imagen del personaje · imagen 1<input type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) { invalidate(); setPicture(file); } }} /></label>
          {pictureUrl && <img className="picture-reference" src={pictureUrl} alt="Referencia del personaje y del fondo" />}
        </>}
        <small>El primer fotograma de la parte es {ownPerson ? "la imagen que FLUX reilumina" : "la imagen 2"}. Elige los ajustes de generación después de revisar la imagen preparada.</small>
      </section>
      <section className="panel">
        <h2><span>2</span> Preparar el primer fotograma</h2>
        <p className="hint">{ownPerson ? "FLUX reilumina el propio fotograma: la misma persona, pose, encuadre y escenario con otra luz." : "La imagen 1 aporta el personaje y el fondo. La imagen 2 aporta la pose y el encuadre del cuerpo."}</p>
        <p className="hint">¿Te faltan los archivos del modelo FLUX? <a href="https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy" target="_blank" rel="noopener noreferrer">Descarga los archivos de FLUX 3 Image Klein</a>.</p>
        <p className="hint"><strong>Hace falta el ampliador de instrucciones.</strong> Este flujo necesita el <a href="https://huggingface.co/black-forest-labs/flux-3-image-klein-comfy/blob/main/text_encoders/qwen3.5_9b_flux3_prompt_upsampler_int8_convrot.safetensors" target="_blank" rel="noopener noreferrer">ampliador de instrucciones Qwen3.5 9B para FLUX</a> para ampliar la instrucción de edición antes de generar la imagen. Descárgalo en <code>ComfyUI/models/text_encoders</code>.</p>
        <label>Reiluminar<select className="file-name" value={look} disabled={busy} onChange={(event) => { invalidate(); setLook(Number(event.target.value)); }}>
          {!ownPerson && <option value={-1}>Desactivado · conservar la luz de la imagen</option>}
          {LIGHT_LOOKS.map((item, index) => <option key={item.name} value={index}>{lookName(item.name)}</option>)}
          <option value={LIGHT_LOOKS.length}>Mi propia luz</option>
        </select></label>
        {LIGHT_LOOKS[look] && <figure style={{ margin: 0, display: "grid", gap: 6 }}><img className="picture-reference" src={LIGHT_LOOKS[look].image} alt={`Ejemplo de ${lookName(LIGHT_LOOKS[look].name)}`} style={{ width: 200 }} /><small>Ejemplo sobre un retrato. Tu imagen y tu semilla darán otro resultado.</small></figure>}
        {relight && !ownPerson && <p className="hint">Pone la pose y reilumina al personaje en una sola pasada de FLUX a 3 MP, unos 2 minutos. FLUX solo ve la imagen 1; la imagen 2 le llega como una pose escrita, así que no se cuela nada de la persona del vídeo. La luz suele cambiar también el fondo. El resultado varía mucho según la semilla; prueba dos o tres.</p>}
        {look === LIGHT_LOOKS.length && <label>Tu luz<textarea className="report" rows={3} value={ownLight} disabled={busy} onChange={(event) => { invalidate(); setOwnLight(event.target.value); }} /></label>}
        {ownPerson && <label>Encuadre<select className="file-name" value={keepCrop ? "keep" : "free"} disabled={busy} onChange={(event) => { invalidate(); setKeepCrop(event.target.value === "keep"); }}>
          <option value="free">FLUX puede recomponer · luz más intensa, puede alejar el plano</option>
          <option value="keep">Mantener el recorte del fotograma · parte del fotograma</option>
        </select></label>}
        {ownPerson && keepCrop && <label className="setting">
          <span>Eliminación de ruido (denoise) <small>{denoise.toFixed(2)}. Un valor menor conserva más del fotograma; cerca de 1 FLUX puede volver a alejar el plano.</small></span>
          <input type="range" min={0.8} max={0.99} step={0.01} value={denoise} disabled={busy} onChange={(event) => { invalidate(); setDenoise(Number(event.target.value)); }} />
        </label>}
        {ownPerson
          ? <label>Instrucción de reiluminación de FLUX · {"{look}"} es la luz<textarea className="report" rows={4} value={framePrompt} disabled={busy} onChange={(event) => { invalidate(); setFramePrompt(event.target.value); }} /></label>
          : relight
          ? <label>Instrucción de reiluminación de FLUX · {"{look}"} es la luz<textarea className="report" rows={6} value={relightPrompt} disabled={busy} onChange={(event) => { invalidate(); setRelightPrompt(event.target.value); }} /></label>
          : <label>Instrucción de edición de FLUX<textarea className="report" rows={6} value={prompt} disabled={busy} onChange={(event) => { invalidate(); setPrompt(event.target.value); }} /></label>}
        <label>Semilla<input className="target-input" type="number" min={0} max={MAX_SEED} step={1} value={seed} disabled={busy} onChange={(event) => { invalidate(); setSeed(Number(event.target.value)); }} /></label>
        <button className="primary" disabled={busy || !ready} onClick={() => prepare(seed)}>Generar imagen de vista previa</button>
        <p className="hint">Este paso solo genera una imagen. Tras revisarla, elige los ajustes del vídeo y pulsa Generar vídeo.</p>
      </section>
    </div>}
    {busy && <p role="status">{submitting ? "Enviando…" : job?.stage === "prepare" ? "FLUX está preparando la imagen…" : job?.stage === "describe" ? "Describiendo el vídeo…" : "Generando los mapas de normales y el vídeo…"}</p>}
    {error && <p className="error" role="alert">{error}</p>}
    {preview && !approved && <section className="panel">
      <h2><span>3</span> Revisar antes de generar</h2>
      <div className="inputs picture-comparison">
        <figure><figcaption>Fotograma de origen{ownPerson ? "" : " · imagen 2"}</figcaption><img src={preview.frame} alt="Fotograma original del vídeo usado para la pose y el encuadre del cuerpo" /></figure>
        <figure><figcaption>Imagen preparada por FLUX</figcaption><img src={preview.url} alt="Personaje generado por FLUX con la pose del vídeo de origen" /></figure>
      </div>
      <p className="hint">Comprueba la pose, el encuadre, el personaje y el fondo. El vídeo usará exactamente esta imagen preparada.</p>
      <div className="row">
        <a href={preview.url} download="prepared-frame.png">Descargar imagen</a>
        <button className="secondary" disabled={busy || !ready} onClick={() => prepare((seed + 1) % (MAX_SEED + 1))}>Generar otra imagen</button>
        <button className="primary" disabled={busy} onClick={() => { setApproved(true); remember(null, prepared, true); if (!description) void describe(); }}>Usar esta imagen</button>
      </div>
    </section>}
    {preview && approved && <section className="panel">
      <h2><span>4</span> Ajustes de generación del vídeo</h2>
      <div className="row"><img className="picture-reference" src={preview.url} alt="Imagen de FLUX aprobada para el vídeo" style={{ width: 120, maxHeight: 180 }} /><button className="secondary" disabled={busy} onClick={() => { setApproved(false); remember(null, prepared, false); }}>Volver a la revisión de la imagen</button></div>
      <p className="hint">La imagen aprobada se reutiliza sin volver a ejecutar FLUX. H3 nativo y SolarRenderer generan un solo clip, de hasta 15 segundos, sin bucle de contexto.</p>
      <label>Descripción del vídeo · H3 la lee junto con el vídeo de mapas de normales<textarea className="report" rows={6} value={description} disabled={busy} onChange={(event) => keepDescription(event.target.value)} /></label>
      <small>El descriptor visual (<code>{describer}</code>) observa la parte a dos fotogramas por segundo y escribe sus acciones, los objetos que sostiene y las expresiones; si hay una imagen de personaje, las reescribe para la imagen preparada. Borra todo lo que hable del aspecto, la ropa o el entorno de la persona del vídeo. Déjalo vacío para generar sin descripción.</small>
      <div className="row"><button className="secondary" disabled={busy} onClick={describe}>Describir de nuevo</button><small>Describe de nuevo tras cambiar la duración del vídeo.</small></div>
      {modelError && <p className="error" role="alert">{modelError}</p>}
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className="inputs">
          <div className="panel">
            <label>Motor de vídeo<select className="file-name" value={settings.renderer} onChange={(event) => setSettings({ ...settings, renderer: event.target.value as PictureVideoSettings["renderer"], steps: event.target.value === "solar" ? 4 : 6 })}><option value="solar">SolarRenderer</option><option value="h3">H3 · nativo</option></select></label>
            <label>Duración del vídeo (segundos)<input className="steps-input" type="number" min={(settings.renderer === "solar" ? 22 : 5) / 24} max={duration ? Math.min(MAX_SECONDS, duration - start) : MAX_SECONDS} step={0.1} value={settings.seconds} onChange={(event) => setSettings({ ...settings, seconds: Number(event.target.value) })} /></label>
            <small>H3 redondea hacia abajo a una duración de clip válida: {frames} fotogramas / {(frames / 24).toFixed(3)} s a 24 fps.</small>
            {settings.renderer === "solar" && settings.seconds > 6 && <p className="hint" role="note"><strong>Más tiempo de generación:</strong> los clips de SolarRenderer de más de 6 segundos pueden tardar bastante más, sobre todo con resoluciones altas.</p>}
            <label>Resolución del vídeo<select className="file-name" value={typeof settings.resolution === "string" ? settings.resolution : "custom"} onChange={(event) => setSettings({ ...settings, resolution: event.target.value === "custom" ? { width: canvas[0], height: canvas[1] } : event.target.value as PictureVideoSettings["resolution"] })}>{RESOLUTIONS.map((value) => <option key={value}>{value}</option>)}<option value="custom">Personalizada</option></select></label>
            {typeof settings.resolution === "object" && <div className="row">{(["width", "height"] as const).map((side) => <label key={side}>{side === "width" ? "Ancho personalizado" : "Alto personalizado"}<input className="steps-input" type="number" min={CUSTOM_SIZE.min} max={CUSTOM_SIZE.max} step={CUSTOM_SIZE.step} value={typeof settings.resolution === "object" ? settings.resolution[side] : 0} onChange={(event) => setSettings({ ...settings, resolution: { width: canvas[0], height: canvas[1], [side]: Number(event.target.value) } })} /></label>)}</div>}
            <small>Lienzo del vídeo: {canvas[0]}×{canvas[1]}.</small>
            <label>Resolución de la referencia de movimiento<select className="file-name" value={settings.motion} onChange={(event) => setSettings({ ...settings, motion: Number(event.target.value) as PictureVideoSettings["motion"] })}><option value={0}>Igual que el vídeo</option>{MOTION_SIZES.map((value) => <option key={value} value={value}>{value} px</option>)}</select></label>
            <small>El control de movimiento y máscara usa aquí una guía de mapa de normales. Su tamaño es independiente del vídeo de salida.</small>
            <label>Semilla del vídeo<input className="steps-input" type="number" min={0} max={MAX_SEED} step={1} value={settings.seed} onChange={(event) => setSettings({ ...settings, seed: Number(event.target.value) })} /></label>
            <label>Pasos<input className="steps-input" type="number" min={STEPS.min} max={settings.renderer === "solar" ? 50 : STEPS.max} value={settings.steps} onChange={(event) => setSettings({ ...settings, steps: Number(event.target.value) })} /></label>
            <small>{settings.renderer === "solar" ? "Usa 4 con las LoRA de cuatro pasos y de control de SolarRenderer." : "Usa 6 con DMAD; sin una LoRA de velocidad, usa 20 o más."}</small>
          </div>
          <div className="panel">
            <p className="hint">Elige modelos y VAE compatibles con MiniMax H3.</p>
            {picker("Modelo base", settings.model, files.models, (model) => setSettings({ ...settings, model }))}
            {picker("Codificador de texto de H3", settings.textEncoder, files.textEncoders, (textEncoder) => setSettings({ ...settings, textEncoder }))}
            {picker("VAE de vídeo", settings.videoVae, files.vaes, (videoVae) => setSettings({ ...settings, videoVae }))}
            {settings.renderer === "h3" && picker("VAE de audio", settings.audioVae, files.vaes, (audioVae) => setSettings({ ...settings, audioVae }))}
            {settings.renderer === "solar" ? <>
              <label>Rango de la LoRA de SolarRenderer<select className="file-name" value={settings.solarRank} onChange={(event) => { const solarRank = Number(event.target.value) as 384 | 64; setSettings({ ...settings, solarRank, ...solarLoraFiles(solarRank, files.loras) }); }}><option value={384}>Rango 384 · original</option><option value={64}>Rango 64 · comprimida</option></select></label>
              {picker("LoRA de cuatro pasos de SolarRenderer", settings.solarFourStep, files.loras, (solarFourStep) => setSettings({ ...settings, solarFourStep }))}
              {picker("LoRA de control de SolarRenderer", settings.solarControl, files.loras, (solarControl) => setSettings({ ...settings, solarControl }))}
              <p className="hint">Las dos LoRA son obligatorias y se aplican con intensidad 1. Elige sus rutas dentro de <code>ComfyUI/models/loras</code>; se admiten subcarpetas como <code>solar/</code>.</p>
              <p className="hint">Rango 384: en <a href="https://huggingface.co/Enderfga/SolarRenderer" target="_blank" rel="noopener noreferrer">SolarRenderer</a> descarga <a href="https://huggingface.co/Enderfga/SolarRenderer/blob/main/solarrenderer_4step_lora.safetensors" target="_blank" rel="noopener noreferrer">solarrenderer_4step_lora.safetensors</a> y <a href="https://huggingface.co/Enderfga/SolarRenderer/blob/main/solarrenderer_control_lora.safetensors" target="_blank" rel="noopener noreferrer">solarrenderer_control_lora.safetensors</a>.</p>
              <p className="hint">Para el rango 64, descarga los archivos de cuatro pasos y de control desde <a href="https://huggingface.co/mdevoz/SolarRendererRank64" target="_blank" rel="noopener noreferrer">SolarRendererRank64</a> y selecciónalos arriba.</p>
              <p className="hint">Requiere los <a href="https://github.com/Enderfga/SolarRenderer/tree/main/comfyui" target="_blank" rel="noopener noreferrer">nodos personalizados de SolarRenderer</a>. Reinicia ComfyUI tras instalarlos y recarga esta página después de añadir archivos LoRA.</p>
            </> : <>
            <label className="setting toggle"><span>Usar LoRA</span><input type="checkbox" checked={settings.useLoras} onChange={(event) => setSettings({ ...settings, useLoras: event.target.checked })} /><i /></label>
            {settings.useLoras && <>{settings.loras.map((lora, index) => <div className="panel" key={index}>
              {picker(`LoRA ${index + 1}`, lora.name, files.loras, (name) => setSettings({ ...settings, loras: settings.loras.map((item, i) => i === index ? { ...item, name } : item) }))}
              <label>Intensidad de la LoRA {index + 1}<input className="steps-input" type="number" min={STRENGTH.min} max={STRENGTH.max} step={0.05} value={lora.strength} onChange={(event) => setSettings({ ...settings, loras: settings.loras.map((item, i) => i === index ? { ...item, strength: Number(event.target.value) } : item) })} /></label>
              <label className="setting toggle"><span>Usar la LoRA {index + 1}</span><input type="checkbox" checked={lora.enabled} onChange={(event) => setSettings({ ...settings, loras: settings.loras.map((item, i) => i === index ? { ...item, enabled: event.target.checked } : item) })} /><i /></label>
              <button className="secondary" onClick={() => setSettings({ ...settings, loras: settings.loras.filter((_, i) => i !== index) })}>Quitar la LoRA {index + 1}</button>
            </div>)}<button className="secondary" disabled={settings.loras.length >= MAX_LORAS} onClick={() => setSettings({ ...settings, loras: [...settings.loras, { name: files.loras[0] ?? "", strength: 1, enabled: true }] })}>Añadir LoRA</button></>}
            </>}
          </div>
        </div>
      </fieldset>
      {h3Blocked && <p className="error" role="note">MiniMax H3 no está disponible en tu región: su licencia oficial excluye Estados Unidos, la Unión Europea, el Reino Unido y Corea del Sur.</p>}
      <button className="primary" disabled={busy} onClick={render}>Generar vídeo</button>
    </section>}
    {result && <section className="panel"><h2>Resultado del vídeo</h2><video src={result} controls /><a href={result} download="picture-motion.mp4">Descargar vídeo</a></section>}
  </div>;
}
