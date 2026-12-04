// Historial de conversaciones del asistente de prompts, por usuario (Fase 7).
// Qué hace: crear, renombrar, buscar (título y contenido), leer y eliminar conversaciones con un almacén inyectado
// (misma forma que lib/store/index.ts: list/get/insert/update/remove). Cada operación recibe un `actor {id, role}`.
// DECISIÓN DE PRIVACIDAD: nadie lee chats ajenos. Un invitado solo ve lo suyo (lo ajeno responde «no encontrado», igual que
// si no existiera). La administración TAMPOCO lee ni renombra ni busca en chats ajenos; solo puede ELIMINARLOS (p. ej.
// al borrar un usuario o por espacio), lo que también elimina sus adjuntos. Si el plan decide otra cosa, cambiar `canRead`.
// Adjuntos aislados en usuarios/<ownerId>/chats/<chatId>/ con validación de rutas (ver attachmentDir/attachmentPath).
// CONCURRENCIA: las operaciones que reescriben un chat (addMessage/updateMessage/addAttachment/rename/remove/recover) se
// serializan POR CHAT con una cola de promesas dentro de este módulo y releen el chat dentro del turno (sin pérdidas al
// mezclar streaming y mensajes nuevos). Solo protege dentro de un proceso; con varios procesos haría falta un update atómico en el almacén.
// Seguridad: el cliente solo aporta content/status; rol validado, rutas de adjuntos derivadas del servidor (id propio + extensión validada).
// Recuperación: un mensaje del asistente en curso ("generando") que se interrumpe pasa a "incompleto"; no se pierde.
// Al integrarse: `store` sobre lib/store/index.ts (colección "chats-prompts"), `files` sobre el directorio de datos,
// y el rol/ids reales de lib/auth/principal.ts. Sin verificar: concurrencia real del almacén y disco (solo dobles en memoria).
import { randomUUID } from "node:crypto";
import { posix } from "node:path";

export type Actor = { id: string; role: "admin" | "guest" };
export type MessageStatus = "generando" | "completo" | "incompleto";
export type EstadoAdjunto = "recibido" | "procesando" | "listo" | "error" | "no-disponible";
/** Adjunto ya enviado con un mensaje. Los campos opcionales los rellena el asistente ampliado (chat completo y flotante). */
export type StoredAttachment = { id: string; nombre: string; ruta: string; tipo?: string; formato?: string; bytes?: number; estado?: EstadoAdjunto; resumen?: string; motivo?: string };
/** Adjunto subido y aún NO enviado (vive en el chat hasta que un turno lo adjunta a su mensaje, o se retira). Si el chat se borra, se borra con él. */
export type AdjuntoPendiente = { id: string; nombre: string; ruta: string; tipo: string; formato: string; mime: string; bytes: number; estado: EstadoAdjunto; resumen?: string; motivo?: string; creadoEn: number };
export type ChatMessageRecord = { id: string; role: "user" | "assistant"; content: string; status: MessageStatus; createdAt: number; attachments?: StoredAttachment[] };
export type ChatRecord = { id: string; ownerId: string; title: string; createdAt: number; updatedAt: number; messages: ChatMessageRecord[]; pendientes?: AdjuntoPendiente[] };

export interface ChatStore {
  list(): Promise<ChatRecord[]>;
  get(id: string): Promise<ChatRecord | null>;
  insert(item: ChatRecord): Promise<ChatRecord>;
  update(id: string, patch: Partial<Omit<ChatRecord, "id">>): Promise<ChatRecord | null>;
  remove(id: string): Promise<boolean>;
}
export interface AttachmentFiles {
  write(relativePath: string, data: Uint8Array): Promise<void>;
  removeDir(relativePath: string): Promise<void>;
}

export class ChatError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "ChatError";
    this.status = status;
  }
}
const NOT_FOUND = () => new ChatError(404, "Conversación no encontrada.");

const OWNER_ID = /^[a-z0-9_-]{3,32}$/;
const CHAT_ID = /^[a-z0-9-]{8,64}$/;
// Nombre EN DISCO: <id generado por el servidor>[.ext validada]; nunca el nombre del cliente (evita CON/NUL, puntos/espacios finales y colisiones).
const DISK_NAME = /^[a-z0-9]{1}[a-z0-9-]{7,63}(\.[a-z0-9]{1,8})?$/;
const EXT = /^[a-z0-9]{1,8}$/;
export const MAX_CONTENT = 200_000;
/** Tamaño máximo por defecto de un adjunto (además del límite de la ruta HTTP). */
export const MAX_ADJUNTO_BYTES = 25 * 1024 * 1024;
const ROLES = ["user", "assistant"] as const;
const STATUSES = ["generando", "completo", "incompleto"] as const;

/** Nombre original saneado (solo metadato para mostrar; no se usa como ruta). */
export function sanitizeDisplayName(name: string): string {
  const clean = String(name ?? "").split(/[\\/]/).pop()!.replace(/[^\p{L}\p{N} ._()-]/gu, "_").replace(/^[. ]+/, "").replace(/[. ]+$/, "").slice(0, 100);
  return clean || "adjunto";
}
function validatedExtension(name: string): string {
  const i = String(name ?? "").lastIndexOf(".");
  const ext = i >= 0 ? name.slice(i + 1).toLowerCase() : "";
  return EXT.test(ext) ? `.${ext}` : "";
}

export function attachmentDir(ownerId: string, chatId: string): string {
  if (!OWNER_ID.test(ownerId)) throw new ChatError(400, "Identificador de dueño no válido.");
  if (!CHAT_ID.test(chatId)) throw new ChatError(400, "Identificador de conversación no válido.");
  return `usuarios/${ownerId}/chats/${chatId}`;
}

export function attachmentPath(ownerId: string, chatId: string, fileName: string): string {
  if (typeof fileName !== "string" || !DISK_NAME.test(fileName)) throw new ChatError(400, "Nombre de adjunto no válido.");
  const dir = attachmentDir(ownerId, chatId);
  const full = posix.normalize(`${dir}/${fileName}`);
  if (posix.dirname(full) !== dir) throw new ChatError(400, "Ruta de adjunto no válida.");
  return full;
}

/** Política de lectura: solo el dueño. Cambiar aquí si el plan dice otra cosa para la administración. */
const canRead = (actor: Actor, chat: ChatRecord) => chat.ownerId === actor.id;

export function createConversations(deps: { store: ChatStore; files: AttachmentFiles; now?: () => number; maxAdjuntoBytes?: number }) {
  const now = deps.now ?? Date.now;
  const { store, files } = deps;

  const queues = new Map<string, Promise<unknown>>();
  function serial<T>(chatId: string, fn: () => Promise<T>): Promise<T> {
    const prev = queues.get(chatId) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    queues.set(chatId, tail);
    void tail.then(() => { if (queues.get(chatId) === tail) queues.delete(chatId); });
    return run;
  }

  async function own(actor: Actor, id: string): Promise<ChatRecord> {
    const chat = await store.get(id);
    if (!chat || !canRead(actor, chat)) throw NOT_FOUND();
    return chat;
  }

  return {
    async create(actor: Actor, title = "Conversación nueva"): Promise<ChatRecord> {
      attachmentDir(actor.id, "00000000"); // valida el id del dueño
      const t = now();
      return store.insert({ id: randomUUID(), ownerId: actor.id, title: title.trim().slice(0, 120) || "Conversación nueva", createdAt: t, updatedAt: t, messages: [] });
    },
    async list(actor: Actor): Promise<Omit<ChatRecord, "messages">[]> {
      return (await store.list()).filter((c) => canRead(actor, c)).sort((a, b) => b.updatedAt - a.updatedAt).map(({ messages: _m, ...rest }) => rest);
    },
    get: own,
    async rename(actor: Actor, id: string, title: string): Promise<ChatRecord> {
      const clean = String(title ?? "").trim().slice(0, 120);
      return serial(id, async () => {
        await own(actor, id);
        if (!clean) throw new ChatError(400, "El título no puede estar vacío.");
        return (await store.update(id, { title: clean, updatedAt: now() })) ?? (() => { throw NOT_FOUND(); })();
      });
    },
    async search(actor: Actor, query: string): Promise<{ id: string; title: string }[]> {
      const q = query.trim().toLowerCase();
      if (!q) return [];
      return (await store.list()).filter((c) => canRead(actor, c) && (c.title.toLowerCase().includes(q) || c.messages.some((m) => m.content.toLowerCase().includes(q)))).map((c) => ({ id: c.id, title: c.title }));
    },
    async addMessage(actor: Actor, id: string, message: { role: "user" | "assistant"; content: string; status?: MessageStatus }): Promise<ChatMessageRecord> {
      if (!message || !(ROLES as readonly string[]).includes(message.role)) throw new ChatError(400, "Rol de mensaje no válido.");
      if (typeof message.content !== "string" || message.content.length > MAX_CONTENT) throw new ChatError(400, "Contenido de mensaje no válido o demasiado largo.");
      const status = message.status ?? "completo";
      if (!(STATUSES as readonly string[]).includes(status)) throw new ChatError(400, "Estado de mensaje no válido.");
      return serial(id, async () => {
        const chat = await own(actor, id);
        const m: ChatMessageRecord = { id: randomUUID(), role: message.role, content: message.content, status, createdAt: now() };
        await store.update(id, { messages: [...chat.messages, m], updatedAt: now() });
        return m;
      });
    },
    /** Guarda el texto parcial del mensaje del asistente en curso. Solo admite `content` y `status`; cualquier otra clave se rechaza. */
    async updateMessage(actor: Actor, id: string, messageId: string, patch: { content?: string; status?: MessageStatus }): Promise<void> {
      if (!patch || typeof patch !== "object") throw new ChatError(400, "Cambio de mensaje no válido.");
      for (const k of Object.keys(patch)) if (k !== "content" && k !== "status") throw new ChatError(400, `Campo no modificable: ${k}.`);
      if (patch.content !== undefined && (typeof patch.content !== "string" || patch.content.length > MAX_CONTENT)) throw new ChatError(400, "Contenido de mensaje no válido o demasiado largo.");
      if (patch.status !== undefined && !(STATUSES as readonly string[]).includes(patch.status)) throw new ChatError(400, "Estado de mensaje no válido.");
      const safe: { content?: string; status?: MessageStatus } = {};
      if (patch.content !== undefined) safe.content = patch.content;
      if (patch.status !== undefined) safe.status = patch.status;
      return serial(id, async () => {
        const chat = await own(actor, id);
        if (!chat.messages.some((m) => m.id === messageId)) throw NOT_FOUND();
        await store.update(id, { messages: chat.messages.map((m) => (m.id === messageId ? { ...m, ...safe } : m)), updatedAt: now() });
      });
    },
    async addAttachment(actor: Actor, id: string, messageId: string, fileName: string, data: Uint8Array): Promise<StoredAttachment> {
      const maxBytes = deps.maxAdjuntoBytes ?? MAX_ADJUNTO_BYTES;
      if (!(data instanceof Uint8Array)) throw new ChatError(400, "Adjunto no válido.");
      if (data.byteLength > maxBytes) throw new ChatError(413, `El adjunto supera el máximo de ${Math.round(maxBytes / 1024 / 1024)} MB.`);
      const attId = randomUUID();
      const nombre = sanitizeDisplayName(fileName);
      const diskName = `${attId}${validatedExtension(fileName)}`;
      return serial(id, async () => {
        const chat = await own(actor, id);
        if (!chat.messages.some((m) => m.id === messageId)) throw NOT_FOUND();
        const ruta = attachmentPath(chat.ownerId, chat.id, diskName);
        await files.write(ruta, data);
        const att: StoredAttachment = { id: attId, nombre, ruta };
        await store.update(id, { messages: chat.messages.map((m) => (m.id === messageId ? { ...m, attachments: [...(m.attachments ?? []), att] } : m)), updatedAt: now() });
        return att;
      });
    },
    /** Reescribe la lista de adjuntos pendientes del chat (serializado por chat). Solo el dueño. */
    async mutarPendientes(actor: Actor, id: string, fn: (actuales: AdjuntoPendiente[]) => AdjuntoPendiente[]): Promise<AdjuntoPendiente[]> {
      return serial(id, async () => {
        const chat = await own(actor, id);
        const nuevos = fn([...(chat.pendientes ?? [])]);
        await store.update(id, { pendientes: nuevos });
        return nuevos;
      });
    },
    /**
     * Pasa adjuntos pendientes (ya procesados) al mensaje indicado: dejan de ser retirables. Todo o nada: si alguno no existe (404) o aún
     * se procesa / falló (409), no se adjunta ninguno.
     */
    async adjuntarPendientes(actor: Actor, id: string, messageId: string, ids: string[]): Promise<StoredAttachment[]> {
      return serial(id, async () => {
        const chat = await own(actor, id);
        if (!chat.messages.some((m) => m.id === messageId)) throw NOT_FOUND();
        const pend = chat.pendientes ?? [];
        const elegidos = ids.map((x) => pend.find((p) => p.id === x) ?? (() => { throw new ChatError(404, "Adjunto no encontrado."); })());
        for (const p of elegidos) {
          if (p.estado === "recibido" || p.estado === "procesando") throw new ChatError(409, `El adjunto «${p.nombre}» aún se está procesando.`);
          if (p.estado === "error") throw new ChatError(409, `El adjunto «${p.nombre}» no se pudo procesar: retíralo o vuelve a subirlo.`);
        }
        const atts: StoredAttachment[] = elegidos.map((p) => ({ id: p.id, nombre: p.nombre, ruta: p.ruta, tipo: p.tipo, formato: p.formato, bytes: p.bytes, estado: p.estado, ...(p.resumen ? { resumen: p.resumen } : {}), ...(p.motivo ? { motivo: p.motivo } : {}) }));
        await store.update(id, { messages: chat.messages.map((m) => (m.id === messageId ? { ...m, attachments: [...(m.attachments ?? []), ...atts] } : m)), pendientes: pend.filter((p) => !ids.includes(p.id)), updatedAt: now() });
        return atts;
      });
    },
    /** La administración puede eliminar chats ajenos (sin leerlos); un invitado, solo los suyos. Borra también los adjuntos. */
    async remove(actor: Actor, id: string): Promise<void> {
      return serial(id, async () => {
        const chat = await store.get(id);
        if (!chat) throw NOT_FOUND();
        if (!canRead(actor, chat) && actor.role !== "admin") throw NOT_FOUND();
        await files.removeDir(attachmentDir(chat.ownerId, chat.id));
        await store.remove(id);
      });
    },
    /** Al arrancar: mensajes que quedaron "generando" (cierre o fallo) pasan a "incompleto" conservando el texto parcial. */
    async recoverInterrupted(): Promise<number> {
      let n = 0;
      for (const chat of await store.list()) {
        n += await serial(chat.id, async () => {
          const fresh = await store.get(chat.id);
          if (!fresh) return 0;
          const k = fresh.messages.filter((m) => m.status === "generando").length;
          if (k > 0) await store.update(fresh.id, { messages: fresh.messages.map((m) => (m.status === "generando" ? { ...m, status: "incompleto" as const } : m)) });
          return k;
        });
      }
      return n;
    },
  };
}
