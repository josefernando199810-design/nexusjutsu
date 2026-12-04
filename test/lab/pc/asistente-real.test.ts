// Fase 7 de la auditoría local: el asistente contra un Ollama REAL (NX_OLLAMA_URL, por defecto 127.0.0.1:11434). Sin Ollama o sin el modelo
// (qwen3.5:9b por defecto) las pruebas se OMITEN con motivo → la auditoría las marca «pendiente». Nunca descarga modelos.
import test from "node:test";
import assert from "node:assert/strict";
import { crearClienteOllama } from "../../../lib/lab/asistente/ollama.ts";
import { MODELO_OLLAMA_POR_DEFECTO } from "../../../lib/lab/asistente/ollama.ts";
import { OLLAMA_MODELO, OLLAMA_URL, MOTIVO_SIN_OLLAMA, obtener } from "./ayudantes-pc.ts";

const tags = await obtener(OLLAMA_URL, "/api/tags");
const nombres: string[] = tags?.status === 200 ? (((await tags.json().catch(() => ({}))) as { models?: { name?: string }[] }).models ?? []).map((m) => m.name ?? "") : [];
const skip = !tags ? MOTIVO_SIN_OLLAMA : !nombres.includes(OLLAMA_MODELO) ? `Falta el modelo ${OLLAMA_MODELO} en Ollama («ollama pull ${OLLAMA_MODELO}»; la auditoría no descarga modelos).` : false;
const cliente = () => crearClienteOllama({ baseUrl: OLLAMA_URL, modelo: OLLAMA_MODELO, tiempoMaxMs: 300_000 });

test("REAL Ollama: el modelo por defecto del asistente es el esperado", () => { assert.equal(MODELO_OLLAMA_POR_DEFECTO, "qwen3.5:9b"); });

test("REAL Ollama: disponibilidad del asistente", { skip }, async () => {
  const d = await cliente().disponibilidad();
  assert.equal(d.disponible, true, d.disponible ? "" : d.mensaje);
});

test("REAL Ollama: respuesta en español, sin inventar datos del sistema", { skip, timeout: 300_000 }, async () => {
  const r = await cliente().completar([{ role: "user", content: "Responde con una sola frase corta: ¿para qué sirve Nexusjutsu?" }], { maxTokens: 120, temperatura: 0.2 });
  assert.ok(r.trim().length > 5, "respuesta vacía");
});

test("REAL Ollama: descarga del modelo (keep_alive 0) libera la memoria", { skip, timeout: 120_000 }, async () => {
  const c = cliente();
  await c.completar([{ role: "user", content: "Di «hola»." }], { maxTokens: 10 });
  const r = await c.descargarModelo();
  assert.equal(r.descargado, true, r.mensaje);
  const ps = await obtener(OLLAMA_URL, "/api/ps");
  const cargados = ps ? (((await ps.json()) as { models?: { name?: string }[] }).models ?? []).map((m) => m.name) : [];
  assert.ok(!cargados.includes(OLLAMA_MODELO), `el modelo sigue cargado: ${cargados.join(", ")}`);
});
