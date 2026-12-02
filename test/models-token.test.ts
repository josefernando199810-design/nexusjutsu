import assert from "node:assert/strict";
import test from "node:test";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { clearHfToken, readHfToken, saveHfToken } from "../lib/models/hf-token.ts";
import { listCatalog } from "../lib/models/service.ts";
import { sandbox } from "./models-helpers.ts";

const TOKEN = "hf_" + "a1B2c3D4e5F6g7H8i9J0".repeat(2);

async function gatedSandbox(token: string | null) {
  const sb = await sandbox({ getHfToken: async () => token });
  const catalog = JSON.parse(await readFile(sb.catalogFile, "utf8")) as { id: string; gated?: boolean }[];
  for (const m of catalog) if (m.id === "tiny-a") m.gated = true;
  await writeFile(sb.catalogFile, JSON.stringify(catalog));
  return sb;
}
const model = (sb: Awaited<ReturnType<typeof sandbox>>) => sb.env.getCatalog().find((m) => m.id === "tiny-a")!;

test("el token solo viaja al host permitido", async (t) => {
  const sb = await gatedSandbox(TOKEN);
  t.after(() => sb.server.close());
  await sb.ctx.manager.start(model(sb));
  await sb.ctx.manager.idle();
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "done");
  assert.ok(sb.server.requests.length > 0);
  for (const r of sb.server.requests) assert.equal(r.auth, `Bearer ${TOKEN}`);
});

test("una redirección a otro host no lleva el token (se comprueba el host en cada salto)", async (t) => {
  const sb = await gatedSandbox(TOKEN);
  t.after(() => sb.server.close());
  sb.env.isUrlAllowed = (u) => u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost");
  const a = structuredClone(model(sb));
  a.files = [{ ...a.files[0], url: `http://127.0.0.1:${sb.server.port}/redir-bad` }]; // 127.0.0.1 -> localhost
  await sb.ctx.manager.start(a);
  await sb.ctx.manager.idle();
  const first = sb.server.requests.find((r) => r.path === "/redir-bad");
  const second = sb.server.requests.find((r) => r.path === "/files/shared-vae.bin");
  assert.equal(first?.host, "127.0.0.1");
  assert.equal(first?.auth, `Bearer ${TOKEN}`);
  assert.equal(second?.host, "localhost");
  assert.equal(second?.auth, null);
  assert.equal((await sb.ctx.manager.get("tiny-a"))?.state, "done");
});

test("sin token no se envía Authorization", async (t) => {
  const sb = await gatedSandbox(null);
  t.after(() => sb.server.close());
  await sb.ctx.manager.start(model(sb));
  await sb.ctx.manager.idle();
  for (const r of sb.server.requests) assert.equal(r.auth, null);
});

test("401/403 en un repo gated: mensaje en español con el enlace al repo; sin gated, error genérico", async (t) => {
  for (const status of [401, 403]) {
    const sb = await gatedSandbox(null);
    t.after(() => sb.server.close());
    sb.server.opts.deny.set("shared-vae.bin", status);
    await sb.ctx.manager.start(model(sb));
    await sb.ctx.manager.idle();
    const info = await sb.ctx.manager.get("tiny-a");
    assert.equal(info?.state, "failed");
    assert.match(info!.error!, /^Este modelo requiere aceptar su licencia en Hugging Face\. Abre https:\/\/huggingface\.co\/files\/shared-vae\.bin, acepta las condiciones con tu cuenta y guarda tu token en Configuración\.$/);
    assert.equal(sb.server.count("shared-vae.bin"), 1); // no se reintenta
  }
  const sb = await sandbox();
  t.after(() => sb.server.close());
  sb.server.opts.deny.set("shared-vae.bin", 403);
  await sb.ctx.manager.start(model(sb));
  await sb.ctx.manager.idle();
  assert.match((await sb.ctx.manager.get("tiny-a"))!.error!, /HTTP 403/);
});

test("needsToken = gated y sin token guardado", async (t) => {
  const without = await gatedSandbox(null);
  const withToken = await gatedSandbox(TOKEN);
  t.after(() => Promise.all([without.server.close(), withToken.server.close()]));
  const find = (items: Awaited<ReturnType<typeof listCatalog>>, id: string) => items.find((m) => m.id === id)!;
  const a = find(await listCatalog(without.ctx), "tiny-a");
  assert.equal(a.gated, true);
  assert.equal(a.needsToken, true);
  assert.equal(find(await listCatalog(without.ctx), "tiny-b").needsToken, false);
  assert.equal(find(await listCatalog(withToken.ctx), "tiny-a").needsToken, false);
});

test("guardar y olvidar el token: secrets.json con permisos 0600 y comprobación con whoami", async (t) => {
  const sb = await sandbox();
  t.after(() => sb.server.close());
  const dataDir = sb.env.dataDir;
  const realFetch = globalThis.fetch;
  const calls: { url: string; auth: string | null }[] = [];
  let status = 200;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), auth: new Headers(init?.headers).get("authorization") });
    return status === 200 ? Response.json({ name: "usuario-prueba" }) : new Response("no", { status });
  }) as typeof fetch;
  t.after(() => { globalThis.fetch = realFetch; });

  await assert.rejects(() => saveHfToken(dataDir, "  "), /Pega tu token/);
  await assert.rejects(() => saveHfToken(dataDir, "abc123"), /formato de Hugging Face/);
  assert.equal(calls.length, 0);

  status = 401;
  await assert.rejects(() => saveHfToken(dataDir, TOKEN), /no reconoce ese token/);
  assert.equal(await readHfToken(dataDir), null);

  status = 200;
  assert.equal(await saveHfToken(dataDir, ` ${TOKEN} `), "usuario-prueba");
  assert.deepEqual(calls.at(-1), { url: "https://huggingface.co/api/whoami-v2", auth: `Bearer ${TOKEN}` });
  assert.equal(await readHfToken(dataDir), TOKEN);
  const file = path.join(dataDir, "db", "secrets.json");
  if (process.platform !== "win32") assert.equal((await stat(file)).mode & 0o777, 0o600);

  await clearHfToken(dataDir);
  assert.equal(await readHfToken(dataDir), null);
});
