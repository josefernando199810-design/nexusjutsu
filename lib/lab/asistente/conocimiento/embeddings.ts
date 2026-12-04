// Embeddings LOCALES vía Ollama (/api/embed) para la búsqueda semántica del asistente.
// Qué hace: detecta con GET /api/tags si hay un modelo de embeddings YA instalado (preferencia: bge-m3, nomic-embed-text,
// mxbai-embed-large, snowflake-arctic-embed, cualquier «*embed*»; se puede forzar con NEXUSJUTSU_MODELO_EMBEDDINGS) y genera vectores
// con POST /api/embed. NUNCA descarga nada (ni «ollama pull»): si no hay modelo, `detectar()` lo dice y la búsqueda es léxica (BM25).
// Seguridad: solo loopback (assertLocalBaseUrl), sin seguir redirecciones, tiempo máximo, tamaños acotados y vectores validados.
// `keep_alive` corto (por defecto 60 s) para no dejar el modelo de embeddings ocupando VRAM junto a una generación.
// Sin verificar: contra un Ollama real (las pruebas usan un Ollama FALSO que habla el mismo protocolo). Ver docs/lab/asistente/ARQUITECTURA_MEMORIA.md.
import { assertLocalBaseUrl } from "../../prompts/adaptador.ts";
import { conMotor } from "../uso-motores.ts";

export const PREFERENCIA_EMBEDDINGS = ["bge-m3", "nomic-embed-text", "mxbai-embed-large", "snowflake-arctic-embed", "all-minilm"] as const;
export type FetchEmb = (url: string, init: { method: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal; redirect?: "error" }) => Promise<Response>;
export type DeteccionEmbeddings = { disponible: true; modelo: string } | { disponible: false; motivo: string };

const base = (n: string) => n.toLowerCase().replace(/:latest$/, "");
const esEmbedding = (n: string) => /embed|bge|minilm|arctic|e5-|gte-/i.test(n) && !/rerank/i.test(n);

export function elegirModeloEmbeddings(nombres: readonly string[], forzado?: string | null): string | null {
  if (forzado) { const f = nombres.find((n) => base(n) === base(forzado) || base(n).startsWith(`${base(forzado)}:`)); return f ?? null; }
  for (const p of PREFERENCIA_EMBEDDINGS) { const f = nombres.find((n) => base(n).split(":")[0] === p || base(n).startsWith(p)); if (f) return f; }
  return nombres.find(esEmbedding) ?? null;
}

export function crearProveedorEmbeddings(op: { baseUrl: string; fetch?: FetchEmb; forzado?: string | null; keepAlive?: string; tiempoMs?: number; cacheMs?: number;
  /** Gestor de recursos (lib/lab/recursos/motores.ts), si lo hay: cada `embeber` pide el turno del motor `embeddings` (`gestor.usar`) y lo libera. Tolerante: sin gestor o sin el motor registrado, no cambia nada. */
  gestor?: () => unknown | null }) {
  const raiz = assertLocalBaseUrl(op.baseUrl).replace(/\/v1$/, "");
  const doFetch: FetchEmb = op.fetch ?? ((u, i) => fetch(u, i));
  const tiempo = op.tiempoMs ?? 60_000;
  const cacheMs = op.cacheMs ?? 30_000;
  let cache: { en: number; r: DeteccionEmbeddings } | null = null;

  async function pedir(ruta: string, metodo: string, cuerpo: unknown, signal?: AbortSignal, ms = tiempo): Promise<Response> {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), ms);
    const alAbortar = () => ctl.abort();
    if (signal?.aborted) ctl.abort(); else signal?.addEventListener("abort", alAbortar, { once: true });
    try {
      const r = await doFetch(`${raiz}${ruta}`, { method: metodo, ...(cuerpo !== undefined ? { headers: { "content-type": "application/json" }, body: JSON.stringify(cuerpo) } : {}), signal: ctl.signal, redirect: "error" });
      if (r.redirected) throw new Error("Redirección rechazada.");
      return r;
    } finally { clearTimeout(t); signal?.removeEventListener("abort", alAbortar); }
  }

  async function detectar(signal?: AbortSignal, forzarConsulta = false): Promise<DeteccionEmbeddings> {
    if (!forzarConsulta && cache && Date.now() - cache.en < cacheMs) return cache.r;
    let r: DeteccionEmbeddings;
    try {
      const resp = await pedir("/api/tags", "GET", undefined, signal, 5000);
      if (!resp.ok) r = { disponible: false, motivo: `Ollama respondió con error ${resp.status} al listar modelos.` };
      else {
        const d = (await resp.json()) as { models?: { name?: unknown; model?: unknown }[] };
        const nombres = (Array.isArray(d?.models) ? d.models : []).flatMap((m) => [m?.name, m?.model]).filter((x): x is string => typeof x === "string");
        const elegido = elegirModeloEmbeddings([...new Set(nombres)], op.forzado ?? process.env.NEXUSJUTSU_MODELO_EMBEDDINGS ?? null);
        r = elegido ? { disponible: true, modelo: elegido } : { disponible: false, motivo: "No hay un modelo de embeddings instalado en Ollama (p. ej. bge-m3 o nomic-embed-text): la búsqueda usa palabras (BM25). Nexusjutsu no descarga modelos por su cuenta." };
      }
    } catch { r = { disponible: false, motivo: "No se pudo consultar Ollama para detectar modelos de embeddings." }; }
    cache = { en: Date.now(), r };
    return r;
  }

  /** Vectores NORMALIZADOS (norma 1) de cada texto. Lanza si la respuesta no es válida. */
  async function embeber(modelo: string, textos: readonly string[], signal?: AbortSignal): Promise<number[][]> {
    if (!textos.length) return [];
    return conMotor(op.gestor?.() ?? null, "embeddings", { tipo: "asistente-embeddings", ...(signal ? { signal } : {}) }, () => embeberSinTurno(modelo, textos, signal));
  }
  async function embeberSinTurno(modelo: string, textos: readonly string[], signal?: AbortSignal): Promise<number[][]> {
    const resp = await pedir("/api/embed", "POST", { model: modelo, input: textos.map((t) => t.slice(0, 6000)), truncate: true, keep_alive: op.keepAlive ?? "60s" }, signal);
    if (!resp.ok) throw new Error(`Ollama /api/embed respondió con error ${resp.status}.`);
    const d = (await resp.json()) as { embeddings?: unknown };
    const e = d?.embeddings;
    if (!Array.isArray(e) || e.length !== textos.length) throw new Error("Respuesta de embeddings no válida (cantidad distinta de la pedida).");
    return e.map((v) => {
      if (!Array.isArray(v) || v.length < 8 || v.length > 8192 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) throw new Error("Vector de embeddings no válido.");
      const n = Math.sqrt(v.reduce((a: number, x: number) => a + x * x, 0)) || 1;
      return v.map((x: number) => x / n);
    });
  }
  return { detectar, embeber, olvidar: () => { cache = null; } };
}
export type ProveedorEmbeddings = ReturnType<typeof crearProveedorEmbeddings>;

export const aBase64 = (v: readonly number[]): string => Buffer.from(new Float32Array(v).buffer).toString("base64");
export function deBase64(s: string): Float32Array {
  const b = Buffer.from(s, "base64");
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + Math.floor(b.byteLength / 4) * 4));
}
export function coseno(a: ArrayLike<number>, b: ArrayLike<number>): number {
  let s = 0; const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) s += a[i] * b[i];
  return s; // ambos normalizados
}
