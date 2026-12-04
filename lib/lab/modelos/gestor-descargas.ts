// GESTOR DE DESCARGA DE MODELOS del laboratorio (descargas con red, multidisco, con consentimiento explícito).
// Qué hace: recibe `PedidoDescarga` (ver ./descargas.ts), valida origen/destino/formato, evita duplicados (en curso y ya presentes en
// cualquier ubicación, también desconectada), pide el consentimiento de un administrador y descarga con progreso medido, pausa,
// reanudación por HTTP Range sobre `<archivo>.part`, cancelación con limpieza, concurrencia limitada, verificación SHA-256 en
// streaming, cuarentena si el hash no coincide y persistencia tras reinicio. Dependencias (VAE, codificador...) se encolan UNA vez
// y la principal espera a que terminen.
// Seguridad: solo administración; solo https a hosts permitidos (lista configurable; `permitirLocalPrueba` admite http://127.0.0.1
// SOLO para pruebas); cada redirección se revalida; tamaño máximo; nunca se deserializa nada (pickle .ckpt/.pt/.pth/.bin se rechaza
// por defecto); no se envían credenciales (esta versión no usa tokens: los repos con acceso condicionado no son descargables aún);
// la URL completa nunca se muestra (solo host + ruta, sin parámetros) ni se escribe en mensajes de error.
// Escritura atómica: `.part` → renombrado al terminar y verificar; un archivo final nunca queda a medias.
// Estado «sin hash conocido»: se calcula el SHA-256 y el archivo queda en «pendiente-verificar» (= «pendiente de verificar» de estado-modelo.ts).
// Sin E/S propia salvo node:fs y fetch, ambos inyectables. Integración: lib/lab/app/paginas/modelos.ts (pantalla Descargas) y el buscador
// (`gestor.solicitarDescarga`). Relación con el original: lib/models/downloader.ts (DownloadManager, catálogo cerrado, un archivo cada vez)
// NO se ha tocado; este gestor es el genérico (cualquier URL permitida) y es el candidato a absorberlo en la app única (ver relevo).
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, isAbsolute } from "node:path";
import { EXTENSIONES_PICKLE } from "./cabeceras.ts";
import { comprobarAntesDeDescargar, crearBloqueoDescargas, normalizarNombre, type BloqueoDescargas, type CodigoRechazo, type EntornoDescargas, type PedidoDescarga, type ResultadoComprobacionDescarga, type ResultadoSolicitud, type ResumenConsentimiento } from "./descargas.ts";

export type EstadoDescarga =
  | "esperando-consentimiento" | "en-cola" | "esperando-dependencias" | "descargando" | "verificando" | "pausada"
  | "completada" | "pendiente-verificar" | "fallida" | "cancelada" | "cuarentena";
export const ETIQUETA_ESTADO_DESCARGA: Readonly<Record<EstadoDescarga, string>> = {
  "esperando-consentimiento": "Esperando tu confirmación", "en-cola": "En cola", "esperando-dependencias": "Esperando sus dependencias", descargando: "Descargando",
  verificando: "Verificando", pausada: "Pausada", completada: "Completada y verificada", "pendiente-verificar": "Descargada, pendiente de verificar",
  fallida: "Fallida", cancelada: "Cancelada", cuarentena: "En cuarentena (hash distinto)",
};
const TERMINALES: readonly EstadoDescarga[] = ["completada", "pendiente-verificar", "fallida", "cancelada", "cuarentena"];
const SATISFECHAS: readonly EstadoDescarga[] = ["completada", "pendiente-verificar"];

/** Carpeta de ComfyUI por clase de modelo. */
export const CARPETA_POR_TIPO: Readonly<Record<string, string>> = {
  "modelo-base": "diffusion_models", lora: "loras", lycoris: "loras", vae: "vae", "codificador-texto": "text_encoders", "clip-vision": "clip_vision",
  controlnet: "controlnet", upscaler: "upscale_models", ipadapter: "ipadapter",
};
const EXTENSIONES_ADMITIDAS = [".safetensors", ".sft", ".gguf", ".onnx", ...EXTENSIONES_PICKLE];
const RE_SHA = /^[0-9a-f]{64}$/;
export const HOSTS_POR_DEFECTO: readonly string[] = ["huggingface.co", "*.huggingface.co", "*.hf.co"];

export type Destino = { id: string; etiqueta: string; ruta: string; conectada: boolean; soloLectura: boolean };
export type Actor = { id: string; rol: string } | null | undefined;

export type DepsGestorDescargas = {
  /** Archivo JSON de estado (persistencia tras reinicio). */
  archivoEstado: string;
  /** Ubicaciones multidisco con su estado de conexión. */
  destinos: () => Promise<Destino[]>;
  /** Registros y ubicaciones para detectar duplicados (ver comprobarAntesDeDescargar). */
  entorno: () => Promise<EntornoDescargas>;
  /** Bytes libres del volumen de esa ruta (null = no se pudo medir: no se bloquea, se avisa). */
  espacioLibre?: (ruta: string) => Promise<number | null>;
  bloqueo?: BloqueoDescargas;
  /** Resuelve una dependencia por id del catálogo. */
  catalogo?: (id: string) => PedidoDescarga | null;
  hostsPermitidos?: readonly string[];
  /** SOLO PRUEBAS: admite http://127.0.0.1 y http://localhost. Nunca activarlo en producción. */
  permitirLocalPrueba?: boolean;
  maxBytes?: number;
  maxConcurrentes?: number;
  margenEspacioBytes?: number;
  /** Cada cuántos bytes escritos se vuelve a comprobar el espacio libre. */
  chequeoEspacioBytes?: number;
  reintentos?: number;
  retardoReintentoMs?: number;
  politicaPickle?: "rechazar" | "marcar";
  fetch?: typeof fetch;
  ahora?: () => number;
  nuevoId?: () => string;
  /** Se llama al terminar un archivo bueno (completada o pendiente-verificar), p. ej. para que el escáner lo catalogue. */
  alTerminar?: (v: VistaDescarga) => void | Promise<void>;
};

type Registro = {
  id: string;
  pedido: { url: string; sha256: string | null; nombre: string; tipo: string; licencia: string | null; origen: string; tamano: number | null };
  solicitante: { id: string; rol: string };
  estado: EstadoDescarga;
  destino: { id: string; etiqueta: string; ruta: string };
  rutaFinal: string;
  bytes: number;
  total: number | null;
  etag: string | null;
  aceptaRango: boolean | null;
  dependeDe: string[];
  error: string | null;
  nota: string | null;
  sha256Calculado: string | null;
  rutaCuarentena: string | null;
  noSeCargara: boolean;
  avisos: string[];
  resumen: ResumenConsentimiento;
  consentimiento: { por: string; en: string } | null;
  creadoEn: string;
  iniciadaEn: string | null;
  terminadaEn: string | null;
  reinicios: number;
};

export type VistaDescarga = Omit<Registro, "pedido" | "solicitante" | "etag" | "rutaFinal"> & {
  nombre: string; tipo: string; origen: string; licencia: string | null; urlVisible: string;
  porcentaje: number | null; bytesPorSegundo: number | null; etaSegundos: number | null; estadoEtiqueta: string; rutaFinal: string | null; esperaA: string[];
};

export type ResultadoControl = { ok: true; descarga: VistaDescarga } | { ok: false; codigo: "no-autorizado" | "no-existe" | "estado-invalido"; mensaje: string };

class Fatal extends Error {}
/** Violación de la política de orígenes (host, protocolo, redirección). */
class Politica extends Fatal {}
class Rechazo extends Error {
  codigo: CodigoRechazo;
  extra: { comprobacion?: ResultadoComprobacionDescarga; id?: string };
  constructor(codigo: CodigoRechazo, mensaje: string, extra: { comprobacion?: ResultadoComprobacionDescarga; id?: string } = {}) { super(mensaje); this.codigo = codigo; this.extra = extra; }
}

export const formatearBytes = (n: number): string => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1).replace(".", ",")} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1).replace(".", ",")} MB` : n >= 1024 ? `${(n / 1024).toFixed(1).replace(".", ",")} KB` : `${n} B`);
const esperar = (ms: number, signal?: AbortSignal) => new Promise<void>((res, rej) => {
  if (signal?.aborted) return rej(signal.reason);
  const t = setTimeout(() => { signal?.removeEventListener("abort", ab); res(); }, ms);
  const ab = () => { clearTimeout(t); rej(signal!.reason); };
  signal?.addEventListener("abort", ab, { once: true });
});
const mensajeDe = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/g, (u) => { try { const x = new URL(u); return `${x.protocol}//${x.host}${x.pathname}`; } catch { return "[URL]"; } });

export function hostPermitido(host: string, patrones: readonly string[]): boolean {
  const h = host.toLowerCase();
  return patrones.some((p) => { const q = p.toLowerCase(); return q.startsWith("*.") ? h.endsWith(q.slice(1)) && h.length > q.length - 1 : h === q; });
}

export function crearGestorDescargas(deps: DepsGestorDescargas) {
  const ahora = deps.ahora ?? Date.now;
  const iso = () => new Date(ahora()).toISOString();
  const hosts = deps.hostsPermitidos ?? HOSTS_POR_DEFECTO;
  const maxBytes = deps.maxBytes ?? 120 * 2 ** 30;
  const maxConc = Math.max(1, deps.maxConcurrentes ?? 2);
  const margen = deps.margenEspacioBytes ?? 1 * 2 ** 30;
  const chequeoBytes = Math.max(1, deps.chequeoEspacioBytes ?? 8 * 2 ** 20);
  const reintentos = deps.reintentos ?? 2;
  const retardo = deps.retardoReintentoMs ?? 1500;
  const politica = deps.politicaPickle ?? "rechazar";
  const doFetch = deps.fetch ?? fetch;
  const bloqueo = deps.bloqueo ?? crearBloqueoDescargas();
  const nuevoId = deps.nuevoId ?? (() => `dsc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const registros = new Map<string, Registro>();
  const liberar = new Map<string, () => void>();
  const activos = new Map<string, { ctl: AbortController; intento: "pausa" | "cancelar" | null; hecho: Promise<void> }>();
  const muestras = new Map<string, { t: number; b: number }[]>();
  let cargado: Promise<void> | null = null;
  let cadena: Promise<void> = Promise.resolve();
  let ultimoGuardado = 0;

  // ---------- persistencia ----------
  function guardar(): Promise<void> {
    cadena = cadena.then(async () => {
      const lista = [...registros.values()];
      const terminales = lista.filter((r) => TERMINALES.includes(r.estado) && r.estado !== "fallida").sort((a, b) => (b.terminadaEn ?? "").localeCompare(a.terminadaEn ?? "")).slice(100);
      for (const r of terminales) registros.delete(r.id);
      await mkdir(dirname(deps.archivoEstado), { recursive: true });
      const tmp = `${deps.archivoEstado}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify({ version: 1, registros: [...registros.values()] }, null, 2), { mode: 0o600 });
      await rename(tmp, deps.archivoEstado);
    }).catch(() => {});
    return cadena;
  }
  const guardarSuave = () => { if (ahora() - ultimoGuardado > 700) { ultimoGuardado = ahora(); void guardar(); } };

  function listo(): Promise<void> {
    return (cargado ??= (async () => {
      let datos: { registros?: Registro[] } = {};
      try { datos = JSON.parse(await readFile(deps.archivoEstado, "utf8")); } catch { /* sin estado previo */ }
      for (const r of datos.registros ?? []) {
        if (!r || typeof r.id !== "string" || !r.pedido || !r.destino) continue;
        if (r.estado === "descargando" || r.estado === "verificando" || r.estado === "en-cola" || r.estado === "esperando-dependencias") {
          r.estado = "pausada";
          r.nota = "Interrumpida por un cierre o reinicio del programa; pulsa «Reanudar» para continuar donde se quedó.";
        }
        if (r.estado === "pausada" || r.estado === "fallida") r.bytes = (await stat(`${r.rutaFinal}.part`).catch(() => null))?.size ?? 0;
        registros.set(r.id, r);
        if (!TERMINALES.includes(r.estado)) tomarBloqueo(r);
      }
    })());
  }
  function tomarBloqueo(r: Registro) {
    if (liberar.has(r.id)) return;
    const b = bloqueo.adquirir({ nombre: r.pedido.nombre, tamano: r.total ?? r.pedido.tamano ?? 0, sha256: r.pedido.sha256 });
    if (b.ok) liberar.set(r.id, b.liberar);
  }
  function soltar(r: Registro) { liberar.get(r.id)?.(); liberar.delete(r.id); }

  // ---------- vistas ----------
  const urlVisible = (u: string) => { try { const x = new URL(u); return `${x.protocol}//${x.host}${x.pathname}`; } catch { return "[URL no válida]"; } };
  function velocidad(r: Registro): number | null {
    const m = muestras.get(r.id);
    if (r.estado !== "descargando" || !m || m.length < 2) return null;
    const a = m[0], b = m[m.length - 1];
    return b.t > a.t && b.b > a.b ? Math.round(((b.b - a.b) * 1000) / (b.t - a.t)) : null;
  }
  function vista(r: Registro): VistaDescarga {
    const { pedido, solicitante: _s, etag: _e, rutaFinal, ...resto } = r;
    const v = velocidad(r);
    const faltan = r.total !== null ? Math.max(0, r.total - r.bytes) : null;
    return {
      ...resto, nombre: pedido.nombre, tipo: pedido.tipo, origen: pedido.origen, licencia: pedido.licencia, urlVisible: urlVisible(pedido.url),
      porcentaje: r.total ? Math.min(100, Math.round((r.bytes / r.total) * 1000) / 10) : null,
      bytesPorSegundo: v, etaSegundos: v && faltan !== null ? Math.ceil(faltan / v) : null, // medida; si no hay velocidad medida, null (nunca inventada)
      estadoEtiqueta: ETIQUETA_ESTADO_DESCARGA[r.estado], rutaFinal: SATISFECHAS.includes(r.estado) ? rutaFinal : null,
      esperaA: r.dependeDe.filter((id) => { const d = registros.get(id); return d && !SATISFECHAS.includes(d.estado); }),
    };
  }

  // ---------- red ----------
  function urlPermitida(u: URL): string | null {
    if (u.username || u.password) return "La dirección no puede llevar usuario ni contraseña.";
    if (deps.permitirLocalPrueba && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return null;
    if (u.protocol !== "https:") return "Solo se permiten descargas por HTTPS.";
    if (!hostPermitido(u.hostname, hosts)) return `El servidor «${u.hostname}» no está en la lista de orígenes permitidos para descargar modelos.`;
    return null;
  }
  /** Petición con redirecciones manuales: cada salto se revalida contra la política. */
  async function pedir(url: string, init: { metodo?: string; cabeceras?: Record<string, string>; signal?: AbortSignal }): Promise<Response> {
    let destino = new URL(url);
    for (let salto = 0; salto <= 5; salto++) {
      const malo = urlPermitida(destino);
      if (malo) throw new Politica(salto === 0 ? malo : `Redirección rechazada: ${malo}`);
      const res = await doFetch(destino, { method: init.metodo ?? "GET", headers: { "Accept-Encoding": "identity", "User-Agent": "Nexusjutsu", ...(init.cabeceras ?? {}) }, redirect: "manual", ...(init.signal ? { signal: init.signal } : {}) });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) { await res.body?.cancel().catch(() => {}); destino = new URL(loc, destino); continue; }
      return res;
    }
    throw new Politica("La descarga se redirigió demasiadas veces.");
  }
  async function sondear(url: string): Promise<{ total: number | null; aceptaRango: boolean | null; etag: string | null }> {
    const signal = AbortSignal.timeout(15_000);
    let res = await pedir(url, { metodo: "HEAD", signal }).catch((e) => { if (e instanceof Fatal) throw e; return null; });
    if (!res || !res.ok) {
      await res?.body?.cancel().catch(() => {});
      res = await pedir(url, { cabeceras: { Range: "bytes=0-0" }, signal });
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

  // ---------- solicitud ----------
  const esAdmin = (a: Actor) => a?.rol === "admin" && typeof a.id === "string" && a.id !== "";
  const NO_AUTORIZADO = "Solo la administración puede descargar modelos.";

  function validar(p: PedidoDescarga): void {
    const inv = (m: string) => new Rechazo("invalido", m);
    if (!p || typeof p !== "object") throw inv("Pedido de descarga no válido.");
    if (typeof p.nombre !== "string" || p.nombre !== basename(p.nombre) || p.nombre.includes("\\") || !/^[\p{L}\p{N}][\p{L}\p{N} ._()+\-\[\]]{0,200}$/u.test(p.nombre) || p.nombre.includes("..")) throw inv("El nombre del archivo no es válido (sin carpetas ni caracteres especiales).");
    const ext = /\.[^.]+$/.exec(p.nombre.toLowerCase())?.[0] ?? "";
    if (!EXTENSIONES_ADMITIDAS.includes(ext)) throw inv(`Extensión «${ext || "(ninguna)"}» no admitida: se aceptan ${EXTENSIONES_ADMITIDAS.filter((e) => !EXTENSIONES_PICKLE.includes(e as never)).join(", ")}.`);
    if (!(p.tipo in CARPETA_POR_TIPO)) throw inv(`Clase de modelo «${String(p.tipo).slice(0, 40)}» no admitida.`);
    if (typeof p.origen !== "string" || !p.origen.trim()) throw inv("Falta el origen del archivo (de dónde viene).");
    if (p.sha256 != null && !RE_SHA.test(String(p.sha256).toLowerCase())) throw inv("El SHA-256 debe tener 64 caracteres hexadecimales.");
    if (p.tamano != null && (!Number.isSafeInteger(p.tamano) || p.tamano < 0)) throw inv("El tamaño anunciado no es válido.");
    let u: URL;
    try { u = new URL(p.url); } catch { throw inv("La dirección de descarga no es una URL válida."); }
    const malo = urlPermitida(u);
    if (malo) throw new Rechazo("host-no-permitido", malo);
    if (EXTENSIONES_PICKLE.includes(ext as never) && politica === "rechazar") throw new Rechazo("formato-inseguro", `«${p.nombre}» usa un formato pickle (${ext}) que puede ejecutar código al cargarse: se rechaza. Busca la versión .safetensors.`);
  }
  function elegirDestino(lista: Destino[], id: string | null | undefined): Destino {
    if (id) {
      const d = lista.find((x) => x.id === id);
      if (!d) throw new Rechazo("sin-destino", "La ubicación de destino no existe.");
      if (!d.conectada) throw new Rechazo("sin-destino", `La ubicación «${d.etiqueta}» no está conectada.`);
      if (d.soloLectura) throw new Rechazo("sin-destino", `La ubicación «${d.etiqueta}» es de solo lectura.`);
      return d;
    }
    const validas = lista.filter((d) => d.conectada && !d.soloLectura);
    const d = validas.find((x) => /descargas/i.test(x.etiqueta)) ?? validas[0];
    if (!d) throw new Rechazo("sin-destino", "No hay ninguna ubicación conectada y con permiso de escritura donde descargar.");
    return d;
  }
  const enCurso = (r: Registro) => !TERMINALES.includes(r.estado) || false;

  /** Registra una descarga (principal o dependencia). Lanza `Rechazo`. `creadas` recoge lo creado, para revertir si algo falla. */
  async function registrar(p: PedidoDescarga, creadas: Registro[], profundidad: number): Promise<{ registro: Registro; reutilizada: boolean; omitida?: string }> {
    validar(p);
    const sha = p.sha256 ? p.sha256.toLowerCase() : null;
    const destinos = await deps.destinos();
    const destino = elegirDestino(destinos, p.destino);
    const carpeta = join(destino.ruta, CARPETA_POR_TIPO[p.tipo]);
    const rutaFinal = join(carpeta, p.nombre);
    if (isAbsolute(relative(resolve(destino.ruta), resolve(rutaFinal))) || relative(resolve(destino.ruta), resolve(rutaFinal)).startsWith("..")) throw new Rechazo("invalido", "La ruta de destino sale de la ubicación elegida.");
    const clave = (x: string) => x.toLowerCase();
    // 1) Duplicado EN CURSO (misma URL, mismo hash o mismo destino): se reutiliza, nunca se duplica.
    for (const r of registros.values()) {
      if (!enCurso(r) || r.estado === "cancelada") continue;
      if (r.pedido.url === p.url || (sha && r.pedido.sha256 === sha) || clave(r.rutaFinal) === clave(rutaFinal)) {
        return { registro: r, reutilizada: true };
      }
    }
    // 2) Ya presente en alguna ubicación (también desconectada → aviso; decisión del usuario para duplicar).
    const sonda = await sondear(p.url).catch((e) => { throw e instanceof Politica ? new Rechazo("host-no-permitido", e.message) : e instanceof Fatal ? new Rechazo("error-red", e.message) : new Rechazo("error-red", `No se pudo consultar el origen: ${mensajeDe(e)}`); });
    const total = sonda.total ?? p.tamano ?? null;
    if (total !== null && total > maxBytes) throw new Rechazo("demasiado-grande", `El archivo (${formatearBytes(total)}) supera el máximo permitido (${formatearBytes(maxBytes)}).`);
    const comprobacion = comprobarAntesDeDescargar({ nombre: p.nombre, tamano: total ?? 0, sha256: sha }, await deps.entorno());
    const avisos = [...comprobacion.avisos];
    if (comprobacion.accion === "ya-existe" || comprobacion.accion === "posible-duplicado") {
      const todasFuera = comprobacion.coincidencias.length > 0 && comprobacion.coincidencias.every((c) => !c.disponible);
      const forzable = comprobacion.accion === "posible-duplicado" || todasFuera;
      if (!(p.decision === "descargar-igualmente" && forzable)) {
        const omitida = comprobacion.mensaje;
        if (profundidad > 0 && comprobacion.accion === "ya-existe" && !todasFuera) return { registro: undefined as never, reutilizada: false, omitida };
        throw new Rechazo(comprobacion.accion === "ya-existe" ? "ya-existe" : "posible-duplicado", `${comprobacion.mensaje}${forzable ? " Si quieres descargarlo igualmente, indícalo expresamente." : ""}`, { comprobacion });
      }
      avisos.push("Descarga duplicada por decisión expresa del administrador.");
    }
    if (await stat(rutaFinal).then(() => true, () => false)) throw new Rechazo("ya-existe", `Ya hay un archivo llamado «${p.nombre}» en ${carpeta}. No se sobrescribe.`);
    // 3) Espacio libre.
    const libre = await deps.espacioLibre?.(destino.ruta).catch(() => null) ?? null;
    if (libre === null && deps.espacioLibre) avisos.push("No se pudo medir el espacio libre del disco: se comprobará durante la descarga.");
    if (libre !== null && total !== null && libre < total + margen) throw new Rechazo("sin-espacio", `No hay espacio suficiente en «${destino.etiqueta}»: hacen falta ${formatearBytes(total + margen)} (${formatearBytes(total)} más ${formatearBytes(margen)} de margen) y quedan ${formatearBytes(libre)}.`);
    if (total === null) avisos.push("El servidor no indica el tamaño: no se puede calcular el tiempo restante ni comprobar el espacio de antemano.");
    if (sonda.aceptaRango === false) avisos.push("El servidor no admite reanudar: si se pausa o se corta la conexión, la descarga empezará de cero.");
    if (!sha) avisos.push("No hay SHA-256 publicado: se calculará al terminar y el archivo quedará «pendiente de verificar».");
    const noSeCargara = EXTENSIONES_PICKLE.includes((/\.[^.]+$/.exec(p.nombre.toLowerCase())?.[0] ?? "") as never);
    if (noSeCargara) avisos.push("Formato pickle: NO se cargará ni se abrirá nunca desde este programa.");
    const reserva = bloqueo.adquirir({ nombre: p.nombre, tamano: total ?? 0, sha256: sha });
    if (!reserva.ok) throw new Rechazo("duplicado-en-curso", reserva.motivo);
    const id = nuevoId();
    const resumen: ResumenConsentimiento = {
      origen: p.origen.slice(0, 200), host: new URL(p.url).host, urlVisible: urlVisible(p.url), licencia: p.licencia?.slice(0, 200) ?? null, archivo: p.nombre, tipo: p.tipo,
      tamano: total, destinoId: destino.id, destinoEtiqueta: destino.etiqueta, destinoRuta: carpeta, sha256Conocido: sha !== null, avisos,
    };
    const r: Registro = {
      id, pedido: { url: p.url, sha256: sha, nombre: p.nombre, tipo: p.tipo, licencia: p.licencia ?? null, origen: p.origen.slice(0, 200), tamano: p.tamano ?? null },
      solicitante: { id: p.solicitante.id, rol: p.solicitante.rol }, estado: "esperando-consentimiento", destino: { id: destino.id, etiqueta: destino.etiqueta, ruta: destino.ruta },
      rutaFinal, bytes: 0, total, etag: sonda.etag, aceptaRango: sonda.aceptaRango, dependeDe: [], error: null, nota: null, sha256Calculado: null, rutaCuarentena: null,
      noSeCargara, avisos, resumen, consentimiento: null, creadoEn: iso(), iniciadaEn: null, terminadaEn: null, reinicios: 0,
    };
    registros.set(id, r);
    liberar.set(id, reserva.liberar);
    creadas.push(r);
    return { registro: r, reutilizada: false };
  }

  async function solicitarDescarga(p: PedidoDescarga): Promise<ResultadoSolicitud> {
    await listo();
    if (!esAdmin(p?.solicitante)) return { ok: false, codigo: "no-autorizado", mensaje: NO_AUTORIZADO };
    const creadas: Registro[] = [];
    const revertir = () => { for (const r of creadas) { soltar(r); registros.delete(r.id); } };
    try {
      const principal = await registrar(p, creadas, 0);
      if (principal.reutilizada) return { ok: false, codigo: "duplicado-en-curso", id: principal.registro.id, mensaje: `Ya hay una descarga de «${p.nombre}» (${ETIQUETA_ESTADO_DESCARGA[principal.registro.estado].toLowerCase()}); no se duplica.` };
      const omitidas: { nombre: string; motivo: string }[] = [];
      const idsDeps: string[] = [];
      for (const d of p.dependencias ?? []) {
        const ped = typeof d === "string" ? deps.catalogo?.(d) ?? null : d;
        if (!ped) throw new Rechazo("error-dependencia", `La dependencia «${String(d).slice(0, 80)}» no está en el catálogo.`);
        const hijo: PedidoDescarga = { ...ped, solicitante: p.solicitante, ...(ped.destino ? {} : { destino: p.destino ?? null }), ...(p.decision ? { decision: p.decision } : {}) };
        let res;
        try { res = await registrar(hijo, creadas, 1); } catch (e) { throw e instanceof Rechazo ? new Rechazo("error-dependencia", `Dependencia «${hijo.nombre}»: ${e.message}`, e.extra) : e; }
        if (!res.registro) { omitidas.push({ nombre: hijo.nombre, motivo: res.omitida ?? "ya está disponible" }); continue; }
        if (res.registro.id === principal.registro.id) continue;
        if (!idsDeps.includes(res.registro.id)) idsDeps.push(res.registro.id);
      }
      principal.registro.dependeDe = idsDeps;
      await guardar();
      return { ok: true, id: principal.registro.id, estado: principal.registro.estado, resumen: principal.registro.resumen, dependencias: idsDeps, omitidas };
    } catch (e) {
      revertir();
      if (e instanceof Rechazo) return { ok: false, codigo: e.codigo, mensaje: e.message, ...(e.extra.comprobacion ? { comprobacion: e.extra.comprobacion } : {}), ...(e.extra.id ? { id: e.extra.id } : {}) };
      return { ok: false, codigo: "error-red", mensaje: `No se pudo preparar la descarga: ${mensajeDe(e)}` };
    }
  }

  // ---------- control ----------
  const noAut = (): ResultadoControl => ({ ok: false, codigo: "no-autorizado", mensaje: NO_AUTORIZADO });
  const noExiste = (): ResultadoControl => ({ ok: false, codigo: "no-existe", mensaje: "Esa descarga no existe." });
  const cierre = (r: Registro): Registro[] => { // la descarga y todas sus dependencias (sin repetir)
    const vistos = new Set<string>(); const out: Registro[] = [];
    const rec = (x: Registro) => { if (vistos.has(x.id)) return; vistos.add(x.id); out.push(x); for (const id of x.dependeDe) { const d = registros.get(id); if (d) rec(d); } };
    rec(r); return out;
  };

  /** Consentimiento explícito: la administración confirma origen, licencia, tamaño y destino. Confirma también sus dependencias. */
  async function confirmar(id: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    if (r.estado !== "esperando-consentimiento") return { ok: false, codigo: "estado-invalido", mensaje: "Esta descarga ya no espera confirmación." };
    for (const x of cierre(r)) if (x.estado === "esperando-consentimiento") { x.consentimiento = { por: actor!.id, en: iso() }; x.estado = "en-cola"; }
    await guardar(); programar();
    return { ok: true, descarga: vista(r) };
  }
  async function pausar(id: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    const a = activos.get(id);
    if (r.estado === "descargando" && a) { a.intento = "pausa"; a.ctl.abort(new Error("pausa")); await a.hecho; }
    else if (r.estado === "en-cola" || r.estado === "esperando-dependencias") { r.estado = "pausada"; await guardar(); }
    else return { ok: false, codigo: "estado-invalido", mensaje: r.estado === "verificando" ? "Se está verificando el archivo: espera unos segundos." : "Esta descarga no se puede pausar ahora." };
    return { ok: true, descarga: vista(r) };
  }
  async function reanudar(id: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    if (r.estado !== "pausada" && r.estado !== "fallida") return { ok: false, codigo: "estado-invalido", mensaje: "Solo se pueden reanudar descargas pausadas o fallidas." };
    for (const x of cierre(r)) if ((x.estado === "pausada" || x.estado === "fallida") && x.consentimiento) { x.estado = "en-cola"; x.error = null; tomarBloqueo(x); }
    await guardar(); programar();
    return { ok: true, descarga: vista(r) };
  }
  async function cancelar(id: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    const a = activos.get(id);
    if (r.estado === "descargando" && a) { a.intento = "cancelar"; a.ctl.abort(new Error("cancelar")); await a.hecho; }
    else if (r.estado === "verificando") return { ok: false, codigo: "estado-invalido", mensaje: "Se está verificando el archivo: espera unos segundos." };
    else if (!TERMINALES.includes(r.estado) || r.estado === "fallida") { await limpiarParcial(r); r.estado = "cancelada"; r.error = null; r.terminadaEn = iso(); soltar(r); await guardar(); programar(); }
    else return { ok: false, codigo: "estado-invalido", mensaje: "Esta descarga ya terminó." };
    return { ok: true, descarga: vista(r) };
  }
  /** Quita del historial una descarga terminada (no borra el archivo descargado). */
  async function olvidar(id: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    if (!TERMINALES.includes(r.estado)) return { ok: false, codigo: "estado-invalido", mensaje: "Solo se pueden quitar descargas terminadas." };
    registros.delete(id); await guardar();
    return { ok: true, descarga: vista(r) };
  }
  /** Para un archivo «pendiente de verificar»: contrasta con un SHA-256 publicado. Si no coincide, cuarentena. */
  async function verificarContra(id: string, sha: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    if (r.estado !== "pendiente-verificar" || !r.sha256Calculado) return { ok: false, codigo: "estado-invalido", mensaje: "Esta descarga no está pendiente de verificar." };
    if (!RE_SHA.test(sha.toLowerCase())) return { ok: false, codigo: "estado-invalido", mensaje: "El SHA-256 debe tener 64 caracteres hexadecimales." };
    if (sha.toLowerCase() === r.sha256Calculado) { r.estado = "completada"; r.pedido.sha256 = r.sha256Calculado; r.nota = "Verificada contra el SHA-256 indicado."; }
    else { await aCuarentena(r, rutaFinalDe(r)); r.estado = "cuarentena"; r.error = "El SHA-256 indicado no coincide con el del archivo descargado: archivo en cuarentena."; r.terminadaEn = iso(); }
    await guardar();
    return { ok: true, descarga: vista(r) };
  }
  const rutaFinalDe = (r: Registro) => r.rutaFinal;

  async function limpiarParcial(r: Registro) { await rm(`${r.rutaFinal}.part`, { force: true }).catch(() => {}); r.bytes = 0; muestras.delete(r.id); }
  async function aCuarentena(r: Registro, origen: string) {
    const dir = join(r.destino.ruta, ".cuarentena-nexusjutsu");
    await mkdir(dir, { recursive: true });
    const destino = join(dir, `${r.pedido.nombre}.${r.id}.cuarentena`);
    await rename(origen, destino);
    r.rutaCuarentena = destino;
  }

  // ---------- planificador ----------
  function programar() {
    void listo().then(() => {
      for (const r of [...registros.values()].sort((a, b) => a.creadoEn.localeCompare(b.creadoEn))) {
        if (r.estado !== "en-cola" && r.estado !== "esperando-dependencias") continue;
        const malas = r.dependeDe.map((id) => registros.get(id)).filter((d) => !d || ["fallida", "cancelada", "cuarentena"].includes(d.estado));
        if (malas.length) {
          r.estado = "fallida"; r.terminadaEn = iso(); soltar(r);
          r.error = `No se pudo descargar «${r.pedido.nombre}» porque falló o se canceló una dependencia (${malas.map((d) => d?.pedido.nombre ?? "desconocida").join(", ")}).`;
          void guardar(); continue;
        }
        if (!r.dependeDe.every((id) => SATISFECHAS.includes(registros.get(id)!.estado))) { if (r.estado !== "esperando-dependencias") { r.estado = "esperando-dependencias"; void guardar(); } continue; }
        if (activos.size >= maxConc) continue;
        void ejecutar(r);
      }
    });
  }

  async function ejecutar(r: Registro) {
    const ctl = new AbortController();
    const entrada = { ctl, intento: null as "pausa" | "cancelar" | null, hecho: Promise.resolve() };
    let fin!: () => void;
    entrada.hecho = new Promise<void>((res) => { fin = res; });
    activos.set(r.id, entrada);
    r.estado = "descargando"; r.error = null; r.iniciadaEn ??= iso(); muestras.set(r.id, []);
    await guardar();
    try {
      let fallos = 0;
      for (;;) {
        const antes = r.bytes;
        try { await transferir(r, ctl.signal); break; }
        catch (e) {
          if (ctl.signal.aborted || e instanceof Fatal) throw e;
          if (r.bytes > antes) fallos = 0;
          if (fallos >= reintentos) throw new Error(`Se cortó la conexión y no se pudo recuperar tras ${reintentos + 1} intentos (${mensajeDe(e)}). Pulsa «Reanudar» para continuar.`);
          fallos++; await esperar(retardo, ctl.signal);
        }
      }
    } catch (e) {
      if (ctl.signal.aborted && entrada.intento === "cancelar") { await limpiarParcial(r); r.estado = "cancelada"; r.error = null; r.terminadaEn = iso(); soltar(r); }
      else if (ctl.signal.aborted) { r.estado = "pausada"; r.nota = null; r.bytes = (await stat(`${r.rutaFinal}.part`).catch(() => null))?.size ?? 0; }
      else { r.estado = "fallida"; r.error = mensajeDe(e); r.terminadaEn = iso(); soltar(r); r.bytes = (await stat(`${r.rutaFinal}.part`).catch(() => null))?.size ?? r.bytes; }
    } finally {
      activos.delete(r.id); muestras.delete(r.id);
      await guardar(); fin();
      if (SATISFECHAS.includes(r.estado)) { try { await deps.alTerminar?.(vista(r)); } catch { /* el aviso no afecta al archivo */ } }
      programar();
    }
  }

  async function transferir(r: Registro, signal: AbortSignal) {
    const part = `${r.rutaFinal}.part`;
    await mkdir(dirname(r.rutaFinal), { recursive: true });
    if (await stat(r.rutaFinal).then(() => true, () => false)) throw new Fatal(`Ya existe un archivo llamado «${r.pedido.nombre}» en el destino: no se sobrescribe.`);
    let offset = (await stat(part).catch(() => null))?.size ?? 0;
    if (r.total !== null && offset > r.total) { await rm(part, { force: true }); offset = 0; }
    if (offset > 0 && r.aceptaRango === false) { await rm(part, { force: true }); offset = 0; r.nota = "El servidor no admite reanudar: la descarga se reinició desde cero."; r.reinicios++; }
    const pedirDesde = async (desde: number) => pedir(r.pedido.url, { signal, ...(desde > 0 ? { cabeceras: { Range: `bytes=${desde}-`, ...(r.etag ? { "If-Range": r.etag } : {}) } } : {}) });
    let res = await pedirDesde(offset);
    if (res.status === 416) { await res.body?.cancel().catch(() => {}); await rm(part, { force: true }); offset = 0; r.reinicios++; r.nota = "El servidor rechazó continuar donde se quedó: se reinició desde cero."; res = await pedirDesde(0); }
    if (res.status !== 200 && res.status !== 206) {
      await res.body?.cancel().catch(() => {});
      const m = `El servidor rechazó la descarga (HTTP ${res.status}).`;
      if (res.status === 408 || res.status === 429 || res.status >= 500) throw new Error(m);
      throw new Fatal(res.status === 401 || res.status === 403 ? `${m} Puede requerir iniciar sesión o aceptar una licencia, algo que este gestor aún no admite.` : m);
    }
    if (res.status === 206) {
      const ini = Number(/^bytes (\d+)-/.exec(res.headers.get("content-range") ?? "")?.[1]);
      if (ini !== offset) { await res.body?.cancel().catch(() => {}); await rm(part, { force: true }); r.bytes = 0; throw new Error("El servidor devolvió un fragmento distinto al pedido."); }
    } else if (offset > 0) { offset = 0; r.aceptaRango = false; r.reinicios++; r.nota = "El servidor no admite reanudar (respondió con el archivo entero): la descarga se reinició desde cero."; }
    const cl = res.headers.has("content-length") ? Number(res.headers.get("content-length")) : NaN;
    if (Number.isFinite(cl)) r.total = offset + cl;
    const et = res.headers.get("etag"); r.etag = et && !et.startsWith("W/") ? et : null;
    if (r.total !== null && r.total > maxBytes) { await res.body?.cancel().catch(() => {}); throw new Fatal(`El archivo (${formatearBytes(r.total)}) supera el máximo permitido (${formatearBytes(maxBytes)}).`); }
    if (deps.espacioLibre) {
      const libre = await deps.espacioLibre(r.destino.ruta).catch(() => null);
      if (libre !== null && r.total !== null && libre < r.total - offset + margen) { await res.body?.cancel().catch(() => {}); throw new Fatal(`No hay espacio suficiente en «${r.destino.etiqueta}»: hacen falta ${formatearBytes(r.total - offset + margen)} y quedan ${formatearBytes(libre)}.`); }
    }
    const hash = createHash("sha256");
    if (offset > 0) for await (const c of createReadStream(part, { start: 0, end: offset - 1, highWaterMark: 4 * 2 ** 20 })) { hash.update(c as Buffer); signal.throwIfAborted(); }
    const fh = await open(part, offset > 0 ? "r+" : "w");
    let pos = offset; let desdeChequeo = 0; let sesion = 0;
    try {
      if (!res.body) throw new Error("El servidor no envió datos.");
      const lector = res.body.getReader();
      for (;;) {
        const { done, value } = await lector.read();
        if (done) break;
        if (r.total !== null && pos + value.length > r.total) throw new Fatal("El servidor envió más datos de los anunciados: se descarta el archivo.");
        if (pos + value.length > maxBytes) throw new Fatal(`El archivo supera el máximo permitido (${formatearBytes(maxBytes)}).`);
        hash.update(value);
        await fh.write(value, 0, value.length, pos);
        pos += value.length; sesion += value.length; desdeChequeo += value.length; r.bytes = pos;
        const m = muestras.get(r.id) ?? []; const t = ahora(); m.push({ t, b: sesion }); while (m.length > 2 && t - m[0].t > 5000) m.shift(); muestras.set(r.id, m);
        guardarSuave();
        if (deps.espacioLibre && desdeChequeo >= chequeoBytes) {
          desdeChequeo = 0;
          const libre = await deps.espacioLibre(r.destino.ruta).catch(() => null);
          const faltan = r.total !== null ? r.total - pos : 0;
          if (libre !== null && libre < faltan + Math.min(margen, 64 * 2 ** 20)) { await lector.cancel().catch(() => {}); throw new Fatal(`Se agotó el espacio en «${r.destino.etiqueta}» durante la descarga (quedan ${formatearBytes(libre)}). Libera espacio y pulsa «Reanudar»: lo ya descargado se conserva.`); }
        }
      }
      if (r.total !== null && pos < r.total) throw new Error("La conexión se cortó antes de terminar el archivo.");
      await fh.sync();
    } finally { await fh.close(); }
    // Verificación (el hash ya se calculó en streaming).
    r.estado = "verificando"; r.bytes = pos; r.total = pos;
    const digest = hash.digest("hex");
    r.sha256Calculado = digest;
    if (r.pedido.sha256 && digest !== r.pedido.sha256) {
      await aCuarentena(r, part);
      r.estado = "cuarentena"; r.terminadaEn = iso(); soltar(r);
      r.error = `El SHA-256 del archivo descargado no coincide con el publicado (esperado ${r.pedido.sha256.slice(0, 12)}…, obtenido ${digest.slice(0, 12)}…). Se apartó a cuarentena: no se registra ni se usa.`;
      return;
    }
    if (await stat(r.rutaFinal).then(() => true, () => false)) throw new Fatal(`Ya existe un archivo llamado «${r.pedido.nombre}» en el destino: no se sobrescribe.`);
    await rename(part, r.rutaFinal);
    r.terminadaEn = iso(); soltar(r);
    if (r.pedido.sha256) r.estado = "completada";
    else { r.estado = "pendiente-verificar"; r.nota = `Sin SHA-256 publicado: se calculó ${digest.slice(0, 12)}… y queda pendiente de verificar contra una fuente fiable.`; }
  }

  /** Carga el estado guardado (las descargas en curso quedan «pausadas»). Idempotente. */
  const iniciar = async () => { await listo(); };
  return {
    iniciar, solicitarDescarga, confirmar, pausar, reanudar, cancelar, olvidar, verificarContra,
    async listar(): Promise<VistaDescarga[]> { await listo(); return [...registros.values()].sort((a, b) => b.creadoEn.localeCompare(a.creadoEn)).map(vista); },
    async obtener(id: string): Promise<VistaDescarga | null> { await listo(); const r = registros.get(id); return r ? vista(r) : null; },
    get activas(): number { return activos.size; },
    /** Espera a que no quede nada en marcha (para cerrar la aplicación y en pruebas). */
    async reposo(): Promise<void> { while (activos.size) await Promise.all([...activos.values()].map((a) => a.hecho)); await cadena; },
    /** Detiene sin perder nada: las descargas activas quedan pausadas y sus `.part` se conservan. */
    async detener(): Promise<void> { for (const [id, a] of activos) { a.intento = "pausa"; a.ctl.abort(new Error("cierre")); void id; } await this.reposo(); await guardar(); },
    maxConcurrentes: maxConc,
    normalizarNombre,
  };
}
export type GestorDescargas = ReturnType<typeof crearGestorDescargas>;
