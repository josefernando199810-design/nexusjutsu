/*
 * Núcleo PURO del sistema de pruebas locales del PC (punto 4): tipos del informe, clasificación honesta, código de
 * salida, elección del perfil 32/64 GB, análisis de salidas de nvidia-smi / PowerShell / ffmpeg / node --test,
 * recorte de evidencia, rutas de salida seguras, informe Markdown y comparación entre ejecuciones.
 * NO ejecuta nada ni toca el disco: el ejecutor real está en scripts/pruebas-pc/ejecutar.mjs (todo llega inyectado).
 *
 * Reutiliza: lib/lab/recursos (hardware.ts, snapshot.ts, perfiles.ts, reservas.ts) y lib/lab/benchmark/almacen.ts (validarRaiz).
 * HONESTIDAD: una comprobación solo es "correcto" si se ejecutó y cumplió; lo no ejecutado es "omitido" (no pedido),
 * "pendiente" (falta algo por hacer/arrancar) o "bloqueado" (falta hardware/software que impide ejecutarla).
 * Los perfiles y reservas vienen de lib/lab/recursos y son ESTIMADOS (no medidos); aquí no se inventa ninguna cifra.
 * Falta verificar: la salida real de nvidia-smi y de PowerShell en Windows 11 con la RTX 5070 Ti (se prueba con ejemplos).
 */
import { isAbsolute, relative, resolve } from "node:path";
import { validarRaiz } from "../benchmark/almacen.ts";
import { parseNvidiaGpuCsv, type GpuInfo } from "../recursos/hardware.ts";
import { calibrarReservas, RESERVAS_POR_DEFECTO, type MuestraReposo, type ResultadoCalibracion } from "../recursos/reservas.ts";
import { buildSnapshot, nominalRamClassGB } from "../recursos/snapshot.ts";
import { estimatedProfileFor } from "../recursos/perfiles.ts";

export type Estado = "correcto" | "fallo" | "pendiente" | "bloqueado" | "omitido";
export const ESTADOS: readonly Estado[] = ["correcto", "fallo", "pendiente", "bloqueado", "omitido"];
export type Fase = "entorno" | "unitarias" | "lab" | "build" | "gpu" | "motores" | "benchmark";
export const FASES: readonly Fase[] = ["entorno", "unitarias", "lab", "build", "gpu", "motores", "benchmark"];

export interface Comprobacion {
  id: string;
  fase: Fase;
  titulo: string;
  estado: Estado;
  /** Por qué tiene ese estado (una frase). */
  motivo: string;
  /** Salida recortada y sin rutas privadas. */
  evidencia: string;
  /** true = la cifra mostrada viene de una tabla ESTIMADA, no de una medición. */
  estimado?: boolean;
  medidas?: Record<string, number | string | null>;
}

export interface PerfilEquipo {
  ramNominalGb: number | null;
  ramUtilizableMb: number;
  vramTotalMb: number | null;
  /** "32 GB" | "64 GB" | "fuera de tabla" | "desconocido". */
  clase: "32" | "64" | "otro" | "desconocido";
  perfilOrientativo: string | null;
  estimado: true;
  nota: string;
}

export interface InformePC {
  version: 1;
  generadoEn: string;
  plataforma: string;
  fasesPedidas: Fase[];
  perfil: PerfilEquipo | null;
  comprobaciones: Comprobacion[];
  resumen: Record<Estado, number>;
  veredicto: "con-fallos" | "incompleto" | "sin-fallos";
  codigoSalida: number;
}

// ---------- Clasificación honesta ----------
export function resumir(cs: Comprobacion[]): Record<Estado, number> {
  const r: Record<Estado, number> = { correcto: 0, fallo: 0, pendiente: 0, bloqueado: 0, omitido: 0 };
  for (const c of cs) r[c.estado] += 1;
  return r;
}
/** Código de salida: 1 si hay algún fallo; 0 en otro caso (pendiente/bloqueado/omitido no son fallos, pero el veredicto lo dice). */
export function codigoSalida(cs: Comprobacion[]): number {
  return cs.some((c) => c.estado === "fallo") ? 1 : 0;
}
export function veredicto(cs: Comprobacion[]): InformePC["veredicto"] {
  if (cs.some((c) => c.estado === "fallo")) return "con-fallos";
  if (cs.some((c) => c.estado !== "correcto")) return "incompleto";
  return "sin-fallos";
}
/** Añade una comprobación «omitido» por cada fase NO pedida (nunca se deja una fase sin constar en el informe). */
export function completarFasesOmitidas(cs: Comprobacion[], pedidas: Fase[]): Comprobacion[] {
  const out = [...cs];
  for (const f of FASES) {
    if (pedidas.includes(f)) continue;
    out.push({ id: `${f}.no-pedida`, fase: f, titulo: `Fase «${f}»`, estado: "omitido", motivo: "Fase no seleccionada con --fases: no se ejecutó.", evidencia: "" });
  }
  return out.sort((a, b) => FASES.indexOf(a.fase) - FASES.indexOf(b.fase));
}
/** Una comprobación que debía ejecutarse y no devolvió resultado NO puede quedar «correcto». */
export function sinResultado(id: string, fase: Fase, titulo: string, motivo: string): Comprobacion {
  return { id, fase, titulo, estado: "pendiente", motivo, evidencia: "" };
}
export function construirInforme(cs: Comprobacion[], o: { pedidas: Fase[]; perfil: PerfilEquipo | null; plataforma: string; ahora?: Date }): InformePC {
  const todas = completarFasesOmitidas(cs, o.pedidas);
  return { version: 1, generadoEn: (o.ahora ?? new Date()).toISOString(), plataforma: o.plataforma, fasesPedidas: o.pedidas, perfil: o.perfil, comprobaciones: todas, resumen: resumir(todas), veredicto: veredicto(todas), codigoSalida: codigoSalida(todas) };
}

// ---------- Argumentos ----------
export interface ArgsPC { fases: Fase[]; salida: string | null; ejecutarBenchmark: boolean; calibrarReposo: boolean; comparar: string | null; comfyUrl: string; lightx2vUrl: string; ollamaUrl: string; errores: string[] }
export const URL_COMFY_POR_DEFECTO = "http://127.0.0.1:8188";
export const URL_LIGHTX2V_POR_DEFECTO = "http://127.0.0.1:8000";
export const URL_OLLAMA_PRUEBAS = "http://127.0.0.1:11434";

export function parsearArgumentos(argv: string[]): ArgsPC {
  const a: ArgsPC = { fases: [...FASES], salida: null, ejecutarBenchmark: false, calibrarReposo: false, comparar: null, comfyUrl: URL_COMFY_POR_DEFECTO, lightx2vUrl: URL_LIGHTX2V_POR_DEFECTO, ollamaUrl: URL_OLLAMA_PRUEBAS, errores: [] };
  const valor = (i: number, n: string) => { const v = argv[i + 1]; if (v === undefined || v.startsWith("--")) { a.errores.push(`Falta el valor de ${n}.`); return null; } return v; };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--fases") {
      const v = valor(i, k); i++;
      if (v === null) continue;
      const lista = v.split(",").map((s) => s.trim()).filter(Boolean);
      const malas = lista.filter((f) => !(FASES as readonly string[]).includes(f));
      if (malas.length || lista.length === 0) a.errores.push(`Fases no válidas: ${malas.join(", ") || "(vacío)"}. Válidas: ${FASES.join(", ")}.`);
      else a.fases = FASES.filter((f) => lista.includes(f));
    } else if (k === "--salida") { a.salida = valor(i, k); i++; }
    else if (k === "--comparar") { a.comparar = valor(i, k); i++; }
    else if (k === "--comfy-url") { const v = valor(i, k); i++; if (v) a.comfyUrl = v; }
    else if (k === "--lightx2v-url") { const v = valor(i, k); i++; if (v) a.lightx2vUrl = v; }
    else if (k === "--ollama-url") { const v = valor(i, k); i++; if (v) a.ollamaUrl = v; }
    else if (k === "--ejecutar-benchmark") a.ejecutarBenchmark = true;
    else if (k === "--calibrar-reposo") a.calibrarReposo = true;
    else a.errores.push(`Argumento desconocido: ${k}`);
  }
  return a;
}

// ---------- Rutas de salida seguras ----------
const CARPETAS_DE_MODELOS = ["models", "modelos", "checkpoints", "lora", "loras", "text_encoders", "vae", "diffusion_models", "unet", "clip", "controlnet", "upscale_models"];

export function carpetaSalidaPorDefecto(o: { plataforma: string; env: Record<string, string | undefined>; home: string; fecha: string }): string {
  const sello = o.fecha.replace(/[:.]/g, "-");
  if (o.plataforma === "win32") {
    const base = o.env.LOCALAPPDATA || `${o.home}\\AppData\\Local`;
    return `${base}\\Nexusjutsu\\informes-pc\\${sello}`;
  }
  const base = o.env.XDG_DATA_HOME || `${o.home}/.local/share`;
  return `${base}/nexusjutsu/informes-pc/${sello}`;
}

/** Valida la carpeta de salida: absoluta, sin «..», fuera del repositorio y fuera de carpetas de modelos. Lanza RangeError en español. */
export function validarSalida(salida: string, repo: string): string {
  const r = validarRaiz(salida);
  const rel = relative(resolve(repo), r);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) throw new RangeError("La carpeta de informes no puede estar dentro del repositorio.");
  const segmentos = r.split(/[\\/]+/).map((s) => s.toLowerCase());
  const mala = segmentos.find((s) => CARPETAS_DE_MODELOS.includes(s));
  if (mala) throw new RangeError(`La carpeta de informes no puede estar dentro de una carpeta de modelos («${mala}»).`);
  return r;
}

// ---------- Evidencia ----------
/** Recorta a las últimas N líneas / M caracteres y sustituye rutas privadas del usuario por «~». */
export function recortarEvidencia(texto: string, o: { maxLineas?: number; maxCaracteres?: number; home?: string } = {}): string {
  let t = (texto ?? "").replace(/\u001b\[[0-9;]*[A-Za-z]/g, "").replace(/\r/g, "");
  t = ocultarRutas(t, o.home);
  const lineas = t.split("\n");
  const max = o.maxLineas ?? 25;
  if (lineas.length > max) t = `[… ${lineas.length - max} líneas anteriores omitidas]\n${lineas.slice(-max).join("\n")}`;
  const maxC = o.maxCaracteres ?? 2000;
  if (t.length > maxC) t = `[… recortado]\n${t.slice(-maxC)}`;
  return t.trim();
}
export function ocultarRutas(t: string, home?: string): string {
  let r = t;
  if (home && home.length > 3) r = r.split(home).join("~").split(home.replace(/\\/g, "/")).join("~");
  return r.replace(/([A-Za-z]:\\Users\\)[^\\\s"']+/g, "$1<usuario>").replace(/(\/(?:home|Users)\/)[^/\s"']+/g, "$1<usuario>");
}

// ---------- Análisis de salidas ----------
export interface InfoNvidia { gpus: GpuInfo[]; cudaVersion: string | null }
/** `nvidia-smi --query-gpu=...` (CSV de hardware.ts) + `nvidia-smi` plano para «CUDA Version: X». */
export function analizarNvidia(csv: string, planoSmi: string | null): InfoNvidia {
  const m = /CUDA Version:\s*([0-9]+(?:\.[0-9]+)?)/i.exec(planoSmi ?? "");
  return { gpus: parseNvidiaGpuCsv(csv), cudaVersion: m ? m[1] : null };
}
export function analizarVersionFfmpeg(salida: string): string | null {
  const m = /^(?:ffmpeg|ffprobe) version\s+(\S+)/im.exec(salida ?? "");
  return m ? m[1] : null;
}
/** Resumen de `node --test` (líneas «# pass N», «# fail N», «# tests N»). null = no se pudo leer. */
export function analizarNodeTest(salida: string): { pruebas: number; ok: number; fallos: number; omitidas: number } | null {
  const g = (n: string) => { const m = new RegExp(`^\\s*(?:ℹ|#)\\s*${n}\\s+(\\d+)`, "mi").exec(salida ?? ""); return m ? Number(m[1]) : null; };
  const pruebas = g("tests"), ok = g("pass"), fallos = g("fail");
  if (pruebas === null || ok === null || fallos === null) return null;
  return { pruebas, ok, fallos, omitidas: (g("skipped") ?? 0) + (g("todo") ?? 0) };
}
export interface ModuloRam { capacidadGb: number; velocidadMhz: number | null }
/** `Get-CimInstance Win32_PhysicalMemory | Select-Object Capacity,Speed | ConvertTo-Json`: un objeto (1 módulo) o una lista. */
export function analizarModulosRam(json: string): ModuloRam[] | null {
  let d: unknown;
  try { d = JSON.parse(json); } catch { return null; }
  const lista = Array.isArray(d) ? d : d && typeof d === "object" ? [d] : null;
  if (!lista) return null;
  const out: ModuloRam[] = [];
  for (const x of lista) {
    const o = x as { Capacity?: unknown; Speed?: unknown };
    const cap = Number(o?.Capacity);
    if (!Number.isFinite(cap) || cap <= 0) return null;
    const vel = Number(o?.Speed);
    out.push({ capacidadGb: Math.round((cap / 1073741824) * 10) / 10, velocidadMhz: Number.isFinite(vel) && vel > 0 ? vel : null });
  }
  return out.length ? out : null;
}

// ---------- Perfil 32 / 64 GB ----------
export function elegirPerfil(o: { ramUtilizableMb: number; vramTotalMb: number | null; ramLibreMb?: number }): PerfilEquipo {
  const nominal = nominalRamClassGB(o.ramUtilizableMb);
  const clase: PerfilEquipo["clase"] = nominal === null ? "desconocido" : nominal === 32 ? "32" : nominal === 64 ? "64" : "otro";
  const snap = buildSnapshot({ ramUsableMB: o.ramUtilizableMb, ramAvailableMB: o.ramLibreMb ?? o.ramUtilizableMb, gpuName: null, nvidia: o.vramTotalMb === null ? null : { vramTotalMB: o.vramTotalMb, vramUsedMB: 0, vramFreeMB: o.vramTotalMb, tempC: null, utilPct: null }, cpuLoadPct: null, modelsDiskFreeMB: null });
  const e = estimatedProfileFor(snap);
  const nota = clase === "32" || clase === "64"
    ? "Perfil ORIENTATIVO de la tabla ESTIMADA de lib/lab/recursos/perfiles.ts (no medido); la decisión real la toma resolveProfile con mediciones."
    : clase === "otro" ? "La RAM no es 32 ni 64 GB: no hay perfil de referencia para esta clase en la tabla." : "No se pudo determinar la RAM.";
  return { ramNominalGb: nominal, ramUtilizableMb: o.ramUtilizableMb, vramTotalMb: o.vramTotalMb, clase, perfilOrientativo: (clase === "32" || clase === "64") && e ? e.profile : null, estimado: true, nota };
}
export { RESERVAS_POR_DEFECTO };

/** Propone reservas a partir de muestras en reposo (no las aplica). Con <5 muestras no cambia nada (lo decide calibrarReservas). */
export function proponerCalibracion(muestras: MuestraReposo[], ctx: { ramTotalMB: number | null; vramTotalMB: number | null }): ResultadoCalibracion {
  return calibrarReservas({ ...RESERVAS_POR_DEFECTO }, muestras, ctx);
}

// ---------- Informe Markdown ----------
const ICONO: Record<Estado, string> = { correcto: "OK", fallo: "FALLO", pendiente: "PENDIENTE", bloqueado: "BLOQUEADO", omitido: "OMITIDO" };
export function informeMarkdown(i: InformePC): string {
  const L: string[] = [];
  L.push("# Informe de pruebas locales del PC — Nexusjutsu", "");
  L.push(`> Generado: ${i.generadoEn} · Plataforma: ${i.plataforma} · Fases pedidas: ${i.fasesPedidas.join(", ")}`, "");
  L.push(`**Veredicto: ${i.veredicto}** (código de salida ${i.codigoSalida}). Correcto ${i.resumen.correcto} · fallo ${i.resumen.fallo} · pendiente ${i.resumen.pendiente} · bloqueado ${i.resumen.bloqueado} · omitido ${i.resumen.omitido}.`, "");
  if (i.veredicto === "incompleto") L.push("Sin fallos, pero hay comprobaciones que NO se ejecutaron o no se pudieron ejecutar: no equivale a «todo correcto».", "");
  if (i.perfil) L.push("## Perfil del equipo", "", `- RAM: ${i.perfil.ramNominalGb ?? "?"} GB nominales (${i.perfil.ramUtilizableMb} MB utilizables) · VRAM: ${i.perfil.vramTotalMb === null ? "sin GPU detectada" : `${i.perfil.vramTotalMb} MB`}`, `- Clase: ${i.perfil.clase} · perfil orientativo: ${i.perfil.perfilOrientativo ?? "ninguno"} (ESTIMADO)`, `- ${i.perfil.nota}`, "");
  L.push("## Comprobaciones", "", "| Fase | Comprobación | Estado | Motivo |", "| --- | --- | --- | --- |");
  for (const c of i.comprobaciones) L.push(`| ${c.fase} | ${c.titulo.replace(/\|/g, "/")} | ${ICONO[c.estado]}${c.estimado ? " (estimado)" : ""} | ${c.motivo.replace(/\|/g, "/").replace(/\n/g, " ")} |`);
  const conEv = i.comprobaciones.filter((c) => c.evidencia);
  if (conEv.length) { L.push("", "## Evidencia (recortada)"); for (const c of conEv) L.push("", `### ${c.id}`, "", "```", c.evidencia.replace(/```/g, "'''"), "```"); }
  L.push("");
  return L.join("\n");
}

// ---------- Comparación entre ejecuciones (p. ej. 32 GB -> 64 GB) ----------
export interface DiferenciaPC { id: string; antes: string; despues: string }
export function compararInformes(antes: InformePC, despues: InformePC): { cambiosEstado: DiferenciaPC[]; cambiosHardware: string[]; nuevas: string[]; desaparecidas: string[]; medidas: Array<{ id: string; clave: string; antes: number | string | null; despues: number | string | null }> } {
  const A = new Map(antes.comprobaciones.map((c) => [c.id, c])), D = new Map(despues.comprobaciones.map((c) => [c.id, c]));
  const cambiosEstado: DiferenciaPC[] = [], medidas: Array<{ id: string; clave: string; antes: number | string | null; despues: number | string | null }> = [];
  for (const [id, d] of D) {
    const a = A.get(id);
    if (!a) continue;
    if (a.estado !== d.estado) cambiosEstado.push({ id, antes: a.estado, despues: d.estado });
    for (const k of new Set([...Object.keys(a.medidas ?? {}), ...Object.keys(d.medidas ?? {})])) {
      const x = a.medidas?.[k] ?? null, y = d.medidas?.[k] ?? null;
      if (x !== y) medidas.push({ id, clave: k, antes: x, despues: y });
    }
  }
  const cambiosHardware: string[] = [];
  if (antes.perfil && despues.perfil) {
    if (antes.perfil.ramNominalGb !== despues.perfil.ramNominalGb) cambiosHardware.push(`RAM: ${antes.perfil.ramNominalGb ?? "?"} GB -> ${despues.perfil.ramNominalGb ?? "?"} GB.`);
    if (antes.perfil.vramTotalMb !== despues.perfil.vramTotalMb) cambiosHardware.push(`VRAM: ${antes.perfil.vramTotalMb ?? "?"} MB -> ${despues.perfil.vramTotalMb ?? "?"} MB.`);
    if (antes.perfil.perfilOrientativo !== despues.perfil.perfilOrientativo) cambiosHardware.push(`Perfil orientativo (ESTIMADO): ${antes.perfil.perfilOrientativo ?? "ninguno"} -> ${despues.perfil.perfilOrientativo ?? "ninguno"}.`);
  }
  return { cambiosEstado, cambiosHardware, nuevas: [...D.keys()].filter((k) => !A.has(k)), desaparecidas: [...A.keys()].filter((k) => !D.has(k)), medidas };
}
export function esInformePC(x: unknown): x is InformePC {
  const o = x as InformePC;
  return !!o && o.version === 1 && Array.isArray(o.comprobaciones) && o.comprobaciones.every((c) => c && typeof c.id === "string" && (ESTADOS as readonly string[]).includes(c.estado));
}
