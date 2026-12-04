// Ejecutor de casos para Ollama. Endpoints y campos verificados en el código oficial (ollama/ollama, server/routes.go y api/types.go,
// leídos el 2026-12-04): POST /api/generate {model,prompt,stream,keep_alive,options,images} → {response,done,total_duration,
// load_duration,eval_count,eval_duration}; POST /api/chat {model,messages,stream,…} → {message:{content},…}; POST /api/embed
// {model,input,keep_alive} → {embeddings:[[…]],load_duration,…}; GET /api/ps; GET /api/tags. Duraciones en nanosegundos.
// Descarga: POST /api/generate con keep_alive 0 (documentado en la FAQ de Ollama; no verificado contra un Ollama real aquí).
import { readFile } from "node:fs/promises";
import { sustituir } from "./casos.ts";
import { clasificarError, resultadoFallido, type EjecutorCaso, type ModeloAuditable, type ResultadoEjecucion, type SolicitudCaso } from "./ejecutores.ts";

export type OpcionesOllama = { url: string; fetch?: typeof fetch };
export type ModeloOllama = { nombre: string; digest: string | null; tamano: number | null };

export async function listarModelosOllama(o: OpcionesOllama): Promise<ModeloOllama[]> {
  const f = o.fetch ?? fetch;
  const r = await f(`${o.url.replace(/\/+$/, "")}/api/tags`);
  if (!r.ok) throw new Error(`Ollama respondió ${r.status} a /api/tags.`);
  const j = (await r.json()) as { models?: { name?: string; model?: string; digest?: string; size?: number }[] };
  return (j.models ?? []).map((m) => ({ nombre: m.name ?? m.model ?? "", digest: m.digest ?? null, tamano: m.size ?? null })).filter((m) => m.nombre);
}

export function crearEjecutorOllama(o: OpcionesOllama): EjecutorCaso {
  const base = o.url.replace(/\/+$/, "");
  const f = o.fetch ?? fetch;
  return {
    motor: "ollama",
    async disponible() {
      try { const r = await f(`${base}/api/tags`); return r.ok ? { ok: true, motivo: null } : { ok: false, motivo: `Ollama respondió ${r.status}.` }; }
      catch (e) { return { ok: false, motivo: `Ollama no responde en ${base} (${(e as Error).message}).` }; }
    },
    async ejecutar(s: SolicitudCaso): Promise<ResultadoEjecucion> {
      const t0 = performance.now();
      const ms = () => Math.round(performance.now() - t0);
      const def = s.def.ollama;
      if (!def) return resultadoFallido({ tipo: "otro", mensaje: "El caso no define petición de Ollama." });
      try {
        const vars: Record<string, string | number> = { modelo: s.modelo.nombreMotor };
        for (const [k, v] of Object.entries(s.def.parametros)) if (typeof v === "string" || typeof v === "number") vars[k] = v;
        for (const id of s.caso.referencias) {
          const ruta = s.referencias[id];
          if (!ruta) return resultadoFallido({ tipo: "otro", mensaje: `Referencia «${id}» no disponible (¿falta ffmpeg?).` }, ms());
          vars[`ref64:${id}`] = (await readFile(ruta)).toString("base64");
        }
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), s.def.timeoutMs);
        s.signal?.addEventListener("abort", () => ctl.abort(), { once: true });
        let r: Response;
        try { r = await f(`${base}/api/${def.endpoint}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(sustituir(def.cuerpo, vars)), signal: ctl.signal }); }
        finally { clearTimeout(t); }
        const j = (await r.json().catch(() => ({}))) as Record<string, unknown>;
        if (!r.ok || typeof j.error === "string") { const m = String(j.error ?? `HTTP ${r.status}`); return resultadoFallido({ tipo: clasificarError(m), mensaje: m.slice(0, 600) }, ms()); }
        const ns = (v: unknown): number | null => (typeof v === "number" ? Math.round(v / 1e6) : null);
        const texto = def.endpoint === "chat" ? ((j.message as { content?: string } | undefined)?.content ?? null) : def.endpoint === "generate" ? ((j.response as string | undefined) ?? null) : null;
        const emb = def.endpoint === "embed" ? (j.embeddings as number[][] | undefined) : undefined;
        const evalN = typeof j.eval_count === "number" ? j.eval_count : null;
        const evalNs = typeof j.eval_duration === "number" ? j.eval_duration : null;
        const ok = def.endpoint === "embed" ? !!emb?.length && !!emb[0]?.length : !!texto && texto.trim().length > 0;
        const res: ResultadoEjecucion = {
          ok, error: ok ? null : { tipo: "otro", mensaje: def.endpoint === "embed" ? "Sin vectores en la respuesta." : "Respuesta vacía." },
          tiemposMs: { total: ms(), generacion: ns(j.eval_duration), cargaMotor: ns(j.load_duration) },
          salida: { texto, dimEmbedding: emb?.[0]?.length ?? null, tokens: evalN, tokensPorSegundo: evalN && evalNs ? Math.round((evalN / (evalNs / 1e9)) * 100) / 100 : null },
          evidencias: [], optimizaciones: [],
        };
        return res;
      } catch (e) {
        const t = (e as Error).message;
        return resultadoFallido({ tipo: /abort/i.test(t) ? (s.signal?.aborted ? "cancelado" : "timeout") : /fetch failed|ECONN|ENOTFOUND/i.test(t) ? "conexion" : clasificarError(t), mensaje: t.slice(0, 600) }, ms());
      }
    },
    async liberar(m: ModeloAuditable) {
      const t0 = performance.now();
      try {
        const r = await f(`${base}/api/generate`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: m.nombreMotor, keep_alive: 0 }) });
        const dur = Math.round(performance.now() - t0);
        let sigue = false;
        try { const ps = (await (await f(`${base}/api/ps`)).json()) as { models?: { name?: string; model?: string }[] }; sigue = (ps.models ?? []).some((x) => (x.name ?? x.model) === m.nombreMotor); } catch { /* sin dato */ }
        return { ok: r.ok && !sigue, ms: dur, vramLibreMB: null, detalle: sigue ? "El modelo sigue cargado tras keep_alive 0." : r.ok ? null : `HTTP ${r.status}` };
      } catch (e) { return { ok: false, ms: null, vramLibreMB: null, detalle: (e as Error).message }; }
    },
  };
}
