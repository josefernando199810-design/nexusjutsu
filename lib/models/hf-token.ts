// Token de acceso de Hugging Face: se guarda solo en local (<dataDir>/db/secrets.json, permisos 0600) y no se devuelve nunca por la API.
import { chmod } from "node:fs/promises";
import path from "node:path";
import { HttpError } from "../http.ts";
import { readJson, writeJsonAtomic } from "./env.ts";

const WHOAMI_URL = "https://huggingface.co/api/whoami-v2";
const TOKEN_RE = /^hf_[A-Za-z0-9]{20,200}$/;

type Secrets = { hfToken?: string };
const secretsFile = (dataDir: string) => path.join(dataDir, "db", "secrets.json");

export async function readHfToken(dataDir: string): Promise<string | null> {
  const token = (await readJson<Secrets>(secretsFile(dataDir), {})).hfToken;
  return typeof token === "string" && TOKEN_RE.test(token) ? token : null;
}

async function writeSecrets(dataDir: string, secrets: Secrets) {
  const file = secretsFile(dataDir);
  await writeJsonAtomic(file, secrets, 0o600);
  await chmod(file, 0o600).catch(() => {}); // en Windows no aplica
}

export async function clearHfToken(dataDir: string): Promise<void> {
  const rest = await readJson<Secrets>(secretsFile(dataDir), {});
  delete rest.hfToken;
  await writeSecrets(dataDir, rest);
}

/** Valida el formato, comprueba el token con Hugging Face y lo guarda. Devuelve el nombre de usuario. */
export async function saveHfToken(dataDir: string, input: unknown): Promise<string> {
  const token = typeof input === "string" ? input.trim() : "";
  if (!token) throw new HttpError(400, "Pega tu token de Hugging Face.");
  if (!TOKEN_RE.test(token)) throw new HttpError(400, "Ese token no tiene el formato de Hugging Face: debe empezar por «hf_» y no llevar espacios. Cópialo de nuevo desde huggingface.co/settings/tokens.");
  let res: Response;
  try {
    res = await fetch(WHOAMI_URL, { headers: { Authorization: `Bearer ${token}`, "User-Agent": "Nexusjutsu" }, redirect: "error", signal: AbortSignal.timeout(15000) });
  } catch {
    throw new HttpError(502, "No se pudo comprobar el token porque no hay conexión con Hugging Face. Revisa tu conexión a internet e inténtalo de nuevo.");
  }
  if (res.status === 401 || res.status === 403) { await res.body?.cancel().catch(() => {}); throw new HttpError(400, "Hugging Face no reconoce ese token: es incorrecto, ha caducado o fue revocado. Crea uno nuevo en huggingface.co/settings/tokens."); }
  if (!res.ok) { await res.body?.cancel().catch(() => {}); throw new HttpError(502, `Hugging Face no pudo comprobar el token (HTTP ${res.status}). Inténtalo de nuevo en unos minutos.`); }
  const data = (await res.json().catch(() => null)) as { name?: unknown } | null;
  const name = typeof data?.name === "string" && data.name ? data.name : null;
  if (!name) throw new HttpError(502, "Hugging Face respondió algo inesperado al comprobar el token. Inténtalo de nuevo.");
  await writeSecrets(dataDir, { ...(await readJson<Secrets>(secretsFile(dataDir), {})), hfToken: token });
  return name;
}
