// Fase 14b — Servicio de bibliotecas personales y compartidas (laboratorio, no integrado).
// Qué hace: elementos (generación, personaje, proyecto, preset) con dueño, visibilidad y autorizados; compartir, dejar de compartir,
// transferir propiedad con aceptación, copiar a mi biblioteca (copia con procedencia), favoritos y colecciones personales,
// búsqueda con filtros, migración de registros antiguos, baja de usuarios y auditoría (solo administración y dueño).
// Permisos: todo pasa por `can()` de permisos.ts. Lo ajeno no visible responde SIEMPRE "No encontrado." (código no_encontrado),
// igual que un id inexistente; "sin_permiso" solo se usa cuando el actor ya puede ver el elemento.
// Persistencia a prueba de interrupciones (mismo estilo que workflows/biblioteca.ts): toda operación de varias escrituras guarda una
// INTENCIÓN (en la fila del elemento o en `operaciones`) y se completa hacia delante; `recuperar()` (al arrancar) la termina.
//   compartir / dejar de compartir / transferir:  1 intención en el elemento -> 2 aplicar cambios -> 3 fila de auditoría -> 4 quitar intención.
//   eliminar usuario: 1 fila de operación -> N pasos idempotentes (elementos, colecciones) -> auditoría -> quitar operación.
// Al integrarse: los almacenes se respaldan con lib/store; `usuariosActivos` con la lista de usuarios de la fase 4 (multiusuario); la baja
// de la cuenta en sí la hace el llamador (antes o después de `eliminarUsuario`, es idempotente). Rutas API: no incluidas.
// Sin verificar: varios procesos a la vez (el cerrojo es de este proceso), uso con lib/store real y Windows.
import { randomUUID } from "node:crypto";
import type { Almacen, Fila } from "./almacen.ts";
import { can, filtrar, validarCompartir, visibilidadEfectiva, type Actor, type Busqueda, type Filtro, type Visibilidad } from "./permisos.ts";

export type TipoElemento = "generacion" | "personaje" | "proyecto" | "preset";
export const TIPOS_ELEMENTO: readonly TipoElemento[] = ["generacion", "personaje", "proyecto", "preset"];
export type AccionAuditoria =
  | "compartir" | "dejar_de_compartir" | "transferencia_propuesta" | "transferencia_aceptada" | "transferencia_rechazada"
  | "transferencia_cancelada" | "baja_usuario";
export type Transferencia = { a: string; por: string; en: string };
export type Origen = { elementoId: string; propietarioOriginal?: string; copiadoEn: string };
export type DatosAuditoria = { accion: AccionAuditoria; actorId: string; sobreUsuarios?: string[]; detalle?: string };
type Cambios = Partial<{ ownerId: string; visibility: Visibilidad; sharedWith: string[]; transferencia: Transferencia | null; exPropietario: string | null }>;
type Intencion = { clave: string; cambios: Cambios; auditoria: DatosAuditoria; en: string; ownerAntes: string | null };

export type ElementoFila = {
  id: string;
  tipo: TipoElemento;
  nombre: string;
  etiquetas: string[];
  contenido: unknown;
  ownerId?: string; // ausente = registro anterior a multiusuario (solo administración)
  visibility?: Visibilidad; // ausente = privado (ver migrar())
  sharedWith?: string[];
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  origen?: Origen | null;
  transferencia?: Transferencia | null;
  exPropietario?: string | null; // quién era el dueño antes de la baja o la reasignación
  intencion?: Intencion | null;
};
export type ColeccionFila = { id: string; ownerId: string; nombre: string; elementoIds: string[]; favoritos: boolean; createdAt: string };
export type AuditoriaFila = {
  id: string; clave: string; elementoId: string | null; accion: AccionAuditoria; actorId: string;
  ownerId: string | null; // dueño en el momento del hecho
  sobreUsuarios: string[]; detalle: string; en: string;
};
export type OperacionFila = { id: string; tipo: "baja_usuario"; userId: string; destino: string; privados: "borrar" | "reasignar"; creadaEn: string };

export type Dependencias = {
  elementos: Almacen<ElementoFila>;
  colecciones: Almacen<ColeccionFila>;
  auditorias: Almacen<AuditoriaFila>;
  operaciones: Almacen<OperacionFila>;
  usuariosActivos: () => Promise<ReadonlySet<string>>;
  ahora?: () => string;
  nuevoId?: () => string;
};

export type CodigoError = "no_encontrado" | "sin_permiso" | "invalido";
export class ErrorBiblioteca extends Error {
  codigo: CodigoError;
  constructor(codigo: CodigoError, mensaje: string) { super(mensaje); this.codigo = codigo; this.name = "ErrorBiblioteca"; }
}
const noEncontrado = () => new ErrorBiblioteca("no_encontrado", "No encontrado.");
const sinPermiso = (que: string) => new ErrorBiblioteca("sin_permiso", `No tienes permiso para ${que}.`);
const invalido = (m: string) => new ErrorBiblioteca("invalido", m);

// Lo que ve cada actor: los autorizados, transferencias y datos internos solo los ven el dueño y la administración.
export type ElementoVista = {
  id: string; tipo: TipoElemento; nombre: string; etiquetas: string[]; contenido: unknown; ownerId?: string;
  visibility: Visibilidad; createdAt: string; updatedAt: string; origen: Origen | null; esMio: boolean;
  sharedWith?: string[]; transferencia?: Transferencia | null; exPropietario?: string | null;
};
export type ColeccionVista = { id: string; nombre: string; favoritos: boolean; elementos: ElementoVista[] };
export type DatosElemento = { tipo: TipoElemento; nombre: string; etiquetas?: string[]; contenido?: unknown };
export type BusquedaBiblioteca = { filtro?: Filtro; tipo?: TipoElemento; etiqueta?: string; texto?: string; propietario?: string };
export type InformeMigracion = { revisados: number; migrados: number; yaActualizados: number; idsMigrados: string[]; sinDueno: string[]; autorizacionesLimpiadas: number };
export type InformeRecuperacion = { elementosCompletados: string[]; bajasCompletadas: string[]; auditoriasCreadas: number };
export type InformeBaja = { userId: string; privados: "borrar" | "reasignar"; destino: string; privadosAfectados: number; gestionadosPorAdmin: number; autorizacionesRetiradas: number; coleccionesBorradas: number };

export type Biblioteca = ReturnType<typeof crearBibliotecaCompartida>;

function limpiarEtiquetas(e: readonly string[] | undefined): string[] {
  const out: string[] = [];
  for (const x of e ?? []) {
    const t = String(x).trim().toLowerCase();
    if (t && t.length <= 40 && !out.includes(t)) out.push(t);
  }
  if (out.length > 20) throw invalido("Máximo 20 etiquetas por elemento.");
  return out;
}
function limpiarNombre(n: unknown): string {
  const t = typeof n === "string" ? n.trim() : "";
  if (!t) throw invalido("El nombre no puede estar vacío.");
  if (t.length > 120) throw invalido("El nombre es demasiado largo (máximo 120 caracteres).");
  return t;
}

export function crearBibliotecaCompartida(deps: Dependencias) {
  const { elementos, colecciones, auditorias, operaciones } = deps;
  const ahora = deps.ahora ?? (() => new Date().toISOString());
  const nuevoId = deps.nuevoId ?? (() => randomUUID());

  // Cerrojo de este proceso: las operaciones se ejecutan de una en una.
  let cola: Promise<unknown> = Promise.resolve();
  const exclusivo = <T>(f: () => Promise<T>): Promise<T> => {
    const r = cola.then(f);
    cola = r.then(() => undefined, () => undefined);
    return r;
  };

  const esDuenoOAdmin = (actor: Actor, el: ElementoFila) => !actor.disabled && (actor.role === "admin" || el.ownerId === actor.id);
  function vista(actor: Actor, el: ElementoFila): ElementoVista {
    const v: ElementoVista = {
      id: el.id, tipo: el.tipo, nombre: el.nombre, etiquetas: [...(el.etiquetas ?? [])], contenido: structuredClone(el.contenido),
      ownerId: el.ownerId, visibility: visibilidadEfectiva(el), createdAt: el.createdAt, updatedAt: el.updatedAt,
      origen: el.origen ? { ...el.origen } : null, esMio: el.ownerId === actor.id,
    };
    if (esDuenoOAdmin(actor, el)) {
      v.sharedWith = [...(el.sharedWith ?? [])];
      v.transferencia = el.transferencia ?? null;
      v.exPropietario = el.exPropietario ?? null;
    }
    return v;
  }

  // --- Escritura con auditoría a prueba de interrupciones -------------------------------------------------------
  async function terminar(id: string, i: Intencion): Promise<ElementoFila> {
    await elementos.update(id, { ...i.cambios } as Partial<Omit<ElementoFila, "id">>); // 2
    if (!(await auditorias.list()).some((a) => a.clave === i.clave)) { // 3
      await auditorias.insert({
        clave: i.clave, elementoId: id, accion: i.auditoria.accion, actorId: i.auditoria.actorId, ownerId: i.ownerAntes,
        sobreUsuarios: i.auditoria.sobreUsuarios ?? [], detalle: i.auditoria.detalle ?? "", en: i.en,
      });
    }
    return (await elementos.update(id, { intencion: null }))!; // 4
  }
  async function conAuditoria(el: ElementoFila, cambios: Cambios, datos: DatosAuditoria): Promise<ElementoFila> {
    const i: Intencion = { clave: nuevoId(), cambios, auditoria: datos, en: ahora(), ownerAntes: el.ownerId ?? null };
    await elementos.update(el.id, { intencion: i }); // 1
    return terminar(el.id, i);
  }
  async function sanear(el: ElementoFila): Promise<ElementoFila> { return el.intencion ? terminar(el.id, el.intencion) : el; }
  async function listarSano(): Promise<ElementoFila[]> {
    const out: ElementoFila[] = [];
    for (const el of await elementos.list()) out.push(await sanear(el));
    return out;
  }
  async function cargar(actor: Actor, id: string, accion: "ver" | "usar" | "editar" | "borrar" | "compartir" = "ver"): Promise<ElementoFila> {
    const bruto = await elementos.get(String(id));
    if (!bruto || !can(actor, "ver", bruto)) throw noEncontrado();
    const el = await sanear(bruto);
    if (accion !== "ver" && !can(actor, accion, el)) throw sinPermiso(accion === "editar" ? "editar este elemento" : accion === "borrar" ? "borrar este elemento" : accion === "compartir" ? "compartir este elemento" : "usar este elemento");
    return el;
  }
  async function activos(): Promise<ReadonlySet<string>> { return deps.usuariosActivos(); }

  // --- Elementos ------------------------------------------------------------------------------------------------
  const api = {
    crear: (actor: Actor, datos: DatosElemento) => exclusivo(async () => {
      if (actor.disabled) throw sinPermiso("crear elementos");
      if (!TIPOS_ELEMENTO.includes(datos.tipo)) throw invalido("Tipo de elemento no válido.");
      const t = ahora();
      const el = await elementos.insert({
        tipo: datos.tipo, nombre: limpiarNombre(datos.nombre), etiquetas: limpiarEtiquetas(datos.etiquetas), contenido: datos.contenido ?? null,
        ownerId: actor.id, visibility: "privado", sharedWith: [], createdBy: actor.id, createdAt: t, updatedAt: t, origen: null,
        transferencia: null, exPropietario: null, intencion: null,
      });
      return vista(actor, el);
    }),

    obtener: (actor: Actor, id: string) => exclusivo(async () => vista(actor, await cargar(actor, id))),

    actualizar: (actor: Actor, id: string, cambio: { nombre?: string; etiquetas?: string[]; contenido?: unknown }) => exclusivo(async () => {
      const el = await cargar(actor, id, "editar");
      const patch: Partial<Omit<ElementoFila, "id">> = { updatedAt: ahora() };
      if (cambio.nombre !== undefined) patch.nombre = limpiarNombre(cambio.nombre);
      if (cambio.etiquetas !== undefined) patch.etiquetas = limpiarEtiquetas(cambio.etiquetas);
      if (cambio.contenido !== undefined) patch.contenido = cambio.contenido;
      return vista(actor, (await elementos.update(el.id, patch))!);
    }),

    borrar: (actor: Actor, id: string) => exclusivo(async () => {
      const el = await cargar(actor, id, "borrar");
      await elementos.remove(el.id);
    }),

    /** Búsqueda: solo devuelve lo que el actor puede ver. Filtros: mios (por defecto), compartidos, conmigo, todos. */
    buscar: (actor: Actor, b: BusquedaBiblioteca = {}) => exclusivo(async () => {
      const base: Busqueda = { filtro: b.filtro ?? "mios" };
      if (b.tipo) base.tipo = b.tipo;
      if (b.propietario) base.propietario = b.propietario;
      let lista = filtrar(actor, await listarSano(), base);
      if (b.etiqueta) { const e = b.etiqueta.trim().toLowerCase(); lista = lista.filter((x) => (x.etiquetas ?? []).includes(e)); }
      if (b.texto) { const q = b.texto.trim().toLowerCase(); lista = lista.filter((x) => x.nombre.toLowerCase().includes(q)); }
      lista.sort((x, y) => (y.updatedAt < x.updatedAt ? -1 : y.updatedAt > x.updatedAt ? 1 : x.id < y.id ? -1 : 1));
      return lista.map((x) => vista(actor, x));
    }),

    // --- Compartir -----------------------------------------------------------------------------------------------
    compartir: (actor: Actor, id: string, con: readonly string[] | "todos") => exclusivo(async () => {
      const el = await cargar(actor, id, "compartir");
      let cambios: Cambios;
      let detalle: string;
      let sobre: string[] = [];
      if (con === "todos") { cambios = { visibility: "todos", sharedWith: [] }; detalle = "visible para todos"; }
      else {
        const lista = [...new Set(con.map(String))].filter((u) => u !== el.ownerId);
        const error = validarCompartir(actor, el, { visibility: "compartido", sharedWith: lista }, await activos());
        if (error) throw invalido(error);
        const previos = visibilidadEfectiva(el) === "compartido" ? el.sharedWith ?? [] : [];
        sobre = lista.filter((u) => !previos.includes(u));
        cambios = { visibility: "compartido", sharedWith: [...new Set([...previos, ...lista])] };
        detalle = "compartido con autorizados";
      }
      const r = await conAuditoria(el, cambios, { accion: "compartir", actorId: actor.id, sobreUsuarios: sobre, detalle });
      return vista(actor, r);
    }),

    /** Sin `de`, deja de compartir con todos (vuelve a privado). Con `de`, retira solo a esas personas. */
    dejarDeCompartir: (actor: Actor, id: string, de?: readonly string[]) => exclusivo(async () => {
      const el = await cargar(actor, id, "compartir");
      const antes = visibilidadEfectiva(el) === "compartido" ? el.sharedWith ?? [] : [];
      let cambios: Cambios;
      let retirados: string[];
      if (de === undefined || visibilidadEfectiva(el) === "todos") { cambios = { visibility: "privado", sharedWith: [] }; retirados = [...antes]; }
      else {
        const quitar = new Set(de.map(String));
        const quedan = antes.filter((u) => !quitar.has(u));
        retirados = antes.filter((u) => quitar.has(u));
        cambios = quedan.length ? { visibility: "compartido", sharedWith: quedan } : { visibility: "privado", sharedWith: [] };
      }
      return vista(actor, await conAuditoria(el, cambios, { accion: "dejar_de_compartir", actorId: actor.id, sobreUsuarios: retirados, detalle: de === undefined ? "ya no se comparte" : "se retira a personas concretas" }));
    }),

    // --- Transferencia de propiedad (con aceptación) ------------------------------------------------------------
    proponerTransferencia: (actor: Actor, id: string, a: string) => exclusivo(async () => {
      const el = await cargar(actor, id, "compartir");
      if (a === el.ownerId) throw invalido("Esa persona ya es la propietaria.");
      if (!(await activos()).has(a)) throw invalido("La persona elegida no existe o está desactivada.");
      const t = { a, por: actor.id, en: ahora() };
      return vista(actor, await conAuditoria(el, { transferencia: t }, { accion: "transferencia_propuesta", actorId: actor.id, sobreUsuarios: [a] }));
    }),
    cancelarTransferencia: (actor: Actor, id: string) => exclusivo(async () => {
      const el = await cargar(actor, id, "compartir");
      if (!el.transferencia) throw invalido("No hay ninguna transferencia pendiente.");
      return vista(actor, await conAuditoria(el, { transferencia: null }, { accion: "transferencia_cancelada", actorId: actor.id, sobreUsuarios: [el.transferencia.a] }));
    }),
    /** Ofertas pendientes dirigidas al actor: solo un resumen mínimo, que el dueño decidió ofrecer. */
    transferenciasPendientes: (actor: Actor) => exclusivo(async () => {
      if (actor.disabled) return [];
      return (await listarSano()).filter((e) => e.transferencia?.a === actor.id)
        .map((e) => ({ id: e.id, tipo: e.tipo, nombre: e.nombre, de: e.ownerId ?? null, propuestaEn: e.transferencia!.en }));
    }),
    aceptarTransferencia: (actor: Actor, id: string) => exclusivo(async () => {
      const el = await ofertaPara(actor, id);
      // El elemento pasa a la persona que acepta, privado y sin autorizados anteriores.
      const cambios: Cambios = { ownerId: actor.id, visibility: "privado", sharedWith: [], transferencia: null, exPropietario: el.ownerId ?? null };
      return vista(actor, await conAuditoria(el, cambios, { accion: "transferencia_aceptada", actorId: actor.id, sobreUsuarios: el.ownerId ? [el.ownerId] : [] }));
    }),
    rechazarTransferencia: (actor: Actor, id: string) => exclusivo(async () => {
      const el = await ofertaPara(actor, id);
      await conAuditoria(el, { transferencia: null }, { accion: "transferencia_rechazada", actorId: actor.id, sobreUsuarios: el.ownerId ? [el.ownerId] : [] });
    }),

    // --- Copiar a mi biblioteca ---------------------------------------------------------------------------------
    copiar: (actor: Actor, id: string) => exclusivo(async () => {
      const el = await cargar(actor, id, "usar");
      const t = ahora();
      const copia = await elementos.insert({
        tipo: el.tipo, nombre: el.nombre, etiquetas: [...(el.etiquetas ?? [])], contenido: structuredClone(el.contenido),
        ownerId: actor.id, visibility: "privado", sharedWith: [], createdBy: actor.id, createdAt: t, updatedAt: t,
        origen: { elementoId: el.id, propietarioOriginal: el.ownerId, copiadoEn: t }, transferencia: null, exPropietario: null, intencion: null,
      });
      return vista(actor, copia);
    }),

    // --- Favoritos y colecciones personales ---------------------------------------------------------------------
    crearColeccion: (actor: Actor, nombre: string) => exclusivo(async () => {
      if (actor.disabled) throw sinPermiso("crear colecciones");
      const c = await colecciones.insert({ ownerId: actor.id, nombre: limpiarNombre(nombre), elementoIds: [], favoritos: false, createdAt: ahora() });
      return { id: c.id, nombre: c.nombre };
    }),
    agregarAColeccion: (actor: Actor, coleccionId: string, elementoId: string) => exclusivo(async () => {
      const c = await miColeccion(actor, coleccionId, false);
      await cargar(actor, elementoId, "ver"); // solo se puede añadir lo visible
      if (!c.elementoIds.includes(elementoId)) await colecciones.update(c.id, { elementoIds: [...c.elementoIds, elementoId] });
    }),
    quitarDeColeccion: (actor: Actor, coleccionId: string, elementoId: string) => exclusivo(async () => {
      const c = await miColeccion(actor, coleccionId, true);
      await colecciones.update(c.id, { elementoIds: c.elementoIds.filter((x) => x !== elementoId) });
    }),
    borrarColeccion: (actor: Actor, coleccionId: string) => exclusivo(async () => {
      const c = await miColeccion(actor, coleccionId, false);
      await colecciones.remove(c.id);
    }),
    /** Lo ajeno que ya no es visible desaparece de la vista sin romper la colección (y reaparece si vuelve a ser visible). */
    verColeccion: (actor: Actor, coleccionId: string): Promise<ColeccionVista> => exclusivo(async () => {
      const c = await miColeccion(actor, coleccionId, true);
      return vistaColeccion(actor, c);
    }),
    listarColecciones: (actor: Actor) => exclusivo(async () => {
      if (actor.disabled) return [];
      const out: ColeccionVista[] = [];
      for (const c of await colecciones.list()) if (c.ownerId === actor.id) out.push(await vistaColeccion(actor, c));
      return out;
    }),
    marcarFavorito: (actor: Actor, elementoId: string, valor: boolean) => exclusivo(async () => {
      await cargar(actor, elementoId, "ver");
      let fav = (await colecciones.list()).find((c) => c.ownerId === actor.id && c.favoritos);
      if (!fav) {
        if (!valor) return;
        fav = await colecciones.insert({ ownerId: actor.id, nombre: "Favoritos", elementoIds: [], favoritos: true, createdAt: ahora() });
      }
      const ya = fav.elementoIds.includes(elementoId);
      if (valor && !ya) await colecciones.update(fav.id, { elementoIds: [...fav.elementoIds, elementoId] });
      if (!valor && ya) await colecciones.update(fav.id, { elementoIds: fav.elementoIds.filter((x) => x !== elementoId) });
    }),
    favoritos: (actor: Actor) => exclusivo(async () => {
      if (actor.disabled) return [];
      const fav = (await colecciones.list()).find((c) => c.ownerId === actor.id && c.favoritos);
      return fav ? (await vistaColeccion(actor, fav)).elementos : [];
    }),

    // --- Migración -----------------------------------------------------------------------------------------------
    /** Registros anteriores sin `visibility` pasan a privado. Idempotente: una segunda ejecución no cambia nada. Solo administración. */
    migrar: (actor: Actor) => exclusivo(async (): Promise<InformeMigracion> => {
      if (actor.disabled || actor.role !== "admin") throw sinPermiso("migrar la biblioteca");
      const inf: InformeMigracion = { revisados: 0, migrados: 0, yaActualizados: 0, idsMigrados: [], sinDueno: [], autorizacionesLimpiadas: 0 };
      for (const el of await elementos.list()) {
        inf.revisados++;
        if (el.ownerId === undefined) inf.sinDueno.push(el.id);
        const patch: Partial<Omit<ElementoFila, "id">> = {};
        const valida = el.visibility === "privado" || el.visibility === "compartido" || el.visibility === "todos";
        const vis: Visibilidad = valida ? el.visibility! : "privado";
        if (!valida) patch.visibility = "privado";
        if (!Array.isArray(el.sharedWith)) patch.sharedWith = [];
        if (vis !== "compartido" && Array.isArray(el.sharedWith) && el.sharedWith.length > 0) { patch.sharedWith = []; inf.autorizacionesLimpiadas++; }
        if (!Array.isArray(el.etiquetas)) patch.etiquetas = [];
        if (el.origen === undefined) patch.origen = null;
        if (el.transferencia === undefined) patch.transferencia = null;
        if (Object.keys(patch).length === 0) { inf.yaActualizados++; continue; }
        await elementos.update(el.id, patch);
        inf.migrados++;
        inf.idsMigrados.push(el.id);
      }
      return inf;
    }),

    // --- Baja de usuario ----------------------------------------------------------------------------------------
    /**
     * Elimina lo que depende de un usuario. `privados` es obligatorio y explícito: "borrar" borra sus elementos privados;
     * "reasignar" los pasa al administrador que ejecuta. Lo compartido o visible para todos pasa siempre a ese administrador
     * (gestionado por la administración). Se retiran sus autorizaciones, ofertas de transferencia y colecciones.
     */
    eliminarUsuario: (actor: Actor, userId: string, opcion: { privados: "borrar" | "reasignar" }) => exclusivo(async (): Promise<InformeBaja> => {
      if (actor.disabled || actor.role !== "admin") throw sinPermiso("eliminar usuarios");
      if (opcion?.privados !== "borrar" && opcion?.privados !== "reasignar") throw invalido("Indica qué hacer con lo privado: borrar o reasignar.");
      if (!userId || userId === actor.id) throw invalido("No puedes eliminar tu propia cuenta de esta forma.");
      await sanearTodo();
      const lista = await elementos.list();
      const suyos = lista.filter((e) => e.ownerId === userId);
      const privados = suyos.filter((e) => visibilidadEfectiva(e) === "privado").length;
      const inf: InformeBaja = {
        userId, privados: opcion.privados, destino: actor.id, privadosAfectados: privados, gestionadosPorAdmin: suyos.length - privados,
        autorizacionesRetiradas: lista.filter((e) => e.ownerId !== userId && (e.sharedWith ?? []).includes(userId)).length,
        coleccionesBorradas: (await colecciones.list()).filter((c) => c.ownerId === userId).length,
      };
      const op = await operaciones.insert({ tipo: "baja_usuario", userId, destino: actor.id, privados: opcion.privados, creadaEn: ahora() });
      await ejecutarBaja(op);
      return inf;
    }),

    // --- Auditoría -----------------------------------------------------------------------------------------------
    /** Historial de un elemento: solo administración y su dueño; para cualquier otra persona, "No encontrado.". */
    auditoria: (actor: Actor, elementoId: string) => exclusivo(async () => {
      if (actor.disabled) throw noEncontrado();
      const el = await elementos.get(String(elementoId));
      const filas = (await auditorias.list()).filter((a) => a.elementoId === elementoId);
      const permitido = actor.role === "admin" || (el ? el.ownerId === actor.id : filas.length > 0 && filas[filas.length - 1].ownerId === actor.id);
      if (!permitido) throw noEncontrado();
      return filas.map(copiaAuditoria);
    }),
    /** Todo el historial para administración; para un invitado, solo el de los elementos que posee. */
    auditoriaGeneral: (actor: Actor) => exclusivo(async () => {
      if (actor.disabled) return [];
      const propios = new Set((await elementos.list()).filter((e) => e.ownerId === actor.id).map((e) => e.id));
      return (await auditorias.list()).filter((a) => actor.role === "admin" || (a.elementoId !== null && propios.has(a.elementoId))).map(copiaAuditoria);
    }),

    // --- Recuperación al arrancar ---------------------------------------------------------------------------------
    recuperar: () => exclusivo(async (): Promise<InformeRecuperacion> => {
      const inf: InformeRecuperacion = { elementosCompletados: [], bajasCompletadas: [], auditoriasCreadas: 0 };
      for (const el of await elementos.list()) {
        if (!el.intencion) continue;
        const antes = (await auditorias.list()).length;
        await terminar(el.id, el.intencion);
        inf.auditoriasCreadas += (await auditorias.list()).length - antes;
        inf.elementosCompletados.push(el.id);
      }
      for (const op of await operaciones.list()) {
        const antes = (await auditorias.list()).length;
        await ejecutarBaja(op);
        inf.auditoriasCreadas += (await auditorias.list()).length - antes;
        inf.bajasCompletadas.push(op.userId);
      }
      return inf;
    }),
  };

  // --- Ayudas internas ------------------------------------------------------------------------------------------
  const copiaAuditoria = (a: AuditoriaFila): Omit<AuditoriaFila, "clave"> => { const { clave: _c, ...resto } = a; return structuredClone(resto); };
  async function sanearTodo(): Promise<void> { for (const el of await elementos.list()) await sanear(el); }

  async function ofertaPara(actor: Actor, id: string): Promise<ElementoFila> {
    const bruto = await elementos.get(String(id));
    if (!bruto || actor.disabled) throw noEncontrado();
    const el = await sanear(bruto);
    if (!el.transferencia || el.transferencia.a !== actor.id) throw noEncontrado(); // solo el destinatario conoce la oferta
    if (!(await activos()).has(actor.id)) throw noEncontrado();
    return el;
  }
  async function miColeccion(actor: Actor, id: string, permitirOcultar: boolean): Promise<ColeccionFila> {
    void permitirOcultar;
    const c = await colecciones.get(String(id));
    if (!c || actor.disabled || c.ownerId !== actor.id) throw noEncontrado(); // las colecciones son personales, también para administración
    return c;
  }
  async function vistaColeccion(actor: Actor, c: ColeccionFila): Promise<ColeccionVista> {
    const out: ElementoVista[] = [];
    for (const id of c.elementoIds) {
      const bruto = await elementos.get(id);
      if (bruto && can(actor, "ver", bruto)) out.push(vista(actor, bruto));
    }
    return { id: c.id, nombre: c.nombre, favoritos: c.favoritos, elementos: out };
  }

  // Cada paso es idempotente: se puede repetir tras una interrupción y siempre llega al mismo resultado.
  async function ejecutarBaja(op: OperacionFila): Promise<void> {
    const u = op.userId;
    await sanearTodo();
    for (const e of await elementos.list()) {
      if (e.ownerId === u) {
        if (visibilidadEfectiva(e) === "privado") {
          if (op.privados === "borrar") await elementos.remove(e.id);
          else await elementos.update(e.id, { ownerId: op.destino, sharedWith: [], transferencia: null, exPropietario: u });
        } else {
          await elementos.update(e.id, { ownerId: op.destino, sharedWith: (e.sharedWith ?? []).filter((x) => x !== u), transferencia: null, exPropietario: u });
        }
        continue;
      }
      const patch: Partial<Omit<ElementoFila, "id">> = {};
      if ((e.sharedWith ?? []).includes(u)) {
        const quedan = (e.sharedWith ?? []).filter((x) => x !== u);
        patch.sharedWith = quedan;
        if (quedan.length === 0 && e.visibility === "compartido") patch.visibility = "privado";
      }
      if (e.transferencia && (e.transferencia.a === u || e.transferencia.por === u)) patch.transferencia = null;
      if (Object.keys(patch).length) await elementos.update(e.id, patch);
    }
    for (const c of await colecciones.list()) if (c.ownerId === u) await colecciones.remove(c.id);
    const clave = `baja:${op.id}`;
    if (!(await auditorias.list()).some((a) => a.clave === clave)) {
      await auditorias.insert({
        clave, elementoId: null, accion: "baja_usuario", actorId: op.destino, ownerId: null, sobreUsuarios: [u],
        detalle: op.privados === "borrar" ? "privados borrados; lo compartido pasa a la administración" : "privados reasignados a la administración", en: op.creadaEn,
      });
    }
    await operaciones.remove(op.id);
  }

  return api;
}

export type { Fila };
