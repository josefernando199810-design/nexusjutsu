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
// UNIFICACIÓN (2026-12-04): este gestor es la FACHADA de laboratorio sobre el núcleo único de descargas (lib/descargas/nucleo.ts), que
// aporta la transferencia (Range/If-Range, hash, espacio, token de Hugging Face solo a sus hosts), UNA cola con UN límite de
// concurrencia y reservas por destino/URL/hash compartidas con el administrador de modelos (lib/models/downloader.ts): el mismo archivo
// pedido por las dos vías es una sola descarga. Aquí quedan lo propio del laboratorio: consentimiento de administración, destinos
// multidisco, dependencias, avisos de duplicados, cuarentena y el registro `VistaDescarga`. Su estado vive en la sección «laboratorio»
// del almacén del núcleo (se migra el archivo `archivoEstado` antiguo). Ninguna operación borra, mueve ni sustituye un archivo final
// existente: los LoRA se conservan siempre (un LoRA con hash distinto no se aparta a cuarentena: se marca y se deja donde está).
// Estado «sin hash conocido»: se calcula el SHA-256 y el archivo queda en «pendiente-verificar» (= «pendiente de verificar» de estado-modelo.ts).
// Sin E/S de red propia (la hace el núcleo; `fetch` inyectable). Integración: lib/lab/app/paginas/modelos.ts (pantalla Descargas) y el
// buscador (`gestor.solicitarDescarga`). Relación con el original: lib/models/downloader.ts (DownloadManager, catálogo cerrado) es la
// otra fachada del mismo núcleo.
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import { basename, join, relative, resolve, isAbsolute } from "node:path";
import { crearNucleo, ErrorFatal as Fatal, ErrorPolitica as Politica, esTerminal, type Nucleo, type ProveedorToken, type Transferencia } from "../../descargas/nucleo.ts";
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
  /** Núcleo de descargas compartido del proceso (producción). Sin él se crea uno propio (pruebas): `maxConcurrentes`, `fetch` y `archivoEstado` solo cuentan entonces. */
  nucleo?: Nucleo;
  /** Token propio para esta fachada; por defecto se usa el del núcleo (solo hosts de Hugging Face). */
  token?: ProveedorToken | null;
  /** Nombre de la sección del almacén del núcleo (varios gestores sobre un mismo núcleo no deben compartirla). */
  seccion?: string;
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

class Rechazo extends Error {
  codigo: CodigoRechazo;
  extra: { comprobacion?: ResultadoComprobacionDescarga; id?: string };
  constructor(codigo: CodigoRechazo, mensaje: string, extra: { comprobacion?: ResultadoComprobacionDescarga; id?: string } = {}) { super(mensaje); this.codigo = codigo; this.extra = extra; }
}

export const formatearBytes = (n: number): string => (n >= 2 ** 30 ? `${(n / 2 ** 30).toFixed(1).replace(".", ",")} GB` : n >= 2 ** 20 ? `${(n / 2 ** 20).toFixed(1).replace(".", ",")} MB` : n >= 1024 ? `${(n / 1024).toFixed(1).replace(".", ",")} KB` : `${n} B`);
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
  const nucleo = deps.nucleo ?? crearNucleo({ maxConcurrentes: maxConc, archivoEstado: deps.archivoEstado, ...(deps.fetch ? { fetch: deps.fetch } : {}), ahora });
  const bloqueo = deps.bloqueo ?? crearBloqueoDescargas();
  const nuevoId = deps.nuevoId ?? (() => `dsc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
  const registros = new Map<string, Registro>();
  const liberar = new Map<string, () => void>();
  const transf = new Map<string, Transferencia>(); // registro → su transferencia en el núcleo
  const siguiendo = new Map<string, Promise<void>>(); // registro → seguimiento hasta que su transferencia deja de estar activa
  const almacen = nucleo.seccion<{ version: number; registros: Registro[] }>(deps.seccion ?? "laboratorio");
  let cargado: Promise<void> | null = null;
  let ultimoGuardado = 0;

  // ---------- persistencia (sección «laboratorio» del almacén único del núcleo) ----------
  function guardar(): Promise<void> {
    const lista = [...registros.values()];
    const terminales = lista.filter((r) => TERMINALES.includes(r.estado) && r.estado !== "fallida").sort((a, b) => (b.terminadaEn ?? "").localeCompare(a.terminadaEn ?? "")).slice(100);
    for (const r of terminales) registros.delete(r.id);
    return almacen.guardar({ version: 1, registros: [...registros.values()] }).catch(() => {});
  }
  const guardarSuave = () => { if (ahora() - ultimoGuardado > 700) { ultimoGuardado = ahora(); void guardar(); } };
  /** Estado de versiones anteriores (archivo propio del gestor, formato v1). */
  async function legado(): Promise<{ version: number; registros: Registro[] } | undefined> {
    try { const d = JSON.parse(await readFile(deps.archivoEstado, "utf8")) as { registros?: Registro[]; secciones?: unknown }; return d.registros && !d.secciones ? { version: 1, registros: d.registros } : undefined; } catch { return undefined; }
  }

  function listo(): Promise<void> {
    return (cargado ??= (async () => {
      const datos = (await almacen.leer(legado)) ?? { version: 1, registros: [] };
      for (const r of datos.registros ?? []) {
        if (!r || typeof r.id !== "string" || !r.pedido || !r.destino) continue;
        if (r.estado === "descargando" || r.estado === "verificando" || r.estado === "en-cola" || r.estado === "esperando-dependencias") {
          r.estado = "pausada";
          r.nota = "Interrumpida por un cierre o reinicio del programa; pulsa «Reanudar» para continuar donde se quedó.";
        }
        if (r.estado === "pausada" || r.estado === "fallida") r.bytes = (await stat(`${r.rutaFinal}.part`).catch(() => null))?.size ?? 0;
        registros.set(r.id, r);
        if (!TERMINALES.includes(r.estado)) { tomarBloqueo(r); asegurar(r, r.estado === "esperando-consentimiento" ? "reservada" : "pausada"); }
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
    const t = transf.get(r.id);
    return t && r.estado === "descargando" ? nucleo.velocidad(t) : null;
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

  // ---------- red (la transferencia la hace el núcleo; aquí solo la política de orígenes de esta fachada) ----------
  function urlPermitida(u: URL): string | null {
    if (u.username || u.password) return "La dirección no puede llevar usuario ni contraseña.";
    if (deps.permitirLocalPrueba && u.protocol === "http:" && (u.hostname === "127.0.0.1" || u.hostname === "localhost")) return null;
    if (u.protocol !== "https:") return "Solo se permiten descargas por HTTPS.";
    if (!hostPermitido(u.hostname, hosts)) return `El servidor «${u.hostname}» no está en la lista de orígenes permitidos para descargar modelos.`;
    return null;
  }
  const politicaUrl = (u: URL, salto: number) => { const malo = urlPermitida(u); return malo ? (salto === 0 ? malo : `Redirección rechazada: ${malo}`) : null; };
  const sondear = (url: string) => nucleo.sondear({ url, politica: politicaUrl, ...(deps.token !== undefined ? { token: deps.token } : {}) });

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

  // ---------- puente con el núcleo ----------
  const esLora = (r: Registro) => r.pedido.tipo === "lora" || r.pedido.tipo === "lycoris";
  function especDe(r: Registro) {
    return {
      url: r.pedido.url, destino: r.rutaFinal, nombre: r.pedido.nombre, propietario: "laboratorio", tamano: r.total, sha256: r.pedido.sha256, etag: r.etag, aceptaRango: r.aceptaRango,
      politica: politicaUrl, ...(deps.token !== undefined ? { token: deps.token } : {}), maxBytes,
      rutaEspacio: r.destino.ruta, etiquetaEspacio: r.destino.etiqueta, ...(deps.espacioLibre ? { espacioLibre: deps.espacioLibre } : {}), margenBytes: margen, chequeoEspacioBytes: chequeoBytes,
      retardosMs: Array.from({ length: reintentos }, () => retardo), hashDistinto: "cuarentena" as const, dirCuarentena: join(r.destino.ruta, ".cuarentena-nexusjutsu"), idCuarentena: r.id,
      mensajes: { autenticacion: (_n: string, s: number) => `El servidor rechazó la descarga (HTTP ${s}). Puede requerir aceptar una licencia o un token de acceso: si es de Hugging Face, acepta las condiciones del modelo en su página y guarda tu token en Configuración.` },
      alCambiar: (t: Transferencia) => sincronizar(r, t),
    };
  }
  /** Garantiza la transferencia del registro en el núcleo (reservada, pausada o ya en marcha). Devuelve null si choca con otra descarga. */
  function asegurar(r: Registro, inicial: "reservada" | "pausada"): Transferencia | null {
    const previa = transf.get(r.id);
    if (previa && !esTerminal(previa.estado)) return previa;
    const res = nucleo.pedir(especDe(r), { inicial });
    if (!res.ok) { transf.delete(r.id); return null; }
    transf.set(r.id, res.t);
    return res.t;
  }
  /** Copia el progreso de la transferencia al registro (solo mientras el registro está en marcha). */
  function sincronizar(r: Registro, t: Transferencia) {
    if (r.estado !== "en-cola" && r.estado !== "descargando" && r.estado !== "verificando") return;
    r.bytes = t.bytes; r.total = t.total; r.etag = t.etag; r.aceptaRango = t.aceptaRango; r.reinicios = Math.max(r.reinicios, t.reinicios);
    if (t.nota) r.nota = t.nota;
    if (t.sha256Calculado) r.sha256Calculado = t.sha256Calculado;
    if (t.estado === "descargando") { if (r.estado === "en-cola") { r.estado = "descargando"; r.error = null; r.iniciadaEn ??= iso(); } guardarSuave(); }
    else if (t.estado === "verificando") r.estado = "verificando";
  }
  /** Traduce el estado final (o la pausa) de la transferencia al registro. */
  async function aplicarFinal(r: Registro, t: Transferencia) {
    r.bytes = t.bytes; r.total = t.total; r.etag = t.etag; r.aceptaRango = t.aceptaRango; r.reinicios = Math.max(r.reinicios, t.reinicios);
    if (t.nota) r.nota = t.nota;
    if (t.sha256Calculado) r.sha256Calculado = t.sha256Calculado;
    if (t.estado === "completada") {
      r.terminadaEn = iso(); soltar(r);
      if (r.pedido.sha256) r.estado = "completada";
      else { r.estado = "pendiente-verificar"; r.nota = `Sin SHA-256 publicado: se calculó ${(t.sha256Calculado ?? "").slice(0, 12)}… y queda pendiente de verificar contra una fuente fiable.`; }
    } else if (t.estado === "cuarentena") {
      r.estado = "cuarentena"; r.terminadaEn = iso(); soltar(r); r.error = t.error; r.rutaCuarentena = t.rutaCuarentena;
    } else if (t.estado === "cancelada") {
      r.estado = "cancelada"; r.error = null; r.terminadaEn = iso(); soltar(r); r.bytes = 0;
    } else if (t.estado === "fallida") {
      r.estado = "fallida"; r.error = t.error; r.terminadaEn = iso(); soltar(r);
    } else if (t.estado === "pausada") {
      r.estado = "pausada"; r.nota = null; r.bytes = (await stat(`${r.rutaFinal}.part`).catch(() => null))?.size ?? 0;
    }
  }
  /** Sigue una transferencia en marcha hasta que se pausa o termina; entonces actualiza el registro, guarda y avisa. */
  function seguir(r: Registro, t: Transferencia) {
    if (siguiendo.has(r.id)) return;
    const p = (async () => {
      try {
        await nucleo.esperar(t);
        await aplicarFinal(r, t);
        await guardar();
        if (SATISFECHAS.includes(r.estado)) { try { await deps.alTerminar?.(vista(r)); } catch { /* el aviso no afecta al archivo */ } }
      } finally { siguiendo.delete(r.id); programar(); }
    })();
    siguiendo.set(r.id, p);
  }
  async function esperarSeguimiento(id: string) { await siguiendo.get(id); }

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
    // 1b) Duplicado EN CURSO por la otra vía (administrador de modelos del catálogo): una sola descarga, sin consultar siquiera al servidor.
    const externa = nucleo.buscar({ destino: rutaFinal, url: p.url, sha256: sha });
    if (externa) throw new Rechazo("duplicado-en-curso", `Ya hay una descarga de «${p.nombre}» en curso desde ${externa.propietario === "modelos" ? "el catálogo de modelos" : externa.propietario}; no se duplica.`);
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
    // Reserva en el núcleo (destino/URL/hash): el catálogo de modelos tampoco podrá duplicarla mientras espera tu confirmación.
    const res = nucleo.pedir(especDe(r), { inicial: "reservada" });
    if (!res.ok) { reserva.liberar(); throw new Rechazo("duplicado-en-curso", res.motivo); }
    transf.set(id, res.t);
    registros.set(id, r);
    liberar.set(id, reserva.liberar);
    creadas.push(r);
    return { registro: r, reutilizada: false };
  }

  async function solicitarDescarga(p: PedidoDescarga): Promise<ResultadoSolicitud> {
    await listo();
    if (!esAdmin(p?.solicitante)) return { ok: false, codigo: "no-autorizado", mensaje: NO_AUTORIZADO };
    const creadas: Registro[] = [];
    const revertir = () => { for (const r of creadas) { soltar(r); registros.delete(r.id); const t = transf.get(r.id); if (t) nucleo.liberar(t); transf.delete(r.id); } };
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
    const t = transf.get(id);
    if (r.estado === "descargando" && t) { await nucleo.pausar(t); await esperarSeguimiento(id); }
    else if (r.estado === "en-cola" || r.estado === "esperando-dependencias") { r.estado = "pausada"; if (t) await nucleo.pausar(t); await esperarSeguimiento(id); r.estado = "pausada"; await guardar(); }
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
    const t = transf.get(id);
    if (r.estado === "descargando" && t) { await nucleo.cancelar(t); await esperarSeguimiento(id); }
    else if (r.estado === "verificando") return { ok: false, codigo: "estado-invalido", mensaje: "Se está verificando el archivo: espera unos segundos." };
    else if (!TERMINALES.includes(r.estado) || r.estado === "fallida") {
      if (t) await nucleo.cancelar(t);
      await esperarSeguimiento(id);
      await limpiarParcial(r); r.estado = "cancelada"; r.error = null; r.terminadaEn = iso(); soltar(r); transf.delete(id); await guardar(); programar();
    }
    else return { ok: false, codigo: "estado-invalido", mensaje: "Esta descarga ya terminó." };
    return { ok: true, descarga: vista(r) };
  }
  /** Quita del historial una descarga terminada (no borra el archivo descargado). */
  async function olvidar(id: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    if (!TERMINALES.includes(r.estado)) return { ok: false, codigo: "estado-invalido", mensaje: "Solo se pueden quitar descargas terminadas." };
    registros.delete(id); transf.delete(id); await guardar();
    return { ok: true, descarga: vista(r) };
  }
  /** Para un archivo «pendiente de verificar»: contrasta con un SHA-256 publicado. Si no coincide, cuarentena (salvo LoRA, que se conservan en su sitio). */
  async function verificarContra(id: string, sha: string, actor: Actor): Promise<ResultadoControl> {
    await listo();
    if (!esAdmin(actor)) return noAut();
    const r = registros.get(id); if (!r) return noExiste();
    if (r.estado !== "pendiente-verificar" || !r.sha256Calculado) return { ok: false, codigo: "estado-invalido", mensaje: "Esta descarga no está pendiente de verificar." };
    if (!RE_SHA.test(sha.toLowerCase())) return { ok: false, codigo: "estado-invalido", mensaje: "El SHA-256 debe tener 64 caracteres hexadecimales." };
    if (sha.toLowerCase() === r.sha256Calculado) { r.estado = "completada"; r.pedido.sha256 = r.sha256Calculado; r.nota = "Verificada contra el SHA-256 indicado."; }
    else if (esLora(r)) { r.estado = "cuarentena"; r.error = "El SHA-256 indicado no coincide con el del archivo descargado. Es un LoRA: se conserva donde está (no se mueve ni se borra); no lo uses hasta comprobar su origen."; r.terminadaEn = iso(); }
    else { await aCuarentena(r, rutaFinalDe(r)); r.estado = "cuarentena"; r.error = "El SHA-256 indicado no coincide con el del archivo descargado: archivo en cuarentena."; r.terminadaEn = iso(); }
    await guardar();
    return { ok: true, descarga: vista(r) };
  }
  const rutaFinalDe = (r: Registro) => r.rutaFinal;

  async function limpiarParcial(r: Registro) { await rm(`${r.rutaFinal}.part`, { force: true }).catch(() => {}); r.bytes = 0; }
  async function aCuarentena(r: Registro, origen: string) {
    const dir = join(r.destino.ruta, ".cuarentena-nexusjutsu");
    await mkdir(dir, { recursive: true });
    const destino = join(dir, `${r.pedido.nombre}.${r.id}.cuarentena`);
    await rename(origen, destino);
    r.rutaCuarentena = destino;
  }

  // ---------- planificador: la cola y el límite de concurrencia son los del núcleo; aquí solo se decide QUÉ puede entrar ----------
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
        if (siguiendo.has(r.id)) continue;
        const t = asegurar(r, "pausada");
        if (!t) { r.estado = "fallida"; r.terminadaEn = iso(); soltar(r); r.error = `Ya hay otra descarga de «${r.pedido.nombre}» en curso (por otra vía); no se duplica.`; void guardar(); continue; }
        r.estado = "en-cola";
        nucleo.iniciar(t);
        seguir(r, t);
      }
    });
  }

  /** Carga el estado guardado (las descargas en curso quedan «pausadas»). Idempotente. */
  const iniciar = async () => { await listo(); };
  return {
    iniciar, solicitarDescarga, confirmar, pausar, reanudar, cancelar, olvidar, verificarContra,
    async listar(): Promise<VistaDescarga[]> { await listo(); return [...registros.values()].sort((a, b) => b.creadoEn.localeCompare(a.creadoEn)).map(vista); },
    async obtener(id: string): Promise<VistaDescarga | null> { await listo(); const r = registros.get(id); return r ? vista(r) : null; },
    /** Descargas activas del núcleo (de TODAS las vías: es el límite global). */
    get activas(): number { return nucleo.activas; },
    /** Espera a que no quede nada en marcha en este gestor (para cerrar la aplicación y en pruebas). */
    async reposo(): Promise<void> { while (siguiendo.size) await Promise.all([...siguiendo.values()]); await guardar(); },
    /** Detiene sin perder nada: las descargas de este gestor quedan pausadas y sus `.part` se conservan. */
    async detener(): Promise<void> { for (const t of transf.values()) if (!esTerminal(t.estado)) await nucleo.pausar(t); await this.reposo(); },
    get maxConcurrentes(): number { return nucleo.maxConcurrentes; },
    nucleo,
    normalizarNombre,
  };
}
export type GestorDescargas = ReturnType<typeof crearGestorDescargas>;
