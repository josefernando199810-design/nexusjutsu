// Pruebas TRANSVERSALES de rutas (prioridad 11): traversal, rutas absolutas, separadores Windows, unidades, UNC, NUL,
// Unicode raro y enlaces simbólicos REALES en un directorio temporal, contra cada función del laboratorio que acepta
// nombres o rutas. Simuladas: Linux, sin Windows real (las reglas win32 se prueban con path.win32).
// Las pruebas marcadas `todo` documentan fallos reales (ver docs/lab/pruebas/F16_TRANSVERSAL.md); no rompen la suite.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearDirectorioArchivos } from "../../lib/lab/workflows/biblioteca.ts";
import { createFileStateStore, resolveStatePath } from "../../lib/lab/worker/persistencia.ts";
import { attachmentDir, attachmentPath, createConversations, sanitizeDisplayName, type ChatRecord, type ChatStore } from "../../lib/lab/prompts/conversaciones.ts";
import { motivoRutaInsegura, validarRutaServidor } from "../../lib/lab/importador/rutas.ts";
import { hashFile, resolveInside, writeIntermediate } from "../../lib/lab/etapas/manifiesto.ts";
import { parsearContratos } from "../../lib/lab/continuidad/plan.ts";
import { buildUnionArgs } from "../../lib/lab/continuidad/union.ts";
import { createPrincipalClient } from "../../lib/lab/worker/simulado.ts";
import { createAuxPromptStore } from "../../lib/lab/etapas/prompts-aux.ts";

const tmp = () => mkdtemp(join(tmpdir(), "nexus-transversal-rutas-"));

// Batería común de nombres/rutas hostiles.
const HOSTILES = [
  "..", "../x", "../../etc/passwd", "a/../../b", "/etc/passwd", "\\\\servidor\\recurso\\x", "\\\\?\\C:\\x", "\\\\.\\PhysicalDrive0",
  "C:\\Windows\\win.ini", "C:x", "c:/x", "a\\..\\..\\b", "x\u0000.json", "con", "NUL.txt", "a:flujo", ".oculto", "x.json.", "x.json ",
  "\u202Egnp.exe", "．．/x", "..\u2215x", "%2e%2e%2fx", "", " ", "a".repeat(5000),
];

test("biblioteca de workflows: crearDirectorioArchivos rechaza cualquier nombre que no sea <sha256>.json", async () => {
  const dir = await tmp();
  const a = crearDirectorioArchivos(join(dir, "wf"));
  for (const n of [...HOSTILES, "A".repeat(64) + ".json", "a".repeat(63) + ".json", "a".repeat(64) + ".json/../x"]) {
    await assert.rejects(a.escribir(n, "{}"), /no válido|fuera/, `escribir(${JSON.stringify(n.slice(0, 30))})`);
    await assert.rejects(a.leer(n), /no válido|fuera/);
    await assert.rejects(a.borrar(n), /no válido|fuera/);
  }
  assert.deepEqual(await readdir(dir), []); // ni siquiera se creó la carpeta
});

test("biblioteca de workflows: borrar un <hash>.json que es enlace simbólico borra el enlace, no el destino", async () => {
  const dir = await tmp();
  const raiz = join(dir, "wf");
  await mkdir(raiz);
  const victima = join(dir, "victima.txt");
  await writeFile(victima, "no tocar");
  const nombre = "b".repeat(64) + ".json";
  await symlink(victima, join(raiz, nombre));
  const a = crearDirectorioArchivos(raiz);
  // escribir nunca sobrescribe un archivo existente (link falla con EEXIST): el destino del enlace no cambia.
  await a.escribir(nombre, "{\"x\":1}");
  assert.equal(await readFile(victima, "utf8"), "no tocar");
  await a.borrar(nombre);
  assert.equal(await readFile(victima, "utf8"), "no tocar");
  assert.deepEqual(await readdir(raiz), []);
});

test("worker: resolveStatePath rechaza raíces relativas/NUL y nombres con separadores, '..', ocultos o .tmp", async () => {
  const dir = await tmp();
  for (const root of ["relativa", "./x", "C:\\x", "", "/tmp/a\u0000b"]) assert.throws(() => resolveStatePath(root, "estado.json"), /absoluta/);
  // Nota: "con", "NUL.txt" o "x.json." pasan el formato (en Linux son nombres normales); el nombre lo fija el integrador, no el usuario.
  const windowsSolo = new Set(["con", "NUL.txt", "x.json."]);
  for (const n of [...HOSTILES.filter((h) => !windowsSolo.has(h)), "estado.json.tmp", "ESTADO.TMP", "a/b", "a\\b", "a..b"]) {
    assert.throws(() => resolveStatePath(dir, n), /no válido|fuera/, JSON.stringify(n.slice(0, 30)));
  }
  assert.throws(() => resolveStatePath("/", "estado.json", [dir]), /permitidos/);
  assert.throws(() => resolveStatePath(join(dir, "..", "otro"), "estado.json", [dir]), /permitidos/);
  assert.equal(resolveStatePath(dir, "estado.json", [dir]), join(dir, "estado.json"));
});

test("worker: el almacén de estado rechaza que el archivo de estado sea un enlace simbólico (lectura y escritura)", async () => {
  const dir = await tmp();
  const fuera = join(dir, "fuera.json");
  await writeFile(fuera, "secreto");
  const raiz = join(dir, "estado");
  await mkdir(raiz);
  await symlink(fuera, join(raiz, "estado.json"));
  const s = createFileStateStore({ root: raiz, name: "estado.json", allowedRoots: [dir] });
  await assert.rejects(s.load(), /enlace/);
  await assert.rejects(s.save("{}"), /enlace/);
  assert.equal(await readFile(fuera, "utf8"), "secreto");
});

test("worker: una raíz que es un enlace simbólico a un directorio fuera de allowedRoots debe rechazarse", async () => {
  const dir = await tmp();
  const permitido = join(dir, "permitido");
  const fuera = join(dir, "fuera");
  await mkdir(permitido);
  await mkdir(fuera);
  await symlink(fuera, join(permitido, "enlace"));
  let error: unknown = null;
  try {
    const s = createFileStateStore({ root: join(permitido, "enlace"), name: "estado.json", allowedRoots: [permitido] });
    await s.save("{}");
  } catch (e) { error = e; }
  assert.deepEqual(await readdir(fuera), [], "no debe haber escrito nada fuera de la raíz permitida");
  assert.ok(error, "debe rechazarse");
});

test("asistente: adjuntos con nombres hostiles quedan siempre en usuarios/<dueño>/chats/<chat>/<uuid>[.ext]", async () => {
  const rows = new Map<string, ChatRecord>();
  const store: ChatStore = {
    list: async () => [...rows.values()].map((r) => structuredClone(r)),
    get: async (id) => (rows.has(id) ? structuredClone(rows.get(id)!) : null),
    insert: async (i) => (rows.set(i.id, structuredClone(i)), i),
    update: async (id, p) => (rows.has(id) ? (rows.set(id, { ...rows.get(id)!, ...structuredClone(p) }), rows.get(id)!) : null),
    remove: async (id) => rows.delete(id),
  };
  const escritos: string[] = [];
  const c = createConversations({ store, files: { write: async (r) => { escritos.push(r); }, removeDir: async () => {} } });
  const ana = { id: "ana", role: "guest" as const };
  const chat = await c.create(ana);
  const m = await c.addMessage(ana, chat.id, { role: "user", content: "hola" });
  for (const n of [...HOSTILES, "../../../../evil.exe", "x.PNG", "foto.png\u0000.exe", "CON.png", "a.verylongextension"]) {
    const att = await c.addAttachment(ana, chat.id, m.id, n, new Uint8Array([1]));
    assert.match(att.ruta, new RegExp(`^usuarios/ana/chats/${chat.id}/[0-9a-f-]{36}(\\.[a-z0-9]{1,8})?$`), JSON.stringify(n.slice(0, 30)));
    assert.ok(!att.nombre.includes("/") && !att.nombre.includes("\\") && !att.nombre.includes("\u0000"));
  }
  assert.ok(escritos.every((r) => !r.includes("..")));
  for (const owner of ["../x", "a/b", "ANA", "a", "x".repeat(33), "ana\u0000"]) assert.throws(() => attachmentDir(owner, chat.id), /dueño/);
  for (const chatId of ["../xxxxxxxx", "xxxxxxxx/..", "XXXXXXXX", "short"]) assert.throws(() => attachmentDir("ana", chatId), /conversación/);
  for (const f of ["../aaaaaaaa", "aaaaaaaa/../../b", ".aaaaaaaa", "aaaaaaaa.", "aaaaaaaa.png/x"]) assert.throws(() => attachmentPath("ana", chat.id, f), /adjunto/);
  assert.equal(sanitizeDisplayName("..\\..\\C:\\x\\secreto.txt"), "secreto.txt");
  assert.equal(sanitizeDisplayName("..."), "adjunto");
});

test("importador: motivoRutaInsegura rechaza la batería hostil en win32 y posix", () => {
  const win = ["\\\\servidor\\recurso\\m.safetensors", "\\\\?\\C:\\m", "//servidor/x", "C:\\m\\..\\..\\Windows", "C:\\m\\CON", "C:\\m\\nul.txt", "C:\\m\\a.txt:flujo",
    "C:\\m\\x.", "C:\\m\\x ", "m.safetensors", "\\m", "C:m", "C:\\m\\a\u0000", "C:\\m\\a<b", "C:\\m\\COM¹", "C:\\" + "a".repeat(1100)];
  for (const r of win) assert.notEqual(motivoRutaInsegura(r, "win32"), null, r);
  assert.equal(motivoRutaInsegura("C:\\Modelos\\sd\\m.safetensors", "win32"), null);
  for (const r of ["relativa/m", "/a/../etc", "/a/b\u0000", "", "../x"]) assert.notEqual(motivoRutaInsegura(r, "linux"), null, r);
});

test("importador: validarRutaServidor sigue enlaces simbólicos reales y rechaza los que salen de las raíces", async () => {
  const dir = await tmp();
  const raiz = join(dir, "modelos");
  const fuera = join(dir, "fuera");
  await mkdir(raiz);
  await mkdir(fuera);
  await writeFile(join(fuera, "secreto.safetensors"), "x");
  await writeFile(join(raiz, "bueno.safetensors"), "x");
  await symlink(join(fuera, "secreto.safetensors"), join(raiz, "enlace.safetensors"));
  await symlink(fuera, join(raiz, "carpeta-enlace"));
  await symlink(join(raiz, "bueno.safetensors"), join(raiz, "interno.safetensors"));
  const op = { raices: [raiz], plataforma: "linux" as const };
  await assert.rejects(validarRutaServidor(join(raiz, "enlace.safetensors"), op), /fuera/);
  await assert.rejects(validarRutaServidor(join(raiz, "carpeta-enlace", "secreto.safetensors"), op), /fuera/);
  await assert.rejects(validarRutaServidor(`${raiz}/../fuera/secreto.safetensors`, op), /«\.\.»/);
  await assert.rejects(validarRutaServidor(join(raiz, "no-existe"), op), /no existe/);
  assert.equal(await validarRutaServidor(join(raiz, "interno.safetensors"), op), join(raiz, "bueno.safetensors"));
});

test("etapas: resolveInside rechaza traversal, absolutas, unidades, '\\\\', NUL y segmentos vacíos", async () => {
  const dir = await tmp();
  for (const r of [...HOSTILES.filter((h) => h !== "con" && h !== "NUL.txt" && h !== "a:flujo" && h !== ".oculto" && !h.startsWith("x.json") && h !== "\u202Egnp.exe" && h !== "．．/x" && h !== "..\u2215x" && h !== "%2e%2e%2fx" && h !== " " && h !== "a".repeat(5000)), "a//b", "./a", "a/./b", "a/"]) {
    assert.throws(() => resolveInside(dir, r), /no permitida|fuera/, JSON.stringify(r.slice(0, 30)));
  }
  await assert.rejects(hashFile(dir, "../../etc/passwd"), /no permitida/);
});

test("etapas: un subdirectorio enlace simbólico dentro del trabajo no debe permitir escribir fuera", async () => {
  const dir = await tmp();
  const trabajo = join(dir, "trabajo");
  const fuera = join(dir, "fuera");
  await mkdir(trabajo);
  await mkdir(fuera);
  await symlink(fuera, join(trabajo, "etapa1"));
  let error: unknown = null;
  try { await writeIntermediate(trabajo, "etapa1", "salida.png", "datos"); } catch (e) { error = e; }
  assert.deepEqual(await readdir(fuera), [], "no debe escribir en el destino del enlace");
  assert.ok(error);
});

test("continuidad: un plan guardado manipulado con nombres de fotograma con rutas debe rechazarse al leerlo", () => {
  const hostil = JSON.stringify([{ fragmentoId: "frag-001", referencias: [{ deFragmentoId: "frag-001", indiceLocal: -1, indiceGlobal: 0, archivo: "../../../Windows/System32/x.png" }], imagenInicial: "C:\\x.png" }]);
  assert.throws(() => parsearContratos(hostil), /formato|no válid/);
});

test("ffmpeg: las rutas siempre van con 'file:' (un nombre como '-y' o 'concat:' no se interpreta como opción o protocolo)", () => {
  const p = buildUnionArgs([{ path: "-y", frames: 10, overlapFrames: 0, transicion: "corte" }, { path: "concat:/etc/passwd|x", frames: 10, overlapFrames: 0, transicion: "corte" }], "-f", 24);
  const entradas = p.args.filter((_, i) => p.args[i - 1] === "-i");
  assert.deepEqual(entradas, ["file:-y", "file:concat:/etc/passwd|x"]);
  assert.equal(p.args.at(-1), "file:-f");
  assert.throws(() => buildUnionArgs([{ path: "", frames: 1, overlapFrames: 0, transicion: "corte" }], "o.mp4", 24), /ruta/);
});

test("worker: el cliente del principal nunca envía cabeceras firmadas a otro origen (//host, URL absoluta, '\\\\', '..')", async () => {
  const c = createPrincipalClient({ baseUrl: "http://127.0.0.1:9", workerId: "w1", secret: "s".repeat(64), allowLoopbackHttp: true, requestTimeoutMs: 200 });
  for (const p of ["//evil.example/v1", "http://evil.example/v1", "https://127.0.0.1:9/v1", "\\\\evil\\v1", "/v1/\\..\\x", "v1/poll", "", "/v1/../../x", "/v1/%2e%2e/x"]) {
    await assert.rejects(c.raw("GET", p), /Ruta de petición no válida/, p);
  }
  assert.throws(() => createPrincipalClient({ baseUrl: "http://192.168.1.10:9", workerId: "w1", secret: "s", allowLoopbackHttp: true }), /HTTPS/);
});

test("etapas: prompts auxiliares no escriben fuera del trabajo si aux/ es un enlace de directorio", async () => {
  const trabajo = await mkdtemp(join(tmpdir(), "nx-aux-"));
  const fuera = await mkdtemp(join(tmpdir(), "nx-aux-fuera-"));
  await symlink(fuera, join(trabajo, "aux"), "dir");
  const store = createAuxPromptStore(trabajo);
  await assert.rejects(store.get({ kind: "traduccion", input: "hola", model: "m" }, async () => "hello"));
  assert.deepEqual(await readdir(fuera), [], "nada escrito fuera del trabajo");
});

test("etapas: prompts auxiliares siguen funcionando en una carpeta normal (se reutilizan)", async () => {
  const trabajo = await mkdtemp(join(tmpdir(), "nx-aux-ok-"));
  const store = createAuxPromptStore(trabajo);
  const req = { kind: "traduccion" as const, input: "hola", model: "m" };
  assert.equal((await store.get(req, async () => "hello")).reused, false);
  assert.equal((await store.get(req, async () => "otro")).text, "hello");
});
