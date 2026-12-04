// Ayudas de las pruebas de la auditoría de modelos: árboles de archivos SINTÉTICOS reales (safetensors con cabecera válida, GGUF mínimo,
// .part, duplicados, LoRA) y servidores HTTP FALSOS de ComfyUI y Ollama (node:http). Nada externo, nada de modelos reales.
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { copyFile, mkdir, open, stat, truncate, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { escribirGguf, escribirSafetensors, kvCadena, type TensorDef } from "./modelos-ayuda.ts";

export { dirTemporal } from "./modelos-ayuda.ts";
const t = (nombre: string, shape: number[], dtype = "F16"): TensorDef => ({ nombre, dtype, shape });

const sdxlTensores = (): TensorDef[] => [
  t("model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight", [320, 2048]),
  t("model.diffusion_model.middle_block.1.transformer_blocks.0.attn2.to_k.weight", [1280, 2048]),
  t("model.diffusion_model.output_blocks.3.1.transformer_blocks.0.attn2.to_k.weight", [1280, 2048]),
  t("first_stage_model.decoder.conv_in.weight", [512, 4, 3, 3]), t("model.diffusion_model.label_emb.0.0.weight", [1280, 2816]),
];
const sd15Tensores = (): TensorDef[] => [
  t("model.diffusion_model.input_blocks.1.1.transformer_blocks.0.attn2.to_k.weight", [320, 768]),
  t("model.diffusion_model.middle_block.1.transformer_blocks.0.attn2.to_k.weight", [1280, 768]),
  t("model.diffusion_model.output_blocks.3.1.transformer_blocks.0.attn2.to_k.weight", [1280, 768]),
  t("first_stage_model.decoder.conv_in.weight", [512, 4, 3, 3]), t("cond_stage_model.transformer.text_model.embeddings.token_embedding.weight", [49408, 768]),
];
/** Checkpoint SDXL válido; `marca` cambia la cabecera (metadata) para que dos archivos NO sean idénticos. */
export const escribirSdxl = (ruta: string, marca = "a"): Promise<void> => mkdir(dirname(ruta), { recursive: true }).then(() => escribirSafetensors(ruta, sdxlTensores(), { marca }));
export const escribirSd15 = (ruta: string, marca = "a"): Promise<void> => mkdir(dirname(ruta), { recursive: true }).then(() => escribirSafetensors(ruta, sd15Tensores(), { marca }));
export const escribirLoraSdxl = (ruta: string, marca = "a"): Promise<void> => {
  const n = (b: string) => `lora_unet_${b}_attentions_0_transformer_blocks_0_attn2_to_k`;
  return mkdir(dirname(ruta), { recursive: true }).then(() => escribirSafetensors(ruta, [
    t(`${n("down_blocks_1")}.lora_down.weight`, [16, 2048]), t(`${n("up_blocks_1")}.lora_down.weight`, [16, 2048]), t(`${n("up_blocks_1")}.lora_up.weight`, [640, 16]),
    t("lora_te2_text_model_encoder_layers_0_self_attn_q_proj.lora_down.weight", [16, 1280]),
  ], { ss_base_model_version: "sdxl_base_v1-0", marca }));
};
/** VAE de 4 canales (familia pendiente: la clasificación lo reconoce como VAE sin familia). */
export const escribirVae = (ruta: string): Promise<void> => mkdir(dirname(ruta), { recursive: true }).then(() => escribirSafetensors(ruta, [
  t("encoder.conv_in.weight", [128, 3, 3, 3]), t("decoder.conv_in.weight", [512, 4, 3, 3]),
]));
/** GGUF mínimo con un tensor F16 de 4×8 (64 bytes de datos reales). */
export async function escribirGgufValido(ruta: string, nombre = "demo"): Promise<void> {
  await mkdir(dirname(ruta), { recursive: true });
  await escribirGguf(ruta, [kvCadena("general.architecture", "flux"), kvCadena("general.name", nombre)], [{ nombre: "blk.0.attn.weight", dims: [4, 8], tipo: 1 }]);
  // escribirGguf añade 64 bytes de datos sin alineación; un GGUF real alinea el inicio de los datos a 32 bytes.
  const tam = (await stat(ruta)).size;
  await truncate(ruta, Math.ceil((tam - 64) / 32) * 32 + 64);
}
/** Copia truncada (simula una descarga cortada): conserva `fraccion` del archivo. */
export async function truncarCopia(origen: string, destino: string, fraccion: number, tamanoOrigen: number): Promise<void> {
  await mkdir(dirname(destino), { recursive: true });
  await copyFile(origen, destino);
  await truncate(destino, Math.floor(tamanoOrigen * fraccion));
}
/** Escribe `bytes` en `pos` (para hacer que dos archivos coincidan en extremos y difieran en el centro). */
export async function escribirEn(ruta: string, pos: number, bytes: Buffer): Promise<void> {
  const fh = await open(ruta, "r+");
  try { await fh.write(bytes, 0, bytes.length, pos); } finally { await fh.close(); }
}
export const escribirParcial = (ruta: string): Promise<void> => mkdir(dirname(ruta), { recursive: true }).then(() => writeFile(ruta, Buffer.alloc(4096, 1)));

// ---------- Servidores falsos ----------
const leerCuerpo = (req: IncomingMessage): Promise<Buffer> => new Promise((ok) => { const c: Buffer[] = []; req.on("data", (d) => c.push(d)); req.on("end", () => ok(Buffer.concat(c))); });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]), Buffer.from("IHDR"), Buffer.from([0, 0, 4, 0, 0, 0, 3, 0, 8, 2, 0, 0, 0]), Buffer.alloc(8)]); // 1024×768

export type ComfyFalso = {
  url: string;
  prompts: { id: string; cuerpo: { prompt: Record<string, { class_type: string; inputs: Record<string, unknown> }> }; modelo: string }[];
  libres: number;
  subidas: number;
  interrupciones: number;
  /** Prompts cuyo modelo cumpla el predicado quedan «en ejecución» hasta llamar a soltar(). */
  retener: (pred: ((modelo: string) => boolean) | null) => void;
  soltar: () => void;
  cerrar: () => Promise<void>;
};
/** `fallo(modelo)` devuelve un texto de error de ejecución (p. ej. «CUDA out of memory») o null si el modelo funciona. */
export async function iniciarComfyFalso(o: { fallo?: (modelo: string) => string | null; rechazar?: (modelo: string) => boolean } = {}): Promise<ComfyFalso> {
  const prompts: ComfyFalso["prompts"] = [];
  const listos = new Map<string, { error: string | null }>();
  let retener: ((m: string) => boolean) | null = null;
  const retenidos = new Set<string>();
  const f: ComfyFalso = { url: "", prompts, libres: 0, subidas: 0, interrupciones: 0, retener: (p) => { retener = p; }, soltar: () => { retenidos.clear(); retener = null; }, cerrar: async () => undefined };
  const srv: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const json = (code: number, v: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
    if (req.method === "GET" && u.pathname === "/system_stats") return json(200, { system: {}, devices: [{ name: "FAKE", vram_total: 17179869184, vram_free: 16000000000 }] });
    if (req.method === "POST" && u.pathname === "/upload/image") { await leerCuerpo(req); f.subidas++; return json(200, { name: `subida_${f.subidas}.png`, subfolder: "", type: "input" }); }
    if (req.method === "POST" && u.pathname === "/prompt") {
      const cuerpo = JSON.parse((await leerCuerpo(req)).toString()) as ComfyFalso["prompts"][number]["cuerpo"];
      const modelo = String(cuerpo.prompt["1"]?.inputs?.ckpt_name ?? "");
      if (o.rechazar?.(modelo)) return json(400, { error: { type: "prompt_outputs_failed_validation", message: "Prompt outputs failed validation" }, node_errors: { "1": { errors: [{ type: "value_not_in_list" }] } } });
      const id = `p${prompts.length + 1}-${Math.random().toString(36).slice(2, 6)}`;
      prompts.push({ id, cuerpo, modelo });
      if (retener?.(modelo)) retenidos.add(id);
      listos.set(id, { error: o.fallo?.(modelo) ?? null });
      return json(200, { prompt_id: id, number: prompts.length, node_errors: {} });
    }
    if (req.method === "GET" && u.pathname.startsWith("/history/")) {
      const id = decodeURIComponent(u.pathname.slice(9));
      const e = listos.get(id);
      if (!e || retenidos.has(id)) return json(200, {});
      const msgs: [string, Record<string, unknown>][] = [["execution_start", { prompt_id: id, timestamp: 1000 }]];
      if (e.error) return json(200, { [id]: { outputs: {}, status: { status_str: "error", completed: false, messages: [...msgs, ["execution_error", { prompt_id: id, node_type: "KSampler", exception_message: e.error }]] } } });
      return json(200, { [id]: { outputs: { "7": { images: [{ filename: `nexus_${id}.png`, subfolder: "", type: "output" }] } }, status: { status_str: "success", completed: true, messages: [...msgs, ["execution_success", { prompt_id: id, timestamp: 1750 }]] } } });
    }
    if (req.method === "GET" && u.pathname === "/view") { res.writeHead(200, { "content-type": "image/png" }); return void res.end(PNG); }
    if (req.method === "POST" && u.pathname === "/free") { await leerCuerpo(req); f.libres++; res.writeHead(200); return void res.end(); }
    if (req.method === "POST" && u.pathname === "/interrupt") { f.interrupciones++; res.writeHead(200); return void res.end(); }
    res.writeHead(404); res.end();
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  f.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  f.cerrar = () => new Promise<void>((ok) => { srv.closeAllConnections?.(); srv.close(() => ok()); });
  return f;
}

export type OllamaFalso = { url: string; peticiones: { ruta: string; cuerpo: Record<string, unknown> }[]; cargados: Set<string>; cerrar: () => Promise<void> };
export async function iniciarOllamaFalso(o: { modelos?: string[]; error?: (m: string) => string | null } = {}): Promise<OllamaFalso> {
  const modelos = o.modelos ?? ["asistente:7b", "nomic-embed-text"];
  const peticiones: OllamaFalso["peticiones"] = []; const cargados = new Set<string>();
  const srv = createServer(async (req, res) => {
    const u = new URL(req.url ?? "/", "http://x");
    const json = (code: number, v: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(v)); };
    if (u.pathname === "/api/tags") return json(200, { models: modelos.map((m) => ({ name: m, model: m, digest: `sha256:${m.length}${m.charCodeAt(0)}`, size: 1000 })) });
    if (u.pathname === "/api/ps") return json(200, { models: [...cargados].map((m) => ({ name: m, model: m })) });
    const cuerpo = req.method === "POST" ? (JSON.parse((await leerCuerpo(req)).toString() || "{}") as Record<string, unknown>) : {};
    peticiones.push({ ruta: u.pathname, cuerpo });
    const m = String(cuerpo.model ?? "");
    if (!modelos.includes(m)) return json(404, { error: `model '${m}' not found` });
    if (cuerpo.keep_alive === 0) { cargados.delete(m); return json(200, { model: m, done: true, response: "" }); }
    const err = o.error?.(m); if (err) return json(500, { error: err });
    cargados.add(m);
    const base = { model: m, done: true, total_duration: 2_000_000_000, load_duration: 500_000_000, eval_count: 20, eval_duration: 1_000_000_000, prompt_eval_count: 5 };
    if (u.pathname === "/api/chat") return json(200, { ...base, message: { role: "assistant", content: "OK" } });
    if (u.pathname === "/api/generate") return json(200, { ...base, response: "yes" });
    if (u.pathname === "/api/embed") return json(200, { model: m, embeddings: [[0.1, 0.2, 0.3, 0.4], [0.2, 0.1, 0.4, 0.3]], load_duration: 400_000_000, total_duration: 900_000_000 });
    return json(404, { error: "ruta" });
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, peticiones, cargados, cerrar: () => new Promise<void>((ok) => { srv.closeAllConnections?.(); srv.close(() => ok()); }) };
}
export { join };
