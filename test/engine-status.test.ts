import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { engineSnapshot, startEngine, EngineActionError } from "../lib/engine/actions.ts";
import { getEngineStatus } from "../lib/engine/status.ts";
import { enginePaths } from "../lib/engine/paths.ts";
import { createLogger } from "../lib/engine/log.ts";

const KEYS = ["NEXUSJUTSU_MANAGED_ENGINE", "NEXUSJUTSU_DATA_DIR", "COMFYUI_URL"] as const;
async function withEnv(values: Partial<Record<(typeof KEYS)[number], string>>, run: () => Promise<void>) {
  const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, values);
  try {
    await run();
  } finally {
    for (const key of KEYS) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
}

test("sin NEXUSJUTSU_MANAGED_ENGINE el estado es external si ComfyUI responde y stopped si no", async () => {
  const server = http.createServer((_request, response) => response.end(JSON.stringify({ system: { comfyui_version: "0.41.2" } })));
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  await withEnv({ COMFYUI_URL: url }, async () => {
    assert.deepEqual(await getEngineStatus(), { state: "external", message: `Usando un ComfyUI externo en ${url}.`, version: "0.41.2", url });
  });
  server.closeAllConnections();
  server.close();
  await withEnv({ COMFYUI_URL: url }, async () => {
    const status = await getEngineStatus();
    assert.equal(status.state, "stopped"); // sin respuesta no se presenta como conectado
    assert.match(status.message!, /No se puede conectar/);
  });
});

test("con motor gestionado y sin instalar el estado es not-installed y start se rechaza en español", async () => {
  const data = mkdtempSync(path.join(tmpdir(), "nexus-status-"));
  await withEnv({ NEXUSJUTSU_MANAGED_ENGINE: "1", NEXUSJUTSU_DATA_DIR: data }, async () => {
    const status = await getEngineStatus();
    assert.equal(status.state, "not-installed");
    assert.match(status.message!, /todavía no está instalado/);
    await assert.rejects(startEngine(), (error) => error instanceof EngineActionError && /Instálalo primero/.test(error.message));
  });
});

test("en modo externo las acciones de control se rechazan y el registro solo se adjunta en modo desarrollador", async () => {
  await withEnv({}, async () => {
    await assert.rejects(startEngine(), /externo/);
  });
  const data = mkdtempSync(path.join(tmpdir(), "nexus-status-"));
  const paths = enginePaths(data);
  createLogger(paths.logFile).info("línea de prueba");
  await withEnv({ NEXUSJUTSU_MANAGED_ENGINE: "1", NEXUSJUTSU_DATA_DIR: data }, async () => {
    assert.equal("log" in (await engineSnapshot()), false);
    mkdirSync(path.dirname(paths.settingsFile), { recursive: true });
    writeFileSync(paths.settingsFile, JSON.stringify({ developerMode: true }));
    const snapshot = await engineSnapshot();
    assert.match(snapshot.log?.at(-1) ?? "", /línea de prueba/);
  });
});
