// Recuperación de prompts auxiliares (traducción/expansión de prompt, descripción de imagen) como intermedios de texto.
// Clave = sha256(tipo + modelo + sha256(prompt de entrada)). Si el archivo existe y su hash coincide se reutiliza;
// dos peticiones concurrentes con la misma clave comparten una sola promesa.
// Al integrarse: `produce` debe llamar al modelo auxiliar real (Ollama/LLM local); aquí solo se inyecta.
// Sin verificar: con modelos reales.
import { readFile, rm } from "node:fs/promises";
import { resolveInsideReal, sha256Hex, writeFileAtomic } from "./manifiesto.ts";

export type AuxKind = "traduccion" | "expansion" | "descripcion-imagen";
export type AuxRequest = { kind: AuxKind; input: string; model: string };
export type AuxResult = { text: string; reused: boolean; key: string };

const KINDS: readonly string[] = ["traduccion", "expansion", "descripcion-imagen"];

export function auxKey(req: AuxRequest): string {
  if (!KINDS.includes(req.kind)) throw new Error(`Tipo de prompt auxiliar no válido: ${String(req.kind)}`);
  if (!req.model) throw new Error("Falta el modelo del prompt auxiliar.");
  return sha256Hex(JSON.stringify([req.kind, req.model, sha256Hex(req.input)]));
}

export function createAuxPromptStore(dir: string) {
  const inflight = new Map<string, Promise<AuxResult>>();

  async function load(key: string): Promise<string | undefined> {
    // Real (no léxico): un enlace de directorio en aux/ no puede llevar lecturas ni borrados fuera del trabajo.
    const path = await resolveInsideReal(dir, `aux/${key}.json`);
    try {
      const data = JSON.parse(await readFile(path, "utf8")) as { text?: unknown; textSha256?: unknown; key?: unknown };
      if (typeof data.text === "string" && data.key === key && data.textSha256 === sha256Hex(data.text)) return data.text;
    } catch { /* ausente o dañado: se regenera */ }
    await rm(path, { force: true }).catch(() => {});
    return undefined;
  }

  async function get(req: AuxRequest, produce: () => Promise<string>): Promise<AuxResult> {
    const key = auxKey(req);
    const pending = inflight.get(key);
    if (pending) return pending;
    const run = (async (): Promise<AuxResult> => {
      const cached = await load(key);
      if (cached !== undefined) return { text: cached, reused: true, key };
      const text = await produce();
      if (typeof text !== "string" || text.trim() === "") throw new Error("El modelo auxiliar devolvió un texto vacío.");
      const record = { key, kind: req.kind, model: req.model, inputSha256: sha256Hex(req.input), text, textSha256: sha256Hex(text) };
      await writeFileAtomic(await resolveInsideReal(dir, `aux/${key}.json`), JSON.stringify(record, null, 2));
      return { text, reused: false, key };
    })().finally(() => { inflight.delete(key); });
    inflight.set(key, run);
    return run;
  }

  return { get };
}
