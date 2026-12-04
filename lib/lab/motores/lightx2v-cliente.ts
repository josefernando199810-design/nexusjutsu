/**
 * Cliente HTTP mínimo para el servidor local de LightX2V.
 *
 * Qué hace: comprobar disponibilidad, enviar tarea, consultar estado,
 * cancelar y listar resultados, con `fetch` inyectado, tiempo máximo y SOLO
 * hosts loopback (127.0.0.1, ::1, localhost). Nunca envía datos fuera del equipo:
 * también rechaza cuerpos con URLs no loopback o `presigned_url`, y no sigue
 * redirecciones.
 *
 * Rutas leídas (no ejecutadas) del código del servidor, ModelTC/LightX2V (Apache-2.0):
 *  - lightx2v/server/api/server.py           GET  /health            -> {"status":"ok"}
 *  - lightx2v/server/api/router.py           prefijos /v1/tasks, /v1/service, /v1/files
 *  - lightx2v/server/api/tasks/video.py      POST /v1/tasks/video/   (JSON) -> {task_id, task_status, save_result_path}
 *  - lightx2v/server/api/tasks/image.py      POST /v1/tasks/image/   (JSON)
 *  - lightx2v/server/api/tasks/generation.py POST /v1/tasks/         (JSON)
 *  - lightx2v/server/api/tasks/common.py     GET  /v1/tasks/{id}/status, GET /v1/tasks/{id}/results,
 *                                            DELETE /v1/tasks/{id} -> {stop_status, reason},
 *                                            GET /v1/tasks/queue/status
 *  - lightx2v/server/api/service_routes.py   GET  /v1/service/status, /v1/service/metadata
 *  - lightx2v/server/task_manager.py         estados: pending, processing, completed, failed, cancelled
 * Revisado de nuevo (Bloque I, 2026-12-04) contra ModelTC/LightX2V commit 0e5e721e1242f3bfb4a29a5ee842353fd3ebfa62 (shallow clone, solo lectura):
 *  - rutas añadidas: POST /v1/tasks/sync y /v1/tasks/image/sync (sync.py), GET /v1/tasks/{id}/result (resultado directo),
 *    GET /v1/tasks/{id}/results/{name}, DELETE /v1/tasks/all/running, POST /v1/images/generations y /v1/images/edits (openai_images.py;
 *    solo si el modelo desplegado tiene t2i / i2i), GET /v1/files/download/{ruta} (files.py);
 *  - __main__.py: --task ya es OPCIONAL (modelos multitarea eligen la tarea en cada petición) y existe --model-variant (con guion).
 * El CUERPO de las tareas NO es fijo: lo genera build_task_request() (server/schema.py)
 * según el modelo desplegado (campos como prompt, image_path, seed, lora_name, lora_strength...).
 * Por eso aquí el cuerpo es un objeto libre; los nombres concretos por modelo están "sin verificar"
 * y deben consultarse con GET /v1/service/metadata o /openapi.json del servidor real.
 *
 * Al integrarse: usar la cola existente (lib/queue/) y el motor "lightx2v" del catálogo.
 * Sin verificar: contra un servidor LightX2V real (las pruebas usan un fetch simulado).
 */

export type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
  /** Opcionales (fetch nativo): si hubo redirección o la URL final no es loopback, la respuesta se descarta. */
  redirected?: boolean;
  url?: string;
}>;

export type TipoTarea = "video" | "imagen" | "generica";

export const RUTAS_LIGHTX2V = {
  salud: "/health",
  estadoServicio: "/v1/service/status",
  metadatos: "/v1/service/metadata",
  cola: "/v1/tasks/queue/status",
  tarea: { video: "/v1/tasks/video/", imagen: "/v1/tasks/image/", generica: "/v1/tasks/" },
  sincrona: { generica: "/v1/tasks/sync", imagen: "/v1/tasks/image/sync" },
  imagenesOpenAI: { generar: "/v1/images/generations", editar: "/v1/images/edits" },
  cancelarTodas: "/v1/tasks/all/running",
  estado: (id: string) => `/v1/tasks/${id}/status`,
  resultado: (id: string) => `/v1/tasks/${id}/result`,
  resultados: (id: string) => `/v1/tasks/${id}/results`,
  resultadoNombrado: (id: string, nombre: string) => `/v1/tasks/${id}/results/${encodeURIComponent(nombre)}`,
  descarga: (ruta: string) => `/v1/files/download/${ruta.split("/").map(encodeURIComponent).join("/")}`,
  cancelar: (id: string) => `/v1/tasks/${id}`,
} as const;

export type EstadoTarea = "pending" | "processing" | "completed" | "failed" | "cancelled";
const ESTADOS: readonly string[] = ["pending", "processing", "completed", "failed", "cancelled"];

export class ErrorLightX2V extends Error {
  codigo: "host-no-permitido" | "tiempo-agotado" | "http" | "respuesta-invalida" | "cuerpo-no-permitido" | "id-invalido" | "cancelado";
  constructor(codigo: ErrorLightX2V["codigo"], mensaje: string) {
    super(mensaje);
    this.name = "ErrorLightX2V";
    this.codigo = codigo;
  }
}

const HOSTS_LOOPBACK = new Set(["127.0.0.1", "[::1]", "::1", "localhost"]);

export function esHostLoopback(hostname: string): boolean {
  return HOSTS_LOOPBACK.has(hostname.toLowerCase());
}

/** Valida y normaliza la URL base. Lanza ErrorLightX2V si no es loopback. */
export function validarUrlBase(baseUrl: string): string {
  let u: URL;
  try {
    u = new URL(baseUrl);
  } catch {
    throw new ErrorLightX2V("host-no-permitido", "La dirección del servidor LightX2V no es una URL válida.");
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) {
    throw new ErrorLightX2V("host-no-permitido", "La dirección del servidor LightX2V debe ser http(s) sin credenciales.");
  }
  if (!esHostLoopback(u.hostname)) {
    throw new ErrorLightX2V(
      "host-no-permitido",
      `Por seguridad solo se permiten servidores en este equipo (127.0.0.1, ::1 o localhost); se rechazó "${u.hostname}".`,
    );
  }
  return `${u.protocol}//${u.host}`;
}

const ID_VALIDO = /^[A-Za-z0-9_-]{1,128}$/;

function validarId(id: string): void {
  if (!ID_VALIDO.test(id)) throw new ErrorLightX2V("id-invalido", "El identificador de tarea no es válido.");
}

/** Campos de ruta del servidor LightX2V que leen o escriben en disco (ver docs/lab/investigacion/LIGHTX2V.md: un
 *  save_result_path absoluto escribe en cualquier ruta; image_path lee cualquier archivo local; lora_name se une a
 *  --lora_dir). También plurales (image_paths) y campos *_name (archivo dentro de una carpeta del servidor). */
const CAMPO_RUTA = /(^|_)(paths?|dirs?|files?|folders?|names?)$/i;
const CAMPO_NOMBRE = /(^|_)names?$/i;
/** Absoluta en Windows o POSIX: «C:\x», «C:/x», «\x», «/x», UNC «\\servidor\recurso», «\\?\», «//x». */
const esAbsoluta = (r: string) => /^([a-z]:[\\/]|[\\/])/i.test(r);
/** «C:foo» o «C:..\x»: relativa a la carpeta actual de OTRA unidad (Python os.path.join la trata como cambio de unidad). */
const esRelativaAUnidad = (r: string) => /^[a-z]:(?![\\/])/i.test(r);
const esUncODispositivo = (r: string) => /^[\\/]{2}/.test(r);
/** «..» y variantes que Windows normaliza a «..» (puntos o espacios finales: «.. », «...»). */
const segmentoPadre = (seg: string) => /^\.{2,}[\s.]*$/.test(seg);
const dentroDe = (r: string, raiz: string) => {
  const norm = (x: string) => x.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return norm(r).startsWith(norm(raiz) + "/");
};
/** Rechaza rutas con «..», rutas relativas a unidad, UNC/dispositivo y rutas absolutas fuera de las raíces permitidas. */
export function revisarRuta(valor: string, campo: string, raices: string[]): void {
  const v = valor.trim();
  if (v.includes("\0")) throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${campo}" contiene caracteres nulos.`);
  if (v.split(/[\\/]/).some(segmentoPadre)) throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${campo}" contiene «..»: no se permiten rutas que salgan de la carpeta de trabajo.`);
  if (esRelativaAUnidad(v)) throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${campo}" es una ruta relativa a una unidad («C:carpeta»); no está permitida.`);
  if (esUncODispositivo(v)) throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${campo}" es una ruta de red o de dispositivo (\\\\servidor, \\\\?\\); no está permitida.`);
  if (esAbsoluta(v) && !raices.some((r) => dentroDe(v, r))) throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${campo}" es una ruta absoluta fuera de las carpetas permitidas para LightX2V.`);
}

const ESQUEMA_URL = /^[a-z][a-z0-9+.-]*:\/\//i;

function revisarCuerpo(valor: unknown, ruta: string, raices: string[] = []): void {
  if (typeof valor === "string") {
    const campo = (ruta.split(".").pop() ?? ruta).replace(/(\[\d+\])+$/, "");
    const v = valor.trim();
    if (ESQUEMA_URL.test(v)) {
      let u: URL | null = null;
      try {
        u = new URL(v);
      } catch {
        /* se rechaza abajo */
      }
      if (!u || (u.protocol !== "http:" && u.protocol !== "https:")) {
        throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${ruta}" usa un esquema de URL no permitido (solo http/https locales).`);
      }
      if (!esHostLoopback(u.hostname) || u.username || u.password) {
        throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${ruta}" apunta a una URL externa; el servidor podría descargar datos de fuera. Use una ruta local.`);
      }
      return;
    }
    // Rutas de red/dispositivo en CUALQUIER campo (también anidados con nombres no previstos).
    if (esUncODispositivo(v)) revisarRuta(v, ruta, raices);
    if (CAMPO_RUTA.test(campo)) {
      revisarRuta(v, ruta, raices);
      if (CAMPO_NOMBRE.test(campo) && (/[\\/]/.test(v) || /^[a-z]:/i.test(v))) {
        throw new ErrorLightX2V("cuerpo-no-permitido", `El campo "${ruta}" debe ser solo un nombre de archivo, sin carpetas.`);
      }
    }
    return;
  }
  if (Array.isArray(valor)) valor.forEach((v, i) => revisarCuerpo(v, `${ruta}[${i}]`, raices));
  else if (valor && typeof valor === "object") {
    for (const [k, v] of Object.entries(valor)) {
      revisarCuerpo(v, ruta ? `${ruta}.${k}` : k, raices);
      // presigned_url en cualquier nivel: subiría resultados fuera del equipo.
      if (k === "presigned_url" && typeof v === "string" && v !== "") {
        throw new ErrorLightX2V("cuerpo-no-permitido", "No se admite presigned_url: subiría resultados fuera del equipo.");
      }
    }
  }
}

export type OpcionesCliente = {
  baseUrl: string;
  fetch: FetchLike;
  /** Tiempo máximo por petición (ms). Por defecto 10000. */
  timeoutMs?: number;
  /** Carpetas absolutas donde se permiten rutas absolutas en campos *_path (p. ej. la carpeta temporal del trabajo). */
  raicesPermitidas?: string[];
};

/**
 * Argumentos de arranque seguros del servidor (python -m lightx2v.server …). El servidor escucha por defecto en 0.0.0.0
 * (puerto 8000) y abre métricas en 0.0.0.0:8001 sin autenticación: se fuerzan --host 127.0.0.1 (al final) y cola de 1, el
 * puerto de métricas se fija siempre (por defecto principal+1) y se rechazan valores que empiecen por «-».
 * PENDIENTE (no se puede resolver con argumentos): según el código leído, las métricas usan
 * prometheus_client.start_http_server(puerto) SIN dirección, es decir, TODAS las interfaces aunque se pase --host. Hasta
 * verificarlo con el servidor real hay que bloquear ese puerto en el cortafuegos de Windows (entrada) o no exponer el equipo.
 */
export function argumentosServidor(o: { modelCls: string; task?: string; modelVariant?: string; modelPath: string; configJson: string; port?: number; metricPort?: number; loraDir?: string }): string[] {
  const port = o.port ?? 8000;
  const puertoValido = (p: number) => Number.isInteger(p) && p >= 1024 && p <= 65535;
  if (!puertoValido(port)) throw new ErrorLightX2V("host-no-permitido", "Puerto de LightX2V no válido.");
  // El puerto de métricas se fija SIEMPRE (si se omite, LightX2V abre 8001 en todas las interfaces sin que lo sepamos).
  const metricPort = o.metricPort ?? port + 1;
  if (!puertoValido(metricPort) || metricPort === port) throw new ErrorLightX2V("host-no-permitido", "Puerto de métricas de LightX2V no válido (debe ser distinto del principal).");
  // Un valor que empiece por «-» se interpretaría como otra opción (p. ej. «--host=0.0.0.0»): se rechaza.
  for (const [nombre, valor] of [["modelCls", o.modelCls], ["task", o.task ?? "x"], ["modelVariant", o.modelVariant ?? "x"], ["modelPath", o.modelPath], ["configJson", o.configJson], ["loraDir", o.loraDir ?? "x"]] as const) {
    if (typeof valor !== "string" || valor.trim() === "" || valor.trimStart().startsWith("-") || valor.includes("\0")) {
      throw new ErrorLightX2V("cuerpo-no-permitido", `Argumento de arranque de LightX2V no válido (${nombre}).`);
    }
  }
  const args = ["-m", "lightx2v.server", "--model_cls", o.modelCls, "--model_path", o.modelPath, "--config_json", o.configJson, "--port", String(port), "--metric_port", String(metricPort), "--max_queue_size", "1"];
  if (o.task) args.push("--task", o.task); // opcional desde 0e5e721: los modelos multitarea la eligen en cada petición
  if (o.modelVariant) args.push("--model-variant", o.modelVariant); // con guion, tal como lo declara __main__.py
  if (o.loraDir) args.push("--lora_dir", o.loraDir);
  // --host al final: si hubiera una opción repetida, argparse se queda con la última.
  args.push("--host", "127.0.0.1");
  return args;
}

export type RespuestaTarea = { task_id: string; task_status: string; save_result_path: string | null };
export type EstadoConsultado = {
  task_id: string;
  status: EstadoTarea;
  error: string | null;
  error_type: string;
  save_result_path: string | null;
};
export type RespuestaCancelacion = { stop_status: string; reason: string };

export type ClienteLightX2V = {
  baseUrl: string;
  comprobarDisponibilidad(): Promise<{ disponible: boolean; motivo: string }>;
  enviarTarea(tipo: TipoTarea, cuerpo: Record<string, unknown>): Promise<RespuestaTarea>;
  consultarEstado(id: string): Promise<EstadoConsultado>;
  cancelar(id: string): Promise<RespuestaCancelacion>;
  listarResultados(id: string): Promise<unknown>;
};

export function crearClienteLightX2V(opciones: OpcionesCliente): ClienteLightX2V {
  const base = validarUrlBase(opciones.baseUrl);
  const timeoutMs = opciones.timeoutMs ?? 10_000;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new ErrorLightX2V("tiempo-agotado", "El tiempo máximo debe ser un número positivo de milisegundos.");
  }

  async function peticion(metodo: "GET" | "POST" | "DELETE", ruta: string, cuerpo?: unknown): Promise<unknown> {
    const ctrl = new AbortController();
    let vencido = false;
    const temporizador = setTimeout(() => {
      vencido = true;
      ctrl.abort();
    }, timeoutMs);
    try {
      const init: Record<string, unknown> = { method: metodo, signal: ctrl.signal, redirect: "error" };
      if (cuerpo !== undefined) {
        init.headers = { "content-type": "application/json" };
        init.body = JSON.stringify(cuerpo);
      }
      // fetch inyectado: puede ignorar la señal, por eso se compite con el temporizador.
      const espera = new Promise<never>((_, rechazar) => {
        ctrl.signal.addEventListener("abort", () => rechazar(new Error("abortado")), { once: true });
      });
      const resp = await Promise.race([opciones.fetch(`${base}${ruta}`, init), espera]);
      // Defensa adicional a redirect:"error" (un fetch inyectado podría seguir redirecciones igualmente).
      let urlFinalLocal = true;
      if (typeof resp.url === "string" && resp.url !== "") {
        try {
          urlFinalLocal = esHostLoopback(new URL(resp.url).hostname);
        } catch {
          urlFinalLocal = false;
        }
      }
      if (resp.redirected === true || !urlFinalLocal) {
        throw new ErrorLightX2V("host-no-permitido", "LightX2V respondió con una redirección; por seguridad no se siguen redirecciones.");
      }
      if (!resp.ok) {
        throw new ErrorLightX2V("http", `LightX2V respondió con error HTTP ${resp.status} en ${metodo} ${ruta}.`);
      }
      try {
        return await Promise.race([resp.json(), espera]);
      } catch (e) {
        if (vencido) throw e;
        throw new ErrorLightX2V("respuesta-invalida", "LightX2V devolvió una respuesta que no es JSON.");
      }
    } catch (e) {
      if (e instanceof ErrorLightX2V) throw e;
      if (vencido) {
        throw new ErrorLightX2V("tiempo-agotado", `LightX2V no respondió en ${timeoutMs} ms (${metodo} ${ruta}).`);
      }
      throw e;
    } finally {
      clearTimeout(temporizador);
    }
  }

  return {
    baseUrl: base,
    async comprobarDisponibilidad() {
      try {
        const r = (await peticion("GET", RUTAS_LIGHTX2V.salud)) as { status?: unknown };
        if (r && r.status === "ok") return { disponible: true, motivo: "El servidor LightX2V responde." };
        return { disponible: false, motivo: "El servidor respondió, pero no indica estado correcto." };
      } catch (e) {
        if (e instanceof ErrorLightX2V && e.codigo === "tiempo-agotado") return { disponible: false, motivo: e.message };
        return { disponible: false, motivo: "No se pudo contactar con el servidor LightX2V local. ¿Está iniciado?" };
      }
    },
    async enviarTarea(tipo, cuerpo) {
      revisarCuerpo(cuerpo, "", opciones.raicesPermitidas ?? []);
      if (typeof cuerpo.presigned_url === "string" && cuerpo.presigned_url !== "") {
        throw new ErrorLightX2V("cuerpo-no-permitido", "No se admite presigned_url: subiría resultados fuera del equipo.");
      }
      const r = (await peticion("POST", RUTAS_LIGHTX2V.tarea[tipo], cuerpo)) as Partial<RespuestaTarea>;
      if (!r || typeof r.task_id !== "string") {
        throw new ErrorLightX2V("respuesta-invalida", "LightX2V no devolvió un identificador de tarea.");
      }
      return { task_id: r.task_id, task_status: String(r.task_status ?? "pending"), save_result_path: r.save_result_path ?? null };
    },
    async consultarEstado(id) {
      validarId(id);
      const r = (await peticion("GET", RUTAS_LIGHTX2V.estado(id))) as Record<string, unknown>;
      if (!r || typeof r.status !== "string" || !ESTADOS.includes(r.status)) {
        throw new ErrorLightX2V("respuesta-invalida", "LightX2V devolvió un estado de tarea desconocido.");
      }
      return {
        task_id: String(r.task_id ?? id),
        status: r.status as EstadoTarea,
        error: typeof r.error === "string" ? r.error : null,
        error_type: typeof r.error_type === "string" ? r.error_type : "",
        save_result_path: typeof r.save_result_path === "string" ? r.save_result_path : null,
      };
    },
    async cancelar(id) {
      validarId(id);
      const r = (await peticion("DELETE", RUTAS_LIGHTX2V.cancelar(id))) as Partial<RespuestaCancelacion>;
      return { stop_status: String(r?.stop_status ?? "error"), reason: String(r?.reason ?? "") };
    },
    async listarResultados(id) {
      validarId(id);
      return peticion("GET", RUTAS_LIGHTX2V.resultados(id));
    },
  };
}
