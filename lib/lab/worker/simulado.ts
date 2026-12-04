// Worker LOCAL de prueba de Nexus Worker (Fase 17) y cliente del principal.
// SIMULACIÓN: este worker NO ejecuta modelos ni usa GPU; "ejecuta" etapas devolviendo una salida ficticia tras un
// retardo configurable y lo declara en cada resultado (simulated: true, etiqueta explícita).
// Qué hace: servidor node:http en 127.0.0.1 (puerto 0) que verifica la firma HMAC de cada petición del principal
// (ventana, anti-replay) y es idempotente por clave+intento; más un cliente que firma y exige HTTPS (http solo en
// 127.0.0.1 con allowLoopbackHttp). Las respuestas autenticadas van FIRMADAS (respuestas.ts) y el cliente rechaza las
// que no lo estén o estén manipuladas. Límites: tope de cuerpo (413), tiempo máximo de petición (408) y rechazo de
// cabeceras duplicadas (400). Anti-replay persistente: `nonceStore` guarda los nonces con caducidad y `notBefore`
// rechaza lo firmado antes del arranque. Rotación: rotateSecret() acepta dos secretos durante la gracia.
// Al integrarse: sustituir "ejecución simulada" por la llamada al motor ComfyUI local del worker (lib/engine/).
// Sin verificar: red real, Tailscale/WireGuard, TLS, ejecución real de etapas.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { GENERIC_AUTH_ERROR, H_NONCE, H_TIMESTAMP, assertSecureUrl, createVerifier, deriveSigningKey, signRequest, type Verifier } from "./autenticacion.ts";
import { DEFAULT_LIMITS, findAmbiguousHeaders, readLimitedBody, readLimitedResponse } from "./limites.ts";
import { createCoalescedSaver, loadNonces, saveNonces, type StateStore } from "./persistencia.ts";
import { H_RESPONSE_SIGNATURE, signResponse, verifyResponse } from "./respuestas.ts";
import {
  PROTOCOL_VERSION, validateCapabilities, validateMessage,
  type AssignMessage, type CancelMessage, type ResultMessage, type WorkerCapabilities,
} from "./protocolo.ts";

export const SIMULATION_LABEL = "SIMULACIÓN: no se ejecutó ningún modelo";

type Job = { attempt: number; status: "running" | "done" | "cancelled"; result?: ResultMessage; timer?: NodeJS.Timeout };

export type SimulatedWorker = {
  start(): Promise<{ url: string; port: number }>;
  stop(): Promise<void>;
  /** Veces que se "ejecutó" realmente una etapa (la idempotencia evita duplicados). */
  executions(): number;
  /** El worker adopta un secreto nuevo; el anterior sigue valiendo `graceMs` (0 = se descarta ya). */
  rotateSecret(newSecret: string, graceMs: number): void;
};

export function createSimulatedWorker(opts: {
  workerId: string;
  secret: string;
  capabilities: WorkerCapabilities;
  execMs?: number;
  now?: () => number;
  /** Tope de cuerpo y tiempo máximo de petición. */
  limits?: { maxBodyBytes?: number; requestTimeoutMs?: number };
  /** Si se da, los nonces vistos se guardan (con caducidad) y se recargan al arrancar: replay bloqueado tras reinicio. */
  nonceStore?: StateStore;
  /** Rechaza lo firmado antes de este instante (por defecto: el momento de arrancar este worker). */
  notBefore?: number;
  /** Puerto fijo (para simular un reinicio en la misma dirección). 0 = aleatorio. */
  port?: number;
}): SimulatedWorker {
  const jobs = new Map<string, Job>();
  let execCount = 0;
  const nowFn = opts.now ?? Date.now;
  const maxBody = opts.limits?.maxBodyBytes ?? DEFAULT_LIMITS.maxBodyBytes;
  const timeoutMs = opts.limits?.requestTimeoutMs ?? DEFAULT_LIMITS.requestTimeoutMs;
  let currentKey = deriveSigningKey(opts.secret);
  let prev: { key: string; until: number } | undefined;
  const verifier: Verifier = createVerifier({
    now: opts.now,
    notBefore: opts.notBefore ?? nowFn(),
    lookup: (id) => (id === opts.workerId ? { signingKey: currentKey, revoked: false, previousKey: prev?.key, previousValidUntil: prev?.until } : undefined),
  });
  const saver = opts.nonceStore ? createCoalescedSaver(() => saveNonces(opts.nonceStore!, verifier.exportNonces())) : undefined;
  // Contexto de firma de respuesta: solo existe tras autenticar la petición (no se firma con un secreto desconocido).
  type SignCtx = { signingKey: string; nonce: string; timestamp: number; method: string; path: string };
  const jsonRaw = (res: import("node:http").ServerResponse, code: number, body: unknown, ctx?: SignCtx) => {
    const text = JSON.stringify(body);
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (ctx) headers[H_RESPONSE_SIGNATURE] = signResponse(ctx.signingKey, { workerId: opts.workerId, method: ctx.method, path: ctx.path, requestNonce: ctx.nonce, requestTimestamp: ctx.timestamp, status: code, body: text });
    res.writeHead(code, headers);
    res.end(text);
  };
  const server: Server = createServer({ connectionsCheckingInterval: Math.max(50, Math.min(Math.floor(timeoutMs / 2), 5000)) }, (req, res) => {
    const ambiguous = findAmbiguousHeaders(req.rawHeaders);
    if (ambiguous) { res.writeHead(400, { "content-type": "application/json", connection: "close" }); res.end(JSON.stringify({ code: "cabecera", message: ambiguous })); return; }
    const tooLarge = () => {
      if (!res.headersSent) { res.writeHead(413, { "content-type": "application/json", connection: "close" }); res.end(JSON.stringify({ code: "cuerpo_grande", message: "El cuerpo supera el tamaño máximo permitido." })); }
    };
    readLimitedBody(req, res, maxBody, tooLarge).then(async (body) => {
      if (!body) return;
      try { await handle(req, res, body); } catch { if (!res.headersSent) jsonRaw(res, 400, { code: "mensaje", message: "Petición inválida." }); else res.end(); }
    });
  });
  server.requestTimeout = timeoutMs; // 408 y cierre si la petición completa tarda más (p. ej. cuerpo gota a gota)
  server.headersTimeout = Math.min(timeoutMs, 10_000);
  async function handle(req: import("node:http").IncomingMessage, res: import("node:http").ServerResponse, body: Buffer) {
    {
      const target = req.url ?? "";
      const path = target.split("?")[0];
      // La firma cubre ruta + query tal como llegan; el piloto no admite query en ninguna ruta.
      // Respuesta genérica ante cualquier fallo de autenticación: no revela si el worker existe o está revocado.
      const v = verifier.verifyFull({ method: req.method ?? "", path: target, host: req.headers.host, headers: req.headers, body });
      if (!v.ok) return jsonRaw(res, 401, { type: "error", v: PROTOCOL_VERSION, ...GENERIC_AUTH_ERROR });
      const ctx: SignCtx = { signingKey: v.signingKey!, nonce: v.nonce!, timestamp: v.timestamp!, method: req.method ?? "", path: target };
      // El nonce se persiste ANTES de actuar: si el proceso cae justo después, la repetición seguirá bloqueada.
      const json = (r: import("node:http").ServerResponse, code: number, b: unknown) => jsonRaw(r, code, b, ctx);
      if (saver) {
        try { await saver.flush(); }
        catch { return json(res, 503, { code: "persistencia", message: "No se pudo guardar el estado anti-repetición; la petición no se ejecuta." }); }
      }
      if (target !== path) return json(res, 400, { code: "query", message: "No se admiten parámetros de consulta." });
      let msg: unknown = undefined;
      if (req.method === "POST") {
        try { msg = JSON.parse(body.toString("utf8")); } catch { return json(res, 400, { code: "json", message: "Cuerpo JSON inválido." }); }
        const err = path === "/v1/poll" ? null : validateMessage(msg);
        if (err) return json(res, 400, { code: "mensaje", message: err });
      }
      if (req.method === "GET" && path === "/v1/capabilities") {
        return json(res, 200, { type: "capabilities", v: PROTOCOL_VERSION, workerId: opts.workerId, capabilities: opts.capabilities });
      }
      if (req.method === "POST" && path === "/v1/assign") {
        const m = msg as AssignMessage;
        if (m.type !== "assign") return json(res, 400, { code: "mensaje", message: "Se esperaba assign." });
        const cur = jobs.get(m.key);
        if (cur && cur.attempt >= m.attempt) return json(res, 200, { accepted: true, duplicate: true, attempt: cur.attempt });
        if (cur?.timer) clearTimeout(cur.timer); // intento más nuevo sustituye al anterior
        const job: Job = { attempt: m.attempt, status: "running" };
        jobs.set(m.key, job);
        execCount++;
        job.timer = setTimeout(() => {
          if (job.status !== "running") return;
          job.status = "done";
          job.result = {
            v: PROTOCOL_VERSION, type: "result", key: m.key, attempt: m.attempt, ok: true, simulated: true, label: SIMULATION_LABEL,
            outputs: [{ id: `${m.stageId}-salida`, sha256: "0".repeat(64), bytes: 0 }],
          };
        }, opts.execMs ?? 10);
        return json(res, 200, { accepted: true, duplicate: false, attempt: m.attempt });
      }
      if (req.method === "POST" && path === "/v1/cancel") {
        const m = msg as CancelMessage;
        const cur = jobs.get(m.key);
        if (cur && cur.attempt === m.attempt && cur.status === "running") {
          if (cur.timer) clearTimeout(cur.timer);
          cur.status = "cancelled";
        }
        return json(res, 200, { cancelled: cur?.status === "cancelled" });
      }
      if (req.method === "POST" && path === "/v1/poll") {
        if (typeof msg !== "object" || msg === null || typeof (msg as { key?: unknown }).key !== "string") return json(res, 400, { code: "mensaje", message: "Se esperaba un objeto con clave." });
        const m = msg as { key: string };
        const cur = jobs.get(m.key);
        if (!cur) return json(res, 404, { code: "desconocida", message: "Etapa desconocida." });
        return json(res, 200, { status: cur.status, attempt: cur.attempt, result: cur.result ?? null });
      }
      return json(res, 404, { code: "ruta", message: "Ruta no encontrada." });
    }
  }
  return {
    start: async () => {
      if (opts.nonceStore) verifier.importNonces(await loadNonces(opts.nonceStore));
      return new Promise((resolve) => {
        server.listen(opts.port ?? 0, "127.0.0.1", () => {
          const port = (server.address() as AddressInfo).port;
          resolve({ url: `http://127.0.0.1:${port}`, port });
        });
      });
    },
    rotateSecret(newSecret, graceMs) {
      prev = graceMs > 0 ? { key: currentKey, until: nowFn() + graceMs } : undefined;
      currentKey = deriveSigningKey(newSecret);
    },
    stop: () =>
      new Promise((resolve) => {
        for (const j of jobs.values()) if (j.timer) clearTimeout(j.timer);
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
    executions: () => execCount,
  };
}

export type PrincipalClient = {
  capabilities(): Promise<WorkerCapabilities>;
  assign(m: AssignMessage): Promise<{ accepted: boolean; duplicate: boolean; attempt: number }>;
  cancel(m: CancelMessage): Promise<{ cancelled: boolean }>;
  /** Si se indica `attempt`, exige que el worker responda por ese intento; siempre exige que result.key/attempt coincidan. */
  poll(key: string, attempt?: number): Promise<{ status: string; attempt: number; result: ResultMessage | null }>;
  /** Petición cruda firmada (para pruebas de firma). */
  raw(method: string, path: string, body?: string, headersOverride?: Record<string, string>): Promise<{ status: number; body: any; signatureError: string | null }>;
};

export function createPrincipalClient(opts: {
  baseUrl: string;
  workerId: string;
  secret: string;
  allowLoopbackHttp?: boolean;
  now?: () => number;
  /** Tiempo máximo por petición (ms) y tope de bytes de respuesta. */
  requestTimeoutMs?: number;
  maxResponseBytes?: number;
}): PrincipalClient {
  const base = assertSecureUrl(opts.baseUrl, { allowLoopbackHttp: opts.allowLoopbackHttp });
  async function send(method: string, path: string, body = "", over: Record<string, string> = {}) {
    // Solo rutas absolutas del mismo origen: "//host" o "http://..." saldrían a otro host con las cabeceras firmadas.
    if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) throw new Error("Ruta de petición no válida.");
    const url = new URL(path, base);
    if (url.origin !== base.origin || url.pathname + url.search !== path) throw new Error("Ruta de petición no válida.");
    const headers = { ...signRequest({ workerId: opts.workerId, secret: opts.secret, method, path, host: base.host, body, now: opts.now?.() }), ...over };
    const r = await fetch(url, {
      method, headers: { ...headers, "content-type": "application/json" }, body: method === "GET" ? undefined : body,
      signal: AbortSignal.timeout(opts.requestTimeoutMs ?? DEFAULT_LIMITS.requestTimeoutMs),
    }).catch((e: unknown) => { throw new Error(e instanceof Error && e.name === "TimeoutError" ? "El worker no respondió a tiempo." : "No se pudo contactar con el worker."); });
    const text = await readLimitedResponse(r, opts.maxResponseBytes ?? DEFAULT_LIMITS.maxResponseBytes);
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { parsed = null; }
    const signatureError = verifyResponse(opts.secret, {
      workerId: opts.workerId, method, path, requestNonce: headers[H_NONCE], requestTimestamp: Number(headers[H_TIMESTAMP]), status: r.status, body: text,
    }, r.headers.get(H_RESPONSE_SIGNATURE) ?? undefined);
    return { status: r.status, body: parsed, signatureError };
  }
  /** Petición cruda para pruebas: NO verifica la firma de la respuesta (devuelve `signatureError`). */
  const raw = async (method: string, path: string, body = "", over: Record<string, string> = {}) => send(method, path, body, over);
  async function ok(method: string, path: string, body?: unknown) {
    const r = await send(method, path, body === undefined ? "" : JSON.stringify(body));
    if (r.status !== 200) throw new Error(`El worker rechazó la petición (${r.status}): ${r.signatureError ? "sin detalle verificable" : r.body?.message ?? "sin detalle"}`);
    if (r.signatureError) throw new Error(r.signatureError);
    return r.body;
  }
  return {
    capabilities: async () => {
      const c = (await ok("GET", "/v1/capabilities"))?.capabilities;
      const e = validateCapabilities(c);
      if (e) throw new Error(`Capacidades rechazadas del worker: ${e}`);
      return c as WorkerCapabilities;
    },
    assign: (m) => ok("POST", "/v1/assign", m),
    cancel: (m) => ok("POST", "/v1/cancel", m),
    poll: async (key, attempt) => {
      const r = await ok("POST", "/v1/poll", { key });
      if (typeof r?.status !== "string" || !Number.isInteger(r.attempt) || r.attempt < 1) throw new Error("Respuesta de estado inválida del worker.");
      if (attempt !== undefined && r.attempt !== attempt) throw new Error("El worker respondió por un intento distinto del pedido.");
      if (r.result != null && (r.result.key !== key || r.result.attempt !== r.attempt)) throw new Error("El resultado no corresponde a la etapa o intento pedidos.");
      return r;
    },
    raw,
  };
}
