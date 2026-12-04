// Cliente HTTP del buscador: `fetch` inyectado con tiempo máximo, tope de tamaño de respuesta (se corta la lectura al pasarse),
// solo https a hosts de la lista cerrada del proveedor, sin seguir redirecciones (el token nunca viaja a otro host), caché con
// caducidad y límite de frecuencia por proveedor. Privacidad: lo único que sale es la URL construida por el proveedor (consulta +
// filtros) y, si la administración lo configuró, la cabecera de autorización. Sin estado global: cada buscador tiene el suyo.
import { ErrorBuscador, type PeticionProveedor } from "./tipos.ts";

export type OpcionesPeticion = { tiempoMaxMs: number; maxBytes: number; hosts: readonly string[] };

export async function pedirJson(f: typeof fetch, pet: PeticionProveedor, o: OpcionesPeticion): Promise<unknown> {
  let url: URL;
  try { url = new URL(pet.url); } catch { throw new ErrorBuscador("red", "Dirección de búsqueda no válida."); }
  if (url.protocol !== "https:" || !o.hosts.includes(url.hostname)) throw new ErrorBuscador("red", "Dirección de búsqueda no permitida para este proveedor.");
  const ctrl = new AbortController();
  let temporizador: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_, rechazar) => {
    temporizador = setTimeout(() => { ctrl.abort(); rechazar(new ErrorBuscador("tiempo", `El proveedor no respondió en ${Math.round(o.tiempoMaxMs / 1000)} s.`)); }, o.tiempoMaxMs);
  });
  const trabajo = (async () => {
    let res: Response;
    try { res = await f(url.toString(), { method: "GET", headers: pet.headers, redirect: "error", signal: ctrl.signal, credentials: "omit" }); }
    catch (e) { if (e instanceof ErrorBuscador) throw e; throw new ErrorBuscador("red", "No se pudo contactar con el proveedor."); }
    if (!res.ok) throw new ErrorBuscador("http", `El proveedor respondió con el error ${res.status}.`);
    const declarado = Number(res.headers.get("content-length") ?? "");
    if (Number.isFinite(declarado) && declarado > o.maxBytes) { ctrl.abort(); throw new ErrorBuscador("tamano", "La respuesta del proveedor es demasiado grande y se descartó."); }
    let texto = "";
    if (res.body) {
      const lector = res.body.getReader();
      const dec = new TextDecoder();
      let total = 0;
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        total += value.byteLength;
        if (total > o.maxBytes) { await lector.cancel().catch(() => undefined); ctrl.abort(); throw new ErrorBuscador("tamano", "La respuesta del proveedor es demasiado grande y se descartó."); }
        texto += dec.decode(value, { stream: true });
      }
      texto += dec.decode();
    } else {
      texto = await res.text();
      if (texto.length > o.maxBytes) throw new ErrorBuscador("tamano", "La respuesta del proveedor es demasiado grande y se descartó.");
    }
    try { return JSON.parse(texto) as unknown; } catch { throw new ErrorBuscador("formato", "La respuesta del proveedor no es JSON válido."); }
  })();
  try { return await Promise.race([trabajo, limite]); }
  finally { clearTimeout(temporizador); trabajo.catch(() => undefined); }
}

/** Caché en memoria con caducidad y tope de entradas (la más antigua sale primero). */
export function crearCache<T>(ttlMs: number, maxEntradas: number, ahora: () => number) {
  const m = new Map<string, { hasta: number; valor: T }>();
  return {
    leer(clave: string): T | null {
      const e = m.get(clave);
      if (!e) return null;
      if (e.hasta <= ahora()) { m.delete(clave); return null; }
      return e.valor;
    },
    guardar(clave: string, valor: T) {
      m.delete(clave);
      m.set(clave, { hasta: ahora() + ttlMs, valor });
      while (m.size > maxEntradas) m.delete(m.keys().next().value as string);
    },
    tamano: () => m.size,
  };
}

/** Ventana deslizante: como mucho `max` peticiones por `ventanaMs` y proveedor. */
export function crearLimitador(max: number, ventanaMs: number, ahora: () => number) {
  const marcas = new Map<string, number[]>();
  return {
    /** true = permitido (y se anota); false = hay que esperar. */
    intentar(clave: string): boolean {
      const t = ahora();
      const vivas = (marcas.get(clave) ?? []).filter((x) => t - x < ventanaMs);
      if (vivas.length >= max) { marcas.set(clave, vivas); return false; }
      vivas.push(t); marcas.set(clave, vivas);
      return true;
    },
  };
}
