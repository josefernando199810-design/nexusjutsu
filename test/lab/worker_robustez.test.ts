// Pruebas SIMULADAS de robustez de Nexus Worker (Fase 17): respuestas firmadas, rotación, persistencia, límites.
// Worker SIMULADO en 127.0.0.1 (no ejecuta modelos, sin GPU, sin red real, sin Windows).
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, symlink, writeFile, readFile } from "node:fs/promises";
import { createServer, request as httpRequest, type Server } from "node:http";
import { connect, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as A from "../../lib/lab/worker/autenticacion.ts";
import { createScheduler, parseSchedulerSnapshot, type StageRequest, type WorkerView } from "../../lib/lab/worker/asignacion.ts";
import { findAmbiguousHeaders } from "../../lib/lab/worker/limites.ts";
import {
  createCoalescedSaver, createFileStateStore, createMemoryStateStore, loadNonces, loadSchedulerSnapshot, resolveStatePath, saveNonces, saveSchedulerSnapshot,
} from "../../lib/lab/worker/persistencia.ts";
import { H_RESPONSE_SIGNATURE, signResponse, verifyResponse } from "../../lib/lab/worker/respuestas.ts";
import { createPrincipalClient, createSimulatedWorker } from "../../lib/lab/worker/simulado.ts";
import { PROTOCOL_VERSION, type WorkerCapabilities } from "../../lib/lab/worker/protocolo.ts";

const H = (c: string) => c.repeat(64);
const caps: WorkerCapabilities = { gpus: [{ index: 0, name: "GPU0", vramMb: 24000 }], models: [{ name: "base", sha256: H("a") }], engineVersion: "1.0", activeJobs: 0, maxConcurrentJobs: 2, acceptsModelTransfer: false };
const job = (over: Partial<StageRequest> = {}): StageRequest => ({ jobId: "j1", stageId: "s1", ownerId: "u1", vramMb: 8000, models: [{ name: "base", sha256: H("a") }], ...over });
const view = (id: string, hb: number): WorkerView => ({ id, capabilities: caps, lastHeartbeat: hb, authorizedOwners: "*", history: { completed: 0, failed: 0 } });
const assignMsg = (key: string, attempt: number) => ({ v: PROTOCOL_VERSION as 1, type: "assign" as const, key, attempt, jobId: "j1", stageId: "s1", ownerId: "u1", stageKind: "demo", params: {}, inputs: [], models: job().models, vramMb: 8000 });
const pair = (reg = A.createWorkerRegistry()) => ({ reg, p: reg.pair(reg.createPairingCode(), "sim") as { workerId: string; secret: string } });
const tmp = () => mkdtemp(join(tmpdir(), "nexus-robustez-"));

// ---------- Rotación y revocación ----------
test("rotación: durante la gracia valen los dos secretos; tras la gracia, el viejo se rechaza", () => {
  let now = 1_000_000;
  const { reg, p } = pair(A.createWorkerRegistry({ now: () => now }));
  const v = A.createRegistryVerifier(reg, { now: () => now });
  const r = reg.rotate(p.workerId, 60_000) as { secret: string; graceUntil: number };
  assert.ok(r.secret && r.secret !== p.secret);
  const mk = (secret: string) => ({ method: "GET", path: "/x", headers: A.signRequest({ workerId: p.workerId, secret, method: "GET", path: "/x", now }) });
  assert.equal(v.verify(mk(r.secret)).ok, true);
  assert.equal(v.verify(mk(p.secret)).ok, true, "el secreto viejo vale durante la gracia");
  now += 61_000;
  const old = v.verify(mk(p.secret));
  assert.deepEqual([old.ok, (old as any).reason], [false, "firma_invalida"]);
  assert.equal(v.verify(mk(r.secret)).ok, true);
  assert.equal(JSON.stringify(reg.get(p.workerId)).includes(r.secret), false, "el registro no guarda el secreto");
});

test("rotación: gracia 0, endGrace, límites y worker revocado", () => {
  const { reg, p } = pair();
  const v = A.createRegistryVerifier(reg);
  const hdr = (secret: string) => ({ method: "GET", path: "/x", headers: A.signRequest({ workerId: p.workerId, secret, method: "GET", path: "/x" }) });
  const r0 = reg.rotate(p.workerId, 0) as { secret: string };
  assert.equal(v.verify(hdr(p.secret)).ok, false, "gracia 0: el viejo deja de valer ya");
  const r1 = reg.rotate(p.workerId, 60_000) as { secret: string };
  assert.equal(reg.endGrace(p.workerId), true);
  assert.equal(v.verify(hdr(r0.secret)).ok, false);
  assert.equal(v.verify(hdr(r1.secret)).ok, true);
  assert.ok("error" in reg.rotate(p.workerId, -1));
  assert.ok("error" in reg.rotate(p.workerId, 25 * 3_600_000));
  assert.ok("error" in reg.rotate("w_nope"));
  reg.rotate(p.workerId, 60_000);
  assert.equal(reg.revoke(p.workerId), true);
  assert.equal(reg.get(p.workerId)?.previousVerifier, undefined, "revocar anula también el secreto anterior");
  assert.equal(v.verify(hdr(r1.secret)).ok, false, "revocación inmediata");
  assert.ok("error" in reg.rotate(p.workerId));
});

test("registro: snapshot e initial conservan rotación; registros dudosos se tratan como revocados", () => {
  const { reg, p } = pair();
  reg.rotate(p.workerId, 60_000);
  const copy = A.createWorkerRegistry({ initial: JSON.parse(JSON.stringify(reg.snapshot())) });
  assert.equal(copy.get(p.workerId)?.verifier, reg.get(p.workerId)?.verifier);
  assert.equal(typeof copy.get(p.workerId)?.previousVerifier, "string");
  const dudoso = A.createWorkerRegistry({ initial: [{ workerId: "w_x", name: "x", verifier: H("b"), createdAt: 1 } as any] });
  assert.equal(dudoso.isRevoked("w_x"), true);
});

// ---------- Verificador: cabeceras y nonces ----------
test("cabeceras de autenticación duplicadas se rechazan; detección en cabeceras crudas", () => {
  const { reg, p } = pair();
  const v = A.createRegistryVerifier(reg);
  const h = A.signRequest({ workerId: p.workerId, secret: p.secret, method: "GET", path: "/x" });
  const dup = v.verify({ method: "GET", path: "/x", headers: { ...h, [A.H_NONCE]: [h[A.H_NONCE], "otro"] } });
  assert.deepEqual([dup.ok, (dup as any).reason], [false, "cabecera_ambigua"]);
  assert.equal(findAmbiguousHeaders(["Host", "a", "X-Nexus-Nonce", "1", "x-nexus-nonce", "2"])?.includes("x-nexus-nonce"), true);
  assert.ok(findAmbiguousHeaders(["Content-Length", "1", "Transfer-Encoding", "chunked"]));
  assert.equal(findAmbiguousHeaders(["Host", "a", "Accept", "x", "Accept", "y"]), null);
});

test("nonces: exportar/importar tras 'reinicio' bloquea el replay; caducados e inválidos se ignoran; notBefore", () => {
  const now = 5_000_000;
  const { reg, p } = pair(A.createWorkerRegistry({ now: () => now }));
  const v1 = A.createRegistryVerifier(reg, { now: () => now });
  const req = { method: "GET", path: "/x", headers: A.signRequest({ workerId: p.workerId, secret: p.secret, method: "GET", path: "/x", now, nonce: "n1" }) };
  assert.equal(v1.verify(req).ok, true);
  const saved = JSON.parse(JSON.stringify(v1.exportNonces()));
  const v2 = A.createRegistryVerifier(reg, { now: () => now });
  assert.equal(v2.verify(req).ok, true, "sin restaurar la caché, el replay pasaría dentro de la ventana");
  const v3 = A.createRegistryVerifier(reg, { now: () => now });
  assert.equal(v3.importNonces([...saved, { k: "viejo", exp: 1 }, { k: 5, exp: now + 1 } as any, { k: "lejano", exp: now + 10 ** 9 }]), 1);
  assert.equal((v3.verify(req) as any).reason, "nonce_repetido");
  const v4 = A.createRegistryVerifier(reg, { now: () => now, notBefore: now + 1 });
  assert.equal((v4.verify(req) as any).reason, "fuera_de_ventana");
});

// ---------- Respuestas firmadas (unitario) ----------
test("respuesta firmada: válida; cuerpo, estado, nonce, ruta o secreto distintos y sin firma se rechazan", () => {
  const secret = "s3";
  const parts = { workerId: "w_1", method: "POST", path: "/v1/poll", requestNonce: "abc", requestTimestamp: 10, status: 200, body: '{"a":1}' };
  const sig = signResponse(A.deriveSigningKey(secret), parts);
  assert.equal(verifyResponse(secret, parts, sig), null);
  for (const o of [{ body: '{"a":2}' }, { status: 201 }, { requestNonce: "abd" }, { path: "/v1/assign" }, { requestTimestamp: 11 }, { method: "GET" }, { workerId: "w_2" }]) {
    assert.ok(verifyResponse(secret, { ...parts, ...o }, sig), JSON.stringify(o));
  }
  assert.ok(verifyResponse("otro", parts, sig));
  assert.match(verifyResponse(secret, parts, undefined)!, /no está firmada/);
  assert.ok(verifyResponse(secret, parts, "zz"));
  assert.ok(verifyResponse(secret, parts, [sig, sig]));
});

// ---------- Scheduler: serialización y recuperación ----------
test("scheduler: snapshot -> JSON -> restauración; esquema y datos inválidos se rechazan", () => {
  const s = createScheduler({ now: () => 1000 });
  const sub = s.submit(job(), [view("w1", 1000)]);
  assert.ok(sub.ok);
  const text = JSON.stringify(s.snapshot());
  const r = parseSchedulerSnapshot(text);
  assert.ok(r.ok);
  const s2 = createScheduler({ now: () => 1000, initial: (r as any).snapshot });
  assert.equal(s2.get("j1::s1")?.status, "assigned");
  assert.equal(s2.snapshot().incarnation, 1);
  const bad = (f: (x: any) => void) => { const x = JSON.parse(text); f(x); return parseSchedulerSnapshot(JSON.stringify(x)); };
  assert.match((bad((x) => { x.schemaVersion = 2; }) as any).message, /no soportada/);
  assert.equal(bad((x) => { x.states[0].status = "otro"; }).ok, false);
  assert.equal(bad((x) => { x.states[0].key = "otra::clave"; }).ok, false);
  assert.equal(bad((x) => { x.states[0].job.models[0].sha256 = "zz"; }).ok, false);
  assert.equal(bad((x) => { x.states[0].attempt = -3; }).ok, false);
  assert.equal(bad((x) => { delete x.states[0].workerId; }).ok, false, "asignada sin worker");
  assert.equal(parseSchedulerSnapshot("{no json").ok, false);
  assert.equal(parseSchedulerSnapshot("[]").ok, false);
});

test("recuperación tras reinicio: latido vencido vuelve a cola y el resultado del intento anterior se descarta (epoch)", () => {
  let now = 10_000;
  const s1 = createScheduler({ now: () => now });
  s1.submit(job(), [view("w1", now)]);
  s1.submit(job({ stageId: "s2" }), [view("w1", now)]);
  const restored = parseSchedulerSnapshot(JSON.stringify(s1.snapshot()));
  assert.ok(restored.ok);
  now += 120_000;
  const s2 = createScheduler({ now: () => now, initial: (restored as any).snapshot });
  // w1 no ha enviado latido tras el reinicio: ambas vuelven a cola
  assert.deepEqual(s2.sweep([view("w1", 10_000)]).sort(), ["j1::s1", "j1::s2"]);
  const again = s2.submit(job(), [view("w2", now)]);
  assert.ok(again.ok && !again.duplicate);
  assert.equal((again as any).attempt, 2);
  assert.equal(s2.complete("j1::s1", 1, "w1"), "discarded_late");
  assert.equal(s2.complete("j1::s1", 2, "w2"), "accepted");
  // si el worker sí latió, la asignación continúa y su resultado vale
  const s3 = createScheduler({ now: () => now, initial: (restored as any).snapshot });
  assert.deepEqual(s3.sweep([view("w1", now)]), []);
  assert.equal(s3.complete("j1::s1", 1, "w1"), "accepted");
});

// ---------- Persistencia atómica ----------
test("almacén de archivo: escritura atómica, sin temporales, rutas validadas, enlaces y corrupción", async () => {
  const root = await tmp();
  try {
    const store = createFileStateStore({ root, name: "scheduler.json", allowedRoots: [root] });
    assert.equal(await store.load(), undefined);
    await store.save("uno");
    await store.save("dos");
    assert.equal(await store.load(), "dos");
    assert.deepEqual(await readdir(root), ["scheduler.json"]);
    for (const name of ["../x.json", "a/b.json", ".oculto", "x.tmp", "", "a\\b", "con espacio"]) assert.throws(() => resolveStatePath(root, name), /no válido/, name);
    assert.throws(() => resolveStatePath("relativa", "a.json"), /absoluta/);
    assert.throws(() => resolveStatePath(root, "a.json", [join(root, "otro")]), /permitidos/);
    // destino enlace simbólico: se rechaza
    const fuera = join(root, "fuera.txt");
    await writeFile(fuera, "secreto");
    await symlink(fuera, join(root, "enlace.json"));
    const st = createFileStateStore({ root, name: "enlace.json" });
    await assert.rejects(st.load(), /no es un archivo normal/);
    await assert.rejects(st.save("x"), /no es un archivo normal/);
    assert.equal(await readFile(fuera, "utf8"), "secreto");
    // corrupto: se informa, no se inventa estado
    await store.save("{corrupto");
    const l = await loadSchedulerSnapshot(store);
    assert.equal(l.ok, false);
    assert.equal((await loadSchedulerSnapshot(createMemoryStateStore())).ok, true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("guardador con coalescencia: nunca dos escrituras a la vez y el último estado queda guardado", async () => {
  let activas = 0, maxActivas = 0, escrituras = 0, valor = 0, guardado = -1;
  const saver = createCoalescedSaver(async () => {
    activas++; maxActivas = Math.max(maxActivas, activas); escrituras++;
    const v = valor; await new Promise((r) => setTimeout(r, 5)); guardado = v; activas--;
  });
  for (let i = 1; i <= 10; i++) { valor = i; saver.request(); }
  await saver.flush();
  assert.equal(maxActivas, 1);
  assert.equal(guardado, 10);
  assert.ok(escrituras < 10);
});

// ---------- Integración HTTP con worker SIMULADO ----------
function listen(server: Server): Promise<number> {
  return new Promise((res) => server.listen(0, "127.0.0.1", () => res((server.address() as AddressInfo).port)));
}

test("HTTP: respuestas firmadas se aceptan; sin firma o con firma errónea se rechazan", async () => {
  const { p } = pair();
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps });
  const { url } = await w.start();
  try {
    const c = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
    assert.equal((await c.capabilities()).gpus[0].vramMb, 24000);
    const r = await c.raw("GET", "/v1/capabilities");
    assert.deepEqual([r.status, r.signatureError], [200, null]);
    // 401 sin firma válida: genérico y sin firma de respuesta (el worker no conoce al llamante)
    const mal = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: "otro", allowLoopbackHttp: true });
    assert.equal((await mal.raw("GET", "/v1/capabilities")).status, 401);
    // servidor impostor que responde 200 sin firma / con firma inventada
    for (const firmar of [false, true]) {
      const fake = createServer((rq, rs) => {
        rq.resume();
        rs.writeHead(200, { "content-type": "application/json", ...(firmar ? { [H_RESPONSE_SIGNATURE]: "a".repeat(64) } : {}) });
        rs.end(JSON.stringify({ type: "capabilities", capabilities: caps }));
      });
      const port = await listen(fake);
      try {
        const cf = createPrincipalClient({ baseUrl: `http://127.0.0.1:${port}`, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
        await assert.rejects(cf.capabilities(), firmar ? /manipulada|no corresponde/ : /no está firmada/);
      } finally { fake.closeAllConnections(); fake.close(); }
    }
  } finally { await w.stop(); }
});

test("HTTP ataque: respuesta manipulada en tránsito (proxy hostil) se rechaza; repetir una respuesta vieja también", async () => {
  const { p } = pair();
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, execMs: 5 });
  const { port: wport } = await w.start();
  let modo: "pasar" | "alterar" | "reproducir" = "pasar";
  let guardada: { status: number; headers: Record<string, string>; body: string } | undefined;
  const mitm = createServer((rq, rs) => {
    const chunks: Buffer[] = [];
    rq.on("data", (d) => chunks.push(d));
    rq.on("end", () => {
      if (modo === "reproducir" && guardada) { rs.writeHead(guardada.status, guardada.headers); rs.end(guardada.body); return; }
      const up = httpRequest({ host: "127.0.0.1", port: wport, method: rq.method, path: rq.url, headers: rq.headers }, (ur) => {
        const parts: Buffer[] = [];
        ur.on("data", (d) => parts.push(d));
        ur.on("end", () => {
          let body = Buffer.concat(parts).toString("utf8");
          const headers = { "content-type": "application/json", [H_RESPONSE_SIGNATURE]: String(ur.headers[H_RESPONSE_SIGNATURE] ?? "") };
          if (modo === "pasar") guardada = { status: ur.statusCode ?? 0, headers, body };
          if (modo === "alterar") body = body.replace("24000", "99999").replace('"done"', '"cancelled"').replace('"running"', '"done"');
          rs.writeHead(ur.statusCode ?? 502, headers); rs.end(body);
        });
      });
      up.end(Buffer.concat(chunks));
    });
  });
  const mport = await listen(mitm);
  try {
    const c = createPrincipalClient({ baseUrl: `http://127.0.0.1:${mport}`, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
    assert.equal((await c.capabilities()).gpus[0].vramMb, 24000);
    await c.assign(assignMsg("j1::s1", 1));
    modo = "alterar";
    await assert.rejects(c.capabilities(), /manipulada/);
    await assert.rejects(c.poll("j1::s1"), /manipulada/);
    // reproducir una respuesta legítima anterior (otra petición, otro nonce) tampoco vale
    modo = "pasar"; await c.poll("j1::s1");
    modo = "reproducir";
    await assert.rejects(c.poll("j1::s1"), /manipulada|no corresponde/);
  } finally { mitm.closeAllConnections(); mitm.close(); await w.stop(); }
});

test("HTTP ataque: replay tras reinicio del worker (misma dirección) lo bloquea el nonce persistido o notBefore", async () => {
  const { p } = pair();
  const store = createMemoryStateStore();
  const w1 = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, nonceStore: store });
  const { port } = await w1.start();
  const base = `http://127.0.0.1:${port}`;
  const hdr = A.signRequest({ workerId: p.workerId, secret: p.secret, method: "GET", path: "/v1/capabilities", host: `127.0.0.1:${port}`, nonce: "n-capturado" });
  assert.equal((await fetch(`${base}/v1/capabilities`, { headers: hdr })).status, 200);
  assert.ok((await loadNonces(store)).some((e) => e.k.endsWith("n-capturado")), "el nonce quedó persistido");
  await w1.stop();
  // a) sin persistencia ni notBefore: el replay dentro de la ventana PASARÍA (demuestra el riesgo)
  const wSin = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, notBefore: 0, port });
  await wSin.start();
  assert.equal((await fetch(`${base}/v1/capabilities`, { headers: hdr })).status, 200);
  await wSin.stop();
  // b) con el almacén de nonces: bloqueado
  const wPers = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, notBefore: 0, nonceStore: store, port });
  await wPers.start();
  assert.equal((await fetch(`${base}/v1/capabilities`, { headers: hdr })).status, 401);
  await wPers.stop();
  // c) solo notBefore por defecto (arranque): bloqueado aunque no se persista nada
  const wNb = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, port, now: () => Date.now() + 5 });
  await wNb.start();
  assert.equal((await fetch(`${base}/v1/capabilities`, { headers: hdr })).status, 401);
  // y una petición nueva y legítima sí pasa
  const c = createPrincipalClient({ baseUrl: base, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true, now: () => Date.now() + 10 });
  assert.equal((await c.capabilities()).gpus.length, 1);
  await wNb.stop();
});

test("HTTP ataque: secreto rotado viejo se rechaza tras la gracia; el nuevo funciona; respuestas firmadas con el secreto usado", async () => {
  let now = Date.now();
  const { p } = pair();
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, now: () => now, notBefore: 0 });
  const { url } = await w.start();
  try {
    const nuevo = "secreto-nuevo-0123456789";
    w.rotateSecret(nuevo, 60_000);
    const viejo = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true, now: () => now });
    const nu = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: nuevo, allowLoopbackHttp: true, now: () => now });
    assert.equal((await viejo.capabilities()).gpus.length, 1, "en gracia, el viejo vale y su respuesta se firma con el viejo");
    assert.equal((await nu.capabilities()).gpus.length, 1);
    now += 61_000;
    await assert.rejects(viejo.capabilities(), /401/);
    assert.equal((await nu.capabilities()).gpus.length, 1);
  } finally { await w.stop(); }
});

test("HTTP ataque: cuerpo enorme -> 413 sin agotar memoria; el worker sigue vivo", async () => {
  const { p } = pair();
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, limits: { maxBodyBytes: 1000 } });
  const { url, port } = await w.start();
  try {
    const c = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
    const grande = JSON.stringify({ key: "k".repeat(5000) });
    const r = await c.raw("POST", "/v1/poll", grande).catch((e: Error) => ({ status: -1, body: e.message }));
    assert.ok([413, -1].includes(r.status), `413 o conexión cerrada, fue ${r.status}`);
    // declarado enorme (Content-Length) sin enviar el cuerpo
    const estado = await new Promise<string>((res) => {
      const s = connect(port, "127.0.0.1", () => s.write(`POST /v1/poll HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 999999999\r\n\r\n`));
      let t = ""; s.on("data", (d) => { t += d.toString(); }); s.on("close", () => res(t));
    });
    assert.match(estado, /^HTTP\/1\.1 413/);
    assert.equal((await c.capabilities()).gpus.length, 1);
  } finally { await w.stop(); }
});

test("HTTP: cabecera duplicada -> 400; tiempo máximo de petición agotado cierra la conexión", async () => {
  const { p } = pair();
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, limits: { requestTimeoutMs: 300 } });
  const { url, port } = await w.start();
  try {
    const h = A.signRequest({ workerId: p.workerId, secret: p.secret, method: "GET", path: "/v1/capabilities", host: `127.0.0.1:${port}` });
    const dup = await new Promise<string>((res) => {
      const s = connect(port, "127.0.0.1", () => s.write(`GET /v1/capabilities HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\n${A.H_WORKER}: ${h[A.H_WORKER]}\r\n${A.H_TIMESTAMP}: ${h[A.H_TIMESTAMP]}\r\n${A.H_NONCE}: ${h[A.H_NONCE]}\r\n${A.H_NONCE}: otro\r\n${A.H_SIGNATURE}: ${h[A.H_SIGNATURE]}\r\nConnection: close\r\n\r\n`));
      let t = ""; s.on("data", (d) => { t += d.toString(); }); s.on("close", () => res(t));
    });
    assert.match(dup, /^HTTP\/1\.1 400/);
    // petición lenta (cuerpo gota a gota): el servidor la corta
    const t0 = Date.now();
    const lenta = await new Promise<string>((res) => {
      const s = connect(port, "127.0.0.1", () => s.write(`POST /v1/poll HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nContent-Length: 50\r\n\r\n{"ke`));
      let t = ""; s.on("data", (d) => { t += d.toString(); }); s.on("close", () => res(t)); s.on("error", () => res(t));
    });
    assert.ok(Date.now() - t0 < 3000, "cortada por tiempo");
    assert.ok(lenta === "" || /^HTTP\/1\.1 408/.test(lenta));
    const c = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
    assert.equal((await c.capabilities()).gpus.length, 1);
  } finally { await w.stop(); }
});

test("HTTP cliente: tiempo máximo y tope de respuesta", async () => {
  const lento = createServer((rq, rs) => { rq.resume(); setTimeout(() => { try { rs.end("{}"); } catch { /* cerrado */ } }, 2000); });
  const grande = createServer((rq, rs) => { rq.resume(); rs.writeHead(200); rs.end("x".repeat(5000)); });
  const [pl, pg] = [await listen(lento), await listen(grande)];
  try {
    const cl = createPrincipalClient({ baseUrl: `http://127.0.0.1:${pl}`, workerId: "w_1", secret: "s", allowLoopbackHttp: true, requestTimeoutMs: 100 });
    await assert.rejects(cl.capabilities(), /no respondió a tiempo/);
    const cg = createPrincipalClient({ baseUrl: `http://127.0.0.1:${pg}`, workerId: "w_1", secret: "s", allowLoopbackHttp: true, maxResponseBytes: 1000 });
    await assert.rejects(cg.capabilities(), /tamaño máximo/);
  } finally { for (const s of [lento, grande]) { s.closeAllConnections(); s.close(); } }
});

test("HTTP: reinicio del principal a mitad de una etapa (estado en archivo, worker simulado sigue ejecutando)", async () => {
  const root = await tmp();
  const { reg, p } = pair();
  const w = createSimulatedWorker({ workerId: p.workerId, secret: p.secret, capabilities: caps, execMs: 150 });
  const { url } = await w.start();
  try {
    const client = createPrincipalClient({ baseUrl: url, workerId: p.workerId, secret: p.secret, allowLoopbackHttp: true });
    const store = createFileStateStore({ root, name: "scheduler.json" });
    // --- principal, vida 1: asigna y guarda ANTES de enviar al worker
    const s1 = createScheduler({ isRevoked: reg.isRevoked });
    const sub = s1.submit(job(), [view(p.workerId, Date.now())]);
    assert.ok(sub.ok);
    await saveSchedulerSnapshot(store, s1);
    await client.assign(assignMsg("j1::s1", (sub as any).attempt));
    // --- el principal "muere" aquí: se descarta s1
    // --- vida 2: recarga y barre; el worker sigue vivo y latiendo => la asignación continúa, mismo intento
    const loaded = await loadSchedulerSnapshot(store);
    assert.ok(loaded.ok && loaded.snapshot);
    const s2 = createScheduler({ isRevoked: reg.isRevoked, initial: loaded.snapshot });
    assert.deepEqual(s2.sweep([view(p.workerId, Date.now())]), []);
    let polled = await client.poll("j1::s1", 1);
    for (let i = 0; i < 100 && polled.status !== "done"; i++) { await new Promise((r) => setTimeout(r, 20)); polled = await client.poll("j1::s1", 1); }
    assert.equal(polled.status, "done");
    assert.equal(polled.result?.simulated, true);
    assert.equal(s2.complete("j1::s1", polled.attempt, p.workerId), "accepted");
    assert.equal(w.executions(), 1, "no se duplicó la ejecución");
    // --- otra etapa: el worker NO latió tras el reinicio => vuelve a cola, intento 2, y el resultado del intento 1 se descarta
    const s3 = createScheduler({ isRevoked: reg.isRevoked });
    s3.submit(job({ stageId: "s9" }), [view(p.workerId, Date.now())]);
    await saveSchedulerSnapshot(store, s3);
    const l3 = await loadSchedulerSnapshot(store);
    const s4 = createScheduler({ isRevoked: reg.isRevoked, initial: (l3 as any).snapshot, now: () => Date.now() + 120_000 });
    assert.deepEqual(s4.sweep([view(p.workerId, Date.now())]), ["j1::s9"]);
    const re = s4.submit(job({ stageId: "s9" }), [view(p.workerId, Date.now() + 120_000)]);
    assert.equal((re as any).attempt, 2);
    assert.equal(s4.complete("j1::s9", 1, p.workerId), "discarded_late");
    assert.deepEqual(await readdir(root), ["scheduler.json"]);
  } finally { await w.stop(); await rm(root, { recursive: true, force: true }); }
});
