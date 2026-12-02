import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const dir = await mkdtemp(join(tmpdir(), "nexusjutsu-generations-"));
process.env.NEXUSJUTSU_DATA_DIR = dir;
const library = await import("../lib/library/generations.ts");
const list = await import("../app/api/generations/route.ts");
const one = await import("../app/api/generations/[id]/route.ts");
const files = await import("../app/api/generations/[id]/files/[name]/route.ts");
const queue = await import("../app/api/queue/route.ts");
const projects = await import("../app/api/projects/route.ts");
const project = await import("../app/api/projects/[id]/route.ts");

const url = (path: string) => `http://127.0.0.1:3000${path}`;
const json = (method: string, path: string, body: unknown) => new Request(url(path), { method, body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
const params = <T extends object>(value: T) => ({ params: Promise.resolve(value) });

async function create(body: Record<string, unknown>) {
  const response = await list.POST(json("POST", "/api/generations", body));
  assert.equal(response.status, 201, JSON.stringify(await response.clone().json()));
  return response.json();
}

test("POST crea un registro manual con valores por defecto del contrato", async () => {
  const generation = await create({ tool: "image-upscale", title: "Un gato", prompt: "un gato astronauta", modelId: "flux-2" });
  assert.match(generation.id, /^[0-9a-f-]{36}$/);
  assert.equal(generation.stage, "completed");
  assert.deepEqual([generation.favorite, generation.projectId, generation.jobId, generation.inputs, generation.outputs, generation.characterIds], [false, null, null, [], [], []]);
  assert.equal(generation.progress, null);
  assert.equal(generation.prompt, "un gato astronauta");
  await access(join(dir, "library", generation.id));
});

test("POST valida el cuerpo en español", async () => {
  for (const [body, message] of [[{ title: "sin herramienta" }, /herramienta/], [{ tool: "x", title: 5 }, /título/], [{ tool: "x", stage: "raro" }, /etapa/]] as const) {
    const response = await list.POST(json("POST", "/api/generations", body));
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, message);
  }
});

test("GET /api/generations/[id], PATCH y DELETE (que borra la carpeta)", async () => {
  const { id } = await create({ tool: "video-upscale", title: "Para borrar" });
  const got = await one.GET(new Request(url(`/api/generations/${id}`)), params({ id }));
  assert.equal((await got.json()).title, "Para borrar");
  const patched = await one.PATCH(json("PATCH", `/api/generations/${id}`, { title: "Nuevo", favorite: true }), params({ id }));
  const body = await patched.json();
  assert.deepEqual([body.title, body.favorite], ["Nuevo", true]);
  const bad = await one.PATCH(json("PATCH", `/api/generations/${id}`, { favorite: "sí" }), params({ id }));
  assert.equal(bad.status, 400);
  const unknown = await one.PATCH(json("PATCH", `/api/generations/${id}`, { stage: "completed" }), params({ id }));
  assert.equal(unknown.status, 400, "solo title, favorite y projectId son editables");
  const missingProject = await one.PATCH(json("PATCH", `/api/generations/${id}`, { projectId: "00000000-0000-4000-8000-000000000000" }), params({ id }));
  assert.equal(missingProject.status, 400);
  const removed = await one.DELETE(new Request(url(`/api/generations/${id}`), { method: "DELETE" }), params({ id }));
  assert.equal(removed.status, 200);
  await assert.rejects(() => access(join(dir, "library", id)));
  assert.equal((await one.GET(new Request(url(`/api/generations/${id}`)), params({ id }))).status, 404);
  assert.equal((await one.GET(new Request(url("/api/generations/no-es-un-id")), params({ id: "no-es-un-id" }))).status, 404);
});

test("los filtros tool, model, favorite, project, q, kind y status", async () => {
  const made = await projects.POST(json("POST", "/api/projects", { name: "Anuncio" }));
  const proj = await made.json();
  const a = await create({ tool: "text-to-image", title: "Playa", prompt: "una playa al atardecer", modelId: "flux-2", projectId: proj.id });
  const b = await create({ tool: "image-to-video", title: "Montaña", prompt: "nieve", modelId: "wan-2-2" });
  const c = await create({ tool: "image-to-video", title: "Fallido", stage: "failed" });
  await one.PATCH(json("PATCH", `/api/generations/${b.id}`, { favorite: true }), params({ id: b.id }));
  await library.updateGeneration(a.id, { outputs: [{ name: "a.png", kind: "image", bytes: 3 }] });
  await library.updateGeneration(b.id, { outputs: [{ name: "b.mp4", kind: "video", bytes: 3 }] });
  const ids = async (query: string) => ((await (await list.GET(new Request(url(`/api/generations${query}`)))).json()) as { id: string }[]).map((item) => item.id);
  assert.deepEqual(await ids("?tool=text-to-image"), [a.id]);
  assert.deepEqual(await ids("?model=wan-2-2"), [b.id]);
  assert.deepEqual(await ids("?favorite=true"), [b.id]);
  assert.ok((await ids("?favorite=false")).includes(a.id));
  assert.deepEqual(await ids(`?project=${proj.id}`), [a.id]);
  assert.deepEqual(await ids("?q=PLAYA"), [a.id]);
  assert.deepEqual(await ids("?q=nieve"), [b.id], "q busca también en el prompt");
  assert.deepEqual(await ids("?kind=video"), [b.id]);
  assert.deepEqual(await ids("?kind=image"), [a.id]);
  assert.deepEqual(await ids("?status=failed"), [c.id]);
  assert.deepEqual(await ids("?tool=image-to-video&status=completed"), [b.id]);
  const sorted = await ids("");
  assert.ok(sorted.indexOf(c.id) < sorted.indexOf(b.id) && sorted.indexOf(b.id) < sorted.indexOf(a.id), "las más recientes primero");
  assert.equal((await list.GET(new Request(url("/api/generations?kind=audio")))).status, 400);
});

test("al borrar un proyecto, sus generaciones quedan sin proyecto", async () => {
  const proj = await (await projects.POST(json("POST", "/api/projects", { name: "Temporal" }))).json();
  const generation = await create({ tool: "text-to-image", title: "Dentro", projectId: proj.id });
  const renamed = await project.PATCH(json("PATCH", `/api/projects/${proj.id}`, { name: "Renombrado" }), params({ id: proj.id }));
  assert.equal((await renamed.json()).name, "Renombrado");
  assert.equal((await project.DELETE(new Request(url("/api/projects/x"), { method: "DELETE" }), params({ id: proj.id }))).status, 200);
  assert.equal((await (await one.GET(new Request(url("/")), params({ id: generation.id }))).json()).projectId, null);
  assert.equal((await project.PATCH(json("PATCH", `/api/projects/${proj.id}`, { name: "x" }), params({ id: proj.id }))).status, 404);
  assert.equal((await projects.POST(json("POST", "/api/projects", { name: "  " }))).status, 400);
});

test("los archivos se sirven con el tipo correcto y soporte de Range", async () => {
  const { id } = await create({ tool: "text-to-video", title: "Con archivos" });
  const outputs = join(dir, "library", id, "outputs");
  await mkdir(outputs, { recursive: true });
  await writeFile(join(outputs, "result.mp4"), "0123456789");
  await writeFile(join(outputs, "data.json"), '{"ok":true}');
  await library.updateGeneration(id, { outputs: [{ name: "result.mp4", kind: "video", bytes: 10 }, { name: "data.json", kind: "json", bytes: 11 }] });
  const get = (name: string, range?: string) => files.GET(new Request(url(`/api/generations/${id}/files/${name}`), { headers: range ? { Range: range } : {} }), params({ id, name }));

  const full = await get("result.mp4");
  assert.equal(full.status, 200);
  assert.equal(full.headers.get("Content-Type"), "video/mp4");
  assert.equal(full.headers.get("Accept-Ranges"), "bytes");
  assert.equal(full.headers.get("X-Content-Type-Options"), "nosniff");
  assert.equal(await full.text(), "0123456789");

  const part = await get("result.mp4", "bytes=2-5");
  assert.equal(part.status, 206);
  assert.equal(part.headers.get("Content-Range"), "bytes 2-5/10");
  assert.equal(part.headers.get("Content-Length"), "4");
  assert.equal(await part.text(), "2345");
  assert.equal(await (await get("result.mp4", "bytes=7-")).text(), "789");
  assert.equal(await (await get("result.mp4", "bytes=-3")).text(), "789");
  assert.equal((await get("result.mp4", "bytes=20-30")).status, 416);
  assert.equal((await get("result.mp4", "bytes=5-2")).status, 416);
  assert.equal((await get("data.json")).headers.get("Content-Type"), "application/json");
  assert.equal((await get("falta.mp4")).status, 404);
});

test("el nombre del archivo se valida contra el registro: nada de path traversal", async () => {
  const { id } = await create({ tool: "text-to-video", title: "Seguro" });
  await writeFile(join(dir, "secreto.txt"), "no debe salir");
  await writeFile(join(dir, "library", id, "no-registrado.mp4"), "no registrado");
  await library.updateGeneration(id, { outputs: [{ name: "../../secreto.txt", kind: "json", bytes: 1 }, { name: "ok.png", kind: "image", bytes: 1 }] });
  for (const name of ["../../secreto.txt", "..%2F..%2Fsecreto.txt", "..\\..\\secreto.txt", "no-registrado.mp4", "/etc/passwd", "ok.png/../../x", "outputs/ok.png"]) {
    const response = await files.GET(new Request(url(`/api/generations/${id}/files/x`)), params({ id, name }));
    assert.ok([400, 404].includes(response.status), `${name} -> ${response.status}`);
    assert.doesNotMatch(await response.text(), /no debe salir|no registrado/);
  }
  const other = await create({ tool: "text-to-video", title: "Otra" });
  assert.equal((await files.GET(new Request(url("/")), params({ id: other.id, name: "ok.png" }))).status, 404);
  assert.equal((await files.GET(new Request(url("/")), params({ id: "../library", name: "ok.png" }))).status, 404);
});

test("las rutas de la biblioteca respetan la protección de origen cruzado", async () => {
  const response = await list.GET(new Request(url("/api/generations"), { headers: { Origin: "https://atacante.example" } }));
  assert.equal(response.status, 403);
});

test("la cola devuelve las no terminadas y las 20 últimas terminadas", async () => {
  // Uno en curso lo crea el servidor: el registro manual solo admite etapas terminales (revisión de seguridad, punto 1).
  const running = await library.createGeneration({ tool: "image-to-video", title: "En curso", stage: "generating" });
  for (let i = 0; i < 22; i++) await create({ tool: "text-to-image", title: `Hecha ${i}`, stage: "completed" });
  const items = (await (await queue.GET(new Request(url("/api/queue")))).json()) as { id: string; stage: string }[];
  assert.equal(items.filter((item) => item.stage === "completed").length, 20);
  assert.ok(items.some((item) => item.id === running.id));
  assert.equal(items[0].id, running.id, "las no terminadas van primero");
});
