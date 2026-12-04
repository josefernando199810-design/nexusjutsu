// Fase 14 — Permisos de bibliotecas personales y compartidas (laboratorio, no integrado).
// Evalúa en el servidor quién puede ver, usar, editar o borrar generaciones, personajes, proyectos,
// conversaciones y adjuntos, con tres niveles de visibilidad: privado, compartido con autorizados y
// visible para todos los autorizados. Integración: sustituye/extiende las comprobaciones de `ownerId`
// de la versión actual (fase 4 multiusuario); cada ruta API llama a `can()` y responde 404 si es false.
// Pendiente: migrar los registros existentes (sin `visibility` = privado) y probar en la app real.

export type Rol = "admin" | "guest";
export type Actor = { id: string; role: Rol; disabled?: boolean };
export type Visibilidad = "privado" | "compartido" | "todos";
export type Accion = "ver" | "usar" | "editar" | "borrar" | "compartir";
export type TipoRecurso = "generacion" | "personaje" | "proyecto" | "conversacion" | "adjunto" | "workflow" | "preset";

export type Recurso = {
  id: string;
  tipo: TipoRecurso;
  ownerId?: string; // ausente = registro anterior a multiusuario (solo administración)
  visibility?: Visibilidad;
  sharedWith?: readonly string[]; // ids de usuarios autorizados cuando visibility = "compartido"
  createdBy?: string;
  createdAt?: string;
  parent?: Recurso; // p. ej. el adjunto hereda los permisos de su conversación
};

// Datos privados que nunca se comparten aunque se pida: conversaciones y sus adjuntos.
const SIEMPRE_PRIVADOS: ReadonlySet<TipoRecurso> = new Set(["conversacion", "adjunto"]);

export function visibilidadEfectiva(recurso: Recurso): Visibilidad {
  if (SIEMPRE_PRIVADOS.has(recurso.tipo)) return "privado";
  return recurso.visibility ?? "privado";
}

/** Decide si `actor` puede hacer `accion` sobre `recurso`. Toda duda se resuelve denegando. */
export function can(actor: Actor, accion: Accion, recurso: Recurso): boolean {
  if (actor.disabled) return false;
  if (recurso.parent) return can(actor, accion, recurso.parent);
  const esDueno = recurso.ownerId !== undefined && recurso.ownerId === actor.id;
  if (esDueno) return true;
  const sinDueno = recurso.ownerId === undefined;
  if (actor.role === "admin") {
    // Privacidad entre familiares: la administración no lee conversaciones ajenas, pero puede borrarlas
    // (p. ej. al eliminar una cuenta). Sobre el resto, gestión completa.
    if (SIEMPRE_PRIVADOS.has(recurso.tipo) && !sinDueno) return accion === "borrar";
    return true;
  }
  if (sinDueno) return false;
  if (accion !== "ver" && accion !== "usar") return false; // editar, borrar y compartir: solo dueño o administración
  switch (visibilidadEfectiva(recurso)) {
    case "todos": return true;
    case "compartido": return (recurso.sharedWith ?? []).includes(actor.id);
    default: return false;
  }
}

// "conmigo" = solo lo que otra persona ha compartido expresamente conmigo (lista de autorizados), sin lo visible para todos.
export type Filtro = "mios" | "compartidos" | "conmigo" | "todos";
export type Busqueda = {
  filtro?: Filtro; // por defecto "mios"
  creador?: string;
  propietario?: string;
  desde?: string; // ISO
  hasta?: string; // ISO
  tipo?: TipoRecurso;
};

/** Lista lo que el actor puede ver, con el filtro de la biblioteca ("Solo los míos" por defecto). */
export function filtrar<T extends Recurso>(actor: Actor, recursos: readonly T[], busqueda: Busqueda = {}): T[] {
  const filtro = busqueda.filtro ?? "mios";
  return recursos.filter((recurso) => {
    if (!can(actor, "ver", recurso)) return false;
    const mio = recurso.ownerId === actor.id;
    if (filtro === "mios" && !mio) return false;
    if (filtro === "compartidos" && mio) return false;
    if (filtro === "conmigo" && (mio || visibilidadEfectiva(recurso) !== "compartido" || !(recurso.sharedWith ?? []).includes(actor.id))) return false;
    if (busqueda.tipo && recurso.tipo !== busqueda.tipo) return false;
    if (busqueda.creador && (recurso.createdBy ?? recurso.ownerId) !== busqueda.creador) return false;
    if (busqueda.propietario && recurso.ownerId !== busqueda.propietario) return false;
    if (busqueda.desde && (!recurso.createdAt || recurso.createdAt < busqueda.desde)) return false;
    if (busqueda.hasta && (!recurso.createdAt || recurso.createdAt > busqueda.hasta)) return false;
    return true;
  });
}

export type CambioCompartir = { visibility: Visibilidad; sharedWith?: readonly string[] };

/** Valida un cambio de visibilidad. Devuelve el mensaje de error en español o null si es válido. */
export function validarCompartir(actor: Actor, recurso: Recurso, cambio: CambioCompartir, usuariosActivos: ReadonlySet<string>): string | null {
  if (!can(actor, "compartir", recurso)) return "No encontrado.";
  if (SIEMPRE_PRIVADOS.has(recurso.tipo)) return "Las conversaciones y sus adjuntos son siempre privados.";
  if (cambio.visibility === "compartido") {
    const lista = cambio.sharedWith ?? [];
    if (lista.length === 0) return "Elige al menos una persona con quien compartir.";
    if (lista.some((id) => !usuariosActivos.has(id))) return "Alguna de las personas elegidas no existe o está desactivada.";
  } else if (cambio.sharedWith && cambio.sharedWith.length > 0) {
    return "La lista de personas solo se usa al compartir con autorizados.";
  }
  return null;
}
