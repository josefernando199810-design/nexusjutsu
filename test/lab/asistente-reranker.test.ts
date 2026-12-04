// Bloque E · reranker opcional del RAG. REAL: crearReranker, crearProveedorEmbeddings, crearConocimiento (BM25+RRF) con índice en disco temporal.
// FALSO: Ollama (función fetch que habla el protocolo de /api/tags y /api/embed con vectores controlados). Sin Ollama real: «pendiente de Windows/PC».
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crearProveedorEmbeddings, type FetchEmb } from "../../lib/lab/asistente/conocimiento/embeddings.ts";
import { crearReranker } from "../../lib/lab/asistente/conocimiento/reranker.ts";
import { crearConocimiento } from "../../lib/lab/asistente/conocimiento/indice.ts";

type Llamada = { ruta: string; metodo: string; cuerpo: any };
/** Ollama falso: /api/tags con los modelos dados y /api/embed con un vector por texto según `vector(texto)`. */
function ollamaFetch(modelos: string[], vector: (t: string) => number[], opciones: { falla?: boolean } = {}) {
  const llamadas: Llamada[] = [];
  const fetch: FetchEmb = async (url, init) => {
    const ruta = new URL(url).pathname;
    llamadas.push({ ruta, metodo: init.method, cuerpo: init.body ? JSON.parse(init.body) : undefined });
    if (ruta === "/api/tags") return new Response(JSON.stringify({ models: modelos.map((name) => ({ name })) }), { status: 200 });
    if (ruta === "/api/embed") {
      if (opciones.falla) return new Response("boom", { status: 500 });
      const entrada: string[] = JSON.parse(init.body!).input;
      return new Response(JSON.stringify({ model: "x", embeddings: entrada.map(vector) }), { status: 200 });
    }
    return new Response("no", { status: 404 });
  };
  return { fetch, llamadas };
}
// Vectores de 8 dimensiones: «gato» apunta al eje 0, «perro» al eje 1; la consulta de gatos se parece solo a lo felino.
const vec = (t: string) => { const v = new Array(8).fill(0.01); if (/gato|felino/i.test(t)) v[0] = 1; if (/perro|canino/i.test(t)) v[1] = 1; return v; };
const cands = [
  { id: "a", titulo: "Perros", texto: "El perro canino ladra y corre" },
  { id: "b", titulo: "Gatos", texto: "El gato felino maulla y duerme" },
  { id: "c", titulo: "Aves", texto: "Un pájaro vuela" },
];
const prov = (f: ReturnType<typeof ollamaFetch>) => crearProveedorEmbeddings({ baseUrl: "http://127.0.0.1:11434", fetch: f.fetch, cacheMs: 0 });

test("reranker: con modelo de embeddings reordena por coseno consulta↔pasaje, con la forma de petición de /api/embed y SIN descargar nada", async () => {
  const f = ollamaFetch(["qwen3.5:9b", "bge-m3:latest"], vec);
  const r = crearReranker({ embeddings: prov(f) });
  const est = await r.estado();
  assert.equal(est.disponible, true); assert.match(est.disponible ? est.nota : "", /no tiene un endpoint de reranking/);
  const o = await r.reordenar("quiero saber del gato felino", cands);
  assert.equal(o.reranker.aplicado, true); assert.equal(o.reranker.metodo, "embeddings-coseno"); assert.equal(o.reranker.modelo, "bge-m3:latest");
  assert.equal(o.resultados[0].id, "b", "lo felino sube al primero");
  assert.ok((o.similitud.get("b") ?? 0) > (o.similitud.get("a") ?? 1));
  const emb = f.llamadas.filter((l) => l.ruta === "/api/embed");
  assert.equal(emb.length, 1, "una sola petición por lote");
  assert.equal(emb[0].metodo, "POST"); assert.equal(emb[0].cuerpo.model, "bge-m3:latest");
  assert.equal(emb[0].cuerpo.input.length, 4, "consulta + 3 pasajes (ninguno tenía vector guardado)");
  assert.ok(f.llamadas.every((l) => !/pull|create|delete/.test(l.ruta)), "nunca descarga ni borra modelos");
});

test("reranker: reutiliza los vectores ya guardados del índice (solo calcula el de la consulta)", async () => {
  const f = ollamaFetch(["bge-m3"], vec);
  const guardados = new Map(cands.map((c) => { const v = vec(`${c.titulo}\n${c.texto}`); const n = Math.hypot(...v); return [c.id, v.map((x) => x / n)] as const; }));
  const r = crearReranker({ embeddings: prov(f), vectorDe: (id) => guardados.get(id) });
  const o = await r.reordenar("perro canino", cands);
  assert.equal(o.resultados[0].id, "a");
  assert.equal(f.llamadas.find((l) => l.ruta === "/api/embed")!.cuerpo.input.length, 1);
});

test("reranker: sin modelo de embeddings → «sin reranker» y el orden BM25 intacto; un modelo «reranker» no se usa como embeddings", async () => {
  const f = ollamaFetch(["qwen3.5:9b", "bge-reranker-v2-m3"], vec);
  const r = crearReranker({ embeddings: prov(f) });
  const est = await r.estado();
  assert.equal(est.disponible, false); assert.match(est.disponible ? "" : est.motivo, /Sin reranker/);
  const o = await r.reordenar("gato", cands);
  assert.equal(o.reranker.aplicado, false); assert.deepEqual(o.resultados.map((c) => c.id), ["a", "b", "c"]);
  assert.equal(f.llamadas.filter((l) => l.ruta === "/api/embed").length, 0);
  assert.equal((await crearReranker({ embeddings: null }).estado()).disponible, false, "sin proveedor (chat no Ollama)");
});

test("reranker: GPU ocupada → no calcula nada; error 500 de /api/embed → orden original y motivo, sin lanzar", async () => {
  const f = ollamaFetch(["bge-m3"], vec);
  const ocupado = await crearReranker({ embeddings: prov(f), gpuOcupada: () => "ComfyUI generando" }).reordenar("gato", cands);
  assert.equal(ocupado.reranker.aplicado, false); assert.match(ocupado.reranker.motivo ?? "", /generación en curso/); assert.deepEqual(ocupado.resultados.map((c) => c.id), ["a", "b", "c"]);
  assert.equal(f.llamadas.filter((l) => l.ruta === "/api/embed").length, 0);
  const g = ollamaFetch(["bge-m3"], vec, { falla: true });
  const roto = await crearReranker({ embeddings: prov(g) }).reordenar("gato", cands);
  assert.equal(roto.reranker.aplicado, false); assert.match(roto.reranker.motivo ?? "", /falló el modelo de embeddings.*500/); assert.deepEqual(roto.resultados.map((c) => c.id), ["a", "b", "c"]);
  const uno = await crearReranker({ embeddings: prov(f) }).reordenar("gato", [cands[0]]);
  assert.equal(uno.reranker.aplicado, false);
});

test("integración en crearConocimiento: la búsqueda informa del reranker; con embeddings ausentes dice «sin reranker» y conserva BM25+RRF", async () => {
  const raiz = await mkdtemp(join(tmpdir(), "nx-rr-")); const dir = await mkdtemp(join(tmpdir(), "nx-rr-i-"));
  try {
    await mkdir(join(raiz, "docs/lab"), { recursive: true });
    await writeFile(join(raiz, "docs/lab", "animales.md"), "# Animales\n\n## Perros\n\nEl perro es un animal doméstico que ladra mucho y custodia la casa familiar durante todo el día.\n\n## Gatos\n\nEl gato es un animal doméstico que maulla y duerme en el sofá de la casa familiar durante todo el día.\n");
    const f = ollamaFetch(["bge-m3"], vec);
    const embeddings = prov(f);
    const k = crearConocimiento({ raiz, dir, embeddings, reranker: (v) => crearReranker({ embeddings, vectorDe: v.vectorDe }), revisarCadaMs: 0 });
    await k.reindexar(); await k.completarEmbeddings();
    const r = await k.buscar("animal doméstico gato felino", { limite: 2 });
    assert.equal(r.reranker?.aplicado, true);
    assert.match(r.resultados[0].titulo, /Gatos/); assert.ok(typeof r.resultados[0].similitud === "number");
    const sin = await k.buscar("animal doméstico gato felino", { limite: 2, reranker: false });
    assert.equal(sin.reranker, undefined, "se puede desactivar por consulta");
    // sin modelo de embeddings
    const g = ollamaFetch(["qwen3.5:9b"], vec); const e2 = prov(g);
    const k2 = crearConocimiento({ raiz, dir: await mkdtemp(join(tmpdir(), "nx-rr-j-")), embeddings: e2, reranker: (v) => crearReranker({ embeddings: e2, vectorDe: v.vectorDe }), revisarCadaMs: 0 });
    await k2.reindexar();
    const r2 = await k2.buscar("animal doméstico gato", { limite: 2 });
    assert.equal(r2.modo, "palabras"); assert.equal(r2.reranker?.aplicado ?? false, false);
    assert.equal(g.llamadas.filter((l) => l.ruta === "/api/embed").length, 0);
  } finally { await rm(raiz, { recursive: true, force: true }); await rm(dir, { recursive: true, force: true }); }
});
