// Pruebas TRANSVERSALES de recuperación (prioridad 11): simulacros de reinicio cruzado. Los almacenes se envuelven para
// que el "proceso muera" en la N-ésima escritura (esa y todas las siguientes fallan), se "reinicia" con instancias
// nuevas sobre los mismos datos y se comprueban invariantes y que nada a medias es visible. Incluye cortes DENTRO de la
// propia recuperación (doble corte). SIMULADAS: memoria y disco temporal real; sin GPU, ComfyUI ni Windows.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearAlmacenMemoria, crearBiblioteca, type Actor, type Almacen, type Archivos, type Fila, type VersionFila, type WorkflowFila } from "../../lib/lab/workflows/biblioteca.ts";
import { createConversations, type ChatRecord, type ChatStore } from "../../lib/lab/prompts/conversaciones.ts";
import { crearAsistente } from "../../lib/lab/prompts/asistente.ts";
import type { LocalChatModel } from "../../lib/lab/prompts/adaptador.ts";
import type { ReadOnlyProviders } from "../../lib/lab/prompts/seguridad.ts";
import { createScheduler, type StageRequest, type WorkerView } from "../../lib/lab/worker/asignacion.ts";
import { createCoalescedSaver, createFileStateStore, loadSchedulerSnapshot, saveSchedulerSnapshot, type StateStore } from "../../lib/lab/worker/persistencia.ts";
import { createPrincipalClient, createSimulatedWorker } from "../../lib/lab/worker/simulado.ts";
import { PROTOCOL_VERSION, type WorkerCapabilities } from "../../lib/lab/worker/protocolo.ts";
import { planLongVideo } from "../../lib/lab/largos/escenas.ts";
import { attemptOf, completeFragment, createLongState, nextFragment, parseState, resumeAfterRestart, serializeState, startFragment, type LongVideoState } from "../../lib/lab/largos/reanudar.ts";
import { MANIFEST_SCHEMA_VERSION, hashParams, idempotencyKey, newManifest, readManifest, upsertEntry, writeIntermediate, writeManifest, type Manifest } from "../../lib/lab/etapas/manifiesto.ts";
import { planResume, type PlanStage } from "../../lib/lab/etapas/reanudar.ts";

class Muerte extends Error { constructor() { super("proceso muerto (simulado)"); } }
const tmp = () => mkdtemp(join(tmpdir(), "nexus-transversal-rec-"));

// ---------------- Workflows ----------------
const ana: Actor = { id: "ana", role: "user" };
const admin: Actor = { id: "root", role: "admin" };
const grafo = (seed: number) => ({ "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "a.safetensors" } }, "2": { class_type: "KSampler", inputs: { model: ["1", 0], seed } } });
type Datos = { workflows: Almacen<WorkflowFila>; versiones: Almacen<VersionFila>; ficheros: Map<string, string> };
const datos = (): Datos => ({ workflows: crearAlmacenMemoria<WorkflowFila>(), versiones: crearAlmacenMemoria<VersionFila>(), ficheros: new Map() });
// Proceso que muere en la escritura n (0 = nunca): esa y todas las posteriores lanzan Muerte.
function proceso(d: Datos, n = 0) {
  let k = 0;
  const paso = () => { k++; if (n > 0 && k >= n) throw new Muerte(); };
  const env = <T extends Fila>(a: Almacen<T>): Almacen<T> => ({
    list: () => a.list(), get: (id) => a.get(id),
    async insert(x) { paso(); return a.insert(x); }, async update(id, p) { paso(); return a.update(id, p); }, async remove(id) { paso(); return a.remove(id); },
  });
  const archivos: Archivos = {
    async escribir(nom, t) { paso(); if (!d.ficheros.has(nom)) d.ficheros.set(nom, t); }, async leer(nom) { return d.ficheros.get(nom) ?? null; },
    async borrar(nom) { paso(); d.ficheros.delete(nom); }, async listar() { return [...d.ficheros.keys()]; },
  };
  return { b: crearBiblioteca({ workflows: env(d.workflows), versiones: env(d.versiones), archivos, ahora: () => new Date("2026-12-03T10:00:00Z") }), escrituras: () => k };
}
async function invariantes(d: Datos) {
  const filas = await d.workflows.list();
  const versiones = await d.versiones.list();
  for (const w of filas) {
    assert.ok(!w.intencion && (w.estado === undefined || w.estado === "listo"), `fila a medias: ${w.nombre} ${w.estado}`);
    const nums = versiones.filter((v) => v.workflowId === w.id).map((v) => v.numero).sort((a, b) => a - b);
    assert.deepEqual(nums, nums.map((_, i) => i + 1));
    const actual = versiones.find((v) => v.workflowId === w.id && v.numero === w.versionActual);
    assert.ok(actual && actual.hash === w.hashActual && d.ficheros.has(actual.archivo));
  }
  const ids = new Set(filas.map((w) => w.id));
  assert.ok(versiones.every((v) => ids.has(v.workflowId)), "versión huérfana");
  const usados = new Set(versiones.map((v) => v.archivo));
  assert.deepEqual([...d.ficheros.keys()].filter((f) => !usados.has(f)), [], "archivo huérfano");
}
// Deja tres operaciones a medias a la vez (import, versión y eliminación) y devuelve los ids.
async function estadoRoto(d: Datos) {
  const sano = proceso(d).b;
  const v = (await sano.importar(ana, { nombre: "versionado", contenido: grafo(1) })).workflow.id;
  const e = (await sano.importar(ana, { nombre: "a borrar", contenido: grafo(2) })).workflow.id;
  await sano.guardarVersion(ana, e, grafo(3));
  await sano.importar(ana, { nombre: "intacto", contenido: grafo(4) });
  await assert.rejects(proceso(d, 3).b.importar(ana, { nombre: "importado a medias", contenido: grafo(5) }), Muerte);
  await assert.rejects(proceso(d, 3).b.guardarVersion(ana, v, grafo(6)), Muerte);
  await assert.rejects(proceso(d, 2).b.eliminar(ana, e), Muerte);
  return { v, e };
}

test("workflows: con tres operaciones a medias, listar/buscar nunca muestran filas pendientes, eliminándose ni versiones sin archivo", async () => {
  const d = datos();
  await estadoRoto(d);
  const b = proceso(d).b;
  for (const actor of [ana, admin]) {
    const lista = await b.listar(actor);
    assert.ok(lista.every((w) => (w.estado ?? "listo") === "listo"));
    assert.ok(!lista.some((w) => w.nombre === "importado a medias" || w.nombre === "a borrar"));
    assert.equal((await b.buscar(actor, { texto: "medias" })).length, 0);
  }
  const versionado = (await b.listar(ana)).find((w) => w.nombre === "versionado")!;
  assert.equal(versionado.versionActual, 1, "una versión a medias no se anuncia antes de sanearse");
});

test("workflows: recuperar() interrumpido en CADA escritura y repetido deja siempre un estado consistente (doble corte)", async () => {
  const medida = datos();
  await estadoRoto(medida);
  const p = proceso(medida);
  const informe = await p.b.recuperar();
  const total = p.escrituras();
  assert.ok(total >= 3, `recuperar hace ${total} escrituras`);
  assert.ok(informe.completados.length >= 2 && informe.eliminados.length === 1);
  await invariantes(medida);
  const esperado = (await proceso(medida).b.listar(admin)).map((w) => `${w.nombre}@${w.versionActual}`).sort();
  for (let n = 1; n <= total; n++) {
    const d = datos();
    await estadoRoto(d);
    await assert.rejects(proceso(d, n).b.recuperar(), Muerte, `corte ${n}`);
    // Entre el corte y la segunda recuperación tampoco hay nada a medias visible.
    assert.ok((await proceso(d).b.listar(admin)).every((w) => (w.estado ?? "listo") === "listo"));
    await proceso(d).b.recuperar();
    await invariantes(d);
    assert.deepEqual((await proceso(d).b.listar(admin)).map((w) => `${w.nombre}@${w.versionActual}`).sort(), esperado, `corte ${n}`);
  }
});

test("workflows: el primer acceso tras el reinicio lo hace un usuario AJENO: recibe 'no encontrado' y no publica nada a medias", async () => {
  const d = datos();
  const { v } = await estadoRoto(d);
  const b = proceso(d).b;
  await assert.rejects(b.obtener({ id: "luis", role: "user" }, v), /no encontrado/);
  // El saneo perezoso ocurrió (efecto de recuperación, no de autorización) y el dueño ve un estado completo.
  const w = await b.obtener(ana, v);
  assert.ok(!w.intencion && (w.estado ?? "listo") === "listo");
  assert.ok((await b.leerContenido(ana, v)) !== null);
});

// ---------------- Conversaciones del asistente ----------------
function almacenChats(filas: Map<string, ChatRecord>, muereEn = 0) {
  let k = 0;
  const paso = () => { k++; if (muereEn > 0 && k >= muereEn) throw new Muerte(); };
  const store: ChatStore = {
    list: async () => [...filas.values()].map((r) => structuredClone(r)),
    get: async (id) => (filas.has(id) ? structuredClone(filas.get(id)!) : null),
    insert: async (i) => (paso(), filas.set(i.id, structuredClone(i)), i),
    update: async (id, p) => (paso(), filas.has(id) ? (filas.set(id, { ...filas.get(id)!, ...structuredClone(p) }), filas.get(id)!) : null),
    remove: async (id) => (paso(), filas.delete(id)),
  };
  return { conv: createConversations({ store, files: { write: async () => {}, removeDir: async () => {} } }), escrituras: () => k };
}
const TROZOS = ["Hola, ", "esto es ", "una respuesta ", "larga ", "por partes."];
const modelo = (): LocalChatModel => ({
  info: () => ({ kind: "openai-compatible-local", baseUrl: "http://127.0.0.1:1", model: "guion" }),
  async *chat() { for (const t of TROZOS) yield { type: "text", text: t }; yield { type: "done", finishReason: "stop" }; },
});
const nuevoAsistente = (conv: ReturnType<typeof createConversations>) =>
  crearAsistente({ conversaciones: conv, modelo: modelo(), proveedores: {} as ReadOnlyProviders, herramientasDisponibles: () => [], guardarCada: 5 });
const invitada = { id: "ana", role: "guest" as const };

test("asistente: corte en cada escritura de un turno + recoverInterrupted: nunca queda 'generando' y el texto es prefijo del real", async () => {
  const completo = TROZOS.join("");
  const base = new Map<string, ChatRecord>();
  const sano = almacenChats(base);
  const chat = await sano.conv.create(invitada, "fijo");
  const ref = almacenChats(new Map([[chat.id, structuredClone(base.get(chat.id)!)]]));
  for await (const _ of nuevoAsistente(ref.conv).turno(invitada, chat.id, "hola")) { /* consumir */ }
  const total = ref.escrituras();
  assert.ok(total >= 4, `el turno hace ${total} escrituras`);
  for (let n = 1; n <= total; n++) {
    const filas = new Map([[chat.id, structuredClone(base.get(chat.id)!)]]);
    const roto = almacenChats(filas, n);
    try { for await (const _ of nuevoAsistente(roto.conv).turno(invitada, chat.id, "hola")) { /* consumir */ } } catch (e) { assert.ok(e instanceof Muerte, String(e)); }
    // Reinicio
    const nuevo = almacenChats(filas);
    await nuevo.conv.recoverInterrupted();
    const c = await nuevo.conv.get(invitada, chat.id);
    assert.ok(c.messages.every((m) => m.status !== "generando"), `corte ${n}: quedó generando`);
    const asist = c.messages.filter((m) => m.role === "assistant");
    assert.ok(asist.length <= 1);
    for (const m of asist) assert.ok(completo.startsWith(m.content), `corte ${n}: contenido inventado «${m.content}»`);
    if (asist.length) assert.equal(c.messages.filter((m) => m.role === "user").length, 1, "la respuesta nunca existe sin la pregunta");
    assert.equal(await nuevo.conv.recoverInterrupted(), 0, "idempotente");
  }
});

test("asistente: si la respuesta del modelo supera el máximo guardable, el mensaje no debe quedarse en 'generando' sin reinicio", async () => {
  const filas = new Map<string, ChatRecord>();
  const { conv } = almacenChats(filas);
  const chat = await conv.create(invitada);
  const enorme: LocalChatModel = { info: () => ({ kind: "openai-compatible-local", baseUrl: "", model: null }), async *chat() { for (let i = 0; i < 30; i++) yield { type: "text", text: "x".repeat(10_000) }; yield { type: "done", finishReason: "stop" }; } };
  const a = crearAsistente({ conversaciones: conv, modelo: enorme, proveedores: {} as ReadOnlyProviders, herramientasDisponibles: () => [] });
  for await (const _ of a.turno(invitada, chat.id, "escribe mucho")) { /* consumir */ }
  const c = await conv.get(invitada, chat.id);
  assert.ok(c.messages.every((m) => m.status !== "generando"));
});

// ---------------- Worker: estado del scheduler en disco ----------------
const H = "a".repeat(64);
const caps: WorkerCapabilities = { gpus: [{ index: 0, name: "GPU0", vramMb: 24000 }], models: [{ name: "base", sha256: H }], engineVersion: "1.0", activeJobs: 0, maxConcurrentJobs: 8, acceptsModelTransfer: false };
const vista = (id: string, hb: number): WorkerView => ({ id, capabilities: caps, lastHeartbeat: hb, authorizedOwners: "*", history: { completed: 0, failed: 0 } });
const trabajo = (i: number): StageRequest => ({ jobId: `j${i}`, stageId: "s1", ownerId: "u1", vramMb: 1000, models: [{ name: "base", sha256: H }] });

test("worker: cortes al guardar el scheduler en disco real: tras reiniciar se lee el estado anterior o el nuevo, nunca uno roto", async () => {
  const dir = await tmp();
  const real = createFileStateStore({ root: dir, name: "scheduler.json", allowedRoots: [dir] });
  let now = 1_000_000;
  let guardados = 0;
  let muereEn = 0;
  // Un "corte" deja además un temporal a medias junto al archivo (como si el proceso muriera dentro de save()).
  const conCorte: StateStore = {
    load: () => real.load(),
    async save(t) { guardados++; if (muereEn && guardados >= muereEn) { await writeFile(join(dir, `scheduler.json.${guardados}.tmp`), t.slice(0, 7)); throw new Muerte(); } return real.save(t); },
  };
  const s = createScheduler({ now: () => now });
  const vistos: string[] = [];
  muereEn = 4;
  for (let i = 1; i <= 6; i++) {
    s.submit(trabajo(i), [vista("w1", now)]);
    try { await saveSchedulerSnapshot(conCorte, s); vistos.push(`j${i}::s1`); } catch (e) { assert.ok(e instanceof Muerte); break; }
  }
  // Reinicio
  const r = await loadSchedulerSnapshot(real);
  assert.ok(r.ok && r.snapshot, "el último guardado completo sigue siendo legible");
  if (!r.ok || !r.snapshot) return;
  assert.deepEqual(r.snapshot.states.map((x) => x.key), vistos);
  assert.ok((await readdir(dir)).some((f) => f.endsWith(".tmp")), "el temporal roto existe pero no se lee");
  now += 10 * 60_000; // el worker dejó de latir
  const s2 = createScheduler({ now: () => now, initial: r.snapshot });
  const re = s2.sweep([]);
  assert.deepEqual(re.sort(), vistos.slice().sort());
  const otra = s2.submit(trabajo(1), [vista("w2", now)]);
  assert.ok(otra.ok && otra.attempt === 2, "al reasignar sube el intento");
  assert.equal(s2.complete("j1::s1", 1, "w1"), "discarded_late", "el resultado tardío del intento previo al reinicio se descarta");
  // Un archivo truncado (corrupción) falla cerrado.
  await writeFile(join(dir, "scheduler.json"), "{\"schemaVersion\":1,\"incar");
  const roto = await loadSchedulerSnapshot(real);
  assert.equal(roto.ok, false);
});

test("worker: si no se puede persistir el nonce, la petición NO debe ejecutarse (el código promete persistir antes de actuar)", async () => {
  const roto: StateStore = { load: async () => undefined, save: async () => { throw new Error("disco lleno"); } };
  const secret = "c".repeat(64);
  const w = createSimulatedWorker({ workerId: "w1", secret, capabilities: caps, nonceStore: roto, execMs: 1 });
  const { url } = await w.start();
  try {
    const c = createPrincipalClient({ baseUrl: url, workerId: "w1", secret, allowLoopbackHttp: true });
    const msg = { v: PROTOCOL_VERSION as 1, type: "assign" as const, key: "j1::s1", attempt: 1, jobId: "j1", stageId: "s1", ownerId: "u1", stageKind: "demo", params: {}, inputs: [], models: [{ name: "base", sha256: H }], vramMb: 1000 };
    await c.assign(msg).catch(() => undefined);
    assert.equal(w.executions(), 0);
  } finally { await w.stop(); }
});

test("worker: createCoalescedSaver nunca solapa escrituras aunque una falle, y la última petición siempre se escribe", async () => {
  let activo = 0, maxActivo = 0, escrito = "";
  let valor = "0";
  let falla = true;
  const errores: unknown[] = [];
  const saver = createCoalescedSaver(async () => {
    activo++; maxActivo = Math.max(maxActivo, activo);
    await new Promise((r) => setTimeout(r, 2));
    activo--;
    if (falla) { falla = false; throw new Error("fallo puntual"); }
    escrito = valor;
  }, (e) => errores.push(e));
  for (let i = 1; i <= 20; i++) { valor = String(i); saver.request(); }
  await saver.flush();
  assert.equal(maxActivo, 1);
  assert.equal(escrito, "20");
  assert.equal(errores.length, 1);
});

// ---------------- Vídeos largos ----------------
test("vídeos largos: reinicio en cualquier punto (estado guardado tras cada paso) no duplica ni pierde fragmentos, y descarta resultados tardíos", () => {
  const plan = planLongVideo({ duration: 10, fps: 24, cuts: [5], modelLimits: { model: "m", version: "1", maxFrames: 49, frameMultiple: 4, overlapFrames: 8 }, memoryProfile: "alto" });
  // Ejecución de referencia guardando el estado tras cada transición.
  const guardados: string[] = [];
  const disco = new Map<string, string>();
  let s: LongVideoState = createLongState("j1", plan);
  guardados.push(serializeState(s));
  for (let f = nextFragment(s); f; f = nextFragment(s)) {
    s = startFragment(s, f.id); guardados.push(serializeState(s));
    disco.set(f.id, `hash-${f.id}`);
    s = completeFragment(s, f.id, `hash-${f.id}`, attemptOf(s, f.id)); guardados.push(serializeState(s));
  }
  assert.equal(s.status, "completado");
  for (const [i, texto] of guardados.entries()) {
    let r = parseState(texto);
    const antesEnCurso = r.fragments.find((f) => f.checkpoint.state === "en_curso");
    const intentoViejo = antesEnCurso ? attemptOf(r, antesEnCurso.id) : 0;
    const enDisco = Object.fromEntries(r.fragments.filter((f) => f.checkpoint.state === "completado").map((f) => [f.id, disco.get(f.id)]));
    const rep = resumeAfterRestart(r, enDisco, r.planHash);
    r = rep.state;
    assert.ok(r.fragments.every((f) => f.checkpoint.state !== "en_curso"), `punto ${i}`);
    const yaHechos = new Set(Object.keys(enDisco));
    let ejecutados = 0;
    for (let f = nextFragment(r); f; f = nextFragment(r)) {
      assert.ok(!yaHechos.has(f.id), `punto ${i}: se repetiría ${f.id}`);
      r = startFragment(r, f.id);
      if (antesEnCurso && f.id === antesEnCurso.id) {
        assert.throws(() => completeFragment(r, f!.id, "hash-tardio", intentoViejo), /no es el vigente/);
      }
      r = completeFragment(r, f.id, `hash-${f.id}`, attemptOf(r, f.id));
      ejecutados++;
    }
    assert.equal(r.status, "completado", `punto ${i}`);
    assert.equal(ejecutados + yaHechos.size, plan.fragments.length);
  }
});

// ---------------- Etapas ----------------
test("etapas: corte durante writeManifest (temporal a medias) e intermedio dañado: se lee el manifiesto previo y solo se repite lo afectado", async () => {
  const dir = await tmp();
  const plan: PlanStage[] = [
    { stageId: "base", dependsOn: [], params: { p: 1 } },
    { stageId: "detalle", dependsOn: ["base"], params: { p: 2 } },
    { stageId: "otra", dependsOn: [], params: { p: 3 } },
  ];
  let m: Manifest = newManifest("job1", "ana");
  const keys = new Map<string, string>();
  for (const [i, st] of plan.entries()) {
    const file = await writeIntermediate(dir, st.stageId, "salida.bin", `datos-${st.stageId}`);
    const key = idempotencyKey("job1", st.stageId, hashParams(st.params), st.dependsOn.map((d) => keys.get(d)!));
    keys.set(st.stageId, key);
    m = upsertEntry(m, { stageId: st.stageId, index: i, ownerId: "ana", jobId: "job1", schemaVersion: MANIFEST_SCHEMA_VERSION, engineVersion: "1", paramsHash: hashParams(st.params), dependencies: st.dependsOn.map((d) => ({ stageId: d, key: keys.get(d)! })), files: [file], status: "done", attempts: 1, createdAt: "t", updatedAt: "t" });
  }
  await writeManifest(dir, m);
  // Corte simulado a mitad de la siguiente escritura del manifiesto: queda un temporal truncado.
  await writeFile(join(dir, "manifiesto.json.0000-corte.tmp"), "{\"schemaVersion\":1,\"jobId\":\"job1\",\"entr");
  const leido = await readManifest(dir);
  assert.deepEqual(leido, m);
  // Intermedio de "base" dañado tras el reinicio.
  await writeFile(join(dir, "base", "salida.bin"), "corrupto");
  const { hashFile } = await import("../../lib/lab/etapas/manifiesto.ts");
  const r = await planResume(plan, leido, (p) => hashFile(dir, p));
  assert.deepEqual(r.repeat, ["base", "detalle"]);
  assert.deepEqual(r.reuse, ["otra"]);
  // Manifiesto truncado en el propio destino (corrupción): error claro, no estado parcial.
  await writeFile(join(dir, "manifiesto.json"), "{\"schemaVersion\":1,");
  await assert.rejects(readManifest(dir), /dañado/);
});

// Servidor HTTP mínimo usado para asegurar que el entorno permite 127.0.0.1 (si no, las pruebas de worker fallarían por red).
test("entorno: se puede escuchar en 127.0.0.1", async () => {
  const s = createServer((_q, r) => r.end("ok"));
  await new Promise<void>((res) => s.listen(0, "127.0.0.1", () => res()));
  assert.ok((s.address() as AddressInfo).port > 0);
  await new Promise<void>((res) => s.close(() => res()));
});
