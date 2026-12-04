// Detección de duplicados por ETAPAS (barata → cara): 1) tamaño idéntico; 2) hash parcial (tamaño + extremos) entre los del mismo
// tamaño; 3) SHA-256 completo SOLO entre los que coinciden en las dos primeras. Un archivo con tamaño único nunca se hashea.
// Nunca decide nada: devuelve grupos confirmados (SHA-256 igual). Reutiliza hash.ts vía CacheHash.
import type { CacheHash } from "./cache-hash.ts";
import type { Elemento, GrupoDuplicado } from "./tipos.ts";

export type ResultadoDuplicados = { grupos: GrupoDuplicado[]; etapas: { porTamano: number; candidatosTamano: number; candidatosParcial: number }; };

export async function buscarDuplicados(elementos: Elemento[], cache: CacheHash, o: { signal?: AbortSignal } = {}): Promise<ResultadoDuplicados> {
  const porTamano = new Map<number, Elemento[]>();
  for (const e of elementos) if (e.tamano > 0) porTamano.set(e.tamano, [...(porTamano.get(e.tamano) ?? []), e]);
  let candidatosTamano = 0, candidatosParcial = 0;
  const grupos: GrupoDuplicado[] = [];
  for (const [tamano, g] of porTamano) {
    if (g.length < 2) continue;
    candidatosTamano += g.length;
    const porParcial = new Map<string, Elemento[]>();
    for (const e of g) {
      if (o.signal?.aborted) throw new Error("Cancelado.");
      e.hashParcial = await cache.parcial(e.ruta, e.tamano, e.mtimeMs);
      porParcial.set(e.hashParcial, [...(porParcial.get(e.hashParcial) ?? []), e]);
    }
    for (const sub of porParcial.values()) {
      if (sub.length < 2) continue;
      candidatosParcial += sub.length;
      const porSha = new Map<string, Elemento[]>();
      for (const e of sub) {
        if (o.signal?.aborted) throw new Error("Cancelado.");
        e.sha256 = await cache.sha256(e.ruta, e.tamano, e.mtimeMs);
        porSha.set(e.sha256, [...(porSha.get(e.sha256) ?? []), e]);
      }
      for (const [sha, s] of porSha) if (s.length > 1) grupos.push({ sha256: sha, tamano, ids: s.map((e) => e.id).sort(), etapa: "tamano+parcial+sha256" });
    }
  }
  await cache.guardar();
  return { grupos: grupos.sort((a, b) => a.sha256.localeCompare(b.sha256)), etapas: { porTamano: porTamano.size, candidatosTamano, candidatosParcial } };
}
