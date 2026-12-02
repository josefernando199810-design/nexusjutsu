import { isAbsolute, join, normalize } from "node:path";
import { PROFILES, REGIONS, type GuestLimits, type GuestSettings, type Profile, type Region, type RemoteAccess, type RemoteAccessStatus, type Settings } from "./contracts.ts";
import { readHfToken } from "./models/hf-token.ts";
import { primaryAdmin } from "./auth/users.ts";
import { HttpError } from "./http.ts";
import { dataDir, readDoc, writeDoc } from "./store/index.ts";

// Solo lo que el usuario cambia se guarda; dataDir, externalApis y las carpetas por defecto se derivan al leer.
type Stored = Partial<Pick<Settings, "region" | "profile" | "onboardingDone" | "translatePrompts" | "developerMode" | "modelsDir" | "outputsDir" | "remoteAccess" | "guestLimits">>;

export const DEFAULT_REMOTE_PORT = 47860;
export const DEFAULT_GUEST_LIMITS: GuestLimits = { maxQueued: 10, maxDurationSec: null, maxLongSidePx: null, maxSteps: null, maxUploadMB: 200, maxStorageGB: null };

// Límites para invitados (fase 7): enteros dentro de un rango razonable; null = sin límite (salvo maxQueued, siempre fijo).
const LIMIT_RANGES = {
  maxQueued: { min: 1, max: 100, nullable: false, text: "El máximo de trabajos en la cola debe ser un número entero entre 1 y 100." },
  maxDurationSec: { min: 1, max: 3600, nullable: true, text: "La duración máxima debe ser un número entero de segundos entre 1 y 3600, o vacía (sin límite)." },
  maxLongSidePx: { min: 64, max: 16384, nullable: true, text: "El lado largo máximo debe ser un número entero de píxeles entre 64 y 16384, o vacío (sin límite)." },
  maxSteps: { min: 1, max: 1000, nullable: true, text: "Los pasos máximos deben ser un número entero entre 1 y 1000, o vacíos (sin límite)." },
  // Como mucho el tope general de las subidas (MAX_UPLOAD_BYTES, 512 MB).
  maxUploadMB: { min: 1, max: 512, nullable: false, text: "El tamaño máximo de una subida debe ser un número entero de MB entre 1 y 512." },
  maxStorageGB: { min: 0.001, max: 100_000, nullable: true, decimals: true, text: "El almacenamiento máximo debe ser un número de GB entre 0,001 y 100000, o vacío (sin límite)." },
} as const;
type LimitKey = keyof typeof LIMIT_RANGES;
const validLimit = (key: LimitKey, value: unknown) => {
  const range: { min: number; max: number; nullable: boolean; decimals?: boolean } = LIMIT_RANGES[key];
  if (value === null) return range.nullable;
  return typeof value === "number" && Number.isFinite(value) && (range.decimals || Number.isInteger(value)) && value >= range.min && value <= range.max;
};

/** Lo guardado, tolerante: un valor dañado vuelve al predeterminado. */
function guestLimitsOf(value: unknown): GuestLimits {
  const stored = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const limits = { ...DEFAULT_GUEST_LIMITS };
  for (const key of Object.keys(LIMIT_RANGES) as LimitKey[]) {
    if (key in stored && validLimit(key, stored[key])) (limits as Record<LimitKey, number | null>)[key] = stored[key] as number | null;
  }
  return limits;
}

const BOOLEANS = ["onboardingDone", "translatePrompts", "developerMode"] as const;
const PATHS = ["modelsDir", "outputsDir"] as const;
const READ_ONLY = ["dataDir", "externalApis", "schema"] as const;
const IGNORED = ["hasHfToken", "remoteAccessStatus"] as const; // derivado del almacén de secretos: se acepta al reenviar el objeto entero y se descarta

export function defaultModelsDir() {
  return join(dataDir(), "models");
}

export function defaultOutputsDir() {
  return join(dataDir(), "library");
}

function remoteOf(value: unknown): RemoteAccess {
  const r = value && typeof value === "object" ? (value as Partial<RemoteAccess>) : {};
  const port = validPort(r.port) ? r.port : DEFAULT_REMOTE_PORT;
  return { enabled: r.enabled === true, port };
}

function validPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1024 && value <= 65535;
}

/** Estado efectivo del acceso remoto según lo que Electron pasó al servidor (NEXUSJUTSU_PORT y NEXUSJUTSU_REMOTE). */
export function remoteStatus(remote: RemoteAccess, env: Record<string, string | undefined> = process.env): RemoteAccessStatus {
  const parsed = Number(env.NEXUSJUTSU_PORT);
  const activePort = Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  if (activePort === null) return { activePort, matches: false, restartNeeded: false, portBusy: false };
  const fixed = env.NEXUSJUTSU_REMOTE === "fijo";
  const matches = remote.enabled ? fixed && activePort === remote.port : !fixed;
  return { activePort, matches, restartNeeded: !matches, portBusy: remote.enabled && env.NEXUSJUTSU_REMOTE === "ocupado" };
}

function withDefaults(stored: Stored, hasHfToken = false): Settings {
  return {
    schema: 1,
    region: REGIONS.includes(stored.region as Region) ? stored.region! : "US",
    onboardingDone: stored.onboardingDone === true,
    profile: PROFILES.includes(stored.profile as Profile) ? stored.profile! : "auto",
    dataDir: dataDir(),
    modelsDir: typeof stored.modelsDir === "string" && isAbsolute(stored.modelsDir) ? stored.modelsDir : defaultModelsDir(),
    outputsDir: typeof stored.outputsDir === "string" && isAbsolute(stored.outputsDir) ? stored.outputsDir : defaultOutputsDir(),
    translatePrompts: stored.translatePrompts !== false,
    developerMode: stored.developerMode === true,
    hasHfToken,
    externalApis: false,
    remoteAccess: remoteOf(stored.remoteAccess),
    remoteAccessStatus: remoteStatus(remoteOf(stored.remoteAccess)),
    guestLimits: guestLimitsOf(stored.guestLimits),
  };
}

export async function getSettings(): Promise<Settings> {
  return withDefaults(await readDoc<Stored>("settings", {}), (await readHfToken(dataDir())) !== null);
}

/**
 * Lo que ve un invitado de los ajustes: lo que usan sus páginas (perfil y región) y sus límites, para saber a qué atenerse.
 * Nada de carpetas del equipo, acceso remoto ni si hay token de Hugging Face.
 */
export function guestView(settings: Settings): GuestSettings {
  const { schema, region, profile, translatePrompts, externalApis, guestLimits } = settings;
  return { schema, region, profile, translatePrompts, externalApis, guestLimits };
}

async function validate(patch: unknown, current: Settings): Promise<Stored> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new HttpError(400, "Envía los ajustes como un objeto JSON.");
  const input = patch as Record<string, unknown>;
  const clean: Stored = {};
  for (const [key, value] of Object.entries(input)) {
    if ((IGNORED as readonly string[]).includes(key)) continue;
    if ((READ_ONLY as readonly string[]).includes(key)) {
      // Reenviar el valor actual (la interfaz devuelve el objeto entero) es inofensivo; cambiarlo, no.
      if (value !== (current as Record<string, unknown>)[key]) throw new HttpError(400, `El ajuste ${key} no se puede modificar.`);
    } else if (key === "region") {
      if (!REGIONS.includes(value as Region)) throw new HttpError(400, `Elige una región válida: ${REGIONS.join(", ")}.`);
      clean.region = value as Region;
    } else if (key === "profile") {
      if (!PROFILES.includes(value as Profile)) throw new HttpError(400, `Elige un perfil válido: ${PROFILES.join(", ")}.`);
      clean.profile = value as Profile;
    } else if ((BOOLEANS as readonly string[]).includes(key)) {
      if (typeof value !== "boolean") throw new HttpError(400, `El ajuste ${key} debe ser verdadero o falso.`);
      clean[key as (typeof BOOLEANS)[number]] = value;
    } else if ((PATHS as readonly string[]).includes(key)) {
      if (typeof value !== "string" || !value.trim() || !isAbsolute(value.trim())) throw new HttpError(400, `El ajuste ${key} debe ser una ruta absoluta.`);
      clean[key as (typeof PATHS)[number]] = normalize(value.trim());
    } else if (key === "remoteAccess") {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "El ajuste remoteAccess debe ser un objeto con enabled y port.");
      const { enabled, port } = value as Record<string, unknown>;
      if (typeof enabled !== "boolean") throw new HttpError(400, "El ajuste remoteAccess.enabled debe ser verdadero o falso.");
      if (!validPort(port)) throw new HttpError(400, "El puerto debe ser un número entero entre 1024 y 65535.");
      if (enabled && !current.remoteAccess.enabled && !(await primaryAdmin())) throw new HttpError(400, "Crea primero tu cuenta de administrador en Usuarios.");
      clean.remoteAccess = { enabled, port };
    } else if (key === "guestLimits") {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "El ajuste guestLimits debe ser un objeto.");
      const limits = { ...current.guestLimits };
      for (const [name, limit] of Object.entries(value as Record<string, unknown>)) {
        if (!(name in LIMIT_RANGES)) throw new HttpError(400, `El límite ${name} no existe.`);
        if (!validLimit(name as LimitKey, limit)) throw new HttpError(400, LIMIT_RANGES[name as LimitKey].text);
        (limits as Record<LimitKey, number | null>)[name as LimitKey] = limit as number | null;
      }
      clean.guestLimits = limits;
    } else {
      throw new HttpError(400, `El ajuste ${key} no existe.`);
    }
  }
  return clean;
}

export async function updateSettings(patch: unknown): Promise<Settings> {
  const current = await getSettings();
  const clean = await validate(patch, current);
  const stored = { ...(await readDoc<Stored>("settings", {})), ...clean };
  await writeDoc("settings", stored);
  return withDefaults(stored, current.hasHfToken);
}
