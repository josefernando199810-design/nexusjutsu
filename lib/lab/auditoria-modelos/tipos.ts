// Tipos y constantes compartidos del módulo de auditoría de modelos (Bloque M). Sin E/S.
// Reutiliza (no duplica): lib/lab/modelos/{inventario,clasificar,hash,compartir-motores,lora-base} y lib/lab/importador/rutas.
// El módulo es de SOLO LECTURA sobre los modelos salvo `no-util` y `consolidar` con --aplicar (renombrados en la misma unidad,
// y en consolidar una copia verificada hacia D:); NUNCA borra un archivo de modelo.
export const VERSION_MOTOR = "1.0.0";
export const NOMBRE_NO_UTIL = "NO_UTIL_NEXUSJUTSU";
export const CARPETAS_NO_UTIL = ["01_Duplicados", "02_Redundantes", "03_Incompatibles", "04_Sin_utilidad", "05_Incompletos"] as const;
export type CarpetaNoUtil = (typeof CARPETAS_NO_UTIL)[number];

export const CATEGORIAS = ["Principal", "Calidad superior", "Complementario", "Redundante", "Duplicado", "Incompatible", "Sin utilidad", "Incompleto", "Pendiente de evaluación"] as const;
export type Categoria = (typeof CATEGORIAS)[number];
export const CARPETA_POR_CATEGORIA: Readonly<Partial<Record<Categoria, CarpetaNoUtil>>> = {
  Duplicado: "01_Duplicados", Redundante: "02_Redundantes", Incompatible: "03_Incompatibles", "Sin utilidad": "04_Sin_utilidad", Incompleto: "05_Incompletos",
};

export type Hardware = { vramGB: number; ramGB: number };
export const HARDWARE_POR_DEFECTO: Hardware = { vramGB: 16, ramGB: 32 };

/** Ubicación configurable (no hay rutas fijas): cualquier carpeta/unidad que el usuario autorice. */
export type UbicacionAuditoria = {
  id: string;
  ruta: string;
  etiqueta: string;
  /** Menor = preferida al elegir qué copia se conserva. */
  prioridad: number;
  /** Raíz de la «unidad» (Windows: `D:\`). En Linux/pruebas, por defecto la propia ruta. Define dónde vive NO_UTIL_NEXUSJUTSU. */
  raizUnidad?: string;
  soloLectura?: boolean;
};

export type EstadoIntegridad = "completo" | "incompleto" | "danado" | "inseguro" | "desconocido";
export type ClaseModelo = "checkpoint" | "modelo-imagen" | "modelo-video" | "lora" | "vae" | "codificador-texto" | "controlnet" | "restaurador" | "otro";

export type Elemento = {
  id: string;
  ubicacionId: string;
  ruta: string;
  rutaRelativa: string;
  nombre: string;
  tamano: number;
  mtimeMs: number;
  formato: string;
  tipo: string;
  familia: string | null;
  clase: ClaseModelo;
  precision: string;
  integridad: EstadoIntegridad;
  problemas: string[];
  sha256: string | null;
  hashParcial: string | null;
  /** Archivos de la misma ubicación con esta ruta no cuentan: viene del escaneo. */
  avisos: string[];
};

export type Parcial = { ruta: string; ubicacionId: string; tamano: number; nombreFinalProbable: string; finalExiste: boolean };
export type ReferenciaWorkflow = { ruta: string; ubicacionId: string; modelos: string[] };

export type GrupoDuplicado = { sha256: string; tamano: number; ids: string[]; etapa: "tamano+parcial+sha256" | "sha256-ya-conocido" };

export type ResultadoInventario = {
  generado: string;
  ubicaciones: { id: string; ruta: string; etiqueta: string; estado: "conectada" | "desconectada"; archivos: number }[];
  elementos: Elemento[];
  parciales: Parcial[];
  workflows: ReferenciaWorkflow[];
  desconectadas: string[];
  avisos: string[];
};

export const sinControl = (s: string): string => s.replace(/[\u0000-\u001f\u007f]/g, " ");
