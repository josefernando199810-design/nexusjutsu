// Monitor de recursos (Fase 5, recursos).
// Qué hace: muestreo periódico con reloj y lector INYECTADOS, ventana deslizante de muestras y detección de tendencias: VRAM
//   subiendo hacia el límite, RAM casi llena, temperatura sostenida por encima del umbral y disco temporal agotándose. Emite
//   avisos en español y una recomendación: "continuar" o "pausar-tras-paso-actual" (jamás matar nada: quien lo integre decide
//   pausar entre pasos). Guarda el pico de RAM/VRAM/temperatura por trabajo para el historial y el benchmark.
//   No usa temporizadores propios: iniciar() recibe un planificador inyectado.
// Al integrarse: el lector sería hardware.ts (construirInventario) + os; el planificador, setInterval; la recomendación la
//   consultaría la cola entre pasos del trabajo. Falta verificar: lecturas reales en Windows y los umbrales (ESTIMADOS: VRAM
//   95 %, RAM 95 %, horizonte 60 s, temperatura sostenida 60 s). Las pruebas usan datos y reloj simulados.

import type { Reservas } from "./reservas.ts";

export type MuestraRecursos = {
  t: number; // ms del reloj inyectado
  ramUsadaMB: number; ramTotalMB: number;
  vramUsadaMB: number | null; vramTotalMB: number | null;
  gpuTempC: number | null; discoTemporalLibreMB: number | null;
};

export type TipoAviso = "vram-subiendo" | "ram-alta" | "temperatura-sostenida" | "disco-agotandose";
export type Aviso = { tipo: TipoAviso; nivel: "advertencia" | "critico"; mensaje: string };
export type Recomendacion = "continuar" | "pausar-tras-paso-actual";
export type ResultadoMuestreo = { muestra: MuestraRecursos; avisos: Aviso[]; recomendacion: Recomendacion };
export type PicoTrabajo = { trabajoId: string; ramMaxMB: number; vramMaxMB: number | null; tempMaxC: number | null; muestras: number };

export type OpcionesMonitor = {
  ahora: () => number;
  leer: () => MuestraRecursos | Promise<MuestraRecursos>;
  reservas: Reservas;
  ventana?: number; // nº máximo de muestras (por defecto 30)
  minMuestrasTendencia?: number; // por defecto 4
  umbralVramPct?: number; umbralRamPct?: number; // por defecto 0.95
  horizonteS?: number; // por defecto 60
  tempSostenidaMs?: number; // por defecto 60 000
};

// Pendiente por mínimos cuadrados en unidades por segundo; null si no hay base para calcularla.
export function pendientePorSegundo(puntos: { t: number; v: number }[]): number | null {
  if (puntos.length < 2) return null;
  const n = puntos.length, t0 = puntos[0].t;
  const xs = puntos.map((p) => (p.t - t0) / 1000), ys = puntos.map((p) => p.v);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  return den > 0 ? num / den : null;
}

export class MonitorRecursos {
  private readonly o: Required<Omit<OpcionesMonitor, "ahora" | "leer" | "reservas">> & Pick<OpcionesMonitor, "ahora" | "leer" | "reservas">;
  private muestras: MuestraRecursos[] = [];
  private picos = new Map<string, PicoTrabajo>();
  private pausaPorTemperatura = false;
  private detener: (() => void) | null = null;

  constructor(opts: OpcionesMonitor) {
    this.o = { ventana: 30, minMuestrasTendencia: 4, umbralVramPct: 0.95, umbralRamPct: 0.95, horizonteS: 60, tempSostenidaMs: 60_000, ...opts };
  }

  get ventana(): readonly MuestraRecursos[] { return this.muestras; }
  cambiarReservas(reservas: Reservas) { this.o.reservas = reservas; }

  iniciarTrabajo(trabajoId: string) { this.picos.set(trabajoId, { trabajoId, ramMaxMB: 0, vramMaxMB: null, tempMaxC: null, muestras: 0 }); }
  // Devuelve el pico y deja de seguirlo.
  finalizarTrabajo(trabajoId: string): PicoTrabajo | null { const p = this.picos.get(trabajoId) ?? null; this.picos.delete(trabajoId); return p; }
  picoDe(trabajoId: string): PicoTrabajo | null { return this.picos.get(trabajoId) ?? null; }

  async muestrear(): Promise<ResultadoMuestreo> {
    const muestra = await this.o.leer();
    this.muestras.push(muestra);
    if (this.muestras.length > this.o.ventana) this.muestras.splice(0, this.muestras.length - this.o.ventana);
    for (const p of this.picos.values()) {
      p.muestras += 1; p.ramMaxMB = Math.max(p.ramMaxMB, muestra.ramUsadaMB);
      if (muestra.vramUsadaMB !== null) p.vramMaxMB = Math.max(p.vramMaxMB ?? 0, muestra.vramUsadaMB);
      if (muestra.gpuTempC !== null) p.tempMaxC = Math.max(p.tempMaxC ?? -Infinity, muestra.gpuTempC);
    }
    const avisos = this.analizar(muestra);
    const recomendacion: Recomendacion = avisos.some((a) => a.nivel === "critico") ? "pausar-tras-paso-actual" : "continuar";
    return { muestra, avisos, recomendacion };
  }

  // El planificador (p. ej. setInterval) es inyectado; devuelve la función que lo cancela.
  iniciar(planificador: (cada: () => void) => () => void, alResultado: (r: ResultadoMuestreo) => void, alError?: (e: unknown) => void) {
    this.parar();
    let enCurso = false;
    this.detener = planificador(() => {
      if (enCurso) return; // sin solapar lecturas lentas
      enCurso = true;
      // Un fallo de los propios callbacks no debe convertirse en un rechazo sin capturar (tumbaría el proceso).
      this.muestrear().then(alResultado, (e) => alError?.(e)).catch(() => undefined).finally(() => { enCurso = false; });
    });
  }
  parar() { this.detener?.(); this.detener = null; }

  private analizar(ultima: MuestraRecursos): Aviso[] {
    const avisos: Aviso[] = [];
    const { reservas } = this.o;
    const serie = (f: (m: MuestraRecursos) => number | null) => this.muestras.flatMap((m) => { const v = f(m); return v === null ? [] : [{ t: m.t, v }]; });

    // VRAM
    if (ultima.vramUsadaMB !== null && ultima.vramTotalMB) {
      const limite = ultima.vramTotalMB * this.o.umbralVramPct, pct = Math.round((ultima.vramUsadaMB / ultima.vramTotalMB) * 100);
      if (ultima.vramUsadaMB >= limite) avisos.push({ tipo: "vram-subiendo", nivel: "critico", mensaje: `La VRAM está al ${pct} %: se recomienda pausar tras el paso actual para no agotarla.` });
      else {
        const s = serie((m) => m.vramUsadaMB), pend = s.length >= this.o.minMuestrasTendencia ? pendientePorSegundo(s) : null;
        if (pend !== null && pend > 0 && ultima.vramUsadaMB + pend * this.o.horizonteS >= limite) {
          avisos.push({ tipo: "vram-subiendo", nivel: "critico", mensaje: `La VRAM sube unos ${Math.round(pend)} MB/s y llegaría al límite en menos de ${this.o.horizonteS} s: se recomienda pausar tras el paso actual.` });
        }
      }
    }
    // RAM
    if (ultima.ramTotalMB > 0) {
      const pct = ultima.ramUsadaMB / ultima.ramTotalMB;
      if (pct >= this.o.umbralRamPct) avisos.push({ tipo: "ram-alta", nivel: "critico", mensaje: `La RAM está al ${Math.round(pct * 100)} %: se recomienda pausar tras el paso actual para no ahogar a Windows.` });
      else {
        const s = serie((m) => m.ramUsadaMB), pend = s.length >= this.o.minMuestrasTendencia ? pendientePorSegundo(s) : null;
        if (pend !== null && pend > 0 && (ultima.ramUsadaMB + pend * this.o.horizonteS) / ultima.ramTotalMB >= this.o.umbralRamPct) {
          avisos.push({ tipo: "ram-alta", nivel: "advertencia", mensaje: `La RAM sube unos ${Math.round(pend)} MB/s y podría agotarse en menos de ${this.o.horizonteS} s.` });
        }
      }
    }
    // Temperatura sostenida (con histéresis: se reanuda al bajar de tempGpuReanudarC)
    if (ultima.gpuTempC !== null) {
      const ventanaT = this.muestras.filter((m) => m.gpuTempC !== null && ultima.t - m.t <= this.o.tempSostenidaMs);
      const cubre = ventanaT.length >= 2 && ultima.t - ventanaT[0].t >= this.o.tempSostenidaMs * 0.9;
      if (cubre && ventanaT.every((m) => (m.gpuTempC as number) >= reservas.tempGpuMaxC)) this.pausaPorTemperatura = true;
      else if (ultima.gpuTempC <= reservas.tempGpuReanudarC) this.pausaPorTemperatura = false;
      if (this.pausaPorTemperatura) avisos.push({ tipo: "temperatura-sostenida", nivel: "critico", mensaje: `La GPU lleva tiempo a ${reservas.tempGpuMaxC} °C o más (ahora ${ultima.gpuTempC} °C): se pausa tras el paso actual hasta que baje de ${reservas.tempGpuReanudarC} °C. No se cambia ningún límite de la GPU.` });
      else if (ultima.gpuTempC >= reservas.tempGpuMaxC) avisos.push({ tipo: "temperatura-sostenida", nivel: "advertencia", mensaje: `La GPU está a ${ultima.gpuTempC} °C, por encima del umbral de espera (${reservas.tempGpuMaxC} °C).` });
    }
    // Disco temporal
    if (ultima.discoTemporalLibreMB !== null) {
      const min = reservas.discoTemporalMinMB;
      if (ultima.discoTemporalLibreMB < min) avisos.push({ tipo: "disco-agotandose", nivel: "critico", mensaje: `Queda poco disco temporal (${Math.round(ultima.discoTemporalLibreMB)} MB, mínimo ${min} MB): se recomienda pausar tras el paso actual y liberar espacio.` });
      else {
        const s = serie((m) => m.discoTemporalLibreMB), pend = s.length >= this.o.minMuestrasTendencia ? pendientePorSegundo(s) : null;
        if (pend !== null && pend < 0 && ultima.discoTemporalLibreMB + pend * this.o.horizonteS < min) {
          avisos.push({ tipo: "disco-agotandose", nivel: "critico", mensaje: `El disco temporal se llena unos ${Math.round(-pend)} MB/s y bajaría del mínimo (${min} MB) en menos de ${this.o.horizonteS} s: se recomienda pausar tras el paso actual.` });
        }
      }
    }
    return avisos;
  }
}
