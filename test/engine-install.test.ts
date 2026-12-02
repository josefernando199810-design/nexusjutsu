import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DownloadError, downloadResumable, GITHUB_DOWNLOAD_HOSTS, parseDigest, sha256File } from "../lib/engine/download.ts";
import { MODEL_FOLDERS, assertNoLinks, extraModelPathsYaml, extractArchive, installNode, installProxy, proxyPipArgs, resolvePortableAsset, runLogged, sevenZip, writeExtraModelPaths } from "../lib/engine/install.ts";
import { PROXY_LOCK_VERSION, PROXY_REQUIREMENTS_LOCK } from "../lib/engine/proxy-lock.ts";
import { createLogger } from "../lib/engine/log.ts";
import { ENGINE_NODES, FULL_SHA, isPinned, nodeZipUrl, nodesToInstall } from "../lib/engine/nodes.ts";
import { enginePaths, readEngineSettings } from "../lib/engine/paths.ts";
import { COMFYUI_PORTABLE_ASSET, COMFYUI_PORTABLE_SHA256, COMFYUI_TAG, PROXY_VERSION } from "../lib/engine/versions.ts";

const tmp = (name: string) => mkdtempSync(path.join(tmpdir(), `nexus-${name}-`));
const sha = (data: Buffer) => createHash("sha256").update(data).digest("hex");

type Seen = { range: string | null }[];
// Servidor de archivos con soporte de Range; `ignoreRange` imita uno que responde siempre 200; `cutFirst` corta la 1.ª respuesta.
async function fileServer(data: Buffer, options: { ignoreRange?: boolean; cutFirst?: boolean } = {}) {
  const seen: Seen = [];
  let served = 0;
  const server = http.createServer((request, response) => {
    const range = request.headers.range ?? null;
    seen.push({ range });
    const match = range && !options.ignoreRange ? /^bytes=(\d+)-$/.exec(range) : null;
    const start = match ? Number(match[1]) : 0;
    if (match && start >= data.length) {
      response.statusCode = 416;
      response.end();
      return;
    }
    const body = data.subarray(start);
    if (match) {
      response.statusCode = 206;
      response.setHeader("Content-Range", `bytes ${start}-${data.length - 1}/${data.length}`);
    }
    response.setHeader("Content-Length", String(body.length));
    served += 1;
    if (options.cutFirst && served === 1) {
      response.write(body.subarray(0, Math.floor(body.length / 2)));
      setTimeout(() => response.destroy(), 20);
      return;
    }
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/file.bin`;
  return { url, seen, close: () => server.closeAllConnections() ?? server.close() };
}

const payload = Buffer.from(Array.from({ length: 300_000 }, (_, index) => (index * 31 + 7) % 256));

test("parseDigest solo acepta sha256:<64 hex>", () => {
  assert.equal(parseDigest(`sha256:${"A".repeat(64)}`), "a".repeat(64));
  assert.equal(parseDigest("sha1:abc"), null);
  assert.equal(parseDigest("sha256:zz"), null);
  assert.equal(parseDigest(undefined), null);
});

test("descarga completa con verificación SHA-256 correcta y renombrado atómico", async () => {
  const server = await fileServer(payload);
  const dest = path.join(tmp("dl"), "a.bin");
  const progress: number[] = [];
  await downloadResumable(server.url, dest, { expectedSha256: sha(payload), expectedSize: payload.length, onProgress: (done) => progress.push(done) });
  assert.equal(sha(readFileSync(dest)), sha(payload));
  assert.ok(!existsSync(`${dest}.part`));
  assert.equal(progress.at(-1), payload.length);
  server.close();
});

test("una suma SHA-256 incorrecta descarta el archivo y no deja destino", async () => {
  const server = await fileServer(payload);
  const dest = path.join(tmp("dl"), "bad.bin");
  await assert.rejects(downloadResumable(server.url, dest, { expectedSha256: "0".repeat(64), retryDelayMs: 1 }), /SHA-256/);
  assert.ok(!existsSync(dest) && !existsSync(`${dest}.part`));
  server.close();
});

test("reanuda con Range desde un .part existente y el resultado coincide byte a byte", async () => {
  const server = await fileServer(payload);
  const dest = path.join(tmp("dl"), "resume.bin");
  const half = 123_457;
  writeFileSync(`${dest}.part`, payload.subarray(0, half));
  await downloadResumable(server.url, dest, { expectedSha256: sha(payload), expectedSize: payload.length });
  assert.deepEqual(server.seen, [{ range: `bytes=${half}-` }]);
  assert.ok(readFileSync(dest).equals(payload));
  server.close();
});

test("si el servidor ignora Range (200), empieza de cero y el archivo es correcto", async () => {
  const server = await fileServer(payload, { ignoreRange: true });
  const dest = path.join(tmp("dl"), "norange.bin");
  writeFileSync(`${dest}.part`, Buffer.from("basura previa de otro archivo"));
  await downloadResumable(server.url, dest, { expectedSha256: sha(payload) });
  assert.ok(readFileSync(dest).equals(payload));
  server.close();
});

test("un corte de conexión a medias se reintenta reanudando con Range", async () => {
  const server = await fileServer(payload, { cutFirst: true });
  const dest = path.join(tmp("dl"), "cut.bin");
  await downloadResumable(server.url, dest, { expectedSha256: sha(payload), expectedSize: payload.length, retryDelayMs: 10 });
  assert.ok(readFileSync(dest).equals(payload));
  assert.equal(server.seen.length, 2);
  assert.match(server.seen[1].range ?? "", /^bytes=\d+-$/);
  server.close();
});

test("un .part más grande que el tamaño esperado se descarta y se descarga de nuevo", async () => {
  const server = await fileServer(payload);
  const dest = path.join(tmp("dl"), "big.bin");
  writeFileSync(`${dest}.part`, Buffer.concat([payload, Buffer.from("sobra")]));
  await downloadResumable(server.url, dest, { expectedSize: payload.length, expectedSha256: sha(payload) });
  assert.ok(readFileSync(dest).equals(payload));
  server.close();
});

test("sha256File coincide con el resumen de referencia", async () => {
  const file = path.join(tmp("sha"), "x.bin");
  writeFileSync(file, payload);
  assert.equal(await sha256File(file), sha(payload));
  assert.ok(DownloadError.prototype instanceof Error);
});

// ---------- API de GitHub simulada ----------
async function githubServer(assets: object[]) {
  const urls: string[] = [];
  const server = http.createServer((request, response) => {
    urls.push(request.url ?? "");
    response.setHeader("content-type", "application/json");
    if (request.url === `/repos/comfyanonymous/ComfyUI/releases/tags/${COMFYUI_TAG}`) response.end(JSON.stringify({ tag_name: COMFYUI_TAG, assets }));
    else {
      response.statusCode = 404;
      response.end("{}");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, urls, close: () => server.close() };
}

test("resolvePortableAsset lee url, tamaño y digest del asset fijado", async () => {
  const digest = `sha256:${"ab".repeat(32)}`;
  const github = await githubServer([
    { name: "otro.7z", browser_download_url: "http://x/otro", size: 1, digest: `sha256:${"cd".repeat(32)}` },
    { name: COMFYUI_PORTABLE_ASSET, browser_download_url: "http://x/comfy.7z", size: 2_000_000_000, digest },
  ]);
  const asset = await resolvePortableAsset({ apiBase: github.base, pinnedSha256: null });
  assert.deepEqual(asset, { name: COMFYUI_PORTABLE_ASSET, url: "http://x/comfy.7z", size: 2_000_000_000, sha256: "ab".repeat(32) });
  assert.deepEqual(github.urls, [`/repos/comfyanonymous/ComfyUI/releases/tags/${COMFYUI_TAG}`]);
  github.close();
});

test("sin digest en GitHub, o sin el asset, la instalación se niega con un mensaje en español", async () => {
  const noDigest = await githubServer([{ name: COMFYUI_PORTABLE_ASSET, browser_download_url: "http://x/comfy.7z", size: 1 }]);
  await assert.rejects(resolvePortableAsset({ apiBase: noDigest.base, pinnedSha256: null }), /no publicó una suma SHA-256/);
  noDigest.close();
  const noAsset = await githubServer([]);
  await assert.rejects(resolvePortableAsset({ apiBase: noAsset.base, pinnedSha256: null }), /no incluye/);
  await assert.rejects(resolvePortableAsset({ apiBase: noAsset.base, tag: "v0.0.0", pinnedSha256: null }), /HTTP 404/);
  noAsset.close();
});

// ---------- extra_model_paths.yaml ----------
test("extra_model_paths.yaml apunta a la carpeta de modelos con las carpetas estándar", () => {
  const yaml = extraModelPathsYaml("C:\\Datos\\Mis modelos");
  assert.match(yaml, /^nexusjutsu:$/m);
  assert.match(yaml, /^ {2}base_path: "C:\/Datos\/Mis modelos"$/m);
  for (const folder of ["checkpoints", "diffusion_models", "text_encoders", "vae", "loras", "clip_vision", "upscale_models"]) {
    assert.ok(MODEL_FOLDERS.includes(folder as never));
    assert.match(yaml, new RegExp(`^ {2}${folder}: ${folder}/$`, "m"));
  }
});

test("writeExtraModelPaths crea el archivo y las carpetas, y readEngineSettings lee modelsDir de los ajustes", async () => {
  const data = tmp("yaml");
  const paths = enginePaths(data);
  assert.equal(readEngineSettings(paths).modelsDir, path.join(data, "models"), "por defecto <dataDir>/models");
  mkdirSync(path.dirname(paths.settingsFile), { recursive: true });
  const custom = path.join(data, "otros-modelos");
  writeFileSync(paths.settingsFile, JSON.stringify({ modelsDir: custom, developerMode: true, region: "OTHER" }));
  const settings = readEngineSettings(paths);
  assert.deepEqual(settings, { modelsDir: custom, developerMode: true, region: "OTHER" });
  await writeExtraModelPaths(paths, settings.modelsDir);
  assert.ok(existsSync(path.join(custom, "diffusion_models")));
  assert.match(readFileSync(paths.extraModelPaths, "utf8"), new RegExp(custom.replaceAll("\\", "/").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

// ---------- 7-Zip y nodos personalizados ----------
async function makeZip(dir: string, topFolder: string, files: Record<string, string>) {
  const staging = path.join(dir, "staging");
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(staging, topFolder, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  const zip = path.join(dir, "pack.zip");
  const result = await runLogged(await sevenZip(), ["a", "-tzip", zip, path.join(staging, topFolder)]);
  assert.equal(result.code, 0, result.output);
  return zip;
}

test("extractArchive extrae un .zip con 7-Zip incluido (7zip-bin)", async () => {
  const dir = tmp("zip");
  const zip = await makeZip(dir, "repo-abc", { "nodo.py": "print(1)" });
  const out = path.join(dir, "out");
  const percents: number[] = [];
  await extractArchive(zip, out, (percent) => percents.push(percent));
  assert.equal(readFileSync(path.join(out, "repo-abc", "nodo.py"), "utf8"), "print(1)");
  await assert.rejects(extractArchive(path.join(dir, "no-existe.zip"), path.join(dir, "out2")), /No se pudo extraer/);
});

test("installNode descarga el ZIP del commit fijado, copia la subcarpeta y no repite si ya está", async () => {
  const dir = tmp("node");
  const zip = await makeZip(dir, "repo-0123", { "comfyui/__init__.py": "NODE_CLASS_MAPPINGS = {}", "README.md": "x" });
  const data = readFileSync(zip);
  const urls: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    urls.push(String(input));
    return new Response(data, { status: 200, headers: { "content-length": String(data.length) } });
  };
  const paths = enginePaths(path.join(dir, "data"));
  const log = createLogger(paths.logFile);
  const node = { ...ENGINE_NODES[0], id: "PruebaNodo", repo: "dueño/repo", commit: "a".repeat(40), subdir: "comfyui" };
  const first = await installNode(paths, node, log, fakeFetch);
  assert.deepEqual(first, { installed: true, skippedReason: null });
  assert.deepEqual(urls, [`https://codeload.github.com/dueño/repo/zip/${"a".repeat(40)}`]);
  assert.equal(nodeZipUrl(node), urls[0]);
  assert.equal(readFileSync(path.join(paths.customNodes, "PruebaNodo", "__init__.py"), "utf8"), "NODE_CLASS_MAPPINGS = {}");
  const marker = JSON.parse(readFileSync(path.join(paths.customNodes, "PruebaNodo", ".nexusjutsu-node.json"), "utf8"));
  assert.equal(marker.commit, "a".repeat(40));
  const second = await installNode(paths, node, log, fakeFetch);
  assert.equal(second.installed, false);
  assert.equal(urls.length, 1, "no vuelve a descargar un commit ya instalado");
});

test("nodos sin commit completo fijado nunca se instalan, y los heredados dependen de la región", () => {
  for (const node of ENGINE_NODES) {
    if (node.verified) assert.ok(isPinned(node), `${node.id} marcado como verificado sin commit completo`);
    if (node.commit) assert.match(node.commit, FULL_SHA);
    assert.ok(!node.commit || node.commit.length === 40, "los SHA abreviados solo pueden ir en commitHint");
  }
  const allowed = nodesToInstall(true);
  assert.equal(allowed.install.length + allowed.skipped.length, ENGINE_NODES.length);
  assert.ok(allowed.install.every((node) => isPinned(node)));
  const blocked = nodesToInstall(false);
  assert.equal(blocked.install.filter((node) => node.tier === "legacy").length, 0);
  assert.ok(blocked.skipped.some(({ reason }) => /región/.test(reason)));
});

// ---------- Seguridad de descargas e instalación (M4, M5, M6) ----------
test("con lista de hosts, cada salto de redirección se valida y un host ajeno se bloquea sin reintentar", async () => {
  const dir = tmp("hosts");
  const pedidos: string[] = [];
  const fake = (rutas: Record<string, Response | (() => Response)>): typeof fetch => async (input, init) => {
    pedidos.push(String(input));
    assert.equal((init as RequestInit | undefined)?.redirect, "manual", "las redirecciones se siguen a mano");
    const r = rutas[String(input)];
    if (!r) throw new Error(`petición inesperada a ${String(input)}`);
    return typeof r === "function" ? r() : r;
  };
  const redirect = (to: string) => new Response(null, { status: 302, headers: { location: to } });
  const bueno = fake({
    "https://github.com/o/r/releases/download/v1/a.7z": () => redirect("https://release-assets.githubusercontent.com/x/a.7z?sig=1"),
    "https://release-assets.githubusercontent.com/x/a.7z?sig=1": () => new Response(payload, { status: 200, headers: { "content-length": String(payload.length) } }),
  });
  await downloadResumable("https://github.com/o/r/releases/download/v1/a.7z", path.join(dir, "a.7z"), { fetchImpl: bueno, allowedHosts: GITHUB_DOWNLOAD_HOSTS, expectedSha256: sha(payload) });
  assert.equal(sha(readFileSync(path.join(dir, "a.7z"))), sha(payload));

  pedidos.length = 0;
  const malo = fake({ "https://github.com/o/r/releases/download/v1/b.7z": () => redirect("https://evil.example/b.7z") });
  await assert.rejects(downloadResumable("https://github.com/o/r/releases/download/v1/b.7z", path.join(dir, "b.7z"), { fetchImpl: malo, allowedHosts: GITHUB_DOWNLOAD_HOSTS, retryDelayMs: 1 }), /bloqueada.*evil\.example/);
  assert.deepEqual(pedidos, ["https://github.com/o/r/releases/download/v1/b.7z"], "ni se contacta el host ajeno ni se reintenta");

  const http = fake({ "https://github.com/c.7z": () => redirect("http://objects.githubusercontent.com/c.7z") });
  await assert.rejects(downloadResumable("https://github.com/c.7z", path.join(dir, "c.7z"), { fetchImpl: http, allowedHosts: GITHUB_DOWNLOAD_HOSTS, retryDelayMs: 1 }), /bloqueada/, "http sin cifrar tampoco");
  await assert.rejects(downloadResumable("https://githubusercontent.com.evil.example/d", path.join(dir, "d"), { fetchImpl: http, allowedHosts: GITHUB_DOWNLOAD_HOSTS, retryDelayMs: 1 }), /bloqueada/);
  let saltos = 0;
  const bucle: typeof fetch = async () => redirect(`https://github.com/salto-${++saltos}`);
  await assert.rejects(downloadResumable("https://github.com/inicio", path.join(dir, "e"), { fetchImpl: bucle, allowedHosts: GITHUB_DOWNLOAD_HOSTS, attempts: 1 }), /Demasiadas redirecciones/);
});

test("la suma de ComfyUI fijada en el código prevalece sobre la de la API y exige que coincidan", async () => {
  const fijada = "ef".repeat(32);
  const conOtra = await githubServer([{ name: COMFYUI_PORTABLE_ASSET, browser_download_url: "https://github.com/x/comfy.7z", size: 5, digest: `sha256:${"ab".repeat(32)}` }]);
  await assert.rejects(resolvePortableAsset({ apiBase: conOtra.base, pinnedSha256: fijada }), /no coincide/);
  conOtra.close();
  const conLaMisma = await githubServer([{ name: COMFYUI_PORTABLE_ASSET, browser_download_url: "https://github.com/x/comfy.7z", size: 5, digest: `sha256:${fijada}` }]);
  assert.equal((await resolvePortableAsset({ apiBase: conLaMisma.base, pinnedSha256: fijada })).sha256, fijada);
  await assert.rejects(resolvePortableAsset({ apiBase: conLaMisma.base, pinnedSha256: "XYZ" }), /no es válida/);
  conLaMisma.close();
  const sinDigest = await githubServer([{ name: COMFYUI_PORTABLE_ASSET, browser_download_url: "https://github.com/x/comfy.7z", size: 5 }]);
  assert.equal((await resolvePortableAsset({ apiBase: sinDigest.base, pinnedSha256: fijada })).sha256, fijada, "con suma fijada no hace falta el digest de la API");
  sinDigest.close();
  assert.ok(COMFYUI_PORTABLE_SHA256 === null || /^[0-9a-f]{64}$/.test(COMFYUI_PORTABLE_SHA256), "la suma fijada en versions.ts debe ser null o 64 hex en minúsculas");
});

test("assertNoLinks rechaza enlaces simbólicos dentro de lo extraído y acepta un árbol normal", async () => {
  const dir = tmp("links");
  mkdirSync(path.join(dir, "ok", "repo", "sub"), { recursive: true });
  writeFileSync(path.join(dir, "ok", "repo", "sub", "a.py"), "x");
  await assertNoLinks(path.join(dir, "ok"));
  mkdirSync(path.join(dir, "malo", "repo"), { recursive: true });
  symlinkSync(tmpdir(), path.join(dir, "malo", "repo", "fuera"), process.platform === "win32" ? "junction" : "dir");
  await assert.rejects(assertNoLinks(path.join(dir, "malo")), /enlace simbólico/);
});

test("el lock del proxy fija comfy-api-proxy y cada dependencia con versión exacta y hash SHA-256", () => {
  assert.equal(PROXY_LOCK_VERSION, PROXY_VERSION, "regenera lib/engine/proxy-lock.ts con build/generate-proxy-lock.mjs");
  const bloques = PROXY_REQUIREMENTS_LOCK.replace(/\\\n\s*/g, " ").split("\n").map((linea) => linea.trim()).filter((linea) => linea && !linea.startsWith("#"));
  assert.ok(bloques.length >= 5);
  const nombres = new Set<string>();
  for (const bloque of bloques) {
    const [requisito, ...resto] = bloque.split(/\s+/);
    assert.match(requisito, /^[a-z0-9][a-z0-9._-]*==[0-9][^\s;]*$/i, `requisito sin versión exacta: ${requisito}`);
    assert.ok(resto.length > 0 && resto.every((parte) => /^--hash=sha256:[0-9a-f]{64}$/.test(parte)), `${requisito} sin hashes`);
    nombres.add(requisito.split("==")[0].toLowerCase());
  }
  assert.ok(bloques.some((b) => b.startsWith(`comfy-api-proxy==${PROXY_VERSION} `)));
  for (const dependencia of ["aiohttp", "pydantic", "pyyaml"]) assert.ok(nombres.has(dependencia), `falta ${dependencia} en el lock`);
});

test("installProxy instala desde el lock con --require-hashes, --no-deps y solo ruedas", { skip: process.platform === "win32" }, async () => {
  const dir = tmp("proxy");
  const paths = enginePaths(path.join(dir, "data"));
  const registro = path.join(dir, "args.txt");
  mkdirSync(path.dirname(paths.python), { recursive: true });
  writeFileSync(paths.python, `#!/bin/sh\nprintf '%s\\n' "$@" >> '${registro}'\nprintf -- '---\\n' >> '${registro}'\n`);
  chmodSync(paths.python, 0o755);
  mkdirSync(paths.portable, { recursive: true });
  await installProxy(paths, createLogger(paths.logFile));
  const llamadas = readFileSync(registro, "utf8").split("---\n").filter(Boolean).map((bloque) => bloque.trim().split("\n"));
  const pip = llamadas[0];
  assert.deepEqual(pip, proxyPipArgs(paths, path.join(paths.root, "proxy-requirements.lock.txt")));
  for (const opcion of ["--require-hashes", "--no-deps", "--only-binary=:all:", "-r"]) assert.ok(pip.includes(opcion), opcion);
  assert.ok(!pip.some((arg) => /^comfy-api-proxy/.test(arg)), "nada se resuelve fuera del lock");
  assert.equal(readFileSync(path.join(paths.root, "proxy-requirements.lock.txt"), "utf8"), PROXY_REQUIREMENTS_LOCK);
  assert.deepEqual(llamadas[1], ["-s", paths.proxyLauncher, "--apply-patch", paths.proxyPatchCopy]);
});
