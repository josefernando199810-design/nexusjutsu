// Reranker OPCIONAL del RAG del asistente (Bloque E): reordena los mejores candidatos de BM25 (+RRF) por similitud COSENO entre el embedding de la
// consulta y el de cada pasaje, usando un modelo de embeddings de Ollama YA instalado.
// Qué es y qué no: Ollama NO tiene un endpoint de reranking (verificado en ollama/ollama: server/routes.go solo registra POST /api/embed y
// /api/embeddings para vectores; no existe ninguna ruta «rerank» ni campo equivalente en api/types.go). `POST /api/embed` recibe
// {model, input: string | string[], truncate?, keep_alive?, dimensions?} y devuelve {model, embeddings: number[][]} (api/types.go, EmbedRequest/EmbedResponse).
// Por eso este reranker es de BI-ENCODER (coseno de vectores), no un cross-encoder: mejora el orden pero no es un reranker dedicado. Un modelo de
// nombre «…rerank…» no se usa (necesitaría otra API). Sin modelo de embeddings → «sin reranker» y BM25+RRF siguen igual. NUNCA descarga nada.
// No usa la GPU mientras hay una generación (gpuOcupada) y reutiliza los vectores ya guardados del índice (solo calcula el de la consulta y los que falten).
// Sin verificar contra un Ollama real (pruebas con un Ollama FALSO que habla el mismo protocolo).
import { coseno, type ProveedorEmbeddings } from "./embeddings.ts";

export type Candidato = { id: string; titulo: string; texto: string };
export type InfoReranker = { aplicado: boolean; metodo: "embeddings-coseno" | "ninguno"; modelo?: string; motivo?: string };
export type EstadoReranker = { disponible: true; modelo: string; metodo: "embeddings-coseno"; nota: string } | { disponible: false; motivo: string };

export function crearReranker(op: {
  embeddings: ProveedorEmbeddings | null | (() => ProveedorEmbeddings | null);
  /** Motivo por el que NO se debe usar la GPU ahora (generación activa) o null. */
  gpuOcupada?: () => string | null | Promise<string | null>;
  /** Vector ya calculado de un fragmento del índice (evita recalcularlo). */
  vectorDe?: (id: string) => ArrayLike<number> | undefined;
  /** Cuántos candidatos como máximo se reordenan (por defecto 12). */
  topK?: number;
}) {
  const prov = () => (typeof op.embeddings === "function" ? op.embeddings() : op.embeddings);
  const topK = op.topK ?? 12;

  async function estado(signal?: AbortSignal): Promise<EstadoReranker> {
    const p = prov();
    if (!p) return { disponible: false, motivo: "Sin reranker: no hay proveedor de embeddings (el chat local no es Ollama). La búsqueda sigue con BM25." };
    const d = await p.detectar(signal);
    if (!d.disponible) return { disponible: false, motivo: `Sin reranker: ${d.motivo}` };
    return { disponible: true, modelo: d.modelo, metodo: "embeddings-coseno", nota: "Reordena los mejores resultados por coseno de embeddings (Ollama no tiene un endpoint de reranking dedicado)." };
  }

  /** Reordena los primeros `topK` candidatos; el resto queda detrás en su orden. Nunca lanza: si algo falla devuelve el orden original y lo dice. */
  async function reordenar<T extends Candidato>(consulta: string, candidatos: readonly T[], signal?: AbortSignal): Promise<{ resultados: T[]; reranker: InfoReranker; similitud: Map<string, number> }> {
    const sin = (motivo: string) => ({ resultados: [...candidatos], reranker: { aplicado: false, metodo: "ninguno" as const, motivo }, similitud: new Map<string, number>() });
    if (candidatos.length < 2) return sin("Hay menos de dos resultados: no hay nada que reordenar.");
    const e = await estado(signal).catch(() => ({ disponible: false as const, motivo: "Sin reranker: no se pudo consultar Ollama." }));
    if (!e.disponible) return sin(e.motivo);
    const ocupada = (await op.gpuOcupada?.()) ?? null;
    if (ocupada) return sin(`Sin reranker ahora: hay una generación en curso y no se usa la GPU para embeddings (${ocupada}).`);
    const cabeza = candidatos.slice(0, topK), cola = candidatos.slice(topK);
    try {
      const faltan = cabeza.filter((c) => !op.vectorDe?.(c.id));
      const vs = await prov()!.embeber(e.modelo, [consulta, ...faltan.map((c) => `${c.titulo}\n${c.texto}`)], signal);
      const q = vs[0];
      const nuevos = new Map(faltan.map((c, i) => [c.id, vs[i + 1]] as const));
      const sim = new Map<string, number>();
      for (const c of cabeza) { const v = op.vectorDe?.(c.id) ?? nuevos.get(c.id); if (v) sim.set(c.id, Math.round(coseno(q, v) * 1000) / 1000); }
      const orden = [...cabeza].sort((a, b) => (sim.get(b.id) ?? -2) - (sim.get(a.id) ?? -2) || cabeza.indexOf(a) - cabeza.indexOf(b));
      return { resultados: [...orden, ...cola], reranker: { aplicado: true, metodo: "embeddings-coseno", modelo: e.modelo }, similitud: sim };
    } catch (x) { return sin(`Sin reranker en esta consulta: falló el modelo de embeddings (${(x as Error).message}).`); }
  }
  return { estado, reordenar };
}
export type Reranker = ReturnType<typeof crearReranker>;
