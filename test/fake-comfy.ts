// ComfyUI simulado para las pruebas: HTTP (upload, prompt, history, queue, interrupt, view, free) y un WebSocket
// mínimo escrito con node:http y node:crypto (el módulo ws no está disponible). Solo para pruebas.
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo, Socket } from "node:net";
import { deflateSync, crc32 } from "node:zlib";

type Graph = Record<string, { class_type: string; inputs: Record<string, unknown> }>;
export type Mode = "success" | "error" | "hold";
type Job = { id: string; graph: Graph; state: "pending" | "running" | "done"; interrupted: boolean; release?: () => void };

/** PNG RGB de 8 bits: `pixel(x, y)` devuelve el valor gris. */
export function makePng(width: number, height: number, pixel: (x: number, y: number) => number): Buffer {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = y % 2; // alterna filtros 0 y 1 para probar el decodificador
    let previous = [0, 0, 0];
    for (let x = 0; x < width; x++) {
      const v = pixel(x, y);
      for (let c = 0; c < 3; c++) {
        const at = y * (width * 3 + 1) + 1 + x * 3 + c;
        raw[at] = y % 2 ? (v - previous[c]) & 0xff : v;
        previous[c] = v;
      }
    }
  }
  const chunk = (type: string, body: Buffer) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, "latin1"), body])) >>> 0, 0);
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

function wsFrame(text: string): Buffer {
  const payload = Buffer.from(text);
  const head = payload.length < 126 ? Buffer.from([0x81, payload.length]) : payload.length < 65536 ? Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]) : (() => { const b = Buffer.alloc(10); b[0] = 0x81; b[1] = 127; b.writeBigUInt64BE(BigInt(payload.length), 2); return b; })();
  return Buffer.concat([head, payload]);
}

async function body(request: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

export class FakeComfy {
  server: Server;
  url = "";
  mode: Mode = "success";
  uploads = new Map<string, Buffer>();
  prompts: Job[] = [];
  history = new Map<string, unknown>();
  files = new Map<string, Buffer>();
  calls: string[] = [];
  sockets = new Map<string, Socket>();
  /** Carpeta input/ simulada: las subidas se escriben aquí para comprobar que se borran al terminar. */
  inputDir: string | null = null;
  /** Contenido de cada archivo guardado según su prefijo (por defecto, unos bytes de vídeo o imagen). */
  output: (prefix: string, classType: string) => Buffer = (_prefix, classType) => classType === "SaveVideo" ? Buffer.from("....ftypmp42 vídeo simulado") : makePng(4, 4, () => 200);

  constructor() {
    this.server = createServer((request, response) => { void this.handle(request, response.writeHead.bind(response), response); });
    this.server.on("upgrade", (request, socket: Socket) => {
      const key = String(request.headers["sec-websocket-key"]);
      const accept = createHash("sha1").update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest("base64");
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
      const clientId = new URL(request.url ?? "", "http://x").searchParams.get("clientId") ?? "";
      this.sockets.set(clientId, socket);
      socket.on("data", (data: Buffer) => { if ((data[0] & 0x0f) === 0x8) socket.end(); });
      socket.on("error", () => {});
      socket.on("close", () => { if (this.sockets.get(clientId) === socket) this.sockets.delete(clientId); });
    });
  }

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }
  async stop() {
    for (const socket of this.sockets.values()) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  private send(type: string, data: Record<string, unknown>) {
    for (const socket of this.sockets.values()) socket.write(wsFrame(JSON.stringify({ type, data })));
  }

  private async handle(request: IncomingMessage, writeHead: (status: number, headers?: Record<string, string>) => unknown, response: import("node:http").ServerResponse) {
    const url = new URL(request.url ?? "", "http://x");
    const json = (status: number, value: unknown) => { writeHead(status, { "Content-Type": "application/json" }); response.end(JSON.stringify(value)); };
    this.calls.push(`${request.method} ${url.pathname}`);
    if (url.pathname === "/system_stats") return json(200, { system: { comfyui_version: "0.41.2" } });
    if (url.pathname === "/upload/image" && request.method === "POST") {
      const raw = await body(request);
      const boundary = String(request.headers["content-type"]).match(/boundary=(.+)$/)![1];
      const parts = raw.toString("latin1").split(`--${boundary}`);
      let name = "", subfolder = "", content = Buffer.alloc(0);
      for (const part of parts) {
        const [head, ...rest] = part.split("\r\n\r\n");
        const value = rest.join("\r\n\r\n").replace(/\r\n$/, "");
        const field = head.match(/name="([^"]+)"/)?.[1];
        const filename = head.match(/filename="([^"]+)"/)?.[1];
        if (filename) { name = filename; content = Buffer.from(value, "latin1"); }
        else if (field === "subfolder") subfolder = value;
      }
      this.uploads.set(`${subfolder}/${name}`, content);
      if (this.inputDir) {
        const { mkdirSync, writeFileSync } = await import("node:fs");
        mkdirSync(`${this.inputDir}/${subfolder}`, { recursive: true });
        writeFileSync(`${this.inputDir}/${subfolder}/${name}`, content);
      }
      return json(200, { name, subfolder, type: "input" });
    }
    if (url.pathname === "/prompt" && request.method === "POST") {
      const { prompt } = JSON.parse((await body(request)).toString());
      const job: Job = { id: randomUUID(), graph: prompt, state: "pending", interrupted: false };
      this.prompts.push(job);
      json(200, { prompt_id: job.id, number: this.prompts.length });
      setTimeout(() => void this.execute(job), 20);
      return;
    }
    if (url.pathname.startsWith("/history/")) {
      const id = decodeURIComponent(url.pathname.slice(9));
      return json(200, this.history.has(id) ? { [id]: this.history.get(id) } : {});
    }
    if (url.pathname === "/queue" && request.method === "GET") {
      return json(200, { queue_running: this.prompts.filter((j) => j.state === "running").map((j, i) => [i, j.id, {}, {}, []]), queue_pending: this.prompts.filter((j) => j.state === "pending").map((j, i) => [i, j.id, {}, {}, []]) });
    }
    if (url.pathname === "/queue" && request.method === "POST") {
      const { delete: remove } = JSON.parse((await body(request)).toString());
      for (const job of this.prompts) if (remove?.includes(job.id) && job.state === "pending") { job.state = "done"; job.interrupted = true; }
      return json(200, {});
    }
    if (url.pathname === "/interrupt") {
      await body(request);
      for (const job of this.prompts) if (job.state === "running") { job.interrupted = true; job.release?.(); }
      return json(200, {});
    }
    if (url.pathname === "/free") { await body(request); return json(200, {}); }
    if (url.pathname === "/view") {
      const file = this.files.get(`${url.searchParams.get("subfolder")}/${url.searchParams.get("filename")}`);
      if (!file) return json(404, { error: "no existe" });
      writeHead(200, { "Content-Type": "application/octet-stream" });
      response.end(file);
      return;
    }
    json(404, {});
  }

  private async execute(job: Job) {
    if (job.state !== "pending") return;
    // Un trabajo cada vez, como ComfyUI.
    while (this.prompts.some((other) => other.state === "running")) await new Promise((r) => setTimeout(r, 10));
    if (job.state !== "pending") return;
    job.state = "running";
    this.send("execution_start", { prompt_id: job.id });
    const ids = Object.keys(job.graph);
    const sampler = ids.find((id) => /KSampler|SamplerCustom|ImageUpscaleWithModel|FrameInterpolate|SAM3_VideoTrack|TextGenerate/.test(job.graph[id].class_type));
    for (const id of ids.filter((i) => /Loader/.test(job.graph[i].class_type))) this.send("executing", { node: id, prompt_id: job.id });
    if (sampler) {
      this.send("executing", { node: sampler, prompt_id: job.id });
      for (let value = 1; value <= 4; value++) this.send("progress", { value, max: 4, node: sampler, prompt_id: job.id });
    }
    if (this.mode === "hold") await new Promise<void>((resolve) => { job.release = resolve; });
    if (job.interrupted) {
      this.send("execution_interrupted", { prompt_id: job.id });
      this.history.set(job.id, { outputs: {}, status: { status_str: "error", completed: false, messages: [["execution_interrupted", { prompt_id: job.id }]] } });
      job.state = "done";
      return;
    }
    if (this.mode === "error") {
      this.send("execution_error", { prompt_id: job.id, node_type: "KSampler", exception_message: "CUDA out of memory" });
      this.history.set(job.id, { outputs: {}, status: { status_str: "error", completed: false, messages: [["execution_error", { node_type: "KSampler", exception_message: "CUDA out of memory" }]] } });
      job.state = "done";
      return;
    }
    const outputs: Record<string, unknown> = {};
    for (const [id, node] of Object.entries(job.graph)) {
      if (node.class_type === "PreviewAny") outputs[id] = { text: ["a woman in a red coat in the rain"] };
      if (!/^Save/.test(node.class_type)) continue;
      const prefix = String(node.inputs.filename_prefix);
      const slash = prefix.lastIndexOf("/");
      const ext = node.class_type === "SaveVideo" ? "mp4" : "png";
      const filename = `${prefix.slice(slash + 1)}_00001_.${ext}`;
      const subfolder = prefix.slice(0, slash);
      this.files.set(`${subfolder}/${filename}`, this.output(prefix, node.class_type));
      outputs[id] = { images: [{ filename, subfolder, type: "output" }], ...(ext === "mp4" ? { animated: [true] } : {}) };
    }
    this.history.set(job.id, { outputs, status: { status_str: "success", completed: true, messages: [] } });
    job.state = "done";
    this.send("executing", { node: null, prompt_id: job.id });
    this.send("execution_success", { prompt_id: job.id });
  }
}

/** MP4 mínimo (ftyp + moov con una pista de vídeo) para probar la lectura de la cabecera. */
export function makeMp4(frames: number, fps: number, width: number, height: number): Buffer {
  const box = (type: string, ...parts: Buffer[]) => {
    const payload = Buffer.concat(parts);
    const head = Buffer.alloc(8);
    head.writeUInt32BE(payload.length + 8, 0);
    head.write(type, 4, "latin1");
    return Buffer.concat([head, payload]);
  };
  const timescale = fps * 1000;
  const mdhd = Buffer.alloc(24);
  mdhd.writeUInt32BE(timescale, 12);
  mdhd.writeUInt32BE(frames * 1000, 16);
  const hdlr = Buffer.alloc(24);
  hdlr.write("vide", 8, "latin1");
  const stts = Buffer.alloc(16);
  stts.writeUInt32BE(1, 4);
  stts.writeUInt32BE(frames, 8);
  stts.writeUInt32BE(1000, 12);
  const tkhd = Buffer.alloc(84);
  tkhd.writeUInt32BE(width * 65536, 76);
  tkhd.writeUInt32BE(height * 65536, 80);
  const ftyp = box("ftyp", Buffer.from("isom\0\0\0\0isommp42", "latin1"));
  const moov = box("moov", box("trak", box("tkhd", tkhd), box("mdia", box("mdhd", mdhd), box("hdlr", hdlr), box("minf", box("stbl", box("stts", stts))))));
  return Buffer.concat([ftyp, box("mdat", Buffer.alloc(32)), moov]);
}
