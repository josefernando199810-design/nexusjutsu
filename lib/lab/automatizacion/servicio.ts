// Carpetas vigiladas — servicio: reglas persistidas (almacén común), permisos por dueño, entrada de cada archivo y vigilante.
// Tablas (JSON atómico en `<datos>/tablas/`): `reglas-carpetas`, `eventos-carpetas`, `procesados-carpetas`, `raices-carpetas` (raíces que la
// administración permite a los invitados). Cada regla es de su dueño: lo ajeno es «no encontrado», también para la administración.
// Entrada del trabajo: el archivo se COPIA a `<datos>/carpetas-vigiladas/entradas/<dueño>/<id>.<ext>` (el original no se toca hasta el
// movimiento opcional al terminar) y, si es imagen/vídeo/audio de hasta 50 MB, se registra como SUBIDA del dueño (nucleo/subidas.ts) y se pasa
// su `subidaId`. El trabajo recibe `parametros.entrada = { origen, reglaId, nombre, ext, bytes, sha256, subidaId? | archivoId? }`.
// Quién la consume: `motion-flujo` (nodos «Archivo de entrada: vídeo/imagen/audio») y `editar-video` (archivo de origen); ver entradas.ts
// (`resolverRutaEntrada` comprueba dueño, área y sha256). Los demás tipos de trabajo del núcleo no leen archivos: la regla no puede elegirlos.
// Antes de importar: sin compañeros temporales, apertura comprobada y, en vídeo/audio, ffprobe debe leer el contenedor (vigilante.ts).
// Eliminar una regla NUNCA toca los archivos de la carpeta vigilada.
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Almacen, Fila } from "../app/nucleo/almacen.ts";
import type { Subidas } from "../app/nucleo/subidas.ts";
import { detectarFormato, MAX_SUBIDA_BYTES } from "../app/nucleo/subidas.ts";
import type { Actor, TrabajoFila } from "../app/nucleo/trabajos.ts";
import type { Usuario } from "../app/nucleo/sesion.ts";
import { validarListaRaices } from "../modelos/raices.ts";
import { copiarConHash, extensionDe, validarContenedorMedio } from "./ficheros.ts";
import { admiteEntrada, ADMITE_ENTRADA, dirEntradasDe, EXTENSIONES_MEDIO } from "./entradas.ts";
import { areaDeUsuario, resolverCarpeta, type ResultadoCarpeta } from "./permisos.ts";
import { leerValoresRegla, MAX_REGLAS_POR_USUARIO, type EventoCarpeta, type ProcesadoCarpeta, type ReglaCarpeta } from "./reglas.ts";
import { crearVigilante, type OpcionesVigilante, type Vigilante } from "./vigilante.ts";

/** Debe coincidir con TIPO_FLUJO de app/ejecutores/motion-flujo.ts (una prueba lo comprueba). */
export const TIPO_TRABAJO_FLUJO = "motion-flujo";
export const MAX_SUBIDA_AUTOMATICA = 50 * 1024 * 1024;
export type RaicesCarpetasFila = { id: string; rutas: string[]; actualizadoEn: string };

export class ErrorCarpetas extends Error {
  codigo: "no_encontrado" | "invalido" | "prohibido";
  constructor(codigo: ErrorCarpetas["codigo"], mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorCarpetas"; }
}

export type DepsServicioCarpetas = {
  datos: string;
  tabla: <T extends Fila>(nombre: string) => Almacen<T>;
  sesiones: { obtener(id: string): Promise<Usuario | null> };
  subidas: Subidas;
  trabajos: { encolar(a: Actor, d: { tipo: string; titulo: string; parametros: unknown }): Promise<TrabajoFila>; obtener(a: Actor, id: string): Promise<TrabajoFila> };
  /** Tipos de trabajo existentes (para validar reglas); null = no validar. */
  tiposTrabajo: () => string[] | null;
  opciones?: Partial<OpcionesVigilante>;
  /** Validación de vídeo/audio antes de encolar (por defecto ffprobe, `validarContenedorMedio`); inyectable en pruebas. */
  validarArchivo?: (ruta: string, nombre: string) => Promise<{ ok: true } | { ok: false; motivo: string }>;
};

export function crearServicioCarpetas(deps: DepsServicioCarpetas) {
  const reglas = deps.tabla<ReglaCarpeta>("reglas-carpetas");
  const eventos = deps.tabla<EventoCarpeta>("eventos-carpetas");
  const procesados = deps.tabla<ProcesadoCarpeta>("procesados-carpetas");
  const raicesTabla = deps.tabla<RaicesCarpetasFila>("raices-carpetas");
  const flujos = deps.tabla<{ id: string; ownerId: string; nombre: string; json: string; actualizadoEn: string }>("flujos-motion");
  const ahoraIso = () => new Date().toISOString();
  const dirEntradas = (owner: string) => dirEntradasDe(deps.datos, owner);

  async function raicesInvitados(): Promise<string[]> { return (await raicesTabla.get("general"))?.rutas ?? []; }
  async function guardarRaicesInvitados(admin: Usuario, texto: string): Promise<{ guardadas: number; errores: string[] }> {
    if (admin.rol !== "admin") throw new ErrorCarpetas("prohibido", "Solo la administración define las carpetas permitidas.");
    const { validas, errores } = await validarListaRaices(texto);
    const fila: RaicesCarpetasFila = { id: "general", rutas: validas, actualizadoEn: ahoraIso() };
    if (await raicesTabla.get("general")) await raicesTabla.update("general", fila); else await raicesTabla.insert(fila);
    return { guardadas: validas.length, errores };
  }
  async function carpetaPermitida(u: { id: string; rol: string }, ruta: string): Promise<ResultadoCarpeta> {
    return resolverCarpeta(ruta, { esAdmin: u.rol === "admin", raicesInvitado: await raicesInvitados(), area: areaDeUsuario(deps.datos, u.id) });
  }
  async function actorDe(ownerId: string): Promise<Actor> {
    const u = await deps.sesiones.obtener(ownerId);
    if (!u || !u.activo) throw new Error("El dueño de la regla ya no existe o está desactivado.");
    return { id: u.id, rol: u.rol };
  }

  const vigilante: Vigilante = crearVigilante({
    reglas, eventos, procesados,
    async permitir(r) {
      const u = await deps.sesiones.obtener(r.ownerId);
      if (!u || !u.activo) return { ok: false, motivo: "El dueño de la regla ya no existe o está desactivado." };
      return carpetaPermitida(u, r.carpeta);
    },
    async validarArchivo(_r, ruta, nombre) { return (deps.validarArchivo ?? validarContenedorMedio)(ruta, nombre); },
    async importar(r, ruta, nombre) {
      const dir = dirEntradas(r.ownerId);
      await mkdir(dir, { recursive: true });
      const id = randomUUID();
      const tmp = join(dir, `${id}.tmp`);
      const copia = await copiarConHash(ruta, tmp, r.maxBytes);
      const ext = extensionDe(nombre).slice(1);
      const base = { origen: "carpeta-vigilada", reglaId: r.id, nombre: nombre.slice(0, 120), ext, bytes: copia.bytes, sha256: copia.sha256 };
      try {
        const medios = copia.bytes <= Math.min(MAX_SUBIDA_AUTOMATICA, MAX_SUBIDA_BYTES) && detectarFormato(copia.cabecera);
        if (medios) {
          const fila = await deps.subidas.guardar({ id: r.ownerId }, nombre, await readFile(tmp));
          await rm(tmp, { force: true });
          return { sha256: copia.sha256, entrada: { ...base, subidaId: fila.id, tipo: fila.tipo } };
        }
      } catch { /* no es medio admitido o no cabe como subida: se queda como copia simple */ }
      await rename(tmp, join(dir, `${id}.${ext}`));
      return { sha256: copia.sha256, entrada: { ...base, archivoId: id } };
    },
    async descartar(r, entrada) {
      if (typeof entrada.subidaId === "string") await deps.subidas.borrar({ id: r.ownerId, rol: "guest" }, entrada.subidaId).catch(() => undefined);
      else if (typeof entrada.archivoId === "string") await rm(join(dirEntradas(r.ownerId), `${entrada.archivoId}.${String(entrada.ext)}`), { force: true });
    },
    async encolar(r, entrada, nombre) {
      const actor = await actorDe(r.ownerId);
      const tipo = r.flujoId ? TIPO_TRABAJO_FLUJO : r.tipoTrabajo!;
      const parametros = r.flujoId ? { flujoId: r.flujoId, entrada } : { ...r.parametros, entrada };
      const t = await deps.trabajos.encolar(actor, { tipo, titulo: `Carpeta «${r.nombre}»: ${nombre}`.slice(0, 120), parametros });
      return { trabajoId: t.id };
    },
    async estadoTrabajo(r, trabajoId) {
      const t = await deps.trabajos.obtener(await actorDe(r.ownerId), trabajoId);
      if (t.estado === "completado") return { estado: "completado" };
      if (t.estado === "fallido" || t.estado === "cancelado") return { estado: "fallido", mensaje: t.mensaje ?? t.estado };
      return { estado: "en-curso" };
    },
  }, deps.opciones);

  async function propia(u: { id: string }, id: string): Promise<ReglaCarpeta> {
    const r = await reglas.get(String(id));
    if (!r || r.ownerId !== u.id) throw new ErrorCarpetas("no_encontrado", "Regla no encontrada.");
    return r;
  }
  async function validarFormulario(u: Usuario, f: URLSearchParams) {
    const v = leerValoresRegla(f, deps.tiposTrabajo());
    if (!v.ok) throw new ErrorCarpetas("invalido", v.errores.join(" "));
    const val = v.valores;
    const c = await carpetaPermitida(u, val.carpeta);
    if (!c.ok) throw new ErrorCarpetas("invalido", c.motivo);
    if (val.tipoTrabajo) {
      if (!admiteEntrada(val.tipoTrabajo)) throw new ErrorCarpetas("invalido", `«${val.tipoTrabajo}» no usa ningún archivo de entrada: no puede elegirse en una regla de carpeta. Elige «editar-video» o un flujo.`);
      const medios = Object.hasOwn(ADMITE_ENTRADA, val.tipoTrabajo) ? ADMITE_ENTRADA[val.tipoTrabajo] : null;
      if (medios) {
        const validas = medios.flatMap((m) => EXTENSIONES_MEDIO[m].map((e) => `.${e}`));
        const malas = val.extensiones.filter((e) => !validas.includes(e));
        if (malas.length) throw new ErrorCarpetas("invalido", `«${val.tipoTrabajo}» solo recibe ${medios.join("/")}: quita ${malas.join(", ")}.`);
      }
    }
    if (val.flujoId) {
      const fl = await flujos.get(val.flujoId);
      if (!fl || fl.ownerId !== u.id) throw new ErrorCarpetas("invalido", "El flujo elegido no existe entre los tuyos.");
    }
    return { ...val, carpeta: c.real };
  }
  const refrescar = () => { void vigilante.tick().catch(() => undefined); };

  return {
    vigilante, reglas, eventos, procesados,
    raicesInvitados, guardarRaicesInvitados, carpetaPermitida,
    areaDe: (u: { id: string }) => areaDeUsuario(deps.datos, u.id),
    async asegurarArea(u: { id: string }): Promise<string> { const a = areaDeUsuario(deps.datos, u.id); await mkdir(a, { recursive: true }); return a; },
    async listar(u: { id: string }): Promise<ReglaCarpeta[]> { return (await reglas.list()).filter((r) => r.ownerId === u.id).sort((a, b) => a.creadaEn.localeCompare(b.creadaEn)); },
    obtener: propia,
    async eventosDe(u: { id: string }, reglaId: string, n = 30): Promise<EventoCarpeta[]> {
      await propia(u, reglaId);
      return (await eventos.list()).filter((e) => e.reglaId === reglaId).sort((a, b) => b.en.localeCompare(a.en) || b.id.localeCompare(a.id)).slice(0, n);
    },
    /** Tipos de trabajo que la pantalla ofrece: los que existen y SÍ usan el archivo de entrada. */
    tiposConEntrada(): string[] { return (deps.tiposTrabajo() ?? []).filter(admiteEntrada); },
    async flujosDe(u: { id: string }) { return (await flujos.list()).filter((f) => f.ownerId === u.id).map((f) => ({ id: f.id, nombre: f.nombre })); },
    async crear(u: Usuario, f: URLSearchParams): Promise<ReglaCarpeta> {
      if ((await reglas.list()).filter((r) => r.ownerId === u.id).length >= MAX_REGLAS_POR_USUARIO) throw new ErrorCarpetas("invalido", `Ya tienes ${MAX_REGLAS_POR_USUARIO} reglas; elimina alguna.`);
      const val = await validarFormulario(u, f);
      const r = await reglas.insert({ id: `r-${Date.now().toString(36)}-${randomUUID().slice(0, 6)}`, ownerId: u.id, ...val, creadaEn: ahoraIso(), actualizadaEn: ahoraIso() });
      refrescar();
      return r;
    },
    async editar(u: Usuario, id: string, f: URLSearchParams): Promise<ReglaCarpeta> {
      const previa = await propia(u, id);
      const val = await validarFormulario(u, f);
      const r = (await reglas.update(previa.id, { ...val, actualizadaEn: ahoraIso() }))!;
      if (val.carpeta !== previa.carpeta) await vigilante.olvidar(previa.id);
      refrescar();
      return r;
    },
    async activar(u: { id: string }, id: string, activa: boolean): Promise<ReglaCarpeta> {
      const previa = await propia(u, id);
      const r = (await reglas.update(previa.id, { activa, actualizadaEn: ahoraIso() }))!;
      refrescar();
      return r;
    },
    /** Elimina la regla y su historial. NUNCA borra ni mueve archivos de la carpeta vigilada ni las entradas ya encoladas. */
    async eliminar(u: { id: string }, id: string): Promise<void> {
      const r = await propia(u, id);
      await reglas.remove(r.id);
      await vigilante.olvidar(r.id, true);
      await borrarHistorial(r.id);
    },
    /** Baja de usuario: sus reglas y su historial (los archivos de sus carpetas no se tocan). */
    async eliminarDeUsuario(ownerId: string): Promise<number> {
      const suyas = (await reglas.list()).filter((r) => r.ownerId === ownerId);
      for (const r of suyas) { await reglas.remove(r.id); await vigilante.olvidar(r.id, true); await borrarHistorial(r.id); }
      await rm(dirEntradas(ownerId), { recursive: true, force: true });
      return suyas.length;
    },
  };
  async function borrarHistorial(reglaId: string) {
    for (const e of await eventos.list()) if (e.reglaId === reglaId) await eventos.remove(e.id);
    for (const p of await procesados.list()) if (p.reglaId === reglaId) await procesados.remove(p.id);
  }
}
export type ServicioCarpetas = ReturnType<typeof crearServicioCarpetas>;
