// Gestor de recursos de motores (Fase 5, recursos) — AMPLÍA el árbitro existente (arbitro.ts); no es otro sistema.
// Qué hace: registro de motores/modelos (ComfyUI, LightX2V, Ollama asistente/visión/embeddings, FFmpeg, Remotion, Whisper,
//   SeedVR2, RIFE/FILM…). Cada uno declara id, clase (pesado-gpu | ligero-gpu | cpu), memoria ESTIMADA, cargar(), liberar()
//   (sacar de RAM/VRAM o cerrar el proceso del motor PROPIO; NUNCA borrar archivos ni cerrar procesos ajenos), ocupado() e
//   inactividad propia. `adquirir()` (y su atajo `usar(motorId, …)`) concede el turno del árbitro y, AL CONCEDER, carga el motor
//   (solo bajo demanda: registrar, estado() y disponibilidadPara() no cargan nada). Si el motor sigue cargado se reutiliza.
//   Liberación: (1) al vencer la inactividad (3 min por defecto; global y por motor; mantenimiento()/vigilancia), (2) inmediata
//   de lo inactivo cuando un trabajo pesado necesita la memoria (el asistente se descarga al empezar imagen, la imagen al empezar
//   vídeo…), (3) manual: liberar(id) / liberarInactivos(). NUNCA se libera un motor con una operación activa ni uno cuyo
//   ocupado() dice que trabaja. Un solo pesado a la vez por defecto (configurable). Aplicaciones externas que usan la GPU
//   (nvidia-smi --query-compute-apps) se listan y se descuentan; jamás se cierran; sin nvidia-smi → «sin dato» (null).
//   Vigilancia: una concesión sin latido (renovar()) o que supera el tiempo máximo de su motor se marca «bloqueada»: se libera
//   el turno, se aborta su señal, se intenta la parada amable del motor PROPIO (con tope) y quien lo usa recibe `alBloquear`
//   para dejar el trabajo en estado recuperable. Los motores no registrados se comportan como en el árbitro sin ampliar.
// Contrato para el panel y el asistente: docs/lab/recursos/CONTRATO_GESTOR.md. Singleton del proceso:
//   globalThis[Symbol.for("nexusjutsu.arbitro")] (el gestor ES un Arbitro).
// Falta verificar (requiere Windows/GPU real): nvidia-smi real, cierre real de ComfyUI/LightX2V, memoria realmente liberada.
//   Las cifras de memoria de cada motor son ESTIMADAS. Pruebas: test/lab/gestor-recursos*.test.ts con motores falsos.

import { Arbitro, type Concesion, type ContextoGancho, type OpcionesArbitro, type SolicitudConcesion } from "./arbitro.ts";
import { externalGpuProcesses, type GpuProcess } from "./hardware.ts";
import { configPorDefecto, haVencido, inactividadDe, validarInactividadMs, validarMargenMB, validarMaxPesados, venceEn, type ConfigGestor } from "./inactividad.ts";
import { RESERVAS_POR_DEFECTO } from "./reservas.ts";
import type { MemorySnapshot } from "./snapshot.ts";
import { conTope, crearVigilancia, type Programador, type Vigilancia } from "./vigilancia.ts";

export type ClaseMotor = "pesado-gpu" | "ligero-gpu" | "cpu";
export type EstadoMotor = "descargado" | "cargando" | "cargado" | "en-uso" | "liberando" | "bloqueado" | "error";
export type TipoDisponibilidad = "asistente-gpu" | "asistente-cpu" | "vision" | "embeddings" | "whisper";

export type DefinicionMotor = {
  id: string;
  nombre?: string;
  clase: ClaseMotor;
  /** Memoria ESTIMADA que ocupa cargado (null/ausente = desconocida). */
  ramMB?: number | null; vramMB?: number | null;
  /** Carga el motor/modelo. Solo se llama bajo demanda. Si lanza, el motor queda en «error» y el turno se libera. */
  cargar(): Promise<void>;
  /** Saca el motor de RAM/VRAM o cierra el proceso del motor PROPIO. NUNCA borra archivos. */
  liberar(): Promise<void>;
  /** ¿Está trabajando ahora por algo ajeno a este gestor (p. ej. cola propia de ComfyUI)? Si sí, no se libera. */
  ocupado?(): boolean | Promise<boolean>;
  /** Inactividad propia (ms); la configuración por motor gana a este valor y este gana a la global. */
  inactividadMs?: number;
  /** Sin latido (renovar()) durante este tiempo la concesión se considera bloqueada. */
  latidoMs?: number;
  /** Tiempo máximo absoluto por operación (aunque haya latidos). */
  operacionMaxMs?: number;
  /** Parada amable si se bloquea (por defecto, `liberar`). Nunca mata procesos ajenos. */
  pararAmable?(): Promise<void>;
  /** El gestor no puede saber si está cargado (p. ej. Ollama lo carga por su cuenta): se libera antes de cada pesado aunque figure descargado. */
  liberarAntesDePesado?: boolean;
};

export type ConcesionMotor = Concesion & {
  /** Se aborta si la vigilancia bloquea la operación (el trabajo debe detenerse y quedar recuperable). */
  readonly senal: AbortSignal;
  readonly bloqueada: boolean;
  /** Resuelve con el motivo si la vigilancia la bloquea; nunca rechaza ni resuelve si todo va bien. */
  readonly alBloquear: Promise<string>;
};

export type Transicion = { en: string; motor: string; tipo: "cargando" | "reutilizado" | "liberando" | "bloqueado" | "error"; motivo: string; duracionMs: number; ok: boolean };
export type MotorEstado = {
  id: string; nombre: string; clase: ClaseMotor; estado: EstadoMotor;
  /** Memoria ESTIMADA (no medida) mientras el motor está cargado; null si está descargado o se desconoce. */
  ramMB: number | null; vramMB: number | null;
  ultimoUso: string | null; liberaEn: string | null; inactividadMs: number; trabajosActivos: number; mensaje: string | null;
};
export type EstadoGestor = {
  motores: MotorEstado[];
  cola: { trabajoId: string | null; tipo: string | null; motor: string; esperaDesde: string; motivo: string | null }[];
  reservas: { recurso: "ram" | "vram" | "disco" | "temperatura"; valor: number; unidad: "MB" | "C"; origen: "defecto" | "configurada" }[];
  pesadosActivos: number; maxPesados: number;
  /** Motivo por el que no se admiten pesados nuevos (p. ej. temperatura); null = sin bloqueo. */
  bloqueoPesados: string | null;
  /** Aplicaciones ajenas que usan la GPU; null = sin dato (no hay nvidia-smi). Nunca se cierran. */
  externos: { nombre: string; vramMB: number | null }[] | null;
  historial: Transicion[];
  config: ConfigGestor;
};
export type Disponibilidad = { ahora: boolean; alternativa: "cpu" | "modelo-ligero" | "esperar" | null; motivo: string };

export type OpcionesGestor = OpcionesArbitro & {
  /** Medición de memoria actual (RAM disponible, VRAM libre; la libre ya excluye a las aplicaciones externas). null/ausente = sin dato. */
  medir?: () => Promise<Pick<MemorySnapshot, "ramAvailableMB" | "vramFreeMB"> | null>;
  /** Procesos con VRAM (nvidia-smi --query-compute-apps). null = no disponible (sin nvidia-smi). */
  leerProcesosGpu?: () => Promise<GpuProcess[] | null>;
  ownPids?: number[];
  config?: Partial<ConfigGestor>;
  /** Persistencia (almacén de ajustes existente). Un fallo se anota en `avisos` y no afecta al gestor. */
  guardarConfig?: (c: ConfigGestor) => Promise<void>;
  programar?: Programador; intervaloVigilanciaMs?: number;
  paradaMaxMs?: number; historialMax?: number; cacheExternosMs?: number;
};

type Op = { id: number; conc: Concesion; inicio: number; ctl: AbortController; bloqueada: boolean; fin: boolean; avisarBloqueo: (m: string) => void };
type Rec = {
  def: DefinicionMotor; ops: Map<number, Op>; cargado: boolean; ultimoUso: number | null;
  transicion: "cargando" | "liberando" | null; fallo: "bloqueado" | "error" | null; mensaje: string | null; cadena: Promise<unknown>;
};

const vramDe = (d: DefinicionMotor) => (d.clase === "cpu" ? 0 : d.vramMB ?? 0);
const iso = (ms: number) => new Date(ms).toISOString();
const msgErr = (e: unknown) => (e instanceof Error ? e.message : String(e));

export class GestorRecursos extends Arbitro {
  private readonly g: OpcionesGestor;
  private readonly reloj: () => number;
  private readonly recs = new Map<string, Rec>();
  private config: ConfigGestor;
  private readonly historial: Transicion[] = [];
  private readonly pendientes = new Set<Promise<unknown>>();
  private idOp = 0;
  private vigilancia: Vigilancia | null = null;
  private cacheExternos: { en: number; v: GpuProcess[] | null } | null = null;

  constructor(opts: OpcionesGestor) {
    super(opts);
    this.g = opts; this.reloj = opts.ahora;
    this.config = { ...configPorDefecto(), ...(opts.config ?? {}), porMotor: { ...(opts.config?.porMotor ?? {}) } };
    this.config.maxPesados = validarMaxPesados(opts.config?.maxPesados ?? opts.maxPesados ?? 1);
    if (this.config.maxPesados !== this.maxPesados) this.fijarMaxPesados(this.config.maxPesados);
  }

  // ---------- registro ----------
  registrar(def: DefinicionMotor): void {
    if (!/^[\w.-]{1,60}$/.test(def.id)) throw new Error(`Id de motor no válido: «${def.id}».`);
    if (!["pesado-gpu", "ligero-gpu", "cpu"].includes(def.clase)) throw new Error(`Clase de motor no válida: «${def.clase}».`);
    if (typeof def.cargar !== "function" || typeof def.liberar !== "function") throw new Error(`El motor «${def.id}» necesita cargar() y liberar().`);
    const previo = this.recs.get(def.id);
    if (previo) { previo.def = def; return; } // registrar de nuevo actualiza la definición sin perder el estado
    this.recs.set(def.id, { def, ops: new Map(), cargado: false, ultimoUso: null, transicion: null, fallo: null, mensaje: null, cadena: Promise.resolve() });
  }
  motoresRegistrados(): string[] { return [...this.recs.keys()]; }
  private get(id: string): Rec { const r = this.recs.get(id); if (!r) throw new Error(`Motor no registrado: «${id}».`); return r; }

  /** Concesión para un motor registrado; la carga ocurre al conceder. */
  async usar(motorId: string, t: { trabajoId?: string; tipo?: string; prioridad?: number; caducidadMs?: number; signal?: AbortSignal } = {}): Promise<ConcesionMotor> {
    const def = this.get(motorId).def;
    const { signal, ...resto } = t;
    return this.adquirir({ ...resto, clase: def.clase === "pesado-gpu" ? "pesado" : "ligero", motor: motorId }, signal) as Promise<ConcesionMotor>;
  }

  override async adquirir(solicitud: SolicitudConcesion, signal?: AbortSignal): Promise<Concesion> {
    const rec = this.recs.get(solicitud.motor);
    const sol = rec && solicitud.caducidadMs === undefined && rec.def.latidoMs ? { ...solicitud, caducidadMs: rec.def.latidoMs } : solicitud;
    const c = await super.adquirir(sol, signal);
    if (!rec) return c;
    return this.activar(rec, c, signal);
  }

  private async activar(rec: Rec, c: Concesion, signal?: AbortSignal): Promise<ConcesionMotor> {
    const ctl = new AbortController();
    let avisarBloqueo: (m: string) => void = () => {};
    const alBloquear = new Promise<string>((res) => { avisarBloqueo = res; });
    const op: Op = { id: ++this.idOp, conc: c, inicio: this.reloj(), ctl, bloqueada: false, fin: false, avisarBloqueo };
    rec.ops.set(op.id, op); rec.ultimoUso = this.reloj();
    try {
      if (signal?.aborted) throw (signal.reason ?? Object.assign(new Error("La espera se canceló."), { name: "AbortError" }));
      if (c.clase === "ligero") await this.liberarParaMemoria(rec);
      await this.serializar(rec, () => this.cargarSiHaceFalta(rec));
      if (signal?.aborted) throw (signal.reason ?? Object.assign(new Error("La espera se canceló."), { name: "AbortError" }));
    } catch (e) {
      rec.ops.delete(op.id); op.fin = true; rec.ultimoUso = this.reloj(); c.liberar();
      throw e;
    }
    const concesion: ConcesionMotor = {
      get id() { return c.id; }, get clase() { return c.clase; }, get motor() { return c.motor; }, get trabajoId() { return c.trabajoId; },
      get liberada() { return c.liberada; }, get motivoLiberacion() { return c.motivoLiberacion; },
      liberar: () => { c.liberar(); this.terminarOp(rec, op); },
      renovar: () => c.renovar(),
      senal: ctl.signal, get bloqueada() { return op.bloqueada; }, alBloquear,
    };
    return concesion;
  }

  private terminarOp(rec: Rec, op: Op) {
    if (op.fin) return;
    op.fin = true; rec.ops.delete(op.id); rec.ultimoUso = this.reloj();
  }

  // ---------- transiciones ----------
  private serializar<T>(rec: Rec, fn: () => Promise<T>): Promise<T> {
    const p = rec.cadena.then(fn, fn);
    rec.cadena = p.catch(() => undefined);
    return p;
  }
  private anotar(t: Omit<Transicion, "en">) {
    this.historial.push({ en: iso(this.reloj()), ...t });
    const max = this.g.historialMax ?? 100;
    if (this.historial.length > max) this.historial.splice(0, this.historial.length - max);
  }

  private async cargarSiHaceFalta(rec: Rec) {
    const { def } = rec;
    if (rec.cargado && rec.fallo === "bloqueado") { // motor sospechoso: se intenta una parada amable antes de volver a cargarlo
      try { await conTope(def.liberar(), this.g.paradaMaxMs ?? 15_000); rec.cargado = false; } catch { /* se vuelve a cargar igualmente */ }
    }
    if (rec.cargado) { this.anotar({ motor: def.id, tipo: "reutilizado", motivo: "Se reutiliza el motor ya cargado (no vuelve a cargarse).", duracionMs: 0, ok: true }); return; }
    const t0 = this.reloj(); rec.transicion = "cargando";
    try {
      await def.cargar();
      rec.cargado = true; rec.fallo = null; rec.mensaje = null;
      this.anotar({ motor: def.id, tipo: "cargando", motivo: "Carga bajo demanda al conceder el turno.", duracionMs: this.reloj() - t0, ok: true });
    } catch (e) {
      rec.fallo = "error"; rec.mensaje = `No se pudo cargar: ${msgErr(e)}`;
      this.anotar({ motor: def.id, tipo: "error", motivo: rec.mensaje, duracionMs: this.reloj() - t0, ok: false });
      throw e;
    } finally { rec.transicion = null; }
  }

  private async ocupado(rec: Rec): Promise<boolean> {
    try { return rec.def.ocupado ? Boolean(await rec.def.ocupado()) : false; } catch { return true; } // ante la duda, no se libera
  }

  private async liberarRec(rec: Rec, razon: string, o: { preventivo?: boolean; limpiarBloqueo?: boolean } = {}): Promise<{ liberado: boolean; motivo: string }> {
    const def = rec.def;
    if (rec.ops.size > 0) return { liberado: false, motivo: "tiene una operación activa; no se libera." };
    return this.serializar(rec, async () => {
      if (rec.ops.size > 0) return { liberado: false, motivo: "tiene una operación activa; no se libera." };
      if (!rec.cargado && !rec.fallo && !o.preventivo) return { liberado: false, motivo: "ya estaba descargado." };
      if (await this.ocupado(rec)) return { liberado: false, motivo: "el motor está trabajando (ocupado); no se libera." };
      if (rec.ops.size > 0) return { liberado: false, motivo: "tiene una operación activa; no se libera." };
      const t0 = this.reloj(); rec.transicion = "liberando";
      try {
        await def.liberar();
        rec.cargado = false;
        if (rec.fallo !== "bloqueado" || o.limpiarBloqueo) { rec.fallo = null; rec.mensaje = null; } // «bloqueado» sigue visible hasta que alguien lo revise o se vuelva a cargar
        this.anotar({ motor: def.id, tipo: "liberando", motivo: razon, duracionMs: this.reloj() - t0, ok: true });
        return { liberado: true, motivo: razon };
      } catch (e) {
        rec.fallo = "error"; rec.mensaje = `No se pudo liberar: ${msgErr(e)}`;
        this.anotar({ motor: def.id, tipo: "error", motivo: rec.mensaje, duracionMs: this.reloj() - t0, ok: false });
        return { liberado: false, motivo: rec.mensaje };
      } finally { rec.transicion = null; }
    });
  }

  /** Liberación manual de un motor (segura: nunca con una operación activa; no lanza). */
  async liberar(motorId: string): Promise<{ liberado: boolean; motivo: string }> {
    const rec = this.recs.get(motorId);
    if (!rec) return { liberado: false, motivo: `Motor no registrado: «${motorId}».` };
    return this.liberarRec(rec, "Liberación manual.", { limpiarBloqueo: true });
  }
  /** Libera todo lo cargado que no se esté usando. */
  async liberarInactivos(): Promise<{ liberados: string[]; omitidos: { id: string; motivo: string }[] }> {
    const liberados: string[] = [], omitidos: { id: string; motivo: string }[] = [];
    for (const rec of this.recs.values()) {
      if (!rec.cargado && !rec.fallo) continue;
      const r = await this.liberarRec(rec, "Liberación manual de lo inactivo.", { limpiarBloqueo: true });
      (r.liberado ? liberados : omitidos).push(...(r.liberado ? [rec.def.id] : [{ id: rec.def.id, motivo: r.motivo }]) as never[]);
    }
    return { liberados, omitidos };
  }

  /** Un pesado va a empezar: se libera lo inactivo de GPU de los demás motores (el asistente al empezar imagen, la imagen al empezar vídeo…). */
  async liberarParaPesado(motor: string): Promise<string[]> {
    const hechos: string[] = [];
    // Primero los preventivos (el asistente), luego los demás pesados: mismo orden que el gancho histórico del árbitro.
    const orden = [...this.recs.values()].sort((a, b) => Number(Boolean(b.def.liberarAntesDePesado)) - Number(Boolean(a.def.liberarAntesDePesado)));
    for (const rec of orden) {
      if (rec.def.id === motor || rec.def.clase === "cpu") continue;
      if (rec.ops.size > 0) continue;
      const preventivo = Boolean(rec.def.liberarAntesDePesado);
      if (!rec.cargado && !preventivo) continue;
      const r = await this.liberarRec(rec, `Otro trabajo pesado («${motor}») necesita la memoria.`, { preventivo });
      if (r.liberado) hechos.push(rec.def.id);
    }
    return hechos;
  }

  /** Un ligero va a cargarse: solo se libera lo inactivo (el más antiguo primero) si lo medido no basta. Sin medición no hace nada. */
  private async liberarParaMemoria(objetivo: Rec) {
    const m = await this.medirSeguro();
    if (!m) return;
    const def = objetivo.def, margen = this.margenes();
    let ram = m.ramAvailableMB - margen.ram, vram = m.vramFreeMB === null ? null : m.vramFreeMB - margen.vram;
    const falta = () => (def.ramMB ?? 0) > ram || (vram !== null && vramDe(def) > vram);
    if (objetivo.cargado || !falta()) return;
    const candidatos = [...this.recs.values()].filter((r) => r !== objetivo && r.cargado && r.ops.size === 0).sort((a, b) => (a.ultimoUso ?? 0) - (b.ultimoUso ?? 0));
    for (const r of candidatos) {
      if (!falta()) break;
      const l = await this.liberarRec(r, `Se necesita memoria para «${def.id}».`);
      if (l.liberado) { ram += r.def.ramMB ?? 0; if (vram !== null) vram += vramDe(r.def); }
    }
  }
  private async medirSeguro() { try { return (await this.g.medir?.()) ?? null; } catch { return null; } }
  private margenes() {
    return { ram: this.config.margenRamMB ?? RESERVAS_POR_DEFECTO.ramWindowsMB, vram: this.config.margenVramMB ?? RESERVAS_POR_DEFECTO.vramEscritorioMB };
  }

  protected override async antesDePesado(ctx: ContextoGancho): Promise<void> {
    try { await this.liberarParaPesado(ctx.solicitud.motor); } catch (e) { this.avisos.push(`No se pudo liberar lo inactivo antes de un trabajo pesado (${msgErr(e)}).`); }
    await super.antesDePesado(ctx);
  }

  // ---------- vigilancia ----------
  override expirar(): number {
    const n = super.expirar();
    this.revisarBloqueos();
    return n;
  }
  private revisarBloqueos() {
    const t = this.reloj();
    for (const rec of this.recs.values()) {
      for (const op of [...rec.ops.values()]) {
        if (op.fin) continue;
        if (op.conc.liberada && op.conc.motivoLiberacion === "caducada") this.bloquear(rec, op, `La operación de «${rec.def.id}» no dio señales de vida (latido) a tiempo.`);
        else if (rec.def.operacionMaxMs && t - op.inicio > rec.def.operacionMaxMs) this.bloquear(rec, op, `La operación de «${rec.def.id}» superó el tiempo máximo (${Math.round(rec.def.operacionMaxMs / 1000)} s).`);
      }
    }
  }
  private bloquear(rec: Rec, op: Op, motivo: string) {
    if (op.fin) return;
    op.bloqueada = true; op.fin = true; rec.ops.delete(op.id); rec.ultimoUso = this.reloj();
    rec.fallo = "bloqueado"; rec.mensaje = motivo;
    this.anotar({ motor: rec.def.id, tipo: "bloqueado", motivo, duracionMs: this.reloj() - op.inicio, ok: false });
    this.avisos.push(motivo);
    op.ctl.abort(); op.avisarBloqueo(motivo);
    op.conc.liberar(); // idempotente: el turno queda libre para el siguiente trabajo
    const p = this.pararAmable(rec).catch(() => undefined).finally(() => this.pendientes.delete(p));
    this.pendientes.add(p);
  }
  private async pararAmable(rec: Rec) {
    if (rec.ops.size > 0) { rec.mensaje += " Otras operaciones siguen activas: no se para el motor."; return; }
    await this.serializar(rec, async () => {
      if (rec.ops.size > 0) return;
      const t0 = this.reloj(); rec.transicion = "liberando";
      try {
        const r = await conTope((rec.def.pararAmable ?? rec.def.liberar).call(rec.def), this.g.paradaMaxMs ?? 15_000);
        if (r.vencio) { rec.mensaje += " La parada amable no respondió a tiempo; no se matan procesos."; }
        else { rec.cargado = false; rec.mensaje += " Se pidió la parada amable del motor."; }
      } catch (e) { rec.mensaje += ` La parada amable falló (${msgErr(e)}); no se matan procesos.`; }
      finally { rec.transicion = null; this.anotar({ motor: rec.def.id, tipo: "liberando", motivo: "Parada amable tras bloqueo.", duracionMs: this.reloj() - t0, ok: !rec.cargado }); }
    });
  }

  /** Ronda de vigilancia: caducidades, tiempo máximo por operación y liberación de lo inactivo vencido. */
  async mantenimiento(): Promise<void> {
    super.tick(); // expirar() (que revisa bloqueos) + servir la cola
    await this.refrescarExternos();
    while (this.pendientes.size) await Promise.all([...this.pendientes]);
    const t = this.reloj();
    for (const rec of this.recs.values()) {
      if (!rec.cargado || rec.ops.size > 0 || rec.transicion || rec.fallo === "bloqueado") continue;
      if (haVencido(rec.ultimoUso, this.inactividadEfectiva(rec), t)) await this.liberarRec(rec, `Inactividad: sin uso durante ${Math.round(this.inactividadEfectiva(rec) / 1000)} s.`);
    }
  }
  override tick(): number { const n = super.tick(); void this.mantenimiento().catch(() => undefined); return n; }
  iniciarVigilancia(): void {
    this.vigilancia ??= crearVigilancia({ mantenimiento: () => this.mantenimiento(), intervaloMs: this.g.intervaloVigilanciaMs, programar: this.g.programar, alError: (e) => this.avisos.push(`La vigilancia de motores falló una ronda (${msgErr(e)}).`) });
    this.vigilancia.iniciar();
  }
  /** Apaga la vigilancia y espera a lo que esté en curso. NO descarga motores (los procesos propios se gestionan aparte). */
  async apagar(): Promise<void> {
    await this.vigilancia?.detener();
    while (this.pendientes.size) await Promise.all([...this.pendientes]);
    await Promise.all([...this.recs.values()].map((r) => r.cadena));
  }

  // ---------- configuración ----------
  private inactividadEfectiva(rec: Rec) { return inactividadDe(this.config, rec.def.id, rec.def.inactividadMs); }
  configuracion(): ConfigGestor { return { ...this.config, porMotor: { ...this.config.porMotor } }; }
  /** `motorId` null = global; ms null con motor = quitar la configuración propia de ese motor. */
  async configurarInactividad(motorId: string | null, ms: number | null): Promise<ConfigGestor> {
    if (motorId === null) { if (ms === null) throw new Error("La inactividad global necesita un valor."); this.config.inactividadMs = validarInactividadMs(ms); }
    else {
      if (!this.recs.has(motorId)) throw new Error(`Motor no registrado: «${motorId}».`);
      if (ms === null) delete this.config.porMotor[motorId]; else this.config.porMotor[motorId] = validarInactividadMs(ms);
    }
    await this.persistir(); return this.configuracion();
  }
  async configurarMaxPesados(n: number): Promise<ConfigGestor> { this.config.maxPesados = validarMaxPesados(n); this.fijarMaxPesados(n); await this.persistir(); return this.configuracion(); }
  async configurarMargenes(m: { ramMB?: number | null; vramMB?: number | null }): Promise<ConfigGestor> {
    if (m.ramMB !== undefined) this.config.margenRamMB = validarMargenMB(m.ramMB);
    if (m.vramMB !== undefined) this.config.margenVramMB = validarMargenMB(m.vramMB);
    await this.persistir(); return this.configuracion();
  }
  private async persistir() { try { await this.g.guardarConfig?.(this.configuracion()); } catch (e) { this.avisos.push(`No se pudo guardar la configuración del gestor (${msgErr(e)}).`); } }

  // ---------- consulta ----------
  /** Relee los procesos con VRAM (nvidia-smi) si la caché venció. Se llama en cada ronda de vigilancia y desde `estadoActual()`. */
  async refrescarExternos(forzar = false): Promise<void> {
    if (!this.g.leerProcesosGpu) return;
    const t = this.reloj();
    if (!forzar && this.cacheExternos && t - this.cacheExternos.en < (this.g.cacheExternosMs ?? 2000)) return;
    let v: GpuProcess[] | null = null;
    try { v = await this.g.leerProcesosGpu(); } catch { v = null; }
    this.cacheExternos = { en: t, v };
  }
  private externos(): { nombre: string; vramMB: number | null }[] | null {
    const v = this.cacheExternos?.v ?? null;
    if (v === null) return null; // sin dato (nunca inventado)
    return externalGpuProcesses(v, this.g.ownPids ?? [process.pid]).map((p) => ({ nombre: p.processName, vramMB: p.usedMemoryMB }));
  }

  private estadoDe(rec: Rec): EstadoMotor {
    if (rec.transicion) return rec.transicion === "cargando" ? "cargando" : "liberando";
    if (rec.fallo) return rec.fallo;
    if (rec.ops.size > 0) return "en-uso";
    return rec.cargado ? "cargado" : "descargado";
  }

  /** Estado para el panel (síncrono; `externos` sale de la última lectura, ver refrescarExternos/estadoActual). Incluye los campos del árbitro. */
  override estado(): EstadoGestor & ReturnType<Arbitro["estado"]> {
    const base = super.estado(); // también sirve a quien espere si caducó algo // también sirve a quien espere si caducó algo
    const motores: MotorEstado[] = [...this.recs.values()].map((rec) => {
      const estado = this.estadoDe(rec), enMemoria = rec.cargado || rec.transicion === "cargando";
      const inact = this.inactividadEfectiva(rec);
      const vence = estado === "cargado" ? venceEn(rec.ultimoUso, inact) : null;
      return {
        id: rec.def.id, nombre: rec.def.nombre ?? rec.def.id, clase: rec.def.clase, estado,
        ramMB: enMemoria ? rec.def.ramMB ?? null : null, vramMB: enMemoria && rec.def.clase !== "cpu" ? rec.def.vramMB ?? null : null,
        ultimoUso: rec.ultimoUso === null ? null : iso(rec.ultimoUso), liberaEn: vence === null ? null : iso(vence),
        inactividadMs: inact, trabajosActivos: rec.ops.size, mensaje: rec.mensaje,
      };
    });
    const m = this.margenes(), conf = (v: number | null) => (v === null ? "defecto" as const : "configurada" as const);
    return {
      ...base, motores,
      cola: this.colaEspera().map((e) => ({ trabajoId: e.trabajoId, tipo: e.tipo, motor: e.motor, esperaDesde: iso(e.esperaDesde), motivo: e.motivo })),
      reservas: [
        { recurso: "ram", valor: m.ram, unidad: "MB", origen: conf(this.config.margenRamMB) },
        { recurso: "vram", valor: m.vram, unidad: "MB", origen: conf(this.config.margenVramMB) },
        { recurso: "disco", valor: RESERVAS_POR_DEFECTO.discoTemporalMinMB, unidad: "MB", origen: "defecto" },
        { recurso: "temperatura", valor: RESERVAS_POR_DEFECTO.tempGpuMaxC, unidad: "C", origen: "defecto" },
      ],
      pesadosActivos: base.pesadosActivos, maxPesados: this.maxPesados, bloqueoPesados: this.bloqueoPesados,
      externos: this.externos(), historial: this.historial.slice(-(this.g.historialMax ?? 100)), config: this.configuracion(),
    };
  }

  /** Como estado(), pero relee antes los procesos externos de la GPU. */
  async estadoActual(): Promise<EstadoGestor> { await this.refrescarExternos(); return this.estado(); }

  /**
   * ¿Puede el asistente usar GPU/CPU ahora sin molestar a una generación? Solo CONSULTA: no carga ni interrumpe nada.
   * Con un pesado activo se sugiere CPU/modelo ligero/esperar; la generación nunca se interrumpe.
   */
  async disponibilidadPara(tipo: TipoDisponibilidad): Promise<Disponibilidad> {
    const gpu = tipo !== "asistente-cpu";
    const pesado = [...this.recs.values()].find((r) => r.def.clase === "pesado-gpu" && (r.ops.size > 0 || r.transicion === "cargando"));
    const base = super.estado();
    if (gpu && (pesado || base.pesadosActivos > 0)) {
      const quien = pesado ? `«${pesado.def.id}»` : "un trabajo pesado";
      const alternativa = tipo === "vision" ? "modelo-ligero" : "cpu";
      return { ahora: false, alternativa, motivo: `${quien} está usando la GPU; no se interrumpe. ${alternativa === "cpu" ? "Puede ejecutarse en CPU (más lento)." : "Usa un modelo de visión más ligero o espera a que termine."}` };
    }
    const m = await this.medirSeguro();
    const margen = this.margenes();
    if (m) {
      const minRam = 1024;
      if (m.ramAvailableMB - margen.ram < minRam) return { ahora: false, alternativa: tipo === "asistente-cpu" ? "esperar" : "modelo-ligero", motivo: "Queda poca RAM libre tras reservar la de Windows." };
      if (gpu && m.vramFreeMB !== null && m.vramFreeMB - margen.vram < 512) return { ahora: false, alternativa: "cpu", motivo: "Queda poca VRAM libre (otras aplicaciones o motores la usan); se puede usar la CPU." };
    }
    return { ahora: true, alternativa: null, motivo: m ? "Hay memoria libre y no hay generaciones pesadas en marcha." : "No hay generaciones pesadas en marcha (sin medición de memoria disponible)." };
  }
}

/** Atajo: ¿es este objeto un gestor de recursos (y no un árbitro simple)? */
export const esGestor = (x: unknown): x is GestorRecursos => x instanceof GestorRecursos;
