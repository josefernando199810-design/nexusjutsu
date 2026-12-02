// Utilidades de las pruebas del administrador de modelos: contenido determinista, servidor HTTP local y entorno de prueba.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { HardwareInfo, Region } from "../lib/contracts.ts";
import { createContext, type ModelsContext } from "../lib/models/context.ts";
import { defaultEnv, loadCatalog, type ModelsEnv } from "../lib/models/env.ts";

export function content(name: string, size: number): Buffer {
  const b = Buffer.alloc(size);
  let x = [...name].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
  for (let i = 0; i < size; i++) { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; b[i] = x >>> 24; }
  return b;
}

export type ServerOptions = {
  range: boolean; // admite Range
  gateAfter: Map<string, number>; // tras N bytes, la respuesta espera a release()
  corrupt: Set<string>; // sirve bytes alterados (mismo tamaño)
  dropOnce: Set<string>; // corta la conexión a mitad la primera vez
  fail503: Set<string>; // responde siempre 503
  deny: Map<string, number>; // responde siempre con ese código (401/403) si no llega un Authorization
  sizes: Map<string, number>;
};
export type TestServer = ReturnType<typeof startServer> extends Promise<infer T> ? T : never;

export async function startServer(sizes: Record<string, number>) {
  const opts: ServerOptions = { range: true, gateAfter: new Map(), corrupt: new Set(), dropOnce: new Set(), fail503: new Set(), deny: new Map(), sizes: new Map(Object.entries(sizes)) };
  const requests: { path: string; range: string | null; ifRange: string | null; auth: string | null; host: string }[] = [];
  let release: (() => void) | null = null;
  let gate = new Promise<void>((r) => { release = r; });
  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    const range = (req.headers.range as string | undefined) ?? null;
    requests.push({ path: url.pathname, range, ifRange: (req.headers["if-range"] as string | undefined) ?? null, auth: req.headers.authorization ?? null, host: String(req.headers.host).replace(/:\d+$/, "") });
    if (url.pathname === "/redir-bad") { res.writeHead(302, { Location: `http://localhost:${port}/files/shared-vae.bin` }).end(); return; }
    if (url.pathname === "/redir-ok") { res.writeHead(302, { Location: `http://127.0.0.1:${port}/files/${url.searchParams.get("to")}` }).end(); return; }
    const name = url.pathname.replace("/files/", "");
    const size = opts.sizes.get(name);
    if (!url.pathname.startsWith("/files/") || size === undefined) { res.writeHead(404).end(); return; }
    const denied = opts.deny.get(name);
    if (denied && !req.headers.authorization) { res.writeHead(denied).end(); return; }
    if (opts.fail503.has(name)) { res.writeHead(503).end(); return; }
    let data = content(name, size);
    if (opts.corrupt.has(name)) { data = Buffer.from(data); data[0] ^= 0xff; }
    const etag = `"etag-${name}"`;
    let start = 0;
    const m = opts.range && range ? /^bytes=(\d+)-/.exec(range) : null;
    const ifRange = req.headers["if-range"];
    if (m && (!ifRange || ifRange === etag)) start = Number(m[1]);
    if (start >= size) { res.writeHead(416, { "Content-Range": `bytes */${size}` }).end(); return; }
    const headers: Record<string, string | number> = { ETag: etag, "Content-Length": size - start, "Content-Type": "application/octet-stream" };
    if (start > 0) { headers["Content-Range"] = `bytes ${start}-${size - 1}/${size}`; res.writeHead(206, headers); } else res.writeHead(200, headers);
    const body = data.subarray(start);
    const gateAt = opts.gateAfter.get(name);
    const dropAt = opts.dropOnce.has(name) && start === 0 ? Math.floor(body.length / 2) : null;
    const step = 20000;
    let gated = false;
    for (let i = 0; i < body.length; i += step) {
      if (res.destroyed) return;
      if (dropAt !== null && i >= dropAt) { opts.dropOnce.delete(name); res.destroy(); return; }
      if (gateAt !== undefined && start === 0 && !gated && i >= gateAt) { gated = true; await gate; }
      if (res.destroyed) return;
      res.write(body.subarray(i, i + step));
      await new Promise((r) => setImmediate(r));
    }
    res.end();
  };
  const server: Server = createServer((req, res) => { handler(req, res).catch(() => res.destroy()); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as AddressInfo).port;
  return {
    port, opts, requests,
    count: (name: string) => requests.filter((r) => r.path === `/files/${name}`).length,
    release: () => { release?.(); gate = new Promise<void>((r) => { release = r; }); },
    close: () => { server.closeAllConnections(); return new Promise<void>((r) => server.close(() => r())); },
  };
}

export const FIXTURE = new URL("./fixtures/catalog.fixture.json", import.meta.url);

export type Sandbox = { ctx: ModelsContext; dir: string; modelsDir: string; catalogFile: string; server: Awaited<ReturnType<typeof startServer>>; env: ModelsEnv; region: { value: Region }; hardware: { value: HardwareInfo | null } };

/** Prepara una carpeta de datos temporal, el servidor local y un contexto cuyo catálogo apunta a él. */
export async function sandbox(env: Partial<ModelsEnv> = {}): Promise<Sandbox> {
  const dir = await mkdtemp(path.join(tmpdir(), "nexusjutsu-models-"));
  const raw = (await readFile(FIXTURE, "utf8"));
  const sizes: Record<string, number> = {};
  for (const m of JSON.parse(raw) as { files: { filename: string; sizeBytes: number }[] }[]) for (const f of m.files) sizes[path.posix.basename(f.filename)] = f.sizeBytes;
  const server = await startServer(sizes);
  const catalogFile = path.join(dir, "catalog.json");
  await writeFile(catalogFile, raw.replaceAll("{{PORT}}", String(server.port)));
  const modelsDir = path.join(dir, "models");
  const region = { value: "OTHER" as Region };
  const hardware = { value: null as HardwareInfo | null };
  const full = defaultEnv({
    dataDir: path.join(dir, "data"),
    getModelsDir: async () => modelsDir,
    getRegion: async () => region.value,
    getHardware: async () => hardware.value,
    getCatalog: () => loadCatalog(catalogFile),
    isUrlAllowed: (u) => u.protocol === "http:" && u.hostname === "127.0.0.1",
    isTokenHost: (u) => u.hostname === "127.0.0.1", // "localhost" hace de CDN/otro host: nunca recibe el token
    getHfToken: async () => null,
    retryDelaysMs: [5, 5, 5],
    spaceMarginBytes: 1000,
    ...env,
  });
  return { ctx: createContext(full), dir, modelsDir, catalogFile, server, env: full, region, hardware };
}

export async function waitFor(cond: () => boolean | Promise<boolean>, what = "condición", ms = 8000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await cond()) return; await new Promise((r) => setTimeout(r, 10)); }
  throw new Error(`Tiempo agotado esperando: ${what}`);
}

export const gpu = (vramMB: number | null, vendor: "nvidia" | "amd" = "nvidia") => ({ name: "GPU de prueba", vendor, vramTotalMB: vramMB, driver: null, cudaVersion: null, computeCapability: null });
export const hw = (gpus: ReturnType<typeof gpu>[], ramMB: number): HardwareInfo => ({
  detectedAt: "2026-12-02T00:00:00Z", os: { platform: "win32", release: "10", name: "Windows", arch: "x64" }, cpu: { model: "CPU", cores: 8, threads: 16 }, ramMB, gpus, disks: [], warnings: [],
});
