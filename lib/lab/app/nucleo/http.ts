// Aplicación de laboratorio — HTTP mínimo sin dependencias: enrutador, lectura de cuerpos con límite, cookies y respuestas.
// Todas las páginas y la API se registran aquí. Seguridad: el servidor solo escucha en 127.0.0.1; cookies HttpOnly +
// SameSite=Strict; los formularios llevan token CSRF (ver sesion.ts); cabeceras CSP/nosniff/frame-ancestors.
// Al integrarse en Codex: las rutas se traducen a app/api/** de Next.js; los manejadores ya son funciones puras sobre Peticion.
import type { IncomingMessage, ServerResponse } from "node:http";

export type Metodo = "GET" | "POST";
export type Peticion = {
  metodo: Metodo;
  ruta: string;
  params: Record<string, string>;
  query: URLSearchParams;
  cookies: Record<string, string>;
  cabeceras: IncomingMessage["headers"];
  /** Lee el cuerpo (una vez). Formularios → URLSearchParams; JSON → objeto; binario → Uint8Array. */
  cuerpo(): Promise<Uint8Array>;
  formulario(): Promise<URLSearchParams>;
  json<T = unknown>(): Promise<T>;
  senal: AbortSignal;
};
export type Respuesta = {
  estado: number;
  cabeceras: Record<string, string | string[]>;
  cuerpo: string | Uint8Array | AsyncIterable<string | Uint8Array> | null;
};
export type Manejador<C> = (p: Peticion, c: C) => Promise<Respuesta> | Respuesta;

export class ErrorHttp extends Error {
  estado: number;
  constructor(estado: number, mensaje: string) { super(mensaje); this.estado = estado; this.name = "ErrorHttp"; }
}

export const MAX_CUERPO = 30 * 1024 * 1024;
export const SEGURIDAD = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
};

export const html = (cuerpo: string, estado = 200, extra: Record<string, string | string[]> = {}): Respuesta =>
  ({ estado, cabeceras: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", ...SEGURIDAD, ...extra }, cuerpo });
export const json = (datos: unknown, estado = 200): Respuesta =>
  ({ estado, cabeceras: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SEGURIDAD }, cuerpo: JSON.stringify(datos) });
export const redirigir = (a: string, extra: Record<string, string | string[]> = {}): Respuesta => {
  if (!a.startsWith("/") || a.startsWith("//")) a = "/";
  return { estado: 303, cabeceras: { location: a, ...extra }, cuerpo: null };
};
export const binario = (datos: Uint8Array, tipo: string, extra: Record<string, string> = {}): Respuesta =>
  ({ estado: 200, cabeceras: { "content-type": tipo, "cache-control": "private, max-age=60", ...SEGURIDAD, ...extra }, cuerpo: datos });
export const eventos = (fuente: AsyncIterable<string>): Respuesta =>
  ({ estado: 200, cabeceras: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive", ...SEGURIDAD }, cuerpo: fuente });

/** Escapa texto para HTML (contenido y atributos). */
export function esc(v: unknown): string {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function leerCookies(cabecera: string | undefined): Record<string, string> {
  const r: Record<string, string> = Object.create(null);
  for (const parte of (cabecera ?? "").split(";")) {
    const i = parte.indexOf("=");
    if (i < 1) continue;
    const k = parte.slice(0, i).trim();
    try { r[k] = decodeURIComponent(parte.slice(i + 1).trim()); } catch { /* cookie mal codificada: se ignora */ }
  }
  return r;
}
export const cookie = (nombre: string, valor: string, opciones: { maxAge?: number } = {}) =>
  `${nombre}=${encodeURIComponent(valor)}; Path=/; HttpOnly; SameSite=Strict${opciones.maxAge !== undefined ? `; Max-Age=${opciones.maxAge}` : ""}`;

type Ruta<C> = { metodo: Metodo; partes: string[]; manejador: Manejador<C> };

export function crearEnrutador<C>() {
  const rutas: Ruta<C>[] = [];
  const registrar = (metodo: Metodo, patron: string, manejador: Manejador<C>) => {
    rutas.push({ metodo, partes: patron.split("/").filter(Boolean), manejador });
  };
  function buscar(metodo: string, ruta: string): { manejador: Manejador<C>; params: Record<string, string> } | "metodo" | null {
    const partes = ruta.split("/").filter(Boolean);
    let otroMetodo = false;
    for (const r of rutas) {
      if (r.partes.length !== partes.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < partes.length && ok; i++) {
        const p = r.partes[i];
        if (p.startsWith(":")) {
          let v: string;
          try { v = decodeURIComponent(partes[i]); } catch { ok = false; break; }
          if (!/^[\w.@-]{1,128}$/.test(v)) ok = false; else params[p.slice(1)] = v;
        } else if (p !== partes[i]) ok = false;
      }
      if (!ok) continue;
      if (r.metodo !== metodo) { otroMetodo = true; continue; }
      return { manejador: r.manejador, params };
    }
    return otroMetodo ? "metodo" : null;
  }
  return {
    get: (patron: string, m: Manejador<C>) => registrar("GET", patron, m),
    post: (patron: string, m: Manejador<C>) => registrar("POST", patron, m),
    buscar,
    rutas: () => rutas.map((r) => `${r.metodo} /${r.partes.join("/")}`),
  };
}
export type Enrutador<C> = ReturnType<typeof crearEnrutador<C>>;

/** Convierte una petición de node:http en Peticion (cuerpo perezoso con límite). */
export function peticionDesdeNode(req: IncomingMessage, senal: AbortSignal, maxCuerpo = MAX_CUERPO): Peticion {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  let leido: Promise<Uint8Array> | null = null;
  const cuerpo = () => {
    leido ??= (async () => {
      const declarado = Number(req.headers["content-length"] ?? 0);
      if (declarado > maxCuerpo) throw new ErrorHttp(413, "El envío es demasiado grande.");
      const trozos: Buffer[] = [];
      let total = 0;
      for await (const t of req) {
        total += (t as Buffer).length;
        if (total > maxCuerpo) throw new ErrorHttp(413, "El envío es demasiado grande.");
        trozos.push(t as Buffer);
      }
      return new Uint8Array(Buffer.concat(trozos));
    })();
    return leido;
  };
  return {
    metodo: (req.method === "POST" ? "POST" : "GET") as Metodo,
    ruta: url.pathname,
    params: {},
    query: url.searchParams,
    cookies: leerCookies(req.headers.cookie),
    cabeceras: req.headers,
    cuerpo,
    async formulario() { return new URLSearchParams(Buffer.from(await cuerpo()).toString("utf8")); },
    async json<T>() {
      try { return JSON.parse(Buffer.from(await cuerpo()).toString("utf8")) as T; } catch { throw new ErrorHttp(400, "El cuerpo no es JSON válido."); }
    },
    senal,
  };
}

export async function escribirRespuesta(res: ServerResponse, r: Respuesta): Promise<void> {
  res.statusCode = r.estado;
  for (const [k, v] of Object.entries(r.cabeceras)) res.setHeader(k, v);
  if (r.cuerpo === null) { res.end(); return; }
  if (typeof r.cuerpo === "string" || r.cuerpo instanceof Uint8Array) { res.end(r.cuerpo); return; }
  res.flushHeaders();
  try {
    for await (const trozo of r.cuerpo) { if (res.destroyed) break; res.write(trozo); }
  } finally {
    res.end();
  }
}
