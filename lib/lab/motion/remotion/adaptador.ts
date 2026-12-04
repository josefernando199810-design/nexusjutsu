/*
 * Adaptador Remotion: detecta la instalación aislada (`remotion/node_modules`), localiza el Chromium local y renderiza una
 * composición por SUBPROCESO con argumentos fijos (nunca shell). Props por archivo JSON validado; progreso leído de la salida
 * («Rendered N/M», «Encoded N/M»); cancelación con la señal del trabajo (mata el árbol de procesos); tiempo máximo.
 * La salida de Remotion es un intermedio de calidad alta (ProRes 422 HQ, 10 bits): el encode/mux final lo hace ffmpeg
 * (libx264 CRF 16 + AAC), como pide el reparto del enrutador. Calidad: NUNCA se degrada sola.
 *
 * Licencia: Remotion tiene licencia propia (ver remotion/README.md y LICENCIA_REMOTION). No se descarga Chrome Headless Shell:
 * se usa el Chrome/Chromium ya instalado; si no hay, queda «no disponible» (la descarga necesita permiso del usuario).
 * Verificado realmente solo en Linux (contenedor); Windows/macOS: rutas de navegador previstas pero sin validación real.
 */
import { spawn } from "node:child_process";
import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Exec, ProbeInfo } from "../../video/ffmpeg.ts";
import { localPath, probeVideo } from "../../video/ffmpeg.ts";
import { validarProps, type Composicion } from "./props.ts";

export const LICENCIA_REMOTION = "Remotion tiene licencia propia (no es de código abierto libre): uso gratuito para particulares, empresas con ≤3 empleados, organizaciones sin ánimo de lucro y evaluación; las demás organizaciones con ánimo de lucro necesitan una licencia de empresa (remotion.dev/docs/license/pricing). Texto: remotion/node_modules/remotion/LICENSE.md.";

export interface EstadoRemotion {
  disponible: boolean;
  version: string | null;
  motivo: string | null;
  dir: string;
  cli: string | null;
  navegador: string | null;
}

export interface DepsDeteccion {
  dir?: string;
  existe?: (ruta: string) => Promise<boolean>;
  leerTexto?: (ruta: string) => Promise<string>;
  listar?: (ruta: string) => Promise<string[]>;
  env?: Record<string, string | undefined>;
  plataforma?: string;
}

const defExiste = async (p: string) => { try { await access(p); return true; } catch { return false; } };

/** Carpeta del proyecto Remotion: NEXUSJUTSU_REMOTION_DIR o `<cwd>/remotion`. */
export function carpetaRemotion(env: Record<string, string | undefined> = process.env): string {
  return resolve(env.NEXUSJUTSU_REMOTION_DIR || join(process.cwd(), "remotion"));
}

/** Candidatos de Chrome/Chromium local (en orden). Nunca se descarga nada. */
export function candidatosNavegador(plataforma: string, env: Record<string, string | undefined>): string[] {
  const out: string[] = [];
  for (const k of ["NEXUSJUTSU_REMOTION_BROWSER", "OPENJUTSU_REMOTION_BROWSER"]) if (env[k]) out.push(env[k]!);
  if (plataforma === "win32") {
    for (const base of [env["ProgramFiles"], env["ProgramFiles(x86)"], env["LocalAppData"]].filter(Boolean) as string[]) {
      out.push(join(base, "Google", "Chrome", "Application", "chrome.exe"), join(base, "Microsoft", "Edge", "Application", "msedge.exe"));
    }
  } else if (plataforma === "darwin") {
    out.push("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium");
  } else {
    out.push(join(env.PLAYWRIGHT_BROWSERS_PATH || "/opt/pw-browsers", "chromium"), "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable");
  }
  return out;
}

export async function detectarRemotion(d: DepsDeteccion = {}): Promise<EstadoRemotion> {
  const env = d.env ?? process.env;
  const dir = d.dir ?? carpetaRemotion(env);
  const existe = d.existe ?? defExiste;
  const leer = d.leerTexto ?? ((p: string) => readFile(p, "utf8"));
  const listar = d.listar ?? ((p: string) => readdir(p));
  const plat = d.plataforma ?? process.platform;
  const base: EstadoRemotion = { disponible: false, version: null, motivo: null, dir, cli: null, navegador: null };
  const pkg = join(dir, "node_modules", "remotion", "package.json");
  if (!(await existe(pkg))) return { ...base, motivo: "Remotion no está instalado (falta remotion/node_modules). Ejecuta «npm install» dentro de la carpeta remotion/." };
  let version: string | null = null;
  try { version = String((JSON.parse(await leer(pkg)) as { version?: unknown }).version ?? "") || null; } catch { /* package.json ilegible */ }
  const cli = join(dir, "node_modules", "@remotion", "cli", "remotion-cli.js");
  if (!(await existe(cli))) return { ...base, version, motivo: "Remotion está incompleto: falta @remotion/cli. Repite «npm install» en remotion/." };
  let compositor = false;
  try { compositor = (await listar(join(dir, "node_modules", "@remotion"))).some((n) => n.startsWith("compositor-")); } catch { /* sin carpeta */ }
  if (!compositor) return { ...base, version, cli, motivo: "Falta el compositor binario de Remotion para este sistema (paquete @remotion/compositor-*). Repite «npm install» en remotion/." };
  let navegador: string | null = null;
  for (const c of candidatosNavegador(plat, env)) if (await existe(c)) { navegador = c; break; }
  if (!navegador) return { ...base, version, cli, motivo: "No se encontró Chrome, Chromium ni Edge instalado. Instálalo o define NEXUSJUTSU_REMOTION_BROWSER; la descarga del navegador de Remotion no se hace sin tu permiso." };
  return { disponible: true, version, motivo: null, dir, cli, navegador };
}

/* ---------- argumentos (fijos, sin shell) ---------- */

export interface OpcionesArgs { cli: string; composicion: Composicion; salida: string; propsJson: string; navegador: string; concurrencia?: number }

/** Argumentos de `node remotion-cli.js render …` (el ejecutable es process.execPath; ningún valor pasa por shell). */
export function argumentosRender(o: OpcionesArgs): string[] {
  const args = [o.cli, "render", "src/index.ts", o.composicion, o.salida, `--props=${o.propsJson}`, `--browser-executable=${o.navegador}`, "--codec=prores", "--prores-profile=hq", "--log=info", "--overwrite", "--no-open"];
  if (o.concurrencia) args.push(`--concurrency=${Math.max(1, Math.floor(o.concurrencia))}`);
  return args;
}

/** ffmpeg: intermedio de Remotion → MP4 final (libx264 CRF 16, yuv420p) con pista de audio silenciosa y duración exacta. */
export function argumentosEncodeFinal(intermedio: string, salida: string, fps: number, duracionSec: number): string[] {
  return ["-hide_banner", "-loglevel", "error", "-y", "-i", localPath(intermedio), "-f", "lavfi", "-i", `anullsrc=r=44100:cl=stereo`,
    "-map", "0:v:0", "-map", "1:a:0", "-t", duracionSec.toFixed(3), "-r", String(fps),
    "-c:v", "libx264", "-preset", "medium", "-crf", "16", "-pix_fmt", "yuv420p", "-movflags", "+faststart", "-c:a", "aac", "-ar", "44100", "-ac", "2", localPath(salida)];
}

/* ---------- subproceso ---------- */

export interface ResultadoProceso { code: number | null; salida: string; cancelado: boolean; tiempoAgotado: boolean }
export interface OpcionesProceso { cwd: string; senal?: AbortSignal; tiempoMaxMs: number; alTexto: (trozo: string) => void }
export type Lanzador = (cmd: string, args: string[], o: OpcionesProceso) => Promise<ResultadoProceso>;

function matar(pid: number | undefined, senal: NodeJS.Signals) {
  if (!pid) return;
  try { if (process.platform === "win32") process.kill(pid, senal); else process.kill(-pid, senal); } catch { try { process.kill(pid, senal); } catch { /* ya terminó */ } }
}

/** Lanzador real: spawn sin shell, grupo de procesos propio (Linux/macOS), cancelación por señal y tiempo máximo. */
export const lanzadorReal: Lanzador = (cmd, args, o) => new Promise((resolver) => {
  if (o.senal?.aborted) return resolver({ code: null, salida: "", cancelado: true, tiempoAgotado: false });
  const hijo = spawn(cmd, args, { cwd: o.cwd, shell: false, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
  let salida = "";
  let cancelado = false;
  let tiempoAgotado = false;
  const parar = () => { matar(hijo.pid, "SIGTERM"); setTimeout(() => matar(hijo.pid, "SIGKILL"), 3000).unref(); };
  const alCancelar = () => { cancelado = true; parar(); };
  o.senal?.addEventListener("abort", alCancelar, { once: true });
  const temporizador = setTimeout(() => { tiempoAgotado = true; parar(); }, o.tiempoMaxMs);
  const recibir = (b: Buffer) => { const t = b.toString("utf8"); salida = (salida + t).slice(-20000); o.alTexto(t); };
  hijo.stdout?.on("data", recibir);
  hijo.stderr?.on("data", recibir);
  const fin = (code: number | null) => { clearTimeout(temporizador); o.senal?.removeEventListener("abort", alCancelar); resolver({ code, salida, cancelado, tiempoAgotado }); };
  hijo.on("error", (e) => { salida += `\n${e.message}`; fin(null); });
  hijo.on("close", (code) => fin(code));
});

/** Lee el progreso de la salida de Remotion: «Rendered 12/36» (0–0,9) y «Encoded 20/36» (0,9–1). Devuelve null si el trozo no trae progreso. */
export function leerProgreso(texto: string): number | null {
  let ultimo: number | null = null;
  for (const m of texto.matchAll(/(Rendered|Encoded)\s+(\d+)\/(\d+)/g)) {
    const n = Number(m[2]);
    const t = Number(m[3]);
    if (!(t > 0)) continue;
    const f = Math.min(1, n / t);
    ultimo = m[1] === "Rendered" ? f * 0.9 : 0.9 + f * 0.1;
  }
  return ultimo;
}

/* ---------- render completo ---------- */

export interface EntradaRemotion {
  composicion: Composicion;
  props: unknown;
  /** Carpeta de trabajo (ya validada por el llamador). */
  workDir: string;
  exec: Exec;
  estado: EstadoRemotion;
  senal?: AbortSignal;
  /** Fracción 0–1 del render de Remotion (el encode final de ffmpeg no se cuenta). */
  alProgreso?: (fraccion: number) => void;
  tiempoMaxMs?: number;
  lanzar?: Lanzador;
  ffmpeg?: string;
  ffprobe?: string;
}

export interface ResultadoRemotion { output: string; intermedio: string; info: ProbeInfo; problemas: string[]; motor: "remotion+ffmpeg" }

export function verificarSalidaRemotion(p: { ancho: number; alto: number; fps: number; duracionSec: number }, info: ProbeInfo): string[] {
  const out: string[] = [];
  if (info.width !== p.ancho || info.height !== p.alto) out.push(`Dimensiones ${info.width}x${info.height}; se esperaban ${p.ancho}x${p.alto}.`);
  if (Math.abs(info.fps - p.fps) > 0.01) out.push(`FPS ${info.fps}; se esperaban ${p.fps}.`);
  if (Math.abs(info.durationSec - p.duracionSec) > 2 / p.fps + 0.1) out.push(`Duración ${info.durationSec.toFixed(2)} s; se esperaban ${p.duracionSec.toFixed(2)} s.`);
  if (!info.hasAudio) out.push("El vídeo no tiene pista de audio.");
  return out;
}

export async function renderizarConRemotion(inp: EntradaRemotion): Promise<ResultadoRemotion> {
  if (!inp.estado.disponible || !inp.estado.cli || !inp.estado.navegador) throw new Error(`Remotion no está disponible: ${inp.estado.motivo ?? "sin detalle"}`);
  const v = validarProps(inp.composicion, inp.props);
  if (!v.props) throw new Error(`Las props de ${inp.composicion} no son válidas: ${v.problemas.join(" ")}`);
  const props = v.props;
  await mkdir(inp.workDir, { recursive: true });
  const propsJson = join(inp.workDir, "props-remotion.json");
  await writeFile(propsJson, JSON.stringify(props), "utf8");
  const intermedio = join(inp.workDir, "intermedio-remotion.mov");
  const args = argumentosRender({ cli: inp.estado.cli, composicion: inp.composicion, salida: intermedio, propsJson, navegador: inp.estado.navegador });
  let reciente = "";
  const proceso = await (inp.lanzar ?? lanzadorReal)(process.execPath, args, {
    cwd: inp.estado.dir, senal: inp.senal, tiempoMaxMs: inp.tiempoMaxMs ?? 20 * 60 * 1000,
    alTexto: (t) => { reciente = (reciente + t).slice(-400); const f = leerProgreso(reciente.replace(/\r/g, "\n")); if (f !== null) inp.alProgreso?.(f); },
  });
  if (proceso.cancelado) throw new Error("cancelado");
  if (proceso.tiempoAgotado) throw new Error("Remotion superó el tiempo máximo y se detuvo.");
  if (proceso.code !== 0) throw new Error(`Remotion falló (código ${proceso.code ?? "desconocido"}): ${proceso.salida.trim().split(/\r|\n/).filter(Boolean).slice(-2).join(" ").slice(0, 300) || "sin detalle"}`);
  const output = join(inp.workDir, "motion.mp4");
  const r = await inp.exec(inp.ffmpeg ?? "ffmpeg", argumentosEncodeFinal(intermedio, output, props.fps, props.duracionSec));
  if (r.code !== 0) throw new Error(`ffmpeg falló en el encode final: ${r.stderr.trim().split("\n").slice(-1)[0] || "sin detalle"}`);
  const info = await probeVideo(inp.exec, output, inp.ffprobe ?? "ffprobe");
  return { output, intermedio, info, problemas: verificarSalidaRemotion(props, info), motor: "remotion+ffmpeg" };
}

