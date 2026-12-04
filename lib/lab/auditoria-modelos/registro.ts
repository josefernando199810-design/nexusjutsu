// REGISTRO persistente de modelos conocidos y detección de CAMBIOS DE UBICACIÓN: si un modelo registrado ya no está en su ruta (con la
// ubicación conectada) pero otro archivo con el mismo tamaño y hash aparece en otra, se ACTUALIZA el registro y no se vuelve a
// descargar ni a evaluar. Si su ubicación está desconectada no se toca (no es «movido» ni «perdido»). Hash por etapas: tamaño →
// parcial → SHA-256 (solo del candidato). No borra nada.
import { join } from "node:path";
import type { CacheHash } from "./cache-hash.ts";
import { escribirJsonAtomico, leerJson } from "./fsutil.ts";
import type { Elemento, ResultadoInventario } from "./tipos.ts";

export type FilaRegistro = { id: string; ubicacionId: string; ruta: string; rutaRelativa: string; nombre: string; tamano: number; sha256: string | null; hashParcial: string | null; visto: string; tipo: string; familia: string | null };
export type CambioUbicacion = { de: string; a: string; sha256: string | null; certeza: "confirmado" | "probable" };
export type ResultadoReconciliacion = { cambios: CambioUbicacion[]; desconectados: string[]; faltantes: string[]; nuevos: number; conocidos: number };
export type Registro = { version: 1; modelos: Record<string, FilaRegistro>; historial: (CambioUbicacion & { en: string })[] };

export const rutaRegistro = (salida: string): string => join(salida, "registro-modelos.json");
export const cargarRegistro = (salida: string): Promise<Registro> => leerJson<Registro>(rutaRegistro(salida), { version: 1, modelos: {}, historial: [] });
export const guardarRegistro = (salida: string, r: Registro): Promise<void> => escribirJsonAtomico(rutaRegistro(salida), r);

export async function reconciliar(reg: Registro, inv: ResultadoInventario, cache: CacheHash, ahora: string = new Date().toISOString()): Promise<ResultadoReconciliacion> {
  const res: ResultadoReconciliacion = { cambios: [], desconectados: [], faltantes: [], nuevos: 0, conocidos: 0 };
  const actuales = new Map(inv.elementos.map((e) => [e.id, e]));
  const desconectadas = new Set(inv.desconectadas);
  const sinPareja = inv.elementos.filter((e) => !reg.modelos[e.id]);
  const usados = new Set<string>();
  for (const f of Object.values(reg.modelos)) {
    if (actuales.has(f.id)) continue;
    if (desconectadas.has(f.ubicacionId)) { res.desconectados.push(f.id); continue; }
    // Falta con su ubicación conectada: ¿está en otra ruta?
    let hallado: Elemento | null = null; let certeza: "confirmado" | "probable" = "probable";
    for (const c of sinPareja) {
      if (usados.has(c.id) || c.tamano !== f.tamano) continue;
      const parcial = await cache.parcial(c.ruta, c.tamano, c.mtimeMs);
      if (f.hashParcial && parcial !== f.hashParcial) continue;
      if (f.sha256) { if ((await cache.sha256(c.ruta, c.tamano, c.mtimeMs)) !== f.sha256) continue; certeza = "confirmado"; }
      hallado = c; c.hashParcial = parcial; break;
    }
    if (hallado) {
      usados.add(hallado.id);
      const cambio: CambioUbicacion = { de: f.ruta, a: hallado.ruta, sha256: f.sha256, certeza };
      res.cambios.push(cambio); reg.historial.push({ ...cambio, en: ahora });
      delete reg.modelos[f.id];
      reg.modelos[hallado.id] = { ...f, id: hallado.id, ubicacionId: hallado.ubicacionId, ruta: hallado.ruta, rutaRelativa: hallado.rutaRelativa, nombre: hallado.nombre, visto: ahora };
    } else res.faltantes.push(f.id);
  }
  for (const e of inv.elementos) {
    const previo = reg.modelos[e.id];
    if (previo) { res.conocidos++; if (previo.tamano !== e.tamano) { previo.sha256 = null; previo.hashParcial = null; } }
    else if (!usados.has(e.id)) res.nuevos++;
    const parcial = e.hashParcial ?? (await cache.parcial(e.ruta, e.tamano, e.mtimeMs));
    e.hashParcial = parcial;
    const sha = e.sha256 ?? reg.modelos[e.id]?.sha256 ?? cache.conocido(e.ruta, e.tamano, e.mtimeMs).sha256 ?? null;
    reg.modelos[e.id] = { id: e.id, ubicacionId: e.ubicacionId, ruta: e.ruta, rutaRelativa: e.rutaRelativa, nombre: e.nombre, tamano: e.tamano, sha256: sha, hashParcial: parcial, visto: ahora, tipo: e.tipo, familia: e.familia };
  }
  await cache.guardar();
  return res;
}
