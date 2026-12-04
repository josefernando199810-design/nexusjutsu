// API JSON del asistente ampliado (contrato: docs/lab/asistente/CONTRATO_CHAT.md), compartida por el chat completo y el flotante:
//   GET  /api/asistente/estado                      capacidades REALES (visión, transcripción, PDF…) y límites
//   GET|POST /api/asistente/conversaciones          lista y alta de conversaciones PROPIAS
//   GET  /api/asistente/conversaciones/:id          mensajes (con adjuntos y borradores), `?desde=<idMensaje>`
//   POST /api/asistente/adjuntos?conversacion=<id>  subida binaria (x-nombre, content-type) → análisis local en segundo plano
//   GET  /api/asistente/adjuntos/:id                estado, progreso y resumen del análisis
//   POST /api/asistente/adjuntos/:id/retirar        retira un adjunto aún no enviado
//   Memoria (solo la PROPIA; lo ajeno 404 también para la administración):
//   GET|POST /api/asistente/memoria                 lista/busca (?q&tipo&estado&origen&activo) y alta (origen «usuario», confirmado)
//   GET  /api/asistente/memoria/:id · POST …/editar|confirmar|activar|desactivar|eliminar
//   GET  /api/asistente/experiencias                trabajos terminados medidos del propio usuario
//   GET  /api/asistente/conocimiento?q=             búsqueda en la biblioteca de conocimiento (semántica o por palabras) · …/estado
//   POST /api/asistente/conocimiento/reindexar      solo administración: reindexado incremental por hash de fragmento
// El turno (POST /api/prompts/:id/turno) vive en paginas/prompts.ts y acepta `adjuntos` y `contexto`. Todo lo ajeno responde 404 (también a la
// administración); los POST llevan CSRF (lo exige el servidor). Nada se ejecuta: los borradores siguen pidiendo confirmación.
import { json, ErrorHttp } from "../nucleo/http.ts";
import { actores, type Rutas } from "../servidor.ts";
import { ChatError } from "../../prompts/conversaciones.ts";
import { asistenteDe, capacidadesAsistente, eliminarRecuerdo, vistaExperiencia, vistaRecuerdo } from "./asistente-comun.ts";
import { estadoDe } from "./prompts.ts";

const MAX_CHATS = 200;
const ID_MENSAJE = /^[\w-]{1,64}$/;

export function registrarAsistenteApi(r: Rutas) {
  r.get("/api/asistente/estado", async (_p, c) => json(await capacidadesAsistente(c.s, c.v.capacidades)));

  r.get("/api/asistente/conversaciones", async (_p, c) => {
    const st = estadoDe(c);
    const lista = await c.s.conversaciones.list(actores(c.v.usuario!).chat);
    return json({ conversaciones: lista.map((x) => ({ id: x.id, titulo: x.title, actualizada: x.updatedAt, enCurso: st.enCurso.has(x.id) })) });
  });

  r.post("/api/asistente/conversaciones", async (p, c) => {
    const a = actores(c.v.usuario!).chat;
    if ((await c.s.conversaciones.list(a)).length >= MAX_CHATS) throw new ErrorHttp(409, `Has llegado al máximo de ${MAX_CHATS} conversaciones. Borra alguna.`);
    const cuerpo = await p.json<{ titulo?: unknown }>().catch(() => ({} as { titulo?: unknown }));
    const titulo = typeof cuerpo?.titulo === "string" ? cuerpo.titulo.trim() : "";
    const ch = await c.s.conversaciones.create(a, titulo || undefined);
    return json({ id: ch.id, titulo: ch.title }, 201);
  });

  r.get("/api/asistente/conversaciones/:id", async (p, c) => {
    const st = estadoDe(c);
    const u = c.v.usuario!;
    const chat = await c.s.conversaciones.get(actores(u).chat, p.params.id);
    const desde = p.query.get("desde");
    let mensajes = chat.messages;
    if (desde !== null) {
      if (!ID_MENSAJE.test(desde)) throw new ErrorHttp(400, "«desde» no es válido.");
      const i = mensajes.findIndex((m) => m.id === desde);
      mensajes = i >= 0 ? mensajes.slice(i + 1) : mensajes;
    }
    const borradores = [...st.borradores.values()].filter((b) => b.actorId === u.id && b.chatId === chat.id && b.estado !== "descartado");
    const base = `/creacion-prompts/${chat.id}/adjunto`;
    const vistaBorrador = (b: (typeof borradores)[number]) => ({ id: b.id, destino: b.borrador.destino, prompt: b.borrador.prompt, estado: b.estado, listo: b.vista.listo, coste: b.coste, jobId: b.jobId, abre: b.enlace ?? null });
    // Los borradores viven en memoria ligados a la conversación: se muestran en el último mensaje del asistente.
    const ultimoAsistente = [...mensajes].reverse().find((m) => m.role === "assistant")?.id;
    return json({
      id: chat.id, titulo: chat.title,
      mensajes: mensajes.map((m) => ({
        id: m.id, rol: m.role, texto: m.content, estado: m.status,
        adjuntos: (m.attachments ?? []).map((a) => ({ id: a.id, nombre: a.nombre, tipo: a.tipo ?? "imagen", bytes: a.bytes ?? null, url: `${base}/${a.id}`, ...(a.estado ? { estado: a.estado } : {}) })),
        borradores: m.id === ultimoAsistente ? borradores.map(vistaBorrador) : [],
      })),
      borradores: borradores.map(vistaBorrador),
      pendientes: (chat.pendientes ?? []).map((a) => ({ id: a.id, nombre: a.nombre, tipo: a.tipo, formato: a.formato, bytes: a.bytes, estado: a.estado })),
      enCurso: st.enCurso.has(chat.id) || chat.messages.some((m) => m.status === "generando"),
    });
  });

  r.post("/api/asistente/adjuntos", async (p, c) => {
    const idChat = p.query.get("conversacion") ?? "";
    if (!/^[\w-]{1,64}$/.test(idChat)) throw new ChatError(404, "Conversación no encontrada.");
    let nombre = "adjunto";
    try { nombre = decodeURIComponent(String(p.cabeceras["x-nombre"] ?? "adjunto")); } catch { /* nombre ilegible: se usa el genérico */ }
    // La conversación se comprueba ANTES de leer el cuerpo: así lo ajeno no cuesta ni un byte.
    await c.s.conversaciones.get(actores(c.v.usuario!).chat, idChat);
    const att = await asistenteDe(c.s).adjuntos.subir(actores(c.v.usuario!).chat, idChat, nombre, await p.cuerpo());
    return json({ id: att.id, nombre: att.nombre, tipo: att.tipo, formato: att.formato, bytes: att.bytes, estado: "recibido" }, 201);
  });

  r.get("/api/asistente/adjuntos/:id", async (p, c) => {
    const e = await asistenteDe(c.s).adjuntos.estado(actores(c.v.usuario!).chat, p.params.id);
    if (!e) throw new ChatError(404, "Adjunto no encontrado.");
    return json(e);
  });

  r.post("/api/asistente/adjuntos/:id/retirar", async (p, c) => {
    await asistenteDe(c.s).adjuntos.retirar(actores(c.v.usuario!).chat, p.params.id);
    return json({ ok: true });
  });

  // ---- Memoria, experiencias y conocimiento ----
  const mem = (c: Parameters<Parameters<Rutas["get"]>[1]>[1]) => ({ as: asistenteDe(c.s), a: actores(c.v.usuario!).chat });
  r.get("/api/asistente/memoria", async (p, c) => {
    const { as, a } = mem(c);
    await as.sincronizar(a.id).catch(() => 0);
    const activo = p.query.get("activo");
    const lista = await as.memoria.listar(a, { q: p.query.get("q") ?? "", ...(p.query.get("tipo") ? { tipo: p.query.get("tipo")! } : {}), ...(p.query.get("estado") ? { estado: p.query.get("estado")! } : {}), ...(p.query.get("origen") ? { origen: p.query.get("origen")! } : {}), ...(activo === "true" || activo === "false" ? { activo: activo === "true" } : {}) });
    return json({ recuerdos: lista.map(vistaRecuerdo), ...(await as.memoria.cuenta(a)) });
  });
  r.post("/api/asistente/memoria", async (p, c) => {
    const { as, a } = mem(c);
    const d = await p.json<{ tipo?: unknown; texto?: unknown; referencias?: unknown }>();
    return json(vistaRecuerdo(await as.memoria.crearDelUsuario(a, { tipo: d?.tipo, texto: d?.texto, referencias: d?.referencias })), 201);
  });
  r.get("/api/asistente/memoria/:id", async (p, c) => { const { as, a } = mem(c); return json(vistaRecuerdo(await as.memoria.obtener(a, p.params.id))); });
  r.post("/api/asistente/memoria/:id/editar", async (p, c) => { const { as, a } = mem(c); const d = await p.json<{ texto?: unknown; tipo?: unknown; referencias?: unknown }>(); return json(vistaRecuerdo(await as.memoria.editar(a, p.params.id, { texto: d?.texto, tipo: d?.tipo, referencias: d?.referencias }))); });
  r.post("/api/asistente/memoria/:id/confirmar", async (p, c) => { const { as, a } = mem(c); return json(vistaRecuerdo(await as.memoria.confirmar(a, p.params.id))); });
  r.post("/api/asistente/memoria/:id/activar", async (p, c) => { const { as, a } = mem(c); return json(vistaRecuerdo(await as.memoria.activar(a, p.params.id))); });
  r.post("/api/asistente/memoria/:id/desactivar", async (p, c) => { const { as, a } = mem(c); return json(vistaRecuerdo(await as.memoria.desactivar(a, p.params.id))); });
  r.post("/api/asistente/memoria/:id/eliminar", async (p, c) => { const { a } = mem(c); await eliminarRecuerdo(c.s, a, p.params.id); return json({ ok: true }); });
  r.get("/api/asistente/experiencias", async (_p, c) => { const { as, a } = mem(c); await as.sincronizar(a.id).catch(() => 0); return json({ experiencias: (await as.experiencias.listar(a, 200)).map(vistaExperiencia) }); });
  r.get("/api/asistente/conocimiento/estado", async (_p, c) => json(await asistenteDe(c.s).conocimiento.estado()));
  r.get("/api/asistente/conocimiento", async (p, c) => {
    const q = (p.query.get("q") ?? "").trim();
    if (!q || q.length > 300) throw new ErrorHttp(400, "Escribe qué buscar (máximo 300 caracteres).");
    return json(await asistenteDe(c.s).conocimiento.buscar(q, { limite: 6 }));
  });
  r.post("/api/asistente/conocimiento/reindexar", async (_p, c) => {
    if (c.v.usuario!.rol !== "admin") throw new ErrorHttp(403, "Solo la administración puede reindexar la biblioteca.");
    const k = asistenteDe(c.s).conocimiento;
    const informe = await k.reindexar();
    return json({ informe, embeddings: await k.completarEmbeddings().catch(() => null) });
  });
}
