// Configuración del auditor: ubicaciones AÑADIBLES (ninguna ruta es obligatoria), hardware, motores, referencias activas y carpeta de
// salida. Se guarda en <salida>/configuracion.json. Las rutas sugeridas para Windows son solo PLANTILLAS (sin verificar en el PC).
import { tmpdir } from "node:os";
import { isAbsolute, join, parse, posix, win32 } from "node:path";
import { realpath, stat } from "node:fs/promises";
import { motivoRutaInsegura } from "../importador/rutas.ts";
import { escribirJsonAtomico, leerJson } from "./fsutil.ts";
import { HARDWARE_POR_DEFECTO, type Hardware, type UbicacionAuditoria } from "./tipos.ts";

export type ReferenciasActivas = {
  /** Motores/servicios y los nombres de archivo de modelo que usan (p. ej. {"comfyui-por-defecto": ["flux1-dev.safetensors"]}). */
  motores?: Record<string, string[]>;
  presets?: Record<string, string[]>;
  /** Nombres de archivo de modelo usados por workflows que no están en las ubicaciones. */
  workflows?: Record<string, string[]>;
};
export type ConfiguracionAuditoria = {
  version: 1;
  ubicaciones: UbicacionAuditoria[];
  hardware: Hardware;
  motores: { comfyui: string; ollama: string };
  referencias: ReferenciasActivas;
  /** Asociación explícita modelo→funciones (por nombre de archivo, comodines * permitidos). Sustituye a la inferencia por familia. */
  funciones: Record<string, string[]>;
  /** Carpeta de ComfyUI (donde irá extra_model_paths.yaml) y de Forge Neo; opcionales. */
  carpetaComfyUI?: string;
  carpetaForgeNeo?: string;
  destinoConsolidacion?: string;
};

export const CONFIGURACION_VACIA: ConfiguracionAuditoria = {
  version: 1, ubicaciones: [], hardware: HARDWARE_POR_DEFECTO, motores: { comfyui: "http://127.0.0.1:8188", ollama: "http://127.0.0.1:11434" }, referencias: {}, funciones: {},
};

/** Carpeta de salida por defecto: D:\NexusjutsuData\auditoria en Windows; en otros sistemas, un directorio de prueba en el temporal. */
export const salidaPorDefecto = (plataforma: NodeJS.Platform = process.platform): string => (plataforma === "win32" ? "D:\\NexusjutsuData\\auditoria" : join(tmpdir(), "nexusjutsu-auditoria"));

/** PLANTILLAS de ubicaciones habituales del usuario (ejemplos; el usuario las confirma o cambia). Nada se escanea sin añadirlas. */
export function ubicacionesSugeridas(usuario: string): UbicacionAuditoria[] {
  const u = usuario.replace(/[\\/:*?"<>|]/g, "");
  const base: [string, string][] = [
    ["D:\\lora", "LoRA (D:)"], [`C:\\Users\\${u}\\Downloads\\Nexusjutsu`, "Descargas\\Nexusjutsu"], [`C:\\Users\\${u}\\Downloads`, "Descargas"],
    ["C:\\Forge-Neo\\models", "Forge Neo (models)"],
  ];
  return base.map(([ruta, etiqueta], i) => ({ id: idDeRuta(ruta), ruta, etiqueta, prioridad: 10 + i * 10 }));
}
export const idDeRuta = (ruta: string): string => ruta.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "ubicacion";

export function raizUnidadDe(u: UbicacionAuditoria, plataforma: NodeJS.Platform = process.platform): string {
  if (u.raizUnidad) return u.raizUnidad;
  return plataforma === "win32" ? parse(u.ruta).root : u.ruta;
}
export const claveUnidad = (raiz: string, plataforma: NodeJS.Platform = process.platform): string => (plataforma === "win32" ? win32.resolve(raiz).toLowerCase() : posix.resolve(raiz));

export async function cargarConfiguracion(salida: string): Promise<ConfiguracionAuditoria> {
  const c = await leerJson<Partial<ConfiguracionAuditoria>>(join(salida, "configuracion.json"), {});
  return { ...CONFIGURACION_VACIA, ...c, hardware: { ...HARDWARE_POR_DEFECTO, ...(c.hardware ?? {}) }, motores: { ...CONFIGURACION_VACIA.motores, ...(c.motores ?? {}) }, ubicaciones: c.ubicaciones ?? [], version: 1 };
}
export const guardarConfiguracion = (salida: string, c: ConfiguracionAuditoria): Promise<void> => escribirJsonAtomico(join(salida, "configuracion.json"), c);

/** Valida y añade una ubicación (ruta absoluta, existente, carpeta, sin UNC/«..»/controles). No toca el disco más allá de comprobarla. */
export async function anadirUbicacion(c: ConfiguracionAuditoria, entrada: { ruta: string; etiqueta?: string; prioridad?: number; raizUnidad?: string; soloLectura?: boolean }, plataforma: NodeJS.Platform = process.platform): Promise<{ ok: true; ubicacion: UbicacionAuditoria } | { ok: false; motivo: string }> {
  const ruta = entrada.ruta.trim();
  const mal = motivoRutaInsegura(ruta, plataforma, 300);
  if (mal) return { ok: false, motivo: mal };
  if (!(plataforma === "win32" ? win32 : posix).isAbsolute(ruta) && !isAbsolute(ruta)) return { ok: false, motivo: "La ruta debe ser absoluta." };
  try { if (!(await stat(await realpath(ruta))).isDirectory()) return { ok: false, motivo: "No es una carpeta." }; } catch { return { ok: false, motivo: "La carpeta no existe o no se puede abrir." }; }
  const id = idDeRuta(ruta);
  if (c.ubicaciones.some((u) => u.id === id)) return { ok: false, motivo: "La ubicación ya está registrada." };
  const ubicacion: UbicacionAuditoria = { id, ruta, etiqueta: entrada.etiqueta ?? ruta, prioridad: entrada.prioridad ?? 10 + c.ubicaciones.length * 10, ...(entrada.raizUnidad ? { raizUnidad: entrada.raizUnidad } : {}), ...(entrada.soloLectura ? { soloLectura: true } : {}) };
  c.ubicaciones.push(ubicacion);
  return { ok: true, ubicacion };
}
