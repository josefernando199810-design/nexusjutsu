// Biblioteca de conocimiento (RAG local) del asistente: fragmentado, BM25 en español, embeddings locales de Ollama (detección por /api/tags,
// /api/embed, NUNCA descarga), fusión híbrida, actualización INCREMENTAL por hash de fragmento y comportamiento con la GPU ocupada.
// Documentos REALES del repositorio para «devuelve el fragmento correcto»; documentos temporales para el reindexado incremental.
// Almacén REAL en disco (carpeta temporal). Ollama FALSO con /api/embed determinista (bolsa de palabras con hash).
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { crearConocimiento } from "../../lib/lab/asistente/conocimiento/indice.ts";
import { crearProveedorEmbeddings, elegirModeloEmbeddings } from "../../lib/lab/asistente/conocimiento/embeddings.ts";
import { fragmentarMarkdown } from "../../lib/lab/asistente/conocimiento/fragmentar.ts";
import { tokenizar } from "../../lib/lab/asistente/conocimiento/texto.ts";
import { ollamaMem } from "./asistente-ayudas-memoria.ts";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const temp = () => mkdtemp(join(tmpdir(), "nx-conoc-"));

test("texto: las variantes del español comparten raíz y las palabras vacías no cuentan", () => {
  assert.deepEqual(tokenizar("Las imágenes del vídeo"), tokenizar("imagen video"));
  assert.ok(tokenizar("modelos y LoRA").includes("lora"));
  assert.deepEqual(tokenizar("qwen3.5:9b"), ["qwen3", "9b"]);
});

test("fragmentar: por encabezados con miga, ids estables por contenido y secciones vacías fusionadas", () => {
  const md = "# Título\n\nIntro larga de la página que explica el propósito del documento con suficiente texto para no fusionarse con nada.\n\n## Uno\n\nTexto del apartado uno con detalles suficientes para existir por sí mismo y ser encontrado después.\n\n### Subapartado\n\nOtro contenido distinto con palabras propias del subapartado y su explicación completa.\n\n## Vacío\n\n## Dos\n\nTexto del apartado dos, que también es lo bastante largo como para formar un fragmento independiente.\n";
  const a = fragmentarMarkdown(md, "doc.md"), b = fragmentarMarkdown(md, "doc.md");
  assert.deepEqual(a.map((x) => x.id), b.map((x) => x.id), "estable");
  assert.ok(a.some((x) => x.titulo === "Título > Uno > Subapartado"));
  assert.ok(!a.some((x) => x.texto.trim() === "## Vacío"), "una sección sin cuerpo no es un fragmento");
  const c = fragmentarMarkdown(md.replace("apartado dos", "apartado TRES"), "doc.md");
  const distintos = c.filter((x) => !a.some((y) => y.id === x.id));
  assert.equal(distintos.length, 1, "solo cambia el id del fragmento editado");
  assert.match(distintos[0].texto, /TRES/);
  const enorme = fragmentarMarkdown(`# T\n\n${"palabra ".repeat(1000)}\n`, "g.md");
  assert.ok(enorme.length > 1 && enorme.every((x) => x.texto.length <= 1200));
});

test("RAG sobre los documentos REALES del repo SIN embeddings: devuelve el fragmento correcto y dice que es búsqueda por palabras", async () => {
  const dir = await temp();
  try {
    const k = crearConocimiento({ raiz: REPO, dir });
    const inf = await k.reindexar();
    assert.ok(inf.archivosLeidos >= 20 && inf.total >= 300, `índice real: ${JSON.stringify(inf)}`);
    const casos: [string, RegExp, RegExp][] = [
      ["guía definitiva para Codex errores conocidos y riesgos abiertos", /GUIA_DEFINITIVA_CODEX\.md$/, /Errores conocidos/],
      ["contrato del chat flotante rutas JSON de adjuntos", /CONTRATO_CHAT\.md$/, /adjuntos/i],
      ["modelo de Ollama por defecto qwen3.5:9b del asistente", /(ASISTENTE_LOCAL|PLAN_DESCARGAS|RELEVO_NUBE|F7_MODELOS_LOCALES)\.md$/, /qwen/i],
    ];
    for (const [q, fuente, texto] of casos) {
      const r = await k.buscar(q, { limite: 3 });
      assert.equal(r.modo, "palabras"); assert.match(r.aviso ?? "", /palabras/i);
      assert.ok(r.resultados.some((x) => fuente.test(x.fuente) && texto.test(`${x.titulo}\n${x.texto}`)), `«${q}» → ${r.resultados.map((x) => x.fuente).join(", ")}`);
    }
    assert.ok((await k.estado()).fragmentos > 300);
    // sin ninguna fuente: no revienta ni inventa
    const vacio = crearConocimiento({ raiz: join(dir, "no-existe"), dir: join(dir, "otro") });
    assert.deepEqual((await vacio.buscar("lo que sea")).resultados, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("RAG CON embeddings (Ollama falso): detecta bge-m3 por /api/tags, no descarga nada, y la búsqueda es híbrida y devuelve el fragmento correcto", async () => {
  const dir = await temp(); const f = await ollamaMem({ modelos: ["qwen3.5:9b", "nomic-embed-text:latest", "bge-m3:latest"] });
  try {
    const emb = crearProveedorEmbeddings({ baseUrl: f.url });
    assert.deepEqual(await emb.detectar(), { disponible: true, modelo: "bge-m3:latest" }, "preferencia bge-m3 sobre nomic-embed-text");
    const k = crearConocimiento({ raiz: REPO, dir, embeddings: emb });
    await k.reindexar();
    let r = await k.buscar("guía definitiva para Codex errores conocidos y riesgos abiertos");
    assert.equal(r.modo, "palabras"); assert.match(r.aviso ?? "", /preparando/, "mientras los vectores no están, se dice y se usan palabras");
    const prog = await k.completarEmbeddings();
    assert.equal(prog.pendientes, 0, JSON.stringify(prog)); assert.ok(prog.nuevos > 300);
    r = await k.buscar("guía definitiva para Codex errores conocidos y riesgos abiertos");
    assert.equal(r.modo, "hibrido"); assert.equal(r.aviso, null);
    assert.ok(r.resultados.some((x) => /GUIA_DEFINITIVA_CODEX\.md$/.test(x.fuente) && /Errores conocidos/.test(x.titulo)), r.resultados.map((x) => x.fuente).join(", "));
    assert.ok(f.cuerposEmbed.every((c) => c.model === "bge-m3:latest"));
    assert.equal(f.llamadas.pull, 0, "nunca se descarga ningún modelo");
    const est = await k.estado(); assert.equal(est.embeddings.modelo, "bge-m3:latest"); assert.equal(est.embeddings.vectores, est.fragmentos);
    // persistido: otra instancia sobre la misma carpeta no recalcula
    const antes = f.textosEmbebidos;
    const k2 = crearConocimiento({ raiz: REPO, dir, embeddings: emb });
    await k2.reindexar(); assert.equal((await k2.completarEmbeddings()).nuevos, 0); assert.equal(f.textosEmbebidos, antes);
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("sin modelo de embeddings instalado: búsqueda léxica honesta; elección de modelo; solo Ollama local", async () => {
  assert.equal(elegirModeloEmbeddings(["qwen3.5:9b", "llava:latest"]), null);
  assert.equal(elegirModeloEmbeddings(["x:1", "nomic-embed-text:latest", "mxbai-embed-large"]), "nomic-embed-text:latest");
  assert.equal(elegirModeloEmbeddings(["x", "bge-m3", "nomic-embed-text"], "nomic-embed-text"), "nomic-embed-text");
  assert.equal(elegirModeloEmbeddings(["x", "bge-m3"], "no-instalado"), null, "forzar un modelo que no está no lo descarga ni lo inventa");
  assert.equal(elegirModeloEmbeddings(["bge-reranker-v2", "foo"]), null, "un reranker no es un modelo de embeddings");
  assert.throws(() => crearProveedorEmbeddings({ baseUrl: "http://ejemplo.com:11434" }), /local|permit|loopback/i);
  const dir = await temp(); const f = await ollamaMem({ modelos: ["qwen3.5:9b"] });
  try {
    const k = crearConocimiento({ raiz: REPO, dir, embeddings: crearProveedorEmbeddings({ baseUrl: f.url }) });
    const r = await k.buscar("contrato del chat flotante");
    assert.equal(r.modo, "palabras"); assert.match(r.aviso ?? "", /Sin embeddings, búsqueda por palabras/); assert.match(r.aviso ?? "", /no descarga modelos/);
    assert.equal(f.llamadas.embed, 0); assert.equal(f.llamadas.pull, 0);
    assert.equal((await k.completarEmbeddings()).nuevos, 0);
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});

test("reindexado INCREMENTAL por hash: cambiar un documento reindexa solo sus fragmentos cambiados y solo esos reciben embeddings", async () => {
  const raiz = await temp(); const dir = await temp(); const f = await ollamaMem({ modelos: ["bge-m3"] });
  try {
    await mkdir(join(raiz, "docs/lab"), { recursive: true });
    const seccion = (n: number, t: string) => `## Sección ${n}\n\n${t} ${"contenido de relleno sobre el tema ".repeat(6)}\n\n`;
    await writeFile(join(raiz, "MAPA_PROYECTO.md"), `# Mapa\n\n${seccion(1, "alfa")}${seccion(2, "beta")}${seccion(3, "gamma")}`);
    await writeFile(join(raiz, "docs/lab/otro.md"), `# Otro\n\n${seccion(1, "delta")}${seccion(2, "epsilon")}`);
    const k = crearConocimiento({ raiz, dir, embeddings: crearProveedorEmbeddings({ baseUrl: f.url }), revisarCadaMs: 0 });
    const a = await k.reindexar();
    assert.equal(a.archivosLeidos, 2); assert.equal(a.fragmentosNuevos, a.total);
    const p0 = await k.completarEmbeddings(); const emb0 = f.textosEmbebidos; assert.equal(emb0, a.total, JSON.stringify(p0));
    const memoriaIntacta = join(dir, "..", "memoria-del-usuario.json"); await writeFile(memoriaIntacta, '{"recuerdo":"no se toca"}');
    const antesIdx = await readFile(join(dir, "indice.json"), "utf8");
    // 1) sin cambios: no se lee nada
    const b = await k.reindexar(); assert.deepEqual([b.archivosLeidos, b.fragmentosNuevos, b.fragmentosEliminados], [0, 0, 0]); assert.equal(await readFile(join(dir, "indice.json"), "utf8"), antesIdx);
    // 2) solo cambia la fecha (mismo contenido): se lee pero no se reindexa nada
    const t = new Date(Date.now() + 5000); await utimes(join(raiz, "MAPA_PROYECTO.md"), t, t);
    const c = await k.reindexar(); assert.deepEqual([c.fragmentosNuevos, c.fragmentosEliminados], [0, 0]);
    // 3) cambia UN fragmento de un documento
    const original = await readFile(join(raiz, "MAPA_PROYECTO.md"), "utf8");
    await writeFile(join(raiz, "MAPA_PROYECTO.md"), original.replace("beta", "BETA-MODIFICADA-NUEVA"));
    const d = await k.reindexar();
    assert.equal(d.archivosLeidos, 1, "solo el documento cambiado"); assert.equal(d.fragmentosNuevos, 1); assert.equal(d.fragmentosEliminados, 1); assert.ok(d.fragmentosConservados >= 2);
    const prog = await k.completarEmbeddings(); assert.equal(prog.nuevos, 1, "solo el fragmento nuevo recibe embedding"); assert.equal(f.textosEmbebidos, emb0 + 1);
    const hit = await k.buscar("BETA-MODIFICADA-NUEVA", { limite: 1 });
    assert.match(hit.resultados[0].texto, /BETA-MODIFICADA-NUEVA/); assert.equal(hit.modo, "hibrido");
    assert.equal((await k.buscar("beta contenido relleno")).resultados.every((x) => !/\bbeta\b/.test(x.texto) || /BETA-MODIFICADA/.test(x.texto)), true, "el fragmento viejo ya no se devuelve");
    // 4) se borra un documento: sus fragmentos y vectores desaparecen
    await rm(join(raiz, "docs/lab/otro.md"));
    const e = await k.reindexar(); assert.equal(e.archivosEliminados, 1); assert.equal(e.fragmentosEliminados, 2);
    const est = await k.estado(); assert.equal(est.embeddings.vectores, est.fragmentos);
    assert.equal(await readFile(memoriaIntacta, "utf8"), '{"recuerdo":"no se toca"}', "la memoria del usuario no se toca al reindexar");
  } finally { await f.cerrar(); await rm(raiz, { recursive: true, force: true }); await rm(dir, { recursive: true, force: true }); }
});

test("con la GPU ocupada no se calculan ni se usan embeddings: búsqueda por palabras sin llamar a Ollama; al liberarse, vuelve la semántica", async () => {
  const dir = await temp(); const f = await ollamaMem({ modelos: ["bge-m3"] });
  try {
    let ocupada: string | null = null;
    const k = crearConocimiento({ raiz: REPO, dir, embeddings: crearProveedorEmbeddings({ baseUrl: f.url }), gpuOcupada: () => ocupada });
    ocupada = "otro trabajo pesado usa la GPU ahora: «comfyui»";
    const p = await k.completarEmbeddings(); assert.equal(p.nuevos, 0); assert.match(p.motivo ?? "", /generación|no se interrumpe/i); assert.equal(f.llamadas.embed, 0);
    const r = await k.buscar("guía definitiva para Codex"); assert.equal(r.modo, "palabras"); assert.match(r.aviso ?? "", /generación en curso/); assert.ok(r.resultados.length > 0);
    assert.equal(f.llamadas.embed, 0, "ni una llamada de embeddings mientras hay una generación");
    ocupada = null;
    assert.equal((await k.completarEmbeddings()).pendientes, 0);
    assert.equal((await k.buscar("guía definitiva para Codex")).modo, "hibrido");
  } finally { await f.cerrar(); await rm(dir, { recursive: true, force: true }); }
});
