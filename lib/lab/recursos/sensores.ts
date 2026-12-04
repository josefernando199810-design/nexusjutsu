// Supervisión de sensores y recursos (panel /recursos).
// Qué hace: lee, SOLO en lectura y con todo inyectable, la temperatura/uso/VRAM/potencia de la GPU (nvidia-smi con argumentos en
//   array), la temperatura de la CPU (Linux: /sys/class/hwmon y thermal_zone; Windows: sin sensor propio, hace falta una fuente
//   externa como LibreHardwareMonitor/WMI y aquí queda «sin sensor»), la carga de CPU, la RAM, el espacio libre por ubicación
//   (statfs, también multidisco), los procesos de GPU, los motores del gestor de recursos (activos y bloqueados) y los errores
//   de memoria recientes. Cada medida lleva `fuente` y es `null` si no hay sensor: NUNCA se inventa un valor.
//   Umbrales adaptativos por hardware (GPU >= 83 °C aviso, >= 88 °C bloquea trabajos pesados nuevos hasta bajar), configurables y
//   marcados «por validar en el PC». No toca BIOS, voltajes, relojes ni límites de la GPU: solo mide y avisa.
//   El bloqueo se pide al gestor con `bloquearPesados(motivo|null)` si lo ofrece; si no, se dice «no soportado».
// Al integrarse: el supervisor lo crea la pantalla /recursos (paginas/sistema.ts); el gestor es `s.gestorRecursos` (otro módulo).
// Falta verificar: salida real de nvidia-smi y sensores en el PC con Windows y la RTX 5070 Ti (aquí solo datos simulados),
//   los nombres de los sensores hwmon de un Ryzen 7 7800X3D (k10temp) y los umbrales (ESTIMADOS).

import os from "node:os";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cpuLoadPct, readDisk, readGpuProcesses, type GpuProcess, type OsLike, type Runner, type StatFs } from "./hardware.ts";

export type Medida<T = number> = { valor: T | null; fuente: string | null; nota?: string };
const medida = <T>(valor: T | null, fuente: string | null, nota?: string): Medida<T> => ({ valor, fuente: valor === null ? null : fuente, ...(nota ? { nota } : {}) });

// ---------------------------------------------------------------- nvidia-smi
export const NVIDIA_SENSORES_ARGS = ["--query-gpu=temperature.gpu,utilization.gpu,memory.used,memory.total,power.draw", "--format=csv,noheader,nounits"];
export type SensoresGpu = { tempC: number | null; utilPct: number | null; vramUsadaMB: number | null; vramTotalMB: number | null; potenciaW: number | null };

const numero = (campo: string | undefined): number | null => {
  const v = campo?.trim();
  if (!v || /n\/a|not supported|\[|unknown|error/i.test(v)) return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

/** Una línea por GPU. Los campos «[N/A]» o «Not Supported» son null (no se inventan). Devuelve la GPU con más VRAM (la del motor). */
export function parsearSensoresNvidia(csv: string | null | undefined): SensoresGpu | null {
  const filas: SensoresGpu[] = [];
  for (const linea of (csv ?? "").split(/\r?\n/)) {
    const f = linea.split(",");
    if (f.length < 5) continue;
    const fila: SensoresGpu = { tempC: numero(f[0]), utilPct: numero(f[1]), vramUsadaMB: numero(f[2]), vramTotalMB: numero(f[3]), potenciaW: numero(f[4]) };
    if (Object.values(fila).every((v) => v === null)) continue;
    if (fila.tempC !== null && fila.tempC > 150) fila.tempC = null; // lectura absurda: se descarta
    filas.push(fila);
  }
  return filas.sort((a, b) => (b.vramTotalMB ?? 0) - (a.vramTotalMB ?? 0))[0] ?? null;
}

// ---------------------------------------------------------------- Temperatura de CPU
export type FsSensor = { listar(dir: string): Promise<string[]>; leer(ruta: string): Promise<string | null> };
export const fsSensorReal: FsSensor = {
  listar: (d) => readdir(d).catch(() => []),
  leer: (r) => readFile(r, "utf8").then((t) => t.trim(), () => null),
};
const milicelsius = (t: string | null): number | null => {
  const n = t === null ? NaN : Number(t);
  const c = n / 1000;
  return Number.isFinite(c) && c > 0 && c < 130 ? Math.round(c * 10) / 10 : null;
};
const CHIPS_CPU = ["k10temp", "zenpower", "coretemp", "cpu_thermal", "cpu-thermal", "soc_dts0"];

/** Linux: hwmon (k10temp en Ryzen: Tctl/Tdie; coretemp en Intel: Package) y, si no, thermal_zone x86_pkg_temp. null = sin sensor. */
export async function leerTempCpuLinux(fs: FsSensor = fsSensorReal, raiz = "/sys/class"): Promise<Medida | null> {
  for (const hw of (await fs.listar(join(raiz, "hwmon"))).filter((n) => /^hwmon\d+$/.test(n)).sort()) {
    const dir = join(raiz, "hwmon", hw);
    const chip = ((await fs.leer(join(dir, "name"))) ?? "").toLowerCase();
    if (!CHIPS_CPU.includes(chip)) continue;
    const entradas = (await fs.listar(dir)).filter((n) => /^temp\d+_input$/.test(n)).sort();
    let mejor: { valor: number; etiqueta: string; prio: number } | null = null;
    for (const e of entradas) {
      const valor = milicelsius(await fs.leer(join(dir, e)));
      if (valor === null) continue;
      const etiqueta = ((await fs.leer(join(dir, e.replace("_input", "_label")))) ?? e).trim();
      const prio = /tdie|package|cpu/i.test(etiqueta) ? 0 : /tctl/i.test(etiqueta) ? 1 : 2;
      if (!mejor || prio < mejor.prio) mejor = { valor, etiqueta, prio };
    }
    if (mejor) return { valor: mejor.valor, fuente: `hwmon:${chip} (${mejor.etiqueta})` };
  }
  for (const z of (await fs.listar(join(raiz, "thermal"))).filter((n) => /^thermal_zone\d+$/.test(n)).sort()) {
    const tipo = ((await fs.leer(join(raiz, "thermal", z, "type"))) ?? "").toLowerCase();
    if (!/x86_pkg_temp|cpu|k10temp/.test(tipo)) continue;
    const valor = milicelsius(await fs.leer(join(raiz, "thermal", z, "temp")));
    if (valor !== null) return { valor, fuente: `thermal_zone:${tipo}` };
  }
  return null;
}

export const NOTA_SIN_SENSOR_WINDOWS = "Windows no expone la temperatura de la CPU a las aplicaciones normales: hace falta una fuente externa (LibreHardwareMonitor/OpenHardwareMonitor por WMI o su servidor local). Sin sensor: no se inventa.";

export async function leerTempCpu(o: { plataforma: NodeJS.Platform; fs?: FsSensor; raizSys?: string; externo?: () => Promise<number | null> }): Promise<Medida> {
  if (o.externo) {
    try { const v = await o.externo(); if (v !== null && Number.isFinite(v) && v > 0 && v < 130) return medida(v, "fuente externa (LibreHardwareMonitor/WMI)"); } catch { /* cae a «sin sensor» */ }
  }
  if (o.plataforma === "win32") return medida<number>(null, null, NOTA_SIN_SENSOR_WINDOWS);
  if (o.plataforma !== "linux") return medida<number>(null, null, "Sin sensor de temperatura de CPU disponible en esta plataforma.");
  const r = await leerTempCpuLinux(o.fs, o.raizSys);
  return r ?? medida<number>(null, null, "No se encontró un sensor de CPU en /sys/class/hwmon ni en thermal_zone (p. ej. máquina virtual).");
}

// ---------------------------------------------------------------- Umbrales
export type Umbrales = {
  gpuAvisoC: number; gpuBloqueoC: number; gpuReanudarC: number;
  cpuAvisoC: number; cpuCriticaC: number;
  ramAvisoPct: number; vramAvisoPct: number;
  discoAvisoMB: number; discoCriticoMB: number;
  /** Siempre true: ninguna cifra está calibrada con mediciones en el PC. */
  porValidar: true;
};
export type ContextoUmbrales = { gpuNombre?: string | null; ramTotalMB?: number | null; vramTotalMB?: number | null };
export const CLAVES_UMBRALES = ["gpuAvisoC", "gpuBloqueoC", "gpuReanudarC", "cpuAvisoC", "cpuCriticaC", "ramAvisoPct", "vramAvisoPct", "discoAvisoMB", "discoCriticoMB"] as const;

/** Umbrales calculados del hardware DETECTADO (ESTIMADOS, por validar en el PC): portátiles más bajos; la reserva de RAM crece con la RAM. */
export function umbralesPara(ctx: ContextoUmbrales = {}, cambios: Partial<Record<(typeof CLAVES_UMBRALES)[number], unknown>> = {}): { umbrales: Umbrales; errores: string[] } {
  const portatil = /laptop|mobile|max-q/i.test(ctx.gpuNombre ?? "");
  const ram = ctx.ramTotalMB && ctx.ramTotalMB > 0 ? ctx.ramTotalMB : null;
  const reservaRam = ram ? Math.max(3072, ram * 0.08) : 3072; // se avisa cuando queda menos que esto libre
  const base: Umbrales = {
    gpuAvisoC: portatil ? 80 : 83, gpuBloqueoC: portatil ? 85 : 88, gpuReanudarC: portatil ? 75 : 80,
    cpuAvisoC: 85, cpuCriticaC: 95,
    ramAvisoPct: ram ? Math.round((1 - reservaRam / ram) * 1000) / 10 : 90, vramAvisoPct: 92,
    discoAvisoMB: 20480, discoCriticoMB: 5120, porValidar: true,
  };
  const errores: string[] = [];
  const out: Umbrales = { ...base };
  for (const k of CLAVES_UMBRALES) {
    const v = cambios[k];
    if (v === undefined || v === null || v === "") continue;
    const n = Number(v);
    if (!Number.isFinite(n) || n <= 0) { errores.push(`El umbral «${k}» no es válido; se usa ${base[k]}.`); continue; }
    out[k] = n;
  }
  if (!(out.gpuBloqueoC > out.gpuAvisoC)) { errores.push("El umbral de bloqueo de la GPU debe ser mayor que el de aviso; se usan los de serie."); out.gpuAvisoC = base.gpuAvisoC; out.gpuBloqueoC = base.gpuBloqueoC; }
  if (!(out.gpuReanudarC < out.gpuBloqueoC)) { errores.push("La temperatura de reanudación debe ser menor que la de bloqueo; se usa la de serie."); out.gpuReanudarC = base.gpuReanudarC; }
  if (out.gpuBloqueoC > 95 || out.cpuCriticaC > 105) { errores.push("Umbrales de temperatura demasiado altos para ser protectores; se usan los de serie."); out.gpuBloqueoC = base.gpuBloqueoC; out.cpuCriticaC = base.cpuCriticaC; }
  if (out.ramAvisoPct > 100 || out.vramAvisoPct > 100) { errores.push("Un porcentaje supera 100; se usa el de serie."); out.ramAvisoPct = base.ramAvisoPct; out.vramAvisoPct = base.vramAvisoPct; }
  if (!(out.discoCriticoMB < out.discoAvisoMB)) { errores.push("El mínimo crítico de disco debe ser menor que el de aviso; se usan los de serie."); out.discoAvisoMB = base.discoAvisoMB; out.discoCriticoMB = base.discoCriticoMB; }
  return { umbrales: out, errores };
}

// ---------------------------------------------------------------- Gestor de recursos (contrato tolerante)
/** Contrato esperado del gestor (docs/lab/recursos/CONTRATO_GESTOR.md): se lee de forma tolerante; lo que falte se muestra «no disponible». */
export type MotorGestor = { id: string; nombre?: string; clase?: string; estado?: string; ramMB?: number | null; vramMB?: number | null; ultimoUso?: number | string | null; liberaEn?: number | string | null; inactividadMs?: number | null; trabajosActivos?: number };
export type EstadoGestor = {
  motores: MotorGestor[]; cola?: { trabajoId: string; tipo?: string; motor?: string; esperaDesde?: number | string; motivo?: string }[];
  reservas?: unknown; pesadosActivos?: number; maxPesados?: number; externos?: unknown; historial?: unknown[];
  config?: { inactividadMs?: number; porMotor?: Record<string, number>; [k: string]: unknown };
};
export type GestorTolerante = {
  estado(): EstadoGestor | Promise<EstadoGestor>;
  liberar?(id: string): unknown; liberarInactivos?(): unknown;
  configurarInactividad?(id: string | null, ms: number | null): unknown;
  bloquearPesados?(motivo: string | null): unknown;
};

/** El gestor: `s.gestorRecursos` o, si no, el registrado en globalThis. null si no existe o no cumple el contrato mínimo. */
export function obtenerGestor(servicios: unknown, global: Record<symbol, unknown> = globalThis as never): GestorTolerante | null {
  const c = [(servicios as { gestorRecursos?: unknown } | null)?.gestorRecursos, global[Symbol.for("nexusjutsu.arbitro")]];
  for (const g of c) if (g && typeof (g as GestorTolerante).estado === "function") return g as GestorTolerante;
  return null;
}
export async function estadoGestor(g: GestorTolerante | null): Promise<{ estado: EstadoGestor | null; error: string | null }> {
  if (!g) return { estado: null, error: "El gestor de recursos no está disponible en esta versión." };
  try {
    const e = await g.estado();
    if (!e || !Array.isArray((e as EstadoGestor).motores)) return { estado: null, error: "El gestor de recursos no informa de sus motores (contrato distinto del esperado)." };
    return { estado: e, error: null };
  } catch (error) { return { estado: null, error: `No se pudo leer el gestor de recursos: ${error instanceof Error ? error.message : String(error)}` }; }
}

const ESTADOS_ACTIVOS = /^(cargado|cargando|en-uso|ocupado|activo|ejecutando)$/i;
const ESTADOS_BLOQUEADOS = /bloquead|error|fall/i;
const RE_MEMORIA = /\boom\b|out of memory|memoria insuficiente|sin memoria|falta de memoria|cuda error.*memory|vram.*(agot|insuf)/i;
const aMs = (t: unknown): number | null => (typeof t === "number" && Number.isFinite(t) ? t : typeof t === "string" && !Number.isNaN(Date.parse(t)) ? Date.parse(t) : null);

export type ErrorMemoria = { en: number | null; texto: string };
export function erroresMemoriaDe(historial: unknown[] | undefined, max = 5): ErrorMemoria[] {
  const out: ErrorMemoria[] = [];
  for (const h of historial ?? []) {
    let texto: string;
    try { texto = typeof h === "string" ? h : JSON.stringify(h); } catch { continue; }
    if (!RE_MEMORIA.test(texto)) continue;
    const o = h as { en?: unknown; t?: unknown; mensaje?: unknown; motivo?: unknown; texto?: unknown };
    out.push({ en: aMs(o?.en ?? o?.t), texto: String(o?.mensaje ?? o?.motivo ?? o?.texto ?? texto).slice(0, 240) });
  }
  return out.slice(-max);
}

// ---------------------------------------------------------------- Lectura completa
export type UbicacionSensor = { id: string; etiqueta: string; ruta: string; conectada: boolean | null };
export type DiscoLectura = { id: string; etiqueta: string; ruta: string; conectada: boolean | null; libreMB: Medida; totalMB: Medida; nota: string | null };
export type Aviso = { id: string; nivel: "aviso" | "critico"; mensaje: string };
export type AccionBloqueo = "bloqueado" | "reanudado" | "sin-cambio" | "no-soportado" | "error";
export type LecturaSensores = {
  tomadoEn: number;
  gpu: { nombre: string | null; tempC: Medida; utilPct: Medida; vramUsadaMB: Medida; vramTotalMB: Medida; potenciaW: Medida; nota: string | null };
  cpu: { modelo: string | null; nucleos: number; tempC: Medida; cargaPct: Medida };
  ram: { usadaMB: Medida; totalMB: Medida };
  discos: DiscoLectura[];
  procesosGpu: GpuProcess[];
  motoresActivos: { id: string; nombre: string; estado: string; trabajosActivos: number }[];
  motoresBloqueados: { id: string; nombre: string; estado: string }[];
  erroresMemoria: ErrorMemoria[];
  avisos: Aviso[];
  bloqueoPesados: { activo: boolean; motivo: string | null; accion: AccionBloqueo };
  umbrales: Umbrales; erroresUmbrales: string[];
  gestor: { disponible: boolean; error: string | null };
};

export type DepsSupervisor = {
  runner: Runner; statfs: StatFs; plataforma?: NodeJS.Platform; os?: OsLike & { cpus(): { model: string; times?: { user: number; nice: number; sys: number; idle: number; irq: number } }[] };
  fsSensor?: FsSensor; raizSys?: string; tempCpuExterna?: () => Promise<number | null>;
  gestor: () => GestorTolerante | null;
  ubicaciones: () => Promise<UbicacionSensor[]>;
  gpuNombre?: (() => Promise<string | null> | string | null) | string | null;
  erroresExtra?: () => Promise<ErrorMemoria[]> | ErrorMemoria[];
  umbrales?: () => Partial<Record<(typeof CLAVES_UMBRALES)[number], unknown>>;
  ahora?: () => number; dormir?: (ms: number) => Promise<void>;
};

/** Supervisor: guarda lo mínimo (lectura previa de CPU e histéresis del bloqueo por temperatura). Solo lee; jamás cambia nada del equipo. */
export function crearSupervisor(d: DepsSupervisor) {
  const plataforma = d.plataforma ?? process.platform;
  const sistema = d.os ?? os;
  const ahora = d.ahora ?? Date.now;
  const dormir = d.dormir ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let cpusPrevias: ReturnType<typeof sistema.cpus> | null = null;
  let bloqueado = false;
  let motivoBloqueo: string | null = null;

  async function cargaCpu(): Promise<Medida> {
    const a = cpusPrevias ?? sistema.cpus();
    if (!cpusPrevias) await dormir(250);
    const b = sistema.cpus();
    cpusPrevias = b;
    const v = cpuLoadPct(a, b);
    return medida(v, "node:os cpus() entre dos lecturas", v === null ? "Sin datos comparables todavía." : undefined);
  }

  async function leer(): Promise<LecturaSensores> {
    const t = ahora();
    const [smi, procs, cpuT, carga, ubic, nombreGpu] = await Promise.all([
      d.runner("nvidia-smi", [...NVIDIA_SENSORES_ARGS]).then((csv) => ({ v: parsearSensoresNvidia(csv), e: null as string | null }), (e) => ({ v: null as SensoresGpu | null, e: String((e as Error)?.message ?? e) })),
      readGpuProcesses(d.runner),
      leerTempCpu({ plataforma, fs: d.fsSensor, raizSys: d.raizSys, externo: d.tempCpuExterna }),
      cargaCpu(),
      d.ubicaciones().catch(() => [] as UbicacionSensor[]),
      Promise.resolve(typeof d.gpuNombre === "function" ? d.gpuNombre() : d.gpuNombre ?? null).catch(() => null),
    ]);
    const g = smi.v;
    const fuenteGpu = "nvidia-smi";
    const notaGpu = g ? null : smi.e ? `Sin sensor de GPU: nvidia-smi no se pudo ejecutar (${smi.e.slice(0, 120)}).` : "nvidia-smi no devolvió ninguna GPU legible.";
    const cpus = sistema.cpus();
    const total = Math.round(sistema.totalmem() / 1048576), libre = Math.round(sistema.freemem() / 1048576);
    const discos: DiscoLectura[] = [];
    for (const u of ubic) {
      if (u.conectada === false) { discos.push({ id: u.id, etiqueta: u.etiqueta, ruta: u.ruta, conectada: false, libreMB: medida<number>(null, null), totalMB: medida<number>(null, null), nota: "Ubicación desconectada: no se consulta." }); continue; }
      const r = await readDisk(d.statfs, u.ruta);
      discos.push({ id: u.id, etiqueta: u.etiqueta, ruta: u.ruta, conectada: u.conectada, libreMB: medida(r.disk?.freeMB ?? null, "statfs"), totalMB: medida(r.disk?.totalMB ?? null, "statfs"), nota: r.error });
    }
    const { estado: eg, error: errGestor } = await estadoGestor(d.gestor());
    const motores = eg?.motores ?? [];
    const nombreDe = (m: MotorGestor) => m.nombre ?? m.id;
    const motoresActivos = motores.filter((m) => (m.trabajosActivos ?? 0) > 0 || ESTADOS_ACTIVOS.test(m.estado ?? "")).map((m) => ({ id: m.id, nombre: nombreDe(m), estado: m.estado ?? "desconocido", trabajosActivos: m.trabajosActivos ?? 0 }));
    const motoresBloqueados = motores.filter((m) => ESTADOS_BLOQUEADOS.test(m.estado ?? "")).map((m) => ({ id: m.id, nombre: nombreDe(m), estado: m.estado ?? "bloqueado" }));
    const extra = await Promise.resolve(d.erroresExtra?.() ?? []).catch(() => [] as ErrorMemoria[]);
    const erroresMemoria = [...erroresMemoriaDe(eg?.historial), ...extra].sort((a, b) => (a.en ?? 0) - (b.en ?? 0)).slice(-5);

    const nombre = nombreGpu ?? null;
    const { umbrales, errores: erroresUmbrales } = umbralesPara({ gpuNombre: nombre, ramTotalMB: total, vramTotalMB: g?.vramTotalMB ?? null }, d.umbrales?.() ?? {});
    const lectura: LecturaSensores = {
      tomadoEn: t,
      gpu: { nombre, tempC: medida(g?.tempC ?? null, fuenteGpu), utilPct: medida(g?.utilPct ?? null, fuenteGpu), vramUsadaMB: medida(g?.vramUsadaMB ?? null, fuenteGpu), vramTotalMB: medida(g?.vramTotalMB ?? null, fuenteGpu), potenciaW: medida(g?.potenciaW ?? null, fuenteGpu), nota: notaGpu },
      cpu: { modelo: cpus[0]?.model?.trim() || null, nucleos: cpus.length, tempC: cpuT, cargaPct: carga },
      ram: { usadaMB: medida(total - libre, "node:os totalmem-freemem"), totalMB: medida(total, "node:os totalmem") },
      discos, procesosGpu: procs.value, motoresActivos, motoresBloqueados, erroresMemoria,
      avisos: [], bloqueoPesados: { activo: bloqueado, motivo: motivoBloqueo, accion: "sin-cambio" },
      umbrales, erroresUmbrales, gestor: { disponible: eg !== null, error: errGestor },
    };
    lectura.avisos = avisosDe(lectura);
    lectura.bloqueoPesados = await actualizarBloqueo(lectura);
    return lectura;
  }

  async function actualizarBloqueo(l: LecturaSensores): Promise<LecturaSensores["bloqueoPesados"]> {
    const temp = l.gpu.tempC.valor, u = l.umbrales;
    const antes = bloqueado;
    if (temp !== null) {
      if (temp >= u.gpuBloqueoC) { bloqueado = true; motivoBloqueo = `La GPU está a ${temp} °C (límite de bloqueo ${u.gpuBloqueoC} °C): no se admiten trabajos pesados nuevos hasta que baje de ${u.gpuReanudarC} °C.`; }
      else if (bloqueado && temp <= u.gpuReanudarC) { bloqueado = false; motivoBloqueo = null; }
    } // sin sensor no se cambia el estado: no se levanta un bloqueo por no medir
    if (bloqueado === antes) return { activo: bloqueado, motivo: motivoBloqueo, accion: "sin-cambio" };
    const g = d.gestor();
    if (!g || typeof g.bloquearPesados !== "function") return { activo: bloqueado, motivo: motivoBloqueo, accion: "no-soportado" };
    try { await g.bloquearPesados(bloqueado ? motivoBloqueo : null); return { activo: bloqueado, motivo: motivoBloqueo, accion: bloqueado ? "bloqueado" : "reanudado" }; }
    catch { return { activo: bloqueado, motivo: motivoBloqueo, accion: "error" }; }
  }

  return { leer, estadoBloqueo: () => ({ activo: bloqueado, motivo: motivoBloqueo }) };
}
export type Supervisor = ReturnType<typeof crearSupervisor>;

/** Avisos derivados de una lectura (función pura: se prueba con lecturas fabricadas). */
export function avisosDe(l: LecturaSensores): Aviso[] {
  const a: Aviso[] = [], u = l.umbrales;
  const g = l.gpu.tempC.valor;
  if (g !== null) {
    if (g >= u.gpuBloqueoC) a.push({ id: "gpu-temp-bloqueo", nivel: "critico", mensaje: `GPU a ${g} °C (≥ ${u.gpuBloqueoC} °C): se piden no admitir trabajos pesados nuevos hasta bajar de ${u.gpuReanudarC} °C. No se cambia ningún límite de la GPU.` });
    else if (g >= u.gpuAvisoC) a.push({ id: "gpu-temp-aviso", nivel: "aviso", mensaje: `GPU a ${g} °C (≥ ${u.gpuAvisoC} °C): temperatura alta.` });
  }
  const c = l.cpu.tempC.valor;
  if (c !== null) { if (c >= u.cpuCriticaC) a.push({ id: "cpu-temp-critica", nivel: "critico", mensaje: `CPU a ${c} °C (≥ ${u.cpuCriticaC} °C).` }); else if (c >= u.cpuAvisoC) a.push({ id: "cpu-temp-aviso", nivel: "aviso", mensaje: `CPU a ${c} °C (≥ ${u.cpuAvisoC} °C).` }); }
  const ru = l.ram.usadaMB.valor, rt = l.ram.totalMB.valor;
  if (ru !== null && rt) { const p = (ru / rt) * 100; if (p >= u.ramAvisoPct) a.push({ id: "ram-alta", nivel: p >= 97 ? "critico" : "aviso", mensaje: `RAM al ${Math.round(p)} % (aviso desde ${u.ramAvisoPct} %).` }); }
  const vu = l.gpu.vramUsadaMB.valor, vt = l.gpu.vramTotalMB.valor;
  if (vu !== null && vt) { const p = (vu / vt) * 100; if (p >= u.vramAvisoPct) a.push({ id: "vram-alta", nivel: p >= 98 ? "critico" : "aviso", mensaje: `VRAM al ${Math.round(p)} % (aviso desde ${u.vramAvisoPct} %).` }); }
  for (const dk of l.discos) {
    const f = dk.libreMB.valor;
    if (f === null) continue;
    if (f < u.discoCriticoMB) a.push({ id: `disco-critico:${dk.id}`, nivel: "critico", mensaje: `Quedan ${Math.round(f)} MB libres en «${dk.etiqueta}» (mínimo crítico ${u.discoCriticoMB} MB).` });
    else if (f < u.discoAvisoMB) a.push({ id: `disco-aviso:${dk.id}`, nivel: "aviso", mensaje: `Quedan ${Math.round(f)} MB libres en «${dk.etiqueta}» (aviso por debajo de ${u.discoAvisoMB} MB).` });
  }
  for (const m of l.motoresBloqueados) a.push({ id: `motor-bloqueado:${m.id}`, nivel: "aviso", mensaje: `El motor «${m.nombre}» está en estado «${m.estado}».` });
  if (l.erroresMemoria.length) a.push({ id: "errores-memoria", nivel: "aviso", mensaje: `${l.erroresMemoria.length} error(es) de memoria reciente(s).` });
  return a;
}
