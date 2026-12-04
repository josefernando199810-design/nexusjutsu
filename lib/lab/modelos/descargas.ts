// PROTECCIÓN CONTRA DESCARGAS DUPLICADAS entre todas las ubicaciones (también las desconectadas, con aviso) y BLOQUEO de
// descargas simultáneas del mismo archivo.
//  - `comprobarAntesDeDescargar({nombre, tamano, sha256?})`: por SHA-256 (coincidencia confirmada) y, si no hay hash, por
//    nombre + tamaño (POSIBLE duplicado). Nunca descarga ni borra nada: solo informa y recomienda.
//  - `crearBloqueoDescargas()`: claves por nombre y por hash; una segunda descarga del mismo archivo se rechaza mientras la primera
//    siga en curso (adquirir es síncrono: sin carreras entre dos peticiones).
//  - `protegerDescarga(consulta, entorno, ejecutar)`: bloquea → comprueba → ejecuta → libera; es el punto de enchufe para un futuro
//    gestor de descargas. YA EXISTE el gestor de descargas con red del laboratorio: ./gestor-descargas.ts (usa `comprobarAntesDeDescargar`
//    y `crearBloqueoDescargas`; el bloqueo se mantiene durante TODA la vida de la descarga, no solo durante `ejecutar`) y la pantalla
//    «Modelos y LoRA → Descargas». `protegerDescarga` sigue sirviendo para operaciones cortas de un solo paso.
//  - TIPOS DE LA INTERFAZ PARA EL BUSCADOR (`PedidoDescarga`, `ResultadoSolicitud`, `SolicitarDescarga`): definidos al final de este
//    archivo; el gestor los implementa con `gestor.solicitarDescarga(pedido)`.
// Sin E/S ni red. Dependencias: tipos de ./ubicaciones.ts y ./estado-modelo.ts.
import type { RegistroModelo } from "./estado-modelo.ts";
import type { EstadoConexion, EstadoUbicacion, UbicacionFila } from "./ubicaciones.ts";

export type ConsultaDescarga = { nombre: string; tamano: number; sha256?: string | null };
export type CoincidenciaDescarga = {
  criterio: "sha256" | "nombre+tamano";
  registroId: string;
  ubicacionId: string | null;
  ubicacion: string;
  rutaRelativa: string;
  estadoUbicacion: EstadoConexion | "sin-registrar" | "desconocido";
  disponible: boolean;
};
export type AccionDescarga = "descargar" | "ya-existe" | "posible-duplicado" | "en-curso";
export type ResultadoComprobacionDescarga = { accion: AccionDescarga; mensaje: string; coincidencias: CoincidenciaDescarga[]; avisos: string[] };

export type EntornoDescargas = {
  registros: readonly RegistroModelo[];
  ubicaciones: readonly UbicacionFila[];
  estados: ReadonlyMap<string, EstadoUbicacion>;
};

const RE_SHA = /^[0-9a-f]{64}$/;
/** Nombre normalizado: solo el nombre de archivo, sin carpetas, en minúsculas. */
export const normalizarNombre = (n: string): string => (n.split(/[\\/]/).pop() ?? "").trim().toLowerCase();

export function validarConsulta(c: ConsultaDescarga): string | null {
  if (typeof c?.nombre !== "string" || !normalizarNombre(c.nombre) || c.nombre.length > 300 || /[\u0000-\u001f]/.test(c.nombre)) return "El nombre del archivo no es válido.";
  if (!Number.isSafeInteger(c.tamano) || c.tamano < 0) return "El tamaño debe ser un entero de bytes ≥ 0.";
  if (c.sha256 != null && !RE_SHA.test(c.sha256.toLowerCase())) return "El SHA-256 debe tener 64 caracteres hexadecimales.";
  return null;
}

const claves = (c: ConsultaDescarga): string[] => [`n:${normalizarNombre(c.nombre)}`, ...(c.sha256 ? [`h:${c.sha256.toLowerCase()}`] : [])];

export function crearBloqueoDescargas() {
  const enCurso = new Map<string, string>(); // clave → nombre mostrado
  return {
    /** Síncrono: si alguna clave está ocupada, no adquiere nada. */
    adquirir(c: ConsultaDescarga): { ok: true; liberar: () => void } | { ok: false; motivo: string } {
      const ks = claves(c);
      const ocupada = ks.find((k) => enCurso.has(k));
      if (ocupada) return { ok: false, motivo: `Ya hay una descarga en curso de «${enCurso.get(ocupada)}»: espera a que termine.` };
      for (const k of ks) enCurso.set(k, c.nombre);
      let liberada = false;
      return { ok: true, liberar: () => { if (liberada) return; liberada = true; for (const k of ks) enCurso.delete(k); } };
    },
    estaEnCurso: (c: ConsultaDescarga): boolean => claves(c).some((k) => enCurso.has(k)),
    get activas(): number { return new Set(enCurso.values()).size; },
  };
}
export type BloqueoDescargas = ReturnType<typeof crearBloqueoDescargas>;

/** Comprobación PURA contra el catálogo (no mira si hay descargas en curso: eso lo hace `protegerDescarga`). */
export function comprobarAntesDeDescargar(consulta: ConsultaDescarga, env: EntornoDescargas): ResultadoComprobacionDescarga {
  const invalida = validarConsulta(consulta);
  if (invalida) return { accion: "descargar", mensaje: invalida, coincidencias: [], avisos: [invalida] };
  const sha = consulta.sha256?.toLowerCase() ?? null;
  const nombre = normalizarNombre(consulta.nombre);
  const porId = new Map(env.ubicaciones.map((u) => [u.id, u]));
  const info = (r: RegistroModelo, criterio: CoincidenciaDescarga["criterio"]): CoincidenciaDescarga => {
    const u = r.ubicacionId ? porId.get(r.ubicacionId) : undefined;
    const e = r.ubicacionId ? env.estados.get(r.ubicacionId) : undefined;
    const estadoUbicacion: CoincidenciaDescarga["estadoUbicacion"] = !r.ubicacionId ? "desconocido" : !u ? "sin-registrar" : (e?.estado ?? "desconocido");
    return {
      criterio, registroId: r.id, ubicacionId: r.ubicacionId ?? null, ubicacion: u?.etiqueta ?? (r.ubicacionId ? "ubicación quitada del registro" : "carpeta heredada"),
      rutaRelativa: r.rutaRelativa ?? r.nombreArchivo ?? r.name ?? "", estadoUbicacion, disponible: estadoUbicacion === "conectada" || estadoUbicacion === "desconocido",
    };
  };
  const nombreDe = (r: RegistroModelo) => normalizarNombre(r.nombreArchivo ?? r.rutaRelativa ?? r.name ?? "");
  const avisos: string[] = [];
  const porHash = sha ? env.registros.filter((r) => r.sha256Calculado?.toLowerCase() === sha) : [];
  const mismoNombreTam = env.registros.filter((r) => nombreDe(r) === nombre && r.sizeBytes === consulta.tamano);
  // Con hash conocido en ambos lados, un mismo nombre+tamaño con hash DISTINTO no es duplicado (otra versión).
  const posibles = mismoNombreTam.filter((r) => !r.sha256Calculado || !sha).filter((r) => !porHash.includes(r));
  const distinto = sha ? mismoNombreTam.filter((r) => r.sha256Calculado && r.sha256Calculado.toLowerCase() !== sha) : [];
  if (distinto.length) avisos.push("Hay un archivo con el mismo nombre y tamaño pero con otro SHA-256: parece otra versión, no un duplicado.");
  const mismoNombreOtroTam = env.registros.filter((r) => nombreDe(r) === nombre && r.sizeBytes !== consulta.tamano);
  if (mismoNombreOtroTam.length) avisos.push("Existe un archivo con el mismo nombre pero distinto tamaño (otra versión o una descarga incompleta); no se considera duplicado.");

  const aviso = (cs: CoincidenciaDescarga[]) => {
    for (const c of cs) {
      if (c.estadoUbicacion === "desconectada") avisos.push(`La copia está en «${c.ubicacion}», que ahora está DESCONECTADA: conecta el disco en vez de descargar de nuevo.`);
      else if (c.estadoUbicacion === "sin-permiso") avisos.push(`La copia está en «${c.ubicacion}», sin permiso de lectura ahora mismo.`);
      else if (c.estadoUbicacion === "sin-registrar") avisos.push("La copia está en una ubicación que se quitó del registro (los archivos siguen en el disco).");
    }
  };
  if (porHash.length) {
    const cs = porHash.map((r) => info(r, "sha256"));
    aviso(cs);
    const dst = cs.map((c) => `«${c.ubicacion}»`).join(", ");
    return { accion: "ya-existe", mensaje: `Ya existe un archivo idéntico (mismo SHA-256) en ${dst}. No hace falta descargarlo otra vez.`, coincidencias: cs, avisos };
  }
  if (posibles.length) {
    const cs = posibles.map((r) => info(r, "nombre+tamano"));
    aviso(cs);
    const dst = cs.map((c) => `«${c.ubicacion}»`).join(", ");
    return { accion: "posible-duplicado", mensaje: `Posible duplicado: mismo nombre y tamaño en ${dst}${sha ? " (sin hash calculado para confirmarlo)" : " (sin SHA-256 para confirmarlo)"}. Calcula su hash antes de descargar.`, coincidencias: cs, avisos };
  }
  return { accion: "descargar", mensaje: "No hay copias en ninguna ubicación: se puede descargar.", coincidencias: [], avisos };
}

/**
 * Punto de enchufe: reserva la descarga (rechaza una simultánea del mismo archivo), comprueba duplicados y solo entonces llama a
 * `ejecutar`. Siempre libera la reserva. `forzar` permite descargar aun con duplicado POSIBLE (decisión del administrador); un
 * duplicado confirmado por hash nunca se fuerza desde aquí.
 */
export async function protegerDescarga<T>(
  consulta: ConsultaDescarga,
  deps: { bloqueo: BloqueoDescargas; entorno: () => Promise<EntornoDescargas> | EntornoDescargas; forzar?: boolean },
  ejecutar: () => Promise<T>,
): Promise<{ ejecutada: true; resultado: T; comprobacion: ResultadoComprobacionDescarga } | { ejecutada: false; comprobacion: ResultadoComprobacionDescarga }> {
  const invalida = validarConsulta(consulta);
  if (invalida) return { ejecutada: false, comprobacion: { accion: "descargar", mensaje: invalida, coincidencias: [], avisos: [invalida] } };
  const reserva = deps.bloqueo.adquirir(consulta);
  if (!reserva.ok) return { ejecutada: false, comprobacion: { accion: "en-curso", mensaje: reserva.motivo, coincidencias: [], avisos: [] } };
  try {
    const comprobacion = comprobarAntesDeDescargar(consulta, await deps.entorno());
    if (comprobacion.accion === "ya-existe" || (comprobacion.accion === "posible-duplicado" && !deps.forzar)) return { ejecutada: false, comprobacion };
    return { ejecutada: true, resultado: await ejecutar(), comprobacion };
  } finally { reserva.liberar(); }
}

// ---------- Interfaz pública para el buscador de recursos (lib/lab/buscador/) ----------
export type SolicitanteDescarga = { id: string; rol: string };
/** Pedido de descarga. NADA se descarga hasta que un administrador confirma (consentimiento explícito por descarga). */
export type PedidoDescarga = {
  /** https (host de la lista permitida). Sin usuario/contraseña. */
  url: string;
  /** SHA-256 publicado (64 hex). Si falta, se calcula al terminar y el archivo queda «pendiente de verificar». */
  sha256?: string | null;
  /** Nombre de archivo final (sin carpetas). */
  nombre: string;
  /** Clase del modelo: modelo-base, lora, lycoris, vae, codificador-texto, clip-vision, controlnet, upscaler, ipadapter. */
  tipo: string;
  /** Id de la ubicación multidisco de destino; por defecto la de etiqueta «descargas» o la primera conectada y escribible. */
  destino?: string | null;
  /** Archivos necesarios (VAE, codificador de texto, base de un LoRA...): pedidos completos o ids del catálogo (`deps.catalogo`). */
  dependencias?: Array<PedidoDescarga | string>;
  licencia?: string | null;
  /** Dónde se encontró (texto para el usuario, p. ej. «Hugging Face · owner/repo»). */
  origen: string;
  /** Tamaño anunciado por la fuente (orientativo; el real se mide con el servidor). */
  tamano?: number | null;
  /** Quien pide. Solo `rol: "admin"` puede pedir. */
  solicitante: SolicitanteDescarga;
  /** Decisión del usuario de descargar aunque exista un posible duplicado o la copia esté en un disco desconectado. */
  decision?: "descargar-igualmente";
};
export type ResumenConsentimiento = {
  origen: string; host: string; urlVisible: string; licencia: string | null; archivo: string; tipo: string;
  tamano: number | null; destinoId: string; destinoEtiqueta: string; destinoRuta: string; sha256Conocido: boolean; avisos: string[];
};
export type CodigoRechazo =
  | "no-autorizado" | "invalido" | "host-no-permitido" | "formato-inseguro" | "duplicado-en-curso" | "ya-existe" | "posible-duplicado"
  | "sin-espacio" | "demasiado-grande" | "sin-destino" | "error-red" | "error-dependencia";
export type ResultadoSolicitud =
  | { ok: true; id: string; estado: string; resumen: ResumenConsentimiento; dependencias: string[]; omitidas: { nombre: string; motivo: string }[] }
  | { ok: false; codigo: CodigoRechazo; mensaje: string; id?: string; comprobacion?: ResultadoComprobacionDescarga };
/** Firma que el buscador recibe inyectada: `(pedido) => gestor.solicitarDescarga(pedido)`. */
export type SolicitarDescarga = (pedido: PedidoDescarga) => Promise<ResultadoSolicitud>;
