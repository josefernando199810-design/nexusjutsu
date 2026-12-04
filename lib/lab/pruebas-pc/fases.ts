/*
 * Fases de las pruebas locales del PC (punto 4), con TODA la E/S inyectada (ejecutar comandos, fetch, SO, escritura):
 * así se prueban en Linux con salidas de ejemplo y el CLI real (scripts/pruebas-pc/ejecutar.mjs) solo cablea lo real.
 * Reglas: solo lectura (nvidia-smi, GET a 127.0.0.1); nunca descarga modelos ni arranca motores; lo no ejecutado no es «correcto».
 * Reutiliza: recursos/hardware.ts (parsers y argumentos de nvidia-smi), recursos/reservas.ts, benchmark/plan.ts,
 * motores/lightx2v-cliente.ts (rutas y esHostLoopback), motores/adaptadores/comfyui.ts (NODOS_MOTOR), asistente/ollama.ts.
 * Falta verificar: todo lo que dependa de Windows 11 / RTX 5070 Ti / motores reales (aquí solo hay ejemplos y el contenedor Linux).
 */
import { generarPlan, exportarPlanJson } from "../benchmark/plan.ts";
import { NVIDIA_GPU_ARGS, parseNvidiaGpuCsv } from "../recursos/hardware.ts";
import { RESERVAS_POR_DEFECTO, MIN_MUESTRAS_CALIBRACION } from "../recursos/reservas.ts";
import type { MuestraReposo } from "../recursos/reservas.ts";
import { NODOS_MOTOR } from "../motores/adaptadores/comfyui.ts";
import { RUTAS_LIGHTX2V, esHostLoopback } from "../motores/lightx2v-cliente.ts";
import { MODELO_OLLAMA_POR_DEFECTO } from "../asistente/ollama.ts";
import {
  analizarModulosRam, analizarNodeTest, analizarNvidia, analizarVersionFfmpeg, elegirPerfil, proponerCalibracion, recortarEvidencia, sinResultado,
} from "./nucleo.ts";
import type { ArgsPC, Comprobacion, Estado, Fase, PerfilEquipo } from "./nucleo.ts";

export interface ResultadoCmd { codigo: number | null; stdout: string; stderr: string; noEncontrado: boolean; agotado: boolean }
/** `env` se SUMA al entorno del proceso; `eco` = reenviar la salida a la consola/log de la fase mientras corre (comandos largos). */
export type EjecutarCmd = (cmd: string, args: string[], o?: { cwd?: string; timeoutMs?: number; env?: Record<string, string>; eco?: boolean }) => Promise<ResultadoCmd>;
export type RespuestaHttp = { status: number; text(): Promise<string> };
export type FetchPC = (url: string, init?: { signal?: AbortSignal; method?: string; headers?: Record<string, string>; body?: string }) => Promise<RespuestaHttp>;
export interface OsPC { release: string; arch: string; totalmem(): number; freemem(): number; cpus(): { model: string }[] }

export interface MuestraPC { ramTotalMb: number; ramLibreMb: number; vramTotalMb: number | null; vramUsadaMb: number | null; tempC: number | null }

export interface ContextoPC {
  args: ArgsPC;
  ejecutar: EjecutarCmd;
  fetch: FetchPC;
  os: OsPC;
  plataforma: string;
  versionNode: string;
  repo: string;
  salida: string;
  home: string;
  /** Escribe un archivo dentro de la carpeta de salida y devuelve su nombre. */
  escribir: (nombre: string, contenido: string) => Promise<string>;
  espacioLibreMb: (ruta: string) => Promise<number | null>;
  esperar: (ms: number) => Promise<void>;
  /** Estado compartido entre fases. */
  perfil: PerfilEquipo | null;
  muestraInicial: MuestraPC | null;
}

const ev = (c: ContextoPC, t: string, o?: { maxLineas?: number }) => recortarEvidencia(t, { home: c.home, ...o });
const comp = (fase: Fase, id: string, titulo: string, estado: Estado, motivo: string, evidencia = "", extra: Partial<Comprobacion> = {}): Comprobacion => ({ id, fase, titulo, estado, motivo, evidencia, ...extra });

// ---------- Muestras (solo lectura) ----------
export async function tomarMuestra(c: ContextoPC): Promise<MuestraPC> {
  const r = await c.ejecutar("nvidia-smi", [...NVIDIA_GPU_ARGS], { timeoutMs: 10_000 });
  const g = r.codigo === 0 && !r.noEncontrado ? parseNvidiaGpuCsv(r.stdout).sort((a, b) => b.vramTotalMB - a.vramTotalMB)[0] ?? null : null;
  return { ramTotalMb: Math.round(c.os.totalmem() / 1048576), ramLibreMb: Math.round(c.os.freemem() / 1048576), vramTotalMb: g?.vramTotalMB ?? null, vramUsadaMb: g?.vramUsedMB ?? null, tempC: g?.tempC ?? null };
}

// ---------- 1. entorno ----------
export async function faseEntorno(c: ContextoPC): Promise<Comprobacion[]> {
  const F: Fase = "entorno", out: Comprobacion[] = [];
  // SO
  const build = Number(/^\d+\.\d+\.(\d+)/.exec(c.os.release)?.[1] ?? NaN);
  const id = `${c.plataforma} ${c.os.release} ${c.os.arch}`;
  if (c.plataforma !== "win32") out.push(comp(F, "entorno.so", "Sistema operativo", "pendiente", "No es Windows 11 (sistema objetivo): las comprobaciones propias de Windows no se ejecutan aquí.", id));
  else if (Number.isFinite(build) && build < 22000) out.push(comp(F, "entorno.so", "Sistema operativo", "pendiente", "Parece Windows 10 (compilación < 22000); el objetivo es Windows 11.", id));
  else out.push(comp(F, "entorno.so", "Sistema operativo", "correcto", "Windows detectado (compilación ≥ 22000 = Windows 11).", id, { medidas: { compilacion: Number.isFinite(build) ? build : null } }));
  // Node
  const [maj, min] = c.versionNode.replace(/^v/, "").split(".").map(Number);
  const nodeOk = maj > 22 || (maj === 22 && min >= 6);
  out.push(comp(F, "entorno.node", "Node.js (>= 22.6 para --experimental-strip-types)", nodeOk ? "correcto" : "fallo", nodeOk ? "Versión suficiente." : "Versión insuficiente para ejecutar TypeScript directamente.", c.versionNode, { medidas: { version: c.versionNode } }));
  // ffmpeg / ffprobe
  for (const b of ["ffmpeg", "ffprobe"]) {
    const r = await c.ejecutar(b, ["-version"], { timeoutMs: 15_000 });
    const v = r.codigo === 0 ? analizarVersionFfmpeg(r.stdout) : null;
    if (r.noEncontrado) out.push(comp(F, `entorno.${b}`, b, "fallo", `${b} no está en el PATH (el laboratorio lo necesita).`));
    else if (v) out.push(comp(F, `entorno.${b}`, b, "correcto", `${b} ${v} disponible.`, ev(c, r.stdout.split("\n")[0] ?? ""), { medidas: { version: v } }));
    else out.push(comp(F, `entorno.${b}`, b, "fallo", `${b} respondió pero no se pudo leer su versión.`, ev(c, r.stdout + r.stderr, { maxLineas: 5 })));
  }
  // nvidia-smi
  let vramTotalMb: number | null = null;
  const smi = await c.ejecutar("nvidia-smi", [...NVIDIA_GPU_ARGS], { timeoutMs: 15_000 });
  if (smi.noEncontrado) out.push(comp(F, "entorno.nvidia-smi", "GPU NVIDIA (nvidia-smi)", "bloqueado", "nvidia-smi no existe en este equipo: sin GPU NVIDIA/controlador no se pueden medir VRAM, driver ni CUDA.", ""));
  else if (smi.codigo !== 0) out.push(comp(F, "entorno.nvidia-smi", "GPU NVIDIA (nvidia-smi)", "fallo", "nvidia-smi existe pero falló (controlador no cargado u otro error).", ev(c, smi.stdout + smi.stderr, { maxLineas: 8 })));
  else {
    const plano = await c.ejecutar("nvidia-smi", [], { timeoutMs: 15_000 });
    const n = analizarNvidia(smi.stdout, plano.codigo === 0 ? plano.stdout : null);
    const g = [...n.gpus].sort((a, b) => b.vramTotalMB - a.vramTotalMB)[0];
    if (!g) out.push(comp(F, "entorno.nvidia-smi", "GPU NVIDIA (nvidia-smi)", "fallo", "nvidia-smi no devolvió ninguna GPU legible.", ev(c, smi.stdout, { maxLineas: 5 })));
    else {
      vramTotalMb = g.vramTotalMB;
      const objetivo = /5070\s*Ti/i.test(g.name) ? "RTX 5070 Ti detectada." : "No es una RTX 5070 Ti (equipo de referencia); los perfiles son orientativos.";
      out.push(comp(F, "entorno.nvidia-smi", "GPU NVIDIA (nvidia-smi)", "correcto", `${g.name}, ${g.vramTotalMB} MB de VRAM, driver ${g.driverVersion ?? "?"}, CUDA ${n.cudaVersion ?? "no informado"}. ${objetivo}`, `${g.name} | VRAM ${g.vramTotalMB} MB | driver ${g.driverVersion ?? "?"} | CUDA ${n.cudaVersion ?? "?"} | cc ${g.computeCap ?? "?"}`, { medidas: { gpu: g.name, vramMb: g.vramTotalMB, driver: g.driverVersion, cuda: n.cudaVersion, computeCap: g.computeCap } }));
    }
  }
  // RAM y perfil
  const ramMb = Math.round(c.os.totalmem() / 1048576);
  const perfil = elegirPerfil({ ramUtilizableMb: ramMb, vramTotalMb, ramLibreMb: Math.round(c.os.freemem() / 1048576) });
  c.perfil = perfil;
  const ramOk = perfil.clase === "32" || perfil.clase === "64";
  out.push(comp(F, "entorno.ram", "RAM total y perfil 32/64 GB", ramOk ? "correcto" : "pendiente",
    ramOk ? `Clase ${perfil.clase} GB (${ramMb} MB utilizables). Perfil orientativo ESTIMADO: ${perfil.perfilOrientativo ?? "sin GPU: no aplicable"}.` : perfil.nota,
    `RAM utilizable ${ramMb} MB · nominal ${perfil.ramNominalGb ?? "?"} GB · reserva para Windows ESTIMADA ${RESERVAS_POR_DEFECTO.ramWindowsMB} MB`, { estimado: true, medidas: { ramUtilizableMb: ramMb, ramNominalGb: perfil.ramNominalGb, clase: perfil.clase, perfil: perfil.perfilOrientativo } }));
  // Módulos de RAM (solo Windows)
  if (c.plataforma !== "win32") out.push(comp(F, "entorno.ram-modulos", "Módulos de RAM instalados (PowerShell)", "omitido", "Solo se consulta en Windows (Get-CimInstance Win32_PhysicalMemory)."));
  else {
    const r = await c.ejecutar("powershell", ["-NoProfile", "-NonInteractive", "-Command", "Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed | ConvertTo-Json -Compress"], { timeoutMs: 30_000 });
    const m = r.codigo === 0 ? analizarModulosRam(r.stdout) : null;
    if (!m) out.push(comp(F, "entorno.ram-modulos", "Módulos de RAM instalados (PowerShell)", "pendiente", "No se pudo leer la lista de módulos con PowerShell.", ev(c, r.stdout + r.stderr, { maxLineas: 5 })));
    else {
      const total = m.reduce((s, x) => s + x.capacidadGb, 0);
      out.push(comp(F, "entorno.ram-modulos", "Módulos de RAM instalados (PowerShell)", "correcto", `${m.length} módulo(s), ${total} GB físicos en total.`, m.map((x) => `${x.capacidadGb} GB @ ${x.velocidadMhz ?? "?"} MHz`).join("\n"), { medidas: { modulos: m.length, ramFisicaGb: total } }));
    }
  }
  // Disco de la carpeta de salida
  const libre = await c.espacioLibreMb(c.salida);
  if (libre === null) out.push(comp(F, "entorno.disco", "Espacio libre en la carpeta de informes", "pendiente", "No se pudo leer el espacio libre.", ""));
  else {
    const ok = libre >= RESERVAS_POR_DEFECTO.discoTemporalMinMB;
    out.push(comp(F, "entorno.disco", "Espacio libre en la carpeta de informes", ok ? "correcto" : "fallo", ok ? `Libre ${libre} MB (mínimo ESTIMADO ${RESERVAS_POR_DEFECTO.discoTemporalMinMB} MB).` : `Solo ${libre} MB libres; el mínimo ESTIMADO es ${RESERVAS_POR_DEFECTO.discoTemporalMinMB} MB.`, "", { estimado: true, medidas: { libreMb: libre } }));
  }
  return out;
}

// ---------- 2-4. Comandos (unitarias, lab, build) ----------
export async function faseComando(c: ContextoPC, o: { fase: Fase; id: string; titulo: string; cmd: string; args: string[]; timeoutMs: number }): Promise<Comprobacion[]> {
  const r = await c.ejecutar(o.cmd, o.args, { cwd: c.repo, timeoutMs: o.timeoutMs });
  const texto = `${r.stdout}\n${r.stderr}`;
  const t = analizarNodeTest(texto);
  const medidas: Comprobacion["medidas"] = t ? { pruebas: t.pruebas, ok: t.ok, fallos: t.fallos, omitidas: t.omitidas } : {};
  const resumen = t ? ` (${t.ok}/${t.pruebas} pruebas ok, ${t.fallos} fallos)` : "";
  if (r.noEncontrado) return [comp(o.fase, o.id, o.titulo, "bloqueado", `No se encontró «${o.cmd}» en el PATH.`)];
  if (r.agotado) return [comp(o.fase, o.id, o.titulo, "fallo", `Tiempo máximo agotado (${Math.round(o.timeoutMs / 1000)} s).`, ev(c, texto), { medidas })];
  if (r.codigo === 0 && t && t.fallos > 0) return [comp(o.fase, o.id, o.titulo, "fallo", `Hay pruebas fallidas${resumen}.`, ev(c, texto), { medidas })];
  if (r.codigo === 0) return [comp(o.fase, o.id, o.titulo, "correcto", `Terminó con código 0${resumen}.`, ev(c, texto, { maxLineas: 12 }), { medidas })];
  return [comp(o.fase, o.id, o.titulo, "fallo", `Terminó con código ${r.codigo ?? "desconocido"}${resumen}.`, ev(c, texto), { medidas })];
}
export const faseUnitarias = (c: ContextoPC) => faseComando(c, { fase: "unitarias", id: "unitarias.npm-test", titulo: "npm test (388 originales + tsc)", cmd: "npm", args: ["test"], timeoutMs: 30 * 60_000 });
export const faseLab = (c: ContextoPC) => faseComando(c, { fase: "lab", id: "lab.node-test", titulo: "Pruebas del laboratorio (test/lab)", cmd: "node", args: ["--test", "--experimental-strip-types", "test/lab/*.test.ts"], timeoutMs: 30 * 60_000 });
export const faseBuild = (c: ContextoPC) => faseComando(c, { fase: "build", id: "build.npm-run-build", titulo: "npm run build", cmd: "npm", args: ["run", "build"], timeoutMs: 30 * 60_000 });

// ---------- 5. gpu ----------
export async function faseGpu(c: ContextoPC): Promise<Comprobacion[]> {
  const F: Fase = "gpu", out: Comprobacion[] = [];
  const antes = c.muestraInicial;
  const despues = await tomarMuestra(c);
  if (!antes) out.push(sinResultado("gpu.ram", F, "RAM antes/después", "No hay medición inicial (la fase gpu debe medir «antes» al empezar la ejecución)."));
  else {
    const dRam = antes.ramLibreMb - despues.ramLibreMb;
    out.push(comp(F, "gpu.ram", "RAM antes/después de las fases", "correcto", `RAM libre ${antes.ramLibreMb} MB → ${despues.ramLibreMb} MB (${dRam >= 0 ? "-" : "+"}${Math.abs(dRam)} MB).`, "", { medidas: { ramLibreAntesMb: antes.ramLibreMb, ramLibreDespuesMb: despues.ramLibreMb, ramTotalMb: despues.ramTotalMb } }));
  }
  if (despues.vramTotalMb === null || despues.vramUsadaMb === null) out.push(comp(F, "gpu.vram", "VRAM antes/después de las fases", "bloqueado", "Sin GPU NVIDIA legible con nvidia-smi: no se midió VRAM."));
  else if (!antes || antes.vramUsadaMb === null) out.push(sinResultado("gpu.vram", F, "VRAM antes/después de las fases", "No hubo medición inicial de VRAM."));
  else out.push(comp(F, "gpu.vram", "VRAM antes/después de las fases", "correcto", `VRAM usada ${antes.vramUsadaMb} MB → ${despues.vramUsadaMb} MB de ${despues.vramTotalMb} MB; temperatura ${despues.tempC ?? "?"} °C.`, "", { medidas: { vramUsadaAntesMb: antes.vramUsadaMb, vramUsadaDespuesMb: despues.vramUsadaMb, vramTotalMb: despues.vramTotalMb, tempC: despues.tempC } }));
  // Calibración (propuesta, nunca aplicada)
  if (!c.args.calibrarReposo) out.push(comp(F, "gpu.calibracion", "Propuesta de reservas en reposo", "omitido", "No solicitada (--calibrar-reposo; requiere el equipo en reposo)."));
  else {
    const m: MuestraReposo[] = [];
    for (let i = 0; i < MIN_MUESTRAS_CALIBRACION; i++) {
      const s = await tomarMuestra(c);
      m.push({ ramUsadaMB: s.ramTotalMb - s.ramLibreMb, vramUsadaMB: s.vramUsadaMb });
      if (i < MIN_MUESTRAS_CALIBRACION - 1) await c.esperar(1000);
    }
    const r = proponerCalibracion(m, { ramTotalMB: despues.ramTotalMb, vramTotalMB: despues.vramTotalMb });
    out.push(comp(F, "gpu.calibracion", "Propuesta de reservas en reposo", "correcto", `Propuesta con ${r.muestrasUsadas} muestras (NO aplicada; solo válida si el equipo estaba realmente en reposo).`, r.cambios.join("\n") + `\nReservas propuestas: ${JSON.stringify(r.reservas)}`, { estimado: true, medidas: { ramWindowsMb: r.reservas.ramWindowsMB, vramEscritorioMb: r.reservas.vramEscritorioMB } }));
  }
  return out;
}

// ---------- 6. motores ----------
export async function sondear(c: ContextoPC, base: string, ruta: string): Promise<{ estado: "ok" | "caido" | "no-permitida"; status?: number; cuerpo?: string; error?: string }> {
  let u: URL;
  try { u = new URL(base); } catch { return { estado: "no-permitida", error: "URL no válida." }; }
  if (u.protocol !== "http:" || !esHostLoopback(u.hostname)) return { estado: "no-permitida", error: "Solo se sondean motores en 127.0.0.1 (loopback) por http." };
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 4000);
  try {
    const r = await c.fetch(new URL(ruta, u).toString(), { signal: ctl.signal });
    return { estado: "ok", status: r.status, cuerpo: (await r.text()).slice(0, 200_000) };
  } catch (e) { return { estado: "caido", error: e instanceof Error ? e.message : String(e) }; }
  finally { clearTimeout(t); }
}
const json = (s: string | undefined): unknown => { try { return s ? JSON.parse(s) : null; } catch { return null; } };

export const NODOS_COMFY_PRUEBA: readonly string[] = ["VAEDecodeTiled", ...NODOS_MOTOR.rife, ...NODOS_MOTOR.film, ...NODOS_MOTOR.seedvr2];

export async function motorComfy(c: ContextoPC): Promise<Comprobacion[]> {
  const F: Fase = "motores", out: Comprobacion[] = [];
  // ComfyUI
  const s = await sondear(c, c.args.comfyUrl, "/system_stats");
  const comfyVivo = s.estado === "ok" && s.status === 200 && json(s.cuerpo) !== null;
  if (s.estado === "no-permitida") out.push(comp(F, "motores.comfyui", "ComfyUI (/system_stats)", "bloqueado", s.error ?? ""));
  else if (!comfyVivo) out.push(comp(F, "motores.comfyui", "ComfyUI (/system_stats)", "pendiente", s.estado === "caido" ? "pendiente: motor no arrancado (no responde en 127.0.0.1)." : `Respondió HTTP ${s.status} sin un JSON válido de system_stats.`, ev(c, s.error ?? "")));
  else {
    const j = json(s.cuerpo) as { system?: { comfyui_version?: string; pytorch_version?: string }; devices?: { name?: string; vram_total?: number; vram_free?: number }[] };
    const d = j.devices?.[0];
    out.push(comp(F, "motores.comfyui", "ComfyUI (/system_stats)", "correcto", `ComfyUI ${j.system?.comfyui_version ?? "?"} responde.`, `PyTorch ${j.system?.pytorch_version ?? "?"} | dispositivo ${d?.name ?? "?"} | VRAM ${d?.vram_total ? Math.round(d.vram_total / 1048576) : "?"} MB`, { medidas: { version: j.system?.comfyui_version ?? null } }));
  }
  for (const nodo of NODOS_COMFY_PRUEBA) {
    const id = `motores.comfyui.nodo.${nodo.replace(/\s+/g, "-")}`, titulo = `Nodo ComfyUI «${nodo}» (/object_info)`;
    if (!comfyVivo) { out.push(comp(F, id, titulo, "pendiente", "pendiente: motor no arrancado; no se pudo comprobar el nodo.")); continue; }
    const r = await sondear(c, c.args.comfyUrl, `/object_info/${encodeURIComponent(nodo)}`);
    const j = r.estado === "ok" && r.status === 200 ? json(r.cuerpo) as Record<string, unknown> | null : null;
    if (!j) out.push(comp(F, id, titulo, "pendiente", r.estado === "ok" ? `Respuesta no interpretable (HTTP ${r.status}).` : "El motor dejó de responder durante el sondeo."));
    else if (j[nodo]) out.push(comp(F, id, titulo, "correcto", "Nodo instalado."));
    else out.push(comp(F, id, titulo, "bloqueado", `Falta el nodo «${nodo}» en esta instalación de ComfyUI (nombre sin verificar en el repositorio: revisar si se llama distinto).`));
  }
  return out;
}

export async function motorLightx2v(c: ContextoPC): Promise<Comprobacion[]> {
  const F: Fase = "motores", out: Comprobacion[] = [];
  // LightX2V
  const l = await sondear(c, c.args.lightx2vUrl, RUTAS_LIGHTX2V.salud);
  if (l.estado === "no-permitida") out.push(comp(F, "motores.lightx2v", "LightX2V (/health)", "bloqueado", l.error ?? ""));
  else if (l.estado === "caido") out.push(comp(F, "motores.lightx2v", "LightX2V (/health)", "pendiente", "pendiente: motor no arrancado (no responde en 127.0.0.1).", ev(c, l.error ?? "")));
  else out.push(comp(F, "motores.lightx2v", "LightX2V (/health)", l.status === 200 ? "correcto" : "fallo", l.status === 200 ? "El servidor responde a /health." : `Respondió HTTP ${l.status}.`, ev(c, l.cuerpo ?? "", { maxLineas: 3 })));
  return out;
}

export async function motorOllama(c: ContextoPC): Promise<Comprobacion[]> {
  const F: Fase = "motores", out: Comprobacion[] = [];
  // Ollama
  const o = await sondear(c, c.args.ollamaUrl, "/api/tags");
  if (o.estado === "no-permitida") out.push(comp(F, "motores.ollama", "Ollama (/api/tags)", "bloqueado", o.error ?? ""));
  else if (o.estado === "caido") out.push(comp(F, "motores.ollama", "Ollama (/api/tags)", "pendiente", "pendiente: motor no arrancado (no responde en 127.0.0.1).", ev(c, o.error ?? "")));
  else {
    const j = json(o.cuerpo) as { models?: { name?: string }[] } | null;
    if (o.status !== 200 || !j) out.push(comp(F, "motores.ollama", "Ollama (/api/tags)", "fallo", `Respuesta inesperada (HTTP ${o.status}).`));
    else {
      const nombres = (j.models ?? []).map((m) => m.name ?? "").filter(Boolean);
      out.push(comp(F, "motores.ollama", "Ollama (/api/tags)", "correcto", `Ollama responde con ${nombres.length} modelo(s) local(es).`, nombres.join("\n"), { medidas: { modelos: nombres.length } }));
      const tiene = nombres.includes(MODELO_OLLAMA_POR_DEFECTO);
      out.push(comp(F, "motores.ollama.modelo", `Modelo del asistente «${MODELO_OLLAMA_POR_DEFECTO}»`, tiene ? "correcto" : "pendiente", tiene ? "Descargado." : "pendiente: modelo no descargado (esta herramienta nunca descarga modelos; `ollama pull` lo hace el usuario)."));
    }
  }
  return out;
}

export async function faseMotores(c: ContextoPC): Promise<Comprobacion[]> {
  return [...await motorComfy(c), ...await motorLightx2v(c), ...await motorOllama(c)];
}

// ---------- 7. benchmark ----------
export const MODELOS_PLAN_EJEMPLO = [{ id: "ejemplo-14b", motor: "ejemplo", parametrosB: 14 }, { id: "ejemplo-5b", motor: "ejemplo", parametrosB: 5 }];

export async function faseBenchmark(c: ContextoPC): Promise<Comprobacion[]> {
  const F: Fase = "benchmark", out: Comprobacion[] = [];
  const detectado = !!(c.perfil?.vramTotalMb && c.perfil.ramNominalGb);
  const vramGb = detectado ? Math.round(c.perfil!.vramTotalMb! / 1024) : undefined;
  const ramGb = detectado ? c.perfil!.ramNominalGb! : undefined;
  try {
    const plan = generarPlan({ modelos: MODELOS_PLAN_EJEMPLO, vramGb, ramGb, maxPruebas: 60 });
    const nombre = await c.escribir("plan-benchmark.json", exportarPlanJson(plan));
    out.push(comp(F, "benchmark.plan", "Plan de benchmark (lib/lab/benchmark/plan.ts)", "correcto",
      `Plan generado para ${plan.hardwareObjetivo.vramGb} GB VRAM / ${plan.hardwareObjetivo.ramGb} GB RAM${detectado ? " (equipo detectado)" : " (valores por defecto: no se detectó el equipo)"}: ${plan.pruebas.length} pruebas, ${plan.podadas} podadas. Archivo ${nombre}. Plan ESTIMADO con modelos de EJEMPLO, no medido.`,
      plan.nota, { estimado: true, medidas: { pruebas: plan.pruebas.length, podadas: plan.podadas, vramGb: plan.hardwareObjetivo.vramGb, ramGb: plan.hardwareObjetivo.ramGb } }));
  } catch (e) { out.push(comp(F, "benchmark.plan", "Plan de benchmark (lib/lab/benchmark/plan.ts)", "fallo", `No se pudo generar el plan: ${e instanceof Error ? e.message : String(e)}`)); }
  if (!c.args.ejecutarBenchmark) out.push(comp(F, "benchmark.ejecucion", "Ejecución real del benchmark", "omitido", "No solicitada (--ejecutar-benchmark). Sin ella solo se genera el plan."));
  else out.push(comp(F, "benchmark.ejecucion", "Ejecución real del benchmark", "bloqueado", "Pedida, pero el repositorio no incluye aún un ejecutor de benchmark que lance los motores con modelos reales (solo plan, esquema, almacén y comparador). No se inventan mediciones: nada se ejecutó."));
  return out;
}

export const FASES_FN: Record<Fase, (c: ContextoPC) => Promise<Comprobacion[]>> = {
  entorno: faseEntorno, unitarias: faseUnitarias, lab: faseLab, build: faseBuild, gpu: faseGpu, motores: faseMotores, benchmark: faseBenchmark,
};

/** Ejecuta las fases pedidas en orden. Si una fase lanza una excepción, queda «fallo» (nunca se pierde ni se da por buena). */
export async function ejecutarFases(c: ContextoPC): Promise<Comprobacion[]> {
  const out: Comprobacion[] = [];
  if (c.args.fases.includes("gpu") && !c.muestraInicial) c.muestraInicial = await tomarMuestra(c);
  for (const f of c.args.fases) {
    try { out.push(...await FASES_FN[f](c)); }
    catch (e) { out.push(comp(f, `${f}.excepcion`, `Fase «${f}»`, "fallo", `La fase lanzó una excepción: ${e instanceof Error ? e.message : String(e)}`)); }
  }
  return out;
}
