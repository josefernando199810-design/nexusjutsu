// Pruebas TRANSVERSALES de autorización (prioridad 11): cada operación con un actor ajeno responde como "no encontrado"
// (igual que si no existiera) y el almacén queda IDÉNTICO después (sin efectos secundarios). También puertas de
// aprobación/confirmación que no deben poder saltarse. SIMULADAS: almacenes en memoria; sin red real salvo 127.0.0.1.
import test from "node:test";
import assert from "node:assert/strict";
import { crearAlmacenMemoria, crearBiblioteca, ErrorBiblioteca, type Actor, type Archivos, type VersionFila, type WorkflowFila } from "../../lib/lab/workflows/biblioteca.ts";
import { ChatError, createConversations, type ChatRecord, type ChatStore } from "../../lib/lab/prompts/conversaciones.ts";
import { crearAsistente } from "../../lib/lab/prompts/asistente.ts";
import { createSendGate, type Borrador } from "../../lib/lab/prompts/borradores.ts";
import type { ReadOnlyProviders } from "../../lib/lab/prompts/seguridad.ts";
import * as G from "../../lib/lab/edicion/genjutsu-control.ts";
import { createScheduler, type StageRequest, type WorkerView } from "../../lib/lab/worker/asignacion.ts";
import { createWorkerRegistry, createRegistryVerifier, signRequest } from "../../lib/lab/worker/autenticacion.ts";
import type { WorkerCapabilities } from "../../lib/lab/worker/protocolo.ts";

const ana: Actor = { id: "ana", role: "user" };
const luis: Actor = { id: "luis", role: "user" };
const admin: Actor = { id: "root", role: "admin" };
const grafo = (seed: number) => ({ "1": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: "a.safetensors" } }, "2": { class_type: "KSampler", inputs: { model: ["1", 0], seed } } });

function biblioteca() {
  const workflows = crearAlmacenMemoria<WorkflowFila>();
  const versiones = crearAlmacenMemoria<VersionFila>();
  const ficheros = new Map<string, string>();
  let escrituras = 0;
  const archivos: Archivos = {
    async escribir(n, t) { escrituras++; ficheros.set(n, t); }, async leer(n) { return ficheros.get(n) ?? null; },
    async borrar(n) { escrituras++; ficheros.delete(n); }, async listar() { return [...ficheros.keys()]; },
  };
  const b = crearBiblioteca({ workflows, versiones, archivos, ahora: () => new Date("2026-12-03T10:00:00Z") });
  const foto = async () => JSON.stringify({ w: await workflows.list(), v: await versiones.list(), f: [...ficheros.entries()].sort(), escrituras });
  return { b, foto };
}

const noEncontrado = (e: unknown) => e instanceof ErrorBiblioteca && e.codigo === "no_encontrado" && e.message === "Workflow no encontrado.";

test("workflows: un usuario ajeno recibe 'no encontrado' en TODAS las operaciones y nada cambia (ni archivos)", async () => {
  const { b, foto } = biblioteca();
  const { workflow } = await b.importar(ana, { nombre: "privado de ana", contenido: grafo(1), etiquetas: ["secreto"] });
  await b.guardarVersion(ana, workflow.id, grafo(2));
  const antes = await foto();
  const ops: [string, () => Promise<unknown>][] = [
    ["obtener", () => b.obtener(luis, workflow.id)],
    ["versiones", () => b.versiones(luis, workflow.id)],
    ["leerContenido", () => b.leerContenido(luis, workflow.id)],
    ["leerContenido v1", () => b.leerContenido(luis, workflow.id, 1)],
    ["guardarVersion", () => b.guardarVersion(luis, workflow.id, grafo(3))],
    ["restaurar", () => b.restaurar(luis, workflow.id, 1)],
    ["clasificar", () => b.clasificar(luis, workflow.id, { nombre: "robado" })],
    ["activar", () => b.activar(luis, workflow.id, true)],
    ["cambiarVisibilidad", () => b.cambiarVisibilidad(luis, workflow.id, "compartido")],
    ["eliminar", () => b.eliminar(luis, workflow.id)],
  ];
  for (const [nombre, op] of ops) await assert.rejects(op(), noEncontrado, nombre);
  // Un id inexistente da exactamente el mismo error (no se distingue "existe pero es ajeno").
  await assert.rejects(b.obtener(luis, "no-existe"), noEncontrado);
  assert.equal((await b.listar(luis)).length, 0);
  assert.equal((await b.buscar(luis, { texto: "ana", etiquetas: ["secreto"] })).length, 0);
  // Importar el MISMO contenido como otro usuario no revela ni reutiliza el de ana.
  const propio = await b.importar(luis, { nombre: "mío", contenido: grafo(2) });
  assert.equal(propio.duplicado, false);
  assert.notEqual(propio.workflow.id, workflow.id);
  await b.eliminar(luis, propio.workflow.id);
  const despues = JSON.parse(await foto());
  const a = JSON.parse(antes);
  assert.deepEqual(despues.w, a.w);
  assert.deepEqual(despues.v, a.v);
  assert.deepEqual(despues.f, a.f);
});

test("workflows: lo compartido lo ven todos pero solo la administración lo modifica; el usuario no lo destruye", async () => {
  const { b, foto } = biblioteca();
  const { workflow } = await b.importar(admin, { nombre: "común", contenido: grafo(1), visibilidad: "compartido" });
  assert.equal((await b.obtener(luis, workflow.id)).id, workflow.id);
  const antes = await foto();
  for (const op of [() => b.guardarVersion(luis, workflow.id, grafo(9)), () => b.eliminar(luis, workflow.id), () => b.clasificar(luis, workflow.id, { nombre: "x" }), () => b.activar(luis, workflow.id, false), () => b.restaurar(luis, workflow.id, 1)]) {
    await assert.rejects(op(), (e: unknown) => e instanceof ErrorBiblioteca && e.codigo === "prohibido");
  }
  assert.equal(await foto(), antes);
});

function chats() {
  const rows = new Map<string, ChatRecord>();
  let escrituras = 0;
  const store: ChatStore = {
    list: async () => [...rows.values()].map((r) => structuredClone(r)),
    get: async (id) => (rows.has(id) ? structuredClone(rows.get(id)!) : null),
    insert: async (i) => (escrituras++, rows.set(i.id, structuredClone(i)), i),
    update: async (id, p) => (escrituras++, rows.has(id) ? (rows.set(id, { ...rows.get(id)!, ...structuredClone(p) }), rows.get(id)!) : null),
    remove: async (id) => (escrituras++, rows.delete(id)),
  };
  const ficheros: string[] = [];
  const conv = createConversations({ store, files: { write: async (r) => { ficheros.push(`w:${r}`); }, removeDir: async (r) => { ficheros.push(`rm:${r}`); } } });
  return { conv, foto: () => JSON.stringify({ rows: [...rows.entries()], escrituras, ficheros }) };
}
const es404 = (e: unknown) => e instanceof ChatError && e.status === 404;

test("asistente: chats ajenos responden 404 en todas las operaciones (también para la administración salvo eliminar) sin escribir", async () => {
  const { conv, foto } = chats();
  const g = (id: string) => ({ id, role: "guest" as const });
  const jefa = { id: "root", role: "admin" as const };
  const chat = await conv.create(g("ana"), "privado");
  const m = await conv.addMessage(g("ana"), chat.id, { role: "user", content: "mi secreto" });
  const antes = foto();
  for (const actor of [g("luis"), jefa]) {
    await assert.rejects(conv.get(actor, chat.id), es404);
    await assert.rejects(conv.rename(actor, chat.id, "x"), es404);
    await assert.rejects(conv.addMessage(actor, chat.id, { role: "user", content: "x" }), es404);
    await assert.rejects(conv.updateMessage(actor, chat.id, m.id, { content: "x" }), es404);
    await assert.rejects(conv.addAttachment(actor, chat.id, m.id, "a.png", new Uint8Array(1)), es404);
    assert.deepEqual(await conv.search(actor, "secreto"), []);
    assert.deepEqual(await conv.list(actor), []);
  }
  await assert.rejects(conv.remove(g("luis"), chat.id), es404);
  // El turno del asistente valida el acceso ANTES de escribir y antes de llamar al modelo.
  let llamadas = 0;
  const asistente = crearAsistente({ conversaciones: conv, modelo: { info: () => ({ kind: "openai-compatible-local", baseUrl: "", model: null }), async *chat() { llamadas++; yield { type: "done", finishReason: "stop" }; } }, proveedores: {} as ReadOnlyProviders, herramientasDisponibles: () => [] });
  await assert.rejects((async () => { for await (const _ of asistente.turno(g("luis"), chat.id, "hola")) { /* nada */ } })(), es404);
  assert.equal(llamadas, 0);
  assert.equal(foto(), antes);
  // La administración sí puede eliminar (decisión documentada), y se borran los adjuntos de la carpeta del dueño.
  await conv.remove(jefa, chat.id);
  assert.ok(foto().includes(`rm:usuarios/ana/chats/${chat.id}`));
});

test("borradores: un token de confirmación de otro usuario o de otro borrador no encola nada y se consume", async () => {
  const encolados: string[] = [];
  const gate = createSendGate({ availableTools: () => ["crear-imagen"], canUseReference: (a, r) => a.id === "ana" && r.id === "adj-ana", enqueue: async (_d, a) => (encolados.push(a.id), { jobId: "j" }) });
  const b: Borrador = { destino: "crear-imagen", prompt: "un gato @1", referencias: [{ numero: 1, tipo: "adjunto", id: "adj-ana", papel: "estilo" }], estilo: "Auto", calidad: "Normal" };
  const p = await gate.prepareSend(b, { id: "ana" });
  await assert.rejects(gate.confirmSend(b, p.confirmationToken, { id: "luis" }), /otro usuario/);
  await assert.rejects(gate.confirmSend(b, p.confirmationToken, { id: "ana" }), /token desconocido o ya usado/);
  await assert.rejects(gate.prepareSend(b, { id: "luis" }), /No tienes acceso/);
  const p2 = await gate.prepareSend(b, { id: "ana" });
  await assert.rejects(gate.confirmSend({ ...b, calidad: "Ultra" }, p2.confirmationToken, { id: "ana" }), /cambió/);
  for (const t of [undefined, null, 5, "", p2.confirmationToken.toUpperCase()]) await assert.rejects(gate.confirmSend(b, t as never, { id: "ana" }), /token/);
  assert.deepEqual(encolados, []);
});

test("worker: un resultado de otro worker o de un intento anterior se descarta sin cambiar el estado", () => {
  const H = "a".repeat(64);
  const caps: WorkerCapabilities = { gpus: [{ index: 0, name: "GPU0", vramMb: 24000 }], models: [{ name: "base", sha256: H }], engineVersion: "1.0", activeJobs: 0, maxConcurrentJobs: 2, acceptsModelTransfer: false };
  const now = 1_000_000;
  const vista = (id: string): WorkerView => ({ id, capabilities: caps, lastHeartbeat: now, authorizedOwners: "*", history: { completed: 0, failed: 0 } });
  const s = createScheduler({ now: () => now });
  const job: StageRequest = { jobId: "j1", stageId: "s1", ownerId: "u1", vramMb: 8000, models: [{ name: "base", sha256: H }] };
  const r = s.submit(job, [vista("w1")]);
  assert.ok(r.ok);
  if (!r.ok) return;
  const antes = JSON.stringify(s.get(r.key));
  assert.equal(s.complete(r.key, r.attempt, "w2"), "discarded_late");
  assert.equal(s.complete(r.key, r.attempt + 1, r.workerId), "discarded_late");
  assert.equal(s.complete(r.key, r.attempt - 1, r.workerId), "discarded_late");
  assert.equal(s.complete("j1::otra", 1, r.workerId), "unknown");
  assert.equal(JSON.stringify(s.get(r.key)), antes);
});

test("worker: una petición firmada con el secreto de w1 pero que dice ser w2 no autentica (ni revela si w2 existe)", () => {
  let now = 5_000_000;
  const reg = createWorkerRegistry({ now: () => now });
  const w1 = reg.pair(reg.createPairingCode(), "uno") as { workerId: string; secret: string };
  const w2 = reg.pair(reg.createPairingCode(), "dos") as { workerId: string; secret: string };
  const v = createRegistryVerifier(reg, { now: () => now });
  const firmar = (workerId: string, secret: string) => signRequest({ workerId, secret, method: "POST", path: "/v1/assign", host: "h", body: "{}", now });
  const suplantado = firmar(w2.workerId, w1.secret);
  const r = v.verify({ method: "POST", path: "/v1/assign", host: "h", headers: suplantado, body: "{}" });
  assert.equal(r.ok, false);
  const inexistente = v.verify({ method: "POST", path: "/v1/assign", host: "h", headers: firmar("w-no-existe", w1.secret), body: "{}" });
  assert.equal(!r.ok && r.reason, "firma_invalida");
  assert.equal(!inexistente.ok && inexistente.reason, "firma_invalida");
  reg.revoke(w1.workerId);
  now += 1;
  const revocado = v.verify({ method: "POST", path: "/v1/assign", host: "h", headers: firmar(w1.workerId, w1.secret), body: "{}" });
  assert.equal(!revocado.ok && revocado.reason, "worker_revocado");
});

// ---- GENJUTSU: la aprobación del clip de prueba no se puede reutilizar para otro panel ----
const depsG: G.FlowDeps = {
  access: { userId: "ana", canUseReference: () => true },
  consent: { find: (_u, identityId, referenceId) => ({ identityId, referenceId, grantedBy: "ana", at: "2026-12-01T00:00:00Z", statement: "Consiento." }) },
  now: () => "2026-12-03T10:00:00Z",
};
const val = (r: G.Result<G.FlowSession>) => { assert.ok(r.ok, r.ok ? "" : r.errors.join(" ")); return (r as { ok: true; value: G.FlowSession }).value; };

test("GENJUTSU: cambiar el panel por la vía normal (updatePanel) invalida prueba y aprobación", () => {
  let s = G.startFlow("ana", G.assignReference(G.buildPanel("v1", 10, G.simulateDetection(2)), "id1", "refA"));
  s = val(G.confirmDetection(s));
  s = val(G.requestTest(s, depsG));
  s = val(G.registerTestClip(s, "clip-1"));
  s = val(G.approveTest(s, "clip-1", depsG));
  s = val(G.updatePanel(s, G.assignReference(s.panel, "id2", "refB")));
  assert.equal(s.state, "asignar");
  assert.equal(s.testClipId, undefined);
  assert.equal(s.approval, undefined);
  s = val(G.requestTest(s, depsG));
  assert.equal(G.approveTest(s, "clip-1", depsG).ok, false);
  assert.equal(G.startRender(s, depsG).ok, false);
});

test("GENJUTSU: volver a «asignar» con confirmDetection desde «aprobar» no debe conservar la aprobación del clip antiguo", () => {
  let s = G.startFlow("ana", G.assignReference(G.buildPanel("v1", 10, G.simulateDetection(2)), "id1", "refA"));
  s = val(G.confirmDetection(s));
  s = val(G.requestTest(s, depsG));
  s = val(G.registerTestClip(s, "clip-1"));
  s = val(G.approveTest(s, "clip-1", depsG));
  const vuelta = G.confirmDetection(s); // aprobar -> asignar está permitido por TRANSITIONS
  if (!vuelta.ok) return; // si se prohíbe la transición, también es correcto
  s = vuelta.value;
  assert.equal(s.testClipId, undefined, "la prueba antigua debe invalidarse");
  assert.equal(s.approval, undefined, "la aprobación antigua debe invalidarse");
  s = val(G.updatePanel(s, G.assignReference(s.panel, "id2", "refB")));
  s = val(G.requestTest(s, depsG));
  assert.equal(G.approveTest(s, "clip-1", depsG).ok, false, "no se puede aprobar un clip generado con otro panel");
});
