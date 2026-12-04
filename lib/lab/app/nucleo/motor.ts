// Aplicación de laboratorio — adaptador de Nexus AI Engine: detecta qué hay REALMENTE disponible en este equipo.
// Comprueba (con caché de 15 s): ComfyUI (GET /system_stats y /object_info en la URL configurada, solo 127.0.0.1),
// servidor de chat local compatible con OpenAI (lista de modelos), ffmpeg/ffprobe y nvidia-smi. Con eso decide el estado de
// cada capacidad: «disponible», o un motivo en español que la interfaz muestra como «Pendiente de validación».
// Nada se da por disponible sin haberlo comprobado. Al integrarse en Codex: lib/engine (ComfyUI) y lib/system/hardware.ts.
import { openAiCompatibleLocal } from "../../prompts/adaptador.ts";
import { nodeExec, type Exec } from "../../video/ffmpeg.ts";

export type Ajustes = { comfyUrl: string; llmUrl: string; llmModelo: string | null };
export type EstadoMotor = {
  comprobadoEn: string;
  comfy: { ok: true; version: string | null; dispositivos: { nombre: string; vramTotalMB: number | null; vramLibreMB: number | null }[]; nodos: number } | { ok: false; motivo: string };
  llm: { ok: true; modelos: string[] } | { ok: false; motivo: string };
  ffmpeg: { ok: true; version: string } | { ok: false; motivo: string };
  gpu: { ok: true; nombre: string; vramTotalMB: number; vramLibreMB: number }[] | { ok: false; motivo: string };
};
/** Capacidades del menú (lib/lab/interfaz/menu.ts) → null si funciona, o motivo. */
export type Capacidades = Record<string, string | null>;

export const URL_LOCAL = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{2,5}\/?$/;
export const SIN_GPU = "Necesita ComfyUI en marcha con GPU y modelos instalados (pendiente de validación en el PC).";

async function conTiempo<T>(ms: number, f: (s: AbortSignal) => Promise<T>): Promise<T> {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try { return await f(c.signal); } finally { clearTimeout(t); }
}

export function crearMotor(deps: { ajustes: () => Promise<Ajustes>; exec?: Exec; fetch?: typeof fetch; cacheMs?: number }) {
  const exec = deps.exec ?? nodeExec;
  const f = deps.fetch ?? fetch;
  let cache: { en: number; estado: EstadoMotor } | null = null;
  /** Último /object_info real obtenido (esquema de nodos instalados); undefined si ComfyUI nunca respondió. */
  let esquema: Record<string, unknown> | undefined;

  async function comprobarComfy(url: string): Promise<EstadoMotor["comfy"]> {
    if (!URL_LOCAL.test(url)) return { ok: false, motivo: "La URL de ComfyUI debe ser local (127.0.0.1)." };
    const base = url.replace(/\/$/, "");
    try {
      const stats = await conTiempo(2500, (s) => f(`${base}/system_stats`, { signal: s, redirect: "error" }));
      if (!stats.ok) return { ok: false, motivo: `ComfyUI respondió ${stats.status}.` };
      const d = (await stats.json()) as { system?: { comfyui_version?: string }; devices?: { name?: string; vram_total?: number; vram_free?: number }[] };
      const info = await conTiempo(4000, (s) => f(`${base}/object_info`, { signal: s, redirect: "error" })).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
      if (info && typeof info === "object" && Object.keys(info).length) esquema = info as Record<string, unknown>;
      return {
        ok: true, version: d.system?.comfyui_version ?? null, nodos: Object.keys(info as object).length,
        dispositivos: (d.devices ?? []).map((x) => ({ nombre: String(x.name ?? "?"), vramTotalMB: x.vram_total ? Math.round(x.vram_total / 2 ** 20) : null, vramLibreMB: x.vram_free ? Math.round(x.vram_free / 2 ** 20) : null })),
      };
    } catch {
      return { ok: false, motivo: `ComfyUI no responde en ${base}.` };
    }
  }
  async function comprobarLlm(url: string, modelo: string | null): Promise<EstadoMotor["llm"]> {
    try {
      const m = openAiCompatibleLocal({ baseUrl: url, model: modelo ?? undefined, timeoutMs: 2500 });
      // Tiempo máximo también para el listado: un servidor que acepta y no responde colgaría `estado()` y, con él, cada petición.
      const r = await m.listLocalModels(AbortSignal.timeout(2500));
      if (r.estado === "ok") return r.modelos.length ? { ok: true, modelos: r.modelos.map((x) => x.id) } : { ok: false, motivo: "El servidor de chat local no tiene modelos cargados." };
      return { ok: false, motivo: r.mensaje };
    } catch (e) {
      return { ok: false, motivo: (e as Error).message || "Servidor de chat local no disponible." };
    }
  }
  async function comprobarFfmpeg(): Promise<EstadoMotor["ffmpeg"]> {
    try {
      const r = await exec("ffmpeg", ["-hide_banner", "-version"]);
      const p = await exec("ffprobe", ["-hide_banner", "-version"]);
      if (r.code !== 0 || p.code !== 0) return { ok: false, motivo: "ffmpeg o ffprobe no funcionan." };
      return { ok: true, version: /ffmpeg version (\S+)/.exec(r.stdout)?.[1] ?? "?" };
    } catch {
      return { ok: false, motivo: "ffmpeg no está instalado." };
    }
  }
  async function comprobarGpu(): Promise<EstadoMotor["gpu"]> {
    try {
      const r = await exec("nvidia-smi", ["--query-gpu=name,memory.total,memory.free", "--format=csv,noheader,nounits"]);
      if (r.code !== 0) return { ok: false, motivo: "nvidia-smi no está disponible (sin GPU NVIDIA en este equipo)." };
      const gpus = r.stdout.trim().split("\n").filter(Boolean).map((l) => { const [n, t, l2] = l.split(",").map((x) => x.trim()); return { ok: true as const, nombre: n, vramTotalMB: Number(t), vramLibreMB: Number(l2) }; });
      return gpus.length ? gpus : { ok: false, motivo: "No se detectó ninguna GPU." };
    } catch {
      return { ok: false, motivo: "nvidia-smi no está disponible (sin GPU NVIDIA en este equipo)." };
    }
  }

  async function estado(forzar = false): Promise<EstadoMotor> {
    if (!forzar && cache && Date.now() - cache.en < (deps.cacheMs ?? 15_000)) return cache.estado;
    const a = await deps.ajustes();
    const [comfy, llm, ffmpeg, gpu] = await Promise.all([comprobarComfy(a.comfyUrl), comprobarLlm(a.llmUrl, a.llmModelo), comprobarFfmpeg(), comprobarGpu()]);
    const e: EstadoMotor = { comprobadoEn: new Date().toISOString(), comfy, llm, ffmpeg, gpu };
    cache = { en: Date.now(), estado: e };
    return e;
  }

  return {
    estado,
    esquema: () => esquema,
    async capacidades(forzar = false): Promise<Capacidades> {
      const e = await estado(forzar);
      const ia = e.comfy.ok ? null : SIN_GPU;
      const ff = e.ffmpeg.ok ? null : e.ffmpeg.motivo;
      return {
        "asistente-local": e.llm.ok ? null : `Necesita un modelo de chat local (llama.cpp, Ollama o LM Studio). ${e.llm.motivo}`,
        "crear-imagen": ia, "crear-video": ia, "video-referencia": ia, "intercambio-movimiento": ia,
        // Editar tiene operaciones que no necesitan IA (recortar, ajustar color, ampliar lienzo, cortar, unir) con ffmpeg real.
        "editar-imagen": ff, "editar-video": ff,
        "historias-animadas": ff, "publicidad-animada": ff, "animacion-creativa": ff,
        // Partes con IA dentro de las páginas:
        "ia-imagen": ia, "ia-video": ia,
      };
    },
  };
}
export type Motor = ReturnType<typeof crearMotor>;
