import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CRASH_LOOP_MESSAGE, EngineSupervisor, isPortFree, lockManagedUrls, managedConfig, randomFreePort, type Ports, type SupervisorConfig } from "../lib/engine/supervisor.ts";
import { enginePaths } from "../lib/engine/paths.ts";
import { MANAGED_PORT_RANGE, UNASSIGNED_ENGINE_URL } from "../lib/engine/versions.ts";
import { createLogger, tailLog } from "../lib/engine/log.ts";
import { freeMemory } from "../lib/engine/free.ts";
import type { EngineStatus } from "../lib/contracts.ts";

const FAKE = path.join(path.dirname(fileURLToPath(import.meta.url)), "engine-fake.mjs");
let nextBase = 41000 + Math.floor(Math.random() * 10000);
const basePort = () => (nextBase += 10);

function alive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function config(mode: string, extra: Partial<SupervisorConfig> = {}, countFile?: string): { config: SupervisorConfig; dir: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "nexus-sup-"));
  const base = basePort();
  const spec = (role: string) => (ports: Ports) => ({ command: process.execPath, args: [FAKE, "--port", String(role === "comfy" ? ports.comfy : ports.proxy), "--role", role, "--mode", mode, ...(countFile ? ["--count", countFile] : [])] });
  return {
    dir,
    config: {
      host: "127.0.0.1", comfyPort: base, proxyPort: base + 1, comfy: spec("comfy"), proxy: spec("proxy"),
      comfyHealthPath: "/system_stats", proxyHealthPath: "/api/v2/health", logFile: path.join(dir, "logs", "engine.log"), version: "fake-1",
      healthPollMs: 20, watchIntervalMs: 0, backoffBaseMs: 30, startupTimeoutMs: 5000, stopGraceMs: 1500, ...extra,
    },
  };
}

async function waitFor(supervisor: EngineSupervisor, predicate: (status: EngineStatus) => boolean, timeoutMs = 15000): Promise<EngineStatus> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = supervisor.status();
    if (predicate(status)) return status;
    await sleep(25);
  }
  throw new Error(`Tiempo agotado; estado actual: ${JSON.stringify(supervisor.status())}`);
}

test("arranca ComfyUI y el proxy, llega a ready y se detiene sin dejar procesos", async () => {
  const { config: cfg } = config("ok");
  const supervisor = new EngineSupervisor(cfg);
  const seen: string[] = [];
  supervisor.onChange((status) => seen.push(status.state));
  assert.equal(supervisor.status().state, "stopped");
  await supervisor.start();
  const ready = await waitFor(supervisor, (status) => status.state === "ready");
  assert.equal(ready.url, `http://127.0.0.1:${cfg.comfyPort}`);
  assert.equal(ready.version, "fake-1");
  const stats = (await (await fetch(`${ready.url}/system_stats`)).json()) as { pid: number };
  const proxy = (await (await fetch(`http://127.0.0.1:${cfg.proxyPort}/api/v2/health`)).json()) as { pid: number };
  assert.ok(alive(stats.pid) && alive(proxy.pid));
  assert.ok(seen.includes("starting") && seen.indexOf("starting") < seen.indexOf("ready"));
  await supervisor.stop();
  assert.equal(supervisor.status().state, "stopped");
  assert.equal(supervisor.status().url, null);
  await sleep(100);
  assert.ok(!alive(stats.pid) && !alive(proxy.pid), "los procesos deben haber terminado");
  assert.equal(await isPortFree(cfg.comfyPort, "127.0.0.1"), true);
  const log = tailLog(cfg.logFile).join("\n");
  assert.match(log, /estado=ready/);
});

test("si ComfyUI se cae, el supervisor lo reinicia con espera y vuelve a ready", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "nexus-count-"));
  const count = path.join(dir, "launches.txt");
  const { config: cfg } = config("crash-once", {}, count);
  const supervisor = new EngineSupervisor(cfg);
  const messages: string[] = [];
  supervisor.onChange((status) => status.message && messages.push(status.message));
  await supervisor.start();
  // Tras la caída debe pasar por un reinicio anunciado y terminar en ready de nuevo.
  await waitFor(supervisor, () => messages.some((message) => /reiniciando en/.test(message)));
  await waitFor(supervisor, (status) => status.state === "ready" && readFileSync(count, "utf8").split("\n").filter((line) => line === "comfy").length === 2);
  assert.match(messages.find((message) => /reiniciando/.test(message))!, /intento 1 de 3/);
  await supervisor.stop();
});

test("tras 3 reinicios en 10 minutos queda en error con mensaje en español y no reintenta más", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "nexus-count-"));
  const count = path.join(dir, "launches.txt");
  const { config: cfg } = config("crash-always", {}, count);
  const supervisor = new EngineSupervisor(cfg);
  await supervisor.start();
  const status = await waitFor(supervisor, (item) => item.state === "error");
  assert.equal(status.message, CRASH_LOOP_MESSAGE);
  assert.match(status.message!, /engine\.log/);
  await sleep(300);
  assert.equal(supervisor.status().state, "error");
  const launches = readFileSync(count, "utf8").split("\n").filter((line) => line === "comfy").length;
  assert.equal(launches, 4, "1 arranque inicial + 3 reinicios");
  // El usuario puede reintentarlo manualmente.
  await supervisor.stop();
  assert.equal(supervisor.status().state, "stopped");
});

test("un motor que nunca responde cuenta como caída y acaba en error", async () => {
  const { config: cfg } = config("never-ready", { startupTimeoutMs: 250 });
  const supervisor = new EngineSupervisor(cfg);
  await supervisor.start();
  const status = await waitFor(supervisor, (item) => item.state === "error");
  assert.match(status.message!, /bucle|inesperada/);
});

test("la vigilancia detecta un motor colgado (vivo pero sin responder) y lo reinicia", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "nexus-count-"));
  const count = path.join(dir, "launches.txt");
  const { config: cfg } = config("hang", { watchIntervalMs: 100, watchFailures: 2, maxRestarts: 1 }, count);
  const supervisor = new EngineSupervisor(cfg);
  await supervisor.start();
  await waitFor(supervisor, (status) => status.state === "ready");
  await waitFor(supervisor, (status) => status.state === "error" || /reiniciando/.test(status.message ?? ""), 10000);
  await supervisor.stop();
  assert.ok(readFileSync(count, "utf8").split("\n").filter((line) => line === "comfy").length >= 1);
});

test("si el puerto preferido está ocupado por otro programa, elige otro y avisa con onPorts", async () => {
  const { config: cfg } = config("ok");
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(cfg.comfyPort, "127.0.0.1", resolve));
  let announced: Ports | null = null;
  const supervisor = new EngineSupervisor({ ...cfg, onPorts: (ports) => (announced = ports) });
  try {
    await supervisor.start();
    const ready = await waitFor(supervisor, (status) => status.state === "ready");
    assert.ok(announced);
    assert.notEqual((announced as Ports).comfy, cfg.comfyPort);
    assert.equal(ready.url, `http://127.0.0.1:${(announced as Ports).comfy}`);
  } finally {
    await supervisor.stop();
    blocker.close();
  }
});

test("stop() durante el arranque cancela sin dejar el estado en error", async () => {
  const { config: cfg } = config("never-ready", { startupTimeoutMs: 10000 });
  const supervisor = new EngineSupervisor(cfg);
  await supervisor.start();
  await sleep(100);
  await supervisor.stop();
  await sleep(200);
  assert.equal(supervisor.status().state, "stopped");
});

test("el registro rota al superar el tamaño máximo", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "nexus-log-"));
  const file = path.join(dir, "engine.log");
  const log = createLogger(file, 200);
  for (let index = 0; index < 20; index++) log.info(`línea ${index} ${"x".repeat(30)}`);
  assert.ok(existsSync(`${file}.1`));
  assert.ok(tailLog(file, 5).length <= 5);
  assert.match(tailLog(file, 1)[0], /línea 19/);
});

test("freeMemory envía unload_models y free_memory a /free y nunca lanza", async () => {
  let body = "";
  const calls: string[] = [];
  const http = await import("node:http");
  const fake = http.createServer((request, response) => {
    calls.push(`${request.method} ${request.url}`);
    request.on("data", (chunk) => (body += chunk));
    request.on("end", () => response.end("{}"));
  });
  await new Promise<void>((resolve) => fake.listen(0, "127.0.0.1", resolve));
  const { port } = fake.address() as net.AddressInfo;
  assert.equal(await freeMemory(`http://127.0.0.1:${port}/`), true);
  assert.deepEqual(calls, ["POST /free"]);
  assert.deepEqual(JSON.parse(body), { unload_models: true, free_memory: true });
  fake.close();
  assert.equal(await freeMemory(`http://127.0.0.1:${port}`), false, "sin servidor devuelve false, no lanza");
});

test("con puerto preferido 0 elige puertos aleatorios del rango alto, distintos entre sí, y avisa al liberar", async () => {
  const { config: cfg } = config("ok", { comfyPort: 0, proxyPort: 0 });
  let announced: Ports | null = null;
  let released = 0;
  const supervisor = new EngineSupervisor({ ...cfg, onPorts: (ports) => (announced = ports), onRelease: () => (released += 1) });
  try {
    await supervisor.start();
    const ready = await waitFor(supervisor, (status) => status.state === "ready");
    const ports = announced as unknown as Ports;
    for (const port of [ports.comfy, ports.proxy]) assert.ok(port >= MANAGED_PORT_RANGE[0] && port < MANAGED_PORT_RANGE[1], `puerto ${port} fuera del rango`);
    assert.notEqual(ports.comfy, ports.proxy);
    assert.notEqual(ports.comfy, 8188);
    assert.equal(ready.url, `http://127.0.0.1:${ports.comfy}`);
  } finally {
    await supervisor.stop();
  }
  assert.ok(released >= 1, "onRelease se llama al detener");
});

test("randomFreePort no repite un puerto evitado ni uno ocupado", async () => {
  const blocker = net.createServer();
  await new Promise<void>((resolve) => blocker.listen(0, "127.0.0.1", resolve));
  const busy = (blocker.address() as net.AddressInfo).port;
  try {
    // Rango de dos puertos: uno ocupado y otro evitado → no hay ninguno libre.
    await assert.rejects(randomFreePort("127.0.0.1", [busy + 1], [busy, busy + 2]), /ningún puerto/);
    const port = await randomFreePort("127.0.0.1", [], [busy, busy + 2]);
    assert.equal(port, busy + 1);
  } finally {
    blocker.close();
  }
});

test("el motor gestionado usa puertos aleatorios y, sin puertos, los clientes apuntan a una URL que no conecta", async () => {
  const keys = ["COMFYUI_URL", "COMFY_BASE_URL"] as const;
  const previous = keys.map((key) => process.env[key]);
  try {
    const managed = managedConfig(enginePaths(mkdtempSync(path.join(tmpdir(), "nexus-managed-"))));
    assert.equal(managed.comfyPort, 0);
    assert.equal(managed.proxyPort, 0);
    process.env.COMFYUI_URL = "http://127.0.0.1:8188";
    lockManagedUrls();
    assert.equal(process.env.COMFYUI_URL, UNASSIGNED_ENGINE_URL);
    assert.equal(process.env.COMFY_BASE_URL, UNASSIGNED_ENGINE_URL);
    await assert.rejects(fetch(`${UNASSIGNED_ENGINE_URL}/system_stats`));
    managed.onPorts?.({ comfy: 23456, proxy: 34567 });
    assert.equal(process.env.COMFYUI_URL, "http://127.0.0.1:23456");
    assert.equal(process.env.COMFY_BASE_URL, "http://127.0.0.1:34567");
    managed.onRelease?.();
    assert.equal(process.env.COMFYUI_URL, UNASSIGNED_ENGINE_URL);
  } finally {
    keys.forEach((key, index) => (previous[index] === undefined ? delete process.env[key] : (process.env[key] = previous[index])));
  }
});
