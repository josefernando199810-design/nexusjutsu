// Aplicación de laboratorio — adaptador de Nexus AI Engine hacia ComfyUI (cliente HTTP/WebSocket de un grafo en formato API).
// Flujo: valida el grafo → sube entradas (POST /upload/image, subcarpeta «nexus-lab») y sustituye referencias → POST /prompt →
// sigue el progreso (WebSocket /ws si existe, y sondeo de /history y /queue cada ~700 ms como respaldo) → descarga las salidas
// con GET /view. Solo URLs locales (URL_LOCAL), sin redirecciones. Cancelación: POST /interrupt (en curso) o POST /queue {delete}.
// ESTADO: NO PROBADO CONTRA UN COMFYUI REAL. Solo se ha probado contra un servidor ComfyUI FALSO (test/lab/app-comfy.test.ts);
// la validación real (formas exactas de /history, /queue, WebSocket) queda pendiente en el PC con GPU.
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { URL_LOCAL } from "../nucleo/motor.ts";

export type EntradaComfy = { nombre: string; ruta: string };
export type SalidaComfy = { nombre: string; mime: string; datos: Uint8Array };
export type OpcionesComfy = {
  senal: AbortSignal;
  progreso: (fraccion: number | null, etapa?: string) => void;
  /** Archivos locales a subir antes de ejecutar; el grafo los referencia por `nombre`. */
  entradas?: EntradaComfy[];
  tiempoMaxMs?: number;
};
export interface ClienteComfy {
  ejecutar(grafo: Record<string, unknown>, opciones: OpcionesComfy): Promise<SalidaComfy[]>;
}

/** Ajustes finos (sobre todo para pruebas). */
export type AjustesComfy = {
  /** Usar WebSocket para el progreso fino (por defecto sí, si hay WebSocket global y se usa el fetch real). */
  ws?: boolean;
  sondeoMs?: number;
  maxSalidaBytes?: number;
  maxEntradaBytes?: number;
  maxGrafoBytes?: number;
  maxNodos?: number;
};

export const SUBCARPETA_COMFY = "nexus-lab";
const MAX_SALIDA = 512 * 1024 * 1024;
const MAX_ENTRADA = 512 * 1024 * 1024;
const MAX_GRAFO = 5 * 1024 * 1024;
const MAX_NODOS = 3000;
const TIEMPO_MAX_DEFECTO = 60 * 60 * 1000;

const MIME: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp",
  mp4: "video/mp4", webm: "video/webm", mov: "video/quicktime", mkv: "video/x-matroska",
  wav: "audio/wav", mp3: "audio/mpeg", flac: "audio/flac", ogg: "audio/ogg", json: "application/json",
};
export function mimePorExtension(nombre: string): string {
  const e = /\.([A-Za-z0-9]+)$/.exec(nombre)?.[1]?.toLowerCase() ?? "";
  return MIME[e] ?? "application/octet-stream";
}

function base(url: string): string {
  if (!URL_LOCAL.test(url)) throw new Error("La URL de ComfyUI debe ser local (127.0.0.1).");
  return url.replace(/\/$/, "");
}
const esObjeto = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Valida la forma del grafo API; devuelve su tamaño. Lanza Error en español. */
export function validarGrafo(grafo: unknown, max: { bytes?: number; nodos?: number } = {}): void {
  if (!esObjeto(grafo)) throw new Error("El grafo debe ser un objeto de nodos en formato API de ComfyUI.");
  const ids = Object.keys(grafo);
  if (ids.length === 0) throw new Error("El grafo no tiene nodos.");
  if (ids.length > (max.nodos ?? MAX_NODOS)) throw new Error("El grafo tiene demasiados nodos.");
  for (const id of ids) {
    const n = grafo[id];
    if (!esObjeto(n) || typeof n.class_type !== "string" || !n.class_type || !esObjeto(n.inputs)) {
      throw new Error(`El nodo «${id}» no es válido: necesita class_type e inputs (¿es un workflow en formato de interfaz y no API?).`);
    }
  }
  if (JSON.stringify(grafo).length > (max.bytes ?? MAX_GRAFO)) throw new Error("El grafo es demasiado grande.");
}

function conSenales(...s: (AbortSignal | undefined)[]): AbortSignal {
  return AbortSignal.any(s.filter((x): x is AbortSignal => !!x));
}

async function json(r: Response): Promise<unknown> {
  const t = await r.text();
  try { return JSON.parse(t); } catch { return t; }
}

/** GET /object_info[/clase]: esquema real de los nodos instalados (para validar grafos). */
export async function objectInfo(url: string, clase?: string, f: typeof fetch = fetch): Promise<Record<string, unknown>> {
  const b = base(url);
  const r = await f(`${b}/object_info${clase ? `/${encodeURIComponent(clase)}` : ""}`, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`ComfyUI respondió ${r.status} en /object_info.`);
  const j = await json(r);
  if (!esObjeto(j)) throw new Error("Respuesta inesperada de /object_info.");
  return j;
}

export type EstadoCola = { enCurso: string[]; pendientes: string[] };
function idsCola(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.map((x) => (Array.isArray(x) && typeof x[1] === "string" ? x[1] : null)).filter((x): x is string => x !== null);
}
/** GET /queue: ids de prompts en curso y pendientes (en orden). */
export async function estadoCola(url: string, f: typeof fetch = fetch, senal?: AbortSignal): Promise<EstadoCola> {
  const b = base(url);
  const r = await f(`${b}/queue`, { redirect: "error", signal: conSenales(AbortSignal.timeout(15000), senal) });
  if (!r.ok) throw new Error(`ComfyUI respondió ${r.status} en /queue.`);
  const j = await json(r);
  const o = esObjeto(j) ? j : {};
  return { enCurso: idsCola(o.queue_running), pendientes: idsCola(o.queue_pending) };
}

function describirNodoError(id: string, v: unknown): string {
  const o = esObjeto(v) ? v : {};
  const tipo = typeof o.class_type === "string" ? ` (${o.class_type})` : "";
  const errs = Array.isArray(o.errors) ? o.errors : [];
  const msgs = errs.map((e) => (esObjeto(e) ? [e.message, e.details].filter((x) => typeof x === "string" && x).join(": ") : "")).filter(Boolean);
  return `nodo ${id}${tipo}: ${msgs.join("; ") || "error de validación"}`;
}

function errorEjecucion(nodo: unknown, tipo: unknown, mensaje: unknown): Error {
  const n = nodo !== undefined && nodo !== null ? `nodo ${String(nodo)}${typeof tipo === "string" ? ` (${tipo})` : ""}` : "ComfyUI";
  return new Error(`Error de ejecución en ${n}: ${typeof mensaje === "string" && mensaje ? mensaje : "sin detalle"}.`);
}

type Ref = { filename: string; subfolder: string; type: string };
function recogerRefs(salidas: unknown): Ref[] {
  const out: Ref[] = [];
  if (!esObjeto(salidas)) return out;
  for (const nodo of Object.values(salidas)) {
    if (!esObjeto(nodo)) continue;
    for (const clave of ["images", "gifs", "videos"]) {
      const lista = nodo[clave];
      if (!Array.isArray(lista)) continue;
      for (const it of lista) {
        if (!esObjeto(it) || typeof it.filename !== "string" || !it.filename) continue;
        out.push({ filename: it.filename, subfolder: typeof it.subfolder === "string" ? it.subfolder : "", type: typeof it.type === "string" ? it.type : "output" });
      }
    }
  }
  return out;
}
/** Un nombre o subcarpeta hostil (separadores, «..», absolutas, caracteres de control) nunca se usa. */
function seguro(filename: string, subfolder: string): boolean {
  if (/[\\/\0-\x1f]/.test(filename) || filename === ".." || filename === ".") return false;
  if (subfolder && (/[\0-\x1f]/.test(subfolder) || subfolder.startsWith("/") || subfolder.startsWith("\\") || /^[A-Za-z]:/.test(subfolder) || subfolder.split(/[\\/]/).includes(".."))) return false;
  return true;
}

async function leerLimitado(r: Response, max: number): Promise<Uint8Array> {
  const cl = Number(r.headers.get("content-length"));
  if (Number.isFinite(cl) && cl > max) throw new Error("Una salida de ComfyUI supera el tamaño máximo permitido.");
  if (!r.body) return new Uint8Array(await r.arrayBuffer());
  const trozos: Uint8Array[] = [];
  let total = 0;
  const lector = r.body.getReader();
  for (;;) {
    const { done, value } = await lector.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) { await lector.cancel().catch(() => undefined); throw new Error("Una salida de ComfyUI supera el tamaño máximo permitido."); }
    trozos.push(value);
  }
  const res = new Uint8Array(total);
  let o = 0;
  for (const t of trozos) { res.set(t, o); o += t.byteLength; }
  return res;
}

export function clienteComfy(url: string, f: typeof fetch = fetch, ajustes: AjustesComfy = {}): ClienteComfy {
  const b = base(url);
  const sondeoMs = ajustes.sondeoMs ?? 700;
  const maxSalida = ajustes.maxSalidaBytes ?? MAX_SALIDA;
  const maxEntrada = ajustes.maxEntradaBytes ?? MAX_ENTRADA;
  const usarWs = (ajustes.ws ?? true) && f === fetch && typeof (globalThis as { WebSocket?: unknown }).WebSocket === "function";
  const req = (ruta: string, init: RequestInit, senal: AbortSignal) => f(`${b}${ruta}`, { ...init, redirect: "error", signal: senal });

  return {
    async ejecutar(grafoEntrada, opciones) {
      const { senal, progreso } = opciones;
      validarGrafo(grafoEntrada, { bytes: ajustes.maxGrafoBytes, nodos: ajustes.maxNodos });
      if (senal.aborted) throw new Error("Ejecución cancelada.");
      const grafo = structuredClone(grafoEntrada) as Record<string, { class_type: string; inputs: Record<string, unknown> }>;
      const limite = new AbortController();
      const tiempoMax = opciones.tiempoMaxMs ?? TIEMPO_MAX_DEFECTO;
      let agotado = false;
      const temporizador = setTimeout(() => { agotado = true; limite.abort(); }, tiempoMax);
      const s = conSenales(senal, limite.signal);
      const clientId = randomUUID();
      let promptId: string | null = null;
      let ws: WebSocket | null = null;
      let wsError: Error | null = null;
      let wsFraccion: number | null = null;
      let wsEtapa: string | undefined;
      const parar = (): Error => (agotado ? new Error(`Tiempo máximo agotado (${Math.round(tiempoMax / 1000)} s) esperando a ComfyUI.`) : new Error("Ejecución cancelada."));

      /** Libera a ComfyUI: interrumpe si está en curso o quita de la cola. Nunca lanza. */
      const cancelarRemoto = async () => {
        if (!promptId) return;
        const id = promptId;
        const corta = AbortSignal.timeout(5000);
        try {
          const cola = await estadoCola(url, f, corta).catch(() => null);
          if (cola?.enCurso.includes(id)) {
            await req("/interrupt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt_id: id }) }, corta);
          } else {
            await req("/queue", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ delete: [id] }) }, corta);
          }
        } catch { /* mejor esfuerzo */ }
      };

      try {
        // 1) Entradas
        const entradas = opciones.entradas ?? [];
        const reemplazos = new Map<string, string>();
        for (let i = 0; i < entradas.length; i++) {
          const e = entradas[i];
          progreso(null, `Subiendo entrada ${i + 1} de ${entradas.length}`);
          const datos = await readFile(e.ruta);
          if (datos.byteLength > maxEntrada) throw new Error(`La entrada «${e.nombre}» es demasiado grande.`);
          const fd = new FormData();
          const nombreSubida = `${randomUUID().slice(0, 8)}-${e.nombre.replace(/[^A-Za-z0-9._-]/g, "_").slice(-80) || "entrada"}`;
          fd.append("image", new Blob([datos]), nombreSubida);
          fd.append("subfolder", SUBCARPETA_COMFY);
          fd.append("type", "input");
          fd.append("overwrite", "true");
          const r = await req("/upload/image", { method: "POST", body: fd }, s);
          if (!r.ok) throw new Error(`No se pudo subir «${e.nombre}» a ComfyUI (${r.status}).`);
          const j = await json(r);
          const nombre = esObjeto(j) && typeof j.name === "string" ? j.name : nombreSubida;
          const sub = esObjeto(j) && typeof j.subfolder === "string" ? j.subfolder : SUBCARPETA_COMFY;
          reemplazos.set(e.nombre, sub ? `${sub}/${nombre}` : nombre);
        }
        if (reemplazos.size) {
          for (const n of Object.values(grafo)) {
            for (const [k, v] of Object.entries(n.inputs)) if (typeof v === "string" && reemplazos.has(v)) n.inputs[k] = reemplazos.get(v);
          }
        }

        // 2) WebSocket (opcional, mejora el progreso)
        if (usarWs) {
          try {
            const sock = new WebSocket(`${b.replace(/^http/, "ws")}/ws?clientId=${clientId}`);
            ws = sock;
            sock.onmessage = (ev: MessageEvent) => {
              if (typeof ev.data !== "string") return;
              let m: unknown;
              try { m = JSON.parse(ev.data); } catch { return; }
              if (!esObjeto(m) || !esObjeto(m.data)) return;
              const d = m.data;
              if (promptId && typeof d.prompt_id === "string" && d.prompt_id !== promptId) return;
              if (m.type === "progress" && typeof d.value === "number" && typeof d.max === "number" && d.max > 0) {
                wsFraccion = Math.min(1, Math.max(0, d.value / d.max));
                wsEtapa = `Ejecutando${d.node ? ` nodo ${String(d.node)}` : ""} (${d.value}/${d.max})`;
                progreso(wsFraccion, wsEtapa);
              } else if (m.type === "executing" && d.node) {
                wsEtapa = `Ejecutando nodo ${String(d.node)}`;
                progreso(wsFraccion, wsEtapa);
              } else if (m.type === "execution_error") {
                wsError = errorEjecucion(d.node_id, d.node_type, d.exception_message);
              }
            };
            sock.onerror = () => undefined;
            await new Promise<void>((ok) => {
              const t = setTimeout(ok, 1500);
              sock.onopen = () => { clearTimeout(t); ok(); };
              sock.onclose = () => { clearTimeout(t); ok(); };
            });
          } catch { ws = null; }
        }

        // 3) Envío
        progreso(null, "Enviando a ComfyUI");
        const rp = await req("/prompt", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt: grafo, client_id: clientId }) }, s);
        const jp = await json(rp);
        if (!rp.ok) {
          const o = esObjeto(jp) ? jp : {};
          const ne = esObjeto(o.node_errors) ? o.node_errors : {};
          const nodos = Object.entries(ne).map(([id, v]) => describirNodoError(id, v));
          const gen = esObjeto(o.error) ? [o.error.message, o.error.details].filter((x) => typeof x === "string" && x).join(": ") : "";
          throw new Error(`ComfyUI rechazó el grafo${nodos.length ? ` — ${nodos.join(" | ")}` : gen ? ` — ${gen}` : ` (HTTP ${rp.status})`}.`);
        }
        const id = esObjeto(jp) && typeof jp.prompt_id === "string" ? jp.prompt_id : null;
        if (!id) throw new Error("ComfyUI no devolvió un prompt_id.");
        promptId = id;
        progreso(null, "En cola");

        // 4) Espera (sondeo de respaldo siempre activo)
        let entrada: Record<string, unknown> | null = null;
        for (;;) {
          if (s.aborted) throw parar();
          if (wsError) throw wsError;
          const rh = await req(`/history/${encodeURIComponent(id)}`, {}, s);
          if (rh.ok) {
            const h = await json(rh);
            const e = esObjeto(h) ? h[id] : undefined;
            if (esObjeto(e)) {
              const st = esObjeto(e.status) ? e.status : {};
              if (st.status_str === "error") {
                let det: Error | null = null;
                for (const m of Array.isArray(st.messages) ? st.messages : []) {
                  if (Array.isArray(m) && m[0] === "execution_error" && esObjeto(m[1])) det = errorEjecucion(m[1].node_id, m[1].node_type, m[1].exception_message);
                }
                throw det ?? new Error("Error de ejecución en ComfyUI (sin detalle).");
              }
              if (st.completed === true || st.status_str === "success" || (esObjeto(e.outputs) && st.completed !== false && Object.keys(e.outputs).length > 0)) { entrada = e; break; }
            }
          }
          try {
            const cola = await estadoCola(url, f, s);
            const pos = cola.pendientes.indexOf(id);
            if (pos >= 0) progreso(null, `En cola (${pos + 1})`);
            else if (cola.enCurso.includes(id)) progreso(wsFraccion, wsEtapa ?? "Ejecutando");
          } catch (err) { if (s.aborted) throw parar(); void err; }
          await new Promise<void>((ok) => {
            const t = setTimeout(ok, sondeoMs);
            s.addEventListener("abort", () => { clearTimeout(t); ok(); }, { once: true });
          });
        }

        // 5) Salidas
        progreso(0.95, "Descargando resultados");
        const refs = recogerRefs(entrada.outputs).filter((x) => seguro(x.filename, x.subfolder));
        if (refs.length === 0) throw new Error("ComfyUI terminó pero no devolvió ninguna imagen ni vídeo.");
        const salidas: SalidaComfy[] = [];
        for (const ref of refs) {
          const q = new URLSearchParams({ filename: ref.filename, subfolder: ref.subfolder, type: ref.type });
          const rv = await req(`/view?${q.toString()}`, {}, s);
          if (!rv.ok) throw new Error(`No se pudo descargar «${ref.filename}» de ComfyUI (${rv.status}).`);
          const datos = await leerLimitado(rv, maxSalida);
          salidas.push({ nombre: ref.filename, mime: mimePorExtension(ref.filename), datos });
        }
        progreso(1, "Completado");
        return salidas;
      } catch (err) {
        if (s.aborted) {
          await cancelarRemoto();
          throw parar();
        }
        throw err;
      } finally {
        clearTimeout(temporizador);
        try { (ws as WebSocket | null)?.close(); } catch { /* ya cerrado */ }
      }
    },
  };
}
