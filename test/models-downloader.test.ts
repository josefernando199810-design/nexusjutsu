import assert from "node:assert/strict";
import test from "node:test";
import { mkdir, readFile, readdir, stat, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import { createContext } from "../lib/models/context.ts";
import { DAMAGED_MESSAGE } from "../lib/models/downloader.ts";
import { installState, isModelInstalled, repair, uninstall, verify } from "../lib/models/state.ts";
import { content, sandbox, waitFor } from "./models-helpers.ts";

const exists = (p: string) => stat(p).then(() => true, () => false);
const model = (sb: Awaited<ReturnType<typeof sandbox>>, id: string) => sb.env.getCatalog().find((m) => m.id === id)!;

test("descarga completa con hash correcto: instala, borra el .part y guarda estado y hashes", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const a = model(sb, "tiny-a");
  assert.equal(await installState(a, sb.ctx), "not-installed");
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.idle();
  const info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "done");
  assert.equal(info?.downloadedBytes, 1_000_000);
  assert.deepEqual(await readFile(path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin")), content("tiny-a.bin", 700000));
  assert.equal(await exists(path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin.part")), false);
  assert.equal(await installState(a, sb.ctx), "installed");
  assert.equal(await isModelInstalled("tiny-a", sb.ctx), true);
  assert.ok(await exists(path.join(sb.env.dataDir, "db", "hashes.json")));
});

test("hash incorrecto: error en español y sin archivo final ni .part", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.corrupt.add("tiny-a.bin");
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  const info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "failed");
  assert.equal(info?.error, DAMAGED_MESSAGE);
  const dir = path.join(sb.modelsDir, "diffusion_models");
  assert.deepEqual(await readdir(dir).catch(() => []), []);
  assert.equal(await installState(model(sb, "tiny-a"), sb.ctx), "not-installed");
});

test("pausa y reanudación con Range e If-Range; el resultado es idéntico", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.gateAfter.set("tiny-a.bin", 200000);
  const a = model(sb, "tiny-a");
  await sb.ctx.manager.start(a);
  const part = path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin.part");
  await waitFor(async () => (await stat(part).catch(() => null))?.size! >= 200000, "mitad del archivo");
  await sb.ctx.manager.pause("tiny-a");
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "paused");
  assert.equal(await installState(a, sb.ctx), "paused");
  const partial = (await stat(part)).size;
  assert.ok(partial > 0 && partial < 700000);

  sb.server.release();
  await sb.ctx.manager.resume("tiny-a");
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "done");
  const resumed = sb.server.requests.filter((r) => r.path === "/files/tiny-a.bin" && r.range);
  assert.equal(resumed.length, 1);
  assert.match(resumed[0].range!, /^bytes=\d+-$/);
  assert.equal(resumed[0].ifRange, '"etag-tiny-a.bin"');
  assert.deepEqual(await readFile(path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin")), content("tiny-a.bin", 700000));
});

test("servidor sin Range: se reinicia desde cero y termina bien", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.range = false;
  const dest = path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin");
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(`${dest}.part`, content("tiny-a.bin", 700000).subarray(0, 100000)); // .part previo
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "done");
  assert.ok(sb.server.requests.some((r) => r.path === "/files/tiny-a.bin" && r.range)); // lo intentó
  assert.deepEqual(await readFile(dest), content("tiny-a.bin", 700000));
});

test("un .part de otro contenido se detecta por el hash y no deja archivo dañado", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const dest = path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin");
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(`${dest}.part`, Buffer.alloc(100000, 7)); // basura previa
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  const info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "failed");
  assert.equal(info?.error, DAMAGED_MESSAGE);
  assert.equal(await exists(dest), false);
  assert.equal(await exists(`${dest}.part`), false);
  // Al reintentar parte de cero y funciona.
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "done");
});

test("reintento automático tras cortarse la conexión", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.dropOnce.add("tiny-a.bin");
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "done");
  assert.equal(sb.server.count("tiny-a.bin"), 2);
});

test("tras agotar los reintentos queda en error con mensaje en español", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.fail503.add("tiny-a.bin");
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  const info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "failed");
  assert.match(info!.error!, /No se pudo descargar tiny-a\.bin tras 4 intentos: El servidor rechazó la descarga de tiny-a\.bin \(HTTP 503\)/);
});

test("deduplicación: el archivo compartido se descarga una sola vez y uno ya existente se omite", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.start(model(sb, "tiny-b"));
  await sb.ctx.manager.idle();
  assert.equal(sb.server.count("shared-vae.bin"), 1);
  assert.equal((await sb.ctx.manager.get("tiny-b"))?.state, "done");
  assert.equal(await installState(model(sb, "tiny-b"), sb.ctx), "installed");

  // Archivo ya presente con tamaño y hash correctos (sin caché): no se pide al servidor.
  const sb2 = await sandbox();
  t.after(() => sb2.server.close());
  const dest = path.join(sb2.modelsDir, "diffusion_models", "tiny-a.bin");
  await mkdir(path.dirname(dest), { recursive: true });
  await writeFile(dest, content("tiny-a.bin", 700000));
  await sb2.ctx.manager.start(model(sb2, "tiny-a"));
  await sb2.ctx.manager.idle();
  assert.equal(sb2.server.count("tiny-a.bin"), 0);
  assert.equal(sb2.server.count("shared-vae.bin"), 1);
  assert.equal((await sb2.ctx.manager.get("tiny-a"))?.state, "done");
  const hashes = JSON.parse(await readFile(path.join(sb2.env.dataDir, "db", "hashes.json"), "utf8"));
  assert.ok(hashes[dest]);
});

test("falta de espacio (statfs simulado): error claro y no se pide nada", async (t) => {
  const sb = await sandbox({ statfs: async () => ({ bavail: 100, bsize: 4096 }), spaceMarginBytes: 2 * 1024 ** 3 });
  t.after(() => sb.server.close());
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.idle();
  const info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "failed");
  assert.match(info!.error!, /No hay espacio suficiente en el disco.*2,0 GB/);
  assert.equal(sb.server.requests.length, 0);
});

test("redirección a un host no permitido se rechaza; una a host permitido se sigue", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const a = structuredClone(model(sb, "tiny-a"));
  a.files = [{ ...a.files[0], url: `http://127.0.0.1:${sb.server.port}/redir-bad` }];
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.idle();
  let info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "failed");
  assert.match(info!.error!, /Descarga bloqueada: http:\/\/localhost/);
  assert.equal(sb.server.count("shared-vae.bin"), 0);

  a.files = [{ ...a.files[0], url: `http://127.0.0.1:${sb.server.port}/redir-ok?to=shared-vae.bin` }];
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.idle();
  info = await sb.ctx.manager.get("tiny-a");
  assert.equal(info?.state, "done");
});

test("la política por defecto solo admite https y los hosts de Hugging Face", async () => {
  const { isAllowedUrl } = await import("../lib/models/env.ts");
  for (const ok of ["https://huggingface.co/a/b/resolve/abc/f.safetensors", "https://cdn-lfs.huggingface.co/x", "https://cdn-lfs-us-1.huggingface.co/x", "https://cas-bridge.xethub.hf.co/x", "https://us.aws.cdn.hf.co/x", "https://cdn-lfs.hf.co/x", "https://cdn-lfs-us-1.hf.co/x"]) assert.equal(isAllowedUrl(new URL(ok)), true, ok);
  for (const bad of ["http://huggingface.co/x", "https://evil.com/x", "https://huggingface.co.evil.com/x", "https://user@huggingface.co/x", "https://notcdn-lfs.huggingface.co/x", "https://127.0.0.1/x", "https://hf.co.evil.com/x", "https://evilhf.co/x", "http://us.aws.cdn.hf.co/x"]) assert.equal(isAllowedUrl(new URL(bad)), false, bad);
});

test("cancelar borra el .part y quita la descarga; la cola es FIFO", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.gateAfter.set("tiny-a.bin", 100000);
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  await sb.ctx.manager.start(model(sb, "tiny-b"));
  const part = path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin.part");
  await waitFor(async () => (await stat(part).catch(() => null))?.size! >= 100000, "descarga en curso");
  assert.equal((await sb.ctx.manager.get("tiny-b"))?.state, "queued");
  assert.equal(sb.server.count("tiny-b.bin"), 0);
  await sb.ctx.manager.cancel("tiny-a");
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "canceled");
  assert.equal(await exists(part), false);
  await sb.ctx.manager.idle(); // la siguiente de la cola sigue sola
  assert.equal((await sb.ctx.manager.get("tiny-b"))?.state, "done");
});

test("el estado persiste: tras reiniciar, lo pendiente queda en pausa y se puede reanudar", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.gateAfter.set("tiny-a.bin", 100000);
  await sb.ctx.manager.start(model(sb, "tiny-a"));
  const part = path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin.part");
  await waitFor(async () => (await stat(part).catch(() => null))?.size! >= 100000, "descarga en curso");
  // Se simula el cierre de la app sin pausar: un contexto nuevo lee downloads.json.
  const restarted = createContext(sb.env);
  const info = await restarted.manager.get("tiny-a");
  assert.equal(info?.state, "paused");
  assert.equal(await installState(model(sb, "tiny-a"), restarted), "paused");
  sb.server.release();
  await sb.ctx.manager.idle();
});

test("estado dañado por tamaño o por hash verificado, y reparación solo de lo dañado", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const a = model(sb, "tiny-a");
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.idle();
  const big = path.join(sb.modelsDir, "diffusion_models", "tiny-a.bin");

  await truncate(big, 1000);
  assert.equal(await installState(a, sb.ctx), "damaged");
  assert.equal(await isModelInstalled("tiny-a", sb.ctx), false);

  await repair(a, sb.ctx);
  await sb.ctx.manager.idle();
  assert.equal(await installState(a, sb.ctx), "installed");
  assert.equal(sb.server.count("shared-vae.bin"), 1, "no se vuelve a bajar lo que estaba bien");
  assert.equal(sb.server.count("tiny-a.bin"), 2);

  // Mismo tamaño pero contenido alterado: solo la verificación lo descubre.
  const bytes = await readFile(big);
  bytes[10] ^= 1;
  await writeFile(big, bytes);
  assert.equal(await installState(a, sb.ctx), "installed");
  const run = verify(a, sb.ctx);
  assert.equal(await installState(a, sb.ctx), "verifying");
  await run.done;
  assert.deepEqual(run.damagedFiles, ["tiny-a.bin"]);
  assert.equal(await installState(a, sb.ctx), "damaged");
  await repair(a, sb.ctx);
  await sb.ctx.manager.idle();
  assert.equal(await installState(a, sb.ctx), "installed");
  assert.deepEqual(await readFile(big), content("tiny-a.bin", 700000));
});

test("desinstalar respeta los archivos compartidos con otro modelo instalado", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const [a, b] = [model(sb, "tiny-a"), model(sb, "tiny-b")];
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.start(b);
  await sb.ctx.manager.idle();
  const vae = path.join(sb.modelsDir, "vae", "shared-vae.bin");

  const removed = await uninstall(a, sb.ctx);
  assert.deepEqual(removed, ["tiny-a.bin"]);
  assert.equal(await exists(vae), true);
  assert.equal(await installState(a, sb.ctx), "not-installed");
  assert.equal(await installState(b, sb.ctx), "installed");

  await uninstall(b, sb.ctx);
  assert.equal(await exists(vae), false);
  assert.equal(await exists(path.join(sb.modelsDir, "diffusion_models", "sub")), false, "quita subcarpetas vacías");
  assert.equal(await installState(b, sb.ctx), "not-installed");
});

test("licencia bloqueada por región", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const blocked = model(sb, "tiny-blocked");
  assert.equal(await installState(blocked, sb.ctx), "not-installed");
  sb.region.value = "EU";
  assert.equal(await installState(blocked, sb.ctx), "blocked-license");
  assert.equal(await installState(model(sb, "tiny-a"), sb.ctx), "not-installed");
});

test("rutas del catálogo que se salen de la carpeta de modelos se rechazan", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const a = structuredClone(model(sb, "tiny-a"));
  a.files = [{ ...a.files[0], filename: "../../escape.bin" }];
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "failed");
  assert.equal(sb.server.requests.length, 0);
});
