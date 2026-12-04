// Biblioteca de conocimiento de Nexusjutsu para el asistente (RAG local, solo lectura, global: no contiene datos de usuarios).
// Qué hace: indexa por FRAGMENTOS los documentos del repositorio (MAPA_PROYECTO.md, docs/lab/**, docs/continuidad/MAPA_DEL_PROYECTO.md,
// guía de Codex, errores conocidos…) y los busca con BM25 en español; si hay un modelo de embeddings local de Ollama YA instalado, combina
// BM25 + coseno por fusión de rangos (RRF). Sin embeddings → «búsqueda por palabras», y se dice. Sin GPU no hace falta nada: lo léxico es CPU.
// ACTUALIZACIÓN INCREMENTAL: por archivo se guarda (tamaño, mtime, hash); si no cambió, ni se lee; si cambió, se refragmenta y solo los
// fragmentos con id (hash) nuevo se añaden, los que ya no existen se quitan y los embeddings de los que siguen se conservan. La memoria del
// usuario vive en otro almacén y NUNCA se toca aquí. Almacén: dos JSON atómicos en <datos>/asistente/ (ver ARQUITECTURA_MEMORIA.md).
// Los textos devueltos son DATO NO CONFIABLE (los envuelve seguridad.ts). Sin verificar: calidad con modelos reales del PC.
import { createHash } from "node:crypto";
import { mkdir, open, readdir, readFile, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { escribirAtomico } from "../../app/nucleo/almacen.ts";
import { aBase64, coseno, deBase64, type ProveedorEmbeddings } from "./embeddings.ts";
import { fragmentarMarkdown, type Fragmento } from "./fragmentar.ts";
import { crearBM25, tokenizar } from "./texto.ts";
import type { InfoReranker, Reranker } from "./reranker.ts";

/** Documentos fijos y carpetas recorridas (relativos a la raíz del repositorio). Solo .md; nada fuera de estas rutas. */
export const FUENTES_FIJAS = ["MAPA_PROYECTO.md", "docs/continuidad/MAPA_DEL_PROYECTO.md", "docs/lab/arquitectura/CONEXIONES.md", "docs/lab/INSTRUCCIONES_CLAUDE_CODEX.md", "docs/continuidad/REGLAS_DE_DOCUMENTACION.md"] as const;
export const CARPETAS_FUENTE = ["docs/lab"] as const;
const MAX_ARCHIVO = 600_000;
const MAX_ARCHIVOS = 400;
const LOTE_EMBEDDINGS = 16;

type RegistroArchivo = { tam: number; mtime: number; hash: string; ids: string[] };
type FormaIndice = { version: 1; archivos: Record<string, RegistroArchivo>; fragmentos: Record<string, Fragmento> };
type FormaEmb = { version: 1; modelo: string | null; dim: number; vectores: Record<string, string> };
export type InformeReindexado = { archivosLeidos: number; archivosSinCambios: number; archivosEliminados: number; fragmentosNuevos: number; fragmentosConservados: number; fragmentosEliminados: number; total: number; ms: number };
export type ResultadoBusqueda = { fuente: string; titulo: string; texto: string; puntuacion: number; /** Coseno consulta↔pasaje si el reranker lo reordenó. */ similitud?: number };
export type RespuestaBusqueda = { modo: "hibrido" | "palabras"; aviso: string | null; resultados: ResultadoBusqueda[]; /** Qué hizo el reranker (si hay uno configurado): aplicado, o por qué «sin reranker». */ reranker?: InfoReranker };

async function listarMd(raiz: string, rel: string, acc: string[], prof = 0): Promise<void> {
  if (prof > 6 || acc.length >= MAX_ARCHIVOS) return;
  let ents;
  try { ents = await readdir(join(raiz, rel), { withFileTypes: true }); } catch { return; }
  for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.isSymbolicLink()) continue; // nunca se siguen enlaces fuera del repositorio
    const r = `${rel}/${e.name}`;
    if (e.isDirectory()) await listarMd(raiz, r, acc, prof + 1);
    else if (e.isFile() && e.name.toLowerCase().endsWith(".md") && acc.length < MAX_ARCHIVOS) acc.push(r);
  }
}

export function crearConocimiento(op: {
  /** Raíz del repositorio (donde están MAPA_PROYECTO.md y docs/). */
  raiz: string;
  /** Carpeta de datos del asistente (se crea): indice.json y embeddings.json. */
  dir: string;
  embeddings?: ProveedorEmbeddings | null;
  /** Motivo por el que NO se debe usar la GPU ahora (generación pesada activa) o null. Con motivo: ni se calculan ni se usan embeddings. */
  gpuOcupada?: () => string | null | Promise<string | null>;
  /** Espera mínima entre comprobaciones de cambios en disco (ms); 0 = comprobar siempre. */
  revisarCadaMs?: number;
  /** Reranker opcional (embeddings por coseno sobre el top-k); sin él o sin modelo de embeddings, BM25+RRF siguen igual. */
  reranker?: (v: { vectorDe: (id: string) => ArrayLike<number> | undefined }) => Reranker | null;
}) {
  const raiz = resolve(op.raiz);
  const dirIdx = join(resolve(op.dir), "indice.json");
  const dirEmb = join(resolve(op.dir), "embeddings.json");
  let indice: FormaIndice | null = null;
  let emb: FormaEmb = { version: 1, modelo: null, dim: 0, vectores: {} };
  let bm25: ReturnType<typeof crearBM25> | null = null;
  let vectores = new Map<string, Float32Array>();
  let ultimaRevision = 0;
  let enReindexado: Promise<InformeReindexado> | null = null;
  let enEmbeddings: Promise<{ nuevos: number; pendientes: number; motivo: string | null }> | null = null;

  async function cargar(): Promise<FormaIndice> {
    if (indice) return indice;
    await mkdir(resolve(op.dir), { recursive: true });
    try { const d = JSON.parse(await readFile(dirIdx, "utf8")) as FormaIndice; indice = d?.version === 1 && d.archivos && d.fragmentos ? d : { version: 1, archivos: {}, fragmentos: {} }; } catch { indice = { version: 1, archivos: {}, fragmentos: {} }; }
    try { const d = JSON.parse(await readFile(dirEmb, "utf8")) as FormaEmb; if (d?.version === 1 && d.vectores) emb = d; } catch { /* sin embeddings guardados */ }
    vectores = new Map(Object.entries(emb.vectores).map(([k, v]) => [k, deBase64(v)]));
    return indice;
  }
  const invalidar = () => { bm25 = null; };
  const guardarIdx = async () => { await mkdir(resolve(op.dir), { recursive: true }); await escribirAtomico(dirIdx, JSON.stringify(indice)); };
  const guardarEmb = async () => { await escribirAtomico(dirEmb, JSON.stringify(emb)); };

  async function leerArchivo(rel: string): Promise<{ texto: string; tam: number; mtime: number } | null> {
    const ruta = resolve(raiz, rel);
    if (!ruta.startsWith(raiz + sep)) return null;
    try {
      const st = await stat(ruta);
      if (!st.isFile()) return null;
      const fh = await open(ruta, "r");
      try { const b = Buffer.alloc(Math.min(st.size, MAX_ARCHIVO)); const { bytesRead } = await fh.read(b, 0, b.length, 0); return { texto: b.subarray(0, bytesRead).toString("utf8"), tam: st.size, mtime: Math.floor(st.mtimeMs) }; } finally { await fh.close(); }
    } catch { return null; }
  }
  async function statArchivo(rel: string): Promise<{ tam: number; mtime: number } | null> {
    try { const st = await stat(resolve(raiz, rel)); return st.isFile() ? { tam: st.size, mtime: Math.floor(st.mtimeMs) } : null; } catch { return null; }
  }

  async function fuentes(): Promise<string[]> {
    const acc: string[] = [];
    for (const c of CARPETAS_FUENTE) await listarMd(raiz, c, acc);
    const set = new Set<string>();
    for (const f of [...FUENTES_FIJAS, ...acc]) if (await statArchivo(f)) set.add(f);
    return [...set].sort();
  }

  async function reindexarInterno(): Promise<InformeReindexado> {
    const t0 = Date.now();
    const idx = await cargar();
    const inf = { archivosLeidos: 0, archivosSinCambios: 0, archivosEliminados: 0, fragmentosNuevos: 0, fragmentosConservados: 0, fragmentosEliminados: 0 };
    const actuales = await fuentes();
    let cambio = false;
    for (const rel of actuales) {
      const reg = idx.archivos[rel];
      const st = await statArchivo(rel);
      if (reg && st && reg.tam === st.tam && reg.mtime === st.mtime) { inf.archivosSinCambios++; continue; }
      const f = await leerArchivo(rel);
      if (!f) continue;
      const h = createHash("sha256").update(f.texto).digest("hex");
      if (reg && reg.hash === h) { reg.tam = f.tam; reg.mtime = f.mtime; inf.archivosSinCambios++; cambio = true; continue; } // solo cambió la fecha
      inf.archivosLeidos++; cambio = true;
      const nuevos = fragmentarMarkdown(f.texto, rel);
      const nuevosIds = new Set(nuevos.map((x) => x.id));
      for (const id of reg?.ids ?? []) if (!nuevosIds.has(id)) { delete idx.fragmentos[id]; inf.fragmentosEliminados++; }
      for (const x of nuevos) { if (idx.fragmentos[x.id]) inf.fragmentosConservados++; else { idx.fragmentos[x.id] = x; inf.fragmentosNuevos++; } }
      idx.archivos[rel] = { tam: f.tam, mtime: f.mtime, hash: h, ids: nuevos.map((x) => x.id) };
    }
    for (const rel of Object.keys(idx.archivos)) {
      if (actuales.includes(rel)) continue;
      for (const id of idx.archivos[rel].ids) { delete idx.fragmentos[id]; inf.fragmentosEliminados++; }
      delete idx.archivos[rel]; inf.archivosEliminados++; cambio = true;
    }
    if (cambio) {
      await guardarIdx();
      invalidar();
      // vectores huérfanos (su fragmento ya no existe)
      let huerfanos = 0;
      for (const id of Object.keys(emb.vectores)) if (!idx.fragmentos[id]) { delete emb.vectores[id]; vectores.delete(id); huerfanos++; }
      if (huerfanos) await guardarEmb();
    }
    ultimaRevision = Date.now();
    return { ...inf, total: Object.keys(idx.fragmentos).length, ms: Date.now() - t0 };
  }
  const reindexar = (): Promise<InformeReindexado> => (enReindexado ??= reindexarInterno().finally(() => { enReindexado = null; }));

  /** Reindexa si pasó el tiempo de revisión (barato: solo compara tamaño y fecha de cada archivo). */
  async function asegurar(): Promise<void> {
    await cargar();
    if (Date.now() - ultimaRevision >= (op.revisarCadaMs ?? 30_000) || !Object.keys(indice!.fragmentos).length) await reindexar();
  }

  function indiceBM25() {
    if (bm25) return bm25;
    const docs = Object.values(indice!.fragmentos).map((f) => ({ id: f.id, tokens: [...tokenizar(f.titulo), ...tokenizar(f.titulo), ...tokenizar(f.fuente), ...tokenizar(f.texto)] }));
    return (bm25 = crearBM25(docs));
  }

  /** Calcula los embeddings que faltan (por lotes). No hace nada si no hay modelo de embeddings o la GPU está ocupada. Nunca lanza. */
  async function completarEmbeddings(signal?: AbortSignal, max = 2000): Promise<{ nuevos: number; pendientes: number; motivo: string | null }> {
    if (enEmbeddings) return enEmbeddings;
    enEmbeddings = (async () => {
      await asegurar();
      const idx = indice!;
      const falta = () => Object.keys(idx.fragmentos).filter((id) => !vectores.has(id));
      if (!op.embeddings) return { nuevos: 0, pendientes: falta().length, motivo: "Sin proveedor de embeddings." };
      const det = await op.embeddings.detectar(signal);
      if (!det.disponible) return { nuevos: 0, pendientes: falta().length, motivo: det.motivo };
      const ocupada = (await op.gpuOcupada?.()) ?? null;
      if (ocupada) return { nuevos: 0, pendientes: falta().length, motivo: `Embeddings en espera: ${ocupada}. No se interrumpe ninguna generación.` };
      if (emb.modelo !== det.modelo) { emb = { version: 1, modelo: det.modelo, dim: 0, vectores: {} }; vectores = new Map(); } // otro modelo → otros vectores
      let nuevos = 0;
      try {
        const ids = falta().slice(0, max);
        for (let i = 0; i < ids.length; i += LOTE_EMBEDDINGS) {
          if (signal?.aborted) break;
          if (await op.gpuOcupada?.()) return { nuevos, pendientes: falta().length, motivo: "Embeddings pausados: empezó una generación." };
          const lote = ids.slice(i, i + LOTE_EMBEDDINGS);
          const vs = await op.embeddings.embeber(det.modelo, lote.map((id) => `${idx.fragmentos[id].titulo}\n${idx.fragmentos[id].texto}`), signal);
          lote.forEach((id, k) => { emb.vectores[id] = aBase64(vs[k]); vectores.set(id, Float32Array.from(vs[k])); emb.dim = vs[k].length; nuevos++; });
        }
      } catch (e) { await guardarEmb().catch(() => {}); return { nuevos, pendientes: falta().length, motivo: `Embeddings interrumpidos: ${(e as Error).message}` }; }
      if (nuevos) await guardarEmb();
      return { nuevos, pendientes: falta().length, motivo: null };
    })().finally(() => { enEmbeddings = null; });
    return enEmbeddings;
  }

  async function buscar(consulta: string, opciones: { limite?: number; signal?: AbortSignal; /** false = sin reranker aunque haya uno (por defecto, se usa). */ reranker?: boolean } = {}): Promise<RespuestaBusqueda> {
    await asegurar();
    const idx = indice!;
    const limite = Math.max(1, Math.min(opciones.limite ?? 4, 10));
    const q = tokenizar(consulta);
    const lexico = q.length ? indiceBM25().buscar(q, 30) : [];
    let modo: RespuestaBusqueda["modo"] = "palabras";
    let aviso: string | null = "Sin embeddings: búsqueda por palabras (BM25).";
    let ranking = lexico.map((r) => ({ id: r.id, puntuacion: r.puntuacion }));
    if (op.embeddings) {
      const det = await op.embeddings.detectar(opciones.signal);
      const total = Object.keys(idx.fragmentos).length;
      const ocupada = (await op.gpuOcupada?.()) ?? null;
      if (!det.disponible) aviso = `Sin embeddings, búsqueda por palabras. ${det.motivo}`;
      else if (ocupada) aviso = `Búsqueda por palabras (hay una generación en curso y no se usa la GPU para embeddings: ${ocupada}).`;
      else if (emb.modelo !== det.modelo || vectores.size < total * 0.95) {
        aviso = `Búsqueda por palabras: los embeddings (${det.modelo}) aún se están preparando (${emb.modelo === det.modelo ? vectores.size : 0}/${total} fragmentos).`;
        void completarEmbeddings().catch(() => undefined); // se preparan en segundo plano (solo si la GPU está libre; nunca interrumpe nada)
      }
      else {
        try {
          const [qv] = await op.embeddings.embeber(det.modelo, [consulta], opciones.signal);
          const sem = [...vectores].map(([id, v]) => ({ id, s: coseno(qv, v) })).filter((x) => idx.fragmentos[x.id]).sort((a, b) => b.s - a.s).slice(0, 30);
          const rrf = new Map<string, number>();
          lexico.forEach((r, i) => rrf.set(r.id, (rrf.get(r.id) ?? 0) + 1 / (60 + i + 1)));
          sem.forEach((r, i) => rrf.set(r.id, (rrf.get(r.id) ?? 0) + 1 / (60 + i + 1)));
          ranking = [...rrf].map(([id, puntuacion]) => ({ id, puntuacion })).sort((a, b) => b.puntuacion - a.puntuacion);
          modo = "hibrido"; aviso = null;
        } catch { aviso = "Búsqueda por palabras: falló el modelo de embeddings local en esta consulta."; }
      }
    }
    const rr = op.reranker && opciones.reranker !== false ? op.reranker({ vectorDe: (id) => vectores.get(id) }) : null;
    let infoRr: InfoReranker | undefined;
    let sim = new Map<string, number>();
    if (rr && ranking.length) {
      const cand = ranking.slice(0, Math.max(limite * 2, 10)).filter((r) => idx.fragmentos[r.id]).map((r) => ({ id: r.id, titulo: idx.fragmentos[r.id].titulo, texto: idx.fragmentos[r.id].texto, puntuacion: r.puntuacion }));
      const o = await rr.reordenar(consulta, cand, opciones.signal);
      infoRr = o.reranker; sim = o.similitud;
      if (o.reranker.aplicado) ranking = [...o.resultados.map((c) => ({ id: c.id, puntuacion: c.puntuacion })), ...ranking.slice(cand.length)];
    }
    return { modo, aviso, ...(infoRr ? { reranker: infoRr } : {}), resultados: ranking.slice(0, limite).map((r) => { const f = idx.fragmentos[r.id]; return { fuente: f.fuente, titulo: f.titulo, texto: f.texto.slice(0, 1200), puntuacion: Math.round(r.puntuacion * 1000) / 1000, ...(sim.has(r.id) ? { similitud: sim.get(r.id)! } : {}) }; }) };
  }

  async function estado() {
    await cargar();
    const total = Object.keys(indice!.fragmentos).length;
    return { archivos: Object.keys(indice!.archivos).length, fragmentos: total, embeddings: { modelo: emb.modelo, vectores: vectores.size, dimension: emb.dim || null }, revisadoEn: ultimaRevision ? new Date(ultimaRevision).toISOString() : null, raiz: relative(process.cwd(), raiz) || "." };
  }
  /** Solo para pruebas y diagnóstico: fragmentos actuales por id. */
  async function fragmentos(): Promise<Fragmento[]> { await cargar(); return Object.values(indice!.fragmentos); }

  return { reindexar, buscar, completarEmbeddings, estado, fragmentos, asegurar };
}
export type Conocimiento = ReturnType<typeof crearConocimiento>;
