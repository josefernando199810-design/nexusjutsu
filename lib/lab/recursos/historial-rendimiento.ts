// Historial de rendimiento ACOTADO (panel /recursos).
// Qué hace: guarda las últimas muestras de sensores (una cada `minIntervaloMs`) y las últimas duraciones de trabajos, y estima el
//   tiempo de un trabajo nuevo con la mediana de sus duraciones correctas anteriores del mismo tipo (null si no hay datos: no se
//   inventa). La persistencia es inyectada (`leer`/`escribir`): un archivo dañado se ignora y empieza vacío; las escrituras se
//   serializan y un fallo de disco nunca tumba la aplicación.
// Al integrarse: la pantalla /recursos lo crea con un archivo `<datos>/rendimiento.json` (escritura atómica).
// Falta verificar: el uso real durante días en el PC (tamaño del archivo con 240 muestras + 300 duraciones: unos 40 KB).

import type { LecturaSensores } from "./sensores.ts";

export type MuestraHistorial = { t: number; gpuC: number | null; gpuPct: number | null; vramMB: number | null; cpuC: number | null; cpuPct: number | null; ramMB: number | null };
export type DuracionTrabajo = { id: string; tipo: string; ms: number; ok: boolean; en: number };
type Contenido = { v: 1; muestras: MuestraHistorial[]; duraciones: DuracionTrabajo[] };

export type OpcionesHistorial = {
  leer: () => Promise<string | null>; escribir: (texto: string) => Promise<void>;
  ahora?: () => number; maxMuestras?: number; maxDuraciones?: number; minIntervaloMs?: number;
};

const esNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const numONull = (v: unknown) => (esNum(v) ? v : null);

export function crearHistorial(o: OpcionesHistorial) {
  const ahora = o.ahora ?? Date.now;
  const maxM = o.maxMuestras ?? 240, maxD = o.maxDuraciones ?? 300, minInt = o.minIntervaloMs ?? 30_000;
  let datos: Contenido | null = null;
  let cola: Promise<void> = Promise.resolve();

  async function cargar(): Promise<Contenido> {
    if (datos) return datos;
    let c: Contenido = { v: 1, muestras: [], duraciones: [] };
    try {
      const t = await o.leer();
      const j = t ? JSON.parse(t) as Partial<Contenido> : null;
      if (j && Array.isArray(j.muestras) && Array.isArray(j.duraciones)) {
        c = {
          v: 1,
          muestras: j.muestras.filter((m): m is MuestraHistorial => !!m && esNum((m as MuestraHistorial).t)).map((m) => ({ t: m.t, gpuC: numONull(m.gpuC), gpuPct: numONull(m.gpuPct), vramMB: numONull(m.vramMB), cpuC: numONull(m.cpuC), cpuPct: numONull(m.cpuPct), ramMB: numONull(m.ramMB) })).slice(-maxM),
          duraciones: j.duraciones.filter((d): d is DuracionTrabajo => !!d && typeof d.id === "string" && typeof d.tipo === "string" && esNum(d.ms) && d.ms >= 0 && esNum(d.en)).map((d) => ({ id: d.id, tipo: d.tipo, ms: d.ms, ok: d.ok === true, en: d.en })).slice(-maxD),
        };
      }
    } catch { /* archivo ausente o dañado: se empieza vacío */ }
    datos = c;
    return c;
  }
  const guardar = (c: Contenido) => { cola = cola.then(() => o.escribir(JSON.stringify(c))).catch(() => undefined); return cola; };

  return {
    /** Añade una muestra si pasó el intervalo mínimo desde la última. Devuelve si se guardó. */
    async registrarMuestra(l: LecturaSensores): Promise<boolean> {
      const c = await cargar();
      const t = l.tomadoEn ?? ahora();
      const ultima = c.muestras[c.muestras.length - 1];
      if (ultima && t - ultima.t < minInt) return false;
      c.muestras.push({ t, gpuC: l.gpu.tempC.valor, gpuPct: l.gpu.utilPct.valor, vramMB: l.gpu.vramUsadaMB.valor, cpuC: l.cpu.tempC.valor, cpuPct: l.cpu.cargaPct.valor, ramMB: l.ram.usadaMB.valor });
      if (c.muestras.length > maxM) c.muestras.splice(0, c.muestras.length - maxM);
      await guardar(c);
      return true;
    },
    /** Incorpora duraciones de trabajos terminados (sin duplicar por id). Devuelve cuántas son nuevas. */
    async sincronizarDuraciones(trabajos: { id: string; tipo: string; estado: string; iniciadoEn: string | null; terminadoEn: string | null }[]): Promise<number> {
      const c = await cargar();
      const vistos = new Set(c.duraciones.map((d) => d.id));
      let nuevas = 0;
      for (const t of trabajos) {
        if ((t.estado !== "completado" && t.estado !== "fallido") || !t.iniciadoEn || !t.terminadoEn || vistos.has(t.id)) continue;
        const ini = Date.parse(t.iniciadoEn), fin = Date.parse(t.terminadoEn);
        if (!Number.isFinite(ini) || !Number.isFinite(fin) || fin < ini) continue;
        c.duraciones.push({ id: t.id, tipo: t.tipo, ms: fin - ini, ok: t.estado === "completado", en: fin });
        vistos.add(t.id); nuevas++;
      }
      if (nuevas) {
        c.duraciones.sort((a, b) => a.en - b.en);
        if (c.duraciones.length > maxD) c.duraciones.splice(0, c.duraciones.length - maxD);
        await guardar(c);
      }
      return nuevas;
    },
    /** Mediana de las últimas 10 duraciones CORRECTAS del tipo; null sin datos. */
    async estimarMs(tipo: string): Promise<{ ms: number; muestras: number } | null> {
      const c = await cargar();
      const v = c.duraciones.filter((d) => d.tipo === tipo && d.ok).slice(-10).map((d) => d.ms).sort((a, b) => a - b);
      if (!v.length) return null;
      const m = v.length % 2 ? v[(v.length - 1) / 2] : (v[v.length / 2 - 1] + v[v.length / 2]) / 2;
      return { ms: Math.round(m), muestras: v.length };
    },
    async muestras(n = maxM): Promise<MuestraHistorial[]> { return (await cargar()).muestras.slice(-n); },
    async duraciones(n = 20): Promise<DuracionTrabajo[]> { return (await cargar()).duraciones.slice(-n).reverse(); },
    /** Resumen por tipo: nº, mediana y máximo de las duraciones correctas. */
    async resumenPorTipo(): Promise<{ tipo: string; n: number; medianaMs: number; maxMs: number; fallos: number }[]> {
      const c = await cargar();
      const tipos = [...new Set(c.duraciones.map((d) => d.tipo))].sort();
      return tipos.map((tipo) => {
        const todos = c.duraciones.filter((d) => d.tipo === tipo), ok = todos.filter((d) => d.ok).map((d) => d.ms).sort((a, b) => a - b);
        const mediana = ok.length ? (ok.length % 2 ? ok[(ok.length - 1) / 2] : Math.round((ok[ok.length / 2 - 1] + ok[ok.length / 2]) / 2)) : 0;
        return { tipo, n: ok.length, medianaMs: mediana, maxMs: ok.length ? ok[ok.length - 1] : 0, fallos: todos.length - ok.length };
      });
    },
    async vaciar() { datos = { v: 1, muestras: [], duraciones: [] }; await guardar(datos); },
    /** Espera a que terminen las escrituras pendientes (pruebas y cierre). */
    async esperarEscrituras() { await cola; },
  };
}
export type HistorialRendimiento = ReturnType<typeof crearHistorial>;
