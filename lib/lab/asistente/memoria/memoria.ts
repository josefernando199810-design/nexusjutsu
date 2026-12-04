// Memoria persistente del asistente, POR USUARIO (recuerdos que mejoran las respuestas SIN reentrenar ni tocar pesos).
// Qué hace: guarda recuerdos {tipo, texto, origen, estado, activo, fechas, referencias}. Origen: «usuario» (lo dijo o lo editó él),
// «experiencia» (MEDIDO por la cola: duración, modelo, error… ver experiencias/) o «asistente» (propuesta del modelo). Estado:
// «confirmado» = dicho/aprobado por el usuario o medido; «supuesto» = inferido. REGLAS DURAS: el asistente solo puede PROPONER
// (queda «supuesto» e INACTIVO hasta que el usuario lo confirme o lo active); nada que venga de un adjunto lo crea (lo impide el
// llamador, ver prompts.ts); un máximo de propuestas pendientes evita inundar la memoria.
// Aislamiento: todo se filtra por `ownerId`; lo ajeno responde 404 (también a la administración). `eliminarDeUsuario` es el gancho de la
// baja de usuario (servicios.eliminarUsuario debe llamarlo; mientras tanto `purgarHuerfanos` lo hace al arrancar el asistente).
// Almacén: JSON atómico del laboratorio (Almacen<Fila>); ver docs/lab/asistente/ARQUITECTURA_MEMORIA.md para la comparación con SQLite.
import type { Almacen, Fila } from "../../app/nucleo/almacen.ts";
import { crearBM25, tokenizar } from "../conocimiento/texto.ts";

export const TIPOS_RECUERDO = ["preferencia", "instruccion", "personaje", "proyecto", "prompt-aprobado", "modelo", "workflow", "configuracion", "calidad", "error-solucion", "rendimiento", "otro"] as const;
export type TipoRecuerdo = (typeof TIPOS_RECUERDO)[number];
export const ETIQUETA_TIPO: Record<TipoRecuerdo, string> = {
  preferencia: "Preferencia", instruccion: "Instrucción", personaje: "Personaje", proyecto: "Proyecto", "prompt-aprobado": "Prompt aprobado", modelo: "Modelo / LoRA usado",
  workflow: "Workflow", configuracion: "Configuración de generación", calidad: "Resultado de calidad", "error-solucion": "Error y solución", rendimiento: "Tiempo y consumo", otro: "Otro",
};
export type OrigenRecuerdo = "usuario" | "experiencia" | "asistente";
export type EstadoRecuerdo = "confirmado" | "supuesto";
export type ReferenciaRecuerdo = { tipo: "trabajo" | "modelo" | "lora" | "workflow" | "personaje" | "conversacion" | "experiencia"; id: string };
export type Recuerdo = Fila & {
  ownerId: string; tipo: TipoRecuerdo; texto: string; origen: OrigenRecuerdo; estado: EstadoRecuerdo; activo: boolean;
  creadoEn: string; actualizadoEn: string; confirmadoEn: string | null; referencias: ReferenciaRecuerdo[]; experienciaId: string | null;
};
export type ActorMemoria = { id: string; rol?: "admin" | "guest" };

export class ErrorMemoria extends Error {
  estado: number;
  /** Código que entiende `estadoDeError` del servidor del laboratorio (404/400/409). */
  codigo: "no_encontrado" | "invalido" | "estado";
  constructor(estado: number, mensaje: string) { super(mensaje); this.name = "ErrorMemoria"; this.estado = estado; this.codigo = estado === 404 ? "no_encontrado" : estado === 409 ? "estado" : "invalido"; }
}
export const MAX_TEXTO_RECUERDO = 1000;
export const MAX_RECUERDOS_POR_USUARIO = 2000;
export const MAX_PROPUESTAS_PENDIENTES = 20;
const REF_ID = /^[\w.@:/-]{1,120}$/;
const REF_TIPOS = ["trabajo", "modelo", "lora", "workflow", "personaje", "conversacion", "experiencia"];

const limpiar = (t: unknown): string => String(t ?? "").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, " ").replace(/[ \t]+/g, " ").trim();
function validarReferencias(r: unknown): ReferenciaRecuerdo[] {
  if (r === undefined) return [];
  if (!Array.isArray(r) || r.length > 10) throw new ErrorMemoria(400, "Las referencias no son válidas (máximo 10).");
  return r.map((x) => {
    if (!x || typeof x !== "object" || !REF_TIPOS.includes((x as ReferenciaRecuerdo).tipo) || typeof (x as ReferenciaRecuerdo).id !== "string" || !REF_ID.test((x as ReferenciaRecuerdo).id)) throw new ErrorMemoria(400, "Una referencia no es válida.");
    return { tipo: (x as ReferenciaRecuerdo).tipo, id: (x as ReferenciaRecuerdo).id };
  });
}
function validarTexto(t: unknown): string {
  const s = limpiar(t);
  if (!s) throw new ErrorMemoria(400, "El recuerdo no puede estar vacío.");
  if (s.length > MAX_TEXTO_RECUERDO) throw new ErrorMemoria(400, `El recuerdo supera los ${MAX_TEXTO_RECUERDO} caracteres.`);
  return s;
}
function validarTipo(t: unknown): TipoRecuerdo {
  if (typeof t !== "string" || !(TIPOS_RECUERDO as readonly string[]).includes(t)) throw new ErrorMemoria(400, "Tipo de recuerdo no válido.");
  return t as TipoRecuerdo;
}

export type FiltroRecuerdos = { q?: string; tipo?: string; estado?: string; origen?: string; activo?: boolean };

export function crearMemoria(deps: { almacen: Almacen<Recuerdo>; ahora?: () => Date }) {
  const { almacen } = deps;
  const ahora = () => (deps.ahora ?? (() => new Date()))().toISOString();
  // serie de escrituras de este módulo: evita pasar del tope por carreras (mismo proceso)
  let cola: Promise<unknown> = Promise.resolve();
  const serie = <T>(f: () => Promise<T>): Promise<T> => { const r = cola.then(f, f); cola = r.catch(() => undefined); return r; };
  const suyos = async (a: ActorMemoria) => (await almacen.list()).filter((r) => r.ownerId === a.id);
  async function propio(a: ActorMemoria, id: string): Promise<Recuerdo> {
    const r = typeof id === "string" && /^[\w-]{1,80}$/.test(id) ? await almacen.get(id) : null;
    if (!r || r.ownerId !== a.id) throw new ErrorMemoria(404, "Recuerdo no encontrado.");
    return r;
  }
  const doc = (r: Recuerdo) => ({ id: r.id, tokens: [...tokenizar(ETIQUETA_TIPO[r.tipo]), ...tokenizar(r.texto), ...tokenizar(r.texto)] });

  async function crearInterno(a: ActorMemoria, d: { tipo: unknown; texto: unknown; origen: OrigenRecuerdo; referencias?: unknown; experienciaId?: string | null; estado?: EstadoRecuerdo }): Promise<Recuerdo> {
    const tipo = validarTipo(d.tipo), texto = validarTexto(d.texto), referencias = validarReferencias(d.referencias);
    return serie(async () => {
      const mios = await suyos(a);
      if (mios.length >= MAX_RECUERDOS_POR_USUARIO) throw new ErrorMemoria(409, `Has llegado al máximo de ${MAX_RECUERDOS_POR_USUARIO} recuerdos. Elimina alguno.`);
      const propuesta = d.origen === "asistente";
      if (propuesta) {
        if (mios.filter((r) => r.origen === "asistente" && r.estado === "supuesto" && !r.activo).length >= MAX_PROPUESTAS_PENDIENTES) throw new ErrorMemoria(409, "Ya hay demasiadas propuestas del asistente sin revisar; confirma o descarta alguna.");
        const dup = mios.find((r) => r.texto.toLowerCase() === texto.toLowerCase());
        if (dup) return dup; // misma propuesta repetida: no se duplica
      }
      const t = ahora();
      // Reglas duras de estado: el asistente SOLO crea «supuesto» e inactivo; usuario y experiencia (medido) nacen confirmados y activos.
      return almacen.insert({ ownerId: a.id, tipo, texto, origen: d.origen, estado: propuesta ? "supuesto" : "confirmado", activo: !propuesta, creadoEn: t, actualizadoEn: t, confirmadoEn: propuesta ? null : t, referencias, experienciaId: d.experienciaId ?? null });
    });
  }

  return {
    /** Lo dice o lo aprueba el usuario (formulario/API de la pantalla de memoria). */
    crearDelUsuario: (a: ActorMemoria, d: { tipo: unknown; texto: unknown; referencias?: unknown }) => crearInterno(a, { ...d, origen: "usuario" }),
    /** Hecho MEDIDO por el sistema (lo usa experiencias/). */
    crearDeExperiencia: (a: ActorMemoria, d: { tipo: TipoRecuerdo; texto: string; referencias?: ReferenciaRecuerdo[]; experienciaId: string }) => crearInterno(a, { ...d, origen: "experiencia" }),
    /** Propuesta del asistente: siempre «supuesto» e inactivo hasta que el usuario lo confirme. */
    proponer: (a: ActorMemoria, d: { tipo: unknown; texto: unknown; referencias?: unknown }) => crearInterno(a, { ...d, origen: "asistente" }),
    obtener: propio,
    async listar(a: ActorMemoria, f: FiltroRecuerdos = {}): Promise<Recuerdo[]> {
      let l = await suyos(a);
      if (f.tipo) l = l.filter((r) => r.tipo === f.tipo);
      if (f.estado) l = l.filter((r) => r.estado === f.estado);
      if (f.origen) l = l.filter((r) => r.origen === f.origen);
      if (f.activo !== undefined) l = l.filter((r) => r.activo === f.activo);
      const q = tokenizar(f.q ?? "");
      if (q.length) {
        const orden = new Map(crearBM25(l.map(doc)).buscar(q, 500).map((x, i) => [x.id, i]));
        return l.filter((r) => orden.has(r.id)).sort((x, y) => orden.get(x.id)! - orden.get(y.id)!);
      }
      return l.sort((x, y) => y.actualizadoEn.localeCompare(x.actualizadoEn));
    },
    /** Solo recuerdos ACTIVOS del usuario (lo que el asistente puede usar); el estado va en cada resultado para que se distinga «supuesto». */
    async buscarActivos(a: ActorMemoria, consulta: string, opc: { tipo?: string; limite?: number } = {}): Promise<Recuerdo[]> {
      const l = (await suyos(a)).filter((r) => r.activo && (!opc.tipo || r.tipo === opc.tipo));
      const q = tokenizar(consulta);
      const limite = Math.max(1, Math.min(opc.limite ?? 5, 20));
      if (!q.length) return l.sort((x, y) => y.actualizadoEn.localeCompare(x.actualizadoEn)).slice(0, limite);
      const orden = new Map(crearBM25(l.map(doc)).buscar(q, limite).map((x, i) => [x.id, i]));
      return l.filter((r) => orden.has(r.id)).sort((x, y) => orden.get(x.id)! - orden.get(y.id)!);
    },
    /** Preferencias e instrucciones CONFIRMADAS y activas, para el contexto de cada turno (acotado). */
    async paraContexto(a: ActorMemoria, max = 8): Promise<Recuerdo[]> {
      return (await suyos(a)).filter((r) => r.activo && r.estado === "confirmado" && r.origen !== "asistente" && (r.tipo === "preferencia" || r.tipo === "instruccion")).sort((x, y) => y.actualizadoEn.localeCompare(x.actualizadoEn)).slice(0, max);
    },
    async editar(a: ActorMemoria, id: string, cambios: { texto?: unknown; tipo?: unknown; referencias?: unknown }): Promise<Recuerdo> {
      const parche: Partial<Recuerdo> = {};
      if (cambios.texto !== undefined) parche.texto = validarTexto(cambios.texto);
      if (cambios.tipo !== undefined) parche.tipo = validarTipo(cambios.tipo);
      if (cambios.referencias !== undefined) parche.referencias = validarReferencias(cambios.referencias);
      return serie(async () => {
        const r = await propio(a, id);
        if (r.origen === "experiencia" && (parche.texto !== undefined || parche.tipo !== undefined)) throw new ErrorMemoria(400, "Un recuerdo medido por el sistema no se reescribe: puedes desactivarlo o eliminarlo.");
        return (await almacen.update(id, { ...parche, actualizadoEn: ahora() }))!;
      });
    },
    /** Uso interno de experiencias/: actualiza el texto de un recuerdo MEDIDO cuando el trabajo cambia de resultado (p. ej. reintento). */
    actualizarMedido: (a: ActorMemoria, id: string, d: { tipo: TipoRecuerdo; texto: string }) => serie(async () => { const r = await propio(a, id); if (r.origen !== "experiencia") throw new ErrorMemoria(400, "Solo se actualizan recuerdos medidos."); return (await almacen.update(id, { tipo: d.tipo, texto: validarTexto(d.texto), actualizadoEn: ahora() }))!; }),
    /** Solo el usuario (la ruta HTTP) confirma: pasa a «confirmado» y se activa. */
    confirmar: (a: ActorMemoria, id: string) => serie(async () => { await propio(a, id); const t = ahora(); return (await almacen.update(id, { estado: "confirmado", activo: true, confirmadoEn: t, actualizadoEn: t }))!; }),
    activar: (a: ActorMemoria, id: string) => serie(async () => { await propio(a, id); return (await almacen.update(id, { activo: true, actualizadoEn: ahora() }))!; }),
    desactivar: (a: ActorMemoria, id: string) => serie(async () => { await propio(a, id); return (await almacen.update(id, { activo: false, actualizadoEn: ahora() }))!; }),
    eliminar: (a: ActorMemoria, id: string) => serie(async () => { const r = await propio(a, id); await almacen.remove(id); return r; }),
    /** Baja de usuario: borra TODA su memoria. */
    eliminarDeUsuario: (ownerId: string) => serie(async () => { let n = 0; for (const r of await almacen.list()) if (r.ownerId === ownerId) { await almacen.remove(r.id); n++; } return n; }),
    /** Borra la memoria de dueños que ya no existen (si la baja de usuario no llamó a `eliminarDeUsuario`). */
    purgarHuerfanos: (existe: (ownerId: string) => Promise<boolean>) => serie(async () => {
      const lista = await almacen.list();
      const duenos = [...new Set(lista.map((r) => r.ownerId))];
      let n = 0;
      for (const d of duenos) if (!(await existe(d))) for (const r of lista) if (r.ownerId === d) { await almacen.remove(r.id); n++; }
      return n;
    }),
    cuenta: async (a: ActorMemoria) => { const l = await suyos(a); return { total: l.length, supuestosPendientes: l.filter((r) => r.estado === "supuesto" && !r.activo).length }; },
  };
}
export type Memoria = ReturnType<typeof crearMemoria>;
