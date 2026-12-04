// Aplicación de laboratorio — cola de generación REAL y persistente.
// Qué hace: guarda cada trabajo en disco, ejecuta uno a la vez (la GPU es compartida) con el ejecutor registrado para su
// tipo, publica el progreso y, tras un reinicio, reanuda: lo que estaba «ejecutando» vuelve a la cola (máx. 3 intentos) en el
// orden original (restoreQueueOrder de etapas/cola.ts). Un tipo cuyo ejecutor no está disponible (sin GPU, sin ComfyUI,
// sin modelo) NO se simula: queda «pendiente de validación» con el motivo, y se puede reintentar cuando el motor exista.
// Al integrarse en Codex: lib/queue/ ya tiene cola; este módulo aporta ejecutores y la reanudación (ver RELEVO).
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { restoreQueueOrder } from "../../etapas/cola.ts";
import { MANIFEST_FILE, readManifest } from "../../etapas/manifiesto.ts";
import type { Almacen } from "./almacen.ts";
import type { ClaseTrabajo } from "../../recursos/admision.ts";
import type { Arbitro, Concesion } from "../../recursos/arbitro.ts";
import { MAX_RETRIES } from "../../recursos/oom.ts";
import { resolveProfile, strategyLadder, type MemoryStrategy, type ProfileName, type ToolNeeds } from "../../recursos/perfiles.ts";
import { ejecutarConRecuperacion, type PuntoProgreso, type UmbralMemoria } from "../../recursos/recuperacion.ts";
import type { MemorySnapshot } from "../../recursos/snapshot.ts";
import { createTracker, formatDuration } from "../../progreso/eta.ts";

export type EstadoTrabajo = "en-cola" | "ejecutando" | "completado" | "fallido" | "cancelado" | "pendiente-validacion";
export type ArchivoSalida = { nombre: string; mime: string; bytes: number };
export type TrabajoFila = {
  id: string; ownerId: string; tipo: string; titulo: string; parametros: unknown;
  estado: EstadoTrabajo; progreso: number | null; etapa: string | null; mensaje: string | null;
  salidas: ArchivoSalida[]; intentos: number; queuedAt: string; iniciadoEn: string | null; terminadoEn: string | null;
  /** Id del elemento de «Mis generaciones» creado al completarse. */
  elementoId: string | null;
  /** ETA en texto («Calculando…» o «quedan ~…»), solo con evidencia medida; null si no aplica. */
  eta?: string | null;
  /** Si el trabajo espera una decisión del usuario (falta de memoria cuya única salida baja la calidad), qué y por qué. */
  decision?: { motivo: string; opciones: { id: string; label: string; bajaCalidad: boolean }[] } | null;
};
export type ContextoEjecucion = {
  senal: AbortSignal;
  /** Carpeta exclusiva del trabajo; las salidas se escriben aquí con nombres simples. */
  dir: string;
  progreso(fraccion: number | null, etapa?: string): void;
  /** Estrategia de memoria elegida por la recuperación tras OOM (solo trabajos pesados); el ejecutor puede aplicarla. */
  estrategia?: MemoryStrategy;
  /** Nº de intento dentro de la recuperación (1 = primero). */
  intento?: number;
};
export type Ejecutor = {
  /** null si se puede ejecutar ahora; si no, el motivo en español (p. ej. «Necesita ComfyUI con un modelo de vídeo»). */
  /** Con `t`, el ejecutor puede comprobar lo que necesita ESE trabajo (p. ej. que el disco de sus modelos esté conectado). */
  disponible(t?: TrabajoFila): Promise<string | null>;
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
/** Espera cancelable (resuelve al abortar; quien llama comprueba la señal). */
const dormir = (ms: number, senal?: AbortSignal) => new Promise<void>((res) => {
  const fin = () => { clearTimeout(t); senal?.removeEventListener("abort", fin); res(); };
  const t = setTimeout(fin, ms);
  if (senal?.aborted) fin(); else senal?.addEventListener("abort", fin, { once: true });
});
const TERMINADOS: EstadoTrabajo[] = ["completado", "fallido", "cancelado"];

/** Ruta relativa «a/b» segura (sin «..», «.», vacíos, barras invertidas, unidades ni absolutas); null si no lo es. */
function relativaSegura(p: unknown): string | null {
  if (typeof p !== "string" || !p || p.includes("\\") || p.includes("\0") || /^[A-Za-z]:/.test(p)) return null;
  const partes = p.split("/");
  return partes.every((x) => x !== "" && x !== "." && x !== "..") ? partes.join("/") : null;
}
/** Borra de `dir/rel` todo lo que no esté en `conservar`. No sigue enlaces (los quita como enlace) y nunca sale de `dir`: solo usa nombres de readdir. */
async function limpiarSalvo(dir: string, rel: string, conservar: Set<string>): Promise<void> {
  for (const e of await readdir(rel ? join(dir, rel) : dir, { withFileTypes: true })) {
    const r = rel ? `${rel}/${e.name}` : e.name;
    const abs = join(dir, r);
    if (e.isSymbolicLink() || (!e.isDirectory() && !conservar.has(r))) { await rm(abs, { force: true }); continue; } // enlace o fichero ajeno al manifiesto
    if (!e.isDirectory()) continue; // fichero respaldado por el manifiesto
    if ([...conservar].some((c) => c.startsWith(`${r}/`))) await limpiarSalvo(dir, r, conservar);
    else await rm(abs, { recursive: true, force: true });
  }
}
/**
 * Prepara la carpeta de un trabajo antes de ejecutarlo (cola y «Reintentar» pasan por aquí).
 * - Sin `manifiesto.json` válido (de ESTE trabajo y dueño): carpeta nueva y vacía, como siempre (un intento interrumpido no deja restos).
 * - Con manifiesto válido (reanudación tras reiniciar la app, o reintento de un trabajo por etapas): se conserva el manifiesto y los archivos que
 *   respalda, y se borra el resto (salidas sueltas de un intento anterior, enlaces, etc.). El ejecutor decide por sha256 qué etapas reutiliza.
 * `reanuda` indica cuál de los dos casos fue.
 */
export async function prepararCarpetaTrabajo(dir: string, t: { id: string; ownerId: string }): Promise<{ reanuda: boolean }> {
  const empezarLimpio = async () => { await rm(dir, { recursive: true, force: true }); await mkdir(dir, { recursive: true }); return { reanuda: false }; };
  const st = await lstat(dir).catch(() => null);
  if (!st || !st.isDirectory()) return empezarLimpio(); // inexistente o un enlace/archivo en su lugar: rm quita el enlace, no su destino
  const mf = await lstat(join(dir, MANIFEST_FILE)).catch(() => null);
  if (!mf?.isFile()) return empezarLimpio();
  const m = await readManifest(dir).catch(() => undefined);
  if (!m || m.jobId !== t.id || m.ownerId !== t.ownerId) return empezarLimpio();
  const conservar = new Set<string>([MANIFEST_FILE]);
  for (const e of Object.values(m.entries)) for (const f of e.files) { const r = relativaSegura(f.path); if (r) conservar.add(r); }
  await limpiarSalvo(dir, "", conservar);
  return { reanuda: true };
}

export function crearTrabajos(deps: {
  almacen: Almacen<TrabajoFila>;
  dirSalidas: string;
  ejecutores: Record<string, Ejecutor>;
  alCompletar?: (t: TrabajoFila) => Promise<string | null>;
  ahora?: () => Date;
  /** Guardián de recursos (nucleo/recursos.ts): null = empezar; texto = no se ejecuta («pendiente-validacion» con motivo). */
  recursos?: { antes(tipo: string, senal: AbortSignal, avisar: (etapa: string) => void): Promise<string | null> };
  /** Árbitro entre motores (recursos/arbitro.ts), inyectable y compartible con lib/queue/scheduler.ts. Sin él, solo la serie de esta cola. */
  arbitro?: Arbitro;
  /** Clase (pesado/ligero) y necesidades por tipo (nucleo/recursos.ts `clasificarTipo`); sin él, todo se trata como pesado. */
  clasificar?: (tipo: string) => { clase: ClaseTrabajo; needs?: ToolNeeds };
  /** Motor que usa el tipo (para el árbitro y el gancho «antes de pesado»); por defecto «comfyui» si es pesado. */
  motorDe?: (tipo: string) => string;
  /** Recuperación tras falta de memoria: todo inyectado (medición, liberar motor, perfil elegido). Sin ella, un OOM es un fallo normal. */
  recuperacion?: {
    perfil(): Promise<ProfileName>; medir(): Promise<MemorySnapshot>; liberarMotor(): Promise<void>;
    esperar?(ms: number, senal?: AbortSignal): Promise<void>; intervaloMs?: number; maxEsperas?: number; umbral?: UmbralMemoria;
    /** Punto de enchufe del manifiesto de etapas (lib/lab/etapas/manifiesto.ts): lo escribe `registrarPuntoProgreso` (servicios.ts) y lo usan los ejecutores por etapas (GENJUTSU); opcional. */
    guardarProgreso?(p: PuntoProgreso): Promise<void>;
  };
  /** Reloj en ms para el ETA (inyectable en pruebas). */
  reloj?: () => number;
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

  // Escrituras de progreso sin esperar (no frenan al ejecutor): se guardan para que detener() las vacíe y ninguna aterrice
  // en disco después de parar la cola (una escritura atrasada podía pisar la tabla tras un cierre).
  const escrituras = new Set<Promise<unknown>>();
  function enVuelo(p: Promise<unknown>) { const q = p.catch(() => undefined); escrituras.add(q); void q.then(() => escrituras.delete(q)); }

  /** Arranca el bucle; su promesa nunca queda como rechazo sin capturar (detener() la espera igualmente). */
  function lanzarBucle() { enCurso = bucle(); enCurso.catch(() => undefined); return enCurso; }

  async function ejecutarUno(id: string) {
    const t = await deps.almacen.get(id);
    if (!t || t.estado !== "en-cola") return;
    const ej = deps.ejecutores[t.tipo];
    const motivo = ej ? await ej.disponible(t).catch((e) => `No se pudo comprobar si el motor está disponible: ${(e as Error)?.message ?? e}`) : `Tipo de trabajo desconocido: ${t.tipo}.`;
    if (motivo) { await actualizar(id, { estado: "pendiente-validacion", mensaje: motivo, progreso: null }); return; }
    if (detenido) return; // se pidió parar mientras se comprobaba la disponibilidad: sigue «en-cola» para el próximo arranque
    const control = new AbortController();
    controles.set(id, control); // desde aquí, cancelar() aborta este control en vez de escribir en disco
    // Mientras se comprobaba la disponibilidad pudo cancelarse o eliminarse: no se resucita.
    if ((await deps.almacen.get(id))?.estado !== "en-cola") { controles.delete(id); return; }
    const marcado = await actualizar(id, { estado: "ejecutando", iniciadoEn: ahora(), intentos: t.intentos + 1, progreso: 0, etapa: "Preparando", mensaje: null, eta: null, decision: null });
    if (!marcado) { controles.delete(id); return; } // se eliminó justo ahora
    const trabajo: TrabajoFila = marcado;
    const dir = dirDe(trabajo);
    const reloj = deps.reloj ?? Date.now;
    let ultimo = 0;
    // Progreso/ETA con evidencia: «Calculando…» hasta tener >= 2 muestras y >= 5 s medidos (lib/lab/progreso/eta.ts); sin
    // historial persistido todavía (ver docs), nunca se inventa un tiempo.
    let tracker = createTracker(reloj(), 1000);
    const etaTexto = (): string | null => {
      const e = tracker.estimate(null);
      return e.kind === "estimado" ? `quedan ~${formatDuration(e.remainingMs)} (estimado a partir de lo medido)` : e.kind === "calculando" ? "Calculando…" : null;
    };
    // Vigilancia del gestor de recursos (recursos/motores.ts): si la concesión se bloquea (sin latido o tiempo máximo del motor), el
    // ejecutor colgado se abandona, el trabajo queda «pendiente de validación» (recuperable con Reintentar) y se libera el turno.
    let bloqueo: string | null = null;
    const vigilado = <T,>(c: Concesion | null, p: Promise<T>): Promise<T> => {
      const alBloquear = (c as unknown as { alBloquear?: Promise<string> } | null)?.alBloquear;
      if (!alBloquear) return p;
      return Promise.race([p, alBloquear.then((m) => { bloqueo = m; control.abort(); throw new Error(m); })]);
    };
    let concesionActual: Concesion | null = null; // se renueva con cada latido de progreso y se libera SIEMPRE en el finally
    const avisar = (etapa: string) => { concesionActual?.renovar(); enVuelo(actualizar(id, { etapa, progreso: null })); };
    const contexto = (estrategia?: MemoryStrategy, intento?: number): ContextoEjecucion => ({
      senal: control.signal, dir, ...(estrategia ? { estrategia } : {}), ...(intento ? { intento } : {}),
      progreso: (f, etapa) => {
        concesionActual?.renovar();
        if (f !== null) { try { tracker.record(reloj(), Math.round(Math.max(0, Math.min(1, f)) * 1000)); } catch { /* retroceso de progreso: se ignora la muestra */ } }
        const ahoraMs = Date.now();
        if (ahoraMs - ultimo < 250 && f !== 1) return; // limita escrituras a disco
        ultimo = ahoraMs;
        enVuelo(actualizar(id, { progreso: f === null ? null : Math.max(0, Math.min(1, f)), eta: f === null ? null : etaTexto(), ...(etapa ? { etapa } : {}) }));
      },
    });
    const cancelado = () => { if (control.signal.aborted) throw new Error("cancelado"); };
    // Admisión de recursos ANTES de cargar nada: espera cancelable (etapa visible) o rechazo sin bajar la calidad.
    const admision = async (): Promise<string | null> => {
      if (!deps.recursos) return null;
      const rechazo = await deps.recursos.antes(trabajo.tipo, control.signal, avisar);
      cancelado();
      if (!rechazo) await actualizar(id, { etapa: "Preparando", progreso: 0 });
      return rechazo;
    };
    let rechazo: string | null = null;
    let salidas: ArchivoSalida[] | null = null;
    let reintentos = 0;
    try {
      await prepararCarpetaTrabajo(dir, trabajo); // sin manifiesto válido: carpeta limpia (un intento interrumpido no deja restos); con él: se reanuda
      const info = deps.clasificar?.(trabajo.tipo) ?? { clase: "pesado" as ClaseTrabajo }; // sin clasificador: todo serializado (lo seguro)
      const motor = deps.motorDe?.(trabajo.tipo) ?? (info.clase === "pesado" ? "comfyui" : "local");
      const arbitro = deps.arbitro;
      if (!arbitro) {
        rechazo = await admision();
        cancelado(); // sin ninguna espera entre esta comprobación y la llamada, el ejecutor recibe una señal todavía viva
        if (!rechazo) salidas = await ej!.ejecutar(trabajo, contexto());
      } else {
        // Turno del árbitro (1 pesado a la vez entre motores; ligeros en paralelo hasta su tope): espera cancelable y visible.
        const esperar = arbitro.motivoEspera(info.clase);
        if (esperar) avisar(`Esperando: ${esperar}`);
        const plan = info.clase === "pesado" && deps.recuperacion && info.needs ? await planear(deps.recuperacion, info.needs) : null;
        if (plan) {
          const rec = deps.recuperacion!;
          const r = await ejecutarConRecuperacion(async (estrategia, intento, c) => {
            concesionActual = c;
            if (intento === 1) { rechazo = await admision(); if (rechazo) throw new Error(rechazo); }
            else { reintentos = intento - 1; tracker = createTracker(reloj(), 1000); avisar(`Reintento ${reintentos} de ${MAX_RETRIES} tras falta de memoria (estrategia más conservadora dentro del perfil elegido)`); }
            cancelado();
            return vigilado(c, ej!.ejecutar(trabajo, contexto(estrategia, intento)));
          }, plan.estrategia, plan.request, {
            arbitro, solicitud: { clase: "pesado", motor, trabajoId: id, tipo: trabajo.tipo }, medir: rec.medir, signal: control.signal,
            liberarMotor: async () => { concesionActual = null; avisar("Liberando memoria tras la falta de memoria…"); await rec.liberarMotor(); },
            esperar: async (ms, senal) => { avisar("Esperando: la memoria debe bajar antes de reintentar"); await (rec.esperar ?? dormir)(ms, senal); },
            guardarProgreso: async (p) => { await rec.guardarProgreso?.(p); }, obtenerProgreso: () => ({ trabajoId: id, etapa: trabajo.etapa ?? "ejecucion" }),
            intervaloMs: rec.intervaloMs, maxEsperas: rec.maxEsperas, umbral: rec.umbral,
          });
          if (r.estado === "completado") { salidas = r.valor; reintentos = r.intentos - 1; }
          else if (rechazo) { /* lo trata el bloque de rechazo de abajo */ }
          else if (r.estado === "fallido") { cancelado(); throw new Error(r.motivo); }
          else if (r.historial.length > MAX_RETRIES) {
            throw new Error(`Sin memoria tras ${MAX_RETRIES} reintentos automáticos: ${r.plan.reason} Qué puedes hacer: ${r.plan.options.map((o) => o.label).join(" · ")}`);
          } else {
            // La única salida restante baja la calidad o queda fuera del perfil: NO se reintenta solo.
            await actualizar(id, {
              estado: "pendiente-validacion", mensaje: `Requiere tu decisión: ${r.plan.reason}`, etapa: null, progreso: null, eta: null,
              decision: { motivo: r.plan.reason, opciones: r.plan.options.map((o) => ({ id: o.id, label: o.label, bajaCalidad: o.lowersQuality })) },
            });
            return;
          }
        } else {
          const c = await arbitro.adquirir({ clase: info.clase, motor, trabajoId: id, tipo: trabajo.tipo }, control.signal);
          concesionActual = c;
          try {
            rechazo = await admision();
            cancelado();
            if (!rechazo) salidas = await vigilado(c, ej!.ejecutar(trabajo, contexto()));
          } finally { c.liberar(); }
        }
      }
      cancelado();
      if (rechazo) {
        await actualizar(id, { estado: "pendiente-validacion", mensaje: rechazo, progreso: null, etapa: null, eta: null, intentos: Math.max(0, trabajo.intentos - 1) });
        return;
      }
      const nota = reintentos > 0 ? `Se completó tras ${reintentos} reintento(s) por falta de memoria, con una estrategia de memoria más conservadora dentro del perfil elegido; la calidad solicitada no cambió.` : undefined;
      const hecho = (await actualizar(id, { estado: "completado", progreso: 1, etapa: "Terminado", eta: null, salidas: salidas ?? [], terminadoEn: ahora(), ...(nota ? { mensaje: nota } : {}) }))!;
      const elementoId = deps.alCompletar ? await deps.alCompletar(hecho).catch(() => null) : null;
      if (elementoId) await actualizar(id, { elementoId });
    } catch (e) {
      // Apagado del servidor: el trabajo queda «ejecutando» en disco y recuperar() lo reanuda en el próximo arranque.
      if (detenido) return;
      if (bloqueo) await actualizar(id, { estado: "pendiente-validacion", mensaje: `${bloqueo} El motor se liberó y se detuvo con cuidado (no se cerró ningún proceso ajeno). Pulsa «Reintentar»: lo ya guardado de las etapas no se repite.`.slice(0, 2000), progreso: null, etapa: null, eta: null, intentos: Math.max(0, trabajo.intentos - 1) });
      else if (control.signal.aborted) await actualizar(id, { estado: "cancelado", terminadoEn: ahora(), mensaje: "Cancelado por el usuario.", progreso: null, eta: null });
      else await actualizar(id, { estado: "fallido", terminadoEn: ahora(), mensaje: (e as Error).message?.slice(0, 2000) || "Error desconocido.", progreso: null, eta: null });
    } finally {
      concesionActual?.liberar(); // idempotente: garantiza la liberación en éxito, error, cancelación y apagado
      controles.delete(id);
    }

    /** Estrategia inicial dentro del perfil elegido; null si no se puede medir el equipo (entonces un solo intento, sin recuperación). */
    async function planear(rec: NonNullable<typeof deps.recuperacion>, needs: ToolNeeds) {
      const snap = await rec.medir().catch(() => null);
      if (!snap) return null;
      const perfil = await rec.perfil().catch(() => "automatico" as ProfileName);
      const opciones = { dynamicVram: true };
      const res = resolveProfile(snap, perfil, needs, opciones);
      const estrategia = res.fits ? res.strategy : strategyLadder(needs, snap, opciones)[0];
      const p = trabajo.parametros as Record<string, unknown> | null;
      const num = (k: string) => (p && typeof p === "object" && typeof p[k] === "number" ? (p[k] as number) : undefined);
      const quality = { width: num("width") ?? num("ancho"), height: num("height") ?? num("alto"), frames: num("frames"), steps: num("steps") ?? num("pasos") };
      return { estrategia, request: { requestedProfile: perfil, needs, quality, dynamicVram: true, ...(res.fits ? { resolvedProfile: res.profile } : {}) } };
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
    async detener() { detenido = true; for (const c of controles.values()) c.abort(); await enCurso.catch(() => {}); while (escrituras.size) await Promise.all([...escrituras]); },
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
    /** Vuelve a poner en cola un trabajo fallido, cancelado o pendiente de validación. Empieza limpio, SALVO que la carpeta tenga un manifiesto de etapas válido (ver `prepararCarpetaTrabajo`): entonces las etapas íntegras no se repiten. */
    async reintentar(actor: Actor, id: string) {
      const t = await propio(actor, id);
      if (!["fallido", "cancelado", "pendiente-validacion"].includes(t.estado)) throw new ErrorTrabajo("estado", "Solo se pueden reintentar trabajos fallidos, cancelados o pendientes.");
      await actualizar(id, { estado: "en-cola", intentos: 0, decision: null, eta: null, mensaje: null, progreso: null, etapa: null, queuedAt: ahora() });
      lanzarBucle();
    },
    /**
     * «Reiniciar desde cero»: borra la carpeta del trabajo (con su manifiesto y todo lo guardado) y lo vuelve a poner en cola sin progreso.
     * Mismos permisos (dueño o administración vía `propio`) y mismos estados que `reintentar` (fallido, cancelado, pendiente de validación).
     * NO se admite en «completado» a propósito: sus salidas pueden estar ya en «Mis generaciones» y borrarlas dejaría el elemento sin archivos.
     * El borrado no sigue enlaces simbólicos (`rm` quita el enlace, no su destino; `readdir` solo da nombres dentro de la carpeta).
     */
    async reiniciar(actor: Actor, id: string) {
      const t = await propio(actor, id);
      if (!["fallido", "cancelado", "pendiente-validacion"].includes(t.estado)) throw new ErrorTrabajo("estado", "Solo se pueden reiniciar trabajos fallidos, cancelados o pendientes.");
      // Carrera con el bucle: si el trabajo ya tiene control activo (se está ejecutando) no se borra su carpeta; y se vuelve a leer el
      // estado justo antes de `rm` por si cambió mientras se comprobaban permisos.
      if (controles.has(id)) throw new ErrorTrabajo("estado", "El trabajo se está ejecutando: cancélalo antes de reiniciarlo.");
      const ahoraT = await deps.almacen.get(id);
      if (!ahoraT || !["fallido", "cancelado", "pendiente-validacion"].includes(ahoraT.estado)) throw new ErrorTrabajo("estado", "El trabajo cambió de estado: ya no se puede reiniciar.");
      await rm(dirDe(t), { recursive: true, force: true });
      await actualizar(id, { estado: "en-cola", intentos: 0, decision: null, eta: null, mensaje: null, progreso: null, etapa: null, salidas: [], elementoId: null, iniciadoEn: null, terminadoEn: null, queuedAt: ahora() });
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
