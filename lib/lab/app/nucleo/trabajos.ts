// Aplicación de laboratorio — cola de generación REAL y persistente.
// Qué hace: guarda cada trabajo en disco, ejecuta uno a la vez (la GPU es compartida) con el ejecutor registrado para su
// tipo, publica el progreso y, tras un reinicio, reanuda: lo que estaba «ejecutando» vuelve a la cola (máx. 3 intentos) en el
// orden original (restoreQueueOrder de etapas/cola.ts). Un tipo cuyo ejecutor no está disponible (sin GPU, sin ComfyUI,
// sin modelo) NO se simula: queda «pendiente de validación» con el motivo, y se puede reintentar cuando el motor exista.
// Al integrarse en Codex: lib/queue/ ya tiene cola; este módulo aporta ejecutores y la reanudación (ver RELEVO).
import { mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { restoreQueueOrder } from "../../etapas/cola.ts";
import type { Almacen } from "./almacen.ts";

export type EstadoTrabajo = "en-cola" | "ejecutando" | "completado" | "fallido" | "cancelado" | "pendiente-validacion";
export type ArchivoSalida = { nombre: string; mime: string; bytes: number };
export type TrabajoFila = {
  id: string; ownerId: string; tipo: string; titulo: string; parametros: unknown;
  estado: EstadoTrabajo; progreso: number | null; etapa: string | null; mensaje: string | null;
  salidas: ArchivoSalida[]; intentos: number; queuedAt: string; iniciadoEn: string | null; terminadoEn: string | null;
  /** Id del elemento de «Mis generaciones» creado al completarse. */
  elementoId: string | null;
};
export type ContextoEjecucion = {
  senal: AbortSignal;
  /** Carpeta exclusiva del trabajo; las salidas se escriben aquí con nombres simples. */
  dir: string;
  progreso(fraccion: number | null, etapa?: string): void;
};
export type Ejecutor = {
  /** null si se puede ejecutar ahora; si no, el motivo en español (p. ej. «Necesita ComfyUI con un modelo de vídeo»). */
  disponible(): Promise<string | null>;
  /** Valida y normaliza parámetros antes de encolar; lanza Error con mensaje en español si no son válidos. */
  validar(parametros: unknown): unknown;
  ejecutar(t: TrabajoFila, c: ContextoEjecucion): Promise<ArchivoSalida[]>;
};
export type Actor = { id: string; rol: "admin" | "guest" };
export type EventoTrabajo = { id: string; ownerId: string; estado: EstadoTrabajo; progreso: number | null; etapa: string | null; mensaje: string | null };

export class ErrorTrabajo extends Error {
  codigo: "no_encontrado" | "invalido" | "estado";
  constructor(codigo: ErrorTrabajo["codigo"], mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorTrabajo"; }
}
const MAX_INTENTOS = 3;
const TERMINADOS: EstadoTrabajo[] = ["completado", "fallido", "cancelado"];

export function crearTrabajos(deps: {
  almacen: Almacen<TrabajoFila>;
  dirSalidas: string;
  ejecutores: Record<string, Ejecutor>;
  alCompletar?: (t: TrabajoFila) => Promise<string | null>;
  ahora?: () => Date;
  /** Guardián de recursos (nucleo/recursos.ts): null = empezar; texto = no se ejecuta («pendiente-validacion» con motivo). */
  recursos?: { antes(tipo: string, senal: AbortSignal, avisar: (etapa: string) => void): Promise<string | null> };
}) {
  const ahora = () => (deps.ahora ?? (() => new Date()))().toISOString();
  const oyentes = new Set<(e: EventoTrabajo) => void>();
  const controles = new Map<string, AbortController>();
  let corriendo = false;
  let detenido = false;
  let enCurso: Promise<void> = Promise.resolve();

  const dirDe = (t: Pick<TrabajoFila, "ownerId" | "id">) => join(resolve(deps.dirSalidas), t.ownerId, t.id);
  const publicar = (t: TrabajoFila) => { for (const f of oyentes) { try { f({ id: t.id, ownerId: t.ownerId, estado: t.estado, progreso: t.progreso, etapa: t.etapa, mensaje: t.mensaje }); } catch { /* un oyente roto no para la cola */ } } };
  async function actualizar(id: string, patch: Partial<TrabajoFila>) {
    const t = await deps.almacen.update(id, patch);
    if (t) publicar(t);
    return t;
  }
  async function propio(actor: Actor, id: string) {
    const t = await deps.almacen.get(id);
    if (!t || (t.ownerId !== actor.id && actor.rol !== "admin")) throw new ErrorTrabajo("no_encontrado", "Trabajo no encontrado.");
    return t;
  }

  // Si llega trabajo nuevo (encolar/reintentar) mientras el bucle hace su última vuelta, esa vuelta pudo leer la lista
  // antes del cambio: `otraVuelta` obliga a mirar otra vez antes de salir (si no, el trabajo quedaría «en cola» sin bucle).
  let otraVuelta = false;
  async function bucle() {
    if (detenido) return;
    if (corriendo) { otraVuelta = true; return; }
    corriendo = true;
    try {
      for (;;) {
        if (detenido) return;
        otraVuelta = false;
        const { queued } = restoreQueueOrder((await deps.almacen.list()).map((t) => ({ ...t, status: t.estado === "en-cola" ? "queued" : t.estado })));
        const siguiente = queued[0] as unknown as TrabajoFila | undefined;
        if (!siguiente) { if (otraVuelta) continue; return; }
        try {
          await ejecutarUno(siguiente.id);
        } catch (e) {
          // Un fallo inesperado (almacén, ejecutor mal hecho) no debe tumbar el servidor con un rechazo sin capturar ni
          // dejar la cola girando sobre el mismo trabajo: se marca fallido; si ni eso se puede, se para el bucle.
          const ok = await actualizar(siguiente.id, { estado: "fallido", terminadoEn: ahora(), mensaje: `Error interno de la cola: ${(e as Error)?.message ?? e}`.slice(0, 2000), progreso: null }).then(() => true, () => false);
          if (!ok) return;
        }
      }
    } finally {
      corriendo = false;
    }
  }

  /** Arranca el bucle; su promesa nunca queda como rechazo sin capturar (detener() la espera igualmente). */
  function lanzarBucle() { enCurso = bucle(); enCurso.catch(() => undefined); return enCurso; }

  async function ejecutarUno(id: string) {
    let t = await deps.almacen.get(id);
    if (!t || t.estado !== "en-cola") return;
    const ej = deps.ejecutores[t.tipo];
    const motivo = ej ? await ej.disponible().catch((e) => `No se pudo comprobar si el motor está disponible: ${(e as Error)?.message ?? e}`) : `Tipo de trabajo desconocido: ${t.tipo}.`;
    if (motivo) { await actualizar(id, { estado: "pendiente-validacion", mensaje: motivo, progreso: null }); return; }
    if (detenido) return; // se pidió parar mientras se comprobaba la disponibilidad: sigue «en-cola» para el próximo arranque
    const control = new AbortController();
    controles.set(id, control); // desde aquí, cancelar() aborta este control en vez de escribir en disco
    // Mientras se comprobaba la disponibilidad pudo cancelarse o eliminarse: no se resucita.
    if ((await deps.almacen.get(id))?.estado !== "en-cola") { controles.delete(id); return; }
    const marcado = await actualizar(id, { estado: "ejecutando", iniciadoEn: ahora(), intentos: t.intentos + 1, progreso: 0, etapa: "Preparando", mensaje: null });
    if (!marcado) { controles.delete(id); return; } // se eliminó justo ahora
    t = marcado;
    const dir = dirDe(t);
    let ultimo = 0;
    try {
      await rm(dir, { recursive: true, force: true }); // un intento anterior interrumpido no deja restos mezclados
      await mkdir(dir, { recursive: true });
      // Admisión de recursos ANTES de cargar nada: espera cancelable (etapa visible) o rechazo sin bajar la calidad.
      if (deps.recursos) {
        const rechazo = await deps.recursos.antes(t.tipo, control.signal, (etapa) => void actualizar(id, { etapa, progreso: null }).catch(() => undefined));
        if (control.signal.aborted) throw new Error("cancelado");
        if (rechazo) {
          await actualizar(id, { estado: "pendiente-validacion", mensaje: rechazo, progreso: null, etapa: null, intentos: Math.max(0, t.intentos - 1) });
          return;
        }
        await actualizar(id, { etapa: "Preparando", progreso: 0 });
      }
      // Cancelado o detenido mientras se preparaba: sin ninguna espera entre esta comprobación y la llamada, el ejecutor
      // recibe una señal todavía viva (si no, un ejecutor que solo escucha el evento «abort» esperaría para siempre).
      if (control.signal.aborted) throw new Error("cancelado");
      const salidas = await ej!.ejecutar(t, {
        senal: control.signal, dir,
        progreso: (f, etapa) => {
          const ahoraMs = Date.now();
          if (ahoraMs - ultimo < 250 && f !== 1) return; // limita escrituras a disco
          ultimo = ahoraMs;
          void actualizar(id, { progreso: f === null ? null : Math.max(0, Math.min(1, f)), ...(etapa ? { etapa } : {}) }).catch(() => undefined);
        },
      });
      if (control.signal.aborted) throw new Error("cancelado");
      const hecho = (await actualizar(id, { estado: "completado", progreso: 1, etapa: "Terminado", salidas, terminadoEn: ahora() }))!;
      const elementoId = deps.alCompletar ? await deps.alCompletar(hecho).catch(() => null) : null;
      if (elementoId) await actualizar(id, { elementoId });
    } catch (e) {
      // Apagado del servidor: el trabajo queda «ejecutando» en disco y recuperar() lo reanuda en el próximo arranque.
      if (detenido) return;
      if (control.signal.aborted) await actualizar(id, { estado: "cancelado", terminadoEn: ahora(), mensaje: "Cancelado por el usuario.", progreso: null });
      else await actualizar(id, { estado: "fallido", terminadoEn: ahora(), mensaje: (e as Error).message?.slice(0, 2000) || "Error desconocido.", progreso: null });
    } finally {
      controles.delete(id);
    }
  }

  return {
    /** Reanuda tras un reinicio: «ejecutando» → «en-cola» (o «fallido» si agotó intentos). Devuelve cuántos reanudó. */
    async recuperar(): Promise<{ reanudados: number; fallidos: number }> {
      let reanudados = 0, fallidos = 0;
      for (const t of await deps.almacen.list()) {
        if (t.estado !== "ejecutando") continue;
        if (t.intentos >= MAX_INTENTOS) { await actualizar(t.id, { estado: "fallido", mensaje: "Se interrumpió demasiadas veces (reinicios).", terminadoEn: ahora(), progreso: null }); fallidos++; }
        else { await actualizar(t.id, { estado: "en-cola", progreso: null, etapa: "Reanudado tras un reinicio" }); reanudados++; }
      }
      return { reanudados, fallidos };
    },
    iniciar() { detenido = false; return lanzarBucle(); },
    /** Para el bucle (para pruebas de reinicio y cierre limpio). Lo que esté ejecutando sigue «ejecutando» en disco. */
    async detener() { detenido = true; for (const c of controles.values()) c.abort(); await enCurso.catch(() => {}); },
    async encolar(actor: Actor, datos: { tipo: string; titulo: string; parametros: unknown }): Promise<TrabajoFila> {
      const ej = deps.ejecutores[datos.tipo];
      if (!ej) throw new ErrorTrabajo("invalido", "Tipo de trabajo desconocido.");
      const titulo = String(datos.titulo ?? "").trim().slice(0, 120) || "Sin título";
      let parametros: unknown;
      try { parametros = ej.validar(datos.parametros); } catch (e) { throw new ErrorTrabajo("invalido", (e as Error).message); }
      const t = await deps.almacen.insert({ ownerId: actor.id, tipo: datos.tipo, titulo, parametros, estado: "en-cola", progreso: null, etapa: null, mensaje: null, salidas: [], intentos: 0, queuedAt: ahora(), iniciadoEn: null, terminadoEn: null, elementoId: null });
      publicar(t);
      lanzarBucle();
      return t;
    },
    async listar(actor: Actor, opciones: { todos?: boolean } = {}): Promise<TrabajoFila[]> {
      const todos = (await deps.almacen.list()).filter((t) => t.ownerId === actor.id || (actor.rol === "admin" && opciones.todos));
      return todos.sort((a, b) => b.queuedAt.localeCompare(a.queuedAt));
    },
    obtener: propio,
    async cancelar(actor: Actor, id: string) {
      const t = await propio(actor, id);
      if (TERMINADOS.includes(t.estado)) throw new ErrorTrabajo("estado", "Ese trabajo ya terminó.");
      const c = controles.get(id);
      if (c) { c.abort(); return; }
      await actualizar(id, { estado: "cancelado", terminadoEn: ahora(), mensaje: "Cancelado por el usuario.", progreso: null });
    },
    /** Vuelve a poner en cola un trabajo fallido, cancelado o pendiente de validación. */
    async reintentar(actor: Actor, id: string) {
      const t = await propio(actor, id);
      if (!["fallido", "cancelado", "pendiente-validacion"].includes(t.estado)) throw new ErrorTrabajo("estado", "Solo se pueden reintentar trabajos fallidos, cancelados o pendientes.");
      await actualizar(id, { estado: "en-cola", intentos: 0, mensaje: null, progreso: null, etapa: null, queuedAt: ahora() });
      lanzarBucle();
    },
    async eliminar(actor: Actor, id: string) {
      const t = await propio(actor, id);
      if (t.estado === "ejecutando") throw new ErrorTrabajo("estado", "Cancela el trabajo antes de eliminarlo.");
      await rm(dirDe(t), { recursive: true, force: true });
      await deps.almacen.remove(id);
    },
    /** Ruta en disco de una salida, comprobando dueño y nombre (sin rutas del cliente). */
    async rutaSalida(actor: Actor, id: string, nombre: string): Promise<{ ruta: string; mime: string }> {
      const t = await propio(actor, id);
      const s = t.salidas.find((x) => x.nombre === nombre);
      if (!s || !/^[\w.-]{1,100}$/.test(nombre)) throw new ErrorTrabajo("no_encontrado", "Archivo no encontrado.");
      return { ruta: join(dirDe(t), s.nombre), mime: s.mime };
    },
    suscribir(f: (e: EventoTrabajo) => void) { oyentes.add(f); return () => oyentes.delete(f); },
    tipos: () => Object.keys(deps.ejecutores),
    async disponibilidad(): Promise<Record<string, string | null>> {
      const r: Record<string, string | null> = {};
      for (const [k, e] of Object.entries(deps.ejecutores)) r[k] = await e.disponible().catch((x) => (x as Error).message);
      return r;
    },
  };
}
export type Trabajos = ReturnType<typeof crearTrabajos>;
