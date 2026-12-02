import { spawn, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import net from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import type { EngineStatus } from "../contracts.ts";
import { writeExtraModelPaths } from "./install.ts";
import { createLogger, type Logger } from "./log.ts";
import { enginePaths, isInstalled, readEngineSettings, readMarker, type EnginePaths } from "./paths.ts";
import { ENGINE_HOST, COMFYUI_TAG, MANAGED_PORT_RANGE, UNASSIGNED_ENGINE_URL } from "./versions.ts";

export type ProcessSpec = { command: string; args: string[]; cwd?: string; env?: Record<string, string> };
export type Ports = { comfy: number; proxy: number };

export type SupervisorConfig = {
  host: string;
  comfyPort: number; // preferido; si está ocupado se elige el siguiente libre. 0 = aleatorio en MANAGED_PORT_RANGE
  proxyPort: number;
  comfy: (ports: Ports) => ProcessSpec;
  proxy: ((ports: Ports) => ProcessSpec) | null;
  comfyHealthPath: string; // GET que debe responder 200 cuando ComfyUI está listo
  proxyHealthPath: string;
  logFile: string;
  version: string | null;
  prepare?: () => Promise<void>; // p. ej. reescribir extra_model_paths.yaml
  onPorts?: (ports: Ports) => void; // p. ej. exportar COMFYUI_URL y COMFY_BASE_URL
  onRelease?: () => void; // los procesos se han detenido: sus puertos ya no son nuestros
  pidFile?: string;
  startupTimeoutMs?: number;
  healthPollMs?: number;
  watchIntervalMs?: number; // 0 desactiva la vigilancia periódica
  watchFailures?: number;
  backoffBaseMs?: number;
  maxRestarts?: number;
  restartWindowMs?: number;
  stopGraceMs?: number;
};

export const CRASH_LOOP_MESSAGE = "El motor se cerró de forma inesperada varias veces seguidas y se detuvo para no entrar en un bucle. Revisa el registro del motor (engine.log) y pulsa Reiniciar.";

export async function isPortFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once("error", () => resolve(false));
    server.once("listening", () => server.close(() => resolve(true)));
    server.listen(port, host);
  });
}

// Puerto aleatorio libre en el rango alto: imposible de adivinar de antemano (a diferencia de 8188/8189), lo que dificulta
// el DNS rebinding y que otro programa se adelante a ocuparlo.
export async function randomFreePort(host: string, avoid: number[] = [], range: readonly [number, number] = MANAGED_PORT_RANGE): Promise<number> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const port = randomInt(range[0], range[1]);
    if (!avoid.includes(port) && (await isPortFree(port, host))) return port;
  }
  throw new Error("No se encontró ningún puerto local libre para el motor.");
}

async function pickPorts(host: string, comfyPref: number, proxyPref: number, hasProxy: boolean): Promise<Ports> {
  const free = async (start: number, avoid: number[]) => {
    if (start === 0) return randomFreePort(host, avoid);
    for (let port = start; port < start + 50; port++) if (!avoid.includes(port) && (await isPortFree(port, host))) return port;
    throw new Error(`No hay ningún puerto libre a partir del ${start}.`);
  };
  const comfy = await free(comfyPref, []);
  const proxy = hasProxy ? await free(proxyPref, [comfy]) : proxyPref;
  return { comfy, proxy };
}

async function healthy(url: string, timeoutMs = 2000): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    await response.arrayBuffer().catch(() => null);
    return response.ok;
  } catch {
    return false;
  }
}

// Detiene un proceso y sus hijos. En Windows, `taskkill /T /F` (Python y sus subprocesos); en Linux, señales.
export async function killTree(child: ChildProcess, graceMs: number): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  if (process.platform === "win32") {
    await new Promise<void>((resolve) => {
      const killer = spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      killer.on("close", () => resolve());
      killer.on("error", () => resolve());
    });
  } else {
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
    await exited;
    clearTimeout(timer);
    return;
  }
  await Promise.race([exited, sleep(graceMs)]);
}

type Running = { name: "comfy" | "proxy"; child: ChildProcess };

export class EngineSupervisor {
  private config: SupervisorConfig & Required<Pick<SupervisorConfig, "startupTimeoutMs" | "healthPollMs" | "watchIntervalMs" | "watchFailures" | "backoffBaseMs" | "maxRestarts" | "restartWindowMs" | "stopGraceMs">>;
  private log: Logger;
  private state: EngineStatus["state"] = "stopped";
  private message: string | null = null;
  private ports: Ports | null = null;
  private running: Running[] = [];
  private generation = 0; // se incrementa en cada parada/arranque: las devoluciones de llamada viejas se ignoran
  private wanted = false;
  private restartTimes: number[] = [];
  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<(status: EngineStatus) => void>();

  constructor(config: SupervisorConfig) {
    this.config = {
      startupTimeoutMs: 5 * 60_000, healthPollMs: 500, watchIntervalMs: 10_000, watchFailures: 3, backoffBaseMs: 2000,
      maxRestarts: 3, restartWindowMs: 10 * 60_000, stopGraceMs: 5000, ...config,
    };
    this.log = createLogger(config.logFile);
  }

  status(): EngineStatus {
    return { state: this.state, message: this.message, version: this.config.version, url: this.ports && (this.state === "starting" || this.state === "ready") ? `http://${this.config.host}:${this.ports.comfy}` : null };
  }
  onChange(listener: (status: EngineStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private set(state: EngineStatus["state"], message: string | null) {
    this.state = state;
    this.message = message;
    this.log.info(`[supervisor] estado=${state}${message ? ` — ${message}` : ""}`);
    for (const listener of this.listeners) listener(this.status());
  }

  async start(): Promise<void> {
    if (this.state === "starting" || this.state === "ready") return;
    this.wanted = true;
    this.restartTimes = [];
    this.ports = null;
    void this.boot();
  }

  async stop(): Promise<void> {
    this.wanted = false;
    this.generation += 1;
    this.clearTimers();
    await this.killAll();
    this.set("stopped", null);
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  private clearTimers() {
    if (this.watchTimer) clearInterval(this.watchTimer);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.watchTimer = this.restartTimer = null;
  }

  private async killAll() {
    const running = this.running;
    this.running = [];
    await Promise.all(running.map(({ child }) => killTree(child, this.config.stopGraceMs)));
    if (this.config.pidFile) rmSync(this.config.pidFile, { force: true });
    this.config.onRelease?.();
  }

  private spawnProcess(name: Running["name"], spec: ProcessSpec, generation: number): Running {
    this.log.info(`[supervisor] lanzando ${name}: ${spec.command} ${spec.args.join(" ")}`);
    const child = spawn(spec.command, spec.args, { cwd: spec.cwd, env: { ...process.env, ...spec.env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    const pipe = (chunk: Buffer) => this.log.raw(chunk.toString("utf8").split(/\r?\n/).filter(Boolean).map((line) => `[${name}] ${line}`).join("\n"));
    child.stdout?.on("data", pipe);
    child.stderr?.on("data", pipe);
    child.on("error", (error) => {
      this.log.info(`[supervisor] ${name} no se pudo lanzar: ${error.message}`);
      void this.crashed(generation, `No se pudo lanzar ${name}: ${error.message}`);
    });
    child.on("exit", (code, signal) => {
      this.running = this.running.filter((item) => item.child !== child);
      if (generation === this.generation) void this.crashed(generation, `${name} terminó (código ${code ?? "—"}${signal ? `, señal ${signal}` : ""})`);
    });
    const entry = { name, child };
    this.running.push(entry);
    if (this.config.pidFile) {
      try {
        const pids = Object.fromEntries(this.running.map((item) => [item.name, item.child.pid]));
        writeFileSync(this.config.pidFile, JSON.stringify({ ...pids, comfyPort: this.ports?.comfy, supervisor: process.pid }));
      } catch {
        // el archivo de PIDs es una ayuda; no es crítico
      }
    }
    return entry;
  }

  private async waitHealthy(url: string, generation: number, name: Running["name"]): Promise<void> {
    const deadline = Date.now() + this.config.startupTimeoutMs;
    while (Date.now() < deadline) {
      if (generation !== this.generation) throw new Error("cancelado");
      if (!this.running.some((item) => item.name === name)) throw new Error(`${name} se cerró durante el arranque`);
      if (await healthy(url)) return;
      await sleep(this.config.healthPollMs);
    }
    throw new Error(`${name} no respondió a tiempo en ${url}`);
  }

  private async boot(): Promise<void> {
    const generation = ++this.generation;
    const { config } = this;
    try {
      this.set("starting", "Preparando el motor…");
      await config.prepare?.();
      this.ports ??= await pickPorts(config.host, config.comfyPort, config.proxyPort, config.proxy !== null);
      config.onPorts?.(this.ports);
      const ports = this.ports;
      this.set("starting", "Arrancando ComfyUI…");
      this.spawnProcess("comfy", config.comfy(ports), generation);
      await this.waitHealthy(`http://${config.host}:${ports.comfy}${config.comfyHealthPath}`, generation, "comfy");
      if (config.proxy) {
        this.set("starting", "Arrancando el proxy de la API…");
        this.spawnProcess("proxy", config.proxy(ports), generation);
        await this.waitHealthy(`http://${config.host}:${ports.proxy}${config.proxyHealthPath}`, generation, "proxy");
      }
      if (generation !== this.generation) return;
      this.set("ready", null);
      this.startWatch(generation);
    } catch (error) {
      if (generation !== this.generation) return;
      await this.crashed(generation, error instanceof Error ? error.message : String(error));
    }
  }

  private startWatch(generation: number) {
    if (!this.config.watchIntervalMs || !this.ports) return;
    const ports = this.ports;
    let failures = 0;
    this.watchTimer = setInterval(async () => {
      const ok = (await healthy(`http://${this.config.host}:${ports.comfy}${this.config.comfyHealthPath}`)) && (!this.config.proxy || (await healthy(`http://${this.config.host}:${ports.proxy}${this.config.proxyHealthPath}`)));
      if (generation !== this.generation) return;
      failures = ok ? 0 : failures + 1;
      if (failures >= this.config.watchFailures) void this.crashed(generation, "El motor dejó de responder");
    }, this.config.watchIntervalMs);
  }

  // Caída (o fallo de arranque): reinicia con espera exponencial, como máximo `maxRestarts` veces en la ventana.
  private async crashed(generation: number, reason: string): Promise<void> {
    if (generation !== this.generation || !this.wanted) return;
    this.generation += 1; // invalida las devoluciones de llamada de este ciclo
    this.clearTimers();
    this.log.info(`[supervisor] caída: ${reason}`);
    await this.killAll();
    const now = Date.now();
    this.restartTimes = this.restartTimes.filter((time) => now - time < this.config.restartWindowMs);
    if (this.restartTimes.length >= this.config.maxRestarts) {
      this.wanted = false;
      this.set("error", CRASH_LOOP_MESSAGE);
      return;
    }
    this.ports = null; // el reinicio elige puertos nuevos: los anteriores pudo ocuparlos otro proceso
    const delay = this.config.backoffBaseMs * 2 ** this.restartTimes.length;
    this.restartTimes.push(now);
    this.set("starting", `El motor se cerró; reiniciando en ${Math.round(delay / 1000)} s (intento ${this.restartTimes.length} de ${this.config.maxRestarts})…`);
    this.restartTimer = setTimeout(() => void this.boot(), delay);
  }
}

// ---------- Singleton del motor gestionado ----------
const KEY = Symbol.for("nexusjutsu.engine.supervisor");

// Mientras el motor gestionado no tenga puertos, los clientes (lib/comfy.ts, app/api/picture, lib/engine/status.ts y
// cualquier módulo nuevo, que deben leer process.env en CADA llamada) apuntan a una dirección que no conecta nunca: así
// no hablan con un ComfyUI ajeno que otro usuario haya levantado en 8188 ni con la nube de Comfy por defecto.
export function lockManagedUrls(): void {
  process.env.COMFYUI_URL = UNASSIGNED_ENGINE_URL;
  process.env.COMFY_BASE_URL = UNASSIGNED_ENGINE_URL;
}

export function managedConfig(paths: EnginePaths = enginePaths()): SupervisorConfig {
  const env: Record<string, string> = { AIOHTTP_NOSENDFILE: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1" };
  const host = ENGINE_HOST;
  return {
    host,
    // Puertos aleatorios en cada arranque (ver randomFreePort); ComfyUI y el proxy no tienen autenticación propia.
    comfyPort: 0,
    proxyPort: 0,
    comfyHealthPath: "/system_stats",
    proxyHealthPath: "/api/v2/health",
    logFile: paths.logFile,
    pidFile: paths.pidFile,
    version: readMarker(paths)?.comfyuiTag ?? COMFYUI_TAG,
    prepare: () => writeExtraModelPaths(paths, readEngineSettings(paths).modelsDir),
    onPorts: (ports) => {
      // lib/comfy.ts lee estas variables en cada llamada: COMFYUI_URL es ComfyUI, COMFY_BASE_URL es el proxy.
      process.env.COMFYUI_URL = `http://${host}:${ports.comfy}`;
      process.env.COMFY_BASE_URL = `http://${host}:${ports.proxy}`;
    },
    onRelease: lockManagedUrls,
    comfy: (ports) => ({
      command: paths.python,
      args: ["-s", paths.comfyMain, "--listen", host, "--port", String(ports.comfy), "--disable-auto-launch", "--extra-model-paths-config", paths.extraModelPaths],
      cwd: paths.portable,
      env,
    }),
    proxy: (ports) => ({
      command: paths.python,
      args: ["-s", paths.proxyLauncher, "run", "--comfyui", `http://${host}:${ports.comfy}`, "--host", host, "--port", String(ports.proxy), "--max-upload-mb", "500"],
      cwd: paths.portable,
      env,
    }),
  };
}

export function getSupervisor(): EngineSupervisor {
  const g = globalThis as unknown as Record<symbol, EngineSupervisor | undefined>;
  return (g[KEY] ??= new EngineSupervisor(managedConfig()));
}
export function peekSupervisor(): EngineSupervisor | null {
  return (globalThis as unknown as Record<symbol, EngineSupervisor | undefined>)[KEY] ?? null;
}

// Si un motor anterior quedó huérfano (cierre brusco), lo detiene antes de arrancar: solo si su puerto aún responde
// como ComfyUI, para no matar un PID reutilizado por otro programa.
export async function reapOrphans(paths: EnginePaths = enginePaths()): Promise<void> {
  if (!existsSync(paths.pidFile)) return;
  try {
    const info = JSON.parse(readFileSync(paths.pidFile, "utf8")) as { comfy?: number; proxy?: number; comfyPort?: number; supervisor?: number };
    if (info.supervisor === process.pid) return;
    if (info.comfyPort && (await healthy(`http://${ENGINE_HOST}:${info.comfyPort}/system_stats`, 1000))) {
      for (const pid of [info.proxy, info.comfy]) {
        if (!pid) continue;
        if (process.platform === "win32") await new Promise<void>((resolve) => spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" }).on("close", () => resolve()));
        else {
          try {
            process.kill(pid, "SIGTERM");
          } catch {
            // ya no existe
          }
        }
      }
    }
  } catch {
    // archivo ilegible: se ignora
  }
  rmSync(paths.pidFile, { force: true });
}

let exitHooked = false;
function hookExit() {
  if (exitHooked) return;
  exitHooked = true;
  const stop = () => {
    const supervisor = peekSupervisor();
    if (supervisor) void supervisor.stop();
  };
  process.once("SIGTERM", () => {
    stop();
    setTimeout(() => process.exit(0), 6000).unref();
  });
  process.once("SIGINT", () => {
    stop();
    setTimeout(() => process.exit(0), 6000).unref();
  });
  // Último recurso síncrono: en Windows, `taskkill` no puede esperar aquí, pero lanzarlo basta.
  process.once("exit", () => {
    const supervisor = peekSupervisor() as unknown as { running?: Running[] } | null;
    for (const { child } of supervisor?.running ?? []) {
      try {
        if (process.platform === "win32" && child.pid) spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore", detached: true }).unref();
        else child.kill("SIGKILL");
      } catch {
        // nada más que hacer
      }
    }
  });
}

// Arranca el motor gestionado si está instalado. Nunca lanza: el arranque de Next no puede depender del motor.
export async function startManagedEngine(paths: EnginePaths = enginePaths()): Promise<void> {
  try {
    if (!isInstalled(paths)) return;
    hookExit();
    await reapOrphans(paths);
    await getSupervisor().start();
  } catch (error) {
    createLogger(paths.logFile).info(`[supervisor] no se pudo arrancar el motor: ${error instanceof Error ? error.message : String(error)}`);
  }
}
