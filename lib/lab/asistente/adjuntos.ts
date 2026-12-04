// Servicio de adjuntos del asistente (chat completo y flotante, mismo almacén): subir → detectar formato por firma → guardar en
// adjuntos/usuarios/<dueño>/chats/<chat>/<id>.<ext> (ruta derivada del servidor; el nombre del cliente es solo metadato) → analizar en
// segundo plano con progreso → enviar con un turno (pasan al mensaje) o retirar antes. Aislado por usuario y conversación: lo ajeno
// responde 404 (también a la administración). Los metadatos viven en el propio chat (`pendientes`), así que borrar la conversación o
// el usuario borra archivos y metadatos juntos. El progreso transitorio vive en memoria; el resultado final se persiste. Un reinicio
// durante el análisis deja el adjunto como «error: interrumpido» (nunca se inventa un resultado). Nunca se ejecuta ni descomprime a disco.
import { randomUUID } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { attachmentPath, ChatError, type Actor, type AdjuntoPendiente, type EstadoAdjunto, type createConversations } from "../prompts/conversaciones.ts";
import { detectarAdjunto, LIMITE_POR_TIPO, MAX_ADJUNTOS_POR_MENSAJE, type FormatoAdjunto } from "./formatos.ts";
import type { Analizador } from "./analisis/index.ts";

type Conversaciones = ReturnType<typeof createConversations>;
export type EstadoPublico = { id: string; nombre: string; tipo: string; formato: string; bytes: number; estado: EstadoAdjunto; progreso: number; resumen?: string; motivo?: string; mensaje?: string; enviado: boolean };
type Vivo = { progreso: number; mensaje: string; ctl: AbortController };

export function crearServicioAdjuntos(deps: { conversaciones: Conversaciones; dirAdjuntos: string; analizador: Analizador; maxConcurrentes?: number }) {
  const { conversaciones, dirAdjuntos, analizador } = deps;
  const vivos = new Map<string, Vivo>();
  const cola: (() => Promise<void>)[] = [];
  let activos = 0;
  const maxConc = deps.maxConcurrentes ?? 2;
  const bombear = () => {
    while (activos < maxConc && cola.length) {
      const f = cola.shift()!;
      activos++;
      void f().finally(() => { activos--; bombear(); });
    }
  };

  async function procesar(actor: Actor, chatId: string, p: AdjuntoPendiente, v: Vivo) {
    let r: Awaited<ReturnType<Analizador["analizar"]>>;
    try {
      r = await analizador.analizar({ ruta: join(dirAdjuntos, p.ruta), nombre: p.nombre, formato: { tipo: p.tipo as FormatoAdjunto["tipo"], formato: p.formato, mime: p.mime, ext: p.ruta.split(".").pop() ?? "" }, bytes: p.bytes }, (f, m) => { if (f !== null) v.progreso = Math.max(v.progreso, Math.min(1, f)); if (m) v.mensaje = m; }, v.ctl.signal);
    } catch { r = { estado: "error", resumen: "No se pudo analizar el archivo.", motivo: "Error inesperado al analizar." }; }
    try {
      if (!v.ctl.signal.aborted) await conversaciones.mutarPendientes(actor, chatId, (l) => l.map((x) => (x.id === p.id ? { ...x, estado: r.estado, resumen: r.resumen, ...(r.motivo ? { motivo: r.motivo } : {}) } : x)));
    } catch { /* el chat o el adjunto ya no existen: nada que guardar */ }
    finally { vivos.delete(p.id); }
  }

  return {
    /** Sube un adjunto a una conversación PROPIA y arranca su análisis. Lanza ChatError (404 ajeno, 409 máximo, 413 tamaño, 415 formato). */
    async subir(actor: Actor, chatId: string, nombre: string, datos: Uint8Array): Promise<AdjuntoPendiente> {
      const chat = await conversaciones.get(actor, chatId); // 404 si no es suyo
      const det = detectarAdjunto(nombre, datos);
      if (!det.ok) throw new ChatError(415, det.motivo);
      const f = det.formato;
      const limite = LIMITE_POR_TIPO[f.tipo];
      if (datos.byteLength > limite) throw new ChatError(413, `Un adjunto de tipo ${f.tipo} puede pesar como máximo ${Math.round(limite / 1048576)} MB.`);
      const id = randomUUID();
      const ruta = attachmentPath(chat.ownerId, chat.id, `${id}.${/^[a-z0-9]{1,8}$/.test(f.ext) ? f.ext : "bin"}`);
      const nombreMostrar = String(nombre ?? "").split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^[. ]+/, "").slice(0, 100) || "adjunto";
      const fila: AdjuntoPendiente = { id, nombre: nombreMostrar, ruta, tipo: f.tipo, formato: f.formato, mime: f.mime, bytes: datos.byteLength, estado: "recibido", creadoEn: Date.now() };
      // Reserva el hueco ANTES de escribir (serializado por chat): así el máximo no se supera con subidas simultáneas.
      await conversaciones.mutarPendientes(actor, chatId, (l) => {
        if (l.length >= MAX_ADJUNTOS_POR_MENSAJE) throw new ChatError(409, `Máximo ${MAX_ADJUNTOS_POR_MENSAJE} adjuntos por mensaje: envía o retira alguno.`);
        return [...l, fila];
      });
      try {
        await mkdir(dirname(join(dirAdjuntos, ruta)), { recursive: true });
        await writeFile(join(dirAdjuntos, ruta), datos, { flag: "wx" });
      } catch (e) {
        await conversaciones.mutarPendientes(actor, chatId, (l) => l.filter((x) => x.id !== id)).catch(() => {});
        throw e;
      }
      const v: Vivo = { progreso: 0, mensaje: "En cola de análisis", ctl: new AbortController() };
      vivos.set(id, v);
      cola.push(() => procesar(actor, chatId, fila, v));
      bombear();
      return fila;
    },

    /** Estado público de un adjunto PROPIO, pendiente o ya enviado. null si no existe o es ajeno. */
    async estado(actor: Actor, id: string): Promise<EstadoPublico | null> {
      for (const c of await conversaciones.list(actor)) {
        const p = c.pendientes?.find((x) => x.id === id);
        if (p) {
          const v = vivos.get(id);
          if (p.estado === "recibido" || p.estado === "procesando") {
            if (v) return { id, nombre: p.nombre, tipo: p.tipo, formato: p.formato, bytes: p.bytes, estado: v.progreso > 0 || v.mensaje !== "En cola de análisis" ? "procesando" : "recibido", progreso: v.progreso, mensaje: v.mensaje, enviado: false };
            return { id, nombre: p.nombre, tipo: p.tipo, formato: p.formato, bytes: p.bytes, estado: "error", progreso: 0, motivo: "Se interrumpió el procesamiento (reinicio de la aplicación). Retira el adjunto y vuelve a subirlo.", enviado: false };
          }
          return { id, nombre: p.nombre, tipo: p.tipo, formato: p.formato, bytes: p.bytes, estado: p.estado, progreso: 1, ...(p.resumen ? { resumen: p.resumen } : {}), ...(p.motivo ? { motivo: p.motivo } : {}), enviado: false };
        }
      }
      for (const c of await conversaciones.list(actor)) {
        const chat = await conversaciones.get(actor, c.id);
        for (const m of chat.messages) {
          const a = m.attachments?.find((x) => x.id === id);
          if (a) return { id, nombre: a.nombre, tipo: a.tipo ?? "otro", formato: a.formato ?? "", bytes: a.bytes ?? 0, estado: a.estado ?? "listo", progreso: 1, ...(a.resumen ? { resumen: a.resumen } : {}), ...(a.motivo ? { motivo: a.motivo } : {}), enviado: true };
        }
      }
      return null;
    },

    /** Retira un adjunto pendiente (aún no enviado): cancela su análisis y borra el archivo. 404 si es ajeno; 409 si ya se envió. */
    async retirar(actor: Actor, id: string): Promise<void> {
      for (const c of await conversaciones.list(actor)) {
        const p = c.pendientes?.find((x) => x.id === id);
        if (!p) continue;
        vivos.get(id)?.ctl.abort();
        vivos.delete(id);
        await conversaciones.mutarPendientes(actor, c.id, (l) => l.filter((x) => x.id !== id));
        await rm(join(dirAdjuntos, p.ruta), { force: true });
        return;
      }
      for (const c of await conversaciones.list(actor)) {
        const chat = await conversaciones.get(actor, c.id);
        if (chat.messages.some((m) => m.attachments?.some((a) => a.id === id))) throw new ChatError(409, "Ese adjunto ya se envió con un mensaje y no se puede retirar.");
      }
      throw new ChatError(404, "Adjunto no encontrado.");
    },

    /** Antes de un turno: comprueba que los ids son pendientes PROPIOS de ESTA conversación y están listos (404/409/400). */
    async validarParaEnviar(actor: Actor, chatId: string, ids: unknown): Promise<string[]> {
      if (ids === undefined || ids === null) return [];
      if (!Array.isArray(ids) || ids.some((x) => typeof x !== "string")) throw new ChatError(400, "«adjuntos» debe ser una lista de identificadores.");
      const lista = [...new Set(ids as string[])];
      if (lista.length > MAX_ADJUNTOS_POR_MENSAJE) throw new ChatError(400, `Máximo ${MAX_ADJUNTOS_POR_MENSAJE} adjuntos por mensaje.`);
      const chat = await conversaciones.get(actor, chatId);
      for (const id of lista) {
        const p = chat.pendientes?.find((x) => x.id === id);
        if (!p) throw new ChatError(404, "Adjunto no encontrado.");
        if (p.estado === "error" || ((p.estado === "recibido" || p.estado === "procesando") && !vivos.has(id))) throw new ChatError(409, `El adjunto «${p.nombre}» no se pudo procesar: retíralo o vuelve a subirlo.`);
        if (p.estado === "recibido" || p.estado === "procesando") throw new ChatError(409, `El adjunto «${p.nombre}» aún se está procesando.`);
      }
      return lista;
    },

    /** Para pruebas y cierre: cancela los análisis en curso. */
    cancelarTodo() { for (const v of vivos.values()) v.ctl.abort(); },
    enCurso: () => vivos.size,
  };
}
export type ServicioAdjuntos = ReturnType<typeof crearServicioAdjuntos>;
