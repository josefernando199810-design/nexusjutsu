import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export class DownloadError extends Error {}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

// El campo `digest` de la API de GitHub llega como "sha256:<hex>".
export function parseDigest(digest: unknown): string | null {
  if (typeof digest !== "string") return null;
  const match = /^sha256:([0-9a-f]{64})$/i.exec(digest.trim());
  return match ? match[1].toLowerCase() : null;
}

// Hosts desde los que GitHub sirve los paquetes del motor (releases y ZIP de commits). Toda redirección se comprueba.
export const GITHUB_DOWNLOAD_HOSTS = ["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com", "codeload.github.com"] as const;
const MAX_REDIRECTS = 10;

export type DownloadOptions = {
  fetchImpl?: typeof fetch;
  expectedSize?: number | null;
  expectedSha256?: string | null; // se verifica sobre el .part ANTES del renombrado final
  onProgress?: (done: number, total: number | null) => void;
  signal?: AbortSignal;
  attempts?: number;
  retryDelayMs?: number;
  // Si se indica, la URL inicial y cada salto de redirección deben ser https y de uno de estos hosts exactos.
  allowedHosts?: readonly string[];
};

function checkHost(url: string, allowed: readonly string[]) {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new DownloadError("La dirección de descarga no es válida.");
  }
  if (parsed.protocol !== "https:" || !allowed.includes(parsed.hostname.toLowerCase())) {
    throw new DownloadError(`Descarga bloqueada: ${parsed.host} no es un servidor de descargas permitido.`);
  }
}

// Con lista de hosts, las redirecciones se siguen a mano para validar cada salto (fetch con redirect:"follow" no deja).
async function fetchChecked(doFetch: typeof fetch, url: string, init: RequestInit, allowed: readonly string[] | undefined): Promise<Response> {
  if (!allowed) return doFetch(url, { ...init, redirect: "follow" });
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    checkHost(current, allowed);
    const response = await doFetch(current, { ...init, redirect: "manual" });
    const location = response.headers.get("location");
    if (response.status < 300 || response.status >= 400 || !location) return response;
    await response.body?.cancel().catch(() => undefined);
    current = new URL(location, current).toString();
  }
  throw new DownloadError("Demasiadas redirecciones al descargar.");
}

async function sizeOf(file: string): Promise<number> {
  try {
    return (await stat(file)).size;
  } catch {
    return 0;
  }
}

// Descarga reanudable: escribe en <destino>.part, continúa con `Range` si ya existe, verifica el SHA-256 y renombra
// de forma atómica. Si el servidor ignora Range (200), empieza de cero. Un corte de red reintenta reanudando.
export async function downloadResumable(url: string, dest: string, options: DownloadOptions = {}): Promise<void> {
  const doFetch = options.fetchImpl ?? fetch;
  const part = `${dest}.part`;
  const attempts = options.attempts ?? 4;
  await mkdir(path.dirname(dest), { recursive: true });
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      let have = await sizeOf(part);
      const expected = options.expectedSize ?? null;
      if (expected !== null && have > expected) {
        await rm(part, { force: true });
        have = 0;
      }
      let total = expected;
      if (expected === null || have < expected) {
        const response = await fetchChecked(doFetch, url, { headers: have > 0 ? { Range: `bytes=${have}-` } : {}, signal: options.signal }, options.allowedHosts);
        if (response.status === 416) {
          // Rango no satisfacible: el .part ya estaba completo o no sirve; se vuelve a empezar si no coincide.
          if (expected === null || have !== expected) {
            await rm(part, { force: true });
            throw new DownloadError("El servidor rechazó reanudar la descarga; se reintenta desde cero.");
          }
        } else if (response.status === 200 || response.status === 206) {
          let resumed = response.status === 206;
          if (resumed) {
            const range = /^bytes (\d+)-\d+\/(\d+|\*)$/.exec(response.headers.get("content-range") ?? "");
            if (!range || Number(range[1]) !== have) resumed = false;
            else if (range[2] !== "*") total = Number(range[2]);
          }
          if (!resumed) {
            if (response.status === 206) throw new DownloadError("Respuesta de reanudación inconsistente.");
            have = 0; // 200: el servidor envía el archivo entero
            const length = Number(response.headers.get("content-length"));
            if (Number.isFinite(length) && length > 0) total = length;
          }
          if (!response.body) throw new DownloadError("La respuesta de descarga no tiene contenido.");
          const out = createWriteStream(part, { flags: resumed ? "a" : "w" });
          let done = have;
          try {
            for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
              if (!out.write(chunk)) await new Promise<void>((resolve) => out.once("drain", resolve));
              done += chunk.byteLength;
              options.onProgress?.(done, total);
            }
          } finally {
            await new Promise<void>((resolve) => out.end(resolve));
          }
        } else {
          throw new DownloadError(`El servidor respondió ${response.status} al descargar.`);
        }
      }
      const finalSize = await sizeOf(part);
      if (total !== null && finalSize !== total) throw new DownloadError(`Descarga incompleta (${finalSize} de ${total} bytes).`);
      if (options.expectedSha256) {
        const actual = await sha256File(part);
        if (actual !== options.expectedSha256.toLowerCase()) {
          await rm(part, { force: true });
          throw new DownloadError("La suma SHA-256 de lo descargado no coincide con la publicada; el archivo se descartó.");
        }
      }
      await rename(part, dest);
      return;
    } catch (error) {
      lastError = error;
      // Una suma incorrecta o un host no permitido no se arreglan reintentando.
      if (error instanceof DownloadError && /SHA-256|bloqueada/.test(error.message)) throw error;
      if (options.signal?.aborted || attempt === attempts) break;
      await sleep((options.retryDelayMs ?? 1000) * attempt);
    }
  }
  throw lastError instanceof Error ? lastError : new DownloadError("La descarga falló.");
}
