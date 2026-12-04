// DESCONEXIÓN DE DISCO durante o antes de un trabajo: clasificación de errores y guardia de modelos para los ejecutores.
//  - `codigoDeDisco(e)`: reconoce errores de disco/desconexión en errores de Node (e.code) y en textos de ComfyUI/Python
//    («[Errno 5] Input/output error», «FileNotFoundError», «[WinError 21]»…). Devuelve ENOENT/EIO/ENODEV/… o null.
//  - `clasificarFalloDeModelo`: ENOENT/EIO/ENODEV a mitad de ejecución NO es un fallo del modelo ni lo marca dañado: se vuelve a
//    sondear la ubicación de los modelos usados y, si alguna no está conectada, el error pasa a `ErrorUbicacionDesconectada`
//    («ubicación desconectada»). Si todas siguen conectadas, un ENOENT es un archivo realmente ausente (fallo normal).
//  - `conGuardiaDeModelos`: envuelve un Ejecutor de la cola (lib/lab/app/nucleo/trabajos.ts, tipado estructural) para que, ANTES de
//    lanzar el trabajo, sus modelos estén disponibles (con sustitución automática por una copia idéntica por hash) y, si no, el
//    trabajo quede «pendiente-validacion» con el motivo «el disco X no está conectado» en vez de un fallo genérico.
// LÍMITE (documentado): ComfyUI es quien lee los archivos; Nexusjutsu solo ve el texto del error que ComfyUI devuelve por HTTP/WS
// (execution_error) o fallos al subir/descargar; por eso la clasificación se apoya en el texto y en volver a sondear las unidades.
// Dependencias: solo tipos de ./ubicaciones.ts. Integración: lib/lab/app/servicios.ts (envoltura de ejecutores) y
// lib/lab/app/ejecutores/comfy.ts (`fijarClasificadorErrorDisco`). Por verificar: textos reales de ComfyUI en Windows con un SSD desconectado.
import type { EstadoUbicacion, UbicacionFila } from "./ubicaciones.ts";

const CODIGOS = ["ENOENT", "EIO", "ENODEV", "ENXIO", "ESTALE", "ENOTCONN", "EREMOTEIO", "ENOMEDIUM", "EHOSTDOWN"] as const;
export type CodigoDisco = (typeof CODIGOS)[number];
const RE_CODIGO = new RegExp(`\\b(${CODIGOS.join("|")})\\b`);
const ERRNO: Readonly<Record<number, CodigoDisco>> = { 2: "ENOENT", 5: "EIO", 6: "ENXIO", 19: "ENODEV", 116: "ESTALE", 107: "ENOTCONN", 121: "EREMOTEIO", 123: "ENOMEDIUM", 112: "EHOSTDOWN" };
// Windows (Python/ComfyUI): 2/3 archivo o ruta no encontrados, 21 dispositivo no listo, 1117 error de E/S del dispositivo, 1167 dispositivo no conectado.
const WINERROR: Readonly<Record<number, CodigoDisco>> = { 2: "ENOENT", 3: "ENOENT", 21: "ENODEV", 1117: "EIO", 1167: "ENODEV", 483: "EIO" };

export function codigoDeDisco(e: unknown): CodigoDisco | null {
  const c = (e as { code?: unknown } | null)?.code;
  if (typeof c === "string" && (CODIGOS as readonly string[]).includes(c)) return c as CodigoDisco;
  const texto = typeof e === "string" ? e : e instanceof Error ? `${e.message}\n${(e as { cause?: unknown }).cause instanceof Error ? ((e as { cause: Error }).cause.message) : ""}` : "";
  if (!texto) return null;
  const t = texto.slice(0, 20_000);
  const m1 = RE_CODIGO.exec(t);
  if (m1) return m1[1] as CodigoDisco;
  const m2 = /\[Errno (\d{1,3})\]/.exec(t);
  if (m2 && ERRNO[Number(m2[1])]) return ERRNO[Number(m2[1])];
  const m3 = /\[WinError (\d{1,5})\]/.exec(t);
  if (m3 && WINERROR[Number(m3[1])]) return WINERROR[Number(m3[1])];
  if (/FileNotFoundError|No such file or directory/.test(t)) return "ENOENT";
  if (/Input\/output error/i.test(t)) return "EIO";
  return null;
}

export class ErrorUbicacionDesconectada extends Error {
  tipo = "ubicacion-desconectada" as const;
  ubicacionId: string | null;
  etiqueta: string | null;
  codigo: CodigoDisco | null;
  constructor(mensaje: string, o: { ubicacionId: string | null; etiqueta: string | null; codigo: CodigoDisco | null }) {
    super(mensaje);
    this.name = "ErrorUbicacionDesconectada";
    this.ubicacionId = o.ubicacionId; this.etiqueta = o.etiqueta; this.codigo = o.codigo;
  }
}

export const mensajeDesconexion = (etiqueta: string | null, codigo: CodigoDisco | null): string =>
  `Ubicación desconectada: el disco «${etiqueta ?? "desconocido"}» no está conectado${codigo ? ` (error ${codigo})` : ""}. El modelo no está dañado: conecta el disco y reintenta el trabajo.`;

export type ClasificacionFallo =
  | { clase: "ubicacion-desconectada"; ubicacionId: string; etiqueta: string; codigo: CodigoDisco | null; mensaje: string }
  | { clase: "otro"; codigo: CodigoDisco | null; nota: string | null };

const unificar = (t: string) => t.replace(/\\+/g, "/").toLowerCase();
/** ¿El texto del error cita (en cualquier estilo de barras) la ruta de la ubicación? */
const citaRuta = (e: unknown, ruta: string): boolean => unificar(e instanceof Error ? e.message : String(e)).includes(unificar(ruta));

/**
 * ¿El error viene de una unidad que ya no está? `usadas` = ubicaciones de los modelos del trabajo; `sondear` las vuelve a comprobar
 * (barato: stat + marcador). Nunca marca nada como dañado.
 */
export async function clasificarFalloDeModelo(e: unknown, usadas: readonly UbicacionFila[], sondear: (u: UbicacionFila) => Promise<EstadoUbicacion>, o: { exigirRutaEnENOENT?: boolean } = {}): Promise<ClasificacionFallo> {
  if (e instanceof ErrorUbicacionDesconectada) return { clase: "ubicacion-desconectada", ubicacionId: e.ubicacionId ?? "", etiqueta: e.etiqueta ?? "", codigo: e.codigo, mensaje: e.message };
  const codigo = codigoDeDisco(e);
  if (!codigo) return { clase: "otro", codigo: null, nota: null };
  for (const u of usadas) {
    let est: EstadoUbicacion;
    try { est = await sondear(u); } catch { continue; }
    if (est.estado !== "conectada" && o.exigirRutaEnENOENT === true && codigo === "ENOENT" && !citaRuta(e, u.ruta)) continue;
    if (est.estado !== "conectada") return { clase: "ubicacion-desconectada", ubicacionId: u.id, etiqueta: u.etiqueta, codigo, mensaje: mensajeDesconexion(u.etiqueta, codigo) };
  }
  return { clase: "otro", codigo, nota: codigo === "ENOENT" ? "El archivo no existe aunque los discos siguen conectados." : "Error de lectura con los discos conectados: puede ser un fallo del hardware; el modelo no se marca como dañado." };
}

// ---------- Guardia de modelos para ejecutores ----------
const CLAVES_ID = ["modeloId", "checkpointId", "vaeId", "controlnetId", "modeloBaseId"] as const;
const RE_ID = /^[\w.@-]{1,128}$/;
const esObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Ids de modelos citados en los parámetros de un trabajo (claves conocidas y `loras[].id`); acotado y sin recorrer estructuras ajenas. */
export function idsDeParametros(p: unknown): string[] {
  const out = new Set<string>();
  if (!esObj(p)) return [];
  for (const k of CLAVES_ID) { const v = p[k]; if (typeof v === "string" && RE_ID.test(v)) out.add(v); }
  for (const k of ["loras", "modelos"]) {
    const a = p[k];
    if (Array.isArray(a)) for (const x of a.slice(0, 50)) {
      if (typeof x === "string" && RE_ID.test(x)) out.add(x);
      else if (esObj(x) && typeof x.id === "string" && RE_ID.test(x.id)) out.add(x.id);
    }
  }
  return [...out];
}
/** Copia de los parámetros con los ids sustituidos (misma lista de claves que `idsDeParametros`). */
export function reemplazarIds(p: unknown, mapa: ReadonlyMap<string, string>): unknown {
  if (!esObj(p) || mapa.size === 0) return p;
  const c: Record<string, unknown> = { ...p };
  for (const k of CLAVES_ID) { const v = c[k]; if (typeof v === "string" && mapa.has(v)) c[k] = mapa.get(v); }
  for (const k of ["loras", "modelos"]) {
    const a = c[k];
    if (Array.isArray(a)) c[k] = a.map((x) => (typeof x === "string" ? (mapa.get(x) ?? x) : esObj(x) && typeof x.id === "string" && mapa.has(x.id) ? { ...x, id: mapa.get(x.id) } : x));
  }
  return c;
}

export type ResultadoGuardia =
  | { ok: true; sustituciones: Map<string, string>; avisos: string[] }
  | { ok: false; motivo: string; ubicacionId: string | null; etiqueta: string | null };

export type GuardiaModelos = {
  idsDe?: (parametros: unknown) => string[];
  /** Disponibilidad de los modelos con sustitución por copias idénticas; ok:false = pendiente con motivo. */
  comprobar: (ids: string[]) => Promise<ResultadoGuardia>;
  /** Clasificación de un fallo a mitad de ejecución (null = no es de disco). */
  clasificarFallo: (e: unknown, ids: string[]) => Promise<ErrorUbicacionDesconectada | null>;
  /** Aviso opcional (p. ej. «se usa la copia interna») para mostrarlo en el progreso del trabajo. */
  aviso?: (texto: string) => void;
};

type EjecutorEstructural = { disponible(...args: never[]): Promise<string | null>; ejecutar(t: never, c: never): Promise<unknown> };

/**
 * Envuelve un ejecutor: `disponible(t)` añade, SOLO con un trabajo, el motivo «el disco X no está conectado» (→ pendiente-validacion en la cola; sin trabajo no revela nada) y
 * `ejecutar` (1) comprueba otra vez y sustituye por copias idénticas, (2) clasifica errores de disco como «ubicación desconectada».
 * Si el ejecutor no cita modelos por id, no cambia nada.
 */
export function conGuardiaDeModelos<E extends EjecutorEstructural>(ej: E, _tipo: string, g: GuardiaModelos): E {
  const idsDe = g.idsDe ?? idsDeParametros;
  const base = ej as unknown as { disponible(...a: unknown[]): Promise<string | null>; ejecutar(t: { parametros: unknown }, c: unknown): Promise<unknown> };
  const envuelto = {
    ...ej,
    async disponible(...args: unknown[]): Promise<string | null> {
      const motivo = await base.disponible(...args);
      if (motivo) return motivo;
      // Sin trabajo (`disponible()` de la pantalla /cola, /recursos o Motion, visible para cualquier usuario) NO se mira la cola de
      // otros: el motivo con el disco y el modelo de un trabajo ajeno solo se calcula por trabajo, para su dueño (la cola pasa `t`).
      const t = (args[0] as { parametros: unknown } | undefined) ?? null;
      if (!t) return null;
      const ids = idsDe(t.parametros);
      if (!ids.length) return null;
      const r = await g.comprobar(ids);
      return r.ok ? null : r.motivo;
    },
    async ejecutar(t: { parametros: unknown }, c: unknown): Promise<unknown> {
      const ids = idsDe(t.parametros);
      let trabajo = t;
      if (ids.length) {
        const r = await g.comprobar(ids);
        if (!r.ok) throw new ErrorUbicacionDesconectada(r.motivo.startsWith("Ubicación desconectada") ? r.motivo : `Ubicación desconectada: ${r.motivo}`, { ubicacionId: r.ubicacionId, etiqueta: r.etiqueta, codigo: null });
        for (const a of r.avisos) g.aviso?.(a);
        if (r.sustituciones.size) trabajo = { ...t, parametros: reemplazarIds(t.parametros, r.sustituciones) };
      }
      try { return await base.ejecutar(trabajo, c); }
      catch (e) {
        const cl = ids.length ? await g.clasificarFallo(e, ids).catch(() => null) : null;
        if (cl) throw cl;
        throw e;
      }
    },
  };
  return envuelto as unknown as E;
}
