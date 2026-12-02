import assert from "node:assert/strict";
import test from "node:test";
import { stat } from "node:fs/promises";
import path from "node:path";
import type { CatalogItem, DownloadInfo } from "../lib/contracts.ts";
import { sandbox, gpu, hw } from "./models-helpers.ts";

const KEY = Symbol.for("nexusjutsu.models.context");
const req = (url: string, method = "GET") => new Request(`http://localhost${url}`, { method, headers: { Host: "localhost" } });
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

async function routes(t: test.TestContext) {
  const sb = await sandbox();
  (globalThis as { [k: symbol]: unknown })[KEY] = sb.ctx;
  t.after(async () => { delete (globalThis as { [k: symbol]: unknown })[KEY]; await sb.server.close(); });
  const catalog = await import("../app/api/catalog/route.ts");
  const download = await import("../app/api/catalog/[id]/download/route.ts");
  const pause = await import("../app/api/catalog/[id]/pause/route.ts");
  const cancel = await import("../app/api/catalog/[id]/cancel/route.ts");
  const verify = await import("../app/api/catalog/[id]/verify/route.ts");
  const item = await import("../app/api/catalog/[id]/route.ts");
  const downloads = await import("../app/api/downloads/route.ts");
  return { sb, catalog, download, pause, cancel, verify, item, downloads };
}

test("GET /api/catalog clasifica con el hardware y sin él", async (t) => {
  const r = await routes(t);
  let res = await r.catalog.GET(req("/api/catalog"));
  let items = (await res.json()) as CatalogItem[];
  assert.equal(items.length, 3);
  assert.equal(items[0].compatibility, "not-recommended");
  assert.equal(items[0].compatibilityReason, "No se pudo analizar tu equipo");
  assert.equal(items[0].install.state, "not-installed");
  assert.equal(items[0].install.totalBytes, 1_000_000);

  r.sb.hardware.value = hw([gpu(24 * 1024)], 64 * 1024);
  r.sb.region.value = "EU";
  items = (await (await r.catalog.GET(req("/api/catalog"))).json()) as CatalogItem[];
  assert.equal(items[0].compatibility, "recommended");
  const blocked = items.find((i) => i.id === "tiny-blocked")!;
  assert.equal(blocked.install.state, "blocked-license");
  assert.equal(blocked.allowedInRegion, false);
});

test("descargar, listar descargas, verificar y desinstalar por la API", async (t) => {
  const r = await routes(t);
  let res = await r.download.POST(req("/api/catalog/tiny-a/download", "POST"), idParams("tiny-a"));
  assert.equal(res.status, 200);
  assert.ok(["downloading", "not-installed", "installed"].includes(((await res.json()) as CatalogItem).install.state));
  await r.sb.ctx.manager.idle();
  const list = (await (await r.downloads.GET(req("/api/downloads"))).json()) as DownloadInfo[];
  assert.deepEqual(list.map((d) => [d.modelId, d.state]), [["tiny-a", "done"]]);

  res = await r.verify.POST(req("/api/catalog/tiny-a/verify", "POST"), idParams("tiny-a"));
  assert.equal(res.status, 200);
  await r.sb.ctx.verifications.get("tiny-a")!.done;
  const after = (await (await r.catalog.GET(req("/api/catalog"))).json()) as CatalogItem[];
  assert.equal(after.find((i) => i.id === "tiny-a")!.install.state, "installed");

  res = await r.item.DELETE(req("/api/catalog/tiny-a", "DELETE"), idParams("tiny-a"));
  assert.equal(((await res.json()) as CatalogItem).install.state, "not-installed");
  assert.equal(await stat(path.join(r.sb.modelsDir, "diffusion_models", "tiny-a.bin")).then(() => true, () => false), false);
});

test("errores en español: id desconocido, licencia bloqueada, pausa sin descarga, verificar sin instalar", async (t) => {
  const r = await routes(t);
  let res = await r.download.POST(req("/api/catalog/nope/download", "POST"), idParams("nope"));
  assert.equal(res.status, 404);
  assert.equal(((await res.json()) as { error: string }).error, "Ese modelo no existe en el catálogo.");
  res = await r.download.POST(req("/api/catalog/..%2Fx/download", "POST"), idParams("../x"));
  assert.equal(res.status, 404);

  r.sb.region.value = "US";
  res = await r.download.POST(req("/api/catalog/tiny-blocked/download", "POST"), idParams("tiny-blocked"));
  assert.equal(res.status, 403);
  const { error } = (await res.json()) as { error: string };
  assert.match(error, /Licencia Regional/);
  assert.match(error, /\(US\)/);
  assert.equal(r.sb.server.requests.length, 0);

  res = await r.pause.POST(req("/api/catalog/tiny-a/pause", "POST"), idParams("tiny-a"));
  assert.equal(res.status, 409);
  res = await r.cancel.POST(req("/api/catalog/tiny-a/cancel", "POST"), idParams("tiny-a"));
  assert.equal(res.status, 409);
  res = await r.verify.POST(req("/api/catalog/tiny-a/verify", "POST"), idParams("tiny-a"));
  assert.equal(res.status, 409);
});

test("la API rechaza orígenes cruzados", async (t) => {
  const r = await routes(t);
  const res = await r.catalog.GET(new Request("http://localhost/api/catalog", { headers: { Host: "localhost", Origin: "http://evil.example" } }));
  assert.equal(res.status, 403);
});

test("sin catalog.json el catálogo es vacío", async (t) => {
  const { loadCatalog } = await import("../lib/models/env.ts");
  assert.deepEqual(loadCatalog("/no/existe/catalog.json"), []);
  void t;
});
