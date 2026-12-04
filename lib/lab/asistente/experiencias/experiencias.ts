// Experiencias del asistente: lo que REALMENTE pasó en los trabajos terminados de cada usuario (medido, no inferido).
// Qué hace: al terminar un trabajo (completado/fallido) se registra de forma estructurada su tipo, modelo y LoRA, parámetros relevantes,
// motor, duración (de las marcas de la cola), informe de calidad (si existe), error y —solo si el sistema lo midió— la solución
// («se resolvió reintentando: completó en el intento N»). Cada experiencia crea además un recuerdo CONFIRMADO de origen «experiencia» en la
// memoria del usuario (se ve, se desactiva y se borra en la pantalla de memoria). Lo que el motor no reporta (consumo de VRAM/energía real)
// queda en null: nunca se inventa. Idempotente por `trabajoId` (reintento: la misma experiencia pasa de «fallido» a «completado»).
// Aislamiento: por `ownerId`; lo ajeno responde 404. Puro salvo el almacén y la memoria inyectados; el cableado a la cola está en
// app/paginas/asistente-comun.ts (suscripción a trabajos + reconciliación al consultar).
import type { Almacen, Fila } from "../../app/nucleo/almacen.ts";
import { crearBM25, tokenizar } from "../conocimiento/texto.ts";
import type { ActorMemoria, Memoria, TipoRecuerdo } from "../memoria/memoria.ts";
import { ErrorMemoria } from "../memoria/memoria.ts";

export type CalidadExperiencia = { accion: string; motivo: string; medidos: { etiqueta: string; puntuacion: number }[]; intentos: number };
export type Experiencia = Fila & {
  ownerId: string; trabajoId: string; tipoTrabajo: string; titulo: string; resultado: "completado" | "fallido"; motor: string;
  modelo: string | null; loras: string[]; parametros: Record<string, string | number | boolean | (string | number | boolean)[]>;
  duracionMs: number | null; consumo: null; calidad: CalidadExperiencia | null;
  error: string | null; errorPrevio: string | null; solucion: string | null; intentos: number;
  terminadoEn: string | null; registradoEn: string; memoriaId: string | null;
};
/** Lo mínimo que se necesita de un trabajo de la cola (forma de TrabajoFila). */
export type TrabajoTerminado = { id: string; ownerId: string; tipo: string; titulo: string; parametros: unknown; estado: string; mensaje: string | null; intentos: number; iniciadoEn: string | null; terminadoEn: string | null };

const PARAMS_ESCALARES = ["estilo", "calidad", "aspecto", "pasos", "cfg", "duracion", "fps", "memoria", "ancho", "alto", "escenas", "negativo", "prompt", "perfil", "motor"];
const escalar = (v: unknown): v is string | number | boolean => typeof v === "string" || (typeof v === "number" && Number.isFinite(v)) || typeof v === "boolean";
const nombreDe = (x: unknown): string | null => {
  if (typeof x === "string") return x.slice(0, 120);
  if (x && typeof x === "object") { const o = x as Record<string, unknown>; for (const k of ["nombre", "name", "id"]) if (typeof o[k] === "string") return (o[k] as string).slice(0, 120); }
  return null;
};

/** Parámetros relevantes y SEGUROS del trabajo (escalares acotados; sin rutas ni referencias a archivos). */
export function parametrosRelevantes(p: unknown): { parametros: Experiencia["parametros"]; modelo: string | null; loras: string[] } {
  const o = p && typeof p === "object" && !Array.isArray(p) ? (p as Record<string, unknown>) : {};
  const parametros: Experiencia["parametros"] = {};
  for (const k of PARAMS_ESCALARES) {
    const v = o[k];
    if (typeof v === "string") parametros[k] = v.slice(0, k === "prompt" || k === "negativo" ? 300 : 80);
    else if (escalar(v)) parametros[k] = v;
  }
  if (Array.isArray(o.semillas) && o.semillas.length <= 10 && o.semillas.every(escalar)) parametros.semillas = o.semillas as number[];
  if (Array.isArray(o.referencias)) parametros.referencias = o.referencias.length;
  const modelo = nombreDe(o.modeloId) ?? nombreDe(o.modelo) ?? nombreDe(o.checkpoint) ?? null;
  const loras = (Array.isArray(o.loras) ? o.loras : []).map(nombreDe).filter((x): x is string => !!x).slice(0, 10);
  return { parametros, modelo, loras };
}

export const formatearDuracion = (ms: number | null): string => (ms === null ? "duración no medida" : ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`);
const duracion = (t: TrabajoTerminado): number | null => {
  if (!t.iniciadoEn || !t.terminadoEn) return null;
  const d = Date.parse(t.terminadoEn) - Date.parse(t.iniciadoEn);
  return Number.isFinite(d) && d >= 0 ? d : null;
};

function textoRecuerdo(e: Omit<Experiencia, "id" | "memoriaId">): { tipo: TipoRecuerdo; texto: string } {
  const modelo = e.modelo ? ` con ${e.modelo}${e.loras.length ? ` + LoRA ${e.loras.join(", ")}` : ""}` : "";
  const p = e.parametros;
  const ajustes = ["estilo", "calidad", "aspecto", "pasos", "cfg", "duracion", "fps"].filter((k) => p[k] !== undefined).map((k) => `${k} ${p[k]}`).join(", ");
  if (e.resultado === "fallido") return { tipo: "error-solucion", texto: `Trabajo «${e.tipoTrabajo}» falló tras ${formatearDuracion(e.duracionMs)} en ${e.motor}${modelo}${ajustes ? ` (${ajustes})` : ""}: ${e.error ?? "sin mensaje de error"}.` };
  const q = e.calidad ? ` Informe de calidad: ${e.calidad.accion}.` : "";
  const sol = e.solucion ? ` ${e.solucion}.` : "";
  return { tipo: e.solucion ? "error-solucion" : "configuracion", texto: `Trabajo «${e.tipoTrabajo}» completado en ${formatearDuracion(e.duracionMs)} con ${e.motor}${modelo}${ajustes ? ` (${ajustes})` : ""}.${q}${sol}` };
}

export function crearExperiencias(deps: { almacen: Almacen<Experiencia>; memoria: Memoria; ahora?: () => Date }) {
  const { almacen, memoria } = deps;
  const ahora = () => (deps.ahora ?? (() => new Date()))().toISOString();
  let cola: Promise<unknown> = Promise.resolve();
  const serie = <T>(f: () => Promise<T>): Promise<T> => { const r = cola.then(f, f); cola = r.catch(() => undefined); return r; };
  const suyas = async (a: ActorMemoria) => (await almacen.list()).filter((e) => e.ownerId === a.id);

  return {
    /** Registra (o actualiza) la experiencia de un trabajo TERMINADO. Devuelve null si el trabajo no está en estado completado/fallido. */
    registrar(t: TrabajoTerminado, extra: { motor: string; calidad?: CalidadExperiencia | null }): Promise<Experiencia | null> {
      if (t.estado !== "completado" && t.estado !== "fallido") return Promise.resolve(null);
      return serie(async () => {
        const previa = (await almacen.list()).find((e) => e.trabajoId === t.id && e.ownerId === t.ownerId) ?? null;
        const { parametros, modelo, loras } = parametrosRelevantes(t.parametros);
        const resultado = t.estado as "completado" | "fallido";
        const error = resultado === "fallido" ? (t.mensaje ?? "").slice(0, 400) || null : null;
        const errorPrevio = previa?.resultado === "fallido" ? previa.error : previa?.errorPrevio ?? null;
        const solucion = resultado === "completado" && (errorPrevio || t.intentos > 1) ? `Se resolvió reintentando: completó en el intento ${Math.max(t.intentos, 1)}${errorPrevio ? ` tras el error «${errorPrevio.slice(0, 120)}»` : ""}` : null;
        const base: Omit<Experiencia, "id" | "memoriaId"> = {
          ownerId: t.ownerId, trabajoId: t.id, tipoTrabajo: t.tipo, titulo: t.titulo.slice(0, 80), resultado, motor: extra.motor, modelo, loras, parametros,
          duracionMs: duracion(t), consumo: null, calidad: extra.calidad ?? null, error, errorPrevio, solucion, intentos: t.intentos, terminadoEn: t.terminadoEn, registradoEn: previa?.registradoEn ?? ahora(),
        };
        const a = { id: t.ownerId };
        const { tipo, texto } = textoRecuerdo(base);
        const refs = [{ tipo: "trabajo" as const, id: t.id }, ...(modelo ? [{ tipo: "modelo" as const, id: modelo.replace(/[^\w.@:/-]/g, "_").slice(0, 120) }] : [])];
        if (previa) {
          const e = (await almacen.update(previa.id, base))!;
          if (e.memoriaId) {
            const mem = await memoria.obtener(a, e.memoriaId).catch(() => null);
            if (mem) await memoria.editarMedido(a, e.memoriaId, { tipo, texto });
          }
          return e;
        }
        const e = await almacen.insert({ ...base, memoriaId: null });
        try {
          const m = await memoria.crearDeExperiencia(a, { tipo, texto, referencias: refs, experienciaId: e.id });
          return (await almacen.update(e.id, { memoriaId: m.id }))!;
        } catch (x) { if (x instanceof ErrorMemoria) return e; throw x; } // memoria llena: la experiencia estructurada se conserva igual
      });
    },
    existePara: async (ownerId: string, trabajoId: string) => (await almacen.list()).some((e) => e.ownerId === ownerId && e.trabajoId === trabajoId),
    async listar(a: ActorMemoria, limite = 100): Promise<Experiencia[]> { return (await suyas(a)).sort((x, y) => y.registradoEn.localeCompare(x.registradoEn)).slice(0, limite); },
    async obtener(a: ActorMemoria, id: string): Promise<Experiencia> {
      const e = typeof id === "string" && /^[\w-]{1,80}$/.test(id) ? await almacen.get(id) : null;
      if (!e || e.ownerId !== a.id) throw new ErrorMemoria(404, "Experiencia no encontrada.");
      return e;
    },
    eliminar: (a: ActorMemoria, id: string) => serie(async () => { const e = await (async () => { const x = typeof id === "string" && /^[\w-]{1,80}$/.test(id) ? await almacen.get(id) : null; if (!x || x.ownerId !== a.id) throw new ErrorMemoria(404, "Experiencia no encontrada."); return x; })(); await almacen.remove(e.id); return e; }),
    eliminarDeUsuario: (ownerId: string) => serie(async () => { let n = 0; for (const e of await almacen.list()) if (e.ownerId === ownerId) { await almacen.remove(e.id); n++; } return n; }),
    /** Experiencias parecidas a una consulta (solo las del usuario y cuyo recuerdo asociado siga ACTIVO), con estadísticas medidas. */
    async similares(a: ActorMemoria, consulta: string, opc: { tipo?: string; limite?: number } = {}) {
      const activos = new Set((await memoria.listar(a, { origen: "experiencia", activo: true })).map((m) => m.experienciaId));
      let l = (await suyas(a)).filter((e) => !e.memoriaId || activos.has(e.id));
      if (opc.tipo) l = l.filter((e) => e.tipoTrabajo === opc.tipo);
      const q = tokenizar(consulta);
      const texto = (e: Experiencia) => [e.tipoTrabajo, e.titulo, e.modelo ?? "", ...e.loras, e.error ?? "", e.errorPrevio ?? "", e.solucion ?? "", ...Object.entries(e.parametros).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join(" ") : v}`)].join(" ");
      const limite = Math.max(1, Math.min(opc.limite ?? 5, 10));
      const orden = q.length ? new Map(crearBM25(l.map((e) => ({ id: e.id, tokens: tokenizar(texto(e)) }))).buscar(q, 50).map((x, i) => [x.id, i])) : new Map(l.sort((x, y) => y.registradoEn.localeCompare(x.registradoEn)).map((e, i) => [e.id, i]));
      const hallados = l.filter((e) => orden.has(e.id)).sort((x, y) => orden.get(x.id)! - orden.get(y.id)!);
      const ok = hallados.filter((e) => e.resultado === "completado"), dur = ok.map((e) => e.duracionMs).filter((d): d is number => d !== null).sort((x, y) => x - y);
      return {
        coincidencias: hallados.length, completados: ok.length, fallidos: hallados.length - ok.length,
        duracionMedianaMs: dur.length ? dur[Math.floor(dur.length / 2)] : null,
        experiencias: hallados.slice(0, limite).map((e) => ({ id: e.id, tipo: e.tipoTrabajo, resultado: e.resultado, motor: e.motor, modelo: e.modelo, loras: e.loras, parametros: e.parametros, duracion: formatearDuracion(e.duracionMs), calidad: e.calidad, error: e.error ?? e.errorPrevio, solucion: e.solucion, consumo: "no medido" })),
      };
    },
  };
}
export type Experiencias = ReturnType<typeof crearExperiencias>;
