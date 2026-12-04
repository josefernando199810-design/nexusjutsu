// Ejecutor de casos para ComfyUI. Endpoints verificados en el código oficial (comfyanonymous/ComfyUI, server.py y execution.py,
// leídos el 2026-12-04): POST /prompt {prompt, client_id} → {prompt_id, node_errors} (400 con {error, node_errors} si es inválido);
// GET /history/{prompt_id} → {<id>: {outputs, status:{status_str:"success"|"error", completed, messages}}} (vacío mientras corre);
// GET /view?filename&subfolder&type; POST /upload/image (multipart: image, type, overwrite) → {name, subfolder, type};
// POST /free {unload_models, free_memory}; GET /system_stats → devices[].vram_free; POST /interrupt.
// Tiempo de «carga» de ComfyUI: la API no lo separa; el motor lo estima como (1.ª repetición − mejor repetición siguiente).
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { sustituir } from "./casos.ts";
import { clasificarError, resultadoFallido, type EjecutorCaso, type ModeloAuditable, type ResultadoEjecucion, type SolicitudCaso } from "./ejecutores.ts";

export type OpcionesComfy = { url: string; fetch?: typeof fetch; pollMs?: number; clienteId?: string };

export function crearEjecutorComfy(o: OpcionesComfy): EjecutorCaso {
  const base = o.url.replace(/\/+$/, "");
  const f = o.fetch ?? fetch;
  const pollMs = o.pollMs ?? 500;
  const cliente = o.clienteId ?? "nexusjutsu-auditoria";
  const esperar = (ms: number, signal?: AbortSignal) => new Promise<void>((ok) => { const t = setTimeout(ok, ms); signal?.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true }); });

  async function subir(ruta: string): Promise<string> {
    const datos = new FormData();
    datos.append("image", new Blob([new Uint8Array(await readFile(ruta))]), basename(ruta));
    datos.append("type", "input"); datos.append("overwrite", "true");
    const r = await f(`${base}/upload/image`, { method: "POST", body: datos });
    if (!r.ok) throw new Error(`No se pudo subir la referencia (${r.status}).`);
    return ((await r.json()) as { name: string }).name;
  }

  return {
    motor: "comfyui",
    async disponible() {
      try { const r = await f(`${base}/system_stats`); return r.ok ? { ok: true, motivo: null } : { ok: false, motivo: `ComfyUI respondió ${r.status}.` }; }
      catch (e) { return { ok: false, motivo: `ComfyUI no responde en ${base} (${(e as Error).message}).` }; }
    },
    async ejecutar(s: SolicitudCaso): Promise<ResultadoEjecucion> {
      const t0 = performance.now();
      const ms = () => Math.round(performance.now() - t0);
      if (!s.workflow) return resultadoFallido({ tipo: "otro", mensaje: "Sin workflow." });
      try {
        const vars: Record<string, string | number> = { modelo: s.modelo.nombreMotor, base: s.modelo.baseNombreMotor ?? "" };
        for (const [k, v] of Object.entries(s.def.parametros)) if (typeof v === "string" || typeof v === "number") vars[k] = v;
        for (const id of s.caso.referencias) {
          const ruta = s.referencias[id];
          if (!ruta) return resultadoFallido({ tipo: "otro", mensaje: `Referencia «${id}» no disponible (¿falta ffmpeg?).` }, ms());
          vars[`ref:${id}`] = await subir(ruta);
        }
        const r = await f(`${base}/prompt`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: sustituir(s.workflow, vars), client_id: cliente }), ...(s.signal ? { signal: s.signal } : {}) });
        const cuerpo = (await r.json().catch(() => ({}))) as { prompt_id?: string; error?: unknown; node_errors?: unknown };
        if (!r.ok || !cuerpo.prompt_id) { const t = JSON.stringify({ e: cuerpo.error, n: cuerpo.node_errors }).slice(0, 600); return resultadoFallido({ tipo: clasificarError(t), mensaje: `ComfyUI rechazó el grafo: ${t}` }, ms()); }
        const id = cuerpo.prompt_id;
        const limite = performance.now() + s.def.timeoutMs;
        for (;;) {
          if (s.signal?.aborted) { await f(`${base}/interrupt`, { method: "POST" }).catch(() => undefined); return resultadoFallido({ tipo: "cancelado", mensaje: "Cancelado." }, ms()); }
          if (performance.now() > limite) { await f(`${base}/interrupt`, { method: "POST" }).catch(() => undefined); return resultadoFallido({ tipo: "timeout", mensaje: `Sin resultado tras ${Math.round(s.def.timeoutMs / 1000)} s.` }, ms()); }
          const h = await f(`${base}/history/${encodeURIComponent(id)}`);
          const hist = h.ok ? ((await h.json()) as Record<string, { outputs?: Record<string, Record<string, unknown>>; status?: { status_str?: string; messages?: [string, Record<string, unknown>][] } }>) : {};
          const e = hist[id];
          if (e?.status?.status_str === "error") {
            const m = (e.status.messages ?? []).find((x) => x[0] === "execution_error")?.[1] as { exception_message?: string; node_type?: string } | undefined;
            const t = `${m?.node_type ?? ""} ${m?.exception_message ?? "Error de ejecución."}`.trim();
            return resultadoFallido({ tipo: clasificarError(t), mensaje: t.slice(0, 600) }, ms());
          }
          if (e && (e.status?.status_str === "success" || e.outputs)) {
            const msgs = e.status?.messages ?? [];
            const tIni = (msgs.find((x) => x[0] === "execution_start")?.[1]?.timestamp as number | undefined);
            const tFin = (msgs.find((x) => x[0] === "execution_success")?.[1]?.timestamp as number | undefined);
            const evidencias: string[] = [];
            await mkdir(s.carpetaEvidencia, { recursive: true });
            let nodos = 0;
            for (const salida of Object.values(e.outputs ?? {})) {
              nodos++;
              for (const clave of ["images", "gifs", "videos", "audio"]) {
                for (const it of (salida[clave] as { filename?: string; subfolder?: string; type?: string }[] | undefined) ?? []) {
                  if (!it.filename || it.type === "temp") continue;
                  const q = new URLSearchParams({ filename: it.filename, subfolder: it.subfolder ?? "", type: it.type ?? "output" });
                  const v = await f(`${base}/view?${q}`);
                  if (!v.ok) continue;
                  const destino = join(s.carpetaEvidencia, `rep${s.repeticion}-${basename(it.filename).replace(/[^\w.-]/g, "_")}`);
                  await writeFile(destino, Buffer.from(await v.arrayBuffer()));
                  evidencias.push(destino);
                }
              }
            }
            if (!evidencias.length) return { ...resultadoFallido({ tipo: "otro", mensaje: "ComfyUI terminó pero no devolvió ningún archivo de salida." }, ms()), tiemposMs: { total: ms(), generacion: null, cargaMotor: null } };
            return { ok: true, error: null, tiemposMs: { total: ms(), generacion: tIni && tFin ? tFin - tIni : null, cargaMotor: null }, salida: { nodosSalida: nodos }, evidencias, optimizaciones: [] };
          }
          await esperar(pollMs, s.signal);
        }
      } catch (e) {
        const t = (e as Error).message;
        return resultadoFallido({ tipo: s.signal?.aborted ? "cancelado" : /fetch failed|ECONN|ENOTFOUND|aborted/i.test(t) ? "conexion" : clasificarError(t), mensaje: t.slice(0, 600) }, ms());
      }
    },
    async liberar(_m: ModeloAuditable) {
      const t0 = performance.now();
      try {
        const r = await f(`${base}/free`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ unload_models: true, free_memory: true }) });
        const dur = Math.round(performance.now() - t0);
        let vram: number | null = null;
        try { const st = (await (await f(`${base}/system_stats`)).json()) as { devices?: { vram_free?: number }[] }; const v = st.devices?.[0]?.vram_free; vram = typeof v === "number" ? Math.round(v / 1048576) : null; } catch { /* sin dato */ }
        return { ok: r.ok, ms: dur, vramLibreMB: vram, detalle: r.ok ? null : `POST /free → ${r.status}` };
      } catch (e) { return { ok: false, ms: null, vramLibreMB: null, detalle: (e as Error).message }; }
    },
  };
}
