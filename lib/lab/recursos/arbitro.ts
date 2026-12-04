// Árbitro compartido entre motores (Fase 5, recursos).
// Qué hace: cola común para ComfyUI, LightX2V, ffmpeg… mediante concesiones (leases) de clase "pesado" o "ligero". Máximo 1
//   pesado a la vez y un tope de ligeros. Orden: prioridad con ENVEJECIMIENTO (cada `envejecimientoMs` de espera suma 1 de
//   prioridad) y FIFO entre iguales, así nada se queda sin servir. La espera admite AbortSignal. La liberación está garantizada
//   (ejecutar() libera aunque el ejecutor lance; liberar() es idempotente). Las concesiones abandonadas caducan según el reloj
//   inyectado (expirar()/tick()); `renovar()` actúa de latido. Gancho `antesDeConcederPesado`: se espera ANTES de conceder un
//   pesado para pedir la descarga de modelos del motor anterior (p. ej. POST /free). NO usa temporizadores: quien lo integre
//   llama a tick() periódicamente. NUNCA mata procesos.
// Al integrarse: lib/queue/ pasaría por aquí cada trabajo de cualquier motor; el gancho llamaría a POST /free de ComfyUI o al
//   equivalente de LightX2V. Falta verificar: comportamiento con motores reales y tiempos de caducidad adecuados (los valores por
//   defecto son ESTIMADOS). Las pruebas usan reloj y motores simulados.

import type { ClaseTrabajo } from "./admision.ts";

export type SolicitudConcesion = {
  clase: ClaseTrabajo;
  motor: string; // "comfyui" | "lightx2v" | "ffmpeg" …
  trabajoId?: string;
  tipo?: string; // tipo de trabajo de la cola (solo informativo: lo muestra el panel de recursos)
  prioridad?: number; // mayor = antes (por defecto 0)
  caducidadMs?: number; // sin renovar durante este tiempo, la concesión caduca
};

export type Concesion = {
  readonly id: number; readonly clase: ClaseTrabajo; readonly motor: string; readonly trabajoId: string | null;
  readonly liberada: boolean; readonly motivoLiberacion: "liberada" | "caducada" | null;
  liberar(): void; renovar(): void;
};

export type ContextoGancho = { solicitud: SolicitudConcesion; motorAnterior: string | null };
export type OpcionesArbitro = {
  ahora: () => number;
  maxPesados?: number; maxLigeros?: number; caducidadMs?: number; envejecimientoMs?: number;
  antesDeConcederPesado?: (ctx: ContextoGancho) => void | Promise<void>;
  alCaducar?: (c: Concesion) => void;
};

type Espera = {
  seq: number; solicitud: SolicitudConcesion; encoladoEn: number; prioridad: number;
  resolve: (c: Concesion) => void; reject: (e: unknown) => void; signal?: AbortSignal; onAbort?: () => void; abortada: boolean; abortError?: unknown;
};
type Activa = { concesion: Concesion; venceEn: number; caducidadMs: number; marcar: (motivo: "liberada" | "caducada") => void };

export const CADUCIDAD_POR_DEFECTO_MS = 30 * 60 * 1000; // ESTIMADO: 30 min sin latido
export const ENVEJECIMIENTO_POR_DEFECTO_MS = 30_000; // ESTIMADO: +1 de prioridad cada 30 s de espera

export class Arbitro {
  private opts: Required<Pick<OpcionesArbitro, "ahora" | "maxPesados" | "maxLigeros" | "caducidadMs" | "envejecimientoMs">> & OpcionesArbitro;
  private cola: Espera[] = [];
  private activas = new Map<number, Activa>();
  private preparando = 0; // pesados reservados cuyo gancho aún se está ejecutando
  private seq = 0; private idConcesion = 0;
  private motorAnterior: string | null = null;
  readonly avisos: string[] = [];

  constructor(opts: OpcionesArbitro) {
    this.opts = { maxPesados: 1, maxLigeros: 3, caducidadMs: CADUCIDAD_POR_DEFECTO_MS, envejecimientoMs: ENVEJECIMIENTO_POR_DEFECTO_MS, ...opts };
    if (this.opts.maxPesados < 1 || this.opts.maxLigeros < 1) throw new Error("El árbitro necesita al menos 1 hueco pesado y 1 ligero.");
  }

  private bloqueoPesadosMotivo: string | null = null;
  /** Motivo vigente del bloqueo de pesados nuevos (null = sin bloqueo). */
  get bloqueoPesados(): string | null { return this.bloqueoPesadosMotivo; }
  /** Con motivo: no se admiten NUEVOS pesados (esperan en cola con ese motivo); null lo levanta. Nunca interrumpe lo que ya está en marcha. */
  bloquearPesados(motivo: string | null): void {
    this.bloqueoPesadosMotivo = motivo && motivo.trim() ? motivo.trim() : null;
    if (!this.bloqueoPesadosMotivo) this.bombear();
  }
  /** Hueco pesado máximo vigente (configurable en caliente; mínimo 1). */
  get maxPesados(): number { return this.opts.maxPesados; }
  fijarMaxPesados(n: number): void {
    if (!Number.isInteger(n) || n < 1) throw new Error("El máximo de trabajos pesados simultáneos debe ser un entero de al menos 1.");
    this.opts = { ...this.opts, maxPesados: n };
    this.bombear();
  }
  /** Quién espera ahora (solo lectura, para el panel): una entrada por solicitud en cola, en orden de servicio. */
  colaEspera(): { trabajoId: string | null; tipo: string | null; motor: string; clase: ClaseTrabajo; esperaDesde: number; motivo: string | null }[] {
    return this.ordenada().map((e) => ({ trabajoId: e.solicitud.trabajoId ?? null, tipo: e.solicitud.tipo ?? null, motor: e.solicitud.motor, clase: e.solicitud.clase, esperaDesde: e.encoladoEn, motivo: this.motivoEspera(e.solicitud.clase) }));
  }
  /** Concesiones vigentes (solo lectura, para el panel). */
  concesionesActivas(): { id: number; motor: string; clase: ClaseTrabajo; trabajoId: string | null }[] {
    return [...this.activas.values()].map((a) => ({ id: a.concesion.id, motor: a.concesion.motor, clase: a.concesion.clase, trabajoId: a.concesion.trabajoId }));
  }

  estado() {
    // Si al consultar caduca alguna concesión, se sirve en el acto a quien espera (si no, seguiría bloqueado hasta otro tick()).
    if (this.expirar() > 0) this.bombear();
    const cuenta = (c: ClaseTrabajo) => [...this.activas.values()].filter((a) => a.concesion.clase === c).length;
    return { pesadosActivos: cuenta("pesado") + this.preparando, ligerosActivos: cuenta("ligero"), enCola: this.cola.length, motorAnterior: this.motorAnterior };
  }

  // ¿Una solicitud de esta clase tendría que esperar AHORA? Devuelve el motivo en español (para mostrarlo como «Esperando: …») o
  // null si se serviría de inmediato. Solo informa: no reserva nada ni cambia el orden.
  motivoEspera(clase: ClaseTrabajo): string | null {
    if (this.expirar() > 0) this.bombear();
    const activas = [...this.activas.values()].filter((a) => a.concesion.clase === clase);
    // Solo el motor: el motivo lo ve el dueño del trabajo que espera y no debe revelar trabajos de otros usuarios.
    const de = (a: Activa) => `«${a.concesion.motor}»`;
    if (clase === "pesado") {
      if (this.bloqueoPesadosMotivo) return this.bloqueoPesadosMotivo;
      if (this.pesadosOcupados() < this.opts.maxPesados) return this.cola.some((e) => e.solicitud.clase === "pesado") ? "hay otros trabajos pesados esperando turno antes" : null;
      return activas.length ? `otro trabajo pesado usa la GPU ahora: ${activas.map(de).join(", ")}` : "se está liberando la memoria del motor anterior";
    }
    return this.ligerosOcupados() >= this.opts.maxLigeros ? `ya hay ${this.opts.maxLigeros} trabajos ligeros en marcha` : null;
  }

  adquirir(solicitud: SolicitudConcesion, signal?: AbortSignal): Promise<Concesion> {
    if (signal?.aborted) return Promise.reject(abortError(signal));
    return new Promise<Concesion>((resolve, reject) => {
      const espera: Espera = { seq: this.seq++, solicitud, encoladoEn: this.opts.ahora(), prioridad: solicitud.prioridad ?? 0, resolve, reject, signal, abortada: false };
      if (signal) {
        espera.onAbort = () => {
          espera.abortada = true; espera.abortError = abortError(signal);
          const i = this.cola.indexOf(espera);
          if (i >= 0) { this.cola.splice(i, 1); this.limpiar(espera); reject(espera.abortError); this.bombear(); }
          // si ya estaba en preparación (gancho), conceder() lo detecta y libera el hueco
        };
        signal.addEventListener("abort", espera.onAbort, { once: true });
      }
      this.cola.push(espera);
      this.bombear();
    });
  }

  // Adquiere, ejecuta y SIEMPRE libera (también si fn lanza o rechaza).
  async ejecutar<T>(solicitud: SolicitudConcesion, fn: (c: Concesion) => Promise<T> | T, signal?: AbortSignal): Promise<T> {
    const c = await this.adquirir(solicitud, signal);
    try { return await fn(c); } finally { c.liberar(); }
  }

  // Libera las concesiones sin latido. Devuelve cuántas caducaron. Llamar periódicamente desde el integrador.
  expirar(): number {
    const t = this.opts.ahora();
    let n = 0;
    for (const [id, a] of [...this.activas]) {
      if (a.venceEn <= t) { this.activas.delete(id); a.marcar("caducada"); n += 1; this.avisos.push(`La concesión ${id} de «${a.concesion.motor}» caducó sin liberarse y se recuperó.`); try { this.opts.alCaducar?.(a.concesion); } catch { /* el aviso no debe romper al árbitro */ } }
    }
    return n;
  }
  tick(): number { const n = this.expirar(); this.bombear(); return n; }

  /** Punto de extensión (lo amplía el gestor de motores): por defecto solo el gancho de las opciones. */
  protected async antesDePesado(ctx: ContextoGancho): Promise<void> { if (this.opts.antesDeConcederPesado) await this.opts.antesDeConcederPesado(ctx); }

  private limpiar(e: Espera) { if (e.signal && e.onAbort) e.signal.removeEventListener("abort", e.onAbort); }

  private pesadosOcupados() { return [...this.activas.values()].filter((a) => a.concesion.clase === "pesado").length + this.preparando; }
  private ligerosOcupados() { return [...this.activas.values()].filter((a) => a.concesion.clase === "ligero").length; }

  private ordenada(): Espera[] {
    const t = this.opts.ahora(), env = this.opts.envejecimientoMs;
    const efectiva = (e: Espera) => e.prioridad + Math.floor(Math.max(0, t - e.encoladoEn) / env);
    return [...this.cola].sort((a, b) => efectiva(b) - efectiva(a) || a.seq - b.seq);
  }

  private bombear() {
    this.expirar();
    for (const e of this.ordenada()) {
      const pesado = e.solicitud.clase === "pesado";
      if (pesado && this.bloqueoPesadosMotivo) continue;
      if (pesado ? this.pesadosOcupados() >= this.opts.maxPesados : this.ligerosOcupados() >= this.opts.maxLigeros) continue;
      this.cola.splice(this.cola.indexOf(e), 1);
      if (pesado) { this.preparando += 1; void this.concederPesado(e); }
      else this.entregar(e);
    }
  }

  private async concederPesado(e: Espera) {
    try {
      try { await this.antesDePesado({ solicitud: e.solicitud, motorAnterior: this.motorAnterior }); }
      catch (error) { this.avisos.push(`El gancho previo a un trabajo pesado falló (${error instanceof Error ? error.message : String(error)}); se continúa y la admisión volverá a medir la memoria.`); }
    } finally { this.preparando -= 1; }
    if (e.abortada) { this.limpiar(e); e.reject(e.abortError); this.bombear(); return; }
    this.entregar(e);
  }

  private entregar(e: Espera) {
    this.limpiar(e);
    const s = e.solicitud, id = ++this.idConcesion, caducidadMs = s.caducidadMs ?? this.opts.caducidadMs;
    let liberada = false; let motivo: "liberada" | "caducada" | null = null;
    const registro: Activa = { concesion: null as unknown as Concesion, venceEn: this.opts.ahora() + caducidadMs, caducidadMs, marcar: (m) => { liberada = true; motivo = m; } };
    const concesion: Concesion = {
      id, clase: s.clase, motor: s.motor, trabajoId: s.trabajoId ?? null,
      get liberada() { return liberada; }, get motivoLiberacion() { return motivo; },
      liberar: () => { if (liberada) return; this.activas.delete(id); registro.marcar("liberada"); this.bombear(); },
      renovar: () => { if (!liberada) registro.venceEn = this.opts.ahora() + caducidadMs; },
    };
    registro.concesion = concesion;
    this.activas.set(id, registro);
    if (s.clase === "pesado") this.motorAnterior = s.motor;
    e.resolve(concesion);
  }
}

function abortError(signal: AbortSignal): unknown {
  if (signal.reason !== undefined) return signal.reason;
  const e = new Error("La espera se canceló."); e.name = "AbortError"; return e;
}
