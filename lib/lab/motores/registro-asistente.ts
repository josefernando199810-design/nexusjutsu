// Registro en el gestor de recursos de los motores del ASISTENTE: visión, embeddings, Whisper y Remotion (Bloque E).
// Qué hace: `registrarMotoresAsistente(gestor, deps)` da de alta, con la misma API que el resto (`gestor.registrar`), cuatro motores:
//   · vision      (pesado-gpu)  modelo de Ollama con capacidad «vision». Un 7B de visión ocupa la GPU como un pesado: se sirve en su turno de
//                               pesado, así nunca coincide con ComfyUI. liberar = «keep_alive: 0» (descarga de Ollama).
//   · embeddings  (ligero-gpu)  modelo de embeddings de Ollama. liberar = «keep_alive: 0».
//   · whisper     (cpu | ligero-gpu) proceso `whisper-cli` (whisper.cpp). «cpu» si se ejecuta con `-ng/--no-gpu` (deps.whisper.sinGpu o la variable
//                               NEXUS_WHISPER_SIN_GPU=1); si no, «ligero-gpu» (whisper.cpp usa la GPU si se compiló con ella). liberar = matar SOLO
//                               los procesos lanzados por el ejecutor gestionado (`ejecutarGestionado`); nunca procesos ajenos.
//   · remotion    (cpu)         render con Remotion/Chromium. liberar = `deps.remotion.cerrar()` (cierra lo PROPIO); sin él no hay nada que cerrar.
// Memoria, inactividad y límites son ESTIMACIONES (marcadas en ESTIMACIONES_ASISTENTE): sin medir en la RTX 5070 Ti.
// Verificado en el código oficial: Ollama descarga un modelo con POST /api/generate {model, prompt:"", keep_alive:0} (server/routes.go,
//   GenerateHandler: «expire the runner if unload is requested», responde done_reason «unload»; la comprobación va antes de las capacidades, así que
//   vale también para modelos de visión y de embeddings); whisper.cpp `-ng/--no-gpu` (examples/cli/cli.cpp). NUNCA borra archivos ni descarga modelos.
// Uso: lo llaman desde lib/lab/asistente/analisis/* (crearPesadoConGestor) y conocimiento/embeddings.ts (conMotor) con `gestor.usar(...)`, tolerantes
//   si no hay gestor. Línea para servicios.ts (la añade el coordinador): ver docs/lab/asistente/MOTORES_ASISTENTE.md.
// Sin verificar: contra un Ollama/whisper-cli reales (pruebas con motores y fetch falsos).
import { assertLocalBaseUrl } from "../prompts/adaptador.ts";
import { esUrlOllama, type FetchOllama } from "../asistente/ollama.ts";
import { crearVision } from "../asistente/analisis/vision.ts";
import { crearProveedorEmbeddings } from "../asistente/conocimiento/embeddings.ts";
import type { EjecutarCmd } from "../asistente/analisis/herramientas.ts";
import type { ClaseMotor, DefinicionMotor } from "../recursos/motores.ts";

/** Lo mínimo del gestor que necesita este registro (el real es GestorRecursos; las pruebas pueden pasar el real con motores falsos). */
export type GestorRegistrable = { registrar(def: DefinicionMotor): void; motoresRegistrados(): string[] };

export const ESTIMACIONES_ASISTENTE = Object.freeze({
  estimado: true as const,
  nota: "ESTIMACIONES sin medir (RTX 5070 Ti 16 GB / 32 GB de RAM): sustituir por los picos medidos del historial.",
  vision: { clase: "pesado-gpu" as ClaseMotor, ramMB: 2048, vramMB: 8192, inactividadMs: 60_000, operacionMaxMs: 15 * 60_000 },
  embeddings: { clase: "ligero-gpu" as ClaseMotor, ramMB: 1024, vramMB: 1536, inactividadMs: 60_000, operacionMaxMs: 10 * 60_000 },
  whisperGpu: { clase: "ligero-gpu" as ClaseMotor, ramMB: 1024, vramMB: 2048, inactividadMs: 30_000, operacionMaxMs: 35 * 60_000 },
  whisperCpu: { clase: "cpu" as ClaseMotor, ramMB: 2048, vramMB: 0, inactividadMs: 30_000, operacionMaxMs: 35 * 60_000 },
  remotion: { clase: "cpu" as ClaseMotor, ramMB: 2048, vramMB: 0, inactividadMs: 120_000, operacionMaxMs: 60 * 60_000 },
});

export type DepsRegistroAsistente = {
  /** Ajustes vigentes (la URL del chat local: solo si es Ollama hay motores de Ollama que descargar). */
  ajustes: () => Promise<{ llmUrl: string; llmModelo?: string | null }>;
  /** fetch inyectable (pruebas con un Ollama FALSO). */
  fetch?: FetchOllama;
  whisper?: { /** whisper-cli con `-ng` → clase «cpu». */ sinGpu?: boolean | (() => boolean) };
  remotion?: { cerrar?: () => Promise<void> };
};
export type MotoresAsistente = {
  ids: string[];
  /** ¿Whisper se ejecuta sin GPU (bandera `-ng`)? Coherente con la clase registrada. */
  whisperSinGpu: () => boolean;
  /** Envuelve un ejecutor de comandos: los procesos whisper lanzados con él se pueden matar al liberar el motor (y solo esos). */
  ejecutarGestionado: (base: EjecutarCmd) => EjecutarCmd;
  procesosWhisperActivos: () => number;
};

const registros = new WeakMap<object, MotoresAsistente>();
/** Registro hecho para este gestor (lo usa asistente-comun para conectar el ejecutor gestionado de Whisper), o null. */
export const motoresAsistenteDe = (gestor: unknown): MotoresAsistente | null => (gestor && typeof gestor === "object" ? registros.get(gestor) ?? null : null);

export function registrarMotoresAsistente(gestor: GestorRegistrable, deps: DepsRegistroAsistente): MotoresAsistente {
  const previo = motoresAsistenteDe(gestor);
  if (previo) return previo; // idempotente (varias instancias de servicios sobre el mismo gestor del proceso)
  const doFetch: FetchOllama = deps.fetch ?? ((u, i) => fetch(u, i));
  const E = ESTIMACIONES_ASISTENTE;
  const sinGpu = () => (typeof deps.whisper?.sinGpu === "function" ? deps.whisper.sinGpu() : deps.whisper?.sinGpu ?? process.env.NEXUS_WHISPER_SIN_GPU === "1");
  const procesos = new Set<AbortController>();

  /** Base de Ollama o null si el chat local no es Ollama (no hay nada que descargar). */
  const urlOllama = async (): Promise<{ base: string; modelo: string | null } | null> => {
    const a = await deps.ajustes();
    if (!esUrlOllama(a.llmUrl)) return null;
    return { base: assertLocalBaseUrl(a.llmUrl).replace(/\/v1$/, ""), modelo: a.llmModelo ?? null };
  };
  /** Descarga un modelo de Ollama (keep_alive 0). Si Ollama no responde, no hay nada cargado: no es un error. Un rechazo explícito sí lo es. */
  async function descargarModelo(base: string, modelo: string): Promise<void> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 8000);
    let r: Response;
    try { r = await doFetch(`${base}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: modelo, prompt: "", keep_alive: 0 }), signal: ctl.signal, redirect: "error" }); }
    catch { return; } finally { clearTimeout(t); }
    await r.text().catch(() => "");
    if (!r.ok && r.status !== 404) throw new Error(`Ollama no aceptó descargar «${modelo}» (error ${r.status}).`);
  }

  const modeloVision = async (): Promise<string | null> => {
    const o = await urlOllama();
    if (!o) return null;
    const d = await crearVision({ baseUrl: o.base, modeloPreferido: o.modelo, fetch: doFetch, cacheMs: 0 }).detectar();
    return d.disponible ? d.modelo : null;
  };
  const modeloEmbeddings = async (): Promise<string | null> => {
    const o = await urlOllama();
    if (!o) return null;
    const d = await crearProveedorEmbeddings({ baseUrl: o.base, fetch: doFetch, cacheMs: 0 }).detectar();
    return d.disponible ? d.modelo : null;
  };
  const liberarOllama = (buscar: () => Promise<string | null>) => async () => {
    const o = await urlOllama();
    if (!o) return;
    const m = await buscar();
    if (m) await descargarModelo(o.base, m);
  };

  const cpuWhisper = sinGpu();
  const w = cpuWhisper ? E.whisperCpu : E.whisperGpu;
  const matarWhisper = async () => { for (const c of [...procesos]) c.abort(); procesos.clear(); };
  const defs: DefinicionMotor[] = [
    { id: "vision", nombre: "Visión local (Ollama)", clase: E.vision.clase, ramMB: E.vision.ramMB, vramMB: E.vision.vramMB, inactividadMs: E.vision.inactividadMs, operacionMaxMs: E.vision.operacionMaxMs,
      liberarAntesDePesado: true, // Ollama lo carga por su cuenta: el gestor no sabe si está cargado
      cargar: async () => { /* Ollama carga el modelo en la primera petición */ }, liberar: liberarOllama(modeloVision) },
    { id: "embeddings", nombre: "Embeddings locales (Ollama)", clase: E.embeddings.clase, ramMB: E.embeddings.ramMB, vramMB: E.embeddings.vramMB, inactividadMs: E.embeddings.inactividadMs, operacionMaxMs: E.embeddings.operacionMaxMs,
      liberarAntesDePesado: true,
      cargar: async () => { /* se carga en la primera petición a /api/embed */ }, liberar: liberarOllama(modeloEmbeddings) },
    { id: "whisper", nombre: cpuWhisper ? "Whisper (whisper-cli, CPU)" : "Whisper (whisper-cli)", clase: w.clase, ramMB: w.ramMB, vramMB: w.vramMB, inactividadMs: w.inactividadMs, operacionMaxMs: w.operacionMaxMs,
      cargar: async () => { /* el proceso se lanza al transcribir */ }, liberar: matarWhisper, pararAmable: matarWhisper, ocupado: () => procesos.size > 0 },
    { id: "remotion", nombre: "Remotion (render)", clase: E.remotion.clase, ramMB: E.remotion.ramMB, vramMB: E.remotion.vramMB, inactividadMs: E.remotion.inactividadMs, operacionMaxMs: E.remotion.operacionMaxMs,
      cargar: async () => { /* Remotion abre su navegador al renderizar */ }, liberar: async () => { await deps.remotion?.cerrar?.(); } },
  ];
  const ya = new Set(gestor.motoresRegistrados());
  const ids: string[] = [];
  for (const d of defs) if (!ya.has(d.id)) { gestor.registrar(d); ids.push(d.id); } // si ya existe (otra definición), vale la primera
  const r: MotoresAsistente = {
    ids, whisperSinGpu: sinGpu,
    ejecutarGestionado: (base) => async (cmd, args, op = {}) => {
      if (cmd !== "whisper-cli" && cmd !== "whisper") return base(cmd, args, op);
      const ctl = new AbortController();
      const fuera = () => ctl.abort();
      if (op.signal?.aborted) ctl.abort(); else op.signal?.addEventListener("abort", fuera, { once: true });
      procesos.add(ctl);
      try { return await base(cmd, args, { ...op, signal: ctl.signal }); } finally { procesos.delete(ctl); op.signal?.removeEventListener("abort", fuera); }
    },
    procesosWhisperActivos: () => procesos.size,
  };
  registros.set(gestor, r);
  return r;
}
