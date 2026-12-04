// MOTOR de auditoría REANUDABLE: cola de casos por modelo (fase «rápida» = carga + 1 inferencia mínima; fase «calidad» solo si la rápida
// pasó y aporta información), estado persistido tras CADA caso (resultados.jsonl de solo añadir + indice.json atómico), reanudación desde
// el último punto, un fallo no detiene el resto, invalidación por HUELLA (SHA-256 del modelo + hash del workflow + versión del motor +
// configuración relevante) y no repetición de resultados válidos. Las métricas aquí son OBJETIVAS (tiempos, RAM/VRAM, resolución, fps,
// errores, estabilidad); la evaluación visual la hace una persona o Codex con la hoja de evaluacion.ts.
// Los ejecutores (ComfyUI, Ollama) son enchufables; los casos secuenciales (una GPU). Política de fallos: los deterministas (oom,
// incompatible, no-disponible, otro) NO se repiten con la misma huella salvo `reintentarFallos`; los transitorios (conexión, tiempo,
// cancelado) sí se reintentan al reanudar.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { casoAplica, type DefCaso, type DefFase, type Fase } from "./casos.ts";
import { analizarEvidencia } from "./evidencia.ts";
import type { EjecutorCaso, ErrorCaso, ModeloAuditable, ResultadoEjecucion } from "./ejecutores.ts";
import { anadirJsonl, escribirJsonAtomico, leerJson, leerJsonl } from "./fsutil.ts";
import { canonico, hashTexto, hashWorkflow, huellaCaso } from "./huella.ts";
import { Muestreador, type ResumenRecursos, type Sensor } from "./metricas.ts";
import { VERSION_MOTOR } from "./tipos.ts";

export type Tarea = { modelo: ModeloAuditable; caso: DefCaso; fase: Fase };
export type EstadoResultado = "ok" | "fallo" | "no-aplicable" | "omitido";
export type MetricasCaso = {
  repeticionesPedidas: number;
  repeticionesOk: number;
  tiempoTotalMs: number[];
  tiempoCargaMs: number | null;
  tiempoCargaOrigen: "estimado-primera-vs-siguientes" | "informado-por-el-motor" | null;
  tiempoGeneracionMs: number | null;
  tiempoLiberacionMs: number | null;
  vramLibreTrasLiberarMB: number | null;
  estabilidad: { exitos: number; intentos: number; mediaMs: number | null; desviacionMs: number | null };
  resolucion: { ancho: number; alto: number } | null;
  fps: number | null;
  fotogramas: number | null;
  duracionS: number | null;
  tokensPorSegundo: number | null;
  dimEmbedding: number | null;
  recursos: ResumenRecursos;
  hashesSalida: string[];
  salidasIguales: boolean | null;
};
export type RegistroResultado = {
  evento: "resultado";
  clave: string;
  modeloId: string;
  modeloNombre: string;
  casoId: string;
  funcion: string;
  fase: Fase;
  huella: string;
  estado: EstadoResultado;
  motivo: string | null;
  error: ErrorCaso | null;
  inicio: string;
  fin: string;
  metricas: MetricasCaso | null;
  carpetaEvidencia: string | null;
  evidencias: string[];
  optimizaciones: string[];
  versionMotor: string;
  /** Siempre null aquí: la evaluación visual va aparte (evaluacion.ts). */
  evaluacionVisual: null;
};
type FilaIndice = { huella: string; estado: EstadoResultado; tipoError: string | null; fin: string };
type Indice = { version: 1; resultados: Record<string, FilaIndice> };

export type EventoMotor =
  | { tipo: "inicio"; clave: string; modelo: string; caso: string; fase: Fase }
  | { tipo: "fin"; clave: string; estado: EstadoResultado; reutilizado: false }
  | { tipo: "reutilizado"; clave: string }
  | { tipo: "omitido"; clave: string; motivo: string };

export type OpcionesMotor = {
  salida: string;
  ejecutores: Partial<Record<"comfyui" | "ollama", EjecutorCaso>>;
  /** id de referencia → ruta local (de referencias.ts). */
  referencias?: Record<string, string>;
  sensores?: Sensor[];
  intervaloMuestreoMs?: number;
  carpetaWorkflows?: string;
  reintentarFallos?: boolean;
  /** Hash de la configuración que afecta a los resultados (se mezcla en la huella). */
  configRelevante?: unknown;
  onEvento?: (e: EventoMotor) => void;
  ahora?: () => Date;
};
export type ResumenEjecucion = { ejecutados: number; reutilizados: number; fallidos: number; noAplicables: number; omitidos: number; claves: string[] };

const TRANSITORIOS = new Set(["conexion", "timeout", "cancelado"]);
export const claveCaso = (modeloId: string, casoId: string, fase: Fase): string => `${modeloId}|${casoId}|${fase}`;
const seguro = (s: string): string => `${s.replace(/[^\w.-]+/g, "_").slice(0, 60)}-${createHash("sha256").update(s).digest("hex").slice(0, 6)}`;
const media = (v: number[]): number | null => (v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : null);

export const rutasMotor = (salida: string) => ({ carpeta: join(salida, "probar"), jsonl: join(salida, "probar", "resultados.jsonl"), indice: join(salida, "probar", "indice.json") });

/** Último resultado por clave (lee el JSONL; tolera una última línea cortada). */
export async function cargarResultados(salida: string): Promise<Map<string, RegistroResultado>> {
  const m = new Map<string, RegistroResultado>();
  for (const l of await leerJsonl<{ evento?: string }>(rutasMotor(salida).jsonl)) if (l.evento === "resultado") m.set((l as RegistroResultado).clave, l as RegistroResultado);
  return m;
}

export function crearMotor(o: OpcionesMotor) {
  const rutas = rutasMotor(o.salida);
  const ahora = o.ahora ?? (() => new Date());
  const evento = (e: EventoMotor) => o.onEvento?.(e);

  async function cargarIndice(): Promise<Indice> {
    const ind = await leerJson<Indice | null>(rutas.indice, null);
    if (ind?.version === 1 && ind.resultados) return ind;
    const rec: Indice = { version: 1, resultados: {} }; // se reconstruye desde el JSONL (índice ausente o corrupto)
    for (const [k, r] of await cargarResultados(o.salida)) rec.resultados[k] = { huella: r.huella, estado: r.estado, tipoError: r.error?.tipo ?? null, fin: r.fin };
    return rec;
  }

  function planificar(modelos: readonly ModeloAuditable[], casos: readonly DefCaso[], opc: { fase?: Fase | "ambas"; solo?: string } = {}): Tarea[] {
    const tareas: Tarea[] = [];
    for (const m of modelos) {
      if (opc.solo && m.id !== opc.solo && m.nombre !== opc.solo) continue;
      for (const c of casos) {
        if (c.motor !== m.motor || !m.funciones.includes(c.funcion) || !casoAplica(c, m)) continue;
        if (opc.fase !== "calidad") tareas.push({ modelo: m, caso: c, fase: "rapida" });
        if (opc.fase !== "rapida" && c.calidad) tareas.push({ modelo: m, caso: c, fase: "calidad" });
      }
    }
    return tareas;
  }

  async function resolverWorkflow(c: DefCaso, def: DefFase): Promise<Record<string, unknown> | null> {
    if (c.motor !== "comfyui") return null;
    if (def.workflow) return def.workflow;
    if (!o.carpetaWorkflows) return null;
    try { return JSON.parse(await readFile(join(o.carpetaWorkflows, `${c.id}.api.json`), "utf8")) as Record<string, unknown>; } catch { return null; }
  }

  async function ejecutar(tareas: readonly Tarea[], opc: { reanudar?: boolean; signal?: AbortSignal } = {}): Promise<ResumenEjecucion> {
    const idx = opc.reanudar === false ? ({ version: 1, resultados: {} } as Indice) : await cargarIndice();
    const resumen: ResumenEjecucion = { ejecutados: 0, reutilizados: 0, fallidos: 0, noAplicables: 0, omitidos: 0, claves: [] };
    const comparables = new Map<string, number>();
    for (const t of tareas) if (t.fase === "rapida") comparables.set(t.caso.id, (comparables.get(t.caso.id) ?? 0) + 1);
    const disponibles = new Map<string, { ok: boolean; motivo: string | null }>();

    for (const t of tareas) {
      if (opc.signal?.aborted) break;
      const { modelo, caso, fase } = t;
      const clave = claveCaso(modelo.id, caso.id, fase);
      const def = (fase === "rapida" ? caso.rapida : caso.calidad)!;
      const workflow = await resolverWorkflow(caso, def);
      const base = modelo.baseNombreMotor ?? "";
      const cuerpoHuella = caso.motor === "ollama" ? def.ollama : workflow;
      const huella = huellaCaso({
        sha256Modelo: modelo.identidad ?? `sin-hash:${modelo.nombre}`, hashWorkflow: cuerpoHuella ? hashWorkflow(cuerpoHuella) : hashTexto("sin-workflow"),
        config: { fase, parametros: def.parametros, repeticiones: def.repeticiones, base, ref: caso.referencias, extra: o.configRelevante ?? null },
      });
      const previo = idx.resultados[clave];
      if (previo && previo.huella === huella && (previo.estado === "ok" || previo.estado === "no-aplicable" || previo.estado === "omitido"
        || (previo.estado === "fallo" && !o.reintentarFallos && !TRANSITORIOS.has(previo.tipoError ?? "")))) {
        resumen.reutilizados++; evento({ tipo: "reutilizado", clave }); continue;
      }
      const inicio = ahora().toISOString();
      const escribir = async (r: Omit<RegistroResultado, "evento" | "clave" | "modeloId" | "modeloNombre" | "casoId" | "funcion" | "fase" | "huella" | "inicio" | "fin" | "versionMotor" | "evaluacionVisual">): Promise<void> => {
        const reg: RegistroResultado = { evento: "resultado", clave, modeloId: modelo.id, modeloNombre: modelo.nombre, casoId: caso.id, funcion: caso.funcion, fase, huella, inicio, fin: ahora().toISOString(), versionMotor: VERSION_MOTOR, evaluacionVisual: null, ...r };
        await anadirJsonl(rutas.jsonl, reg);
        idx.resultados[clave] = { huella, estado: reg.estado, tipoError: reg.error?.tipo ?? null, fin: reg.fin };
        await escribirJsonAtomico(rutas.indice, idx);
        evento({ tipo: "fin", clave, estado: reg.estado, reutilizado: false });
        resumen.claves.push(clave);
        if (reg.estado === "fallo") resumen.fallidos++; else if (reg.estado === "no-aplicable") resumen.noAplicables++; else if (reg.estado === "omitido") resumen.omitidos++; else resumen.ejecutados++;
      };
      const vacio = { motivo: null, error: null, metricas: null, carpetaEvidencia: null, evidencias: [] as string[], optimizaciones: [] as string[] };

      if (caso.motor === "comfyui" && !workflow) {
        await escribir({ ...vacio, estado: "no-aplicable", motivo: `Sin workflow comparable para «${caso.id}» (aporta ${caso.id}.api.json en la carpeta de workflows).` }); continue;
      }
      if (fase === "calidad") {
        const rap = idx.resultados[claveCaso(modelo.id, caso.id, "rapida")];
        if (!rap || rap.estado !== "ok") { await escribir({ ...vacio, estado: "omitido", motivo: "La fase rápida no pasó: no se ejecuta la de calidad." }); continue; }
        if (!caso.calidadSiempre && (comparables.get(caso.id) ?? 0) < 2) { await escribir({ ...vacio, estado: "omitido", motivo: "No hay otro modelo comparable en esta función y el caso no pide calidad individual: no aportaría información." }); continue; }
      }
      const ej = o.ejecutores[caso.motor];
      if (!ej) { await escribir({ ...vacio, estado: "fallo", error: { tipo: "no-disponible", mensaje: `No hay ejecutor para ${caso.motor}.` } }); continue; }
      if (!disponibles.has(caso.motor)) disponibles.set(caso.motor, await ej.disponible());
      const disp = disponibles.get(caso.motor)!;
      if (!disp.ok) { await escribir({ ...vacio, estado: "fallo", error: { tipo: "conexion", mensaje: disp.motivo ?? "Motor no disponible." } }); continue; }

      await anadirJsonl(rutas.jsonl, { evento: "inicio", clave, huella, inicio });
      evento({ tipo: "inicio", clave, modelo: modelo.nombre, caso: caso.id, fase });
      const carpetaEvidencia = join(rutas.carpeta, "evidencia", seguro(modelo.id), `${caso.id}-${fase}`);
      const mu = new Muestreador(o.sensores ?? [], o.intervaloMuestreoMs ?? 500);
      try {
        mu.iniciar();
        const reps: ResultadoEjecucion[] = [];
        for (let r = 1; r <= def.repeticiones; r++) {
          const res = await ej.ejecutar({ modelo, caso, fase, def, workflow, repeticion: r, referencias: o.referencias ?? {}, carpetaEvidencia, ...(opc.signal ? { signal: opc.signal } : {}) });
          reps.push(res);
          if (!res.ok && !(TRANSITORIOS.has(res.error?.tipo ?? "") && r < def.repeticiones)) break;
        }
        const lib = await ej.liberar(modelo).catch((e: Error) => ({ ok: false, ms: null, vramLibreMB: null, detalle: e.message }));
        const recursos = await mu.detener();
        const oks = reps.filter((r) => r.ok);
        const primerFallo = reps.find((r) => !r.ok);
        const totales = reps.map((r) => r.tiemposMs.total);
        const okMs = oks.map((r) => r.tiemposMs.total);
        const informadaCarga = oks.find((r) => r.tiemposMs.cargaMotor !== null)?.tiemposMs.cargaMotor ?? null;
        const carga = informadaCarga ?? (oks.length > 1 && okMs[0] - Math.min(...okMs.slice(1)) > 0 ? okMs[0] - Math.min(...okMs.slice(1)) : null);
        const evid = oks.flatMap((r) => r.evidencias);
        const info = evid.length ? await analizarEvidencia(evid[0]) : null;
        const hashes: string[] = [];
        for (const r of oks) if (r.evidencias[0]) hashes.push(createHash("sha256").update(await readFile(r.evidencias[0])).digest("hex"));
        const m = media(okMs);
        const desv = okMs.length > 1 && m !== null ? Math.round(Math.sqrt(okMs.reduce((a, b) => a + (b - m) ** 2, 0) / okMs.length)) : okMs.length === 1 ? 0 : null;
        const gen = oks.map((r) => r.tiemposMs.generacion).filter((x): x is number => x !== null);
        const metricas: MetricasCaso = {
          repeticionesPedidas: def.repeticiones, repeticionesOk: oks.length, tiempoTotalMs: totales,
          tiempoCargaMs: carga, tiempoCargaOrigen: carga === null ? null : informadaCarga !== null ? "informado-por-el-motor" : "estimado-primera-vs-siguientes",
          tiempoGeneracionMs: gen.length ? media(gen) : (oks.length > 1 ? media(okMs.slice(1)) : m),
          tiempoLiberacionMs: lib.ms, vramLibreTrasLiberarMB: lib.vramLibreMB,
          estabilidad: { exitos: oks.length, intentos: reps.length, mediaMs: m, desviacionMs: desv },
          resolucion: info?.ancho && info.alto ? { ancho: info.ancho, alto: info.alto } : null, fps: info?.fps ?? null, fotogramas: info?.fotogramas ?? null, duracionS: info?.duracionS ?? null,
          tokensPorSegundo: oks.find((r) => r.salida.tokensPorSegundo)?.salida.tokensPorSegundo ?? null, dimEmbedding: oks.find((r) => r.salida.dimEmbedding)?.salida.dimEmbedding ?? null,
          recursos, hashesSalida: hashes, salidasIguales: hashes.length > 1 ? new Set(hashes).size === 1 : null,
        };
        const optim = [...new Set(reps.flatMap((r) => r.optimizaciones))];
        if (oks.length === 0 || (primerFallo && oks.length === 0)) await escribir({ estado: "fallo", motivo: primerFallo?.error?.mensaje ?? null, error: primerFallo?.error ?? { tipo: "otro", mensaje: "Sin resultado." }, metricas, carpetaEvidencia, evidencias: evid, optimizaciones: optim });
        else await escribir({ estado: "ok", motivo: oks.length < reps.length ? `${reps.length - oks.length} de ${reps.length} repeticiones fallaron (inestable).` : null, error: null, metricas, carpetaEvidencia, evidencias: evid, optimizaciones: optim });
      } catch (e) {
        await mu.detener().catch(() => undefined);
        await escribir({ ...vacio, estado: "fallo", error: { tipo: "otro", mensaje: (e as Error).message.slice(0, 600) } }); // un fallo no detiene el resto
      }
    }
    return resumen;
  }
  return { planificar, ejecutar, cargarIndice, rutas, canonico };
}
