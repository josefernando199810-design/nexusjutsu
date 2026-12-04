// Pruebas TRANSVERSALES de recursos (prioridad 11): entradas enormes que deben rechazarse con un límite claro y rápido
// (sin colgarse ni agotar memoria): máscaras de resolución gigante, polígonos/trazos con miles de vértices, prompts de
// 10 MB, cuerpos HTTP grandes. Cada prueba lleva un presupuesto de tiempo. Las `todo` NO ejecutan el caso que colgaría:
// usan tamaños pequeños o extrapolan una medición, y documentan el fallo (docs/lab/pruebas/F16_TRANSVERSAL.md).
import test from "node:test";
import assert from "node:assert/strict";
import { feather, grow, newRaster, rasterPolygon, rasterRect, rasterStrokes } from "../../lib/lab/edicion/mascaras.ts";
import { validateRegions, type RegionSpec } from "../../lib/lab/edicion/regiones.ts";
import { ChatError, createConversations, sanitizeDisplayName, type ChatRecord, type ChatStore } from "../../lib/lab/prompts/conversaciones.ts";
import { crearAsistente } from "../../lib/lab/prompts/asistente.ts";
import { validateDraft } from "../../lib/lab/prompts/borradores.ts";
import type { ReadOnlyProviders } from "../../lib/lab/prompts/seguridad.ts";
import { crearAlmacenMemoria, crearBiblioteca, type Archivos, type VersionFila, type WorkflowFila } from "../../lib/lab/workflows/biblioteca.ts";
import { motivoRutaInsegura } from "../../lib/lab/importador/rutas.ts";
import { createPrincipalClient, createSimulatedWorker } from "../../lib/lab/worker/simulado.ts";
import { createFileStateStore, MAX_STATE_BYTES } from "../../lib/lab/worker/persistencia.ts";
import type { WorkerCapabilities } from "../../lib/lab/worker/protocolo.ts";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DIEZ_MB = "x".repeat(10 * 1024 * 1024);
const rapido = async (ms: number, f: () => unknown | Promise<unknown>) => { const t = performance.now(); await f(); const d = performance.now() - t; assert.ok(d < ms, `tardó ${Math.round(d)} ms (presupuesto ${ms} ms)`); };

test("máscaras: resoluciones gigantes, negativas, no enteras o no finitas se rechazan sin reservar memoria", async () => {
  await rapido(200, () => {
    for (const [w, h] of [[100_000, 100_000], [64_001, 1000], [8001, 8000], [0, 10], [-1, 10], [1.5, 10], [Number.NaN, 1], [Infinity, 1], [2 ** 31, 2]]) {
      assert.throws(() => newRaster(w, h), /Resolución/, `${w}x${h}`);
      assert.throws(() => rasterRect(w, h, { x: 0, y: 0, w: 1, h: 1 }), /Resolución/);
    }
  });
  assert.throws(() => grow(newRaster(4, 4), 257), /máx/);
  assert.throws(() => grow(newRaster(4, 4), Number.NaN), /no válido/);
  assert.throws(() => feather(newRaster(4, 4), 1e9), /no válido/);
  assert.throws(() => rasterStrokes(8, 8, [{ mode: "pincel", size: 2, points: [{ x: 0, y: 0 }] }]), /Trazo/);
});

test("máscaras: un polígono con cientos de miles de vértices debe rechazarse por límite", () => {
  const pts = Array.from({ length: 200_000 }, (_, i) => ({ x: 0.5 + 0.4 * Math.cos(i), y: 0.5 + 0.4 * Math.sin(i) }));
  assert.throws(() => rasterPolygon(16, 16, pts), /vértices|puntos|demasiad/);
});

test("máscaras: trazos con decenas de miles de puntos de pincel máximo deben rechazarse por límite", () => {
  const points = Array.from({ length: 50_000 }, (_, i) => ({ x: (i % 100) / 100, y: 0.5 }));
  assert.throws(() => rasterStrokes(8, 8, [{ mode: "pincel", size: 1, points }]), /puntos|demasiad/);
});

test("máscaras: feather/grow de radio 256 sobre la resolución máxima permitida (64 MP) deben acotarse", () => {
  const m = newRaster(256, 256);
  m.data.fill(255);
  // Mínimo de 3 mediciones: con toda la suite en paralelo la CPU está compartida y una sola medición puede inflarse.
  let mejor = Infinity;
  for (let i = 0; i < 3; i++) { const t = performance.now(); feather(m, 256); mejor = Math.min(mejor, performance.now() - t); }
  const porPx = mejor / (256 * 256);
  const estimadoSeg = (porPx * 64_000_000) / 1000;
  assert.ok(estimadoSeg < 30, `feather a 64 MP con r=256 tardaría ≈ ${Math.round(estimadoSeg)} s`);
});

test("regiones: un prompt de 10 MB o un polígono de 100 000 vértices deben dar error de validación", () => {
  const r: RegionSpec = { id: 1, type: "objeto" as RegionSpec["type"], prompt: DIEZ_MB, strength: 0.5, references: [], start: 0, end: 1, keyframes: [{ t: 0, shape: { kind: "poligono", points: Array.from({ length: 100_000 }, (_, i) => ({ x: (i % 2) * 0.5, y: i / 100_000 })) } }], priority: 1 };
  const v = validateRegions([r], 5, { userId: "ana", canUseReference: () => true });
  assert.ok(v.errors.length >= 2, v.errors.join(" "));
});

function chats() {
  const rows = new Map<string, ChatRecord>();
  let escrituras = 0;
  const store: ChatStore = {
    list: async () => [...rows.values()].map((r) => structuredClone(r)),
    get: async (id) => (rows.has(id) ? structuredClone(rows.get(id)!) : null),
    insert: async (i) => (escrituras++, rows.set(i.id, structuredClone(i)), i),
    update: async (id, p) => (escrituras++, rows.has(id) ? (rows.set(id, { ...rows.get(id)!, ...structuredClone(p) }), rows.get(id)!) : null),
    remove: async (id) => rows.delete(id),
  };
  return { conv: createConversations({ store, files: { write: async () => {}, removeDir: async () => {} } }), escrituras: () => escrituras, rows };
}

test("asistente: un mensaje de 10 MB se rechaza antes de escribir nada y sin llamar al modelo", async () => {
  const { conv, escrituras } = chats();
  const ana = { id: "ana", role: "guest" as const };
  const chat = await conv.create(ana);
  const antes = escrituras();
  let llamadas = 0;
  const a = crearAsistente({ conversaciones: conv, modelo: { info: () => ({ kind: "openai-compatible-local", baseUrl: "", model: null }), async *chat() { llamadas++; yield { type: "done", finishReason: "stop" }; } }, proveedores: {} as ReadOnlyProviders, herramientasDisponibles: () => [] });
  await rapido(2000, async () => {
    await assert.rejects((async () => { for await (const _ of a.turno(ana, chat.id, DIEZ_MB)) { /* nada */ } })(), (e: unknown) => e instanceof ChatError && e.status === 400);
    await assert.rejects(conv.addMessage(ana, chat.id, { role: "user", content: DIEZ_MB }), /demasiado largo/);
    await assert.rejects(conv.updateMessage(ana, chat.id, "x", { content: DIEZ_MB }), /demasiado largo/);
  });
  assert.equal(escrituras(), antes);
  assert.equal(llamadas, 0);
  assert.equal((await conv.get(ana, chat.id)).messages.length, 0);
  const r = await conv.rename(ana, chat.id, DIEZ_MB);
  assert.equal(r.title.length, 120);
  assert.ok(sanitizeDisplayName(DIEZ_MB).length <= 100);
  assert.deepEqual(validateDraft({ destino: "crear-imagen", prompt: DIEZ_MB, referencias: [], estilo: "Auto", calidad: "Normal" }, ["crear-imagen"]).ok, false);
});

test("asistente: los adjuntos deberían tener un tamaño máximo", async () => {
  const { conv } = chats();
  const ana = { id: "ana", role: "guest" as const };
  const chat = await conv.create(ana);
  const m = await conv.addMessage(ana, chat.id, { role: "user", content: "x" });
  await assert.rejects(conv.addAttachment(ana, chat.id, m.id, "enorme.bin", new Uint8Array(64 * 1024 * 1024)));
});

test("workflows: 10 MB (texto u objeto) y 6000 nodos se rechazan rápido sin escribir", async () => {
  const workflows = crearAlmacenMemoria<WorkflowFila>();
  const versiones = crearAlmacenMemoria<VersionFila>();
  let escrituras = 0;
  const archivos: Archivos = { async escribir() { escrituras++; }, async leer() { return null; }, async borrar() { escrituras++; } };
  const b = crearBiblioteca({ workflows, versiones, archivos });
  const u = { id: "ana", role: "user" as const };
  await rapido(3000, async () => {
    await assert.rejects(b.importar(u, { nombre: "x", contenido: JSON.stringify({ "1": { class_type: "A", inputs: { t: DIEZ_MB } } }) }), /tamaño/);
    await assert.rejects(b.importar(u, { nombre: "x", contenido: { "1": { class_type: "A", inputs: { t: DIEZ_MB } } } }), /tamaño/);
    await assert.rejects(b.importar(u, { nombre: "x", contenido: Object.fromEntries(Array.from({ length: 6000 }, (_, i) => [String(i), { class_type: "A", inputs: {} }])) }), /nodos/);
    await assert.rejects(b.importar(u, { nombre: "x", contenido: { "1": { class_type: "A", inputs: { l: Array.from({ length: 600_000 }, () => 0) } } } }), /demasiados valores/);
  });
  assert.equal(escrituras, 0);
  assert.equal((await workflows.list()).length, 0);
});

test("importador: una ruta de 10 MB se rechaza por longitud antes de cualquier análisis", async () => {
  await rapido(200, () => {
    assert.match(motivoRutaInsegura("/" + DIEZ_MB, "linux")!, /larga/);
    assert.match(motivoRutaInsegura("C:\\" + DIEZ_MB, "win32")!, /larga/);
  });
});

test("worker: estado de más de 32 MB se rechaza al guardar", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nexus-transversal-recursos-"));
  const s = createFileStateStore({ root: dir, name: "estado.json" });
  await assert.rejects(s.save("x".repeat(MAX_STATE_BYTES + 1)), /demasiado grande/);
});

test("worker: un cuerpo de 2 MB recibe 413 sin autenticarse ni ejecutar nada", async () => {
  const H = "a".repeat(64);
  const caps: WorkerCapabilities = { gpus: [{ index: 0, name: "GPU0", vramMb: 24000 }], models: [{ name: "base", sha256: H }], engineVersion: "1.0", activeJobs: 0, maxConcurrentJobs: 2, acceptsModelTransfer: false };
  const secret = "d".repeat(64);
  const w = createSimulatedWorker({ workerId: "w1", secret, capabilities: caps });
  const { url } = await w.start();
  try {
    const c = createPrincipalClient({ baseUrl: url, workerId: "w1", secret, allowLoopbackHttp: true });
    await rapido(5000, async () => {
      const r = await c.raw("POST", "/v1/assign", "x".repeat(2 * 1024 * 1024));
      assert.equal(r.status, 413);
    });
    assert.equal(w.executions(), 0);
  } finally { await w.stop(); }
});
