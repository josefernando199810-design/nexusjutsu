import { isAbsolute, join, normalize } from "node:path";
import { PROFILES, REGIONS, type Profile, type Region, type Settings } from "./contracts.ts";
import { readHfToken } from "./models/hf-token.ts";
import { HttpError } from "./http.ts";
import { dataDir, readDoc, writeDoc } from "./store/index.ts";

// Solo lo que el usuario cambia se guarda; dataDir, externalApis y las carpetas por defecto se derivan al leer.
type Stored = Partial<Pick<Settings, "region" | "profile" | "onboardingDone" | "translatePrompts" | "developerMode" | "modelsDir" | "outputsDir">>;

const BOOLEANS = ["onboardingDone", "translatePrompts", "developerMode"] as const;
const PATHS = ["modelsDir", "outputsDir"] as const;
const READ_ONLY = ["dataDir", "externalApis", "schema"] as const;
const IGNORED = ["hasHfToken"] as const; // derivado del almacén de secretos: se acepta al reenviar el objeto entero y se descarta

export function defaultModelsDir() {
  return join(dataDir(), "models");
}

export function defaultOutputsDir() {
  return join(dataDir(), "library");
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
  };
}

export async function getSettings(): Promise<Settings> {
  return withDefaults(await readDoc<Stored>("settings", {}), (await readHfToken(dataDir())) !== null);
}

function validate(patch: unknown, current: Settings): Stored {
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
    } else {
      throw new HttpError(400, `El ajuste ${key} no existe.`);
    }
  }
  return clean;
}

export async function updateSettings(patch: unknown): Promise<Settings> {
  const current = await getSettings();
  const clean = validate(patch, current);
  const stored = { ...(await readDoc<Stored>("settings", {})), ...clean };
  await writeDoc("settings", stored);
  return withDefaults(stored, current.hasHfToken);
}
