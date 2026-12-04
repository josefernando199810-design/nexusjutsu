// SERVICIO DE MODELOS MULTIDISCO: une el gestor de ubicaciones (ubicaciones.ts), el catálogo («recursos» de la pantalla Modelos) y
// las reglas de disponibilidad (estado-modelo.ts, desconexion.ts, descargas.ts, lora-base.ts, compartir-motores.ts) en un único objeto
// que cuelga de los Servicios de la aplicación (`s.modelosMultidisco`). Todo lo de E/S entra por parámetro (gestor, almacén, reloj).
//  - `resolverModelo(id)`: archivo a usar (copia disponible por prioridad; interno primero si es idéntico por hash).
//  - `guardia()`: GuardiaModelos para envolver ejecutores (trabajo con un modelo desconectado → «pendiente-validacion» con motivo).
//  - `sincronizarInventario()`: mientras un disco no está, sus modelos pasan a «faltante + desconectado» (así los selectores de
//    imagen/vídeo, que miran `inventory`, no los ofrecen ni se rompen) y vuelven a «instalado/verificado» al reconectar. No toca
//    `usage`, no borra nada y no marca nada como dañado.
//  - `comprobarAntesDeDescargar` / `bloqueoDescargas`: protección contra duplicados y descargas simultáneas.
// Dependencias: ./ubicaciones.ts y los módulos hermanos. Integración: lib/lab/app/servicios.ts (creación) y paginas/modelos.ts (pantalla).
import { conGuardiaDeModelos, clasificarFalloDeModelo, ErrorUbicacionDesconectada, idsDeParametros, mensajeDesconexion, type GuardiaModelos, type ResultadoGuardia } from "./desconexion.ts";
import { comprobarAntesDeDescargar, crearBloqueoDescargas, protegerDescarga, type ConsultaDescarga, type EntornoDescargas } from "./descargas.ts";
import { resolverModelo, verificarModelo, type EntornoResolucion, type RegistroModelo, type ResolucionModelo } from "./estado-modelo.ts";
import { vistaLoraBase, type RegistroLoraBase } from "./lora-base.ts";
import { crearVigilante, type AlmacenMin, type DepsVigilante, type EstadoUbicacion, type GestorUbicaciones, type UbicacionFila } from "./ubicaciones.ts";

export type RegistroCatalogo = RegistroModelo & RegistroLoraBase & {
  inventory?: string; inventarioMotivo?: string; inventarioAntes?: string | null; desconectado?: boolean; raiz?: string; mtimeMs?: number;
  [clave: string]: unknown;
};

export type DepsServicioModelos = {
  gestor: GestorUbicaciones;
  recursos: AlmacenMin<RegistroCatalogo>;
  vigilante?: Pick<DepsVigilante, "intervaloMs" | "programar" | "ahora">;
  /** Antigüedad máxima (ms) de un sondeo para fiarse de él antes de lanzar un trabajo (por defecto 0: siempre se vuelve a sondear). */
  frescuraMs?: number;
  /** Cabeza de la cola para el tipo (permite que `disponible()` sin argumentos dé el motivo del trabajo al que le toca). */
  trabajoEnTurno?: (tipo: string) => Promise<{ parametros: unknown } | null>;
};

export function crearServicioModelos(d: DepsServicioModelos) {
  const { gestor } = d;
  const bloqueoDescargas = crearBloqueoDescargas();
  const frescura = d.frescuraMs ?? 0; // antes de usar un modelo se vuelve a sondear (barato: stat + marcador); subir para ahorrar sondeos
  const plataforma = gestor.plataforma;

  async function sincronizarInventario(): Promise<{ marcados: number; restaurados: number }> {
    const ubics = new Map((await gestor.listar()).map((u) => [u.id, u]));
    let marcados = 0, restaurados = 0;
    for (const r of await d.recursos.list()) {
      if (!r.ubicacionId) continue;
      const u = ubics.get(r.ubicacionId);
      const est = gestor.ultimoEstado(r.ubicacionId);
      if (u && est === null) continue; // aún sin sondear: no se toca
      const fuera = !u || est!.estado !== "conectada";
      if (fuera && (r.inventory === "instalado" || r.inventory === "verificado")) {
        await d.recursos.update(r.id, { inventory: "faltante", desconectado: true, inventarioAntes: r.inventory, inventarioMotivo: u ? mensajeDisco(u, est) : "La ubicación se quitó del registro (los archivos siguen en el disco)." });
        marcados++;
      } else if (!fuera && r.desconectado === true) {
        await d.recursos.update(r.id, { inventory: r.inventory === "faltante" ? (r.inventarioAntes ?? "instalado") : r.inventory, desconectado: false, inventarioAntes: null, inventarioMotivo: "El disco volvió a conectarse." });
        restaurados++;
      }
    }
    return { marcados, restaurados };
  }
  const mensajeDisco = (u: UbicacionFila, e: EstadoUbicacion | null) => (e?.estado === "sin-permiso" ? `Sin permiso para leer el disco «${u.etiqueta}».` : `El disco «${u.etiqueta}» no está conectado.`);

  const vigilante = crearVigilante({
    comprobar: async () => { const r = await gestor.comprobar(); await sincronizarInventario(); return r; },
    ...(d.vigilante ?? {}),
  });

  async function entorno(opciones: { fresco?: boolean } = {}): Promise<EntornoResolucion & EntornoDescargas & { registros: RegistroCatalogo[] }> {
    if (opciones.fresco !== false) await vigilante.asegurarFresco(frescura);
    return { registros: await d.recursos.list(), ubicaciones: await gestor.listar(), estados: gestor.estados(), plataforma };
  }

  async function resolver(id: string): Promise<ResolucionModelo> { return resolverModelo(id, await entorno()); }

  async function comprobarModelos(ids: string[]): Promise<ResultadoGuardia> {
    const env = await entorno();
    const sustituciones = new Map<string, string>();
    const avisos: string[] = [];
    for (const id of ids) {
      if (!env.registros.some((r) => r.id === id)) continue; // un id fuera del catálogo lo trata el ejecutor
      const r = resolverModelo(id, env);
      if (r.ok) { if (r.esCopia) { sustituciones.set(id, r.registro.id); avisos.push(...r.avisos); } continue; }
      if (r.estado === "desconectado") {
        const nombre = env.registros.find((x) => x.id === id);
        return { ok: false, motivo: `${r.motivo} Modelo necesario: «${nombre?.nombreArchivo ?? nombre?.name ?? id}». Conéctalo y reintenta el trabajo.`, ubicacionId: r.ubicacionId, etiqueta: r.ubicacionEtiqueta };
      }
    }
    return { ok: true, sustituciones, avisos };
  }

  async function clasificarFallo(e: unknown, ids: string[]): Promise<ErrorUbicacionDesconectada | null> {
    const env = await entorno({ fresco: false });
    const usadas = new Map<string, UbicacionFila>();
    for (const id of ids) {
      const r = env.registros.find((x) => x.id === id);
      const u = r?.ubicacionId ? env.ubicaciones.find((x) => x.id === r.ubicacionId) : undefined;
      if (u) usadas.set(u.id, u);
    }
    // Sin ids (gancho global de comfy.ts, sin saber qué trabajo es): se miran todas las ubicaciones y un ENOENT solo cuenta si el
    // texto del error cita la ruta de una ubicación desconectada (si no, es un archivo realmente ausente).
    const general = ids.length === 0;
    const c = await clasificarFalloDeModelo(e, general ? env.ubicaciones : [...usadas.values()], (u) => gestor.sondear(u, false), { exigirRutaEnENOENT: general });
    if (c.clase !== "ubicacion-desconectada") return null;
    await vigilante.tick(); // refleja la desconexión en estados e inventario ya mismo
    return new ErrorUbicacionDesconectada(c.mensaje, { ubicacionId: c.ubicacionId, etiqueta: c.etiqueta, codigo: c.codigo });
  }

  const guardia = (aviso?: (t: string) => void): GuardiaModelos => ({
    idsDe: idsDeParametros, comprobar: comprobarModelos, clasificarFallo, ...(d.trabajoEnTurno ? { trabajoEnTurno: d.trabajoEnTurno } : {}), ...(aviso ? { aviso } : {}),
  });

  return {
    gestor, vigilante, bloqueoDescargas, entorno, resolverModelo: resolver, comprobarModelos, clasificarFallo, guardia, sincronizarInventario,
    /** Envuelve un ejecutor de la cola con la guardia de modelos (ver desconexion.ts). */
    envolver: <E extends Parameters<typeof conGuardiaDeModelos>[0]>(ej: E, tipo: string): E => conGuardiaDeModelos(ej, tipo, guardia()),
    comprobarAntesDeDescargar: async (c: ConsultaDescarga) => comprobarAntesDeDescargar(c, await entorno()),
    protegerDescarga: <T>(c: ConsultaDescarga, ejecutar: () => Promise<T>, o: { forzar?: boolean } = {}) =>
      protegerDescarga(c, { bloqueo: bloqueoDescargas, entorno: () => entorno(), ...(o.forzar ? { forzar: true } : {}) }, ejecutar),
    loraBase: async () => { const e = await entorno({ fresco: false }); return vistaLoraBase(e.registros, e.ubicaciones, e.estados); },
    /** Verificación profunda de un modelo del catálogo (cabecera, truncado y, con `conHash`, SHA-256). Devuelve el parche; NO lo aplica. */
    async verificar(id: string, o: { conHash?: boolean; signal?: AbortSignal } = {}) {
      const r = await d.recursos.get(id);
      if (!r) return null;
      const u = r.ubicacionId ? await gestor.obtener(r.ubicacionId) : null;
      if (!u) return null;
      return { registro: r, resultado: await verificarModelo(r, { ubicacion: u, fs: gestor.fs, plataforma, ...(o.conHash ? { conHash: true } : {}), ...(o.signal ? { signal: o.signal } : {}) }) };
    },
  };
}
export type ServicioModelos = ReturnType<typeof crearServicioModelos>;
