// ESTADO DE UN MODELO respecto a su ubicación y su integridad, y RESOLUCIÓN de un modelo a un archivo concreto:
//  - disponible: la ubicación está conectada y el archivo coincide con lo registrado (hash conocido).
//  - desconectado: su ubicación no está (desconectada, sin permiso o quitada del registro). Nunca se marca como «faltante» ni se borra.
//  - pendiente-de-verificar: nuevo, o cambió tamaño/fecha sin hash recalculado, o formato rechazado por inseguro.
//  - danado: hash distinto del registrado, cabecera ilegible o archivo truncado (se comprueba con `verificarModelo`).
//  - faltante: la ubicación está conectada pero el archivo ya no está (estado heredado de T8: «faltante»).
// `estadoDeRegistro` es PURO (sin E/S: sirve para listas grandes); `verificarModelo` hace la comprobación profunda y NO escribe
// nada ni marca daños por errores de lectura transitorios (un ENOENT/EIO/ENODEV se informa como desconexión, no como daño).
// `resolverModelo` elige la copia disponible: por prioridad de ubicación (interna antes que externa a igualdad) entre el propio
// registro y las copias IDÉNTICAS por SHA-256 (mismo hash y tamaño). Sin hash no hay copia equivalente: no se adivina.
// Dependencias: ./ubicaciones.ts, ./cabeceras.ts, ./hash.ts. Integración: lib/lab/app/paginas/modelos.ts (tabla «recursos»).
import { stat } from "node:fs/promises";
import { leerCabecera, type LecturaCabecera } from "./cabeceras.ts";
import { sha256Archivo } from "./hash.ts";
import { moduloRuta, ORDEN_TIPO, resolverDentroDeUbicacion, type EstadoUbicacion, type SistemaArchivos, type UbicacionFila } from "./ubicaciones.ts";
import { codigoDeDisco } from "./desconexion.ts";

export type EstadoModelo = "disponible" | "desconectado" | "pendiente-de-verificar" | "danado" | "faltante";
export const ETIQUETA_ESTADO_MODELO: Readonly<Record<EstadoModelo, string>> = {
  disponible: "Disponible", desconectado: "Desconectado", "pendiente-de-verificar": "Pendiente de verificar", danado: "Dañado", faltante: "Faltante",
};

/** Lo mínimo que se necesita de un registro del catálogo (la tabla «recursos» de modelos.ts lo cumple). */
export type RegistroModelo = {
  id: string;
  name?: string;
  nombreArchivo?: string;
  ubicacionId?: string | null;
  rutaRelativa?: string;
  physicalPath?: string | null;
  sizeBytes: number;
  mtimeMs?: number;
  sha256Calculado?: string | null;
  /** Hash publicado por el autor (lo pega el usuario). */
  sha256?: string | null;
  rechazado?: string | null;
  /** Motivo de daño detectado por una verificación profunda; null = sin daño conocido. */
  danado?: string | null;
  inventory?: string;
};

export type VistaEstado = { estado: EstadoModelo; motivo: string | null };

const motivoDesconexion = (u: UbicacionFila | undefined, e: EstadoUbicacion | undefined): string => {
  if (!u) return "La ubicación de este modelo se quitó del registro (los archivos siguen en el disco).";
  if (e?.estado === "sin-permiso") return `Sin permiso para leer el disco «${u.etiqueta}».`;
  return `El disco «${u.etiqueta}» no está conectado.`;
};

/**
 * Estado sin tocar el disco. `ubicacion` es la ubicación registrada (undefined si la quitaron) y `estadoUbicacion` su último sondeo
 * (undefined = aún sin comprobar → se asume conectada para no marcar desconectado por falta de datos). Los registros SIN
 * `ubicacionId` (carpetas heredadas de T8) no se consideran desconectables.
 */
export function estadoDeRegistro(r: RegistroModelo, ubicacion?: UbicacionFila, estadoUbicacion?: EstadoUbicacion): VistaEstado {
  if (r.ubicacionId) {
    if (!ubicacion || (estadoUbicacion && estadoUbicacion.estado !== "conectada")) return { estado: "desconectado", motivo: motivoDesconexion(ubicacion, estadoUbicacion) };
  }
  if (r.danado) return { estado: "danado", motivo: r.danado };
  if (r.rechazado) {
    if (/Cabecera no válida|truncad/i.test(r.rechazado)) return { estado: "danado", motivo: r.rechazado };
    return { estado: "pendiente-de-verificar", motivo: r.rechazado };
  }
  if (r.sha256 && r.sha256Calculado && r.sha256.toLowerCase() !== r.sha256Calculado.toLowerCase()) {
    return { estado: "danado", motivo: "El SHA-256 calculado no coincide con el hash esperado registrado." };
  }
  if (r.inventory === "faltante" && !(r as { desconectado?: boolean }).desconectado) return { estado: "faltante", motivo: "El archivo ya no está en la ubicación." };
  if (!r.sha256Calculado) return { estado: "pendiente-de-verificar", motivo: "Aún no se ha calculado su SHA-256." };
  return { estado: "disponible", motivo: null };
}

export type DepsVerificar = {
  ubicacion: UbicacionFila;
  fs: Pick<SistemaArchivos, "realpath">;
  plataforma?: NodeJS.Platform;
  /** Calcular el SHA-256 completo (lento en archivos grandes). Por defecto no: solo cabecera, tamaño y fecha. */
  conHash?: boolean;
  signal?: AbortSignal;
  leerCabecera?: (ruta: string) => Promise<LecturaCabecera>;
  sha256?: (ruta: string, signal?: AbortSignal) => Promise<string>;
  /** stat inyectable (pruebas): tamaño y fecha reales del archivo. */
  stat?: (ruta: string) => Promise<{ size: number; mtimeMs: number }>;
};
export type ResultadoVerificacion = VistaEstado & {
  /** Cambios que la pantalla puede guardar en el registro (nunca se aplican solos). */
  parche: { sizeBytes?: number; mtimeMs?: number; danado: string | null; sha256Calculado?: string };
  /** true si el error fue de disco/desconexión (ENOENT/EIO/ENODEV…) y no del archivo. */
  desconexion: boolean;
};

const EXT_CON_CABECERA = /\.(safetensors|sft|gguf)$/i;

export async function verificarModelo(r: RegistroModelo, d: DepsVerificar): Promise<ResultadoVerificacion> {
  const plataforma = d.plataforma ?? process.platform;
  const dano = (motivo: string, extra: Partial<ResultadoVerificacion["parche"]> = {}): ResultadoVerificacion => ({ estado: "danado", motivo, parche: { danado: motivo, ...extra }, desconexion: false });
  if (!r.rutaRelativa) return { estado: "pendiente-de-verificar", motivo: "El registro no tiene ruta relativa a una ubicación (vuelve a escanear).", parche: { danado: r.danado ?? null }, desconexion: false };
  const res = await resolverDentroDeUbicacion(d.ubicacion, r.rutaRelativa, d.fs, plataforma);
  if (!res.ok) return { estado: "faltante", motivo: res.motivo, parche: { danado: r.danado ?? null }, desconexion: false };
  let st: { size: number; mtimeMs: number };
  try { st = await (d.stat ?? ((p: string) => stat(p)))(res.real); }
  catch (e) {
    const c = codigoDeDisco(e);
    // Un error de E/S o de dispositivo NO es daño del modelo: la unidad pudo desconectarse.
    return { estado: c === "ENOENT" ? "faltante" : "desconectado", motivo: c === "ENOENT" ? "El archivo ya no está en la ubicación." : `Error de disco al leer el archivo (${c ?? "desconocido"}): no se marca como dañado.`, parche: { danado: r.danado ?? null }, desconexion: c !== "ENOENT" && c !== null };
  }
  const cambiado = st.size !== r.sizeBytes || (r.mtimeMs !== undefined && Math.trunc(st.mtimeMs) !== Math.trunc(r.mtimeMs));
  if (EXT_CON_CABECERA.test(res.real)) {
    const lectura = await (d.leerCabecera ?? ((p: string) => leerCabecera(p)))(res.real);
    if (lectura.formato === "invalido" || lectura.formato === "desconocido") {
      // «No se pudo abrir» por un error de E/S no es daño: se distingue por el mensaje del sistema.
      if (/No se pudo abrir el archivo: .*(EIO|ENODEV|ENXIO|ESTALE)/.test(lectura.error)) return { estado: "desconectado", motivo: `Error de disco al abrir el archivo: ${lectura.error}`, parche: { danado: r.danado ?? null }, desconexion: true };
      return dano(`Cabecera ilegible o archivo truncado: ${lectura.error}`, { sizeBytes: st.size, mtimeMs: st.mtimeMs });
    }
  }
  if (d.conHash) {
    let h: string;
    try { h = await (d.sha256 ?? ((p: string, s?: AbortSignal) => sha256Archivo(p, { signal: s })))(res.real, d.signal); }
    catch (e) {
      const c = codigoDeDisco(e);
      return { estado: "desconectado", motivo: `No se pudo leer el archivo para calcular el hash (${c ?? (e as Error).message}); no se marca como dañado.`, parche: { danado: r.danado ?? null }, desconexion: c !== null };
    }
    const esperado = (r.sha256Calculado && !cambiado ? r.sha256Calculado : r.sha256) ?? null;
    if (esperado && esperado.toLowerCase() !== h.toLowerCase()) return dano("El SHA-256 actual no coincide con el registrado: el archivo cambió o está corrupto.", { sizeBytes: st.size, mtimeMs: st.mtimeMs, sha256Calculado: h });
    return { estado: "disponible", motivo: null, parche: { danado: null, sizeBytes: st.size, mtimeMs: st.mtimeMs, sha256Calculado: h }, desconexion: false };
  }
  if (cambiado) return { estado: "pendiente-de-verificar", motivo: "Cambió el tamaño o la fecha desde el último escaneo; falta recalcular el SHA-256.", parche: { danado: null, sizeBytes: st.size, mtimeMs: st.mtimeMs }, desconexion: false };
  if (!r.sha256Calculado) return { estado: "pendiente-de-verificar", motivo: "Aún no se ha calculado su SHA-256.", parche: { danado: null }, desconexion: false };
  return { estado: "disponible", motivo: null, parche: { danado: null }, desconexion: false };
}

// ---------- Resolución ----------
export type ResolucionModelo =
  | { ok: true; registro: RegistroModelo; ubicacion: UbicacionFila | null; rutaAbsoluta: string; esCopia: boolean; estado: EstadoModelo; avisos: string[] }
  | { ok: false; motivo: string; ubicacionId: string | null; ubicacionEtiqueta: string | null; estado: EstadoModelo | null; copiasNoDisponibles: string[] };

export type EntornoResolucion = {
  registros: readonly RegistroModelo[];
  ubicaciones: readonly UbicacionFila[];
  estados: ReadonlyMap<string, EstadoUbicacion>;
  plataforma?: NodeJS.Platform;
};
const usable = (e: EstadoModelo) => e === "disponible" || e === "pendiente-de-verificar";

export function rutaAbsolutaDe(r: RegistroModelo, u: UbicacionFila | undefined, plataforma: NodeJS.Platform = process.platform): string | null {
  if (u && r.rutaRelativa) return moduloRuta(plataforma).join(u.ruta, r.rutaRelativa);
  return r.physicalPath ?? null;
}

/**
 * `resolverModelo(id)`: archivo a usar para ese modelo. Entre el propio registro y sus copias idénticas por SHA-256 elige la
 * copia utilizable de menor prioridad (a igualdad, interna antes que externa y que en evaluación; luego el propio registro).
 * Si ninguna sirve, devuelve el motivo en español («el disco X no está conectado») para dejar el trabajo pendiente, no fallido.
 */
export function resolverModelo(id: string, env: EntornoResolucion): ResolucionModelo {
  const plataforma = env.plataforma ?? process.platform;
  const original = env.registros.find((r) => r.id === id);
  if (!original) return { ok: false, motivo: "El modelo no está en el catálogo.", ubicacionId: null, ubicacionEtiqueta: null, estado: null, copiasNoDisponibles: [] };
  const porId = new Map(env.ubicaciones.map((u) => [u.id, u]));
  const copias = original.sha256Calculado
    ? env.registros.filter((r) => r.id !== id && r.sha256Calculado === original.sha256Calculado && r.sizeBytes === original.sizeBytes && !r.rechazado)
    : [];
  type Cand = { r: RegistroModelo; u: UbicacionFila | undefined; est: VistaEstado };
  const evaluar = (r: RegistroModelo): Cand => {
    const u = r.ubicacionId ? porId.get(r.ubicacionId) : undefined;
    return { r, u, est: estadoDeRegistro(r, u, r.ubicacionId ? env.estados.get(r.ubicacionId) : undefined) };
  };
  const cands = [original, ...copias].map(evaluar);
  const orden = (c: Cand): [number, number, number] => [c.u?.prioridad ?? 50, c.u ? ORDEN_TIPO[c.u.tipo] : 0, c.r.id === id ? 0 : 1];
  const utilizables = cands.filter((c) => usable(c.est.estado)).sort((a, b) => { const x = orden(a), y = orden(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; });
  const orig = cands[0];
  if (!utilizables.length) {
    const disco = orig.u?.etiqueta ?? null;
    const motivo = orig.est.estado === "desconectado" ? (orig.est.motivo ?? "Su ubicación no está conectada.")
      : orig.est.estado === "danado" ? `El modelo está dañado: ${orig.est.motivo}` : orig.est.estado === "faltante" ? "El archivo ya no está en su ubicación." : (orig.est.motivo ?? "El modelo no está disponible.");
    return { ok: false, motivo, ubicacionId: orig.r.ubicacionId ?? null, ubicacionEtiqueta: disco, estado: orig.est.estado, copiasNoDisponibles: cands.slice(1).map((c) => `${c.u?.etiqueta ?? "sin ubicación"}: ${c.est.estado}`) };
  }
  const el = utilizables[0];
  const ruta = rutaAbsolutaDe(el.r, el.u, plataforma);
  if (!ruta) return { ok: false, motivo: "El registro no tiene una ruta utilizable (vuelve a escanear).", ubicacionId: el.r.ubicacionId ?? null, ubicacionEtiqueta: el.u?.etiqueta ?? null, estado: el.est.estado, copiasNoDisponibles: [] };
  const avisos: string[] = [];
  const esCopia = el.r.id !== id;
  if (esCopia) {
    avisos.push(orig.est.estado === "desconectado"
      ? `Se usa la copia idéntica (mismo SHA-256) de «${el.u?.etiqueta ?? "otra ubicación"}» porque ${orig.u ? `el disco «${orig.u.etiqueta}» no está disponible` : "la ubicación original no está registrada"}.`
      : `Se usa la copia idéntica (mismo SHA-256) de «${el.u?.etiqueta ?? "otra ubicación"}» por su mayor prioridad.`);
  }
  if (el.est.estado === "pendiente-de-verificar") avisos.push("El archivo aún no está verificado por hash.");
  return { ok: true, registro: el.r, ubicacion: el.u ?? null, rutaAbsoluta: ruta, esCopia, estado: el.est.estado, avisos };
}
