import type { EngineStatus } from "../contracts.ts";
import { startInstall } from "./install.ts";
import { tailLog } from "./log.ts";
import { enginePaths, isInstalled, isManaged, readEngineSettings } from "./paths.ts";
import { getEngineStatus } from "./status.ts";
import { getSupervisor, peekSupervisor, startManagedEngine } from "./supervisor.ts";

export type EngineResponse = EngineStatus & { log?: string[] };

export class EngineActionError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.status = status;
  }
}

// Estado más el final del registro (últimas 200 líneas) si el modo desarrollador está activo.
export async function engineSnapshot(): Promise<EngineResponse> {
  const status = await getEngineStatus();
  if (!isManaged()) return status;
  const paths = enginePaths();
  return readEngineSettings(paths).developerMode ? { ...status, log: tailLog(paths.logFile, 200) } : status;
}

function requireManaged() {
  if (!isManaged()) throw new EngineActionError("El motor externo no lo gestiona Nexusjutsu: arráncalo o páralo tú (modo desarrollo).");
}
function requireInstalled() {
  if (!isInstalled(enginePaths())) throw new EngineActionError("El motor todavía no está instalado. Instálalo primero.");
}

export async function startEngine(): Promise<EngineResponse> {
  requireManaged();
  requireInstalled();
  await getSupervisor().start();
  return engineSnapshot();
}

export async function stopEngine(): Promise<EngineResponse> {
  requireManaged();
  await peekSupervisor()?.stop();
  return engineSnapshot();
}

export async function restartEngine(): Promise<EngineResponse> {
  requireManaged();
  requireInstalled();
  await getSupervisor().restart();
  return engineSnapshot();
}

export async function installEngineInBackground(): Promise<EngineResponse> {
  requireManaged();
  if (isInstalled(enginePaths())) throw new EngineActionError("El motor ya está instalado.");
  startInstall({}, () => startManagedEngine());
  return engineSnapshot();
}
