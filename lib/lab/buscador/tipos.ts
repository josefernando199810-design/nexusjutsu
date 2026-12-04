// Buscador de recursos y modelos en internet — tipos comunes. Sin E/S. El buscador NUNCA descarga: solo prepara un pedido que,
// tras la confirmación explícita de la administración, se entrega a la función inyectada `solicitarDescarga` (gestor de descargas).
import type { Region } from "../../contracts.ts";
import type { Autorizacion, ConfigLicencias, Decision } from "../acceso/licencias.ts";
import type { ResourceKind } from "../biblioteca/recurso.ts";

export type TipoRecurso = ResourceKind | "otro";
export type ClaseLicencia = "permisiva" | "no-comercial" | "restringida" | "desconocida";
export type FormatoArchivo = "safetensors" | "gguf" | "onnx" | "json" | "zip" | "pickle" | "otro";

export type LicenciaClasificada = {
  clase: ClaseLicencia;
  /** Texto tal como lo da el proveedor (puede ser null). */
  original: string | null;
  etiqueta: string;
  regionesExcluidas: Region[];
  /** Decisión de acceso/licencias.ts si hay regiones excluidas y se conoce el país de ejecución. */
  decision: Decision | null;
  /** true = la licencia excluye el país configurado y no hay autorización: la descarga se rechaza. */
  bloqueadaPorPais: boolean;
  avisos: string[];
};

export type ArchivoRemoto = {
  nombre: string;
  tamano: number | null;
  sha256: string | null;
  formato: FormatoArchivo;
  url: string | null;
  descargable: boolean;
  /** Por qué no se descargará (p. ej. pickle). */
  motivoNoDescarga: string | null;
};

export type BaseCompatible = { id: string | null; etiqueta: string; textoOriginal: string | null };
export type ExisteLocal = { existe: boolean; por: "hash" | "nombre" | null; idLocal: string | null };
/** Para LoRA: ¿hay en la biblioteca local un modelo base de su familia? (compatibilidadFamilia de modelos/lora-base.ts). */
export type BaseLocal = "si" | "parcial" | "no" | "no-aplica" | "desconocida";

export type ResultadoBusqueda = {
  /** `<proveedor>:<id del proveedor>` — referencia estable para pedir la confirmación. */
  ref: string;
  proveedor: string;
  nombre: string;
  autor: string | null;
  urlPagina: string | null;
  descripcion: string | null;
  tipo: TipoRecurso;
  base: BaseCompatible;
  baseLocal: BaseLocal;
  licencia: LicenciaClasificada;
  tamano: number | null;
  formatos: FormatoArchivo[];
  archivos: ArchivoRemoto[];
  /** Índice en `archivos` del preferido (safetensors > gguf > onnx…); null si no hay ninguno descargable. */
  archivoPreferido: number | null;
  sha256: string | null;
  existeLocal: ExisteLocal;
  dependencias: string[];
  /** Avisos del analizador y de seguridad (pickle, código ejecutable, contenido adulto…). */
  avisos: string[];
  /** Descargable en principio (hay algún archivo seguro); la confirmación puede aún rechazarlo. */
  puedeSolicitarse: boolean;
};

/** Resultado crudo de un analizador, antes de contrastarlo con la biblioteca local y las licencias. */
export type ResultadoCrudo = Omit<ResultadoBusqueda, "licencia" | "baseLocal" | "existeLocal" | "archivoPreferido" | "puedeSolicitarse" | "base" | "tamano" | "formatos" | "sha256" | "ref"> & {
  idProveedor: string;
  baseTexto: string | null;
  licenciaTexto: string | null;
  /** Texto adicional (nombre largo de la licencia, enlaces) que ayuda a reconocer licencias a medida. */
  licenciaExtra?: string | null;
  nsfw?: boolean;
};

export type Filtros = {
  tipo?: TipoRecurso | "";
  /** id de familia (ETIQUETA_FAMILIA), p. ej. «sdxl», «flux1». */
  base?: string;
  licencia?: ClaseLicencia | "";
  formato?: FormatoArchivo | "";
};

export type PeticionProveedor = { url: string; headers: Record<string, string> };

export type Proveedor = {
  id: string;
  nombre: string;
  /** Hosts a los que se puede enviar la búsqueda (lista cerrada; https obligatorio). */
  hosts: readonly string[];
  /** Construye la URL: SOLO consulta y filtros (nunca otros datos). `token` solo si la administración lo configuró. */
  construir(consulta: string, filtros: Filtros, limite: number, token: string | null): PeticionProveedor;
  /** Analizador aislado: recibe el JSON ya decodificado; nunca lanza ante campos ausentes. */
  analizar(json: unknown, limite: number): { resultados: ResultadoCrudo[]; avisos: string[] };
};

export type EntradaLocal = { id: string; nombre: string; sha256?: string | null; clase?: string | null; familiaId?: string | null; nombreArchivo?: string | null };

/** Misma forma que el gestor de descargas (PedidoDescarga). Se declara aquí para no depender de un archivo ajeno. */
export type PedidoDescarga = {
  url: string;
  sha256?: string;
  nombre: string;
  tipo: string;
  /** Carpeta lógica sugerida (p. ej. «loras»), nunca una ruta del equipo. */
  destino?: string;
  dependencias?: string[];
  licencia?: string;
  origen: string;
};
/** Quién confirma (la pantalla lo rellena con el admin de la sesión); el adaptador del gestor lo necesita como `solicitante`. */
export type ContextoSolicitud = { solicitante?: { id: string; rol: string } };
export type SolicitarDescarga = (pedido: PedidoDescarga, contexto?: ContextoSolicitud) => Promise<unknown> | unknown;

export type ConfigProveedor = { activo: boolean; avisoAceptado: boolean; token: string | null };
export type ConfigBuscador = { proveedores: Record<string, ConfigProveedor> };
export type AlmacenConfig = { leer(): Promise<ConfigBuscador>; guardar(c: ConfigBuscador): Promise<void> };

export type DepsBuscador = {
  /** `fetch` inyectado (en producción, el global; en pruebas, uno simulado). */
  fetch: typeof fetch;
  config: AlmacenConfig;
  biblioteca: () => Promise<readonly EntradaLocal[]>;
  solicitarDescarga: SolicitarDescarga;
  /** País de ejecución y autorizaciones (acceso/licencias.ts). Opcional: sin él solo se listan las regiones excluidas. */
  licencias?: () => Promise<{ config: ConfigLicencias; autorizaciones: readonly Autorizacion[] } | null>;
  proveedores?: readonly Proveedor[];
  ahora?: () => number;
  limites?: Partial<LimitesBuscador>;
};

export type LimitesBuscador = {
  tiempoMaxMs: number; maxBytes: number; maxResultados: number; cacheMs: number; cacheMaxEntradas: number;
  peticionesPorVentana: number; ventanaMs: number; maxConsulta: number; vigenciaSolicitudMs: number;
};
export const LIMITES_POR_DEFECTO: LimitesBuscador = {
  tiempoMaxMs: 10_000, maxBytes: 2 * 1024 * 1024, maxResultados: 20, cacheMs: 10 * 60_000, cacheMaxEntradas: 50,
  peticionesPorVentana: 10, ventanaMs: 60_000, maxConsulta: 100, vigenciaSolicitudMs: 15 * 60_000,
};

export type CodigoError = "apagado" | "sin-aviso" | "consulta" | "limite-frecuencia" | "tiempo" | "tamano" | "red" | "http" | "formato" | "solicitud" | "permiso" | "licencia" | "formato-inseguro" | "pais";
export class ErrorBuscador extends Error {
  codigo: CodigoError;
  constructor(codigo: CodigoError, mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorBuscador"; }
}

export type EstadoProveedor = { id: string; estado: "ok" | "cache" | "apagado" | "sin-aviso" | "error"; mensaje: string; n: number };
export type RespuestaBusqueda = { resultados: ResultadoBusqueda[]; proveedores: EstadoProveedor[] };
