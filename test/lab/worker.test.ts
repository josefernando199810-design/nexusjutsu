// Pruebas SIMULADAS de Nexus Worker (Fase 17): sin GPU, sin modelos reales, solo 127.0.0.1.
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createHash } from "node:crypto";
import * as A from "../../lib/lab/worker/autenticacion.ts";
import { assign, createScheduler, type StageRequest, type WorkerView } from "../../lib/lab/worker/asignacion.ts";
import { createWorkerTempStore, planTransfer } from "../../lib/lab/worker/archivos.ts";
import { createPrincipalClient, createSimulatedWorker, SIMULATION_LABEL } from "../../lib/lab/worker/simulado.ts";
import { PROTOCOL_VERSION, largestSingleGpuVramMb, stageKey, validateMessage, type WorkerCapabilities } from "../../lib/lab/worker/protocolo.ts";

const H = (c: string) => c.repeat(64);
const caps = (gpus: number[], over: Partial<WorkerCapabilities> = {}): WorkerCapabilities => ({
  gpus: gpus.map((vramMb, index) => ({ index, name: `GPU${index}`, vramMb })),
  models: [{ name: "base", sha256: H("a") }],
  engineVersion: "1.0", activeJobs: 0, maxConcurrentJobs: 2, acceptsModelTransfer: false, ...over,
});
const worker = (id: string, c: WorkerCapabilities, over: Partial<WorkerView> = {}, now = 1000): WorkerView => ({
  id, capabilities: c, lastHeartbeat: now, authorizedOwners: "*", history: { completed: 0, failed: 0 }, ...over,
});
const job = (over: Partial<StageRequest> = {}): StageRequest => ({
  jobId: "j1", stageId: "s1", ownerId: "u1", vramMb: 8000, models: [{ name: "base", sha256: H("a") }], ...over,
});

// ---- Autenticación ----
function pairedSetup(t0 = 1_000_000) {
  let now = t0;
  const reg = A.createWorkerRegistry({ now: () => now });
  const code = reg.createPairingCode(60_000);
  const p = reg.pair(code, "mi-pc");
  assert.ok(!("error" in p));
  const v = A.createRegistryVerifier(reg, { now: () => now });
  const req = (over: Record<string, unknown> = {}, body = "{}") => {
    const o = { workerId: (p as any).workerId, secret: (p as any).secret, method: "POST", path: "/v1/assign", body, now, ...over };
    return { method: o.method as string, path: (over.reqPath as string) ?? o.path, headers: A.signRequest(o as any), body };
  };
  return { reg, v, p: p as { workerId: string; secret: string }, req, advance: (ms: number) => (now += ms), code };
}

test("firma válida se acepta y el registro no guarda el secreto", () => {
  const s = pairedSetup();
  assert.deepEqual(s.v.verify(s.req()), { ok: true, workerId: s.p.workerId });
  const rec = s.reg.get(s.p.workerId)!;
  assert.notEqual(rec.verifier, s.p.secret);
  assert.equal(JSON.stringify(rec).includes(s.p.secret), false);
});

test("firma inválida: cuerpo, ruta o secreto alterados", () => {
  const s = pairedSetup();
  const r = s.req();
  assert.equal((s.v.verify({ ...r, body: '{"x":1}' }) as any).reason, "firma_invalida");
  assert.equal((s.v.verify({ ...r, path: "/v1/otra" }) as any).reason, "firma_invalida");
  const bad = s.req({ secret: "otro-secreto" });
  assert.equal((s.v.verify(bad) as any).reason, "firma_invalida");
  assert.equal((s.v.verify({ ...r, headers: {} }) as any).reason, "falta_cabecera");
});

test("firma caducada o del futuro fuera de ±60 s", () => {
  const s = pairedSetup();
  const old = s.req({ now: 1_000_000 - 61_000 });
  assert.equal((s.v.verify(old) as any).reason, "fuera_de_ventana");
  const fut = s.req({ now: 1_000_000 + 61_000 });
  assert.equal((s.v.verify(fut) as any).reason, "fuera_de_ventana");
  assert.equal(s.v.verify(s.req({ now: 1_000_000 - 59_000 })).ok, true);
});

test("petición repetida (mismo nonce) se rechaza", () => {
  const s = pairedSetup();
  const r = s.req({ nonce: "n-1" });
  assert.equal(s.v.verify(r).ok, true);
  assert.equal((s.v.verify(r) as any).reason, "nonce_repetido");
});

test("worker revocado y desconocido: sin firma válida ambos dan el mismo error genérico", () => {
  const s = pairedSetup();
  assert.equal(s.reg.revoke(s.p.workerId), true);
  assert.equal((s.v.verify(s.req()) as any).reason, "worker_revocado", "con firma válida sí se informa la revocación");
  const sinSecreto = s.req({ secret: "no-lo-se" });
  const desconocido = s.req({ workerId: "w_x", secret: "no-lo-se" });
  assert.equal((s.v.verify(sinSecreto) as any).reason, "firma_invalida");
  assert.equal((s.v.verify(desconocido) as any).reason, "firma_invalida");
  assert.equal(s.reg.isRevoked("w_x"), true, "desconocido cuenta como revocado");
});

test("firma: dirección, host y query van en la cadena canónica", () => {
  const s = pairedSetup();
  const base = { workerId: s.p.workerId, secret: s.p.secret, method: "GET", path: "/v1/x", now: 1_000_000 };
  const h = A.signRequest({ ...base, host: "a:1" });
  const v = (hdr: any, over: any = {}) => s.v.verify({ method: "GET", path: "/v1/x", host: "a:1", headers: hdr, ...over });
  assert.equal((v(h, { host: "b:1" }) as any).reason, "firma_invalida");
  assert.equal((v(h, { path: "/v1/x?y=1" }) as any).reason, "firma_invalida");
  const refl = A.signRequest({ ...base, host: "a:1", direction: "worker->principal" });
  assert.equal((v(refl) as any).reason, "firma_invalida");
  assert.equal(v(h).ok, true);
});

test("caché de nonces acotada por tamaño y podada por tiempo", () => {
  let now = 1_000_000;
  const key = A.deriveSigningKey("s");
  const v = A.createVerifier({ lookup: () => ({ signingKey: key, revoked: false }), now: () => now, maxNonces: 3 });
  const go = (n: string) => v.verify({ method: "GET", path: "/", headers: A.signRequest({ workerId: "w", secret: "s", method: "GET", path: "/", now, nonce: n }) });
  assert.equal(go("a").ok && go("b").ok && go("c").ok, true);
  assert.equal((go("d") as any).reason, "demasiadas_peticiones");
  now += 130_000;
  assert.equal(go("d").ok, true, "tras caducar se poda");
});

test("código de emparejamiento: un solo uso y caduca", () => {
  const s = pairedSetup();
  assert.ok("error" in s.reg.pair(s.code, "otro"), "ya usado");
  const c2 = s.reg.createPairingCode(1000);
  s.advance(1001);
  const r = s.reg.pair(c2, "tarde");
  assert.ok("error" in r && /caducado/.test(r.error));
  assert.ok("error" in s.reg.pair("INVENTADO", "x"));
});

test("transporte: exige https salvo http en 127.0.0.1 explícito", () => {
  assert.doesNotThrow(() => A.assertSecureUrl("https://pc.tailnet.ts.net:8443"));
  assert.throws(() => A.assertSecureUrl("http://pc.tailnet.ts.net"), /HTTPS/);
  assert.throws(() => A.assertSecureUrl("http://127.0.0.1:1"), /HTTPS/);
  assert.doesNotThrow(() => A.assertSecureUrl("http://127.0.0.1:1", { allowLoopbackHttp: true }));
  assert.throws(() => A.assertSecureUrl("http://10.0.0.5", { allowLoopbackHttp: true }), /HTTPS/);
  assert.equal(A.safeEqualHex("ab", "abc"), false);
});

// ---- Protocolo ----
test("VRAM: se toma la mayor GPU, nunca la suma", () => {
  assert.equal(largestSingleGpuVramMb(caps([12000, 12000])), 12000);
  assert.equal(validateMessage({ v: 2, type: "heartbeat" }) !== null, true);
  assert.equal(validateMessage({ v: PROTOCOL_VERSION, type: "register", capabilities: { gpus: [], models: [{ sha256: "x" }] } }) !== null, true);
});

// ---- Asignación ----
test("dos GPUs de 12 GB no sirven para una etapa de 20 GB; una de 24 GB sí", () => {
  const w2 = worker("dos", caps([12000, 12000]));
  const r = assign(job({ vramMb: 20000 }), [w2], { now: 1000 });
  assert.ok(!r.ok && r.reason === "sin_gpu_suficiente");
  const w1 = worker("una", caps([24000]));
  const r2 = assign(job({ vramMb: 20000 }), [w2, w1], { now: 1000 });
  assert.ok(r2.ok && r2.workerId === "una");
});

test("sin modelo requerido: rechaza; con transferencia autorizada y aceptada: asigna", () => {
  const need = { name: "nuevo", sha256: H("b") };
  const w = worker("w", caps([24000]));
  const r = assign(job({ models: [need] }), [w], { now: 1000 });
  assert.ok(!r.ok && r.reason === "sin_modelo");
  const sinAutorizar = worker("w2", caps([24000], { acceptsModelTransfer: true }));
  assert.ok(!assign(job({ models: [need] }), [sinAutorizar], { now: 1000 }).ok);
  const r2 = assign(job({ models: [need], transferableSha256: [H("b")] }), [sinAutorizar], { now: 1000 });
  assert.ok(r2.ok && r2.transfer.length === 1);
});

test("elige menor carga, luego mejor historial; respeta límites y autorización", () => {
  const a = worker("a", caps([24000], { activeJobs: 1 }));
  const b = worker("b", caps([24000], { activeJobs: 0 }));
  const r = assign(job(), [a, b], { now: 1000 });
  assert.ok(r.ok && r.workerId === "b");
  const c = worker("c", caps([24000]), { history: { completed: 1, failed: 9 } });
  const d = worker("d", caps([24000]), { history: { completed: 9, failed: 1 } });
  const r2 = assign(job(), [c, d], { now: 1000 });
  assert.ok(r2.ok && r2.workerId === "d");
  const lleno = worker("l", caps([24000], { activeJobs: 2 }));
  const r3 = assign(job(), [lleno], { now: 1000 });
  assert.ok(!r3.ok && r3.reason === "sin_capacidad");
  const ajeno = worker("x", caps([24000]), { authorizedOwners: ["otro"] });
  const r4 = assign(job(), [ajeno], { now: 1000 });
  assert.ok(!r4.ok && r4.reason === "no_autorizado");
  const rev = worker("r", caps([24000]), { revoked: true });
  assert.ok(!assign(job(), [rev], { now: 1000 }).ok);
});

test("idempotencia: reenviar la misma etapa no duplica ejecución ni consume cupo", () => {
  const now = 1000;
  const s = createScheduler({ now: () => now });
  const ws = [worker("a", caps([24000], { maxConcurrentJobs: 1 }))];
  const r1 = s.submit(job(), ws);
  const r2 = s.submit(job(), ws);
  assert.ok(r1.ok && r2.ok && !(r1 as any).duplicate && (r2 as any).duplicate);
  assert.equal((r2 as any).attempt, (r1 as any).attempt);
  assert.equal(s.loadOf("a"), 1);
});

test("latido vencido: la etapa vuelve a la cola y se reasigna; resultado tardío descartado", () => {
  let now = 1000;
  const s = createScheduler({ now: () => now, heartbeatTimeoutMs: 30_000 });
  const a = worker("a", caps([24000]), {}, 1000);
  const b = worker("b", caps([24000]), {}, 1000);
  const r1 = s.submit(job(), [a]);
  assert.ok(r1.ok && r1.workerId === "a" && r1.attempt === 1);
  now = 1000 + 31_000;
  const aStale = worker("a", caps([24000]), {}, 1000);
  const bFresh = worker("b", caps([24000]), {}, now);
  assert.deepEqual(s.sweep([aStale, bFresh]), [stageKey("j1", "s1")]);
  assert.equal(s.get(stageKey("j1", "s1"))!.status, "queued");
  const r2 = s.submit(job(), [aStale, bFresh]);
  assert.ok(r2.ok && r2.workerId === "b" && r2.attempt === 2 && !(r2 as any).duplicate);
  // a reaparece con el resultado del intento 1: se descarta
  assert.equal(s.complete(stageKey("j1", "s1"), 1, "a"), "discarded_late");
  assert.equal(s.get(stageKey("j1", "s1"))!.status, "assigned");
  assert.equal(s.complete(stageKey("j1", "s1"), 2, "b"), "accepted");
  assert.equal(s.complete(stageKey("j1", "s1"), 2, "b"), "discarded_late", "no se acepta dos veces");
  void bFresh;
});

test("cancelación: descarta resultados posteriores y no permite reasignar", () => {
  const s = createScheduler({ now: () => 1000 });
  const ws = [worker("a", caps([24000]))];
  const r = s.submit(job(), ws);
  assert.ok(r.ok);
  assert.deepEqual(s.cancel(stageKey("j1", "s1")), { workerId: "a", attempt: 1 });
  assert.equal(s.complete(stageKey("j1", "s1"), 1, "a"), "discarded_late");
  const again = s.submit(job(), ws);
  assert.ok(!again.ok && again.reason === "cancelada");
  assert.equal(s.cancel(stageKey("j1", "s1")), undefined);
});

// ---- Archivos ----
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
test("plan de envío mínimo y autorización por usuario/trabajo", () => {
  const available = [{ id: "img", sha256: sha("1"), bytes: 1 }, { id: "otra", sha256: sha("2"), bytes: 1 }];
  const sched = createScheduler({ now: () => 1000 });
  const w = worker("w", caps([24000]), { authorizedOwners: ["u1"] });
  assert.ok(sched.submit(job(), [w]).ok);
  const st = sched.get(stageKey("j1", "s1"));
  const base = { ownerId: "u1", jobId: "j1", available, neededIds: ["img", "img"], target: w, stage: st, attempt: 1, now: 1000 };
  const ok = planTransfer(base);
  assert.ok(ok.ok && ok.files.length === 1 && ok.omitted[0] === "otra");
  assert.ok(!planTransfer({ ...base, ownerId: "u2" }).ok);
  assert.ok(!planTransfer({ ...base, target: { ...w, authorizedJobs: ["j9"] } }).ok);
  assert.ok(!planTransfer({ ...base, neededIds: ["falta"] }).ok);
});

test("planTransfer rechaza revocado, latido vencido y destino no asignado", () => {
  const available = [{ id: "img", sha256: sha("1"), bytes: 1 }];
  const sched = createScheduler({ now: () => 1000 });
  const w = worker("w", caps([24000]));
  sched.submit(job(), [w]);
  const st = sched.get(stageKey("j1", "s1"));
  const base = { ownerId: "u1", jobId: "j1", available, neededIds: ["img"], target: w, stage: st, attempt: 1, now: 1000 };
  assert.ok(planTransfer(base).ok);
  assert.ok(!planTransfer({ ...base, target: { ...w, revoked: true } }).ok, "revocado en la vista");
  assert.ok(!planTransfer({ ...base, isRevoked: () => true }).ok, "revocado en el registro");
  assert.ok(!planTransfer({ ...base, now: 1000 + 31_000 }).ok, "latido vencido");
  assert.ok(!planTransfer({ ...base, target: { ...w, id: "otro" } }).ok, "no es el worker asignado");
  assert.ok(!planTransfer({ ...base, attempt: 2 }).ok, "intento distinto");
  assert.ok(!planTransfer({ ...base, stage: undefined }).ok, "sin etapa");
});

test("revocar en el registro se refleja en el scheduler (una sola fuente de verdad)", () => {
  const reg = A.createWorkerRegistry();
  const p = reg.pair(reg.createPairingCode(), "x") as { workerId: string };
  const s = createScheduler({ now: () => 1000, isRevoked: reg.isRevoked });
  const w = worker(p.workerId, caps([24000]));
  const r = s.submit(job(), [w]);
  assert.ok(r.ok);
  reg.revoke(p.workerId);
  assert.deepEqual(s.sweep([w]), [stageKey("j1", "s1")]);
  assert.ok(!s.submit(job(), [w]).ok);
});

test("idempotencia por usuario; etapa fallida solo se reintenta de forma explícita", () => {
  const s = createScheduler({ now: () => 1000 });
  const ws = [worker("a", caps([24000]))];
  assert.ok(s.submit(job(), ws).ok);
  const otro = s.submit(job({ ownerId: "u2" }), ws);
  assert.ok(!otro.ok && otro.reason === "conflicto");
  assert.equal(s.get(stageKey("j1", "s1"))!.job.ownerId, "u1");
  assert.equal(s.complete(stageKey("j1", "s1"), 1, "a", false), "accepted");
  const dup = s.submit(job(), ws);
  assert.ok(dup.ok && dup.duplicate);
  const re = s.submit(job(), ws, { retry: true });
  assert.ok(re.ok && !re.duplicate && re.attempt === 2);
});

test("reasignar vuelve a comprobar authorizedOwners", () => {
  const s = createScheduler({ now: () => 1000 });
  assert.ok(s.submit(job(), [worker("a", caps([24000]))]).ok);
  const sinPermiso = worker("a", caps([24000]), { authorizedOwners: ["otro"] });
  assert.deepEqual(s.sweep([sinPermiso]), [stageKey("j1", "s1")]);
});

test("almacén temporal del worker: verifica hash, rutas, limpia y caduca", async () => {
  const root = await mkdtemp(join(tmpdir(), "nxw-"));
  let now = 0;
  try {
    const st = createWorkerTempStore({ root, ttlMs: 1000, now: () => now });
    await st.put("j1::s1", "img", Buffer.from("hola"), sha("hola"));
    assert.equal(Buffer.from(await st.read("j1::s1", "img")).toString(), "hola");
    await assert.rejects(st.put("j1::s1", "img2", Buffer.from("x"), sha("y")), /sha256/);
    await assert.rejects(st.put("j1::s1", "../fuera", Buffer.from("x"), sha("x")), /no válido/);
    await assert.rejects(st.put("../x", "a", Buffer.from("x"), sha("x")), /no válida/);
    for (const bad of ["NUL", "con.txt", "COM1", "lpt9.x", "a.", "a b"]) await assert.rejects(st.put("j1::s1", bad, Buffer.from("x"), sha("x")), /no válido/, bad);
    await st.put("j1::s1", "Foto.png", Buffer.from("x"), sha("x"));
    await assert.rejects(st.put("j1::s1", "foto.PNG", Buffer.from("x"), sha("x")), /mayúsculas/);
    await st.cleanup("j1::s1");
    assert.deepEqual(await readdir(root), []);
    await st.put("j2::s1", "img", Buffer.from("a"), sha("a"));
    now = 2000;
    assert.deepEqual(await st.sweepExpired(), [sha("j2::s1")]);
    assert.deepEqual(await readdir(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("claves 'j::_s' y 'j_::s' ya no comparten directorio", async () => {
  const root = await mkdtemp(join(tmpdir(), "nxw-"));
  try {
    const st = createWorkerTempStore({ root, ttlMs: 1000 });
    await st.put("j::_s", "f", Buffer.from("A"), sha("A"));
    await st.put("j_::s", "f", Buffer.from("B"), sha("B"));
    assert.equal(Buffer.from(await st.read("j::_s", "f")).toString(), "A");
    await st.cleanup("j_::s");
    assert.equal(Buffer.from(await st.read("j::_s", "f")).toString(), "A");
  } finally { await rm(root, { recursive: true, force: true }); }
});

// ---- Extremo a extremo con worker simulado por HTTP local ----
test("extremo a extremo: emparejar, firmar, asignar, idempotencia, resultado SIMULACIÓN, cancelar, rechazos", async () => {
  const reg = A.createWorkerRegistry();
  const p = reg.pair(reg.createPairingCode(), "sim") as { workerId: string; secret: string };
  const c = caps([24000]);
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: c, execMs: 20 });
  const { url } = await w.start();
  try {
    const client = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
    assert.equal((await client.capabilities()).gpus[0].vramMb, 24000);
    const sched = createScheduler({ isRevoked: reg.isRevoked });
    const view = worker(p.workerId, c, {}, Date.now());
    const j = job();
    const sub = sched.submit(j, [view]);
    assert.ok(sub.ok && !sub.duplicate);
    const msg = { v: PROTOCOL_VERSION as 1, type: "assign" as const, key: sub.key!, attempt: (sub as any).attempt, jobId: j.jobId, stageId: j.stageId, ownerId: j.ownerId, stageKind: "demo", params: {}, inputs: [], models: j.models, vramMb: j.vramMb };
    assert.equal((await client.assign(msg)).duplicate, false);
    assert.equal((await client.assign(msg)).duplicate, true);
    assert.equal(w.executions(), 1);
    let polled = await client.poll(msg.key);
    for (let i = 0; i < 50 && polled.status !== "done"; i++) { await new Promise((r) => setTimeout(r, 10)); polled = await client.poll(msg.key); }
    assert.equal(polled.status, "done");
    assert.equal(polled.result?.simulated, true);
    assert.equal(polled.result?.label, SIMULATION_LABEL);
    assert.equal(sched.complete(msg.key, polled.attempt, p.workerId), "accepted");

    // cancelación
    const slow = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: c, execMs: 5000 });
    const s2 = await slow.start();
    try {
      const c2 = createPrincipalClient({ baseUrl: s2.url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
      const m2 = { ...msg, key: "j2::s1", jobId: "j2" };
      await c2.assign(m2);
      assert.equal((await c2.cancel({ v: PROTOCOL_VERSION as 1, type: "cancel", key: m2.key, attempt: 1 })).cancelled, true);
      assert.equal((await c2.poll(m2.key)).status, "cancelled");
    } finally { await slow.stop(); }

    // rechazos por HTTP: firma incorrecta, repetición, sin firma
    const bad = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: "otro", allowLoopbackHttp: true });
    await assert.rejects(bad.capabilities(), /401/);
    const first = await client.raw("GET", "/v1/capabilities", "", { [A.H_NONCE]: "fijo" }); // firma no coincide con el nonce cambiado
    assert.equal(first.status, 401);
    const hdr = A.signRequest({ workerId: p.workerId, secret: p.secret, method: "GET", path: "/v1/capabilities", host: url.slice(7), nonce: "n-rep" });
    const a1 = await fetch(`${url}/v1/capabilities`, { headers: hdr });
    const a2 = await fetch(`${url}/v1/capabilities`, { headers: hdr });
    assert.deepEqual([a1.status, a2.status], [200, 401]);
    assert.equal((await fetch(`${url}/v1/capabilities`)).status, 401);
    assert.throws(() => createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret }), /HTTPS/);

    // cuerpo null en poll: 400, el servidor sigue vivo; 401 genérico sin distinguir causa; query rechazada
    assert.equal((await client.raw("POST", "/v1/poll", "null")).status, 400);
    assert.equal((await client.raw("POST", "/v1/poll", '{"key":5}')).status, 400);
    const desconocido = createPrincipalClient({ baseUrl: url, workerId: "w_nope", secret: "x", allowLoopbackHttp: true });
    const r401 = await desconocido.raw("GET", "/v1/capabilities");
    assert.deepEqual([r401.status, r401.body.code], [401, "no_autorizado"]);
    assert.equal((await client.raw("GET", "/v1/capabilities?x=1")).status, 400);
    // rutas que saldrían a otro host o fuera de origen
    for (const path of ["//evil.example/x", "http://evil.example/", "/a\\b", "v1/x"]) await assert.rejects(client.raw("GET", path), /no válida/, path);
    assert.equal((await client.poll(msg.key, 1)).attempt, 1);
    await assert.rejects(client.poll(msg.key, 7), /intento distinto/);
  } finally { await w.stop(); }
});
