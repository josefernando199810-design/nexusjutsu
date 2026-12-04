// NÚCLEO ÚNICO DE DESCARGAS de Nexusjutsu (decisión del usuario, 2026-12-04: un solo gestor de descargas para toda la aplicación).
// Qué es: el motor de transferencia de ARCHIVOS y la coordinación por proceso que comparten el administrador de modelos del catálogo
// (`lib/models/downloader.ts`, fachada `DownloadManager`) y el gestor del laboratorio (`lib/lab/modelos/gestor-descargas.ts`).
//  - UNA cola y UN límite de concurrencia (`maxConcurrentes`) para todo lo que se descarga en el proceso, venga de donde venga.
//  - UN registro de transferencias vivas con reservas por DESTINO, por URL y por SHA-256: el mismo archivo pedido por las dos vías
//    acaba en una sola transferencia (una sola petición GET, un solo `.part`, un solo archivo). Pedir el mismo destino y unirse
//    (`unirse`) comparte la transferencia; cualquier otro choque (misma URL o mismo hash hacia otro destino) se rechaza con motivo.
//  - UN almacén persistente (`seccion`): un único archivo JSON con una sección por fachada (modelos, laboratorio) y los ETag de las
//    descargas parciales; escritura atómica (tmp + rename) que fusiona solo las secciones propias (varios procesos no se pisan).
//  - UN motor de transferencia: redirecciones manuales revalidadas por salto, Range/If-Range, reanudación sobre `<archivo>.part`,
//    SHA-256 en streaming, comprobación de espacio, tamaño máximo y reintentos con reinicio de la cuenta si hubo progreso.
//  - Token de Hugging Face: se pide al proveedor y SOLO se envía a los hosts que el proveedor acepta (en cada salto; las CDN y otros
//    hosts nunca lo reciben). El token nunca se guarda en transferencias, vistas, registros ni mensajes de error (se censura).
// Garantía de conservación (decisión del usuario: conservar todos los LoRA): el núcleo NUNCA borra, mueve ni sustituye un archivo final
// existente. Si el destino ya existe, la transferencia falla con un mensaje claro; el renombrado final usa un enlace duro (falla si
// existe) y solo si el sistema de archivos no lo admite comprueba la existencia justo antes de `rename`. Solo toca `.part`, `.lock`
// y, en modo cuarentena, mueve el `.part` descargado (nunca un final) a la carpeta de cuarentena.
// Cerrojo entre procesos: `<destino>.lock` (pid + marca) creado en exclusiva; un cerrojo de un proceso muerto se recupera.
// Sin dependencias de la aplicación: solo node:fs/crypto/path y `fetch` (inyectable). Se singletoniza por proceso en ./global.ts.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { link, mkdir, open, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

export type EstadoTransferencia = "reservada" | "en-cola" | "descargando" | "verificando" | "pausada" | "completada" | "fallida" | "cancelada" | "cuarentena";
const TERMINALES: readonly EstadoTransferencia[] = ["completada", "fallida", "cancelada", "cuarentena"];
const ACTIVOS: readonly EstadoTransferencia[] = ["en-cola", "descargando", "verificando"];
export const esTerminal = (e: EstadoTransferencia) => TERMINALES.includes(e);

export type ProveedorToken = { obtener: () => Promise<string | null>; esHost: (url: URL) => boolean };
/** Devuelve el motivo del rechazo (texto para el usuario) o null si la URL es admisible. `salto` = 0 en la URL inicial. */
export type PoliticaUrl = (url: URL, salto: number) => string | null;
export type Mensajes = {
  yaExiste: (nombre: string) => string;
  rechazoHttp: (nombre: string, status: number) => string;
  /** 401/403: texto fatal para el usuario, o null para usar `rechazoHttp`. */
  autenticacion: (nombre: string, status: number, url: URL) => string | null;
  agotado: (nombre: string, intentos: number, causa: string) => string;
  masGrande: (nombre: string) => string;
  /** Hash distinto con `hashDistinto: "descartar"`. */
  danado: (nombre: string, esperado: string, obtenido: string) => string;
  /** Hash distinto con `hashDistinto: "cuarentena"`. */
  cuarentena: (nombre: string, esperado: string, obtenido: string) => string;
};
const MENSAJES: Mensajes = {
  yaExiste: (n) => `Ya existe un archivo llamado «${n}» en el destino: no se sobrescribe.`,
  rechazoHttp: (_n, s) => `El servidor rechazó la descarga (HTTP ${s}).`,
  autenticacion: () => null,
  agotado: (_n, k, causa) => `Se cortó la conexión y no se pudo recuperar tras ${k} intentos (${causa}). Pulsa «Reanudar» para continuar.`,
  masGrande: () => "El servidor envió más datos de los anunciados: se descarta el archivo.",
  danado: () => "El archivo descargado está dañado (la suma de verificación no coincide). Vuelve a intentarlo.",
  cuarentena: (_n, e, o) => `El SHA-256 del archivo descargado no coincide con el publicado (esperado ${e.slice(0, 12)}…, obtenido ${o.slice(0, 12)}…). Se apartó a cuarentena: no se registra ni se usa.`,
};

export type EspecTransferencia = {
  url: string;
  /** Ruta final ABSOLUTA del archivo. */
  destino: string;
  /** Nombre de archivo para los mensajes. */
  nombre: string;
  /** Quién la pide (informativo: "modelos", "laboratorio"...). */
  propietario: string;
  /** Tamaño esperado (null = lo anuncia el servidor). */
  tamano: number | null;
  /** true = el tamaño es autoritativo (catálogo): el servidor no lo corrige. */
  tamanoExacto?: boolean;
  sha256: string | null;
  etag?: string | null;
  aceptaRango?: boolean | null;
  politica: PoliticaUrl;
  /** Proveedor de token propio; si falta se usa el del núcleo. */
  token?: ProveedorToken | null;
  maxBytes?: number;
  /** Carpeta cuyo espacio libre se comprueba (antes y durante la descarga). Sin `espacioLibre` no se comprueba. */
  rutaEspacio?: string;
  etiquetaEspacio?: string;
  espacioLibre?: (ruta: string) => Promise<number | null>;
  margenBytes?: number;
  chequeoEspacioBytes?: number;
  /** Esperas entre reintentos automáticos (ms); su longitud es el número de reintentos. */
  retardosMs?: number[];
  /** Qué hacer si el SHA-256 no coincide: borrar el `.part` y fallar, o apartar el `.part` a cuarentena. */
  hashDistinto?: "descartar" | "cuarentena";
  dirCuarentena?: string;
  idCuarentena?: string;
  mensajes?: Partial<Mensajes>;
  /** Se llama en cada cambio de estado y en cada bloque escrito (debe ser rápido y no lanzar). */
  alCambiar?: (t: Transferencia) => void;
  /** Orden en la cola (menor primero). Por defecto, orden de llegada. */
  orden?: number;
};

export type Transferencia = {
  readonly id: string;
  readonly propietario: string;
  readonly nombre: string;
  readonly destino: string;
  readonly orden: number;
  estado: EstadoTransferencia;
  bytes: number;
  total: number | null;
  etag: string | null;
  aceptaRango: boolean | null;
  nota: string | null;
  reinicios: number;
  error: string | null;
  sha256Calculado: string | null;
  rutaCuarentena: string | null;
  /** Cuántas partes (fachadas o trabajos) esperan este archivo. */
  interesados: number;
};

class Fatal extends Error {}
class Politica extends Fatal {}

type Interno = {
  t: Transferencia; spec: EspecTransferencia; clave: string; ctl: AbortController | null; intencion: "pausa" | "cancelar" | null;
  hecho: Promise<void> | null; muestras: { t: number; b: number }[]; oyentes: Set<(t: Transferencia) => void>;
};
export type ResultadoPedir = { ok: true; t: Transferencia; nueva: boolean } | { ok: false; motivo: string; existente: Transferencia | null };
type Archivo = { version: 2; etags: Record<string, string>; secciones: Record<string, unknown> };

const esperar = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) return rej(signal.reason);
  const timer = setTimeout(() => { signal?.removeEventListener("abort", ab); res(); }, ms);
  const ab = () => { clearTimeout(timer); rej(signal!.reason); };
  signal?.addEventListener("abort", ab, { once: true });
});
const existe = (p: string) => stat(p).then(() => true, () => false);
const tamanoDe = async (p: string) => (await stat(p).catch(() => null))?.size ?? 0;
const claveDestino = (p: string) => resolve(p).toLowerCase();
export const formatearBytesNucleo = (n: number): string => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1).replace(".", ",")} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1).replace(".", ",")} MB` : n >= 1024 ? `${(n / 1024).toFixed(1).replace(".", ",")} KB` : `${n} B`);
const urlVisible = (u: string) => { try { const x = new URL(u); return `${x.protocol}//${x.host}${x.pathname}`; } catch { return "[URL no válida]"; } };
/** Quita parámetros de las URL de un texto y censura cualquier token de Hugging Face. */
export const limpiarMensaje = (texto: string, token?: string | null): string => {
  let t = texto.replace(/https?:\/\/\S+/g, (u) => { try { const x = new URL(u); return `${x.protocol}//${x.host}${x.pathname}`; } catch { return "[URL]"; } });
  if (token) t = t.split(token).join("[token]");
  return t.replace(/hf_[A-Za-z0-9]{10,}/g, "[token]");
};
/** Solo censura el token (los mensajes propios ya vienen redactados para el usuario). */
const censurar = (texto: string, token?: string | null): string => (token ? texto.split(token).join("[token]") : texto).replace(/hf_[A-Za-z0-9]{10,}/g, "[token]");
const procesoVivo = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } };

export type OpcionesNucleo = {
  maxConcurrentes?: number;
  /** Archivo JSON del almacén persistente (null/ausente = solo memoria). */
  archivoEstado?: string | null;
  fetch?: typeof fetch;
  ahora?: () => number;
  token?: ProveedorToken | null;
};

export function crearNucleo(opciones: OpcionesNucleo = {}) {
  let maxConc = Math.max(1, Math.floor(opciones.maxConcurrentes ?? 2));
  const doFetch = opciones.fetch ?? fetch;
  const ahora = opciones.ahora ?? Date.now;
  let token: ProveedorToken | null = opciones.token ?? null;
  const archivoEstado = opciones.archivoEstado ?? null;
  const vivas = new Map<string, Interno>();
  const activos = new Set<string>();
  const marca = `${process.pid}:${Math.random().toString(36).slice(2, 10)}`;
  let contador = 0;
  let ordenGlobal = 0;

  // ---------- almacén persistente ----------
  let memoria: Archivo = { version: 2, etags: {}, secciones: {} };
  const sucias = new Set<string>();
  const etagsTocados = new Set<string>();
  let cargado: Promise<void> | null = null;
  let cadena: Promise<void> = Promise.resolve();
  async function leerDisco(): Promise<Archivo> {
    try {
      const d = JSON.parse(await readFile(archivoEstado!, "utf8")) as Partial<Archivo>;
      if (d && typeof d === "object" && d.secciones && typeof d.secciones === "object") return { version: 2, etags: d.etags && typeof d.etags === "object" ? d.etags : {}, secciones: d.secciones };
    } catch { /* sin estado previo o formato antiguo (cada fachada lo migra desde su archivo heredado) */ }
    return { version: 2, etags: {}, secciones: {} };
  }
  const listo = () => (cargado ??= (async () => { if (archivoEstado) memoria = await leerDisco(); })());
  function persistir(): Promise<void> {
    cadena = cadena.then(async () => {
      if (!archivoEstado) { sucias.clear(); etagsTocados.clear(); return; }
      const disco = await leerDisco();
      for (const n of sucias) disco.secciones[n] = memoria.secciones[n];
      for (const d of etagsTocados) { if (memoria.etags[d]) disco.etags[d] = memoria.etags[d]; else delete disco.etags[d]; }
      sucias.clear(); etagsTocados.clear();
      await mkdir(dirname(archivoEstado), { recursive: true });
      const tmp = `${archivoEstado}.${process.pid}.${(++contador).toString(36)}.tmp`;
      await writeFile(tmp, JSON.stringify(disco, null, 2), { mode: 0o600 });
      await rename(tmp, archivoEstado);
    }).catch(() => {});
    return cadena;
  }
  function seccion<T>(nombre: string) {
    return {
      /** Valor guardado de la sección; si no hay, el que devuelva `legado` (migración desde el archivo antiguo de la fachada). */
      async leer(legado?: () => Promise<T | undefined>): Promise<T | undefined> {
        await listo();
        if (nombre in memoria.secciones) return memoria.secciones[nombre] as T;
        return legado ? legado() : undefined;
      },
      async guardar(valor: T): Promise<void> { await listo(); memoria.secciones[nombre] = valor; sucias.add(nombre); await persistir(); },
    };
  }
  function fijarEtag(destino: string, etag: string | null) {
    const k = claveDestino(destino);
    if (etag) memoria.etags[k] = etag; else delete memoria.etags[k];
    etagsTocados.add(k);
  }
  const etagDe = (destino: string) => memoria.etags[claveDestino(destino)] ?? null;

  // ---------- registro y reservas ----------
  const vivasLista = () => [...vivas.values()].filter((i) => !esTerminal(i.t.estado));
  function avisar(i: Interno) {
    for (const o of i.oyentes) { try { o(i.t); } catch { /* un oyente defectuoso no rompe la descarga */ } }
  }
  function cambiar(i: Interno, estado: EstadoTransferencia) {
    i.t.estado = estado;
    if (esTerminal(estado)) { vivas.delete(i.t.id); activos.delete(i.t.id); i.muestras = []; }
    avisar(i);
  }

  /**
   * Crea (o comparte) una transferencia. `inicial`: "en-cola" empieza ya; "reservada" solo la reserva (espera una confirmación);
   * "pausada" la crea parada (tras un reinicio). `unirse` permite compartir una transferencia ya EN MARCHA para el mismo destino.
   */
  function pedir(spec: EspecTransferencia, o: { inicial?: "en-cola" | "reservada" | "pausada"; unirse?: boolean } = {}): ResultadoPedir {
    const clave = claveDestino(spec.destino);
    const sha = spec.sha256 ? spec.sha256.toLowerCase() : null;
    for (const x of vivasLista()) {
      if (x.clave === clave) {
        if (o.unirse && x.t.estado !== "reservada") { x.t.interesados++; return { ok: true, t: x.t, nueva: false }; }
        return { ok: false, existente: x.t, motivo: x.t.estado === "reservada" ? `Ya hay una descarga de «${spec.nombre}» esperando confirmación en Descargas (${x.t.propietario}): confírmala o recházala allí antes de pedirla de nuevo.` : `Ya hay una descarga de «${spec.nombre}» en curso (${x.t.propietario}): no se duplica.` };
      }
      if (x.spec.url === spec.url || (sha && x.spec.sha256?.toLowerCase() === sha)) return { ok: false, existente: x.t, motivo: `Ese mismo archivo ya se está descargando como «${x.t.nombre}» (${x.t.propietario}): no se duplica.` };
    }
    const t: Transferencia = {
      id: `tr-${(++contador).toString(36)}-${Math.random().toString(36).slice(2, 7)}`, propietario: spec.propietario, nombre: spec.nombre, destino: spec.destino,
      orden: spec.orden ?? ++ordenGlobal, estado: o.inicial === "pausada" ? "pausada" : o.inicial === "reservada" ? "reservada" : "en-cola",
      bytes: 0, total: spec.tamano, etag: spec.etag ?? null, aceptaRango: spec.aceptaRango ?? null, nota: null, reinicios: 0, error: null, sha256Calculado: null, rutaCuarentena: null, interesados: 1,
    };
    const i: Interno = { t, spec: { ...spec, sha256: sha }, clave, ctl: null, intencion: null, hecho: null, muestras: [], oyentes: new Set() };
    if (spec.alCambiar) i.oyentes.add(spec.alCambiar);
    vivas.set(t.id, i);
    if (t.estado === "en-cola") programar();
    return { ok: true, t, nueva: true };
  }
  const interno = (t: Transferencia) => vivas.get(t.id) ?? null;
  /** Transferencia viva (no terminada) que choca con esa consulta (mismo destino, URL o hash), si hay. */
  function buscar(c: { destino?: string; url?: string; sha256?: string | null }): Transferencia | null {
    const clave = c.destino ? claveDestino(c.destino) : null;
    const sha = c.sha256?.toLowerCase() ?? null;
    for (const x of vivasLista()) if ((clave && x.clave === clave) || (c.url && x.spec.url === c.url) || (sha && x.spec.sha256 === sha)) return x.t;
    return null;
  }
  function observar(t: Transferencia, f: (t: Transferencia) => void): () => void {
    const i = interno(t);
    if (!i) return () => {};
    i.oyentes.add(f);
    return () => { i.oyentes.delete(f); };
  }

  // ---------- control ----------
  /** Pasa de «reservada»/«pausada» a la cola. */
  function iniciar(t: Transferencia): boolean {
    const i = interno(t);
    if (!i || (t.estado !== "reservada" && t.estado !== "pausada")) return false;
    t.error = null; cambiar(i, "en-cola"); programar();
    return true;
  }
  /**
   * Pausa. `suave`: quien la pide solo deja de esperar el archivo; si otras partes lo esperan, sigue su curso. Devuelve true si la
   * transferencia quedó pausada.
   */
  async function pausar(t: Transferencia, opts: { suave?: boolean } = {}): Promise<boolean> {
    const i = interno(t);
    if (!i) return false;
    if (opts.suave && i.t.interesados > 1) { i.t.interesados--; return false; }
    if (t.estado === "descargando" && i.ctl) { i.intencion = "pausa"; i.ctl.abort(new Error("pausa")); await i.hecho; return true; }
    if (t.estado === "en-cola" || t.estado === "reservada") { cambiar(i, "pausada"); return true; }
    return t.estado === "pausada";
  }
  /** Cancela y limpia el `.part` (nunca el archivo final). `suave` como en `pausar`. */
  async function cancelar(t: Transferencia, opts: { suave?: boolean } = {}): Promise<boolean> {
    const i = interno(t);
    if (!i) return false;
    if (opts.suave && i.t.interesados > 1) { i.t.interesados--; return false; }
    if (t.estado === "descargando" && i.ctl) { i.intencion = "cancelar"; i.ctl.abort(new Error("cancelar")); await i.hecho; return true; }
    if (t.estado === "verificando") { await i.hecho; return false; }
    await limpiarParcial(i);
    t.error = null;
    cambiar(i, "cancelada"); programar();
    return true;
  }
  /**
   * Quien la pidió deja de esperarla SIN borrar nada: si otros la esperan, sigue su curso; si era el único, lo descargado se conserva
   * (`.part`) y la reserva se libera (el destino queda libre para otra vía o para reanudar más tarde).
   */
  async function abandonar(t: Transferencia): Promise<void> {
    const i = interno(t);
    if (!i) return;
    if (i.t.interesados > 1) { i.t.interesados--; return; }
    if (t.estado === "descargando" && i.ctl) await pausar(t);
    const j = interno(t);
    if (j && !esTerminal(t.estado) && t.estado !== "verificando") { cambiar(j, "cancelada"); programar(); }
  }
  /** Suelta una reserva sin tocar ningún archivo (p. ej. una solicitud que se revierte). */
  function liberar(t: Transferencia) {
    const i = interno(t);
    if (!i || t.estado === "descargando" || t.estado === "verificando") return;
    cambiar(i, "cancelada"); programar();
  }
  async function limpiarParcial(i: Interno) {
    await rm(`${i.t.destino}.part`, { force: true }).catch(() => {});
    fijarEtag(i.t.destino, null);
    i.t.bytes = 0;
    void persistir();
  }
  /** Resuelve cuando la transferencia deja de estar activa (pausada o terminada). */
  async function esperarFin(t: Transferencia): Promise<void> {
    for (;;) {
      const i = interno(t);
      if (!i || !ACTIVOS.includes(t.estado)) return;
      if (i.hecho) await i.hecho;
      else await new Promise<void>((res) => { const off = observar(t, () => { if (!ACTIVOS.includes(t.estado)) { off(); res(); } }); });
    }
  }
  function velocidad(t: Transferencia): number | null {
    const i = interno(t);
    const m = i?.muestras;
    if (!i || t.estado !== "descargando" || !m || m.length < 2) return null;
    const a = m[0], b = m[m.length - 1];
    return b.t > a.t && b.b > a.b ? Math.round(((b.b - a.b) * 1000) / (b.t - a.t)) : null;
  }

  // ---------- planificador (UNA cola, UN límite) ----------
  function programar() {
    const cola = [...vivas.values()].filter((i) => i.t.estado === "en-cola").sort((a, b) => a.t.orden - b.t.orden);
    for (const i of cola) {
      if (activos.size >= maxConc) break;
      activos.add(i.t.id);
      i.t.estado = "descargando"; i.t.error = null; i.intencion = null; i.ctl = new AbortController(); i.muestras = [];
      i.hecho = ejecutar(i);
      avisar(i);
    }
  }

  // ---------- red ----------
  async function pedirHttp(i: Interno, url: string, init: { metodo?: string; cabeceras?: Record<string, string>; signal?: AbortSignal }, tok: string | null): Promise<Response> {
    const prov = i.spec.token ?? token;
    let destino = new URL(url);
    for (let salto = 0; salto <= 5; salto++) {
      const malo = i.spec.politica(destino, salto);
      if (malo) throw new Politica(malo);
      const cab: Record<string, string> = { "Accept-Encoding": "identity", "User-Agent": "Nexusjutsu", ...(init.cabeceras ?? {}) };
      if (tok && prov?.esHost(destino)) cab.Authorization = `Bearer ${tok}`; // el host se comprueba en CADA salto
      const res = await doFetch(destino, { method: init.metodo ?? "GET", headers: cab, redirect: "manual", ...(init.signal ? { signal: init.signal } : {}) });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) { await res.body?.cancel().catch(() => {}); destino = new URL(loc, destino); continue; }
      return res;
    }
    throw new Politica("La descarga se redirigió demasiadas veces.");
  }
  /** Consulta previa (HEAD, y Range 0-0 si HEAD no sirve): tamaño, soporte de Range y ETag. Sin token (solo metadatos públicos). */
  async function sondear(spec: Pick<EspecTransferencia, "url" | "politica" | "token">): Promise<{ total: number | null; aceptaRango: boolean | null; etag: string | null }> {
    const falso = { t: { id: "sonda" }, spec: { ...spec, sha256: null } } as unknown as Interno;
    const signal = AbortSignal.timeout(15_000);
    let res = await pedirHttp(falso, spec.url, { metodo: "HEAD", signal }, null).catch((e) => { if (e instanceof Fatal) throw e; return null; });
    if (!res || !res.ok) {
      await res?.body?.cancel().catch(() => {});
      res = await pedirHttp(falso, spec.url, { cabeceras: { Range: "bytes=0-0" }, signal }, null);
    }
    try {
      if (res.status !== 200 && res.status !== 206) throw new Fatal(`El servidor respondió HTTP ${res.status} al consultar el archivo.`);
      const cr = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
      const cl = Number(res.headers.get("content-length"));
      const total = res.status === 206 && cr ? Number(cr[1]) : Number.isFinite(cl) && res.headers.has("content-length") && res.status === 200 ? cl : null;
      const etag = res.headers.get("etag");
      return { total, aceptaRango: res.status === 206 || /bytes/i.test(res.headers.get("accept-ranges") ?? "") ? true : /none/i.test(res.headers.get("accept-ranges") ?? "") ? false : null, etag: etag && !etag.startsWith("W/") ? etag : null };
    } finally { await res.body?.cancel().catch(() => {}); }
  }

  // ---------- ejecución ----------
  async function tomarCerrojo(destino: string): Promise<() => Promise<void>> {
    const f = `${destino}.lock`;
    for (let intento = 0; intento < 2; intento++) {
      try {
        const fh = await open(f, "wx");
        await fh.writeFile(marca); await fh.close();
        return async () => { await rm(f, { force: true }).catch(() => {}); };
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        const dueno = (await readFile(f, "utf8").catch(() => "")).trim();
        const pid = Number(dueno.split(":")[0]);
        const ajeno = dueno !== marca && Number.isInteger(pid) && pid > 0 && (pid !== process.pid ? procesoVivo(pid) : true);
        if (ajeno) throw new Fatal("Otra copia de la aplicación está descargando ese mismo archivo: espera a que termine.");
        await rm(f, { force: true }).catch(() => {}); // cerrojo de un proceso que ya no existe
      }
    }
    throw new Fatal("No se pudo reservar el archivo de destino (otro proceso lo está usando).");
  }

  async function ejecutar(i: Interno): Promise<void> {
    const { t, spec } = i;
    const ctl = i.ctl!;
    const m: Mensajes = { ...MENSAJES, ...(spec.mensajes ?? {}) };
    const retardos = spec.retardosMs ?? [1500, 1500];
    let liberarCerrojo: (() => Promise<void>) | null = null;
    let tok: string | null = null;
    try {
      await listo();
      if (!t.etag) t.etag = etagDe(t.destino);
      await mkdir(dirname(t.destino), { recursive: true });
      liberarCerrojo = await tomarCerrojo(t.destino);
      for (let fallos = 0; ;) {
        const antes = t.bytes;
        try { tok = await (spec.token ?? token)?.obtener().catch(() => null) ?? null; await intento(i, ctl.signal, m, tok); break; }
        catch (e) {
          if (ctl.signal.aborted || e instanceof Fatal) throw e;
          if (t.bytes > antes) fallos = 0;
          if (fallos >= retardos.length) throw new Fatal(m.agotado(t.nombre, retardos.length + 1, limpiarMensaje(e instanceof Error ? e.message : String(e), tok)));
          await esperar(retardos[fallos++]!, ctl.signal);
        }
      }
    } catch (e) {
      const texto = e instanceof Error ? e.message : String(e);
      if (ctl.signal.aborted && i.intencion === "cancelar") { await limpiarParcial(i); t.error = null; t.estado = "cancelada"; }
      else if (ctl.signal.aborted) { t.bytes = await tamanoDe(`${t.destino}.part`); t.estado = "pausada"; }
      else { t.error = e instanceof Fatal ? censurar(texto, tok) : limpiarMensaje(texto, tok); t.bytes = await tamanoDe(`${t.destino}.part`) || t.bytes; t.estado = "fallida"; }
    } finally {
      await liberarCerrojo?.();
      i.ctl = null; i.intencion = null; activos.delete(t.id);
      if (esTerminal(t.estado)) vivas.delete(t.id);
      await persistir();
      i.hecho = null;
      avisar(i);
      programar();
    }
  }

  async function rehash(part: string, bytes: number, signal: AbortSignal, h: ReturnType<typeof createHash>) {
    for await (const c of createReadStream(part, { start: 0, end: bytes - 1, highWaterMark: 4 * 2 ** 20 })) { h.update(c as Buffer); signal.throwIfAborted(); }
  }

  async function intento(i: Interno, signal: AbortSignal, m: Mensajes, tok: string | null): Promise<void> {
    const { t, spec } = i;
    const part = `${t.destino}.part`;
    const maxBytes = spec.maxBytes ?? Number.POSITIVE_INFINITY;
    if (await existe(t.destino)) throw new Fatal(m.yaExiste(t.nombre));
    let offset = await tamanoDe(part);
    if (t.total !== null && offset > t.total) { await rm(part, { force: true }); offset = 0; }
    if (offset > 0 && t.aceptaRango === false) { await rm(part, { force: true }); offset = 0; t.nota = "El servidor no admite reanudar: la descarga se reinició desde cero."; t.reinicios++; }
    if (offset > 0 && t.total !== null && offset === t.total) { // el `.part` ya está completo: solo falta verificarlo
      const h = createHash("sha256");
      await rehash(part, offset, signal, h);
      t.bytes = offset;
      return finalizar(i, part, h.digest("hex"), m);
    }
    const desde = async (d: number) => pedirHttp(i, spec.url, { signal, ...(d > 0 ? { cabeceras: { Range: `bytes=${d}-`, ...(t.etag ? { "If-Range": t.etag } : {}) } } : {}) }, tok);
    let res = await desde(offset);
    if (res.status === 416) {
      await res.body?.cancel().catch(() => {});
      await rm(part, { force: true }); offset = 0; t.reinicios++; t.nota = "El servidor rechazó continuar donde se quedó: se reinició desde cero.";
      res = await desde(0);
    }
    if (res.status !== 200 && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      const base = m.rechazoHttp(t.nombre, res.status);
      if (res.status === 408 || res.status === 429 || res.status >= 500) throw new Error(base);
      throw new Fatal((res.status === 401 || res.status === 403 ? m.autenticacion(t.nombre, res.status, new URL(spec.url)) : null) ?? base);
    }
    if (res.status === 206) {
      const ini = Number(/^bytes (\d+)-/.exec(res.headers.get("content-range") ?? "")?.[1]);
      if (ini !== offset) { await res.body?.cancel().catch(() => {}); await rm(part, { force: true }); t.bytes = 0; throw new Error("El servidor devolvió un fragmento distinto al pedido."); }
    } else if (offset > 0) { offset = 0; t.aceptaRango = false; t.reinicios++; t.nota = "El servidor no admite reanudar (respondió con el archivo entero): la descarga se reinició desde cero."; }
    const cl = res.headers.has("content-length") ? Number(res.headers.get("content-length")) : NaN;
    if (!spec.tamanoExacto && Number.isFinite(cl)) t.total = offset + cl;
    const et = res.headers.get("etag");
    t.etag = et && !et.startsWith("W/") ? et : null;
    fijarEtag(t.destino, t.etag);
    if (t.total !== null && t.total > maxBytes) { await res.body?.cancel().catch(() => {}); throw new Fatal(`El archivo (${formatearBytesNucleo(t.total)}) supera el máximo permitido (${formatearBytesNucleo(maxBytes)}).`); }
    const margen = spec.margenBytes ?? 0;
    const etiqueta = spec.etiquetaEspacio ?? spec.rutaEspacio ?? "el destino";
    if (spec.espacioLibre && spec.rutaEspacio) {
      const libre = await spec.espacioLibre(spec.rutaEspacio).catch(() => null);
      if (libre !== null && t.total !== null && libre < t.total - offset + margen) { await res.body?.cancel().catch(() => {}); throw new Fatal(`No hay espacio suficiente en «${etiqueta}»: hacen falta ${formatearBytesNucleo(t.total - offset + margen)} y quedan ${formatearBytesNucleo(libre)}.`); }
    }
    const hash = createHash("sha256");
    if (offset > 0) await rehash(part, offset, signal, hash);
    const fh = await open(part, offset > 0 ? "r+" : "w");
    let pos = offset, desdeChequeo = 0, sesion = 0, demasiado = false;
    const cadaChequeo = Math.max(1, spec.chequeoEspacioBytes ?? 8 * 2 ** 20);
    try {
      if (!res.body) throw new Error("El servidor no envió datos.");
      const lector = res.body.getReader();
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        if (t.total !== null && pos + value.length > t.total) { demasiado = true; await lector.cancel().catch(() => {}); break; }
        if (pos + value.length > maxBytes) throw new Fatal(`El archivo supera el máximo permitido (${formatearBytesNucleo(maxBytes)}).`);
        hash.update(value);
        await fh.write(value, 0, value.length, pos);
        pos += value.length; sesion += value.length; desdeChequeo += value.length; t.bytes = pos;
        const ts = ahora(); i.muestras.push({ t: ts, b: sesion }); while (i.muestras.length > 2 && ts - i.muestras[0]!.t > 5000) i.muestras.shift();
        avisar(i);
        if (spec.espacioLibre && spec.rutaEspacio && desdeChequeo >= cadaChequeo) {
          desdeChequeo = 0;
          const libre = await spec.espacioLibre(spec.rutaEspacio).catch(() => null);
          const faltan = t.total !== null ? t.total - pos : 0;
          if (libre !== null && libre < faltan + Math.min(margen, 64 * 2 ** 20)) { await lector.cancel().catch(() => {}); throw new Fatal(`Se agotó el espacio en «${etiqueta}» durante la descarga (quedan ${formatearBytesNucleo(libre)}). Libera espacio y pulsa «Reanudar»: lo ya descargado se conserva.`); }
        }
      }
      if (!demasiado && t.total !== null && pos < t.total) throw new Error("La conexión se cortó antes de terminar el archivo.");
      await fh.sync();
    } finally { await fh.close(); }
    if (demasiado) { await rm(part, { force: true }); fijarEtag(t.destino, null); throw new Fatal(m.masGrande(t.nombre)); }
    return finalizar(i, part, hash.digest("hex"), m);
  }

  /** Verifica el hash y mueve el `.part` al destino SIN sustituir nada. */
  async function finalizar(i: Interno, part: string, digest: string, m: Mensajes) {
    const { t, spec } = i;
    const tam = (await stat(part)).size;
    cambiar(i, "verificando");
    t.bytes = tam; t.total = tam; t.sha256Calculado = digest;
    if (spec.sha256 && digest !== spec.sha256) {
      fijarEtag(t.destino, null);
      if (spec.hashDistinto === "cuarentena" && spec.dirCuarentena) {
        await mkdir(spec.dirCuarentena, { recursive: true });
        const apartado = join(spec.dirCuarentena, `${t.nombre}.${spec.idCuarentena ?? t.id}.cuarentena`);
        await rename(part, apartado);
        t.rutaCuarentena = apartado; t.error = m.cuarentena(t.nombre, spec.sha256, digest);
        t.estado = "cuarentena";
        return;
      }
      await rm(part, { force: true });
      throw new Fatal(m.danado(t.nombre, spec.sha256, digest));
    }
    if (await existe(t.destino)) throw new Fatal(m.yaExiste(t.nombre));
    await moverSinSobrescribir(part, t.destino, () => new Fatal(m.yaExiste(t.nombre)));
    fijarEtag(t.destino, null);
    t.estado = "completada";
  }

  return {
    pedir, buscar, observar, iniciar, pausar, cancelar, abandonar, liberar, esperar: esperarFin, velocidad, sondear, seccion, fijarEtag,
    /** Orden para quien necesita agrupar varias transferencias (un trabajo de modelo) en la misma posición de la cola. */
    siguienteOrden: () => ++ordenGlobal,
    configurarToken(p: ProveedorToken | null) { token = p; },
    get maxConcurrentes() { return maxConc; },
    set maxConcurrentes(n: number) { maxConc = Math.max(1, Math.floor(n)); programar(); },
    get activas() { return activos.size; },
    listar: (): Transferencia[] => vivasLista().map((x) => x.t),
    urlVisible,
    /** Espera a que no quede nada activo y se haya escrito el estado. */
    async reposo(): Promise<void> { for (;;) { const hs = [...vivas.values()].map((x) => x.hecho).filter((h): h is Promise<void> => !!h); if (!hs.length) break; await Promise.all(hs); } await cadena; },
    /** Detiene sin perder nada: lo activo queda pausado y sus `.part` se conservan. */
    async detener(): Promise<void> { for (const i of [...vivas.values()]) await pausar(i.t); await this.reposo(); },
  };
}
export type Nucleo = ReturnType<typeof crearNucleo>;
/** Errores de la política de orígenes y errores no reintentables, para que las fachadas los distingan. */
export { Fatal as ErrorFatal, Politica as ErrorPolitica };

/** Renombrado que falla (`crear()`) si el destino existe: enlace duro + borrado del `.part`; si el sistema no admite enlaces, comprobación + `rename`. */
async function moverSinSobrescribir(origen: string, destino: string, crear: () => Error): Promise<void> {
  try {
    await link(origen, destino);
    await unlink(origen).catch(() => {});
    return;
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? "";
    if (code === "EEXIST") throw crear();
    if (!["EPERM", "ENOSYS", "EXDEV", "ENOTSUP", "EOPNOTSUPP", "EINVAL", "EACCES"].includes(code)) throw e;
  }
  if (await existe(destino)) throw crear();
  await rename(origen, destino);
}
